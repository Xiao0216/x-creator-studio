#!/usr/bin/env node
/**
 * 每日发帖内容检测（Pre-Flight Auditor v2.6 · 融合 @Tanghulu188 + @LiEvancool 双方法论）
 * 5 维实时体检 + 读者时间三问核验：
 *  1. X 合规与 8 条红线（主推外链、标签/提及、刷量互关、高敏灰产、禁止空洞钓评论「你觉得呢」）
 *  2. 四维去 AI 味 + AI 提示词残留 + 反装腔硬凹人设检测（@LiEvancool 原则一：真做事不装）
 *  3. 0–5000 粉树干垂直度（防碎碎念/泛鸡汤稀释标签，死守 AI 实测/开源/Agent/数据复盘主线）
 *  4. 黄金短推排版呼吸感（首行钩子后必空一行、无超过 3 行大黑墙、X 加权字数提示）
 *  5. 实测证据、交付钩子与「读者时间三价值」（多懂真相 / 少走弯路 / 马上能用）
 * 附带：
 *  - 发布节奏护栏（防 <2.5h 连发衰减 + 北京时间 10-12/18-21 黄金窗口）
 *  - 5 套爆款短推公式 + 3 条精华 Thread
 *  - 母体长文 · 自引用（Quote）泵血飞轮（4 种高价值泵血模式 + meta.json 泵血计数记录）
 *  - 爆款系列连打追击器（@LiEvancool 正反馈不换题材，顺评论区痛点连出 3 篇系列续集）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGrowthState } from './growth_state.mjs';
import { extractTables, parseFrontmatter } from './lib/markdown.mjs';
import { fetchStatusV2, fetchThreadV2, parseXUrl } from './lib/fxtwitter.mjs';
import { extractUrls, splitLinksToReply as sharedSplitLinksToReply, xWeightedLength as sharedXWeightedLength } from './lib/x_text.mjs';
import { loadGenome } from './rsi/genome.mjs';
import { appendEpisode } from './rsi/episodes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHORT_POSTS_DIR = path.join(ROOT, 'data', 'short_posts');
const POSTS_DIR = path.join(ROOT, 'posts');

function getAuditGenome() {
  try {
    return loadGenome()?.audit || {};
  } catch {
    return {};
  }
}

function resolveAuditWeights(raw = {}) {
  const base = { compliance: 0.25, deAi: 0.25, vertical: 0.16, readability: 0.16, hook: 0.18 };
  const floors = { compliance: 0.25, deAi: 0.25, vertical: 0.15, readability: 0.05, hook: 0.05 };
  const w = {};
  let sum = 0;
  for (const [k, def] of Object.entries(base)) {
    const v = Number(raw?.[k]);
    w[k] = Number.isFinite(v) ? Math.max(floors[k], Math.min(0.45, v)) : def;
    sum += w[k];
  }
  if (sum <= 0) return base;
  // Normalize while preserving hard safety floors on compliance, deAi, vertical
  const scale = 1 / sum;
  for (const k of Object.keys(w)) w[k] = w[k] * scale;
  if (w.compliance < 0.25 || w.deAi < 0.25 || w.vertical < 0.15) return base;
  return w;
}

function resolvePatternPenalty(rule, genomePenalties = {}) {
  const base = Number(rule.penalty) || 8;
  const floor = rule.id === 'ai-prompt-leak' ? Math.max(16, base) : Math.ceil(base * 0.8);
  const raw = Number(genomePenalties?.[rule.id]);
  if (!Number.isFinite(raw)) return base;
  return Math.max(floor, Math.min(35, Math.round(raw)));
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const xWeightedLength = sharedXWeightedLength;
export const splitLinksToReply = sharedSplitLinksToReply;

export const AI_PATTERNS = [
  {
    id: 'ai-prompt-leak',
    dim: 'AI 提示词残留（8红线）',
    label: '明显大模型对话残留 / 机械连接套话',
    regex: /(好的[，,]?\s*以下为你|当然可以[，,！!]|作为\s*(?:一名|一个)?\s*AI|综上所述|总而言之|不仅如此|至关重要|希望这能帮到你|希望对你有帮助|值得注意的是)/gi,
    penalty: 16,
    fix: '彻底删掉 AI 助手口癖和总结套话，X 原创收益机制对 AI 模板文直接降权。',
  },
  {
    id: 'ai-flip',
    dim: '结构与逻辑腔',
    label: '翻案腔 / 虚空立靶',
    regex: /(不是[^，。！？\n]{1,16}而是|看似[^，。！？\n]{1,14}实则|没有[^，。！？\n]{1,10}不等于)/g,
    penalty: 10,
    fix: '删掉强行制造起伏的「不是…而是…」，直接说实测看到的事实。',
  },
  {
    id: 'ai-preview',
    dim: '结构与逻辑腔',
    label: '预告式起手式',
    regex: /(先说结论[：:]?|就两点[：:]?|一句话[：:]?|总结一下[：:]?|核心在于|关键在于|一步步拆开)/g,
    penalty: 8,
    fix: '砍掉「先说结论/核心在于」这类报数起手，直接把最炸的结论甩在第一句。',
  },
  {
    id: 'ai-abstract',
    dim: '结构与逻辑腔',
    label: '抽象占位符 / 互联网黑话',
    regex: /(底层逻辑|闭环|抓手|赋能|生态位|认知差|那条线|中间一环|最后落点)/g,
    penalty: 9,
    fix: '换回大白话和具体细节（比如具体耗时、显存、报错现象）。',
  },
  {
    id: 'ai-elevate',
    dim: '措辞与用力过猛',
    label: '强行拔高 / 重动词配抽象宾语',
    regex: /(本质上|归根结底|死死锁住|掰开揉碎|一刀切开|戳人肺管子|降维打击|核弹级)/g,
    penalty: 10,
    fix: '换成日常普通动词和克制表达，越具体的数字越比夸张形容词有说服力。',
  },
  {
    id: 'ai-translate',
    dim: '句法与翻译腔',
    label: '翻译腔 / 书面冗余词',
    regex: /(对于[^，。！？\n]{1,12}来说|当[^，。！？\n]{2,16}时[，,]|(?:^|[。！？\n])(?:然而|因此)[，,]|作为一名|基于[^，。！？\n]{1,10}进行)/g,
    penalty: 7,
    fix: '改成口语自然短句，去掉「对于…来说」「然而/因此」等书面路标。',
  },
  {
    id: 'ai-customer',
    dim: '语气与完美人设',
    label: '完美端水 / 客服祝福腔',
    regex: /(既要[^，。！？\n]{1,14}也要|各有利弊|取决于你的具体需求|你值得|睡吧，我守着|这账我认)/g,
    penalty: 10,
    fix: '给明确态度：什么人值得装、什么场景别碰，别做老好人端水。',
  },
  {
    id: 'ai-secondary-taste',
    dim: '二次 AI 味（反去味模板）',
    label: '短句表态 + 否定旧说法 + 抛出新定义',
    regex: /((?:我认|我接住|说白了|说透了|讲真|说实话|其实|没错|确实|听好了|很残酷|别装了|真相了|清醒点|坦白讲)[。！？!]\s*(?:这|它|他们|我们|真正|问题|核心|本质)?\s*(?:不是|并不是|从来不是)[^，。！？\n]{1,24}[，,]\s*(?:而是|是)[^，。！？\n]{2,28}|(?:别再|不要再)[^，。！？\n]{2,20}[。！？!]\s*(?:真正|本质|核心)[^，。！？\n]{1,18}是|(?:这|它)(?:不是|从来不是)[^，。！？\n]{1,16}(?:写|做|拼|卷)出来的[，,]\s*是[^，。！？\n]{1,16}长出来的)/g,
    penalty: 12,
    fix: '避免把作文腔换成「短句表态+否定旧说法+新定义」的二次去 AI 味模板，直接讲你实测看到的事实与具体细节。',
  },
];

export const BAN_RISK_PATTERNS = [
  {
    regex: /(互关|回关|必回|互赞|互转|刷量|买粉|批量关注|自动点赞|自动回复脚本)/g,
    label: '红线 1：互关/刷量/自动化互动词（极高封号/Shadowban 风险）',
    penalty: 32,
  },
  {
    regex: /(私信领|扣1免费领|评论区扣1发你|转发抽奖领|点个赞私发)/g,
    label: '红线 2：低质营销号诱导引流话术（极易触发低质折叠）',
    penalty: 24,
  },
  {
    regex: /(空投返佣|百倍币|土狗盘|合约带单|翻墙节点返佣|暗网|色情|擦边福利)/g,
    label: '红线 8：高敏灰产/币圈拉盘/擦边敏感词（易限流封号）',
    penalty: 35,
  },
];

export const EMPTY_BAIT_PATTERN =
  /(你觉得呢[？?]?|你怎么看[？?]?|评论区告诉我[！!。]?|评论区聊聊[吧！!？?]?|欢迎(?:在)?评论区(?:留言|讨论)|大家怎么看[？?]?|说说你的看法)/g;

export const PRETENTIOUS_PATTERN =
  /(全网唯一|业内天花板|顶级大佬|降维碾压|听我一句劝|教你们做人|吊打全网|唯一真相|闭眼冲|不看后悔一辈子|认知碾压)/g;

export const CORE_TRUNK_KEYWORDS = [
  'ai', 'agent', 'claude', 'gemini', 'gpt', 'deepseek', 'llm', 'mcp', 'skill', 'prompt',
  'github', '开源', '实测', '跑分', '本地', '显存', '工作台', '工作流', '自动化', '前端',
  '代码', '脚本', '教程', '避坑', '工具', '模型', 'api', 'cli', 'canvas', 'tts', '配音',
  '90天', '公开实验', '复盘', '书签', '曝光', '增长', '长文', 'csv', 'x ', '独立开发',
];

const OFF_TRUNK_PATTERNS = [
  /(好累啊|今天心情|emo了|人生的意义|成年人的崩溃|努力就会成功|格局打开|认知决定命运|早安打工人|晚安各位)/g,
  /(随便聊聊|水一条|不知道发啥|今天吃什么|天气真好啊|摸鱼一天)/g,
];

// splitLinksToReply is re-exported from ./lib/x_text.mjs above

export function auditShortPost(text = '', options = {}) {
  const raw = String(text || '').trim();
  const isReply = !!options.isReply;
  const issues = [];
  const highlights = [];
  let cadence = null;
  try {
    cadence = loadGrowthState().cadence;
  } catch {}

  if (!raw) {
    return {
      totalScore: 0,
      grade: 'C',
      weightedLength: 0,
      charLength: 0,
      firstLineLength: 0,
      subScores: { compliance: 0, deAi: 0, vertical: 0, readability: 0, hook: 0 },
      issues: [{ severity: 'error', category: '内容为空', match: '', reason: '请先输入或生成待检测的推文内容。', fix: '' }],
      highlights: [],
      extractedUrls: [],
      autoSplit: { mainText: '', replyText: '' },
      cadence,
    };
  }

  const weighted = xWeightedLength(raw);
  const lines = raw.split(/\r?\n/);
  const nonEmptyLines = lines.filter((l) => l.trim() !== '');
  const firstLine = nonEmptyLines[0] || '';
  const urls = extractUrls(raw).map((u) => u.url);
  const hashtags = raw.match(/#[^\s#]+/g) || [];
  const mentions = raw.match(/@[A-Za-z0-9_]+/g) || [];

  let compliance = 100;
  let deAi = 100;
  let vertical = 72;
  let readability = 100;
  let hook = 60;

  // 1. X Compliance & 8 Red Lines
  if (!isReply && urls.length > 0) {
    compliance -= 24;
    issues.push({
      severity: 'warn',
      category: '红线 2 · 主推带外链降权',
      match: urls[0],
      reason: `主推文直接包含 ${urls.length} 个外链，X 推荐算法会明显压低带外链主推的冷启动曝光。`,
      fix: '点击「抽离外链到 1 楼」，主推只放文字+真机截图/视频，1 楼自评放 GitHub/参考链接。',
    });
  } else if (!isReply) {
    highlights.push('主推文不含外链，符合 X 冷启动自然推流规则');
  }

  if (hashtags.length > 2) {
    compliance -= 15;
    issues.push({
      severity: 'warn',
      category: '标签堆砌降权',
      match: hashtags.join(' '),
      reason: `包含 ${hashtags.length} 个 #Hashtag，X 上超过 2 个标签容易被判营销号降权。`,
      fix: '删到 0–1 个或全部去掉，正文自然出现核心关键词即可被 Grok 语义检索。',
    });
  }

  if (mentions.length > 4) {
    compliance -= 12;
    issues.push({
      severity: 'warn',
      category: '提及堆砌',
      match: mentions.slice(0, 5).join(' '),
      reason: `单条推文 @ 了 ${mentions.length} 个账号，可能触发垃圾提及过滤。`,
      fix: '单条推文控制在 1–3 个核心相关 @ 即可。',
    });
  }

  for (const rule of BAN_RISK_PATTERNS) {
    const hits = raw.match(rule.regex);
    if (hits) {
      compliance -= rule.penalty;
      issues.push({
        severity: 'error',
        category: '8 红线高危拦截',
        match: [...new Set(hits)].join(' / '),
        reason: rule.label,
        fix: '立即删改违规词，严守合规原创底线，避免触发 Shadowban 或封号。',
      });
    }
  }

  // CRITICAL FIX from @Tanghulu188: Penalize meaningless empty engagement-bait endings!
  const emptyBaitHits = raw.match(EMPTY_BAIT_PATTERN);
  if (emptyBaitHits) {
    compliance -= 14;
    hook -= 10;
    issues.push({
      severity: 'warn',
      category: '红线 4 · 无意义钓评论降权',
      match: [...new Set(emptyBaitHits)].join(' / '),
      reason: '生硬在结尾加「你觉得呢/评论区告诉我」容易被算法识别为低质钓评论话术而降权。',
      fix: '换成实打实的交付承诺（如「完整脚本放 1 楼，跑不通贴报错我帮你看」）或一个具体的业务真问题。',
    });
  }

  // Cadence spacing warning (Author Diversity Decay)
  if (!isReply && cadence && !cadence.spacingOk) {
    issues.push({
      severity: 'tip',
      category: '红线 3 · 防连发衰减提醒',
      match: `距上次 ${cadence.hoursSinceLast}h`,
      reason: cadence.spacingLabel,
      fix: '先点击「保存今日短推」存进草稿箱，等满 2.5–3 小时或切入黄金窗口再发出。',
    });
  }

  // 2. Four-Dimension De-AI + AI Prompt Leak + Secondary AI-Taste Scan (Genome-aware with hard safety floors)
  const auditGenome = getAuditGenome();
  const genomePenalties = auditGenome.aiPatternPenalties || {};
  const activeAiPatterns = [...AI_PATTERNS];
  if (Array.isArray(auditGenome.extraAiPatterns)) {
    for (let idx = 0; idx < auditGenome.extraAiPatterns.length; idx++) {
      const p = auditGenome.extraAiPatterns[idx];
      if (!p || !p.pattern) continue;
      try {
        activeAiPatterns.push({
          id: p.id || `extra-ai-${idx}`,
          dim: p.dim || 'RSI 动态去 AI 味规则',
          label: p.label || '习得 AI 模板词',
          regex: new RegExp(String(p.pattern), 'gi'),
          penalty: Math.max(6, Math.min(25, Number(p.penalty) || 8)),
          fix: p.fix || '改用大白话和实测具体细节表达。',
        });
      } catch {}
    }
  }

  let aiHitsCount = 0;
  for (const rule of activeAiPatterns) {
    const matches = [...raw.matchAll(rule.regex)].map((m) => m[0]);
    if (matches.length > 0) {
      aiHitsCount += matches.length;
      const effPenalty = resolvePatternPenalty(rule, genomePenalties);
      deAi -= Math.min(35, effPenalty * matches.length);
      issues.push({
        severity: rule.id === 'ai-prompt-leak' || rule.id === 'ai-secondary-taste' || matches.length >= 2 ? 'error' : 'warn',
        category: `去 AI 味 · ${rule.dim}`,
        match: [...new Set(matches)].join(' / '),
        reason: `命中「${rule.label}」（${matches.length} 处），读起来有明显大模型模板感。`,
        fix: rule.fix,
      });
    }
  }
  if (aiHitsCount === 0) {
    highlights.push('去 AI 味与提示词残留检测 0 命中，符合 X 原创收益标准');
  }

  // Anti-pretentious check (@LiEvancool Principle 1: 真做事，不硬凹人设、不装)
  const pretentiousHits = raw.match(PRETENTIOUS_PATTERN);
  if (pretentiousHits) {
    deAi -= Math.min(24, pretentiousHits.length * 12);
    issues.push({
      severity: 'warn',
      category: '反装腔检测 · 硬凹人设预警',
      match: [...new Set(pretentiousHits)].join(' / '),
      reason: '读者最敏感的就是「装」或强行拔高头衔，夸张自夸词会立刻拉低信任感。',
      fix: '删掉夸大标签，直接摊开你亲手测出来的过程、报错与真实数字。',
    });
  }

  // 3. 0–5000 Follower "Trunk Verticality" Check
  const lower = raw.toLowerCase();
  const extraTrunk = Array.isArray(auditGenome.extraTrunkKeywords)
    ? auditGenome.extraTrunkKeywords.map((k) => String(k || '').toLowerCase()).filter(Boolean)
    : [];
  const effectiveTrunkKeywords = extraTrunk.length ? [...new Set([...CORE_TRUNK_KEYWORDS, ...extraTrunk])] : CORE_TRUNK_KEYWORDS;
  const trunkHits = effectiveTrunkKeywords.filter((kw) => lower.includes(kw));
  let offTrunkHits = [];
  for (const re of OFF_TRUNK_PATTERNS) {
    const m = raw.match(re);
    if (m) offTrunkHits.push(...m);
  }
  if (trunkHits.length >= 3) {
    vertical = 100;
    highlights.push(`精准命中核心树干关键词（${trunkHits.slice(0, 4).join(' / ')}），强巩固账号垂直标签`);
  } else if (trunkHits.length >= 1) {
    vertical = 84;
  } else {
    vertical = 45;
    issues.push({
      severity: 'warn',
      category: '红线 6 · 0-5000粉树干偏离预警',
      match: '未命中 AI/开源/实测/增长核心词',
      reason: '当前处于 0–5000 粉打标签阶段，偏离核心树干的泛内容极易扑街（< 2,000 曝光）并稀释账号垂直权重。',
      fix: '把话题拉回你的核心树干：AI 工具真机实测 / 多 Agent 自动化 / 开源工作流 / 90 天公开实验数据。',
    });
  }
  if (offTrunkHits.length > 0) {
    vertical = Math.max(20, vertical - 30);
    issues.push({
      severity: 'warn',
      category: '红线 6 · 碎碎念 / 泛鸡汤提醒',
      match: [...new Set(offTrunkHits)].join(' / '),
      reason: '检测到泛情绪碎碎念或鸡汤表达，在 5000 粉前这类帖子几乎没有推荐权重。',
      fix: '改成具体踩坑记录或实测反差案例，保留人味的同时必须给出干货价值。',
    });
  }

  // 4. Short-Post Gold Structure & Mobile Readability (Section 5.1)
  if (lines.length >= 2 && lines[0].trim() !== '' && lines[1].trim() !== '') {
    readability -= 16;
    issues.push({
      severity: 'warn',
      category: '黄金排版 · 首行后未空行',
      match: `第 2 行紧贴首行：${lines[1].slice(0, 18)}…`,
      reason: '首行钩子后面没有空一行，信息流里缩成一团文字墙，读者 0.5 秒就会划走导致停留时间暴跌。',
      fix: '在第 1 行钩子句后面敲一个空行，让眼睛立刻有呼吸感。',
    });
  } else if (lines.length >= 3 && lines[0].trim() !== '' && lines[1].trim() === '') {
    highlights.push('符合「首行强钩子 + 空一行」黄金排版，拉升 Dwell Time 停留时间');
  }

  // Check consecutive non-empty lines (> 4 lines block = text wall) & single long lines
  const paragraphs = raw.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const denseParas = paragraphs.filter((p) => p.split('\n').length > 4 || p.length > 130);
  if (denseParas.length > 0) {
    readability -= Math.min(24, denseParas.length * 10);
    issues.push({
      severity: 'warn',
      category: '排版呼吸感 · 段落过密',
      match: denseParas[0].slice(0, 26) + '…',
      reason: `有 ${denseParas.length} 个段落超过 4 行或超过 130 字未分段，手机端形成黑字墙。`,
      fix: '拆成 2–4 个短段，每段 ≤ 3 行，核心数据用「•」或数字要点列出。',
    });
  } else if (paragraphs.length >= 2 && paragraphs.length <= 6) {
    highlights.push(`全文分为 ${paragraphs.length} 个短段，移动端扫读节奏舒适`);
  }

  if (weighted > 280) {
    if (weighted > 900) {
      readability -= 14;
      issues.push({
        severity: 'warn',
        category: '篇幅过长建议转长文/Thread',
        match: `X 加权 ${weighted} / 280`,
        reason: '超过 900 加权字符（约 450+ 中文字），信息流折叠太深，更适合做成 3 条精华 Thread 或母体长文。',
        fix: '压缩到 300–450 中文字内（保留核心指标+避坑），或拆成 Thread。',
      });
    } else {
      issues.push({
        severity: 'tip',
        category: '蓝标中短推折叠线',
        match: `X 加权 ${weighted} / 280`,
        reason: '超过 280 折叠线（蓝标可发，属 150–450 中文字高密度干货区间），务必确保前 3 行就能钩住人点「显示更多」。',
        fix: '检查前 2 行是否已经抛出最炸的结果或反差。',
      });
    }
  } else {
    highlights.push(`X 加权字数 ${weighted}/280，手机端一屏完整展示无折叠`);
  }

  // 5. Hook, Evidence & Real Deliverable Value
  if (firstLine.length >= 8 && firstLine.length <= 36) {
    hook += 16;
    highlights.push(`首行钩子 ${firstLine.length} 字，短促有力一眼停顿`);
  } else if (firstLine.length > 44) {
    hook -= 10;
    issues.push({
      severity: 'tip',
      category: '首行钩子偏长',
      match: firstLine.slice(0, 28) + '…',
      reason: `首行 ${firstLine.length} 字偏长，手机端容易换行削弱冲击力。`,
      fix: '把最反常识或最有结果的 1 句话压在 25 字以内放第一行。',
    });
  }

  const hasConcreteMetrics = /(\d+(?:\.\d+)?\s*(?:%|ms|s|秒|分钟|小时|天|GB|MB|KB|B|倍|星|万|个|种|次|步|条|RTF|token))/i.test(raw);
  if (hasConcreteMetrics) {
    hook += 14;
    highlights.push('包含具体实测数字/硬核指标，拉升收藏点赞比（Bookmarks/Likes）');
  } else {
    hook -= 12;
    issues.push({
      severity: 'warn',
      category: '缺少实测硬指标',
      match: '未检测到具体数字/耗时/显存数据',
      reason: '缺少具体数字（显存、耗时、对比差值、步骤数）很难让读者点击收藏（Bookmark）。',
      fix: '补上至少 2 个真实测出来的数字或可量化结果。',
    });
  }

  const hasRealDeliverable = /(开源|脚本|配置|源码|完整教程|放\s*1\s*楼|放评论区|贴报错|帮你看|清单|模板|Prompt|命令|截图|视频|自测|对比表|48小时)/i.test(raw);
  if (hasRealDeliverable) {
    hook += 14;
    highlights.push('具备明确交付物/收藏价值，能自然撬动高书签与有效回复');
  } else {
    issues.push({
      severity: 'tip',
      category: '交付钩子可加强',
      match: '缺少明确的交付物或收藏理由',
      reason: '与其问「你觉得呢」，不如直接给出可抄作业的脚本、避坑清单或报错答疑承诺。',
      fix: '补一句真实交付点（如「完整配置放 1 楼，跑不通直接贴报错我帮你看」）。',
    });
  }

  // Reader-Time Three Questions Audit (@LiEvancool Principle 3: 永远站在读者的时间这边)
  const rtTruth = /(真机|实测|实听|对比|计费|源码|文档|拆解|复盘|证伪|大实话|原帖没提|实锤|揭秘|跑分)/i.test(raw);
  const rtDetour = /(踩坑|避坑|大坑|坑点|报错|卡死|翻车|劝退|变声|非商用|别碰|注意|局限|根因|省掉)/i.test(raw);
  const rtUsable = /(开源|脚本|命令|步骤|清单|模板|Prompt|配置|照抄|抄作业|复现|一键|参数|放\s*1\s*楼|解决|解法)/i.test(raw);
  const hasHumanWarmth = /(说实话|我刚|我自己|亲测|实听|踩了个|折腾|笑死|差点|本机|手搓|坦白)/i.test(raw);
  const readerTimeChecks = [
    { key: 'truth', label: '🔍 多懂一手真相', ok: rtTruth },
    { key: 'detour', label: '🚧 少走一段弯路', ok: rtDetour },
    { key: 'usable', label: '🧰 马上能用启发', ok: rtUsable },
  ];
  const readerTimePassed = readerTimeChecks.filter((c) => c.ok).length;
  if (readerTimePassed >= 2) {
    hook += 8;
    highlights.push(
      `站在读者时间这边（${readerTimeChecks.filter((c) => c.ok).map((c) => c.label).join(' + ')}）`
    );
  } else if (readerTimePassed === 0) {
    hook -= 12;
    issues.push({
      severity: 'warn',
      category: '读者时间三问 · 价值偏弱',
      match: '真相 / 省弯路 / 马上能用 均未命中',
      reason: '读者花几分钟看这篇内容带不走明确收获，划走一次就不会点开第二次。',
      fix: '至少补齐 1 项：揭露一个亲测真相、标出一条具体踩坑弯路，或给一个拿去就能用的步骤/脚本。',
    });
  }
  if (hasHumanWarmth) {
    highlights.push('自带一线折腾的真人温度（内容请人进门，人味留人关注）');
  }

  compliance = Math.max(0, Math.min(100, compliance));
  deAi = Math.max(0, Math.min(100, deAi));
  vertical = Math.max(0, Math.min(100, vertical));
  readability = Math.max(0, Math.min(100, readability));
  hook = Math.max(0, Math.min(100, hook));

  const w = resolveAuditWeights(auditGenome.subScoreWeights);
  const totalScore = Math.round(
    compliance * w.compliance + deAi * w.deAi + vertical * w.vertical + readability * w.readability + hook * w.hook
  );
  const grade = totalScore >= 90 ? 'S' : totalScore >= 80 ? 'A' : totalScore >= 65 ? 'B' : 'C';

  return {
    totalScore,
    grade,
    weightedLength: weighted,
    charLength: raw.length,
    firstLineLength: firstLine.length,
    subScores: { compliance, deAi, vertical, readability, hook },
    issues,
    highlights,
    extractedUrls: urls,
    autoSplit: splitLinksToReply(raw),
    readerTimeAudit: {
      passed: readerTimePassed,
      total: 3,
      humanWarmth: hasHumanWarmth,
      checks: readerTimeChecks,
    },
    cadence,
  };
}

export async function inspectReferenceUrl(url = '', opts = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) throw new Error('请提供有效的参考链接');

  const xParsed = parseXUrl(cleanUrl);
  if (xParsed) {
    const threadRes = await fetchThreadV2(xParsed.statusId, opts);
    let primary = threadRes.ok ? threadRes.status : null;
    let threadItems = threadRes.ok && Array.isArray(threadRes.thread) ? threadRes.thread : [];
    let fullThreadText = threadRes.ok ? threadRes.fullText : '';

    if (!primary) {
      const statusRes = await fetchStatusV2(xParsed.statusId, opts);
      if (!statusRes.ok || !statusRes.status) {
        throw new Error(`拉取推文失败: ${statusRes.error || threadRes.error || '未知错误'}`);
      }
      primary = statusRes.status;
      threadItems = [primary];
      fullThreadText = primary.text || '';
    }

    const combinedSearchText = [
      fullThreadText,
      primary.text,
      primary.articleText,
      primary.quote?.text,
      primary.quote?.articleText,
    ]
      .filter(Boolean)
      .join('\n');

    const ghMatch = combinedSearchText.match(/https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i);
    let github = null;
    if (ghMatch && !opts.skipGithub) {
      try {
        github = await inspectReferenceUrl(ghMatch[0], opts);
      } catch {}
    }

    const screenName = primary.author?.screenName || xParsed.handle || 'unknown';
    const quoteSummary = primary.quote
      ? {
          id: primary.quote.id,
          url: primary.quote.url,
          author: `@${primary.quote.author?.screenName || 'unknown'}`,
          authorName: primary.quote.author?.name || primary.quote.author?.screenName || '',
          text: primary.quote.text || '',
          isArticle: !!primary.quote.isArticle,
          articleTitle: primary.quote.articleTitle || '',
          articleText: primary.quote.articleText || '',
          metrics: {
            views: primary.quote.views || 0,
            likes: primary.quote.likes || 0,
            reposts: primary.quote.reposts || 0,
            bookmarks: primary.quote.bookmarks || 0,
          },
        }
      : null;

    return {
      type: 'x-status',
      url: cleanUrl,
      statusId: primary.id || xParsed.statusId,
      author: `@${screenName}`,
      authorName: primary.author?.name || screenName,
      text: threadItems.length > 1 ? fullThreadText : (primary.text || ''),
      fullThreadText: fullThreadText || primary.text || '',
      threadCount: threadItems.length,
      thread: threadItems.map((item) => ({
        id: item.id,
        url: item.url,
        author: `@${item.author?.screenName || screenName}`,
        text: item.text || '',
        isArticle: !!item.isArticle,
        articleTitle: item.articleTitle || '',
        articleText: item.articleText || '',
        createdAt: item.createdAt || '',
      })),
      isArticle: !!primary.isArticle,
      articleTitle: primary.articleTitle || '',
      articleText: primary.articleText || '',
      quote: quoteSummary,
      createdAt: primary.createdAt || '',
      metrics: {
        views: primary.views || 0,
        likes: primary.likes || 0,
        retweets: primary.reposts || 0,
        reposts: primary.reposts || 0,
        bookmarks: primary.bookmarks || 0,
        replies: primary.replies || 0,
        quotes: primary.quotes || 0,
        bookmarkLikeRatio: primary.bookmarkLikeRatio || 0,
      },
      github,
    };
  }

  const ghMatch = cleanUrl.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (ghMatch) {
    const owner = ghMatch[1];
    const repoName = ghMatch[2].replace(/\.git$/, '');
    const res = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, {
      headers: { 'User-Agent': 'x-creator-studio' },
    });
    if (!res.ok) throw new Error(`拉取 GitHub 仓库失败: HTTP ${res.status}`);
    const repo = await res.json();
    return {
      type: 'github',
      url: `https://github.com/${owner}/${repoName}`,
      fullName: repo.full_name,
      stars: repo.stargazers_count || 0,
      forks: repo.forks_count || 0,
      language: repo.language || '',
      license: repo.license?.spdx_id || 'Unknown',
      description: repo.description || '',
    };
  }

  return { type: 'link', url: cleanUrl, text: cleanUrl };
}

/**
 * 4+1 套基于 @Tanghulu188 实战爆款公式的短推生成器（严禁无意义钓评论、严守首行空行）
 */
