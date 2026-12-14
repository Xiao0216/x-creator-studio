#!/usr/bin/env node
/**
 * 每日发帖内容检测（Pre-Flight Auditor）+ 测评短贴生成器
 * - X 官方加权字数检测（CJK/Emoji=2，URL=23，280 标准折叠线）
 * - X 算法防降权检查（主推外链警告、标签/提及堆砌、违规诱导词）
 * - 四维去 AI 味实时规则扫描（对齐 rules/de_ai_writing.md）
 * - 活人感与实测证据加分（对齐 rules/VOICE_PROFILE.md）
 * - 参考推文/GitHub 自动解析 + 4 套即发即用短贴/Thread 生成 + 本地归档
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHORT_POSTS_DIR = path.join(ROOT, 'data', 'short_posts');

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * X official weighted character length:
 * - URLs count as 23 chars each
 * - CJK / full-width / emoji count as 2
 * - ASCII / Latin count as 1
 */
export function xWeightedLength(text = '') {
  const s = String(text || '');
  const urlRe = /https?:\/\/\S+/gi;
  let urls = 0;
  const withoutUrls = s.replace(urlRe, () => {
    urls++;
    return '';
  });
  let weight = urls * 23;
  for (const ch of withoutUrls) {
    const cp = ch.codePointAt(0);
    if (
      (cp >= 0x1100 && cp <= 0x11ff) ||
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xac00 && cp <= 0xd7af) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      cp >= 0x1f000
    ) {
      weight += 2;
    } else {
      weight += 1;
    }
  }
  return weight;
}

const AI_PATTERNS = [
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
];

const BAN_RISK_PATTERNS = [
  { regex: /(互关|回关|必回|互赞|互转|刷量|自动点赞|自动回复脚本)/g, label: '疑似诱导互动 / 刷量词（X 限流高危）' },
  { regex: /(私信领|扣1免费领|评论区扣1发你)/g, label: '营销号诱导引流话术（极易触发低质折叠）' },
];

