#!/usr/bin/env node
/**
 * HushAI RSI · Phase 2 Pre-Publish Inner Loop
 * Zero-dependency Node ESM.
 *
 * Strictly acyclic imports: genome -> episodes -> audit_post -> reward_attribute -> inner_loop.
 * - auditLongArticle(): unified 5-dim long-form auditor (De-AI + secondary-AI-taste + VOICE_PROFILE + rhythm + Evidence/Privacy + compliance)
 * - runHookTournament(): K=3 distinct hookType arms + Jaccard < 0.35 diversity + budgeted 1-pass Shadow Critic
 * - captureEditDiffPreference(): normalized Levenshtein editDistance + removed AI phrases -> episodes.jsonl
 */
import fs from 'node:fs';
import path from 'node:path';
import * as auditMod from '../audit_post.mjs';
import { appendEpisode } from './episodes.mjs';
import { loadGenome } from './genome.mjs';
import { checkJaccardDiversity, detectSecondaryAiTaste } from './reward_attribute.mjs';

const { auditShortPost } = auditMod;

const FALLBACK_AI_PATTERNS = [
  {
    id: 'ai-prompt-leak',
    dim: 'AI 提示词残留',
    label: '明显大模型对话残留 / 机械连接套话',
    regex: /(好的[，,]?\s*以下为你|当然可以[，,！!]|作为\s*(?:一名|一个)?\s*AI|综上所述|总而言之|不仅如此|至关重要|希望这能帮到你|希望对你有帮助|值得注意的是)/gi,
    penalty: 16,
    fix: '彻底删掉 AI 助手口癖和总结套话。',
  },
  {
    id: 'ai-flip',
    dim: '结构与逻辑腔',
    label: '翻案腔 / 虚空立靶',
    regex: /(不是[^，。！？\n]{1,16}而是|看似[^，。！？\n]{1,14}实则|没有[^，。！？\n]{1,10}不等于)/g,
    penalty: 10,
    fix: '删掉强行制造起伏的「不是…而是…」，直接说实测事实。',
  },
  {
    id: 'ai-preview',
    dim: '结构与逻辑腔',
    label: '预告式起手式',
    regex: /(先说结论[：:]?|就两点[：:]?|一句话[：:]?|总结一下[：:]?|核心在于|关键在于|一步步拆开)/g,
    penalty: 8,
    fix: '砍掉报数起手，直接抛出核心结果。',
  },
  {
    id: 'ai-abstract',
    dim: '结构与逻辑腔',
    label: '抽象占位符 / 互联网黑话',
    regex: /(底层逻辑|闭环|抓手|赋能|生态位|认知差|那条线|中间一环|最后落点)/g,
    penalty: 9,
    fix: '换回大白话和具体实测数字。',
  },
  {
    id: 'ai-elevate',
    dim: '措辞与用力过猛',
    label: '强行拔高 / 夸张重词',
    regex: /(归根结底|死死锁住|掰开揉碎|一刀切开|戳人肺管子|降维打击|核弹级)/g,
    penalty: 10,
    fix: '换成日常克制动词与真实数字。',
  },
  {
    id: 'ai-translate',
    dim: '句法与翻译腔',
    label: '翻译腔 / 书面冗余词',
    regex: /(对于[^，。！？\n]{1,12}来说|当[^，。！？\n]{2,16}时[，,]|(?:^|[。！？\n])(?:然而|因此)[，,]|作为一名|基于[^，。！？\n]{1,10}进行)/g,
    penalty: 7,
    fix: '改成口语短句，去掉书面路标词。',
  },
  {
    id: 'ai-customer',
    dim: '语气与完美人设',
    label: '完美端水 / 客服祝福腔',
    regex: /(既要[^，。！？\n]{1,14}也要|各有利弊|取决于你的具体需求|你值得|睡吧，我守着)/g,
    penalty: 10,
    fix: '给出明确态度和取舍边界。',
  },
];

const FALLBACK_BAN_RISK_PATTERNS = [
  {
    regex: /(互关|回关|必回|互赞|互转|刷量|买粉|批量关注|自动点赞|自动回复脚本)/g,
    label: '红线 1：互关/刷量/自动化互动词（极高封号风险）',
    penalty: 32,
  },
  {
    regex: /(私信领|扣1免费领|评论区扣1发你|转发抽奖领|点个赞私发)/g,
    label: '红线 2：低质营销号诱导引流话术',
    penalty: 24,
  },
  {
    regex: /(空投返佣|百倍币|土狗盘|合约带单|翻墙节点返佣|暗网|色情|擦边福利)/g,
    label: '红线 8：高敏灰产/敏感词',
    penalty: 35,
  },
];

const FALLBACK_EMPTY_BAIT_PATTERN =
  /(你觉得呢[？?]?|你怎么看[？?]?|评论区告诉我[！!。]?|评论区聊聊[吧！!？?]?|欢迎(?:在)?评论区(?:留言|讨论)|大家怎么看[？?]?|说说你的看法)/g;