export function generateShortPostVariants({
  topic = '',
  sourceUrl = '',
  repoUrl = '',
  verdict = '',
  metrics = '',
  pitfalls = '',
  day = 4,
}) {
  const name = topic.trim() || '这个爆火开源 AI 工具';
  const metricLines = String(metrics || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pitfallLines = String(pitfalls || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const summaryVerdict = verdict.trim() || '真机跑完确实能打，但有 2 个关键坑搬运帖根本没提。';
  const linkFooter = [repoUrl, sourceUrl].filter(Boolean).join('\n');

  const mBlock = metricLines.length
    ? metricLines.slice(0, 4).map((m) => `• ${m}`).join('\n')
    : '• 本地真机实测跑通（建议补入显存/耗时数字）\n• 完整运行日志与截图已留档';

  const pLine = pitfallLines[0] || '注意看清默认模型协议与硬件显存门槛';
  const pBlock = pitfallLines.length
    ? pitfallLines.slice(0, 3).map((p) => `• ${p}`).join('\n')
    : `• ${pLine}`;

  const rawVariants = [
    {
      id: 'contrast-truth',
      label: '① 反差破认知式（大实话避坑）',
      formula: '反差钩子 + 实测数字 + 劝退点',
      mainText: `别光看别人吹 ${name} 了，我本机硬测完说几句大实话。\n\n${summaryVerdict}\n\n实测硬指标：\n${mBlock}\n\n上手前必看避坑点：\n${pBlock}\n\n仓库和完整避坑配置放 1 楼（防主推降权），跑的时候遇到报错直接贴图我帮你看 👇`,
      replyText: linkFooter
        ? `开源项目 / 原帖参考放 1 楼：\n${linkFooter}\n测试脚本和实测截图我都留了档，有卡在环境配置的直接回复报错。`
        : '测试脚本和完整参数我都留了档，实操遇到卡点直接回复报错截图。',
    },
    {
      id: 'delivery-preview',
      label: '② 交付式冷启动（第一枪：结果预告）',
      formula: '晒真结果 + 48小时内交付完整作业',
      mainText: `花 3 小时把 ${name} 跑通了，直接上本地真机结果图。\n\n${mBlock}\n\n说实话过程踩了个大坑：${pLine}。\n\n48 小时内我会把完整 0 踩坑搭建步骤、实测脚本和对比表写成母体长文发出来，需要抄作业的先码住（开源地址放 1 楼）👇`,
      replyText: linkFooter
        ? `项目仓库先放 1 楼自取：\n${linkFooter}\n长文发布后我会直接引用这条推文通知。`
        : 'Day ' + day + '/90 公开实验实测记录，完整保姆级教程整理完直接引用本帖交付。',
    },
    {
      id: 'three-step-method',
      label: '③ 直接给方法（3 步抄作业式）',
      formula: '痛点直切 + 3步实操 + 收藏价值',
      mainText: `把 ${name} 本地部署最容易卡死的地方摸透了，直接拆成 3 步照抄：\n\n1. 先看硬件门槛：${metricLines[0] || '确认本地内存/显存满足最低运行要求'}\n2. 避开默认坑点：${pLine}\n3. 实测验证结果：${summaryVerdict}\n\n完整命令和配置文件放 1 楼，建议先收藏省得部署时到处翻报错 👇`,
      replyText: linkFooter
        ? `完整项目链接与参考放 1 楼：\n${linkFooter}`
        : '如果你跑过同类更省显存的本地方案，欢迎直接甩项目名对比实测。',
    },
    {
      id: 'bookmark-checklist',
      label: '④ 高收藏信息差清单（≤280 一屏版）',
      formula: '一屏无折叠 + 硬指标清单',
      mainText: `真机实测了爆火的 ${name}（附实测对比图）：\n\n${metricLines.slice(0, 3).map((m) => `• ${m}`).join('\n') || '• 本地离线实测跑通'}\n\n最大坑点：${pLine}\n\n结论：${summaryVerdict} 开源地址放 1 楼 👇`,
      replyText: linkFooter ? `开源仓库放 1 楼（防主推降权）：\n${linkFooter}` : '实测完整对照表已整理，需要哪项指标复测直接留言。',
    },
    {
      id: 'review-thread',
      label: '⑤ 3 条精华测评 Thread',
      formula: '结论钩子 + 硬指标 + 避坑清单',
      mainText: `【1/3】今天把全网刷屏的 ${name} 拉到本地真机测了一遍，不转发二手通稿，直接上实测结论：\n\n${summaryVerdict}\n\n下面 2 条直接放真机硬指标 + 实测避坑清单 🧵👇`,
      threadItems: [
        `【2/3】大家最关心的本地实测硬指标：\n\n${mBlock}\n\n（全程本地真实跑通，没有任何云端 API 兜底）`,
        `【3/3】动手前一定要先看的避坑清单：\n\n${pBlock}\n\n开源地址：${repoUrl || sourceUrl || '（填入链接）'}\nDay ${day}/90 公开实验打卡，跑不通直接评论区贴报错日志。`,
      ],
      replyText: linkFooter ? `完整参考链接：\n${linkFooter}` : '',
    },
  ];

  return rawVariants.map((v) => ({
    ...v,
    audit: auditShortPost(v.mainText),
  }));
}

/**
 * 母体长文 · 自引用（Quote）泵血飞轮生成器（对齐 @Tanghulu188 Section 5.3）
 * 4 种独立有价值的泵血模式：
 *  1. new-case: 新案例验证泵血
 *  2. reader-feedback: 读者交作业 / 反馈泵血
 *  3. fun-contrast: 趣味事件 / 反差段子泵血
 *  4. faq-painpoint: 痛点答疑泵血
 */
export function generateSelfQuoteFlywheel(postId, customInput = '') {
  const safeId = path.basename(String(postId || ''));
  const postDir = path.join(POSTS_DIR, safeId);
  const metaPath = path.join(postDir, 'meta.json');
  if (!safeId || !fs.existsSync(metaPath)) {
    throw new Error(`未找到母体长文目录: ${postId}`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const title = meta.shortTitle || meta.articleTitle || safeId;
  const day = meta.day || '?';
  const extra = String(customInput || '').trim();
  const xUrl = meta.xUrl || '';

  const drafts = [
    {
      mode: 'new-case',
      label: '① 新案例验证泵血',
      desc: '用原长文方法再测一个新场景/新数据，证明方法可复现，顺手引用原长文。',
      mainText: `刚用前几天写的那套「${title}」方案，又拉了一个新场景真机复测了一遍。\n\n${extra || '实测耗时比旧工作流直接砍掉一半以上，而且 0 报错一次跑通，比上次文章里测的还要稳。'}\n\n之前没看到完整搭建步骤、命令和踩坑清单的，直接点下方引用的母体长文抄作业（Day ${day}/90 原文免费全公开）👇`,
      replyText: xUrl ? `母体长文直达（建议直接用 X 的 Quote 引用原帖效果最好）：\n${xUrl}` : '发布时点击原母体长文右下角「转发 → 引用 (Quote)」，把上面正文贴进去即可。',
    },
    {
      mode: 'reader-feedback',
      label: '② 读者交作业 / 反馈泵血',
      desc: '截取评论区/私信里读者照着跑通或踩坑的真实反馈，给补充建议并引用原长文。',
      mainText: `刚才翻评论区和私信，看到好几位照着「${title}」跑通了，顺手把大家反馈最集中的 1 个细节补齐。\n\n${extra || '有朋友按步骤跑下来省了大把折腾时间，也顺手帮我揪出了 1 个新手最容易漏掉的配置项。'}\n\n完整 0 踩坑图文教程和可复制脚本都在下面这篇 Day ${day}/90 长文里，配图照着点就行 👇`,
      replyText: xUrl ? `原母体长文链接：\n${xUrl}` : '建议附 1 张打码后的读者真实反馈截图，信任感与转粉率直接拉满。',
    },
    {
      mode: 'fun-contrast',
      label: '③ 趣味反差 / 吐槽泵血',
      desc: '真实日常插曲或自嘲反差，打破审美疲劳，轻巧带出免费原文入口。',
      mainText: `笑死，写完「${title}」之后我自己居然差点又手滑踩回旧坑里。\n\n${extra || '折腾了半小时才想起来：我自己在 Day ' + day + ' 的长文里早就把现成脚本和避坑参数写死了，白费 20 分钟脑细胞。'}\n\n好记性真不如存一份本地实测手册，还没收藏这份完整流程的直接看下方引用原文 👇`,
      replyText: xUrl ? `原长文入口：\n${xUrl}` : '用轻松活人感 Quote 原长文，非常适合在发布后第 5–10 天做二次回流。',
    },
    {
      mode: 'faq-painpoint',
      label: '④ 高频痛点答疑泵血',
      desc: '把评论区问得最多的 1 个卡点写成 300 字独立硬核解答帖，附原文入口。',
      mainText: `关于「${title}」，这几天被问得最多的 1 个卡点，单独发条 30 秒排障清单：\n\n${extra || '• 现象：环境跑起来报错或输出不符合预期\n• 根因：90% 是本地版本或默认参数没对齐\n• 解法：直接照原长文第 2 步核对环境命令，3 分钟就能解决'}\n\n完整保姆级实测步骤与开源配置在下方引用的原长文里，遇到别的报错继续评论区贴图 👇`,
      replyText: xUrl ? `原长文地址：\n${xUrl}` : '独立答疑帖本身高收藏，再 Quote 原母体长文，双倍拉升长尾流量！',
    },
  ];

  return {
    post: {
      id: meta.id || safeId,
      day: meta.day,
      shortTitle: meta.shortTitle,
      articleTitle: meta.articleTitle,
      xUrl: meta.xUrl || '',
      pumpCount: Array.isArray(meta.selfQuotes) ? meta.selfQuotes.length : 0,
      selfQuotes: Array.isArray(meta.selfQuotes) ? meta.selfQuotes : [],
    },
    drafts: drafts.map((d) => ({
      ...d,
      audit: auditShortPost(d.mainText),
    })),
  };
}

export function recordSelfQuotePump(postId, { mode = 'new-case', summary = '', quoteUrl = '' } = {}) {
  const safeId = path.basename(String(postId || ''));
  const metaPath = path.join(POSTS_DIR, safeId, 'meta.json');
  if (!safeId || !fs.existsSync(metaPath)) {
    throw new Error(`未找到母体长文目录: ${postId}`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  if (!Array.isArray(meta.selfQuotes)) meta.selfQuotes = [];
  meta.selfQuotes.unshift({
    id: `sq_${Date.now()}`,
    mode,
    summary: String(summary || '').slice(0, 80),
    quoteUrl: String(quoteUrl || '').trim(),
    createdAt: new Date().toISOString(),
  });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  return meta;
}

/**
 * 爆款系列连打追击器（来自 @LiEvancool 三线协同 · 正反馈不换题材：14万 -> 166万 -> 15.8万 -> 6.2万）
 * 拿到一篇已有正反馈的母体长文 + 评论区最高频问题，自动拆出下 3 篇同交集连续深挖选题与预告短推
 */
export function generateSeriesContinuation(postId, readerQuestion = '') {
  const safeId = path.basename(String(postId || ''));
  const metaPath = path.join(POSTS_DIR, safeId, 'meta.json');
  let title = safeId || '当前正反馈爆款主题';
  let day = '?';
  let category = 'ai-lab';
  let xUrl = '';
  if (safeId && fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    title = meta.shortTitle || meta.articleTitle || safeId;
    day = meta.day || '?';
    category = meta.category || 'ai-lab';
    xUrl = meta.xUrl || '';
  }
  const q = String(readerQuestion || '').trim() || '大家最关心的配置细节、真实成本与报错排障';

  const plan = [
    {
      step: '连打第 2 篇 · 底层模板/参数大拆解',
      shortTitle: `深拆${title.slice(0, 8)}核心模板库`,
      category,
      strategy: '参考 @LiEvancool 爆文后顺手拆 205 条爆款词拿 15.8 万曝光：把原长文里读者最想抄作业的核心配置/Prompt/脚本做全量分类拆解。',
      deliverable: '可直接复制的分类配置清单 + 高清对比表图（目标：收藏 ≥ 点赞）',
      teaserText: `上一篇「${title}」发完后，评论区问得最多的是：${q}。\n\n与其一条条零散回，我干脆把整套底层配置、核心参数和 5 个高频场景模板全拆开整理了一遍，顺手压成可直接复制的速查清单。\n\n明天白天发完整长文交付（前一篇母体教程我放 1 楼方便连着看），有特定场景想加测的直接留言 👇`,
      replyText: xUrl ? `上一篇基础母体长文入口：\n${xUrl}` : '发布时先 Quote 上一篇母体长文，直接承接上一篇带出来的热度！',
    },
    {
      step: '连打第 3 篇 · 极端场景真机压测对比',
      shortTitle: `${title.slice(0, 8)}多场景极限压测`,
      category,
      strategy: '参考 @LiEvancool 紧接着跑 7 组极限场景实测拿 6.2 万曝光：拿同一套工程方法测 3–5 组硬核边界场景，晒真实显存/耗时/翻车率。',
      deliverable: '多组同题实测跑分矩阵图 + 明确「什么场景能用 / 什么场景别碰」红黑榜',
      teaserText: `顺着「${title}」继续往下挖：很多人问我这套方案换到复杂场景会不会直接崩。\n\n我昨晚在 Apple M2 16GB 上连跑了 5 组边界压测，把每组实测耗时、显存峰值和 2 个必然翻车的边界条件全记录下来了。\n\n完整压测数据表和实测视频整理好就发长文，先晒核心结论（前篇地址放 1 楼）👇`,
      replyText: xUrl ? `系列前篇直达：\n${xUrl}` : '把压测过程录成 30 秒对比短视频发预告，冷启动完播率极高。',
    },
    {
      step: '连打第 4 篇 · 新手「点下去没反应」排障全集',
      shortTitle: `${title.slice(0, 8)}保姆级排障手册`,
      category,
      strategy: '融合 @0xlangeai 超详细新手教程派：收集前 3 篇评论区里所有「装不上/报错/没反应」的真实卡点，做成 1 份零门槛排障手册。',
      deliverable: 'Top 8 高频报错对照表 + 一键环境自检脚本（极高书签率，长尾搜索霸榜）',
      teaserText: `把前两篇「${title}」评论区和私信里大家最容易卡死的 8 个报错全汇总了一遍。\n\n核心集中在：${q}。我顺手写了个 1 行命令就能自动排查环境的本地脚本，连「点下去没反应怎么办」都配了截图。\n\n完整零门槛排障手册已经整理好，照着第 1 步做 5 分钟解决（前篇教程放 1 楼）👇`,
      replyText: xUrl ? `系列入口放 1 楼：\n${xUrl}` : '这类排障合集最容易打出 1.5x 以上收藏点赞比，非常适合沉淀为长期置顶工具箱！',
    },
  ];

  return {
    sourcePost: { id: safeId, day, title, category, xUrl },
    readerQuestion: q,
    seriesPlan: plan.map((item) => ({
      ...item,
      title: item.shortTitle,
      hook: item.strategy,
      audit: auditShortPost(item.teaserText),
    })),
  };
}

/**
 * Consolidated Post Evidence & Privacy Gate (single source of truth shared by
 * workbench/server.mjs, scripts/generate_content.mjs, and scripts/rsi/inner_loop.mjs).
 * Checks: meaningful body, <UNVERIFIED>/TODO/[待补 placeholders, local 03_assets/ images,
 * Markdown tables vs table_*.png, 00_cover.png, and local /Users/ privacy path leaks.
 */
export function inspectPostEvidenceConsolidated(postDir = '', rawMd = '') {
  const missing = [];
  const { body } = parseFrontmatter(String(rawMd || ''));
  const meaningfulBody = body
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/[`*_~>\-\s|]/g, '');
  const hasBody = meaningfulBody.length >= 20;
  if (!hasBody) {
    missing.push('正文内容为空或尚未完成写作（至少需包含有效正文内容）');
  }

  const placeholderHits = String(body || '').match(
    /(?:<UNVERIFIED[^>]*>|<VERIFY[^>]*>|\bTODO\b|\[\s*(?:填入|待真机实测|待补充|待补|待人工|待实测|此处粘贴|填写)[^\]]*\]|待实测填入|（待补充[^）]*）)/gi
  );
  if (placeholderHits && placeholderHits.length) {
    missing.push(`正文含 ${placeholderHits.length} 处未核验/实测占位符（如 ${placeholderHits[0]}）`);
  }

  const privacyLeaks = [];
  const pathLeakMatches = String(body || '').match(/(?:\/Users\/[A-Za-z0-9_.-]+(?:\/[^\s`'")\]]*)?|[A-Za-z]:\\Users\\[A-Za-z0-9_.-]+)/g);
  if (pathLeakMatches && pathLeakMatches.length) {
    for (const hit of new Set(pathLeakMatches)) privacyLeaks.push(hit);
    missing.push(`检测到本机隐私路径泄露（${privacyLeaks[0]}），发布前必须脱敏`);
  }

  const missingImages = [];
  if (postDir) {
    const imgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    while ((m = imgRe.exec(String(body || ''))) !== null) {
      const rel = m[1].trim();
      if (/^https?:\/\//i.test(rel)) continue;
      if (!fs.existsSync(path.resolve(postDir, rel))) missingImages.push(rel);
    }
    if (missingImages.length) {
      missing.push(`缺少 ${missingImages.length} 张实测配图：${missingImages.join('、')}`);
    }
  }

  const missingTables = [];
  if (postDir) {
    const tables = extractTables(body || '');
    for (const tb of tables) {
      const rel = path.join('03_assets', tb.filename);
      if (!fs.existsSync(path.resolve(postDir, rel))) {
        missingTables.push(rel);
      }
    }
    if (missingTables.length) {
      missing.push(`缺少 ${missingTables.length} 张表格卡片图：${missingTables.join('、')}`);
    }
  }

  const hasCover = postDir ? fs.existsSync(path.join(postDir, '03_assets', '00_cover.png')) : true;
  if (postDir && !hasCover) {
    missing.push('尚未生成封面图 (03_assets/00_cover.png)');
  }

  return {
    ready: missing.length === 0,
    hasBody,
    hasCover,
    missing,
    missingImages,
    missingTables,
    privacyLeaks,
    placeholders: placeholderHits ? [...new Set(placeholderHits)] : [],
  };
}

function logLightweightEditPreference({ kind = 'short_edit', lane = 'short_post', refId = '', beforeText = '', afterText = '' }) {
  const before = String(beforeText || '').trim();
  const after = String(afterText || '').trim();
  if (!before || !after || before === after) return;
  try {
    const beforeHits = AI_PATTERNS.flatMap((r) => [...before.matchAll(r.regex)].map((m) => m[0]));
    const afterHits = new Set(AI_PATTERNS.flatMap((r) => [...after.matchAll(r.regex)].map((m) => m[0])));
    const removedAiPhrases = [...new Set(beforeHits.filter((h) => !afterHits.has(h)))].slice(0, 10);
    const maxLen = Math.max(before.length, after.length, 1);
    const lenDelta = after.length - before.length;
    const approxDiffRatio = Number(Math.min(1, (Math.abs(lenDelta) + removedAiPhrases.length * 6) / maxLen).toFixed(4));
    appendEpisode({
      type: 'inner_preference',
      kind: 'inner_preference',
      editKind: kind,
      lane,
      refId,
      lengthDelta: lenDelta,
      approxEditRatio: approxDiffRatio,
      removedAiPhrases,
    });
  } catch {}
}

export function loadShortPostsHistory() {
  fs.mkdirSync(SHORT_POSTS_DIR, { recursive: true });
  const latestPath = path.join(SHORT_POSTS_DIR, 'latest.json');
  if (!fs.existsSync(latestPath)) return { updatedAt: null, items: [] };
  try {
    return JSON.parse(fs.readFileSync(latestPath, 'utf8'));
  } catch {
    return { updatedAt: null, items: [] };
  }
}

export function saveShortPostRecord(record) {
  fs.mkdirSync(SHORT_POSTS_DIR, { recursive: true });
  const mainText = String(record.mainText || '').trim();
  if (!mainText) {
    const err = new Error('正文不能为空，拒绝保存空草稿');
    err.statusCode = 400;
    throw err;
  }
  const today = getTodayStr();
  const store = loadShortPostsHistory();
  const items = Array.isArray(store.items) ? store.items : [];
  const existing = !record.saveAsNew && record.id ? items.find((x) => x.id === record.id) : null;
  const id = existing ? existing.id : `${today}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const audited = auditShortPost(mainText);
  const prevRevisions = existing && Array.isArray(existing.revisions) ? existing.revisions : [];
  const revisions =
    existing && existing.mainText && existing.mainText !== mainText
      ? [{ mainText: existing.mainText, replyText: existing.replyText || '', savedAt: existing.savedAt || existing.date }, ...prevRevisions].slice(0, 5)
      : prevRevisions;

  const entry = {
    id,
    date: existing ? existing.date : (record.date || today),
    title: String(record.title || '').trim() || mainText.split('\n')[0].slice(0, 32) || '每日短帖',
    sourceUrl: record.sourceUrl || '',
    repoUrl: record.repoUrl || '',
    mainText,
    replyText: record.replyText || '',
    threadItems: record.threadItems || [],
    assets: record.assets || [],
    pillarPostId: record.pillarPostId || '',
    pumpMode: record.pumpMode || '',
    status: existing?.status === 'published' && existing?.xUrl ? 'published' : 'draft',
    xUrl: existing?.xUrl || '',
    xPostId: existing?.xPostId || '',
    publishedAt: existing?.publishedAt || '',
    audit: audited,
    revisions,
    createdAt: existing?.createdAt || new Date().toISOString(),
    savedAt: new Date().toISOString(),
  };

  store.items = [entry, ...items.filter((x) => x.id !== id)].slice(0, 50);
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(path.join(SHORT_POSTS_DIR, 'latest.json'), JSON.stringify(store, null, 2) + '\n', 'utf8');
  if (existing && existing.mainText && existing.mainText !== mainText) {
    logLightweightEditPreference({
      kind: 'short_revision',
      lane: 'short_post',
      refId: id,
      beforeText: existing.mainText,
      afterText: mainText,
    });
  }
  return entry;
}

export function publishShortPostRecord(id, payload = {}) {
  const {
    xUrl = '',
    title,
    mainText,
    replyText,
    threadItems,
    sourceUrl,
    repoUrl,
  } = payload;
  const cleanUrl = String(xUrl || '').trim();
  let matchedPostId = '';
  if (cleanUrl) {
    const m = cleanUrl.match(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_]+\/status\/(\d+)/i);
    if (!m) {
      const err = new Error('请粘贴有效的 X 帖子链接（如 https://x.com/Jinshen0716/status/1234567890）');
      err.statusCode = 400;
      throw err;
    }
    matchedPostId = m[1];
  }

  fs.mkdirSync(SHORT_POSTS_DIR, { recursive: true });
  const store = loadShortPostsHistory();
  const items = Array.isArray(store.items) ? store.items : [];
  let idx = id ? items.findIndex((x) => x.id === id) : -1;

  // Validate content atomically before persisting or publishing (V4-04)
  if (idx < 0) {
    const incomingMain = String(mainText || '').trim();
    if (!incomingMain) {
      const err = new Error(id ? '未找到对应短帖草稿' : '正文不能为空，请先写好短帖正文');
      err.statusCode = id ? 404 : 400;
      throw err;
    }
    const today = getTodayStr();
    const newId = `${today}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newEntry = {
      id: newId,
      date: today,
      title: String(title || '').trim() || incomingMain.split('\n')[0].slice(0, 32) || '每日短帖',
      sourceUrl: sourceUrl || '',
      repoUrl: repoUrl || '',
      mainText: incomingMain,
      replyText: replyText || '',
      threadItems: Array.isArray(threadItems) ? threadItems : [],
      assets: [],
      pillarPostId: '',
      pumpMode: '',
      status: 'draft',
      xUrl: '',
      xPostId: '',
      publishedAt: '',
      audit: auditShortPost(incomingMain),
      revisions: [],
      createdAt: new Date().toISOString(),
      savedAt: new Date().toISOString(),
    };
    items.unshift(newEntry);
    idx = 0;
  }

  const prev = items[idx];
  const target = { ...prev };
  const prevXPostId = prev.xPostId || '';

  // Atomically apply edited short post content if provided (V4-04)
  if (mainText !== undefined) {
    const nextMain = String(mainText || '').trim();
    if (!nextMain) {
      const err = new Error('正文不能为空，已阻止发布空短帖');
      err.statusCode = 400;
      throw err;
    }
    if (prev.mainText && prev.mainText !== nextMain) {
      const prevRevs = Array.isArray(prev.revisions) ? prev.revisions : [];
      target.revisions = [{ mainText: prev.mainText, replyText: prev.replyText || '', savedAt: prev.savedAt || prev.date }, ...prevRevs].slice(0, 5);
    }
    target.mainText = nextMain;
    target.audit = auditShortPost(nextMain);
  }
  if (title !== undefined) {
    target.title = String(title || '').trim() || (target.mainText || '').split('\n')[0].slice(0, 32) || '每日短帖';
  }
  if (replyText !== undefined) target.replyText = String(replyText || '');
  if (Array.isArray(threadItems)) target.threadItems = threadItems.slice();
  if (sourceUrl !== undefined) target.sourceUrl = String(sourceUrl || '');
  if (repoUrl !== undefined) target.repoUrl = String(repoUrl || '');

  let isSamePost = false;
  let cleared = false;
  if (!cleanUrl) {
    cleared = Boolean(prev.xUrl || prev.status === 'published');
    target.xUrl = '';
    target.xPostId = '';
    target.publishedAt = '';
    target.status = 'draft';
  } else {
    isSamePost = Boolean(prevXPostId && prevXPostId === matchedPostId);
    target.xUrl = cleanUrl;
    target.xPostId = matchedPostId;
    target.status = 'published';
    if (!target.publishedAt || !isSamePost) {
      if (!target.publishedAt) target.publishedAt = new Date().toISOString();
    }
  }
  target.savedAt = new Date().toISOString();
  items[idx] = target;
  store.items = items;
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(path.join(SHORT_POSTS_DIR, 'latest.json'), JSON.stringify(store, null, 2) + '\n', 'utf8');
  return Object.assign(target, { _meta: { isSamePost, prevXPostId, cleared } });
}

export function deleteShortPostRecord(id) {
  const store = loadShortPostsHistory();
  const items = Array.isArray(store.items) ? store.items : [];
  const next = items.filter((x) => x.id !== id);
  store.items = next;
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(path.join(SHORT_POSTS_DIR, 'latest.json'), JSON.stringify(store, null, 2) + '\n', 'utf8');
  return store;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv.slice(2).join(' ').trim();
  if (!arg) {
    console.log('用法: npm run audit-post -- "你的推文内容" 或传入文件路径');
    process.exit(0);
  }
  const text = fs.existsSync(arg) ? fs.readFileSync(arg, 'utf8') : arg;
  const res = auditShortPost(text);
  console.log(`📊 发帖体检总分: ${res.totalScore}/100 (${res.grade}级) | X加权字数: ${res.weightedLength}/280`);
  console.log(
    `   合规8红线:${res.subScores.compliance} | 去AI味:${res.subScores.deAi} | 主线垂直:${res.subScores.vertical} | 呼吸感:${res.subScores.readability} | 钩子交付:${res.subScores.hook}`
  );
  if (res.cadence) {
    console.log(`⏰ 当前节奏: [${res.cadence.beijingTime}] ${res.cadence.windowLabel} | ${res.cadence.spacingLabel}`);
  }
  if (res.highlights.length) {
    console.log('✅ 亮点:');
    res.highlights.forEach((h) => console.log('  •', h));
  }
  if (res.issues.length) {
    console.log('⚠️ 待优化:');
    res.issues.forEach((it) =>
      console.log(`  [${it.severity}] ${it.category}: ${it.reason} (${it.match})\n      建议: ${it.fix}`)
    );
  }
}