export function splitLinksToReply(text = '') {
  const urls = [...new Set(String(text).match(/https?:\/\/\S+/gi) || [])];
  if (urls.length === 0) return { mainText: text, replyText: '', extractedUrls: [] };
  const cleaned = String(text)
    .replace(/\n?\s*https?:\/\/\S+/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const replyText = `项目 / 参考链接放 1 楼防主推降权：\n${urls.join('\n')}`;
  return { mainText: cleaned, replyText, extractedUrls: urls };
}

export function auditShortPost(text = '', options = {}) {
  const raw = String(text || '').trim();
  const isReply = !!options.isReply;
  const issues = [];
  const highlights = [];

  if (!raw) {
    return {
      totalScore: 0,
      grade: 'C',
      weightedLength: 0,
      charLength: 0,
      firstLineLength: 0,
      subScores: { compliance: 0, deAi: 0, readability: 0, hook: 0 },
      issues: [{ severity: 'error', category: '内容为空', match: '', reason: '请先输入或生成待检测的推文内容。', fix: '' }],
      highlights: [],
      extractedUrls: [],
      autoSplit: { mainText: '', replyText: '' },
    };
  }

  const weighted = xWeightedLength(raw);
  const lines = raw.split(/\r?\n/);
  const nonEmptyLines = lines.filter((l) => l.trim() !== '');
  const firstLine = nonEmptyLines[0] || '';
  const urls = raw.match(/https?:\/\/\S+/gi) || [];
  const hashtags = raw.match(/#[^\s#]+/g) || [];
  const mentions = raw.match(/@[A-Za-z0-9_]+/g) || [];

  let compliance = 100;
  let deAi = 100;
  let readability = 100;
  let hook = 65;

  // 1. X Compliance & Algorithm Checks
  if (!isReply && urls.length > 0) {
    compliance -= 22;
    issues.push({
      severity: 'warn',
      category: '算法降权预警',
      match: urls[0],
      reason: `主推文直接包含 ${urls.length} 个外链，X 推荐算法会明显压低带外链主推的初始曝光。`,
      fix: '点击「一键抽离外链到 1 楼」，主推纯文字+实测图/视频，1 楼自评放 GitHub/参考链接。',
    });
  } else if (!isReply) {
    highlights.push('主推文不含外链，有利于 X 信息流自然冷启动推流');
  }

  if (hashtags.length > 2) {
    compliance -= 15;
    issues.push({
      severity: 'warn',
      category: '标签过多',
      match: hashtags.join(' '),
      reason: `包含 ${hashtags.length} 个 #Hashtag，X 上超过 2 个标签容易被判营销号降权。`,
      fix: '删到 0–1 个或全部去掉，正文自然出现关键词即可被搜索收录。',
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
      compliance -= 25;
      issues.push({
        severity: 'error',
        category: '合规风险',
        match: hits.join(' / '),
        reason: rule.label,
        fix: '改用自然真诚的讨论式提问，避免触发平台反作弊规则。',
      });
    }
  }

  if (weighted > 280) {
    readability -= weighted > 560 ? 18 : 8;
    issues.push({
      severity: weighted > 560 ? 'warn' : 'tip',
      category: '长度折叠提醒',
      match: `X 加权 ${weighted} / 280`,
      reason:
        weighted > 560
          ? '超过 560 加权字符，手机信息流会被折叠，适合拆成 2–3 条精华 Thread。'
          : '略超标准 280 折叠线（蓝标可发，但会显示「显示更多」），确保前 3 行足够抓人。',
      fix: '精简冗余修饰或拆成「主推结论 + 2楼实测细节」。',
    });
  } else {
    highlights.push(`X 加权字数 ${weighted}/280，手机端一屏完整展示无折叠`);
  }

  // 2. Four-Dimension De-AI Scan
  let aiHitsCount = 0;
  for (const rule of AI_PATTERNS) {
    const matches = [...raw.matchAll(rule.regex)].map((m) => m[0]);
    if (matches.length > 0) {
      aiHitsCount += matches.length;
      deAi -= Math.min(30, rule.penalty * matches.length);
      issues.push({
        severity: matches.length >= 2 ? 'error' : 'warn',
        category: `AI 味 · ${rule.dim}`,
        match: [...new Set(matches)].join(' / '),
        reason: `命中「${rule.label}」（${matches.length} 处），读起来有明显大模型模板感。`,
        fix: rule.fix,
      });
    }
  }
  if (aiHitsCount === 0) {
    highlights.push('四维去 AI 味扫描 0 命中，表达自然像真人手写');
  }

  // 3. Readability & Mobile Rhythm
  const longParas = nonEmptyLines.filter((l) => l.length > 90);
  if (longParas.length > 0) {
    readability -= Math.min(25, longParas.length * 10);
    issues.push({
      severity: 'warn',
      category: '排版呼吸感',
      match: longParas[0].slice(0, 28) + '...',
      reason: `有 ${longParas.length} 段超过 90 字未换行，手机端阅读压迫感强，容易划走。`,
      fix: '每 1–2 句空一行，关键实测指标用「•」要点列出。',
    });
  } else if (nonEmptyLines.length >= 3) {
    highlights.push('短句分段清晰，移动端扫读节奏舒适');
  }

  // 4. Hook, Evidence & Persona Voice (@Jinshen0716)
  if (firstLine.length >= 8 && firstLine.length <= 42) {
    hook += 12;
    highlights.push('首行短促有力，适合信息流一眼停顿');
  } else if (firstLine.length > 52) {
    hook -= 10;
    issues.push({
      severity: 'tip',
      category: '首行钩子过长',
      match: firstLine.slice(0, 32) + '...',
      reason: `首行 ${firstLine.length} 字偏长，手机端容易换行削弱冲击力。`,
      fix: '把最反常识或最有结果的 1 句话压在 25 字以内放第一行。',
    });
  }

  const hasConcreteMetrics = /(\d+(?:\.\d+)?\s*(?:%|ms|s|秒|分钟|GB|MB|KB|B|倍|星|万|个|种|次|RTF))/i.test(raw);
  if (hasConcreteMetrics) {
    hook += 14;
    highlights.push('包含具体实测数字/硬核指标，可信度与收藏意愿高');
  } else {
    hook -= 12;
    issues.push({
      severity: 'warn',
      category: '缺少实测硬指标',
      match: '未检测到具体数字/耗时/显存数据',
      reason: '测评类帖子没有具体指标（显存、耗时、错误率、具体用例）很难拿到高书签率。',
      fix: '补上至少 2 个真实测出来的数字（如显存占用、生成耗时、多音字命中率）。',
    });
  }

  const hasQuestionOrCTA = /[？?]|评论区|测什么|试过|觉得|聊聊|点题/.test(raw);
  if (hasQuestionOrCTA) {
    hook += 9;
    highlights.push('带有自然互动收口，有利于撬动评论区讨论');
  } else {
    issues.push({
      severity: 'tip',
      category: '互动钩子可加强',
      match: '结尾缺少提问/互动引导',
      reason: 'X 算法极看重回复互动（Reply 权重远高于点赞）。',
      fix: '结尾加一句自然的真实提问（如「你们测过哪款中文配音不翻车？」）。',
    });
  }

  compliance = Math.max(0, Math.min(100, compliance));
  deAi = Math.max(0, Math.min(100, deAi));
  readability = Math.max(0, Math.min(100, readability));
  hook = Math.max(0, Math.min(100, hook));

  const totalScore = Math.round(compliance * 0.28 + deAi * 0.30 + readability * 0.18 + hook * 0.24);
  const grade = totalScore >= 90 ? 'S' : totalScore >= 80 ? 'A' : totalScore >= 65 ? 'B' : 'C';

  return {
    totalScore,
    grade,
    weightedLength: weighted,
    charLength: raw.length,
    firstLineLength: firstLine.length,
    subScores: { compliance, deAi, readability, hook },
    issues,
    highlights,
    extractedUrls: urls,
    autoSplit: splitLinksToReply(raw),
  };
}

export async function inspectReferenceUrl(url = '') {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) throw new Error('请提供有效的参考链接');

  // X / Twitter status URL via public fxtwitter API
  const xMatch = cleanUrl.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
  if (xMatch) {
    const [, user, id] = xMatch;
    const res = await fetch(`https://api.fxtwitter.com/${user}/status/${id}`, {
      headers: { 'User-Agent': 'curl/8.0' },
    });
    if (!res.ok) throw new Error(`拉取推文失败: HTTP ${res.status}`);
    const data = await res.json();
    const tw = data.tweet || {};
    const ghMatch = String(tw.text || '').match(/https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i);
    let github = null;
    if (ghMatch) {
      try {
        github = await inspectReferenceUrl(ghMatch[0]);
      } catch {}
    }
    return {
      type: 'x-status',
      url: cleanUrl,
      author: `@${tw.author?.screen_name || user}`,
      authorName: tw.author?.name || user,
      text: tw.text || '',
      metrics: {
        views: tw.views || 0,
        likes: tw.likes || 0,
        retweets: tw.retweets || 0,
        bookmarks: tw.bookmarks || 0,
      },
      github,
    };
  }

  // GitHub repository URL via public GitHub API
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

export function generateShortPostVariants({
  topic = '',
  sourceUrl = '',
  repoUrl = '',
  verdict = '',
  metrics = '',
  pitfalls = '',
  day = 4,
}) {
  const name = topic.trim() || '这个爆火开源项目';
  const metricLines = String(metrics || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pitfallLines = String(pitfalls || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const summaryVerdict = verdict.trim() || '真机跑完，整体能打，但有几个坑官方和搬运帖根本没提。';
  const linkFooter = [repoUrl, sourceUrl].filter(Boolean).join('\n');

  const mBlock = metricLines.length
    ? metricLines.slice(0, 4).map((m) => `• ${m}`).join('\n')
    : '• 本地真机实测通过\n• 建议补入你的具体显存/耗时数据';

  const pLine = pitfallLines[0] || '注意看清默认模型协议与硬件显存门槛';
  const pBlock = pitfallLines.length
    ? pitfallLines.slice(0, 3).map((p) => `• ${p}`).join('\n')
    : `• ${pLine}`;

  const rawVariants = [
    {
      id: 'hands-on-single',
      label: '硬核实测单推（高书签）',
      mainText: `刷爆时间线的 ${name}，我直接在本机硬测了一遍。\n\n${summaryVerdict}\n\n实测硬指标：\n${mBlock}\n\n最大避坑点：${pLine}\n\n你们测过同类工具里最好用的是哪个？链接放 1 楼 👇`,
      replyText: linkFooter
        ? `开源项目 / 原帖参考放 1 楼（防主推降权）：\n${linkFooter}\n实测音频和完整指标记录我都留了档，想看哪项细节评论区说！`
        : '想看具体测试参数或踩坑报错的友友直接评论区问！',
    },
    {
      id: 'pitfall-contrast',
      label: '反差避坑版（@Jinshen0716 口吻）',
      mainText: `别光看别人吹 ${name}「全免费无敌」了，我自己真机跑完说几句大实话(差点直接信了宣传语)。\n\n${mBlock}\n\n劝退/避坑点先摆明：\n${pBlock}\n\n结论：${summaryVerdict} 链接放评论区 1 楼，省得你们踩重复的坑 👇`,
      replyText: linkFooter
        ? `仓库和参考来源放这里：\n${linkFooter}`
        : '评论区聊聊你本地跑下来的真实体感？',
    },
    {
      id: 'review-thread',
      label: '3 条精华测评 Thread',
      mainText: `【1/3】今天把全网刷屏的 ${name} 拉到本地真机测了一遍，不转发二手通稿，直接上实测结论：\n\n${summaryVerdict}\n\n下面 2 条直接放中文实测表现 + 显存/内存占用 + 隐藏协议坑 🧵👇`,
      threadItems: [
        `【2/3】大家最关心的硬指标实测：\n${mBlock}\n\n(全程本地离线实跑，没有任何云端 API 兜底)`,
        `【3/3】动手前一定要先看的避坑清单：\n${pBlock}\n\n开源地址放这里：${repoUrl || sourceUrl || '（填入链接）'}\nDay ${day}/90 实测打卡，下一期想测什么评论区直接点题！`,
      ],
      replyText: linkFooter ? `完整参考链接：\n${linkFooter}` : '',
    },
    {
      id: 'quick-card',
      label: '超短一屏爆款版（≤280加权）',
      mainText: `真机实测了爆火的 ${name}：\n\n${metricLines.slice(0, 3).map((m) => `• ${m}`).join('\n') || '• 实测可本地跑通'}\n\n坑点：${pLine}\n\n值不值得装？${summaryVerdict} 开源地址放 1 楼 👇`,
      replyText: linkFooter ? `开源仓库放 1 楼：\n${linkFooter}` : '',
    },
  ];

  return rawVariants.map((v) => ({
    ...v,
    audit: auditShortPost(v.mainText),
  }));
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
  const today = getTodayStr();
  const store = loadShortPostsHistory();
  const id = record.id || `${today}_${Date.now()}`;
  const audited = auditShortPost(record.mainText || '');
  const entry = {
    id,
    date: record.date || today,
    title: record.title || (record.mainText || '').split('\n')[0].slice(0, 32) || '每日短推',
    sourceUrl: record.sourceUrl || '',
    repoUrl: record.repoUrl || '',
    mainText: record.mainText || '',
    replyText: record.replyText || '',
    threadItems: record.threadItems || [],
    assets: record.assets || [],
    audit: audited,
    savedAt: new Date().toISOString(),
  };

  store.items = [entry, ...(store.items || []).filter((x) => x.id !== id)].slice(0, 50);
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(path.join(SHORT_POSTS_DIR, 'latest.json'), JSON.stringify(store, null, 2) + '\n', 'utf8');
  return entry;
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
  console.log(`   合规:${res.subScores.compliance} | 去AI味:${res.subScores.deAi} | 可读性:${res.subScores.readability} | 钩子证据:${res.subScores.hook}`);
  if (res.highlights.length) {
    console.log('✅ 亮点:');
    res.highlights.forEach((h) => console.log('  •', h));
  }
  if (res.issues.length) {
    console.log('⚠️ 待优化:');
    res.issues.forEach((it) => console.log(`  [${it.severity}] ${it.category}: ${it.reason} (${it.match})\n      建议: ${it.fix}`));
  }
}