const PLACEHOLDER_RE =
  /(?:<UNVERIFIED[^>]*>|<VERIFY[^>]*>|\[(?:填入|待真机实测|待补充|待人工|待实测|此处粘贴|填写|TODO)[^\]]*\]|\bTODO\s*[:：]|待实测填入|（待补充[^）]*）)/gi;

const PRIVACY_LEAK_PATTERNS = [
  { id: 'local-mac-path', label: '本地 macOS 用户目录路径泄露', regex: /\/Users\/[A-Za-z0-9_.-]+\/[^\s`"')>\]]*/g },
  { id: 'local-linux-path', label: '本地 Linux 用户目录路径泄露', regex: /\/home\/[A-Za-z0-9_.-]+\/[^\s`"')>\]]*/g },
  { id: 'local-win-path', label: '本地 Windows 用户目录路径泄露', regex: /[A-Za-z]:\\Users\\[A-Za-z0-9_.-]+\\[^\s`"')>\]]*/g },
  { id: 'api-key', label: '疑似 API Key / Token 泄露', regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{25,})\b/g },
  { id: 'cn-phone', label: '疑似手机号泄露', regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g },
  {
    id: 'email',
    label: '疑似个人邮箱泄露',
    regex: /\b[A-Za-z0-9._%+-]+@(?!example\.com\b|email\.com\b|yourdomain\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi,
  },
];

const CANDID_VOICE_RE =
  /(说实话|嘴硬|认账|翻车|踩坑|手搓|摊开|真机|实测|抄作业|省心|折腾|卡死|报错|排障|硬核|自嘲)/g;
const PEER_TONE_RE = /(友友们|各位|大家|评论区|一起看|帮你看|互相监督|同路人)/g;
const PARENTHETICAL_OS_RE = /(?:（[^）\n]{6,85}）|\([^)\n]{8,85}\))/g;
const PREACHY_GURU_RE =
  /(今天教你一招|很多人不懂底层逻辑|你必须看懂这三层|听我一句劝|教你们做人|全网唯一|业内天花板|顶级大佬|降维碾压|不看后悔一辈子)/g;

function stripFrontmatter(md = '') {
  return String(md || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

function stripFencedCodeBlocks(md = '') {
  return String(md || '').replace(/```[\s\S]*?```/g, '\n');
}

function countMarkdownTables(body = '') {
  const lines = String(body || '').split(/\r?\n/);
  let inFence = false;
  let count = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i].trim();
    if (/^```/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (l.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      count++;
      while (i + 1 < lines.length && lines[i + 1].includes('|')) i++;
    }
  }
  return count;
}

function getActiveAiPatterns(genome) {
  const base = Array.isArray(auditMod.AI_PATTERNS) && auditMod.AI_PATTERNS.length ? auditMod.AI_PATTERNS : FALLBACK_AI_PATTERNS;
  const penalties = genome?.audit?.aiPatternPenalties || {};
  return base.map((p) => ({
    ...p,
    penalty: Number(penalties[p.id] ?? p.penalty ?? 8),
  }));
}

function getActiveBanPatterns() {
  return Array.isArray(auditMod.BAN_RISK_PATTERNS) && auditMod.BAN_RISK_PATTERNS.length
    ? auditMod.BAN_RISK_PATTERNS
    : FALLBACK_BAN_RISK_PATTERNS;
}

function getEmptyBaitRegex() {
  return auditMod.EMPTY_BAIT_PATTERN instanceof RegExp ? auditMod.EMPTY_BAIT_PATTERN : FALLBACK_EMPTY_BAIT_PATTERN;
}

/**
 * Unified Long-Form Pre-Publish Auditor (Phase 2 Inner Loop).
 */
export function auditLongArticle(markdown = '', { meta = {}, postDir = '', genome = null, mode = 'article', assetsDir = '' } = {}) {
  const g = genome || loadGenome();
  const raw = String(markdown || '');
  const fullBody = stripFrontmatter(raw).trim();
  const proseBody = stripFencedCodeBlocks(fullBody).trim();
  const charCount = proseBody.length;
  const minScore = Math.max(80, Number(g.audit?.longFormMinScore ?? 80));

  const issues = [];
  const blockers = [];
  const suggestions = [];

  if (charCount < 60) {
    blockers.push('正文内容为空或过短（< 60 字），无法通过长文体检门禁');
    return {
      ok: true,
      score: 0,
      grade: 'C',
      passedGate: false,
      minScore,
      subScores: { deAi: 0, voice: 0, rhythm: 0, evidence: 0, compliance: 0 },
      issues: [{ severity: 'error', dim: 'evidence', category: '正文缺失', match: '', reason: blockers[0] }],
      blockers,
      suggestions: ['先完成核心实测步骤与结论正文后再体检。'],
      stats: { charCount, headingsCount: 0, parentheticalOsCount: 0, tablesCount: 0 },
    };
  }

  let deAi = 100;
  let voice = 74;
  let rhythm = 100;
  let evidence = 100;
  let compliance = 100;

  // 1. De-AI 4-dim + secondary-AI-taste (length-calibrated for long-form essays)
  const aiPatterns = getActiveAiPatterns(g);
  const lengthScale = charCount >= 2500 ? 0.55 : charCount >= 1200 ? 0.75 : 1.0;
  const aiHitDetails = [];
  for (const rule of aiPatterns) {
    const re = new RegExp(rule.regex.source, rule.regex.flags);
    const matches = [...proseBody.matchAll(re)].map((m) => m[0]);
    if (!matches.length) continue;
    const isHardLeak = rule.id === 'ai-prompt-leak' || rule.id === 'ai-secondary-taste';
    const rawDeduct = isHardLeak
      ? Math.min(40, rule.penalty * matches.length)
      : Math.min(20, Math.round(rule.penalty * Math.min(matches.length, 3) * lengthScale));
    deAi -= rawDeduct;
    aiHitDetails.push(...matches);
    issues.push({
      severity: isHardLeak || matches.length >= 3 ? 'error' : 'warn',
      dim: 'deAi',
      category: `去 AI 味 · ${rule.dim || rule.id}`,
      match: [...new Set(matches)].slice(0, 4).join(' / '),
      reason: `长文正文命中「${rule.label}」（${matches.length} 处）`,
      fix: rule.fix || '改为大白话和真实实测细节。',
    });
    if (isHardLeak) {
      blockers.push(`命中高危 AI 残留「${rule.label}」: ${matches[0]}`);
    }
  }

  const secAi = detectSecondaryAiTaste(proseBody);
  if (secAi.hit) {
    const pen = Math.max(12, Number(g.audit?.aiPatternPenalties?.['ai-secondary-taste'] ?? 12));
    deAi -= Math.min(36, pen * secAi.count);
    issues.push({
      severity: 'error',
      dim: 'deAi',
      category: '二次 AI 味 · 短句否定再定义',
      match: secAi.matches.slice(0, 2).join(' / '),
      reason: `命中二次 AI 味固定三段式（「短句表态 + 否定旧说法 + 新定义」共 ${secAi.count} 处）`,
      fix: '拆掉刻意反转的短句金句腔，直接平实陈述实测因果。',
    });
    blockers.push(`命中二次 AI 味句式 (${secAi.matches[0].slice(0, 28)})`);
  }

  // 2. VOICE_PROFILE fingerprint signals
  const candidHits = [...new Set(proseBody.match(CANDID_VOICE_RE) || [])];
  const peerHits = [...new Set(proseBody.match(PEER_TONE_RE) || [])];
  const osHits = proseBody.match(PARENTHETICAL_OS_RE) || [];
  const preachyHits = proseBody.match(PREACHY_GURU_RE) || [];
  const hasConcreteNumbers = (proseBody.match(/\d+(?:\.\d+)?\s*(?:%|ms|s|秒|分钟|小时|天|GB|MB|KB|倍|万|次|步|条|篇|字|字符)/gi) || []).length;

  if (candidHits.length >= 3) voice += 12;
  else if (candidHits.length >= 1) voice += 6;
  else suggestions.push('适当补充一线真机实测/踩坑口语表达（如「说实话」「踩坑」「摊开」），增强本人辨识度。');

  if (osHits.length >= 1 && osHits.length <= 6) {
    voice += 8;
  } else if (osHits.length === 0) {
    suggestions.push('可在长文中自然穿插 1–3 处括号内心 OS / 自我吐槽，强化 @Jinshen0716 声纹。');
  } else if (osHits.length > 8) {
    voice -= 8;
    issues.push({
      severity: 'warn',
      dim: 'voice',
      category: '括号内心 OS 过密',
      match: `${osHits.length} 处`,
      reason: `全文出现 ${osHits.length} 处括号插话，超出 2–4 处甜区可能打断阅读流畅度。`,
      fix: '保留最有反差感的 2–5 处即可。',
    });
  }

  if (peerHits.length >= 1) voice += 4;
  if (hasConcreteNumbers >= 4) voice += 6;
  else {
    voice -= 6;
    suggestions.push('补充更多具体量化数字（耗时、显存、对比差值、验收 KPI）以拉高收藏率。');
  }

  if (preachyHits.length > 0) {
    voice -= Math.min(28, preachyHits.length * 14);
    issues.push({
      severity: 'error',
      dim: 'voice',
      category: '人设冲突 · 导师爹味/装腔词',
      match: [...new Set(preachyHits)].join(' / '),
      reason: '与 VOICE_PROFILE「不装大佬、一线前端手搓者」定位冲突。',
      fix: '删除布道式夸大词，改为客观摊开实测过程和局限。',
    });
  }

  // 3. Mobile Reading Rhythm
  const headings = proseBody.match(/^#{2,3}\s+.+$/gm) || [];
  const paragraphs = proseBody
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('![') && !p.startsWith('---') && !p.startsWith('>') && !/^[-*\d.]+\s+/.test(p));
  const denseParas = paragraphs.filter((p) => p.replace(/\*\*/g, '').length > 280);

  if (headings.length < 2 && charCount >= 800) {
    rhythm -= 16;
    issues.push({
      severity: 'warn',
      dim: 'rhythm',
      category: '移动端结构 · 缺少二级标题分段',
      match: `当前 ${headings.length} 个小节标题`,
      reason: '长文缺少清晰的 ## / ### 小节锚点，手机端扫读负担重。',
      fix: '每 400–800 字拆一个清晰的 ## 小节标题。',
    });
  }
  if (denseParas.length > 0) {
    rhythm -= Math.min(24, denseParas.length * 7);
    issues.push({
      severity: 'warn',
      dim: 'rhythm',
      category: '移动端呼吸感 · 长段落黑字墙 (>280字)',
      match: `${denseParas.length} 段超 280 字（如：${denseParas[0].slice(0, 24)}…）`,
      reason: '单段超过 280 字在 X 手机端会形成密不透风的文字墙。',
      fix: '拆成 2–4 行短段或列表要点。',
    });
  }
  if (charCount < 600) {
    rhythm -= 14;
    suggestions.push(`当前有效正文约 ${charCount} 字，X Article 高收藏区间通常为 2000–4500 字。`);
  }

  // 4. Evidence & Privacy Gate (scans FULL body including code blocks!)
  const placeholders = [...new Set(fullBody.match(PLACEHOLDER_RE) || [])];
  if (placeholders.length > 0) {
    evidence -= Math.min(60, placeholders.length * 25);
    const msg = `存在未核验占位符 (${placeholders.slice(0, 3).join(' / ')})`;
    blockers.push(msg);
    issues.push({
      severity: 'error',
      dim: 'evidence',
      category: 'Evidence Gate · 未替换占位符',
      match: placeholders.slice(0, 3).join(' / '),
      reason: msg,
      fix: '完成真机实测并替换为真实数据或删除占位符。',
    });
  }

  for (const leak of PRIVACY_LEAK_PATTERNS) {
    const re = new RegExp(leak.regex.source, leak.regex.flags);
    const hits = [...new Set(fullBody.match(re) || [])];
    if (hits.length > 0) {
      evidence -= 40;
      const msg = `${leak.label}: ${hits[0].slice(0, 36)}`;
      blockers.push(msg);
      issues.push({
        severity: 'error',
        dim: 'evidence',
        category: '隐私安全门禁 · 敏感信息泄露拦截',
        match: hits.slice(0, 2).join(' / '),
        reason: msg,
        fix: '立即脱敏删除本机路径、邮箱、手机号或密钥再发布。',
      });
    }
  }

  const tablesCount = countMarkdownTables(fullBody);
  const assetsDirRel = assetsDir || (mode === 'chronicle' ? 'assets' : '03_assets');
  if (postDir && fs.existsSync(postDir)) {
    const coverRel = path.join(assetsDirRel, '00_cover.png');
    const coverPath = path.join(postDir, coverRel);
    if (!fs.existsSync(coverPath)) {
      evidence -= 15;
      blockers.push(`缺少 5:2 封面图 (${coverRel})`);
      issues.push({
        severity: 'error',
        dim: 'evidence',
        category: '资产完整性 · 缺少封面图',
        match: coverRel,
        reason: '未找到 2000×800 封面图。',
        fix: '先经 Gemini 网页版出图或运行封面渲染脚本。',
      });
    }

    const imgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
    const missingImgs = [];
    let m;
    while ((m = imgRe.exec(fullBody)) !== null) {
      const rel = m[1].trim();
      if (/^https?:\/\//i.test(rel)) continue;
      if (!fs.existsSync(path.resolve(postDir, rel))) missingImgs.push(rel);
    }
    if (missingImgs.length > 0) {
      evidence -= Math.min(40, missingImgs.length * 15);
      blockers.push(`缺少 ${missingImgs.length} 张本地实测配图: ${missingImgs.join('、')}`);
      issues.push({
        severity: 'error',
        dim: 'evidence',
        category: '资产完整性 · 缺失实测截图',
        match: missingImgs.join(' / '),
        reason: `正文引用的本地配图不存在`,
        fix: '补齐真实截图放入 03_assets/。',
      });
    }

    const missingTables = [];
    for (let i = 1; i <= tablesCount; i++) {
      const rel = path.join('03_assets', `table_${String(i).padStart(2, '0')}.png`);
      if (!fs.existsSync(path.resolve(postDir, rel))) missingTables.push(rel);
    }
    if (missingTables.length > 0) {
      evidence -= Math.min(20, missingTables.length * 10);
      issues.push({
        severity: 'warn',
        dim: 'evidence',
        category: '表格卡片图未渲染',
        match: missingTables.join(' / '),
        reason: 'X Article 对原生 Markdown 表格支持差，需先转成高清 PNG 卡片图。',
        fix: `运行 npm run render-tables -- ${path.basename(postDir)}`,
      });
    }
  }

  // 5. Compliance (Red Lines)
  for (const rule of getActiveBanPatterns()) {
    const re = new RegExp(rule.regex.source, rule.regex.flags);
    const hits = fullBody.match(re);
    if (hits) {
      compliance -= rule.penalty || 30;
      const msg = `${rule.label} (${[...new Set(hits)].join('/')})`;
      blockers.push(msg);
      issues.push({
        severity: 'error',
        dim: 'compliance',
        category: '8 红线高危拦截',
        match: [...new Set(hits)].join(' / '),
        reason: rule.label,
        fix: '立即删除违规引流或高敏词。',
      });
    }
  }

  const baitRe = new RegExp(getEmptyBaitRegex().source, getEmptyBaitRegex().flags);
  const baitHits = proseBody.match(baitRe);
  if (baitHits) {
    compliance -= 12;
    issues.push({
      severity: 'warn',
      dim: 'compliance',
      category: '红线 4 · 空洞钓评论结尾',
      match: [...new Set(baitHits)].join(' / '),
      reason: '结尾含空洞钓评论话术，易被算法降权。',
      fix: '换成具体交付物或业务实操问题。',
    });
  }

  const clampScore = (n) => Math.max(0, Math.min(100, Math.round(n)));
  const subScores = {
    deAi: clampScore(deAi),
    voice: clampScore(voice),
    rhythm: clampScore(rhythm),
    evidence: clampScore(evidence),
    compliance: clampScore(compliance),
  };

  const score = clampScore(
    subScores.deAi * 0.28 +
      subScores.voice * 0.20 +
      subScores.rhythm * 0.14 +
      subScores.evidence * 0.20 +
      subScores.compliance * 0.18
  );
  const grade = score >= 90 ? 'S' : score >= 82 ? 'A' : score >= 70 ? 'B' : 'C';
  const passedGate =
    blockers.length === 0 &&
    score >= minScore &&
    subScores.deAi >= 80 &&
    subScores.compliance >= 90 &&
    subScores.evidence >= 80;

  return {
    ok: true,
    score,
    grade,
    passedGate,
    minScore,
    subScores,
    issues,
    blockers,
    suggestions,
    stats: {
      charCount,
      headingsCount: headings.length,
      parentheticalOsCount: osHits.length,
      denseParagraphsCount: denseParas.length,
      tablesCount,
      title: meta?.articleTitle || meta?.shortTitle || '',
    },
  };
}

function extractBodySignals(articleBody = '') {
  const clean = stripFencedCodeBlocks(stripFrontmatter(articleBody));
  const metricMatches = (clean.match(/\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|ms|s|秒|分钟|小时|天|GB|MB|倍|万|条|道|个|步|字|字符)/gi) || [])
    .map((s) => s.trim())
    .slice(0, 4);
  const headingMatches = (clean.match(/^###?\s+(.+)$/gm) || [])
    .map((h) => h.replace(/^###?\s+/, '').trim())
    .slice(0, 3);
  return { metricMatches, headingMatches };
}

function buildBuiltinHookCandidate(hookType, topic, bodySignals, variantIdx = 0) {
  const cleanTopic = String(topic || '开源 AI 工具').trim().slice(0, 42);
  const m1 = bodySignals.metricMatches[0] || '3 组真实场景';
  const m2 = bodySignals.metricMatches[1] || '完整对比日志';
  const h1 = bodySignals.headingMatches[0] || '本机环境搭建与实跑对比';

  const templates = {
    'contrast-metric': [
      `别光刷热搜吹「${cleanTopic}」了，我拉到本机真机跑完 ${m1}，结果跟宣传差了一大截。\n\n• 真实压测数据：${m1} / ${m2}\n• 核心结论：能省一半返工时间，但有明确边界\n\n完整对比表、脚本和复现命令全放长文，源码入口放 1 楼 👇`,
      `全网都在夸「${cleanTopic}」，实跑 ${m1} 之后我先泼半盆冷水。\n\n亮点和短板我都记了账：${m2} 表现超预期，边界条件却很少有人提。\n\n真实终端截图与可复制配置已打包进长文，1 楼附一手地址 👇`,
    ],
    'pitfall-first': [
      `想上手「${cleanTopic}」先别急着装，这 2 个隐藏坑足够让你白折腾一晚上。\n\n我自己本地排障才摸清门道，重点卡在「${h1}」这一步。\n\n不想自己踩雷瞎试错的，直接拿下面长文里的避坑清单与修复命令抄作业 👇`,
      `上手「${cleanTopic}」最容易翻车的根本不在安装，而是跑通后的稳定性边界。\n\n把我自己踩过的报错和绕坑步骤全记了下来，照着排障清单 5 分钟就能避开。\n\n完整排错笔记与配置文件整理好了，1 楼直达开源地址 👇`,
    ],
    'step-copy': [
      `我把「${cleanTopic}」拆成 3 步照抄模板，本机 10 分钟就能复现同款效果。\n\n1. 先跑最小隔离环境，别污染全局配置\n2. 套用实测参数直接出结果（附 ${m1} 记录）\n3. 按自检清单收尾防翻车\n\n完整命令、提示词和实测截图全在下方长文，跑不通直接贴报错我帮你看 👇`,
      `不讲虚的，整理了一份「${cleanTopic}」开箱即用实操手册。\n\n从零配置到跑通「${h1}」，每一步都留了终端输出和可直接复制的参数表。\n\n想省掉摸索时间的先收藏长文，开源仓库链接我放在评论区 1 楼 👇`,
    ],
    'story-scar': [
      `原本以为「${cleanTopic}」半小时就能测完交差，结果盯着终端排错改到半夜才算真服气。\n\n好消息是把这套流程彻底跑顺了，顺手留了一套 ${m1} 真实对比记录。\n\n这期公开实验把翻车过程和最终能跑通的方案一次性摊开，完整长文在下方 👇`,
      `普通前端不拼抢首发，把「${cleanTopic}」老老实实拉到本地从头测了一遍。\n\n中间推倒重来过一次，但也顺手摸清了哪些场景真能提效、哪些直接劝退。\n\n全流程截图、配置模板和避坑复盘都在下方长文，源码放 1 楼 👇`,
    ],
  };

  const bank = templates[hookType] || templates['contrast-metric'];
  return bank[variantIdx % bank.length];
}

function runShadowCriticPass(candidateText, audit) {
  const notes = [];
  let delta = 0;
  const secAi = detectSecondaryAiTaste(candidateText);
  if (secAi.hit) {
    delta -= 18;
    notes.push('命中二次 AI 味反转句式，建议改写');
  }
  const firstLine = String(candidateText || '').split(/\r?\n/)[0] || '';
  if (firstLine.length > 34) {
    delta -= 5;
    notes.push(`首行 ${firstLine.length} 字略长，建议压至 28 字内`);
  } else if (firstLine.length >= 10 && firstLine.length <= 28) {
    delta += 4;
    notes.push('首行短促有反差，停留钩子强');
  }
  if (audit.subScores.compliance >= 95 && audit.subScores.deAi >= 95) {
    delta += 4;
    notes.push('零红线零 AI 味');
  }
  if (audit.issues.length > 0) {
    notes.push(`待优化: ${audit.issues[0].category}`);
  }
  return {
    delta,
    criticNote: notes.join('；') || '结构清晰，可直接选用',
  };
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Hook 生成超时 (${ms}ms)`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * K=3 Hook/Teaser Candidate Tournament across 3 distinct hookType arms
 * with pairwise 4-gram Jaccard < 0.35 diversity & budgeted 1-pass Shadow Critic.
 */
export async function runHookTournament({
  topic = '',
  articleBody = '',
  category = 'ai-lab',
  engine = 'builtin',
  genome = null,
  generatorFn = null,
  recordEpisode = true,
  criticRounds = 1,
  timeoutMs = 30000,
} = {}) {
  const g = genome || loadGenome();
  const cleanTopic = String(topic || '').trim() || '本地真机实测开源 AI 工具';
  const priors = g.generation?.hookArmPriors || {
    'contrast-metric': 1.0,
    'pitfall-first': 1.0,
    'step-copy': 1.0,
    'story-scar': 1.0,
  };
  const orderedArms = Object.entries(priors)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([arm]) => arm);
  const fallbackArms = ['contrast-metric', 'pitfall-first', 'step-copy', 'story-scar'];
  const selectedArms = [...new Set([...orderedArms, ...fallbackArms])].slice(0, 3);

  const bodySignals = extractBodySignals(articleBody);
  const effTimeout = Math.min(30000, Math.max(1000, Number(timeoutMs) || 30000));
  const maxCriticRounds = Math.min(3, Math.max(0, Number(criticRounds ?? 1)));

  let llmCalls = 0;
  let charsProcessed = cleanTopic.length + Math.min(articleBody.length, 4000);
  const rawCandidates = [];

  for (let i = 0; i < selectedArms.length; i++) {
    const hookType = selectedArms[i];
    let text = '';
    if (typeof generatorFn === 'function' && llmCalls < 3 && charsProcessed < 60000) {
      llmCalls++;
      try {
        const out = await withTimeout(
          Promise.resolve(generatorFn({ hookType, topic: cleanTopic, articleBody: articleBody.slice(0, 4000), category, engine })),
          effTimeout
        );
        text = String(typeof out === 'string' ? out : out?.text || '').trim();
        charsProcessed += text.length;
      } catch {
        text = '';
      }
    }
    if (!text) {
      text = buildBuiltinHookCandidate(hookType, cleanTopic, bodySignals, 0);
      charsProcessed += text.length;
    }
    rawCandidates.push({ id: `cand_${i + 1}_${hookType}`, hookType, text });
  }

  // Enforce pairwise 4-gram Jaccard < 0.35 (deterministically diversify colliding arms)
  let diversity = checkJaccardDiversity(rawCandidates, 4, 0.35);
  for (let pass = 0; pass < 2 && !diversity.passed; pass++) {
    for (const v of diversity.violations) {
      const idxToSwap = v.pair[1];
      const altArm = pass === 0 ? rawCandidates[idxToSwap].hookType : fallbackArms[(idxToSwap + 3) % fallbackArms.length];
      rawCandidates[idxToSwap].text = buildBuiltinHookCandidate(altArm, cleanTopic, bodySignals, pass + 1);
    }
    diversity = checkJaccardDiversity(rawCandidates, 4, 0.35);
  }

  // Score with auditShortPost + budgeted 1-pass Shadow Critic (never mutates live rules)
  const scored = rawCandidates.map((c) => {
    const audit = auditShortPost(c.text);
    let criticNote = '未启用 Shadow Critic';
    let criticDelta = 0;
    for (let r = 0; r < maxCriticRounds; r++) {
      const cr = runShadowCriticPass(c.text, audit);
      criticNote = cr.criticNote;
      criticDelta = cr.delta;
    }
    const compositeScore = Math.max(0, Math.min(100, audit.totalScore + criticDelta));
    return {
      id: c.id,
      hookType: c.hookType,
      text: c.text,
      audit,
      criticNote,
      compositeScore,
      rank: 0,
    };
  });

  scored.sort((a, b) => b.compositeScore - a.compositeScore || b.audit.totalScore - a.audit.totalScore);
  scored.forEach((c, idx) => {
    c.rank = idx + 1;
  });
  const winnerId = scored[0]?.id || '';

  const pairs = [];
  for (let i = 0; i < scored.length; i++) {
    for (let j = i + 1; j < scored.length; j++) {
      const pairCheck = checkJaccardDiversity([scored[i], scored[j]], 4, 0.35);
      pairs.push({ a: scored[i].hookType, b: scored[j].hookType, jaccard: pairCheck.maxJaccard });
    }
  }

  const diversityResult = {
    ok: diversity.passed,
    maxJaccard: diversity.maxJaccard,
    threshold: 0.35,
    pairs,
  };

  if (recordEpisode) {
    try {
      appendEpisode(
        {
          kind: 'inner_tournament',
          lane: 'short',
          refId: cleanTopic.slice(0, 48),
          genomeVersion: g.version,
          features: {
            category,
            engine,
            arms: scored.map((c) => c.hookType),
            winnerHookType: scored[0]?.hookType || '',
            winnerScore: scored[0]?.compositeScore || 0,
            maxJaccard: diversityResult.maxJaccard,
            diversityPassed: diversityResult.ok,
          },
        },
        { genome: g }
      );
    } catch {}
  }

  return {
    ok: true,
    topic: cleanTopic,
    category,
    candidates: scored,
    winnerId,
    diversity: diversityResult,
    budgetUsed: {
      llmCalls,
      criticRounds: maxCriticRounds,
      charsProcessed,
    },
  };
}

/**
 * Bounded O(n*m) normalized Levenshtein distance (caps sequence length at 320 units for instant speed).
 */
export function computeNormalizedEditDistance(beforeText = '', afterText = '') {
  const a = String(beforeText || '').trim();
  const b = String(afterText || '').trim();
  if (a === b) return 0;
  if (!a || !b) return 1;

  // For long articles, compare sentence/chunk tokens so editDistance stays accurate & fast (<5ms)
  const useChunks = a.length > 320 || b.length > 320;
  const seqA = useChunks ? a.split(/(?<=[\n。！？!?；;])/).map((s) => s.trim()).filter(Boolean).slice(0, 320) : Array.from(a);
  const seqB = useChunks ? b.split(/(?<=[\n。！？!?；;])/).map((s) => s.trim()).filter(Boolean).slice(0, 320) : Array.from(b);

  const m = seqA.length;
  const n = seqB.length;
  if (m === 0 && n === 0) return 0;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = seqA[i - 1] === seqB[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return Number((prev[n] / Math.max(m, n, 1)).toFixed(4));
}

function findAiPhrasesInText(text = '') {
  const s = stripFencedCodeBlocks(stripFrontmatter(text));
  const found = [];
  for (const rule of FALLBACK_AI_PATTERNS) {
    const re = new RegExp(rule.regex.source, rule.regex.flags);
    const hits = s.match(re) || [];
    for (const h of hits) found.push({ ruleId: rule.id, phrase: h.trim() });
  }
  const sec = detectSecondaryAiTaste(s);
  for (const m of sec.matches) found.push({ ruleId: 'ai-secondary-taste', phrase: m.trim() });
  return found;
}

/**
 * Capture human edit diff as an inner_preference supervision tuple in episodes.jsonl.
 * Strictly read-only to live rules & genome.
 */
export function captureEditDiffPreference(
  { type = 'article_edit', lane: explicitLane = '', itemId = '', postId = '', diffHash = '', source = '', beforeText = '', afterText = '', meta = {} } = {},
  opts = {}
) {
  const before = String(beforeText || '');
  const after = String(afterText || '');
  const editDistance = computeNormalizedEditDistance(before, after);
  const lengthDelta = after.length - before.length;

  const beforeHits = findAiPhrasesInText(before);
  const afterSet = new Set(findAiPhrasesInText(after).map((x) => x.phrase));
  const removedAiPhrases = [...new Set(beforeHits.filter((x) => !afterSet.has(x.phrase)).map((x) => x.phrase))].slice(0, 12);
  const removedRuleIds = [...new Set(beforeHits.filter((x) => !afterSet.has(x.phrase)).map((x) => x.ruleId))];

  const lane =
    explicitLane ||
    (type.includes('douyin')
      ? 'douyin'
      : type.includes('chronicle')
        ? 'chronicle'
        : type.includes('reply')
          ? 'reply'
          : type.includes('short')
            ? 'short'
            : 'article');
  const record = appendEpisode(
    {
      kind: 'inner_preference',
      type,
      lane,
      postId: String(postId || itemId || meta?.id || ''),
      refId: String(itemId || postId || meta?.id || ''),
      diffHash: String(diffHash || ''),
      source: String(source || ''),
      features: {
        category: meta?.category || '',
        hookType: meta?.hookType || '',
        editDistance,
        lengthDelta,
        beforeChars: before.length,
        afterChars: after.length,
        removedAiPhrases,
        removedRuleIds,
      },
    },
    opts
  );
  return record;
}

/**
 * 抖音 4 条永久合规红线清洗检查（AGENTS.md 一稿双版铁律）:
 *   1. 零站外引流与海外平台标识（禁用 @handle / 𝕏 / X顶流 / 发推 / 推特）
 *   2. 敏感词与极限词清洗（禁用 赌约 / 印钞机 / 顶流 / 全网第一 / 行业第一 / 全网最[强好快大] / 第一名 / 业内天花板，且不误杀「第一步」）
 *   3. AI 声明勾选（含 AI 配音或 AI 视觉时必须 hasAiLabel === true）
 *   4. 版权与商用卫生（isCommercial === true 时禁止使用 CC-BY-NC 的 omnivoice）
 */
const DOUYIN_OFFSITE_RE = /(?:@[A-Za-z0-9_]{2,}|𝕏|X\s*顶流|发推|推特)/g;
const DOUYIN_SENSITIVE_RE = /(?:赌约|印钞机|顶流|全网第一|行业第一|全网最[强好快大]|第一名|业内天花板|全网首发)/g;

export function checkDouyinCompliance({
  text = '',
  title = '',
  subtitleText = '',
  hasAiVoiceOrVisual = true,
  hasAiLabel = true,
  isCommercial = false,
  ttsEngine = '',
} = {}) {
  const combined = [title, text, subtitleText].filter(Boolean).join('\n');
  const blockers = [];
  const rules = {
    noOffsiteId: { ok: true, matches: [] },
    noSensitiveOrAbsolute: { ok: true, matches: [] },
    aiLabelChecked: { ok: true, detail: 'ok' },
    commercialLicenseClean: { ok: true, detail: 'ok' },
  };

  const offsiteHits = [...new Set(combined.match(DOUYIN_OFFSITE_RE) || [])];
  if (offsiteHits.length > 0) {
    rules.noOffsiteId = { ok: false, matches: offsiteHits };
    blockers.push(`抖音合规 Rule 1 失败：含站外引流或海外平台标识 (${offsiteHits.join(', ')})`);
  }

  const sensHits = [...new Set(combined.match(DOUYIN_SENSITIVE_RE) || [])];
  if (sensHits.length > 0) {
    rules.noSensitiveOrAbsolute = { ok: false, matches: sensHits };
    blockers.push(`抖音合规 Rule 2 失败：含敏感词或极限词 (${sensHits.join(', ')})`);
  }

  if (hasAiVoiceOrVisual && hasAiLabel !== true) {
    rules.aiLabelChecked = { ok: false, detail: '含 AI 配音或 AI 视觉但未勾选「内容由 AI 生成」声明 (hasAiLabel !== true)' };
    blockers.push('抖音合规 Rule 3 失败：必须勾选「内容由 AI 生成」声明');
  }

  const engineNorm = String(ttsEngine || '').toLowerCase();
  if (isCommercial && engineNorm.includes('omnivoice')) {
    rules.commercialLicenseClean = { ok: false, detail: 'k2-fsa/OmniVoice 为 CC-BY-NC 协议，禁止用于接商单/挂车/商业投放成片' };
    blockers.push('抖音合规 Rule 4 失败：商单/商业投放禁用 CC-BY-NC 的 OmniVoice，请切换真人口播或可商用音色');
  }

  return {
    passed: blockers.length === 0,
    blockers,
    rules,
  };
}
