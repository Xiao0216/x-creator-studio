#!/usr/bin/env node
/**
 * 「X 的人物传」多期系列核心引擎 (零依赖)
 * 负责：
 *  1. 扫描 chronicles/* 全部人物档案与就绪度矩阵
 *  2. 结构化 Evidence Gate 校验（单主源 profile.json）
 *  3. 新建人物传脚手架（自动顺延 No.002+、拉取/兜底头像、生成 Living Kinetic HTML）
 *  4. 在线编辑保存 profile.json / article_final.md
 *  5. 构建多期合集大厅 HTML (/chronicles-hub) 与一键导出 Cloudflare Pages 静态部署包 (dist/chronicles/)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertMarkdownForX } from './lib/markdown.mjs';
import { ensureAvatarCached } from './fetch_circle.mjs';
import { validateChronicleData as sharedValidateChronicleData } from './bio_validate.mjs';
import { appendEpisode } from './rsi/episodes.mjs';
import { loadGenome, writeAtomic } from './rsi/genome.mjs';
import { sampleThompsonRanking } from './rsi/reward_attribute.mjs';

function getActiveGenomeVersion() {
  try {
    return loadGenome()?.version || 'g_0001';
  } catch {
    return 'g_0001';
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHRONICLES_DIR = path.join(ROOT, 'chronicles');

export const QUADRANTS = [
  { id: 'ai-oss-builder', zh: 'AI × 开源 Builder', en: 'AI & Open-Source Builder' },
  { id: 'indie-hacker', zh: '独立开发者', en: 'Indie Hacker & Maker' },
  { id: 'ai-researcher', zh: 'AI 研究与思想者', en: 'AI Researcher & Thinker' },
  { id: 'creator-growth', zh: 'X 增长与内容创作者', en: 'X Growth & Creator' },
];

export const STATUS_OPTIONS = [
  { id: 'planning', label: '筹备中' },
  { id: 'drafting', label: '采写中' },
  { id: 'pilot-ready', label: '可发布' },
  { id: 'published', label: '已发布' },
];

function sanitizeHandle(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
}

function runNodeScript(scriptRel, args = [], timeout = 120000) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` };
    execFile(
      process.execPath,
      [path.join(ROOT, scriptRel), ...args],
      { cwd: ROOT, env, timeout, maxBuffer: 6 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error((stderr || stdout || err.message || '脚本执行失败').trim().slice(0, 600)));
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

export function validateChronicleData(data, dir) {
  return sharedValidateChronicleData(data, dir);
}

function issueNoToNumber(issueNo) {
  const m = String(issueNo || '').match(/(\d+)/);
  return m ? Number(m[1]) : 999;
}

export function listChronicles() {
  if (!fs.existsSync(CHRONICLES_DIR)) return { items: [], summary: { total: 0, target: 100, published: 0, ready: 0, drafting: 0, gatePassed: 0 } };
  const dirs = fs.readdirSync(CHRONICLES_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const items = [];

  for (const d of dirs) {
    const dir = path.join(CHRONICLES_DIR, d.name);
    const profilePath = path.join(dir, 'profile.json');
    if (!fs.existsSync(profilePath)) continue;
    let profile;
    try {
      profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    } catch {
      continue;
    }
    const handle = profile.meta?.handle || d.name;
    const assetsDir = path.join(dir, 'assets');
    const coverPath = path.join(assetsDir, '00_cover.png');
    const ogPath = path.join(assetsDir, 'og_card.png');
    const avatarPath = path.resolve(dir, profile.identity?.avatar || './assets/avatar.jpg');
    const styledAvatarPath = path.join(assetsDir, 'avatar_styled.png');
    const htmlPath = path.join(dir, 'index.html');
    const articlePath = path.join(dir, 'article_final.md');
    const promptPath = path.join(dir, 'cover_gemini_prompt.txt');

    const gate = validateChronicleData(profile, dir);
    const ver = fs.existsSync(coverPath) ? Math.floor(fs.statSync(coverPath).mtimeMs) : Date.now();

    items.push({
      handle,
      dirName: d.name,
      issueNo: profile.meta?.issueNo || 'No.000',
      issueNum: issueNoToNumber(profile.meta?.issueNo),
      displayName: profile.meta?.displayName || handle,
      zhAlias: profile.meta?.zhAlias || '',
      quadrant: profile.meta?.quadrant || 'ai-oss-builder',
      quadrantLabelZh: profile.meta?.quadrantLabelZh || 'AI × 开源 Builder',
      quadrantLabelEn: profile.meta?.quadrantLabelEn || 'AI & Open-Source Builder',
      status: profile.meta?.status || 'drafting',
      publishDate: profile.meta?.publishDate || '',
      xPostUrl: profile.meta?.xPostUrl || '',
      route: `/c/${handle}`,
      previewUrl: `/c/${handle}/`,
      company: profile.identity?.company || '',
      joinedYm: profile.identity?.joinedX?.yearMonth || '',
      taglineZh: profile.identity?.taglineZh || '',
      taglineEn: profile.identity?.taglineEn || '',
      numbers: Array.isArray(profile.identity?.numbers) ? profile.identity.numbers.slice(0, 4) : [],
      coverMeta: profile.cover || {},
      hasCover: fs.existsSync(coverPath),
      hasOg: fs.existsSync(ogPath),
      hasAvatar: fs.existsSync(avatarPath),
      hasStyledAvatar: fs.existsSync(styledAvatarPath),
      hasHtml: fs.existsSync(htmlPath),
      hasArticle: fs.existsSync(articlePath),
      hasPrompt: fs.existsSync(promptPath),
      coverUrl: fs.existsSync(coverPath) ? `/c/${encodeURIComponent(handle)}/assets/00_cover.png?v=${ver}` : '',
      ogUrl: fs.existsSync(ogPath) ? `/c/${encodeURIComponent(handle)}/assets/og_card.png?v=${ver}` : '',
      avatarUrl: fs.existsSync(avatarPath)
        ? `/c/${encodeURIComponent(handle)}/${(profile.identity?.avatar || 'assets/avatar.jpg').replace(/^\.\//, '')}`
        : `/api/avatar?handle=${encodeURIComponent(handle)}`,
      styledAvatarUrl: fs.existsSync(styledAvatarPath)
        ? `/c/${encodeURIComponent(handle)}/assets/avatar_styled.png?v=${ver}`
        : '',
      gatePassed: gate.passed,
      gateErrorCount: gate.errors.length,
      timelineCount: (profile.timeline || []).length,
      viralPostsCount: (profile.viralPosts || []).length,
    });
  }

  items.sort((a, b) => a.issueNum - b.issueNum || a.handle.localeCompare(b.handle));

  const summary = {
    total: items.length,
    target: 100,
    published: items.filter((x) => x.status === 'published').length,
    ready: items.filter((x) => x.status === 'pilot-ready').length,
    drafting: items.filter((x) => x.status === 'drafting' || x.status === 'planning').length,
    gatePassed: items.filter((x) => x.gatePassed).length,
    nextIssueNo: `No.${String((items.reduce((m, x) => Math.max(m, x.issueNum < 999 ? x.issueNum : 0), 0)) + 1).padStart(3, '0')}`,
  };

  const rsiRecommendation = recommendNextChroniclePlan(items);
  return { items, summary, quadrants: QUADRANTS, statuses: STATUS_OPTIONS, rsiRecommendation };
}

/**
 * Consume genome.chronicles.{quadrantPriors, pkContrastPriors} via bounded Thompson Sampling
 * to recommend the next Chronicle quadrant and PK contrast pair.
 */
export function recommendNextChroniclePlan(existingItems = []) {
  const genome = loadGenome();
  const qPriors = genome?.chronicles?.quadrantPriors || {};
  const pkPriors = genome?.chronicles?.pkContrastPriors || {};
  const qCounts = {};
  for (const it of existingItems) {
    const q = it.quadrant || 'ai-oss-builder';
    qCounts[q] = (qCounts[q] || 0) + 1;
  }

  const quadrantArms = QUADRANTS.map((q) => {
    const prior = Number(qPriors[q.id] ?? 1.0);
    const n = qCounts[q.id] || 0;
    // Slight diversity bonus for underrepresented quadrants
    const shrunkMean = Number((prior - 1.0 - n * 0.04).toFixed(4));
    return { arm: q.id, labelZh: q.zh, prior, n, shrunkMean, se: 0.22 };
  });
  const pkArms = Object.entries(pkPriors).map(([arm, prior]) => ({
    arm,
    prior: Number(prior ?? 1.0),
    n: 0,
    shrunkMean: Number((Number(prior ?? 1.0) - 1.0).toFixed(4)),
    se: 0.2,
  }));

  // Deterministic seed by calendar day so UI doesn't jitter on every refresh
  const daySeed = Number(new Date().toISOString().slice(0, 10).replace(/-/g, '')) || 20261221;
  let s = daySeed;
  const rng = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  const rankedQuadrants = sampleThompsonRanking(quadrantArms, { tau: 0.35, minExploreProb: 0.2, rng });
  const rankedPkPairs = sampleThompsonRanking(pkArms, { tau: 0.35, minExploreProb: 0.2, rng });

  return {
    genomeVersion: genome.version,
    recommendedQuadrant: rankedQuadrants[0] || null,
    recommendedPkContrast: rankedPkPairs[0] || null,
    quadrantRanking: rankedQuadrants,
    pkContrastRanking: rankedPkPairs,
  };
}

/**
 * Objective Chronicle betOutcome backfill: evaluates observed metrics against meta.betCriteria
 * and writes back to profile.json + logs chronicle_bet_outcome episode into RSI ledger.
 */
export function recordChronicleBetOutcome(
  rawHandle,
  { bookmarks = 0, impressions = 0, bmPer1k = null, likes = 0, verifiedByCsv = false, note = '' } = {},
  opts = {}
) {
  const handle = sanitizeHandle(rawHandle);
  const dir = path.join(CHRONICLES_DIR, handle);
  const profilePath = path.join(dir, 'profile.json');
  if (!handle || !fs.existsSync(profilePath)) {
    const err = new Error(`未找到人物传档案: @${rawHandle}`);
    err.statusCode = 404;
    throw err;
  }
  const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const criteria = profile.meta?.betCriteria || { metric: 'bmPer1k', threshold: 10, windowDays: 14 };
  const imp = Math.max(0, Number(impressions) || 0);
  const bm = Math.max(0, Number(bookmarks) || 0);
  const lk = Math.max(0, Number(likes) || 0);
  const computedBmPer1k = bmPer1k !== null && bmPer1k !== undefined ? Number(bmPer1k) : imp > 0 ? Number(((bm / imp) * 1000).toFixed(2)) : 0;

  let observedValue = computedBmPer1k;
  if (criteria.metric === 'bookmarks') observedValue = bm;
  else if (criteria.metric === 'impressions') observedValue = imp;
  else if (criteria.metric === 'likes') observedValue = lk;

  const threshold = Number(criteria.threshold) || 10;
  const status = imp === 0 && bm === 0 ? 'pending' : observedValue >= threshold ? 'hit' : 'miss';
  const betOutcome = {
    status,
    verifiedByCsv: Boolean(verifiedByCsv),
    metric: criteria.metric,
    threshold,
    observedValue,
    bookmarks: bm,
    impressions: imp,
    bmPer1k: computedBmPer1k,
    likes: lk,
    note: String(note || '').trim(),
    updatedAt: new Date().toISOString(),
  };

  profile.meta = { ...(profile.meta || {}), betCriteria: criteria, betOutcome };
  writeAtomic(profilePath, JSON.stringify(profile, null, 2) + '\n');

  appendEpisode(
    {
      kind: 'chronicle_bet_outcome',
      type: 'chronicle_bet_outcome',
      lane: 'chronicle',
      refId: handle,
      quadrant: profile.meta?.quadrant || '',
      betOutcome,
      features: {
        issueNo: profile.meta?.issueNo || '',
        quadrant: profile.meta?.quadrant || '',
        observedValue,
        threshold,
      },
    },
    opts
  );

  return { ok: true, handle, issueNo: profile.meta?.issueNo || '', betCriteria: criteria, betOutcome };
}

export function getChronicleDetail(rawHandle) {
  const handle = sanitizeHandle(rawHandle);
  const dir = path.join(CHRONICLES_DIR, handle);
  const profilePath = path.join(dir, 'profile.json');
  if (!handle || !fs.existsSync(profilePath)) {
    const err = new Error(`未找到人物传档案: @${rawHandle}`);
    err.statusCode = 404;
    throw err;
  }

  const profileRaw = fs.readFileSync(profilePath, 'utf8');
  const profile = JSON.parse(profileRaw);
  const articlePath = path.join(dir, 'article_final.md');
  const articleMd = fs.existsSync(articlePath) ? fs.readFileSync(articlePath, 'utf8') : '';
  const promptPath = path.join(dir, 'cover_gemini_prompt.txt');
  const coverPrompt = fs.existsSync(promptPath) ? fs.readFileSync(promptPath, 'utf8') : '';

  const converted = articleMd ? convertMarkdownForX(articleMd) : { plainText: '', richHtml: '', title: '' };
  const gate = validateChronicleData(profile, dir);
  const { items } = listChronicles();
  const idx = items.findIndex((x) => x.handle === handle);
  const item = items[idx] || {};

  return {
    ...item,
    profile,
    profileRaw,
    articleMd,
    articleRichHtml: converted.richHtml || '',
    articlePlainText: converted.plainText || '',
    coverPrompt,
    gate,
    prevHandle: idx > 0 ? items[idx - 1].handle : '',
    nextHandle: idx >= 0 && idx < items.length - 1 ? items[idx + 1].handle : '',
    prevItem: idx > 0 ? { handle: items[idx - 1].handle, issueNo: items[idx - 1].issueNo, displayName: items[idx - 1].displayName } : null,
    nextItem: idx >= 0 && idx < items.length - 1 ? { handle: items[idx + 1].handle, issueNo: items[idx + 1].issueNo, displayName: items[idx + 1].displayName } : null,
  };
}

export function saveChronicleEpisode(rawHandle, patch = {}) {
  const handle = sanitizeHandle(rawHandle);
  const dir = path.join(CHRONICLES_DIR, handle);
  const profilePath = path.join(dir, 'profile.json');
  if (!handle || !fs.existsSync(profilePath)) {
    const err = new Error(`未找到人物传档案: @${rawHandle}`);
    err.statusCode = 404;
    throw err;
  }

  let profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));

  if (typeof patch.profileRaw === 'string') {
    try {
      profile = JSON.parse(patch.profileRaw);
    } catch (e) {
      const err = new Error(`profile.json 格式错误: ${e.message}`);
      err.statusCode = 400;
      throw err;
    }
  } else {
    if (patch.status && STATUS_OPTIONS.some((s) => s.id === patch.status)) {
      profile.meta = { ...(profile.meta || {}), status: patch.status };
    }
    if (patch.xPostUrl !== undefined) {
      profile.meta = { ...(profile.meta || {}), xPostUrl: String(patch.xPostUrl || '').trim() };
    }
    if (patch.publishDate !== undefined) {
      profile.meta = { ...(profile.meta || {}), publishDate: String(patch.publishDate || '').trim() };
    }
    if (patch.quadrant) {
      const q = QUADRANTS.find((x) => x.id === patch.quadrant);
      if (q) {
        profile.meta = {
          ...(profile.meta || {}),
          quadrant: q.id,
          quadrantLabelZh: q.zh,
          quadrantLabelEn: q.en,
        };
      }
    }
    if (patch.cover && typeof patch.cover === 'object') {
      profile.cover = { ...(profile.cover || {}), ...patch.cover };
    }
  }

  profile.meta = {
    ...(profile.meta || {}),
    genomeVersion: profile.meta?.genomeVersion || getActiveGenomeVersion(),
  };
  fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + '\n', 'utf8');

  if (typeof patch.articleMd === 'string') {
    fs.writeFileSync(path.join(dir, 'article_final.md'), patch.articleMd, 'utf8');
  }

  if (patch.rebuildHtml) {
    buildChronicleHtml(handle);
  }

  return getChronicleDetail(handle);
}

function makeAvatarSvg(handle, displayName) {
  const ch = (displayName || handle || 'X').trim().slice(0, 2).toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#245CD1"/><stop offset="100%" stop-color="#0B1633"/></linearGradient></defs>
  <rect width="400" height="400" rx="80" fill="url(#g)"/>
  <text x="200" y="226" text-anchor="middle" fill="#F6EEE0" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="148" font-weight="800">${ch}</text>
</svg>`;
}

function readAvatarDataUri(dir, avatarRel) {
  try {
    const abs = path.resolve(dir, avatarRel || './assets/avatar.jpg');
    if (!fs.existsSync(abs)) return '';
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > 180 * 1024) return '';
    const ext = path.extname(abs).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.svg'
            ? 'image/svg+xml'
            : 'image/jpeg';
    return `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
  } catch {
    return '';
  }
}

const CANONICAL_AXES = [
  { key: 'craft', zh: '造物工艺', en: 'Craft & Shipping' },
  { key: 'oss', zh: '开源杠杆', en: 'OSS Leverage' },
  { key: 'narrative', zh: '叙事传播', en: 'Narrative' },
  { key: 'aiFit', zh: 'AI 适配', en: 'AI-Native Fit' },
  { key: 'distribution', zh: '生态分发', en: 'Distribution' },
  { key: 'noiseFilter', zh: '专注策略', en: 'Focus Style' },
];

function normalizeStyleDna(profile) {
  const raw = Array.isArray(profile?.identity?.styleDna) ? profile.identity.styleDna : [];
  const xUrl = profile?.identity?.xProfileUrl || `https://x.com/${profile?.meta?.handle || ''}`;
  const works = Array.isArray(profile?.background?.works) ? profile.background.works : [];
  const posts = Array.isArray(profile?.viralPosts) ? profile.viralPosts : [];
  const timeline = Array.isArray(profile?.timeline) ? profile.timeline : [];

  const fallbackProof = (i) => {
    const w = works[i % Math.max(1, works.length)];
    const vp = posts[i % Math.max(1, posts.length)];
    const tl = timeline[i % Math.max(1, timeline.length)];
    if (i === 0 && w) {
      return {
        zh: `代表作 ${w.name}（${w.tag || '一手核验'}）：${w.noteZh || ''}`,
        en: `Flagship ${w.name} (${w.tag || 'Verified'}): ${w.noteEn || w.noteZh || ''}`,
        url: w.url || xUrl,
        linkLabel: w.name || 'Primary Source',
      };
    }
    if (i === 2 && vp) {
      return {
        zh: `爆帖公式（${vp.date || ''}）：${vp.whyItPoppedZh || vp.formulaZh || ''}`,
        en: `Viral post (${vp.date || ''}): ${vp.whyItPoppedEn || vp.formulaEn || vp.formulaZh || ''}`,
        url: vp.url || xUrl,
        linkLabel: `X · ${vp.date || 'Post'}`,
      };
    }
    if (tl) {
      return {
        zh: `${tl.date} · ${tl.titleZh}：${tl.summaryZh || ''}`,
        en: `${tl.date} · ${tl.titleEn || tl.titleZh}: ${tl.summaryEn || tl.summaryZh || ''}`,
        url: tl.evidenceUrl || xUrl,
        linkLabel: `${tl.date || 'Timeline'}`,
      };
    }
    return {
      zh: profile?.identity?.taglineZh || '基于一手公开作品与 X 时间线归纳的流派侧重。',
      en: profile?.identity?.taglineEn || 'Archetype emphasis derived from primary public records.',
      url: xUrl,
      linkLabel: 'X Profile',
    };
  };

  return CANONICAL_AXES.map((canon, i) => {
    const found = raw.find((r) => r && r.key === canon.key) || raw[i] || {};
    const fb = fallbackProof(i);
    return {
      key: found.key || canon.key,
      canonKey: canon.key,
      zh: found.labelZh || canon.zh,
      en: found.labelEn || canon.en,
      val: Math.max(10, Math.min(100, Number(found.value) || 75)),
      proofZh: found.proofZh || fb.zh,
      proofEn: found.proofEn || fb.en,
      url: found.sourceUrl || fb.url,
      linkLabel: found.sourceLabel || fb.linkLabel,
    };
  });
}

function deriveRelationTags(profile) {
  const explicit = []
    .concat(Array.isArray(profile?.relationTags) ? profile.relationTags : [])
    .concat(Array.isArray(profile?.meta?.relationTags) ? profile.meta.relationTags : [])
    .concat(Array.isArray(profile?.identity?.relationTags) ? profile.identity.relationTags : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);

  const blob = [
    profile?.meta?.quadrant,
    profile?.meta?.quadrantLabelZh,
    profile?.meta?.quadrantLabelEn,
    profile?.identity?.company,
    profile?.identity?.bioOriginal,
    profile?.identity?.taglineZh,
    profile?.identity?.taglineEn,
    ...(profile?.background?.works || []).map((w) => `${w.name} ${w.noteZh} ${w.noteEn}`),
    ...(profile?.viralPosts || []).map((p) => `${p.excerptOriginal} ${p.whyItPoppedZh}`),
  ]
    .filter(Boolean)
    .join(' ');

  const inferred = [];
  if (/\b(ai|v0|cursor|llm|agent|vibe[\s-]?coding|gpt|claude|neural|flux|model)\b|人工智能|大模型/i.test(blob)) {
    inferred.push('AI Coding');
  }
  if (/open[\s-]?source|开源|github\.com/i.test(blob) || profile?.meta?.quadrant === 'ai-oss-builder') {
    inferred.push('Open Source');
  }
  if (/build[\s-]?in[\s-]?public|公开|indie|solo|mrr|arr|232|shipping|边做边晒/i.test(blob)) {
    inferred.push('Build in Public');
  }
  if (profile?.meta?.quadrant === 'indie-hacker' || /\b(indie|solo|bootstrap|nomad|mrr|arr)\b|独立开发|独立黑客/i.test(blob)) {
    inferred.push('Indie Hacker');
  }
  if (/design engineer|tailwind|radix|frontend|组件|ui\b/i.test(blob)) {
    inferred.push('Design & UI');
  }
  if (/\b(vercel|next\.js|sdk|cli|registry|infra|framework)\b/i.test(blob)) {
    inferred.push('Dev Infra');
  }
  if (profile?.meta?.quadrant === 'ai-researcher' || /research|paper|transformer|course|教程/i.test(blob)) {
    inferred.push('AI Education');
  }
  if (profile?.meta?.quadrant === 'creator-growth' || /newsletter|增长|运营/i.test(blob)) {
    inferred.push('X Growth');
  }

  const seen = new Set();
  const out = [];
  for (const t of [...explicit, ...inferred]) {
    const norm = t.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * 为任意新人物从 profile.json 动态生成同规格旗舰「Living Kinetic UI」单文件 HTML
 * （保留 No.001 shadcn 定制互动按钮源码实验室；No.002+ 装配完整瓷白/曜石切换、
 *  曜石矩阵↔代表作排行 FLIP 变形 + 6 维 Style DNA 雷达、时间线回放与弹簧展开、
 *  3D 叠卡原帖 X 光与悬浮控台、可勾选 Action Inbox、离线安全 3:4 Canvas 典藏卡 PNG、
 *  零残留中英双语以及顶部总站与上下期无缝跳转）
 */
export function buildChronicleHtml(rawHandle) {
  const handle = sanitizeHandle(rawHandle);
  const dir = path.join(CHRONICLES_DIR, handle);
  const profilePath = path.join(dir, 'profile.json');
  if (!fs.existsSync(profilePath)) {
    const err = new Error(`profile.json 不存在: ${handle}`);
    err.statusCode = 404;
    throw err;
  }
  const p = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const htmlPath = path.join(dir, 'index.html');

  // Preserve custom crafted lab page for Pilot No.001 shadcn unless forced
  if (handle === 'shadcn' && fs.existsSync(htmlPath)) {
    return { ok: true, preservedCustom: true, path: htmlPath };
  }

  const { items: allItems } = listChronicles();
  const curIdx = allItems.findIndex((x) => x.handle === handle);
  const prevEp = curIdx > 0 ? allItems[curIdx - 1] : null;
  const nextEp = curIdx >= 0 && curIdx < allItems.length - 1 ? allItems[curIdx + 1] : null;
  const pkPartner = allItems.find((x) => x.handle !== handle) || null;

  const issueNo = p.meta?.issueNo || 'No.002';
  const displayName = p.meta?.displayName || handle;
  const company = p.identity?.company || p.meta?.quadrantLabelZh || 'Independent Creator';
  const companyEn = p.identity?.companyEn || p.identity?.company || p.meta?.quadrantLabelEn || 'Independent Creator';
  const joinedYm = p.identity?.joinedX?.yearMonth || '2020-01';
  const avatarRel = p.identity?.avatar || './assets/avatar.jpg';
  const avatarDataUri = readAvatarDataUri(dir, avatarRel);
  const numbers = (p.identity?.numbers || []).slice(0, 6);
  const radar = normalizeStyleDna(p);
  const timeline = p.timeline || [];
  const posts = p.viralPosts || [];
  const works = p.background?.works || [];
  const steals = p.hushaiLens?.threeStealsZh || [];
  const stealsEn = p.hushaiLens?.threeStealsEn || [];
  const dontCopy = p.hushaiLens?.dontCopyZh || [];
  const dontCopyEn = p.hushaiLens?.dontCopyEn || [];
  const relationTags = deriveRelationTags(p);

  const badgePalette = [
    { bg: '#ffffff', fg: '#090b10' },
    { bg: '#d9f99d', fg: '#1a2e05' },
    { bg: '#f472b6', fg: '#2b0718' },
    { bg: '#60a5fa', fg: '#071936' },
    { bg: '#fde047', fg: '#2c1e04' },
  ];

  const impactRank = works.slice(0, 5).map((w, idx) => {
    const clean = String(w.name || `W${idx + 1}`).replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '');
    const code = (clean.slice(0, 2) || `0${idx + 1}`).toLowerCase();
    const pal = badgePalette[idx % badgePalette.length];
    return {
      id: `wk-${idx}`,
      code,
      bg: pal.bg,
      fg: pal.fg,
      name: w.name || `Work #${idx + 1}`,
      val: w.tag || 'Verified',
      zh: w.noteZh || '',
      en: w.noteEn || w.noteZh || '',
      url: w.url || p.identity?.officialSite || `https://x.com/${handle}`,
    };
  });

  // Build deterministic 18-col era breakdown from actual timeline milestones
  const tlForEras = timeline.length ? timeline : [{ date: joinedYm, titleZh: '公开造物轨迹', titleEn: 'Public shipping track' }];
  const matrixEras = tlForEras.map((t, i) => ({
    colMax: Math.min(17, Math.floor(((i + 1) / tlForEras.length) * 18) - 1),
    year: t.date || joinedYm,
    zh: `${t.phaseZh || '节点'}：${t.titleZh || ''}`,
    en: `${t.phaseEn || 'Milestone'}: ${t.titleEn || t.titleZh || ''}`,
  }));
  if (matrixEras.length) matrixEras[matrixEras.length - 1].colMax = 17;

  const startYear = joinedYm.slice(0, 4);
  const yearMarks = [startYear];
  const syNum = Number(startYear) || 2014;
  const eyNum = 2026;
  const span = Math.max(1, eyNum - syNum);
  for (let k = 1; k <= 4; k++) {
    yearMarks.push(String(Math.round(syNum + (span * k) / 5)));
  }
  yearMarks.push(String(eyNum));

  const firstPost = posts[0] || {};
  const pullQuoteZh = firstPost.excerptZh || firstPost.excerptOriginal || p.identity?.taglineZh || '';
  const pullQuoteEn = firstPost.excerptOriginal || p.identity?.taglineEn || '';

  const embeddedData = {
    meta: {
      issueNo,
      handle,
      displayName,
      company,
      companyEn,
      quadrantZh: p.meta?.quadrantLabelZh || 'AI × 开源 Builder',
      quadrantEn: p.meta?.quadrantLabelEn || 'AI & Open-Source Builder',
      publishDate: p.meta?.publishDate || new Date().toISOString().slice(0, 10),
      githubEditUrl: p.meta?.githubEditUrl || `https://github.com/Xiao0216/x-creator-studio/blob/main/chronicles/${handle}/profile.json`,
      prevEp: prevEp ? { handle: prevEp.handle, issueNo: prevEp.issueNo, displayName: prevEp.displayName } : null,
      nextEp: nextEp ? { handle: nextEp.handle, issueNo: nextEp.issueNo, displayName: nextEp.displayName } : null,
      pkPartner: pkPartner ? { handle: pkPartner.handle, displayName: pkPartner.displayName } : null,
      relationTags,
    },
    identity: {
      joinedDate: `${joinedYm}-01`,
      joinedYm,
      joinedNoteZh: p.identity?.joinedX?.noteZh || `${joinedYm} 加入 X`,
      avatar: avatarRel,
      xProfileUrl: p.identity?.xProfileUrl || `https://x.com/${handle}`,
      githubUrl: p.identity?.githubUrl || '',
      officialSite: p.identity?.officialSite || `https://x.com/${handle}`,
      taglineZh: p.identity?.taglineZh || '',
      taglineEn: p.identity?.taglineEn || p.identity?.taglineZh || '',
      numbers: numbers.map((n) => ({
        zh: n.labelZh || n.labelEn || '',
        en: n.labelEn || n.labelZh || '',
        val: n.value || '—',
        url: n.sourceUrl || `https://x.com/${handle}`,
      })),
      radar,
      styleDnaNoteZh: p.identity?.styleDnaNoteZh || '流派侧重，非能力排名',
      styleDnaNoteEn: p.identity?.styleDnaNoteEn || 'Archetype profile, not a ranking',
    },
    impactRank,
    matrixEras,
    yearMarks,
    works: works.map((w) => ({
      name: w.name || '',
      tag: w.tag || '',
      url: w.url || `https://x.com/${handle}`,
      zh: w.noteZh || '',
      en: w.noteEn || w.noteZh || '',
    })),
    timeline: timeline.map((t, i) => ({
      id: t.id || `tl-${i}`,
      date: t.date || '',
      turning: Boolean(t.turningPoint),
      phaseZh: t.phaseZh || '节点',
      phaseEn: t.phaseEn || 'Milestone',
      titleZh: t.titleZh || '',
      titleEn: t.titleEn || t.titleZh || '',
      summaryZh: t.summaryZh || '',
      summaryEn: t.summaryEn || t.summaryZh || '',
      url: t.evidenceUrl || `https://x.com/${handle}`,
    })),
    posts: posts.map((vp, i) => ({
      id: vp.id || `vp-${i}`,
      date: vp.date || '',
      url: vp.url || `https://x.com/${handle}`,
      roleZh: vp.roleZh || '核验代表帖',
      roleEn: vp.roleEn || 'Verified Post',
      orig: vp.excerptOriginal || '',
      zh: vp.excerptZh || '',
      whyZh: vp.whyItPoppedZh || '',
      whyEn: vp.whyItPoppedEn || vp.whyItPoppedZh || '',
      formulaZh: vp.formulaZh || '',
      formulaEn: vp.formulaEn || vp.formulaZh || '',
    })),
    realityCheck: {
      titleZh: p.realityCheck?.debateTitleZh || p.realityCheck?.titleZh || '去神化真实面：这套打法的隐性代价',
      titleEn: p.realityCheck?.debateTitleEn || p.realityCheck?.titleEn || 'Reality Check: Real Trade-offs',
      summaryZh: p.realityCheck?.summaryZh || '',
      summaryEn: p.realityCheck?.summaryEn || p.realityCheck?.summaryZh || '',
      url: p.realityCheck?.evidenceUrl || `https://x.com/${handle}`,
    },
    hushaiLens: {
      innerOsZh: p.hushaiLens?.innerOsZh || '',
      innerOsEn: p.hushaiLens?.innerOsEn || p.hushaiLens?.innerOsZh || '',
      dontCopyZh: dontCopy,
      dontCopyEn: dontCopyEn.length ? dontCopyEn : dontCopy,
      stealsZh: steals.map((s) => [s.title || '', s.action || '']),
      stealsEn: stealsEn.length
        ? stealsEn.map((s) => [s.title || '', s.action || ''])
        : steals.map((s) => [s.titleEn || s.title || '', s.actionEn || s.action || '']),
      bet48hZh: p.hushaiLens?.bet48hZh || '',
      bet48hEn: p.hushaiLens?.bet48hEn || p.hushaiLens?.bet48hZh || '',
    },
    snapshot: {
      capturedAt: p.snapshot?.capturedAt || p.meta?.publishDate || new Date().toISOString().slice(0, 10),
      currentBetZh: p.snapshot?.currentBetZh || '',
      currentBetEn: p.snapshot?.currentBetEn || p.snapshot?.currentBetZh || '',
      prediction1YearZh: p.snapshot?.prediction1YearZh || '',
      prediction1YearEn: p.snapshot?.prediction1YearEn || p.snapshot?.prediction1YearZh || '',
    },
    cover: {
      mainTitle: p.cover?.mainTitle || displayName,
      subZh: p.cover?.subZh || p.identity?.taglineZh || '',
      subEn: p.cover?.subEn || `${handle.toUpperCase()} · X CHRONICLES`,
      pullQuoteZh,
      pullQuoteEn,
      pullDate: firstPost.date || joinedYm,
    },
  };

  const jsonSafe = JSON.stringify(embeddedData).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>X 的人物传 ${issueNo} · @${handle} | HushAI</title>
  <meta name="description" content="${String(p.identity?.taglineZh || '').replace(/"/g, '&quot;')}">
  <meta property="og:title" content="X 的人物传 ${issueNo} · @${handle} | HushAI">
  <meta property="og:description" content="${String(p.identity?.taglineZh || '').replace(/"/g, '&quot;')}">
  <meta property="og:image" content="./assets/og_card.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="${avatarRel}">
  <style>
    :root {
      color-scheme: light;
      --bg: #f3f4f7;
      --bg-stage: #e6eefc;
      --surface: #ffffff;
      --surface-soft: #f8f9fc;
      --surface-raised: #eef1f7;
      --ink-card: #0b0d12;
      --ink-card-2: #141821;
      --ink-border: rgba(255, 255, 255, .1);
      --ink-text: #f6f8fc;
      --ink-dim: #8f9bb3;
      --text: #0f141f;
      --dim: #556176;
      --muted: #7c879b;
      --line: rgba(15, 23, 42, .085);
      --line-strong: rgba(15, 23, 42, .16);
      --cobalt: #245cd1;
      --cobalt-soft: rgba(36, 92, 209, .1);
      --cobalt-glow: rgba(36, 92, 209, .24);
      --emerald: #10b981;
      --emerald-bright: #22c55e;
      --emerald-soft: rgba(16, 185, 129, .12);
      --amber: #d97706;
      --amber-soft: rgba(245, 158, 11, .12);
      --gold: #f59e0b;
      --shadow-xs: 0 1px 2px rgba(15, 23, 42, .05), 0 0 0 1px var(--line);
      --shadow-sm: 0 4px 14px rgba(15, 23, 42, .05), 0 1px 2px rgba(15, 23, 42, .04);
      --shadow-md: 0 18px 44px rgba(15, 23, 42, .08), 0 2px 6px rgba(15, 23, 42, .04);
      --shadow-ink: 0 24px 56px rgba(7, 11, 24, .34), 0 2px 8px rgba(7, 11, 24, .22), inset 0 1px 0 rgba(255, 255, 255, .09);
      --spring: cubic-bezier(.22, 1.28, .36, 1);
      --smooth: cubic-bezier(.22, 1, .36, 1);
      --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif;
      --edge: clamp(14px, 3.6vw, 36px);
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg: #07090e;
      --bg-stage: #0e1629;
      --surface: #111520;
      --surface-soft: #161b29;
      --surface-raised: #1c2335;
      --ink-card: #080a10;
      --ink-card-2: #121723;
      --ink-border: rgba(148, 184, 255, .14);
      --ink-text: #f5f7fc;
      --ink-dim: #8f9eb8;
      --text: #f4f6fb;
      --dim: #9aa7bf;
      --muted: #6c7a94;
      --line: rgba(148, 184, 255, .12);
      --line-strong: rgba(148, 184, 255, .24);
      --cobalt: #5c95ff;
      --cobalt-soft: rgba(92, 149, 255, .16);
      --cobalt-glow: rgba(92, 149, 255, .32);
      --emerald: #34d399;
      --emerald-bright: #4ade80;
      --emerald-soft: rgba(52, 211, 153, .14);
      --amber: #fbbf24;
      --amber-soft: rgba(251, 191, 36, .13);
      --gold: #ffd257;
      --shadow-xs: 0 1px 2px rgba(0, 0, 0, .35), 0 0 0 1px var(--line);
      --shadow-sm: 0 10px 26px rgba(0, 0, 0, .32), inset 0 1px 0 rgba(255, 255, 255, .05);
      --shadow-md: 0 24px 56px rgba(0, 0, 0, .48), inset 0 1px 0 rgba(255, 255, 255, .06);
      --shadow-ink: 0 28px 64px rgba(0, 0, 0, .62), inset 0 1px 0 rgba(255, 255, 255, .1);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { scroll-padding-top: calc(82px + env(safe-area-inset-top)); -webkit-text-size-adjust: 100%; max-width: 100%; overflow-x: clip; }
    body {
      max-width: 100%;
      overflow-x: clip;
      background-color: var(--bg);
      background-image:
        radial-gradient(ellipse 75% 42% at 50% -6%, var(--cobalt-soft), transparent 70%),
        radial-gradient(circle at 86% 18%, var(--amber-soft), transparent 32%);
      color: var(--text);
      font: 15.5px/1.65 var(--sans);
      -webkit-font-smoothing: antialiased;
      overflow-wrap: anywhere;
      transition: background-color .35s var(--smooth), color .25s var(--smooth);
    }
    a { text-decoration: none; color: var(--cobalt); }
    a:hover { text-decoration: underline; text-underline-offset: 4px; }
    button { appearance: none; border: 0; cursor: pointer; background: none; color: inherit; font: inherit; }
    button, a { touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
    :focus-visible { outline: 2.5px solid var(--cobalt); outline-offset: 3px; border-radius: 8px; }
    svg { display: block; }
    .icon { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.85; stroke-linecap: round; stroke-linejoin: round; }
    .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .wrap {
      width: 100%;
      max-width: 1184px;
      margin-inline: auto;
      padding-left: max(var(--edge), env(safe-area-inset-left));
      padding-right: max(var(--edge), env(safe-area-inset-right));
    }

    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      min-height: 40px; padding: 8px 15px; border-radius: 999px;
      border: 1px solid var(--line-strong); background: var(--surface); color: var(--text);
      font: 600 13px/1.2 var(--sans); box-shadow: 0 1px 2px rgba(15, 23, 42, .05);
      transition: transform .22s var(--spring), background-color .18s, border-color .18s, box-shadow .22s;
      white-space: nowrap;
    }
    .btn:hover { border-color: var(--cobalt); text-decoration: none; transform: translateY(-1px); box-shadow: var(--shadow-sm); }
    .btn:active { transform: scale(.965); }
    .btn-ink { background: var(--ink-card); color: #fff; border-color: rgba(255, 255, 255, .14); box-shadow: 0 10px 26px rgba(11, 13, 18, .24), inset 0 1px 0 rgba(255, 255, 255, .16); }
    :root[data-theme="dark"] .btn-ink { background: #245cd1; border-color: rgba(147, 197, 253, .45); }
    .btn-ink:hover { background: #192030; }
    :root[data-theme="dark"] .btn-ink:hover { background: #1d4ed8; }
    .btn-copied { background: var(--emerald-soft) !important; color: var(--emerald) !important; border-color: var(--emerald) !important; }

    .seg {
      position: relative; display: inline-flex; align-items: center; padding: 4px;
      border-radius: 999px; background: var(--surface-raised); border: 1px solid var(--line);
      gap: 2px; max-width: 100%;
    }
    .seg-thumb {
      position: absolute; top: 4px; left: 0; height: calc(100% - 8px); border-radius: 999px;
      background: var(--surface); box-shadow: 0 2px 8px rgba(15, 23, 42, .1), 0 0 0 1px rgba(15, 23, 42, .05);
      transition: transform .38s var(--spring), width .38s var(--spring), opacity .2s;
      pointer-events: none; z-index: 0;
    }
    .seg-btn {
      position: relative; z-index: 1; padding: 6px 13px; min-height: 32px; border-radius: 999px;
      font: 600 12.5px/1.2 var(--sans); color: var(--dim); transition: color .2s var(--smooth); white-space: nowrap;
    }
    .seg-btn[aria-pressed="true"], .seg-btn.active { color: var(--text); }

    .odo { display: inline-flex; align-items: baseline; font-variant-numeric: tabular-nums; line-height: 1.05; }
    .odo-col { display: inline-block; height: 1.08em; overflow: hidden; vertical-align: bottom; }
    .odo-reel { display: flex; flex-direction: column; transition: transform .85s var(--smooth); will-change: transform; }
    .odo-reel span { display: block; height: 1.08em; line-height: 1.08em; text-align: center; }
    .odo-char { display: inline-block; }

    .topbar {
      position: sticky; top: 0; z-index: 40; padding-top: env(safe-area-inset-top);
      background: color-mix(in srgb, var(--bg) 82%, transparent);
      backdrop-filter: blur(20px) saturate(160%); -webkit-backdrop-filter: blur(20px) saturate(160%);
      border-bottom: 1px solid var(--line);
    }
    #readingProgress {
      position: absolute; inset: 0 0 auto; height: 2.5px;
      background: linear-gradient(90deg, var(--cobalt), #60a5fa 55%, var(--gold));
      transform: scaleX(0); transform-origin: left; pointer-events: none;
    }
    .topbar-inner { min-height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .brand { display: inline-flex; align-items: center; gap: 8px; color: var(--text); font-size: 16px; font-weight: 760; letter-spacing: -.02em; white-space: nowrap; }
    .brand:hover { text-decoration: none; }
    .brand-x { width: 28px; height: 28px; border-radius: 9px; background: var(--ink-card); color: #fff; display: grid; place-items: center; font-size: 15px; font-weight: 800; }
    :root[data-theme="dark"] .brand-x { background: #1e293b; border: 1px solid var(--line-strong); }
    .badge-no { font: 700 11.5px/1 var(--mono); padding: 4px 9px; border-radius: 999px; color: var(--cobalt); background: var(--cobalt-soft); }
    .badge-author { font: 700 11.5px/1 var(--mono); padding: 4px 9px; border-radius: 999px; color: var(--amber); background: var(--amber-soft); }
    .topbar nav { display: flex; align-items: center; gap: 4px; }
    .topbar nav a { color: var(--dim); font-size: 13px; font-weight: 600; padding: 7px 12px; border-radius: 999px; transition: background-color .18s, color .18s; }
    .topbar nav a:hover { color: var(--text); background: var(--surface-raised); text-decoration: none; }
    .topbar .actions { display: flex; align-items: center; gap: 6px; }
    .icon-btn {
      width: 38px; height: 38px; padding: 0; border-radius: 999px; display: grid; place-items: center;
      border: 1px solid var(--line); background: var(--surface); color: var(--text);
      font: 700 12px/1 var(--mono); transition: transform .22s var(--spring), border-color .18s;
    }
    .icon-btn:hover { border-color: var(--cobalt); transform: translateY(-1px); }
    [data-theme="dark"] .moon, [data-theme="light"] .sun { display: none; }

    /* Episode Ribbon */
    .ep-ribbon {
      margin-top: 14px;
      padding: 8px 14px;
      border-radius: 16px;
      background: var(--surface);
      border: 1px solid var(--line);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 12px;
      font-size: 12.5px;
    }
    .ep-ribbon-group { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .ep-nav-link {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 5px 11px; border-radius: 999px;
      background: var(--surface-soft); border: 1px solid var(--line);
      color: var(--text); font-weight: 620; transition: border-color .18s, color .18s;
    }
    .ep-nav-link:hover { border-color: var(--cobalt); color: var(--cobalt); text-decoration: none; }
    .ep-nav-link.pk { background: var(--amber-soft); border-color: color-mix(in srgb, var(--amber) 34%, transparent); color: var(--amber); }

    .reveal { opacity: 1; transform: none; transition: opacity .45s var(--smooth), transform .5s var(--smooth); }
    .reveal.in { opacity: 1; transform: none; }

    .hero { padding: 14px 0 14px; }
    .hero-shell { display: grid; grid-template-columns: minmax(0, 1.06fr) minmax(0, .94fr); gap: clamp(18px, 2.8vw, 32px); align-items: stretch; }
    .hero-left {
      background: var(--surface); border: 1px solid var(--line); border-radius: 28px;
      padding: clamp(20px, 2.8vw, 32px); box-shadow: var(--shadow-md);
      display: flex; flex-direction: column; justify-content: space-between; gap: 18px; min-width: 0;
    }
    .status-pill {
      display: inline-flex; align-items: center; gap: 8px; width: fit-content; padding: 5px 12px;
      border-radius: 999px; background: var(--surface-soft); border: 1px solid var(--line);
      font: 600 11.5px/1.2 var(--mono); color: var(--dim);
    }
    .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--emerald-bright); box-shadow: 0 0 0 3px var(--emerald-soft); animation: pulseDot 2.2s ease-in-out infinite; }
    @keyframes pulseDot { 0%, 100% { box-shadow: 0 0 0 3px var(--emerald-soft); } 50% { box-shadow: 0 0 0 6px rgba(34, 197, 94, .22); } }
    .hero-identity { display: flex; align-items: center; gap: 16px; min-width: 0; }
    .avatar-wrap { position: relative; padding: 3px; border-radius: 24px; background: linear-gradient(135deg, var(--cobalt), #60a5fa 50%, var(--gold)); box-shadow: 0 12px 28px var(--cobalt-glow); flex: none; }
    .avatar-wrap img { width: clamp(68px, 6.4vw, 84px); aspect-ratio: 1; display: block; object-fit: cover; border-radius: 21px; background: #0f172a; border: 2px solid var(--surface); }
    .hero-name { font-size: clamp(32px, 4.2vw, 54px); line-height: 1.04; letter-spacing: -.042em; font-weight: 840; }
    .hero-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 7px; }
    .hero-meta a { font: 650 13.5px/1 var(--mono); }
    .role-chip { font-size: 12px; font-weight: 600; color: var(--dim); background: var(--surface-raised); padding: 4px 10px; border-radius: 999px; }
    .tagline { font-size: clamp(15.5px, 1.35vw, 18px); line-height: 1.58; font-weight: 520; color: var(--text); letter-spacing: -.01em; }
    .tenure-bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px;
      padding: 12px 16px; border-radius: 18px; background: var(--surface-soft); border: 1px solid var(--line);
    }
    .tenure-label { font-size: 12.5px; color: var(--dim); font-weight: 550; }
    .tenure-val { display: inline-flex; align-items: baseline; gap: 6px; font: 800 20px/1 var(--mono); color: var(--cobalt); }
    .tenure-val small { font: 600 12px/1 var(--sans); color: var(--dim); }
    .stats-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; }
    .stat-tile {
      display: grid; gap: 3px; padding: 12px 13px; border-radius: 16px;
      background: var(--surface-soft); border: 1px solid var(--line); color: var(--text);
      transition: transform .24s var(--spring), border-color .18s, background-color .18s, box-shadow .22s;
    }
    .stat-tile:hover { transform: translateY(-2px); border-color: var(--cobalt); background: var(--surface); box-shadow: var(--shadow-sm); text-decoration: none; }
    .stat-tile strong { font: 800 clamp(17px, 1.7vw, 22px)/1.15 var(--mono); letter-spacing: -.03em; color: var(--text); }
    .stat-tile > span { font-size: 11.5px; color: var(--dim); font-weight: 550; }
    .hero-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }

    /* HERO RIGHT: Studio Stage + Living Obsidian Instrument */
    .studio-stage {
      background: var(--bg-stage); border: 1px solid var(--line); border-radius: 28px;
      padding: clamp(16px, 2.2vw, 22px); display: flex; flex-direction: column; gap: 14px;
      justify-content: space-between; position: relative; overflow: hidden; min-width: 0;
    }
    .stage-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .stage-tag { font: 700 11px/1 var(--mono); letter-spacing: .08em; color: var(--cobalt); text-transform: uppercase; }
    .obsidian-widget {
      background: var(--ink-card); color: var(--ink-text); border: 1px solid var(--ink-border);
      border-radius: 24px; padding: 20px; box-shadow: var(--shadow-ink);
      display: flex; flex-direction: column; gap: 16px; position: relative; overflow: hidden;
      min-height: 368px; justify-content: space-between;
    }
    .obsidian-widget::before { content: ""; position: absolute; inset: 0 0 auto; height: 1px; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, .22), transparent); pointer-events: none; }
    .ow-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .ow-title { font-size: 15px; font-weight: 650; letter-spacing: -.015em; color: #f8fafc; }
    .ow-toggle-btn {
      width: 32px; height: 32px; border-radius: 999px; display: grid; place-items: center;
      background: rgba(255, 255, 255, .07); border: 1px solid rgba(255, 255, 255, .12); color: #cbd5e1;
      transition: transform .36s var(--spring), background-color .18s, color .18s; flex: none;
    }
    .ow-toggle-btn:hover { background: rgba(255, 255, 255, .14); color: #fff; }
    .obsidian-widget[data-mode="ranked"] .ow-toggle-btn svg { transform: rotate(180deg); }
    .ow-toggle-btn svg { transition: transform .42s var(--spring); }

    .matrix-stage { display: flex; flex-direction: column; gap: 12px; }
    .obsidian-widget[data-mode="ranked"] .matrix-stage { display: none; }
    .matrix-grid { display: grid; grid-template-columns: repeat(18, minmax(0, 1fr)); gap: 5px; padding: 4px 0; }
    .m-cell { aspect-ratio: 1; border-radius: 4px; background: rgba(255, 255, 255, .06); transition: transform .26s var(--spring), filter .2s; cursor: pointer; }
    .m-cell[data-lvl="1"] { background: #143d2b; }
    .m-cell[data-lvl="2"] { background: #166534; }
    .m-cell[data-lvl="3"] { background: #22c55e; box-shadow: 0 0 8px rgba(34, 197, 94, .32); }
    .m-cell[data-lvl="4"] { background: #4ade80; box-shadow: 0 0 12px rgba(74, 222, 128, .55); }
    .m-cell[data-lvl="5"] { background: #60a5fa; box-shadow: 0 0 12px rgba(96, 165, 250, .6); }
    .m-cell:hover { transform: scale(1.32); z-index: 2; filter: brightness(1.22); }
    .matrix-years { display: flex; justify-content: space-between; align-items: center; font: 600 11px/1 var(--mono); color: var(--ink-dim); padding-inline: 2px; }
    .matrix-caption {
      font-size: 12.5px; color: #cbd5e1; padding: 9px 12px; border-radius: 12px;
      background: rgba(255, 255, 255, .045); border: 1px solid rgba(255, 255, 255, .07);
      min-height: 40px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    }
    .matrix-caption b { color: #4ade80; font-family: var(--mono); font-size: 12px; white-space: nowrap; }

    .ow-dock {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 11px 14px; border-radius: 16px; background: var(--ink-card-2);
      border: 1px solid rgba(255, 255, 255, .09); cursor: pointer; width: 100%; text-align: left;
      transition: border-color .2s, background-color .2s, transform .22s var(--spring);
    }
    .ow-dock:hover { border-color: rgba(255, 255, 255, .24); background: #191f2e; }
    .obsidian-widget[data-mode="ranked"] .ow-dock { display: none; }
    .ow-dock-label { font-size: 13px; color: var(--ink-dim); font-weight: 550; }
    .ow-dock-right { display: flex; align-items: center; gap: 10px; }
    .badge-cluster { display: flex; align-items: center; }
    .eco-badge {
      width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center;
      font: 800 10.5px/1 var(--mono); border: 2px solid var(--ink-card-2); flex: none; will-change: transform;
    }
    .badge-cluster .eco-badge + .eco-badge { margin-left: -6px; }

    .ranked-stage { display: none; flex-direction: column; gap: 10px; flex: 1; justify-content: center; }
    .obsidian-widget[data-mode="ranked"] .ranked-stage { display: flex; }
    .ranked-row {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 11px 13px; border-radius: 15px; background: rgba(255, 255, 255, .04);
      border: 1px solid rgba(255, 255, 255, .07); color: var(--ink-text);
      transition: background-color .18s, border-color .18s, transform .24s var(--spring);
    }
    .ranked-row:hover { background: rgba(255, 255, 255, .085); border-color: rgba(255, 255, 255, .2); transform: translateX(3px); text-decoration: none; }
    .ranked-left { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .ranked-left .eco-badge { border-color: transparent; width: 32px; height: 32px; font-size: 11px; }
    .ranked-name { font-size: 13.5px; font-weight: 650; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ranked-sub { font-size: 11.5px; color: var(--ink-dim); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; }
    .ranked-val { font: 750 13px/1 var(--mono); color: #93c5fd; white-space: nowrap; }
    .ranked-foot { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--ink-dim); padding-top: 4px; }

    /* Radar Widget */
    .radar-widget {
      display: none; background: var(--surface); border: 1px solid var(--line); border-radius: 24px;
      padding: 18px; box-shadow: var(--shadow-sm); flex-direction: column; gap: 12px;
      min-height: 368px; justify-content: space-between;
    }
    .studio-stage[data-tab="radar"] .obsidian-widget { display: none; }
    .studio-stage[data-tab="radar"] .radar-widget { display: flex; }
    .radar-plot { position: relative; max-width: 390px; width: 100%; margin: 2px auto; }
    .radar-svg { width: 100%; height: auto; overflow: visible; }
    .radar-guide { fill: none; stroke: var(--cobalt); stroke-opacity: .2; stroke-width: 1; }
    .radar-axis { cursor: pointer; outline: none; }
    .radar-axis .pin { fill: var(--surface); stroke: var(--cobalt); stroke-width: 2.6; transition: fill .18s; }
    .radar-axis .halo { fill: transparent; stroke: transparent; transition: fill .2s, stroke .2s; }
    .radar-axis:is(:hover, :focus-visible, [aria-pressed="true"]) .pin { fill: var(--gold); stroke: var(--ink-card); }
    .radar-axis:is(:hover, :focus-visible, [aria-pressed="true"]) .halo { fill: var(--amber-soft); stroke: var(--gold); stroke-width: 1.5; }
    .radar-chip {
      position: absolute; z-index: 2; padding: 5px 9px; border-radius: 999px;
      font: 650 11px/1.15 var(--sans); background: var(--surface); border: 1px solid var(--line-strong);
      color: var(--text); box-shadow: var(--shadow-xs); white-space: nowrap;
      transition: border-color .18s, background-color .18s, color .18s;
    }
    .radar-chip:hover { border-color: var(--cobalt); }
    .radar-chip[aria-pressed="true"] { background: var(--ink-card); color: #fff; border-color: var(--ink-card); }
    :root[data-theme="dark"] .radar-chip[aria-pressed="true"] { background: var(--cobalt); border-color: var(--cobalt); }
    .radar-chip[data-axis="0"], .radar-chip[data-axis="3"] { left: 50%; transform: translateX(-50%); }
    .radar-chip[data-axis="0"] { top: 0; }
    .radar-chip[data-axis="3"] { bottom: 0; }
    .radar-chip[data-axis="1"], .radar-chip[data-axis="2"] { right: 0; }
    .radar-chip[data-axis="4"], .radar-chip[data-axis="5"] { left: 0; }
    .radar-chip[data-axis="1"], .radar-chip[data-axis="5"] { top: 24%; transform: translateY(-50%); }
    .radar-chip[data-axis="2"], .radar-chip[data-axis="4"] { bottom: 24%; transform: translateY(50%); }
    .radar-evidence { padding: 13px 15px; border-radius: 16px; background: var(--surface-soft); border: 1px solid var(--line); font-size: 13px; }
    .radar-evidence-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 5px; }
    .radar-evidence-top strong { color: var(--cobalt); font-weight: 720; }
    .radar-evidence p { color: var(--dim); line-height: 1.55; margin-bottom: 7px; }
    .evidence-links { display: flex; flex-wrap: wrap; gap: 12px; font: 600 12px/1 var(--mono); }
    .stage-footnote { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 11.5px; color: var(--dim); padding-inline: 4px; }

    .section {
      margin-top: 22px; padding: clamp(22px, 3vw, 34px); background: var(--surface);
      border: 1px solid var(--line); border-radius: 28px; box-shadow: var(--shadow-sm);
    }
    .section-head { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 14px; margin-bottom: 22px; }
    .kicker { display: inline-flex; align-items: center; gap: 8px; font: 700 11px/1 var(--mono); letter-spacing: .1em; color: var(--cobalt); margin-bottom: 8px; }
    .kicker::before { content: ""; width: 16px; height: 2px; border-radius: 2px; background: currentColor; }
    h2 { font-size: clamp(22px, 2.5vw, 30px); letter-spacing: -.035em; line-height: 1.2; font-weight: 780; }
    .hint { font-size: 13px; color: var(--dim); }

    /* SECTION 01: TIMELINE */
    .tl-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
    .pulse-track {
      position: relative; display: grid; grid-template-columns: repeat(var(--cols, 5), minmax(48px, 1fr));
      padding: 12px 10px 6px; margin-bottom: 18px; border-radius: 18px;
      background: var(--surface-soft); border: 1px solid var(--line);
      overflow-x: auto; max-width: 100%;
    }
    .pulse-track svg { position: absolute; left: 0; top: 10px; width: 100%; height: 44px; pointer-events: none; }
    .pulse-node { position: relative; z-index: 2; padding-top: 42px; padding-bottom: 4px; font: 700 11.5px/1.2 var(--mono); color: var(--muted); transition: color .2s; text-align: center; }
    .pulse-node::before {
      content: ""; position: absolute; top: 19px; left: 50%; width: 10px; height: 10px;
      transform: translateX(-50%) scale(.9); border-radius: 50%; background: var(--surface);
      border: 2.5px solid var(--muted); transition: transform .32s var(--spring), border-color .2s, background-color .2s, box-shadow .25s;
    }
    .pulse-node[aria-pressed="true"] { color: var(--cobalt); }
    .pulse-node[aria-pressed="true"]::before { transform: translateX(-50%) scale(1.28); background: var(--cobalt); border-color: var(--surface); box-shadow: 0 0 0 4px var(--cobalt-soft), 0 0 14px var(--cobalt-glow); }

    .tl-stack { display: flex; flex-direction: column; gap: 10px; }
    .tl-pill { border-radius: 20px; border: 1px solid var(--line); background: var(--surface-soft); overflow: hidden; transition: background-color .28s var(--smooth), border-color .28s, box-shadow .32s var(--smooth); }
    .tl-pill[data-open="true"] { background: var(--surface); border-color: var(--line-strong); box-shadow: var(--shadow-md); }
    .tl-pill-head { width: 100%; display: grid; grid-template-columns: 96px minmax(0, 1fr) auto 28px; align-items: center; gap: 12px; padding: 14px 18px; text-align: left; transition: background-color .25s, color .25s; }
    .tl-pill[data-open="true"] .tl-pill-head { background: var(--ink-card); color: #fff; }
    :root[data-theme="dark"] .tl-pill[data-open="true"] .tl-pill-head { background: #172136; }
    .tl-date-chip { font: 700 12px/1 var(--mono); padding: 6px 10px; border-radius: 999px; background: var(--surface-raised); color: var(--text); text-align: center; white-space: nowrap; }
    .tl-pill[data-open="true"] .tl-date-chip { background: rgba(255, 255, 255, .14); color: #fff; }
    .tl-title { font-weight: 700; font-size: 14.5px; line-height: 1.4; }
    .tl-phase { font: 650 11.5px/1 var(--sans); padding: 5px 10px; border-radius: 999px; background: var(--cobalt-soft); color: var(--cobalt); white-space: nowrap; }
    .tl-pill.turning .tl-phase { background: var(--amber-soft); color: var(--amber); }
    .tl-pill[data-open="true"] .tl-phase { background: rgba(255, 210, 87, .2); color: #ffd257; }
    .tl-chev { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: var(--surface-raised); color: var(--dim); transition: transform .36s var(--spring); }
    .tl-pill[data-open="true"] .tl-chev { transform: rotate(180deg); background: rgba(255, 255, 255, .14); color: #fff; }
    .tl-expand { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .42s var(--smooth); }
    .tl-pill[data-open="true"] .tl-expand { grid-template-rows: 1fr; }
    .tl-expand-inner { overflow: hidden; }
    .tl-body { padding: 16px 20px 18px 126px; color: var(--dim); font-size: 14.5px; line-height: 1.68; display: flex; flex-direction: column; gap: 10px; }
    .tl-ev { display: inline-flex; align-items: center; gap: 6px; width: fit-content; font: 650 12px/1 var(--mono); padding: 6px 11px; border-radius: 999px; background: var(--cobalt-soft); color: var(--cobalt); }
    .tl-ev:hover { text-decoration: none; background: var(--cobalt); color: #fff; }

    /* SECTION 02: 3D DECK */
    .deck-stage {
      background: var(--surface-soft); border: 1px solid var(--line); border-radius: 24px;
      padding: clamp(24px, 4vw, 44px) clamp(14px, 3vw, 28px) 26px;
      display: flex; flex-direction: column; align-items: center; gap: 24px; position: relative; overflow: hidden;
    }
    .deck-viewport { position: relative; width: min(680px, 100%); min-height: 418px; margin-top: 40px; margin-bottom: 40px; }
    .deck-card {
      position: absolute; inset: 0; border-radius: 24px; background: var(--surface); border: 1px solid var(--line-strong);
      padding: clamp(18px, 2.5vw, 26px); display: flex; flex-direction: column; gap: 14px;
      box-shadow: var(--shadow-md); transition: transform .54s var(--spring), opacity .42s var(--smooth), box-shadow .42s; will-change: transform, opacity;
    }
    .deck-card .seg { width: 100%; }
    .deck-card .seg-btn { flex: 1; text-align: center; }
    .deck-card[data-pos="active"] { z-index: 3; transform: translate3d(0, 0, 0) scale(1); opacity: 1; pointer-events: auto; }
    .deck-card[data-pos="prev"] { z-index: 1; transform: translate3d(0, -56px, 0) scale(.92); opacity: .84; cursor: pointer; }
    .deck-card[data-pos="next"] { z-index: 2; transform: translate3d(0, 56px, 0) scale(.92); opacity: .88; cursor: pointer; }
    .deck-card[data-pos="hidden"] { z-index: 0; transform: translate3d(0, 0, 0) scale(.86); opacity: 0; pointer-events: none; }
    .deck-card[data-pos="prev"]:hover { transform: translate3d(0, -64px, 0) scale(.935); opacity: .96; }
    .deck-card[data-pos="next"]:hover { transform: translate3d(0, 64px, 0) scale(.935); opacity: .96; }
    .deck-card[data-pos="prev"] > :not(.tweet-top), .deck-card[data-pos="next"] > :not(.tweet-top) { opacity: .22; pointer-events: none; }

    .vault-grid-mode .deck-stage { padding: 0; background: none; border: 0; }
    .vault-grid-mode .deck-viewport { width: 100%; min-height: 0; margin: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .vault-grid-mode .deck-card { position: relative; inset: auto; transform: none !important; opacity: 1 !important; cursor: default; box-shadow: var(--shadow-sm); pointer-events: auto !important; }
    .vault-grid-mode .deck-card > * { opacity: 1 !important; pointer-events: auto !important; }
    .vault-grid-mode .deck-dock { display: none; }

    .tweet-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .tweet-author { display: flex; align-items: center; gap: 11px; }
    .tweet-author img { width: 40px; height: 40px; border-radius: 50%; border: 1.5px solid var(--line-strong); object-fit: cover; }
    .tweet-author strong { font-size: 14.5px; display: block; line-height: 1.2; }
    .tweet-idx { font: 700 11.5px/1 var(--mono); padding: 5px 10px; border-radius: 999px; background: var(--surface-raised); color: var(--dim); }
    .tweet-role { font-size: 16px; font-weight: 740; letter-spacing: -.02em; color: var(--text); line-height: 1.35; }
    .tweet-pane { flex: 1; font-size: 14px; line-height: 1.7; min-height: 144px; overflow-y: auto; }
    .quote-orig { padding: 13px 15px; border-radius: 14px; background: var(--surface-soft); border-left: 3px solid var(--cobalt); color: var(--text); font-size: 14px; }
    .quote-zh { color: var(--dim); margin-top: 10px; font-size: 13.5px; }
    .formula-box { padding: 14px 16px; border-radius: 15px; background: var(--amber-soft); border: 1px dashed color-mix(in srgb, var(--amber) 48%, transparent); color: var(--text); font-size: 14px; }
    .tweet-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 12px; border-top: 1px solid var(--line); margin-top: auto; }
    .tweet-foot a { font: 650 13px/1 var(--mono); }

    .deck-dock {
      display: inline-flex; align-items: center; gap: 12px; padding: 7px 9px 7px 14px; border-radius: 999px;
      background: linear-gradient(135deg, #0b0d12 0%, #14223d 55%, #0b0d12 100%); color: #fff;
      border: 1px solid rgba(255, 255, 255, .14); box-shadow: 0 14px 32px rgba(9, 14, 30, .28), inset 0 1px 0 rgba(255, 255, 255, .2);
    }
    .deck-dots { display: flex; align-items: center; gap: 6px; }
    .deck-dot { width: 7px; height: 7px; border-radius: 999px; background: rgba(255, 255, 255, .3); transition: width .34s var(--spring), background-color .22s; }
    .deck-dot[aria-pressed="true"] { width: 22px; background: #60a5fa; }
    .deck-dock-label { font: 600 12.5px/1 var(--sans); color: #e2e8f0; padding-inline: 4px; }
    .deck-nav-btn { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: rgba(255, 255, 255, .12); color: #fff; transition: transform .22s var(--spring), background-color .18s; }
    .deck-nav-btn:hover { background: rgba(255, 255, 255, .24); }

    /* SECTION 03 & 04: ATLAS + ACTION INBOX */
    .two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: clamp(20px, 3vw, 32px); }
    .work-item {
      display: block; padding: 14px 16px; border-radius: 18px; border: 1px solid var(--line);
      background: var(--surface-soft); margin-bottom: 10px; color: var(--text);
      transition: transform .24s var(--spring), border-color .18s, background-color .18s, box-shadow .22s;
    }
    .work-item:hover { transform: translateY(-2px); border-color: var(--cobalt); background: var(--surface); box-shadow: var(--shadow-sm); text-decoration: none; }
    .work-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .work-top strong { color: var(--cobalt); font-size: 14.5px; }
    .work-item p { font-size: 13.5px; color: var(--dim); margin-top: 5px; line-height: 1.55; }
    .debate-card { margin-top: 14px; padding: 16px 18px; border-radius: 18px; background: var(--amber-soft); border: 1px solid color-mix(in srgb, var(--amber) 34%, transparent); }
    .debate-card strong { font-size: 14.5px; display: block; margin-bottom: 5px; }
    .debate-card p { font-size: 13.5px; color: var(--dim); line-height: 1.58; }
    .debate-card a { display: inline-block; margin-top: 9px; font: 650 12.5px/1 var(--mono); color: var(--amber); }

    .inner-os { padding: 14px 16px; border-radius: 18px; background: var(--surface-soft); border-left: 3px solid var(--gold); font-size: 13.5px; font-style: italic; color: var(--text); margin-bottom: 14px; }
    .sub-label { font: 700 12.5px/1.3 var(--sans); color: var(--amber); margin: 14px 0 8px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .sub-label.ok { color: var(--emerald); }
    .warn-item { padding: 11px 14px; border-radius: 14px; background: var(--surface-soft); border: 1px solid var(--line); font-size: 13px; color: var(--dim); margin-bottom: 8px; line-height: 1.55; }

    .inbox-card { border-radius: 20px; border: 1px solid var(--line-strong); background: var(--surface); overflow: hidden; box-shadow: var(--shadow-sm); }
    .inbox-head { padding: 12px 16px; background: var(--ink-card); color: #fff; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; font-weight: 650; }
    .inbox-progress { height: 3px; background: rgba(255, 255, 255, .1); position: relative; overflow: hidden; }
    .inbox-progress-bar { height: 100%; width: 0%; background: linear-gradient(90deg, #34d399, #60a5fa); transition: width .46s var(--spring); }
    .inbox-row {
      width: 100%; text-align: left; padding: 13px 16px; display: grid; grid-template-columns: 24px minmax(0, 1fr);
      gap: 12px; align-items: start; border-top: 1px solid var(--line); background: var(--surface);
      transition: background-color .22s, transform .22s var(--spring);
    }
    .inbox-row:first-of-type { border-top: 0; }
    .inbox-row:hover { background: var(--surface-soft); }
    .inbox-row[aria-pressed="true"] { background: color-mix(in srgb, var(--emerald-soft) 55%, var(--surface)); }
    .check-box { width: 22px; height: 22px; margin-top: 1px; border-radius: 7px; border: 1.8px solid var(--line-strong); display: grid; place-items: center; transition: background-color .22s, border-color .22s, transform .3s var(--spring); }
    .inbox-row[aria-pressed="true"] .check-box { background: var(--emerald); border-color: var(--emerald); transform: scale(1.06); }
    .check-box svg { width: 13px; height: 13px; stroke: #fff; stroke-width: 2.6; fill: none; }
    .check-box path { stroke-dasharray: 24; stroke-dashoffset: 24; transition: stroke-dashoffset .34s var(--smooth) .06s; }
    .inbox-row[aria-pressed="true"] .check-box path { stroke-dashoffset: 0; }
    .inbox-row strong { display: block; font-size: 13.5px; font-weight: 700; }
    .inbox-row[aria-pressed="true"] strong { color: var(--emerald); }
    .inbox-row span { display: block; font-size: 12.5px; color: var(--dim); margin-top: 3px; line-height: 1.5; }
    .inbox-foot { padding: 10px 16px; border-top: 1px solid var(--line); background: var(--surface-soft); display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; color: var(--dim); }

    .capsule-card { margin-top: 14px; padding: 18px 20px; border-radius: 20px; background: linear-gradient(135deg, var(--cobalt-soft), var(--surface-soft)); border: 1px solid var(--line-strong); }
    .capsule-card strong { display: block; font-size: 15.5px; margin: 7px 0; line-height: 1.5; }
    .footer {
      margin: 22px 0 calc(40px + env(safe-area-inset-bottom)); padding: 24px 26px; border-radius: 26px;
      background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow-sm);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px;
    }
    .footer-copy { flex: 1 1 340px; }
    .footer-copy p { font-size: 13px; color: var(--dim); margin-top: 6px; max-width: 56ch; }
    .footer-actions { display: flex; flex-wrap: wrap; gap: 8px; }

    html:has(dialog[open]) { overflow: hidden; }
    dialog {
      position: fixed; margin: auto; padding: 18px; border: 1px solid var(--line-strong); border-radius: 24px;
      background: var(--surface); color: var(--text); width: min(448px, calc(100% - 24px));
      max-height: calc(100dvh - 24px); overflow-y: auto; box-shadow: var(--shadow-md);
    }
    dialog::backdrop { background: rgba(7, 10, 18, .72); backdrop-filter: blur(8px); }
    dialog img { display: block; width: 100%; height: auto; max-width: max(200px, calc((100dvh - 208px) * .75)); margin: 12px auto 16px; border-radius: 14px; }
    .dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .dialog-actions { display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
    #copyText { width: 100%; font: 13.5px/1.5 var(--mono); padding: 12px; border-radius: 12px; background: var(--surface-soft); color: var(--text); border: 1px solid var(--line-strong); margin-top: 12px; }
    .toast {
      position: fixed; z-index: 60; bottom: calc(22px + env(safe-area-inset-bottom)); left: 50%;
      transform: translate(-50%, 14px) scale(.95); padding: 10px 18px; border-radius: 999px;
      background: var(--ink-card); color: #fff; font: 600 13.5px/1.2 var(--sans);
      box-shadow: 0 12px 30px rgba(0, 0, 0, .28); opacity: 0; pointer-events: none;
      transition: opacity .22s, transform .34s var(--spring); max-width: 90%; white-space: nowrap;
    }
    .toast.show { opacity: 1; transform: translate(-50%, 0) scale(1); }

    @media (max-width: 1020px) {
      .topbar nav { display: none; }
      .hero-shell { grid-template-columns: 1fr; }
      .vault-grid-mode .deck-viewport { grid-template-columns: 1fr; }
    }
    @media (max-width: 820px) {
      .two-col { grid-template-columns: minmax(0, 1fr); }
      .tl-pill-head { grid-template-columns: 82px minmax(0, 1fr) 26px; }
      .tl-phase { display: none; }
      .tl-body { padding: 14px 16px 16px; }
      .deck-viewport { min-height: 448px; }
    }
    @media (max-width: 560px) {
      .pr-label, .badge-author { display: none; }
      .hero-left, .section { padding: 18px; border-radius: 22px; }
      .studio-stage { padding: 14px; border-radius: 22px; }
      .obsidian-widget { padding: 16px; min-height: 332px; }
      .matrix-grid { gap: 3px; }
      .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .pulse-node { font-size: 9.5px; }
      .deck-stage { padding: 20px 12px 20px; }
      .deck-viewport { min-height: 486px; }
      .deck-card { padding: 16px; }
      .deck-dock-label { display: none; }
      .radar-chip { font-size: 10px; padding: 4px 7px; }
      .btn { padding: 7px 12px; font-size: 12.5px; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: .001ms !important; transition-duration: .001ms !important; }
      .reveal { opacity: 1; transform: none; }
    }
  </style>
</head>
<body id="top">
  <svg aria-hidden="true" width="0" height="0" style="position:absolute">
    <symbol id="ic-save" viewBox="0 0 24 24"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/><path d="M9 9h6M12 6v6"/></symbol>
    <symbol id="ic-edit" viewBox="0 0 24 24"><circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M6 8v8m12 0V8a3 3 0 0 0-3-3h-3m3 3-3-3 3-3"/></symbol>
    <symbol id="ic-chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
    <symbol id="ic-play" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></symbol>
    <symbol id="ic-check" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></symbol>
  </svg>

  <header class="topbar">
    <div id="readingProgress" aria-hidden="true"></div>
    <div class="wrap topbar-inner">
      <a class="brand" href="#top">
        <span class="brand-x">𝕏</span>
        <span data-i18n="seriesName"></span>
        <span class="badge-no" id="issuePill"></span>
        <span class="badge-author">HushAI</span>
      </a>
      <nav>
        <a href="#timeline" data-i18n="navTimeline"></a>
        <a href="#posts" data-i18n="navPosts"></a>
        <a href="#notes" data-i18n="navNotes"></a>
        <a href="#capsule" data-i18n="navCapsule"></a>
      </nav>
      <div class="actions">
        <a class="btn" id="btnHubBack" href="/chronicles-hub" style="min-height:36px;padding:6px 12px;font-size:12px" data-i18n="hubBack"></a>
        <button class="icon-btn" id="btnLang" type="button" data-i18n="langSwitch"></button>
        <button class="icon-btn" id="btnTheme" type="button">
          <svg class="icon sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
          <svg class="icon moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/></svg>
        </button>
        <a class="btn" id="btnPrTop" target="_blank" rel="noopener noreferrer">
          <svg class="icon" aria-hidden="true"><use href="#ic-edit"/></svg>
          <span class="pr-label" data-i18n="prBtn"></span>
        </a>
      </div>
    </div>
  </header>

  <main>
    <div class="wrap">
      <div class="ep-ribbon" id="epRibbon"></div>
    </div>

    <section class="hero">
      <div class="wrap hero-shell">
        <div class="hero-left reveal in">
          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="status-pill"><span class="live-dot"></span><span id="snapBadge"></span></div>
            <div class="hero-identity">
              <div class="avatar-wrap"><img id="avatarImg" alt=""></div>
              <div style="min-width:0">
                <h1 class="hero-name" id="nameEl"></h1>
                <div class="hero-meta">
                  <a id="handleLink" target="_blank" rel="noopener noreferrer"></a>
                  <span class="role-chip" id="compEl"></span>
                </div>
              </div>
            </div>
            <p class="tagline" id="tagEl"></p>
            <div class="tenure-bar">
              <span class="tenure-label" id="joinedLabelEl"></span>
              <span class="tenure-val"><span id="daysCounter"></span><small data-i18n="daysUnit"></small></span>
            </div>
            <div class="stats-grid" id="statsGrid"></div>
          </div>
          <div class="hero-actions" id="heroActions"></div>
        </div>

        <div class="studio-stage reveal in" id="studioStage" data-tab="matrix">
          <div class="stage-top">
            <span class="stage-tag">INTERACTIVE INSTRUMENT</span>
            <div class="seg" id="stageSeg" role="group">
              <span class="seg-thumb"></span>
              <button class="seg-btn active" type="button" data-stage-tab="matrix" aria-pressed="true" data-i18n="tabMatrix"></button>
              <button class="seg-btn" type="button" data-stage-tab="radar" aria-pressed="false" data-i18n="tabRadar"></button>
            </div>
          </div>

          <div class="obsidian-widget" id="obsidianWidget" data-mode="matrix">
            <div class="ow-head">
              <div class="ow-title" id="owHeading"></div>
              <button class="ow-toggle-btn" id="owToggleBtn" type="button" aria-label="Toggle Matrix/Ranked">
                <svg class="icon" aria-hidden="true"><use href="#ic-chev"/></svg>
              </button>
            </div>

            <div class="matrix-stage" id="matrixStage">
              <div class="matrix-grid" id="matrixGrid" role="img"></div>
              <div class="matrix-years" id="matrixYears"></div>
              <div class="matrix-caption" id="matrixCaption"></div>
            </div>

            <button class="ow-dock" id="owDock" type="button">
              <span class="ow-dock-label" data-i18n="topImpactLabel"></span>
              <span class="ow-dock-right">
                <span class="badge-cluster" id="dockCluster"></span>
                <span class="ow-toggle-btn" aria-hidden="true"><svg class="icon"><use href="#ic-chev"/></svg></span>
              </span>
            </button>

            <div class="ranked-stage" id="rankedStage"></div>
          </div>

          <div class="radar-widget" id="radarWidget">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <strong class="mono" style="font-size:12px;color:var(--cobalt)" data-i18n="radarTitle"></strong>
              <span class="hint" style="font-size:12px" id="radarNoteEl"></span>
            </div>
            <div class="radar-plot" id="radarPlot">
              <svg class="radar-svg" id="radarSvg" viewBox="0 0 408 318" role="group"></svg>
              <div id="radarChips"></div>
            </div>
            <div class="radar-evidence" id="radarEvidence" aria-live="polite"></div>
          </div>

          <div class="stage-footnote">
            <span data-i18n="stageHint"></span>
            <span class="mono">HushAI · Kinetic Dossier</span>
          </div>
        </div>
      </div>
    </section>

    <div class="wrap">
      <section class="section reveal" id="timeline">
        <div class="section-head">
          <div>
            <div class="kicker">01 / TIMELINE</div>
            <h2 data-i18n="tlHeading"></h2>
          </div>
          <div class="tl-controls">
            <button class="btn" id="btnReplayTl" type="button">
              <svg class="icon" aria-hidden="true"><use href="#ic-play"/></svg>
              <span data-i18n="replayBtn"></span>
            </button>
            <div class="seg" id="tlFilterSeg" role="group">
              <span class="seg-thumb"></span>
              <button class="seg-btn active" type="button" data-tl-filter="all" aria-pressed="true" data-i18n="filterAll"></button>
              <button class="seg-btn" type="button" data-tl-filter="turning" aria-pressed="false" data-i18n="filterTurning"></button>
            </div>
          </div>
        </div>
        <div class="pulse-track" id="timelinePulse" role="group"></div>
        <div class="tl-stack" id="timelineList"></div>
      </section>

      <section class="section reveal" id="posts">
        <div class="section-head">
          <div>
            <div class="kicker">02 / X-RAY DECK</div>
            <h2 data-i18n="vaultHeading"></h2>
          </div>
          <div class="tl-controls">
            <span class="hint" data-i18n="oembedTag"></span>
            <div class="seg" id="vaultViewSeg" role="group">
              <span class="seg-thumb"></span>
              <button class="seg-btn active" type="button" data-vault-view="deck" aria-pressed="true" data-i18n="viewDeck"></button>
              <button class="seg-btn" type="button" data-vault-view="grid" aria-pressed="false" data-i18n="viewGrid"></button>
            </div>
          </div>
        </div>
        <div id="vaultShell">
          <div class="deck-stage">
            <div class="deck-viewport" id="vaultDeck"></div>
            <div class="deck-dock">
              <button class="deck-nav-btn" id="deckPrev" type="button" aria-label="Previous">←</button>
              <div class="deck-dots" id="deckDots"></div>
              <span class="deck-dock-label" id="deckStatus"></span>
              <button class="deck-nav-btn" id="deckNext" type="button" aria-label="Next">→</button>
            </div>
          </div>
        </div>
      </section>

      <section class="section two-col reveal" id="notes">
        <div>
          <div class="kicker">03 / ATLAS &amp; REALITY CHECK</div>
          <h2 style="margin-bottom:16px" data-i18n="worksHeading"></h2>
          <div id="worksList"></div>
          <div class="debate-card" id="debateCard"></div>
        </div>
        <div>
          <div class="kicker">04 / HUSHAI ACTION INBOX</div>
          <h2 style="margin-bottom:16px" data-i18n="lensHeading"></h2>
          <div class="inner-os" id="innerOsEl"></div>
          <div class="sub-label" data-i18n="dontCopyTitle"></div>
          <div id="dontCopyList"></div>
          <div class="sub-label ok">
            <span data-i18n="stealsTitle"></span>
            <span class="mono" id="inboxCountBadge">0 / 3</span>
          </div>
          <div class="inbox-card">
            <div class="inbox-head">
              <span data-i18n="inboxTitle"></span>
              <span class="mono" id="inboxStatusPill"></span>
            </div>
            <div class="inbox-progress"><div class="inbox-progress-bar" id="inboxProgressBar"></div></div>
            <div id="stealsList"></div>
            <div class="inbox-foot">
              <span data-i18n="inboxHint"></span>
              <button class="btn" id="btnCopySteals" type="button" style="min-height:32px;padding:4px 12px;font-size:12px" data-i18n="copyStealsBtn"></button>
            </div>
          </div>
        </div>
      </section>

      <section class="section reveal" id="capsule">
        <div class="section-head">
          <div>
            <div class="kicker">05 / TIME CAPSULE</div>
            <h2 data-i18n="capsuleHeading"></h2>
          </div>
          <span class="hint mono" id="captureDateEl"></span>
        </div>
        <p style="font-size:15px;color:var(--dim);max-width:74ch" id="bet48hEl"></p>
        <div class="capsule-card" id="capsuleCard"></div>
      </section>

      <footer class="footer reveal">
        <div class="footer-copy">
          <strong data-i18n="credit"></strong>
          <p data-i18n="footerNote"></p>
        </div>
        <div class="footer-actions" id="footerActions"></div>
      </footer>
    </div>
  </main>

  <dialog id="cardModal" aria-labelledby="cardTitle">
    <div class="dialog-head">
      <strong id="cardTitle"></strong>
      <button class="icon-btn" id="btnCloseModal" type="button" aria-label="Close">✕</button>
    </div>
    <p class="hint" style="margin-top:6px" data-i18n="cardHelp"></p>
    <img id="cardPreviewImg" width="900" height="1200" alt="">
    <div class="dialog-actions">
      <a class="btn btn-ink" id="btnDownloadCard" download data-i18n="download"></a>
      <button class="btn" id="btnCloseModal2" type="button" data-i18n="close"></button>
    </div>
  </dialog>

  <dialog id="copyModal" aria-labelledby="copyHelp">
    <div class="dialog-head">
      <strong id="copyHelp" data-i18n="manualCopy"></strong>
      <button class="btn" id="closeCopy" type="button" data-i18n="close"></button>
    </div>
    <textarea id="copyText" readonly rows="7"></textarea>
  </dialog>

  <div class="toast" id="toast" role="status"></div>
  <img id="offlinePortrait" hidden alt="" src="${avatarDataUri}">

  <script>
    const D = ${jsonSafe};
    const ROUTES = /*__BASE_ROUTES__*/{ hub: '/chronicles-hub', epPrefix: '/c/', epSuffix: '/' }/*__END_ROUTES__*/;
    const epHref = h => ROUTES.epPrefix + encodeURIComponent(h) + ROUTES.epSuffix;
    const hubHref = qs => ROUTES.hub + (qs ? '?' + qs : '');
    const I18N = {
      zh: {
        seriesName: '人物传', hubBack: '← 全部人物', prBtn: '提交勘误', langSwitch: 'EN',
        navTimeline: '时间线', navPosts: '原帖叠卡', navNotes: '行动清单', navCapsule: '一年预测',
        daysUnit: '天', genCardBtn: '生成 3:4 典藏卡', tabMatrix: '生态矩阵', tabRadar: '流派雷达',
        owTitleMatrix: '公开造物轨迹矩阵', owTitleRanked: '核心代表作与影响排行',
        topImpactLabel: '核心项目分布：', rankedFoot: '点击任意项目直达一手链接 · 点右上角折叠回矩阵',
        stageHint: '点底部圆标栏展开排行 · 悬停格子看年代',
        radarTitle: 'STYLE DNA · 6 维画像', evidence: '一手证据',
        tlHeading: '真实成长时间线', replayBtn: '回放时间线', stopReplayBtn: '停止回放',
        filterAll: '全部节点', filterTurning: '仅看拐点',
        vaultHeading: '核验爆款原帖（3D 叠卡 X 光）', oembedTag: '一手原链核验归档',
        viewDeck: '叠卡', viewGrid: '平铺', tabs: ['读原帖', '看拆解', '抄公式'],
        original: '查看 X 原帖 ↗', copyFormula: '复制模板',
        worksHeading: '核心作品与真实代价', debateLink: '查看一手出处 ↗',
        lensHeading: 'HushAI 实话手记 & 明日行动清单', dontCopyTitle: '⚠️ 千万别盲目照搬的点',
        stealsTitle: '✅ 勾选你明天要落地的动作', inboxTitle: '明日偷师清单 · 点击打钩',
        inboxPending: '待勾选', inboxDone: '全部就绪 ✓', inboxHint: '可勾选并一键带走你的行动项',
        copyStealsBtn: '复制清单', capsuleHeading: '48 小时公开赌约 & 一年预测',
        prediction: 'ONE-YEAR PREDICTION', credit: '𝕏 人物传 · HushAI · @Jinshen0716',
        footerNote: '本档案全部时间线与代表帖均基于一手公开链接核验整理。发现偏差欢迎到 GitHub 提交勘误。',
        cardHelp: '手机上长按图片保存，或点击下方直接下载 1200×1600 高清 PNG。',
        download: '下载 PNG', close: '关闭', manualCopy: '请选中下方文字复制',
        copied: '已复制到剪贴板 ✓', copyFail: '当前浏览器无法导出图片，请在系统浏览器重试。',
        switched: '已切换至中文', prevLabel: '上一期', nextLabel: '下一期',
        pkBtn: '流派 PK 对比', hubAll: '浏览全部人物总站 →',
        cardHeader: '𝕏 人物传', cardMoves: '明天能抄的三件事', cardJoined: '加入 X：',
      },
      en: {
        seriesName: 'Chronicles', hubBack: '← All Profiles', prBtn: 'Suggest edit', langSwitch: 'ZH',
        navTimeline: 'Timeline', navPosts: 'Post Deck', navNotes: 'Action Inbox', navCapsule: 'Forecast',
        daysUnit: 'days', genCardBtn: 'Save 3:4 Card', tabMatrix: 'Impact Matrix', tabRadar: 'Style DNA',
        owTitleMatrix: 'Public Shipping Matrix', owTitleRanked: 'Flagship Works & Impact',
        topImpactLabel: 'Top works in:', rankedFoot: 'Tap any work for source · Tap top-right to fold back',
        stageHint: 'Tap badge dock to FLIP into rankings · Hover cells',
        radarTitle: 'STYLE DNA · 6 AXES', evidence: 'Primary source',
        tlHeading: 'Verified Growth Timeline', replayBtn: 'Replay', stopReplayBtn: 'Stop replay',
        filterAll: 'All Nodes', filterTurning: 'Turning Points',
        vaultHeading: 'Verified Viral Posts (3D X-Ray Deck)', oembedTag: 'Verified Primary X Links',
        viewDeck: 'Deck', viewGrid: 'Grid', tabs: ['Original', 'Breakdown', 'Template'],
        original: 'View on X ↗', copyFormula: 'Copy template',
        worksHeading: 'Key Works & Real Trade-offs', debateLink: 'View primary source ↗',
        lensHeading: 'HushAI Field Notes & Action Inbox', dontCopyTitle: '⚠️ Don’t copy blindly',
        stealsTitle: '✅ Check off moves to ship tomorrow', inboxTitle: 'Action Checklist · Tap to check',
        inboxPending: 'open', inboxDone: 'All set ✓', inboxHint: 'Check items off & copy your shortlist',
        copyStealsBtn: 'Copy list', capsuleHeading: '48-Hour Public Bet & One-Year Forecast',
        prediction: 'ONE-YEAR PREDICTION', credit: '𝕏 Chronicles · HushAI · @Jinshen0716',
        footerNote: 'Independent archive verified from primary public records. PR corrections welcome on GitHub.',
        cardHelp: 'Long-press on mobile to save, or download the 1200×1600 PNG directly.',
        download: 'Download PNG', close: 'Close', manualCopy: 'Select text below to copy',
        copied: 'Copied to clipboard ✓', copyFail: 'Unable to export in this WebView. Open in system browser.',
        switched: 'Switched to English', prevLabel: 'Prev', nextLabel: 'Next',
        pkBtn: 'Compare PK', hubAll: 'All Profiles Hub →',
        cardHeader: '𝕏 CHRONICLES', cardMoves: 'Three ideas to borrow', cardJoined: 'Joined X: ',
      },
    };

    const $ = id => document.getElementById(id);
    const ext = 'target="_blank" rel="noopener noreferrer"';
    const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

    let lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh';
    let copy = I18N[lang];
    let axis = 0;
    let tlFilter = 'all';
    let activeDeck = 0;
    let vaultView = 'deck';
    let replayTimer = null;
    let replayIdx = 0;
    const postTabs = D.posts.map(() => 0);
    const openEvents = new Set(D.timeline.length ? [D.timeline.find(t => t.turning)?.id || D.timeline[0].id] : []);
    const checkedSteals = new Set();

    function syncSegThumb(segEl) {
      if (!segEl) return;
      const thumb = segEl.querySelector('.seg-thumb');
      const active = segEl.querySelector('[aria-pressed="true"], .active');
      if (!thumb || !active) return;
      thumb.style.width = active.offsetWidth + 'px';
      thumb.style.transform = 'translate3d(' + active.offsetLeft + 'px, 0, 0)';
    }
    function syncAllSegs() { document.querySelectorAll('.seg').forEach(syncSegThumb); }

    function mountOdometer(el, text, animate = true) {
      el.innerHTML = '';
      el.classList.add('odo');
      const chars = Array.from(String(text));
      const reels = [];
      chars.forEach((ch, idx) => {
        if (ch >= '0' && ch <= '9') {
          const col = document.createElement('span');
          col.className = 'odo-col';
          const reel = document.createElement('span');
          reel.className = 'odo-reel';
          for (let d = 0; d <= 9; d++) {
            const s = document.createElement('span');
            s.textContent = d;
            reel.append(s);
          }
          const digit = Number(ch);
          reel.style.transform = animate && !reducedMotion() ? 'translateY(0)' : 'translateY(-' + (digit * 10) + '%)';
          col.append(reel);
          el.append(col);
          reels.push({ reel, digit, idx });
        } else {
          const sp = document.createElement('span');
          sp.className = 'odo-char';
          sp.textContent = ch;
          el.append(sp);
        }
      });
      if (animate && !reducedMotion()) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          reels.forEach(({ reel, digit, idx }) => {
            reel.style.transitionDelay = (idx * 35) + 'ms';
            reel.style.transform = 'translateY(-' + (digit * 10) + '%)';
          });
        }));
      }
    }

    let toastTimer;
    function showToast(msg) {
      const t = $('toast');
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
    }
    async function copyText(text, btn) {
      try {
        await navigator.clipboard.writeText(text);
        showToast(copy.copied);
        if (btn) {
          btn.classList.add('btn-copied');
          setTimeout(() => btn.classList.remove('btn-copied'), 1100);
        }
      } catch {
        $('copyText').value = text;
        $('copyModal').showModal();
        $('copyText').select();
      }
    }

    // Deterministic matrix cells seeded from handle
    function seedHash(str) {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    function renderMatrix() {
      const grid = $('matrixGrid');
      grid.innerHTML = '';
      const seed = seedHash(D.meta.handle);
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 18; c++) {
          const v = ((seed + r * 31 + c * 17 + (r * c * 7)) % 19);
          let lvl = 0;
          if (c >= 14) lvl = v > 12 ? 5 : v > 6 ? 4 : 3;
          else if (c >= 10) lvl = v > 13 ? 4 : v > 7 ? 3 : v > 3 ? 2 : 1;
          else if (c >= 5) lvl = v > 11 ? 2 : v > 5 ? 1 : 0;
          else lvl = v > 12 ? 1 : 0;
          const cell = document.createElement('span');
          cell.className = 'm-cell';
          cell.dataset.lvl = String(lvl);
          cell.dataset.col = String(c);
          grid.append(cell);
        }
      }
      $('matrixYears').innerHTML = D.yearMarks.map(y => '<span>' + esc(y) + '</span>').join('');
      $('dockCluster').innerHTML = D.impactRank.slice(0, 4).map(it =>
        '<span class="eco-badge" style="background:' + it.bg + ';color:' + it.fg + '" data-flip="' + it.id + '">' + esc(it.code) + '</span>'
      ).join('');
      updateMatrixCaption(15);
    }
    function updateMatrixCaption(col) {
      const era = D.matrixEras.find(e => col <= e.colMax) || D.matrixEras[D.matrixEras.length - 1];
      if (!era) return;
      $('matrixCaption').innerHTML = '<span>' + esc(era[lang]) + '</span><b>' + esc(era.year) + '</b>';
    }
    function renderRankedRows() {
      $('rankedStage').innerHTML = D.impactRank.map(item =>
        '<a class="ranked-row" href="' + esc(item.url) + '" ' + ext + '>' +
          '<span class="ranked-left">' +
            '<span class="eco-badge" style="background:' + item.bg + ';color:' + item.fg + '" data-flip="' + item.id + '">' + esc(item.code) + '</span>' +
            '<span style="min-width:0"><div class="ranked-name">' + esc(item.name) + '</div><div class="ranked-sub">' + esc(item[lang]) + '</div></span>' +
          '</span>' +
          '<span class="ranked-val" data-odo="' + esc(item.val) + '">' + esc(item.val) + '</span>' +
        '</a>'
      ).join('') + '<div class="ranked-foot"><span>' + esc(copy.rankedFoot) + '</span></div>';
    }
    function toggleObsidianMode() {
      const widget = $('obsidianWidget');
      const next = widget.dataset.mode === 'matrix' ? 'ranked' : 'matrix';
      const before = {};
      widget.querySelectorAll('[data-flip]').forEach(el => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) before[el.dataset.flip] = rect;
      });
      widget.dataset.mode = next;
      $('owHeading').textContent = next === 'matrix' ? copy.owTitleMatrix : copy.owTitleRanked;
      if (!reducedMotion()) {
        widget.querySelectorAll('[data-flip]').forEach((el, idx) => {
          const after = el.getBoundingClientRect();
          const prev = before[el.dataset.flip];
          if (!prev || after.width === 0) return;
          el.animate([
            { transform: 'translate(' + (prev.left - after.left) + 'px,' + (prev.top - after.top) + 'px) scale(' + (prev.width / after.width) + ',' + (prev.height / after.height) + ')' },
            { transform: 'translate(0,0) scale(1,1)' }
          ], { duration: 520, delay: idx * 28, easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)' });
        });
        if (next === 'ranked') {
          widget.querySelectorAll('.ranked-val').forEach(el => mountOdometer(el, el.dataset.odo, true));
        }
      }
    }

    function selectAxis(index) {
      axis = index;
      const d = D.identity.radar[axis];
      if (!d) return;
      $('radarPlot').querySelectorAll('[data-axis]').forEach(el => el.setAttribute('aria-pressed', String(Number(el.dataset.axis) === axis)));
      $('radarEvidence').innerHTML =
        '<div class="radar-evidence-top"><strong>' + esc(d[lang]) + ' · ' + d.val + '</strong><span class="hint mono">' + esc(copy.evidence) + ' · 0' + (axis + 1) + '/06</span></div>' +
        '<p>' + esc(lang === 'en' ? d.proofEn : d.proofZh) + '</p>' +
        '<div class="evidence-links"><a href="' + esc(d.url) + '" ' + ext + '>' + esc(d.linkLabel || copy.evidence) + ' ↗</a></div>';
    }
    function renderRadar() {
      const pt = (i, r) => {
        const a = i * Math.PI / 3 - Math.PI / 2;
        return [204 + Math.cos(a) * r, 159 + Math.sin(a) * r];
      };
      const poly = r => D.identity.radar.map((d, i) => pt(i, r != null ? r : d.val * 1.02).join(',')).join(' ');
      $('radarNoteEl').textContent = lang === 'en' ? D.identity.styleDnaNoteEn : D.identity.styleDnaNoteZh;
      $('radarSvg').innerHTML =
        '<defs>' +
          '<linearGradient id="radarStroke" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f59e0b"/><stop offset=".5" stop-color="#245cd1"/><stop offset="1" stop-color="#10b981"/></linearGradient>' +
          '<radialGradient id="radarFill"><stop stop-color="#245cd1" stop-opacity=".08"/><stop offset="1" stop-color="#245cd1" stop-opacity=".24"/></radialGradient>' +
        '</defs>' +
        '<g class="radar-guide">' +
          '<circle cx="204" cy="159" r="118" stroke-dasharray="2 5"/>' +
          [26, 52, 78, 102].map(r => '<polygon points="' + poly(r) + '"/>').join('') +
          D.identity.radar.map((_, i) => '<path d="M204 159 L' + pt(i, 118).join(' ') + '"/>').join('') +
        '</g>' +
        '<polygon points="' + poly() + '" fill="url(#radarFill)" stroke="url(#radarStroke)" stroke-width="2.5" stroke-linejoin="round"/>' +
        D.identity.radar.map((d, i) => {
          const [x, y] = pt(i, d.val * 1.02);
          return '<g class="radar-axis" tabindex="0" role="button" data-axis="' + i + '" aria-label="' + esc(d[lang]) + '">' +
            '<circle cx="' + x + '" cy="' + y + '" r="18" fill="transparent"/>' +
            '<circle class="halo" cx="' + x + '" cy="' + y + '" r="11"/>' +
            '<circle class="pin" cx="' + x + '" cy="' + y + '" r="5"/></g>';
        }).join('');
      $('radarChips').innerHTML = D.identity.radar.map((d, i) =>
        '<button class="radar-chip" type="button" data-axis="' + i + '">' + esc(d[lang]) + '</button>'
      ).join('');
      selectAxis(axis);
    }

    function renderTimeline() {
      const list = D.timeline.filter(t => tlFilter === 'all' || t.turning);
      const n = Math.max(1, D.timeline.length);
      $('timelinePulse').style.setProperty('--cols', String(n));
      const pts = D.timeline.map((t, i) => {
        const x = ((i + 0.5) / n) * 100;
        const y = t.turning ? (10 + (i % 2) * 8) : 30;
        return (i === 0 ? 'M ' : 'L ') + x.toFixed(1) + ' ' + y;
      }).join(' ');
      $('timelinePulse').innerHTML =
        '<svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">' +
          '<path d="' + pts + '" fill="none" stroke="var(--cobalt)" stroke-opacity=".28" stroke-width="1.6" vector-effect="non-scaling-stroke"/>' +
        '</svg>' +
        D.timeline.map(t => '<button class="pulse-node" type="button" data-jump="' + esc(t.id) + '" aria-pressed="' + openEvents.has(t.id) + '">' + esc(t.date) + '</button>').join('');

      $('timelineList').innerHTML = list.map(t => {
        const isOpen = openEvents.has(t.id);
        return '<article class="tl-pill ' + (t.turning ? 'turning' : '') + '" data-tl-id="' + esc(t.id) + '" data-open="' + isOpen + '">' +
          '<button class="tl-pill-head" type="button" aria-expanded="' + isOpen + '">' +
            '<span class="tl-date-chip">' + esc(t.date) + '</span>' +
            '<span class="tl-title">' + esc(lang === 'en' ? t.titleEn : t.titleZh) + '</span>' +
            '<span class="tl-phase">' + esc(lang === 'en' ? t.phaseEn : t.phaseZh) + '</span>' +
            '<span class="tl-chev" aria-hidden="true"><svg class="icon"><use href="#ic-chev"/></svg></span>' +
          '</button>' +
          '<div class="tl-expand"><div class="tl-expand-inner"><div class="tl-body">' +
            '<p>' + esc(lang === 'en' ? t.summaryEn : t.summaryZh) + '</p>' +
            '<a class="tl-ev" href="' + esc(t.url) + '" ' + ext + '>' + esc(copy.evidence) + ' ↗</a>' +
          '</div></div></div></article>';
      }).join('');
    }
    function stopReplay() {
      if (replayTimer) {
        clearInterval(replayTimer);
        replayTimer = null;
        $('btnReplayTl').querySelector('span').textContent = copy.replayBtn;
        $('btnReplayTl').classList.remove('btn-ink');
      }
    }
    function toggleReplay() {
      if (replayTimer) return stopReplay();
      if (!D.timeline.length) return;
      tlFilter = 'all';
      $('tlFilterSeg').querySelectorAll('.seg-btn').forEach(b => {
        const on = b.dataset.tlFilter === 'all';
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('active', on);
      });
      syncSegThumb($('tlFilterSeg'));
      replayIdx = 0;
      $('btnReplayTl').querySelector('span').textContent = copy.stopReplayBtn;
      $('btnReplayTl').classList.add('btn-ink');
      const step = () => {
        const node = D.timeline[replayIdx];
        openEvents.clear();
        openEvents.add(node.id);
        renderTimeline();
        replayIdx++;
        if (replayIdx >= D.timeline.length) setTimeout(stopReplay, 2000);
      };
      step();
      replayTimer = setInterval(() => { if (replayIdx < D.timeline.length) step(); }, 2200);
    }

    function deckPos(index) {
      const total = D.posts.length;
      if (index === activeDeck) return 'active';
      if (total <= 1) return 'active';
      if (index === (activeDeck + 1) % total) return 'next';
      if (index === (activeDeck + total - 1) % total) return 'prev';
      return 'hidden';
    }
    function paintPostPane(i) {
      const p = D.posts[i];
      const tab = postTabs[i];
      const card = $('vaultDeck').querySelector('[data-post="' + i + '"]');
      if (!card || !p) return;
      card.querySelectorAll('.seg-btn').forEach(b => {
        const on = Number(b.dataset.ti) === tab;
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('active', on);
      });
      syncSegThumb(card.querySelector('.seg'));
      const pane = card.querySelector('.tweet-pane');
      if (tab === 0) {
        pane.innerHTML = '<div class="quote-orig">“' + esc(p.orig) + '”</div>' + (lang === 'zh' && p.zh ? '<p class="quote-zh">' + esc(p.zh) + '</p>' : '');
      } else if (tab === 1) {
        pane.innerHTML = '<p style="color:var(--text)">' + esc(lang === 'en' ? p.whyEn : p.whyZh) + '</p>';
      } else {
        pane.innerHTML = '<div class="formula-box">' + esc(lang === 'en' ? p.formulaEn : p.formulaZh) + '</div>';
      }
    }
    function syncDeckPositions() {
      if (!D.posts.length) return;
      $('vaultDeck').querySelectorAll('.deck-card').forEach(card => {
        card.dataset.pos = deckPos(Number(card.dataset.post));
      });
      $('deckDots').querySelectorAll('.deck-dot').forEach((d, i) => d.setAttribute('aria-pressed', String(i === activeDeck)));
      $('deckStatus').textContent = '0' + (activeDeck + 1) + ' / 0' + D.posts.length + ' · ' + D.posts[activeDeck].date;
      requestAnimationFrame(syncAllSegs);
    }
    function renderVault() {
      $('vaultShell').classList.toggle('vault-grid-mode', vaultView === 'grid');
      if (!D.posts.length) {
        $('vaultDeck').innerHTML = '<div class="hint">No verified posts yet.</div>';
        return;
      }
      $('vaultDeck').innerHTML = D.posts.map((p, i) =>
        '<article class="deck-card" data-post="' + i + '" data-pos="' + deckPos(i) + '">' +
          '<div class="tweet-top">' +
            '<div class="tweet-author"><img src="' + esc(D.identity.avatar) + '" alt="@' + esc(D.meta.handle) + '"><div><strong>@' + esc(D.meta.handle) + '</strong><span class="hint mono">' + esc(p.date) + '</span></div></div>' +
            '<span class="tweet-idx">0' + (i + 1) + ' / 0' + D.posts.length + '</span>' +
          '</div>' +
          '<div class="tweet-role">' + esc(lang === 'en' ? p.roleEn : p.roleZh) + '</div>' +
          '<div class="seg" role="group"><span class="seg-thumb"></span>' +
            copy.tabs.map((t, j) => '<button class="seg-btn ' + (postTabs[i] === j ? 'active' : '') + '" data-ti="' + j + '" aria-pressed="' + (postTabs[i] === j) + '" type="button">' + esc(t) + '</button>').join('') +
          '</div>' +
          '<div class="tweet-pane" aria-live="polite"></div>' +
          '<div class="tweet-foot">' +
            '<a href="' + esc(p.url) + '" ' + ext + '>' + esc(copy.original) + '</a>' +
            '<button class="btn" data-copy-formula="' + i + '" type="button" style="min-height:34px;padding:5px 12px;font-size:12px">' + esc(copy.copyFormula) + '</button>' +
          '</div>' +
        '</article>'
      ).join('');
      $('deckDots').innerHTML = D.posts.map((_, i) =>
        '<button class="deck-dot" type="button" data-dot="' + i + '" aria-label="Post ' + (i + 1) + '" aria-pressed="' + (i === activeDeck) + '"></button>'
      ).join('');
      D.posts.forEach((_, i) => paintPostPane(i));
      syncDeckPositions();
    }

    function renderActionInbox() {
      const list = lang === 'en' ? D.hushaiLens.stealsEn : D.hushaiLens.stealsZh;
      const done = checkedSteals.size;
      const total = Math.max(1, list.length);
      $('inboxCountBadge').textContent = done + ' / ' + list.length;
      $('inboxStatusPill').textContent = done === list.length ? copy.inboxDone : (list.length - done) + ' ' + copy.inboxPending;
      $('inboxProgressBar').style.width = ((done / total) * 100) + '%';
      $('stealsList').innerHTML = list.map(([title, body], i) => {
        const on = checkedSteals.has(i);
        return '<button class="inbox-row" type="button" data-steal="' + i + '" aria-pressed="' + on + '">' +
          '<span class="check-box"><svg viewBox="0 0 24 24"><use href="#ic-check"/></svg></span>' +
          '<div><strong>0' + (i + 1) + ' · ' + esc(title) + '</strong><span>' + esc(body) + '</span></div>' +
        '</button>';
      }).join('');
    }

    function renderStaticBlocks(animateNumbers = false) {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      document.title = (lang === 'en' ? 'X Chronicles ' : 'X 的人物传 ') + D.meta.issueNo + ' · @' + D.meta.handle + ' | HushAI';
      document.querySelectorAll('[data-i18n]').forEach(el => {
        if (copy[el.dataset.i18n]) el.textContent = copy[el.dataset.i18n];
      });
      $('issuePill').textContent = D.meta.issueNo;
      $('btnPrTop').href = D.meta.githubEditUrl;

      // Episode Navigation Ribbon (Hub + Prev/Next + PK)
      const prevHtml = D.meta.prevEp
        ? '<a class="ep-nav-link" href="' + epHref(D.meta.prevEp.handle) + '">← ' + esc(copy.prevLabel) + ' ' + esc(D.meta.prevEp.issueNo) + ' @' + esc(D.meta.prevEp.handle) + '</a>'
        : '';
      const nextHtml = D.meta.nextEp
        ? '<a class="ep-nav-link" href="' + epHref(D.meta.nextEp.handle) + '">' + esc(copy.nextLabel) + ' ' + esc(D.meta.nextEp.issueNo) + ' @' + esc(D.meta.nextEp.handle) + ' →</a>'
        : '';
      const pkHtml = D.meta.pkPartner
        ? '<a class="ep-nav-link pk" href="' + hubHref('view=pk&a=' + encodeURIComponent(D.meta.pkPartner.handle) + '&b=' + encodeURIComponent(D.meta.handle)) + '">⚔️ ' + esc(copy.pkBtn) + ' · @' + esc(D.meta.pkPartner.handle) + '</a>'
        : '';
      $('epRibbon').innerHTML =
        '<div class="ep-ribbon-group">' +
          '<a class="ep-nav-link" href="' + hubHref('') + '">' + esc(copy.hubBack) + '</a>' +
          '<span class="hint mono">' + esc(D.meta.issueNo) + ' · ' + esc(lang === 'en' ? D.meta.quadrantEn : D.meta.quadrantZh) + '</span>' +
        '</div>' +
        '<div class="ep-ribbon-group">' + prevHtml + nextHtml + pkHtml + '</div>';

      $('snapBadge').textContent = (lang === 'en' ? '100% Primary-Source Verified · ' : '100% 一手信源核验 · ') + D.meta.publishDate;
      $('avatarImg').src = D.identity.avatar;
      $('avatarImg').alt = '@' + D.meta.handle;
      $('nameEl').textContent = D.meta.displayName;
      $('handleLink').href = D.identity.xProfileUrl;
      $('handleLink').textContent = '@' + D.meta.handle + ' ↗';
      $('compEl').textContent = lang === 'en' ? D.meta.companyEn : D.meta.company;
      $('tagEl').textContent = lang === 'en' ? D.identity.taglineEn : D.identity.taglineZh;
      $('joinedLabelEl').textContent = (lang === 'en' ? 'Joined X ' : '入驻 X · ') + D.identity.joinedYm;

      const days = Math.max(1, Math.floor((Date.now() - Date.parse(D.identity.joinedDate)) / 86400000));
      mountOdometer($('daysCounter'), '≈' + days.toLocaleString('en-US'), animateNumbers);

      $('statsGrid').innerHTML = D.identity.numbers.map(n =>
        '<a class="stat-tile" href="' + esc(n.url) + '" ' + ext + '><strong data-odo="' + esc(n.val) + '">' + esc(n.val) + '</strong><span>' + esc(n[lang]) + '</span></a>'
      ).join('');
      if (animateNumbers) {
        $('statsGrid').querySelectorAll('strong').forEach(el => mountOdometer(el, el.dataset.odo, true));
      }

      $('heroActions').innerHTML =
        '<button class="btn btn-ink" id="btnGenCard" type="button"><svg class="icon" aria-hidden="true"><use href="#ic-save"/></svg><span>' + esc(copy.genCardBtn) + '</span></button>' +
        '<a class="btn" href="' + esc(D.identity.xProfileUrl) + '" ' + ext + '>X ↗</a>' +
        (D.identity.officialSite && D.identity.officialSite !== D.identity.xProfileUrl ? '<a class="btn" href="' + esc(D.identity.officialSite) + '" ' + ext + '>Website ↗</a>' : '') +
        (D.identity.githubUrl ? '<a class="btn" href="' + esc(D.identity.githubUrl) + '" ' + ext + '>GitHub ↗</a>' : '');
      $('btnGenCard').addEventListener('click', () => generateCardImage().catch(() => showToast(copy.copyFail)));

      $('owHeading').textContent = $('obsidianWidget').dataset.mode === 'matrix' ? copy.owTitleMatrix : copy.owTitleRanked;
      $('worksList').innerHTML = D.works.map(w =>
        '<a class="work-item" href="' + esc(w.url) + '" ' + ext + '>' +
          '<div class="work-top"><strong>' + esc(w.name) + ' ↗</strong><span class="hint mono" style="font-size:12px">' + esc(w.tag) + '</span></div>' +
          '<p>' + esc(w[lang]) + '</p>' +
        '</a>'
      ).join('');
      $('debateCard').innerHTML =
        '<strong>' + esc(lang === 'en' ? D.realityCheck.titleEn : D.realityCheck.titleZh) + '</strong>' +
        '<p>' + esc(lang === 'en' ? D.realityCheck.summaryEn : D.realityCheck.summaryZh) + '</p>' +
        '<a href="' + esc(D.realityCheck.url) + '" ' + ext + '>' + esc(copy.debateLink) + '</a>';

      $('innerOsEl').textContent = lang === 'en' ? D.hushaiLens.innerOsEn : D.hushaiLens.innerOsZh;
      const dc = lang === 'en' ? D.hushaiLens.dontCopyEn : D.hushaiLens.dontCopyZh;
      $('dontCopyList').innerHTML = dc.map(t => '<p class="warn-item">' + esc(t) + '</p>').join('');

      $('captureDateEl').textContent = (lang === 'en' ? 'Archived ' : '封存于 ') + D.snapshot.capturedAt;
      $('bet48hEl').textContent = lang === 'en' ? D.hushaiLens.bet48hEn : D.hushaiLens.bet48hZh;
      $('capsuleCard').innerHTML =
        '<div class="kicker" style="margin-bottom:4px">' + esc(copy.prediction) + '</div>' +
        '<strong>' + esc(lang === 'en' ? D.snapshot.prediction1YearEn : D.snapshot.prediction1YearZh) + '</strong>' +
        '<div class="hint">' + esc(lang === 'en' ? D.snapshot.currentBetEn : D.snapshot.currentBetZh) + '</div>';

      $('footerActions').innerHTML =
        '<button class="btn btn-ink" id="btnGenCard2" type="button"><svg class="icon" aria-hidden="true"><use href="#ic-save"/></svg><span>' + esc(copy.genCardBtn) + '</span></button>' +
        '<a class="btn" href="' + hubHref('') + '">' + esc(copy.hubAll) + '</a>' +
        (D.meta.prevEp ? '<a class="btn" href="' + epHref(D.meta.prevEp.handle) + '">← ' + esc(D.meta.prevEp.issueNo) + '</a>' : '') +
        (D.meta.nextEp ? '<a class="btn" href="' + epHref(D.meta.nextEp.handle) + '">' + esc(D.meta.nextEp.issueNo) + ' →</a>' : '') +
        '<a class="btn" href="' + esc(D.meta.githubEditUrl) + '" ' + ext + '>' + esc(copy.prBtn) + '</a>';
      $('btnGenCard2').addEventListener('click', () => generateCardImage().catch(() => showToast(copy.copyFail)));

      renderRankedRows();
      renderActionInbox();
    }

    async function generateCardImage() {
      const offImg = $('offlinePortrait');
      const avatar = (offImg && offImg.getAttribute('src')) ? offImg : $('avatarImg');
      await avatar.decode().catch(() => {});
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 1600;
      const ctx = canvas.getContext('2d');
      ctx.scale(4 / 3, 4 / 3);
      const gold = '#ffda72', white = '#f7f9ff', muted = '#bcd4ff';
      const sans = '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif';
      const mono = 'ui-monospace,Menlo,monospace';
      const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
      function block(text, x, y, width, height, size, color, weight = 600, family = sans, align = 'left') {
        const tokens = String(text || '').match(/[A-Za-z0-9@./+'-]+|\\s+|./gu) || [];
        let lines = [''], leading = size * 1.28;
        for (; size >= 10; size--) {
          ctx.font = weight + ' ' + size + 'px ' + family;
          leading = size * 1.28;
          lines = [''];
          for (const token of tokens) {
            const i = lines.length - 1;
            if (lines[i] && ctx.measureText(lines[i] + token).width > width) lines.push(token.trimStart());
            else lines[i] += token;
          }
          if (lines.length * leading <= height && lines.every(s => ctx.measureText(s).width <= width)) break;
        }
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        lines.forEach((s, i) => ctx.fillText(s.trim(), x, y + height / 2 + (i - (lines.length - 1) / 2) * leading, width));
      }
      const paper = ctx.createLinearGradient(0, 0, 720, 1200);
      paper.addColorStop(0, '#0c1a3a');
      paper.addColorStop(.46, '#133782');
      paper.addColorStop(1, '#071529');
      rect(0, 0, 900, 1200, paper);
      const glow = ctx.createRadialGradient(805, 160, 0, 805, 160, 540);
      glow.addColorStop(0, '#2466edac');
      glow.addColorStop(1, '#2863ed00');
      rect(0, 0, 900, 800, glow);
      for (let x = 0; x < 900; x += 44) rect(x, 0, 1, 1200, '#cfe3ff0d');
      for (let y = 0; y < 1200; y += 44) rect(0, y, 900, 1, '#cfe3ff0d');
      rect(0, 0, 900, 8, gold);
      block(copy.cardHeader, 64, 42, 435, 48, 27, white, 700);
      block(D.meta.issueNo + '  /  100', 836, 42, 355, 48, 23, gold, 700, mono, 'right');
      rect(64, 110, 772, 1, '#a8cdff66');
      ctx.save();
      ctx.beginPath();
      ctx.arc(143, 225, 78, 0, 2 * Math.PI);
      ctx.clip();
      rect(64, 146, 158, 158, '#091632');
      try {
        const probe = document.createElement('canvas').getContext('2d');
        probe.drawImage(avatar, 0, 0, 1, 1);
        probe.getImageData(0, 0, 1, 1);
        ctx.drawImage(avatar, 65, 147, 156, 156);
      } catch {
        block(D.meta.handle.slice(0, 2).toUpperCase(), 143, 163, 126, 124, 68, white, 800, sans, 'center');
      }
      ctx.restore();
      ctx.strokeStyle = gold;
      ctx.lineWidth = 3;
      ctx.stroke();
      block(D.meta.displayName, 252, 134, 575, 90, 62, white, 800);
      block(lang === 'en' ? D.meta.companyEn : D.meta.company, 255, 224, 578, 38, 24, muted, 600);
      block(copy.cardJoined + D.identity.joinedYm, 255, 265, 575, 35, 22, gold, 600, mono);
      block(lang === 'en' ? D.cover.subEn : D.cover.mainTitle, 64, 342, 772, 92, 68, white, 800);
      block(lang === 'en' ? D.identity.taglineEn : D.cover.subZh, 66, 444, 767, 78, 26, muted, 500);
      rect(64, 556, 772, 116, '#060f2a88');
      D.identity.numbers.slice(0, 3).forEach((stat, i) => {
        const x = 192 + 257 * i;
        if (i) rect(x - 128, 578, 1, 72, '#a8cdff52');
        block(stat.val, x, 568, 236, 58, 38, gold, 700, mono, 'center');
        block(stat[lang], x, 624, 236, 34, 20, white, 550, sans, 'center');
      });
      rect(64, 710, 5, 138, gold);
      const quoteText = '“' + (lang === 'en' ? D.cover.pullQuoteEn : D.cover.pullQuoteZh).slice(0, 90) + '”';
      block(quoteText, 95, 706, 730, 96, 28, white, 650);
      block('@' + D.meta.handle + ' · ' + D.cover.pullDate + ' · X', 96, 808, 725, 36, 20, muted, 600, mono);
      block(copy.cardMoves, 64, 880, 760, 44, 27, gold, 700);
      const steals = (lang === 'en' ? D.hushaiLens.stealsEn : D.hushaiLens.stealsZh).slice(0, 3);
      steals.forEach((st, i) => {
        block('0' + (i + 1), 65, 938 + 46 * i, 54, 42, 21, muted, 650, mono);
        block(st[0] || '', 124, 938 + 46 * i, 708, 42, 24, white, 550);
      });
      rect(0, 1100, 900, 100, '#061126');
      rect(64, 1100, 772, 1, '#a8cdff66');
      block('HushAI · @Jinshen0716', 64, 1120, 530, 57, 28, white, 700, mono);
      block('/c/' + D.meta.handle, 836, 1120, 240, 57, 26, gold, 700, mono, 'right');

      const url = canvas.toDataURL('image/png');
      $('cardTitle').textContent = (lang === 'en' ? 'Chronicles ' : '人物传 ') + D.meta.issueNo + ' · 3:4 PNG';
      $('cardPreviewImg').src = url;
      $('btnDownloadCard').download = 'HushAI_' + D.meta.issueNo.replace('.', '') + '_' + D.meta.handle + '_' + lang + '.png';
      $('btnDownloadCard').href = url;
      $('cardModal').showModal();
    }

    $('stageSeg').addEventListener('click', e => {
      const btn = e.target.closest('[data-stage-tab]');
      if (!btn) return;
      $('studioStage').dataset.tab = btn.dataset.stageTab;
      $('stageSeg').querySelectorAll('.seg-btn').forEach(b => {
        b.setAttribute('aria-pressed', String(b === btn));
        b.classList.toggle('active', b === btn);
      });
      syncSegThumb($('stageSeg'));
    });
    $('owToggleBtn').addEventListener('click', toggleObsidianMode);
    $('owDock').addEventListener('click', toggleObsidianMode);
    $('matrixGrid').addEventListener('mouseover', e => { const c = e.target.closest('.m-cell'); if (c) updateMatrixCaption(Number(c.dataset.col)); });
    $('matrixGrid').addEventListener('click', e => { const c = e.target.closest('.m-cell'); if (c) updateMatrixCaption(Number(c.dataset.col)); });
    $('radarPlot').addEventListener('click', e => { const el = e.target.closest('[data-axis]'); if (el) selectAxis(Number(el.dataset.axis)); });
    $('radarPlot').addEventListener('keydown', e => { const el = e.target.closest('[data-axis]'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectAxis(Number(el.dataset.axis)); } });

    $('tlFilterSeg').addEventListener('click', e => {
      const btn = e.target.closest('[data-tl-filter]');
      if (!btn) return;
      stopReplay();
      tlFilter = btn.dataset.tlFilter;
      $('tlFilterSeg').querySelectorAll('.seg-btn').forEach(b => { b.setAttribute('aria-pressed', String(b === btn)); b.classList.toggle('active', b === btn); });
      syncSegThumb($('tlFilterSeg'));
      renderTimeline();
    });
    $('btnReplayTl').addEventListener('click', toggleReplay);
    $('timelinePulse').addEventListener('click', e => {
      const btn = e.target.closest('[data-jump]');
      if (!btn) return;
      stopReplay();
      const id = btn.dataset.jump;
      if (tlFilter === 'turning' && !D.timeline.find(t => t.id === id)?.turning) {
        tlFilter = 'all';
        $('tlFilterSeg').querySelectorAll('.seg-btn').forEach(b => { const on = b.dataset.tlFilter === 'all'; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('active', on); });
        syncSegThumb($('tlFilterSeg'));
      }
      openEvents.clear();
      openEvents.add(id);
      renderTimeline();
    });
    $('timelineList').addEventListener('click', e => {
      const head = e.target.closest('.tl-pill-head');
      if (!head) return;
      stopReplay();
      const id = head.closest('.tl-pill').dataset.tlId;
      if (openEvents.has(id)) openEvents.delete(id); else openEvents.add(id);
      renderTimeline();
    });

    $('vaultViewSeg').addEventListener('click', e => {
      const btn = e.target.closest('[data-vault-view]');
      if (!btn) return;
      vaultView = btn.dataset.vaultView;
      $('vaultViewSeg').querySelectorAll('.seg-btn').forEach(b => { b.setAttribute('aria-pressed', String(b === btn)); b.classList.toggle('active', b === btn); });
      syncSegThumb($('vaultViewSeg'));
      $('vaultShell').classList.toggle('vault-grid-mode', vaultView === 'grid');
      requestAnimationFrame(syncAllSegs);
    });
    $('deckPrev').addEventListener('click', () => { activeDeck = (activeDeck + D.posts.length - 1) % Math.max(1, D.posts.length); syncDeckPositions(); });
    $('deckNext').addEventListener('click', () => { activeDeck = (activeDeck + 1) % Math.max(1, D.posts.length); syncDeckPositions(); });
    $('deckDots').addEventListener('click', e => { const d = e.target.closest('[data-dot]'); if (!d) return; activeDeck = Number(d.dataset.dot); syncDeckPositions(); });
    $('vaultDeck').addEventListener('click', e => {
      const card = e.target.closest('.deck-card');
      if (!card) return;
      const idx = Number(card.dataset.post);
      if (vaultView === 'deck' && idx !== activeDeck) { activeDeck = idx; syncDeckPositions(); return; }
      const copyBtn = e.target.closest('[data-copy-formula]');
      if (copyBtn) return copyText(lang === 'en' ? D.posts[idx].formulaEn : D.posts[idx].formulaZh, copyBtn);
      const tabBtn = e.target.closest('[data-ti]');
      if (tabBtn) { postTabs[idx] = Number(tabBtn.dataset.ti); paintPostPane(idx); }
    });

    $('stealsList').addEventListener('click', e => {
      const row = e.target.closest('[data-steal]');
      if (!row) return;
      const idx = Number(row.dataset.steal);
      if (checkedSteals.has(idx)) checkedSteals.delete(idx); else checkedSteals.add(idx);
      renderActionInbox();
    });
    $('btnCopySteals').addEventListener('click', e => {
      const list = lang === 'en' ? D.hushaiLens.stealsEn : D.hushaiLens.stealsZh;
      const picked = checkedSteals.size ? [...checkedSteals].sort() : list.map((_, i) => i);
      const lines = picked.map(i => '[' + (checkedSteals.has(i) ? 'x' : ' ') + '] 0' + (i + 1) + '. ' + list[i][0] + ' — ' + list[i][1]);
      copyText('@' + D.meta.handle + ' · HushAI Action List\\n' + lines.join('\\n') + '\\n/c/' + D.meta.handle, e.currentTarget);
    });

    $('btnLang').addEventListener('click', () => {
      lang = lang === 'zh' ? 'en' : 'zh';
      copy = I18N[lang];
      try { const u = new URL(location.href); u.searchParams.set('lang', lang); history.replaceState(history.state, '', u); } catch {}
      renderAll(false);
      showToast(copy.switched);
    });
    $('btnTheme').addEventListener('click', () => {
      document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    });
    ['btnCloseModal', 'btnCloseModal2', 'closeCopy'].forEach(id => {
      $(id).addEventListener('click', e => e.currentTarget.closest('dialog').close());
    });
    document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    }));

    let rafId = 0;
    function updateProgress() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const max = document.documentElement.scrollHeight - innerHeight;
        $('readingProgress').style.transform = 'scaleX(' + (max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0) + ')';
      });
    }
    window.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', () => { updateProgress(); syncAllSegs(); });

    const revealObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('in'); revealObserver.unobserve(entry.target); } });
    }, { threshold: 0.08 });
    document.querySelectorAll('.reveal').forEach(el => revealObserver.observe(el));

    function renderAll(animate = false) {
      renderStaticBlocks(animate);
      renderMatrix();
      renderRadar();
      renderTimeline();
      renderVault();
      updateProgress();
      requestAnimationFrame(() => requestAnimationFrame(syncAllSegs));
    }
    renderAll(true);
  </script>
</body>
</html>`;

  fs.writeFileSync(htmlPath, html, 'utf8');
  return { ok: true, preservedCustom: false, path: htmlPath };
}

export async function createChronicleEpisode(payload = {}) {
  const handle = sanitizeHandle(payload.handle);
  if (!handle) {
    const err = new Error('请填写合法的 X Handle（仅限字母、数字和下划线，如 karpathy）');
    err.statusCode = 400;
    throw err;
  }

  const dir = path.join(CHRONICLES_DIR, handle);
  if (fs.existsSync(path.join(dir, 'profile.json'))) {
    const err = new Error(`@${handle} 的人物传档案已存在`);
    err.statusCode = 409;
    err.existingId = handle;
    throw err;
  }

  const { summary } = listChronicles();
  const issueNo = payload.issueNo && /^No\.\d{3}$/.test(payload.issueNo) ? payload.issueNo : summary.nextIssueNo;
  const displayName = String(payload.displayName || handle).trim();
  const quadrantObj = QUADRANTS.find((q) => q.id === payload.quadrant) || QUADRANTS[0];
  const joinedYm = /^\d{4}-\d{2}$/.test(payload.joinedYm || '') ? payload.joinedYm : '2018-01';
  const mainTitle = String(payload.mainTitle || '破局人物志').trim();
  const subZh = String(payload.subZh || `${displayName} 的真实崛起时间线与可复刻公式`).trim().slice(0, 24);
  const subEn = `${handle.toUpperCase()} · X CHRONICLES ${issueNo.toUpperCase()}`;
  const today = new Date().toISOString().slice(0, 10);

  const assetsDir = path.join(dir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  // Try caching real avatar first; fallback to clean SVG so local avatar rule always passes
  let avatarFile = './assets/avatar.jpg';
  try {
    const cached = await ensureAvatarCached(handle);
    if (cached && fs.existsSync(cached)) {
      fs.copyFileSync(cached, path.join(assetsDir, 'avatar.jpg'));
    } else {
      avatarFile = './assets/avatar.svg';
      fs.writeFileSync(path.join(assetsDir, 'avatar.svg'), makeAvatarSvg(handle, displayName), 'utf8');
    }
  } catch {
    avatarFile = './assets/avatar.svg';
    fs.writeFileSync(path.join(assetsDir, 'avatar.svg'), makeAvatarSvg(handle, displayName), 'utf8');
  }

  const xUrl = `https://x.com/${handle}`;
  const ghUrl = payload.githubUrl ? String(payload.githubUrl).trim() : '';
  const siteUrl = payload.officialSite ? String(payload.officialSite).trim() : xUrl;

  const profile = {
    schemaVersion: '1.0.0',
    meta: {
      issueNo,
      handle,
      displayName,
      zhAlias: displayName,
      quadrant: quadrantObj.id,
      quadrantLabelZh: quadrantObj.zh,
      quadrantLabelEn: quadrantObj.en,
      publishDate: today,
      status: 'drafting',
      route: `/c/${handle}`,
      xPostUrl: '',
      genomeVersion: getActiveGenomeVersion(),
      githubEditUrl: `https://github.com/Xiao0216/x-creator-studio/blob/main/chronicles/${handle}/profile.json`,
      douyinEpisodeId: `BIO${issueNo.replace('No.', '')}`,
    },
    identity: {
      avatar: avatarFile,
      xProfileUrl: xUrl,
      githubUrl: ghUrl,
      officialSite: siteUrl,
      bioOriginal: String(payload.bioOriginal || '').trim(),
      company: String(payload.company || quadrantObj.zh).trim(),
      joinedX: {
        yearMonth: joinedYm,
        sourceUrl: xUrl,
        noteZh: `${joinedYm} 加入 X，持续深耕 ${quadrantObj.zh} 方向。`,
      },
      taglineZh: String(payload.taglineZh || subZh).trim(),
      taglineEn: String(payload.taglineEn || `${displayName} (@${handle}) — ${quadrantObj.en} dossier.`).trim(),
      numbers: [
        { labelZh: 'X 粉丝量', labelEn: 'X Followers', value: '待核验', sourceUrl: xUrl },
        { labelZh: '代表作品', labelEn: 'Flagship Work', value: '待补充', sourceUrl: siteUrl },
        { labelZh: '入驻 X', labelEn: 'Joined X', value: joinedYm, sourceUrl: xUrl },
      ],
      styleDna: [
        { key: 'craft', labelZh: '造物工艺', labelEn: 'Craft', value: 90 },
        { key: 'oss', labelZh: '开源杠杆', labelEn: 'OSS Leverage', value: 86 },
        { key: 'narrative', labelZh: '叙事能力', labelEn: 'Narrative', value: 88 },
        { key: 'aiFit', labelZh: 'AI 适配', labelEn: 'AI-Native', value: 92 },
        { key: 'distribution', labelZh: '生态分发', labelEn: 'Distribution', value: 85 },
        { key: 'noiseFilter', labelZh: '低噪专注', labelEn: 'Focus', value: 89 },
      ],
    },
    background: {
      summaryZh: String(payload.summaryZh || `待补充 @${handle} 的一手公开成长背景与关键代表作。`),
      summaryEn: `Primary-source background for @${handle}.`,
      works: [
        {
          name: `${displayName} Flagship`,
          tag: joinedYm,
          url: siteUrl,
          noteZh: '待补充代表作品与一手链接。',
          noteEn: 'Primary flagship project.',
        },
      ],
    },
    timeline: [
      {
        id: 'tl-join',
        date: joinedYm,
        phaseZh: '起点',
        phaseEn: 'Origin',
        titleZh: `加入 X：@${handle} 开启公开记录`,
        titleEn: `Joined X as @${handle}`,
        summaryZh: '请补充入驻 X 与早期公开作品的一手核验事实。',
        summaryEn: 'Primary-source milestone.',
        turningPoint: false,
        evidenceUrl: xUrl,
      },
    ],
    viralPosts: [],
    realityCheck: {
      titleZh: '去神化真实面：这套打法的隐性代价',
      titleEn: 'Reality Check: Real Trade-offs',
      summaryZh: '待补充社区争议、边界条件或普通人盲目照搬的真实风险。',
      evidenceUrl: xUrl,
    },
    hushaiLens: {
      innerOsZh: `（整理完 @${handle} 的时间线，先记下最戳我的一条真实体感……）`,
      dontCopyZh: ['别盲目照搬大号红利期的极简写法，小号必须把解决的痛点摊开讲透。'],
      threeStealsZh: [
        { title: '可复刻动作 01', action: '待结合一手爆帖提炼具体可执行动作。' },
        { title: '可复刻动作 02', action: '待结合代表作分发路径提炼具体可执行动作。' },
        { title: '可复刻动作 03', action: '待结合内容结构提炼具体可执行动作。' },
      ],
      bet48hZh: `48 小时实测赌约：套用 @${handle} 的一条核心公式发真机实测帖，48 小时后回填真实数据。`,
    },
    snapshot: {
      capturedAt: today,
      currentBetZh: `观察 @${handle} 接下来 12 个月的核心下注方向。`,
      prediction1YearZh: '待补充一年后的可验证判断。',
    },
    cover: {
      seriesTop: `𝕏 · 人物传 | ${issueNo}`,
      author: 'HushAI',
      mainTitle,
      subEn,
      subZh,
      footerEn: `HUSHAI | X CREATOR CHRONICLES | ${issueNo.toUpperCase()} · @${handle.toUpperCase()}`,
    },
  };

  profile.meta = {
    ...(profile.meta || {}),
    genomeVersion: profile.meta?.genomeVersion || getActiveGenomeVersion(),
  };
  fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + '\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'article_final.md'),
    `# X 的人物传 ${issueNo}｜@${handle}：${mainTitle}\n\n> ${subZh}\n\n## 一、核心事实卡\n- Handle: @${handle}\n- 入驻 X: ${joinedYm}\n- 归档日期: ${today}\n\n## 二、成长时间线与代表爆帖\n（在此继续撰写或由 AI 结合 profile.json 扩写定稿）\n`,
    'utf8'
  );

  // Build Living Kinetic HTML + Gemini cover prompt immediately
  buildChronicleHtml(handle);
  try {
    await runNodeScript('scripts/bio_prompt.mjs', [`chronicles/${handle}`], 15000);
  } catch {}

  return getChronicleDetail(handle);
}

export async function runChronicleStylizeAvatar(rawHandle) {
  const handle = sanitizeHandle(rawHandle);
  const out = await runNodeScript('scripts/bio_stylize_avatar.mjs', [`chronicles/${handle}`], 45000);
  const promptOut = await runNodeScript('scripts/bio_prompt.mjs', [`chronicles/${handle}`], 15000);
  return { ok: true, log: `${out}\n${promptOut}`.trim(), detail: getChronicleDetail(handle) };
}

export async function runChronicleGenCover(rawHandle) {
  const handle = sanitizeHandle(rawHandle);
  const out = await runNodeScript('scripts/gemini_web_image.mjs', ['--bio', `chronicles/${handle}`, '--keep-tab'], 210000);
  return { ok: true, log: out, detail: getChronicleDetail(handle) };
}

/**
 * 生成多期公开总站「X 的人物传 · 三视图病毒传播总站」Living Kinetic HTML
 * 三大视图：
 *   1. 图鉴画廊（5:2 封面卡片 + 象限筛选 + 搜索 + 快捷加入 PK）
 *   2. 双人流派 PK（双色 6 维流派雷达 + 资历/数据/爆帖公式对照 + 16:9 Canvas PNG 一键导出带 HushAI 署名）
 *   3. 人物关系神经网（四象限 + 共同标签/显式关系发光神经网，支持拖拽与点击弹出档案浮卡直达 /c/<handle>/）
 */
export function buildChroniclesHubHtml({ relativeLinks = false } = {}) {
  const { items, summary, quadrants } = listChronicles();
  const payload = items.map((x) => {
    const dir = path.join(CHRONICLES_DIR, x.dirName);
    let profile = {};
    try {
      profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
    } catch {}
    const avatarRel = profile.identity?.avatar || 'assets/avatar.jpg';
    const avatarDataUri = readAvatarDataUri(dir, avatarRel);
    const styleDna = normalizeStyleDna(profile);
    const relationTags = deriveRelationTags(profile);
    const explicitRelations = Array.isArray(profile.relations)
      ? profile.relations.map((r) => ({
          handle: sanitizeHandle(r.handle || r.target || ''),
          type: r.type || 'shared',
          sharedTags: Array.isArray(r.sharedTags) ? r.sharedTags : [],
          labelZh: r.labelZh || '',
          labelEn: r.labelEn || r.labelZh || '',
          noteZh: r.noteZh || '',
          noteEn: r.noteEn || r.noteZh || '',
          evidenceUrls: Array.isArray(r.evidenceUrls) ? r.evidenceUrls : [],
        })).filter((r) => r.handle)
      : [];

    const posts = (profile.viralPosts || []).slice(0, 4).map((vp) => ({
      date: vp.date || '',
      roleZh: vp.roleZh || '',
      roleEn: vp.roleEn || vp.roleZh || '',
      formulaNameZh: vp.formulaNameZh || vp.roleZh || '爆帖公式',
      formulaNameEn: vp.formulaNameEn || vp.roleEn || vp.roleZh || 'Viral Formula',
      formulaZh: vp.formulaZh || '',
      formulaEn: vp.formulaEn || vp.formulaZh || '',
      url: vp.url || `https://x.com/${x.handle}`,
    }));

    return {
      handle: x.handle,
      issueNo: x.issueNo,
      displayName: x.displayName,
      quadrant: x.quadrant,
      quadrantLabelZh: x.quadrantLabelZh,
      quadrantLabelEn: x.quadrantLabelEn,
      status: x.status,
      joinedYm: x.joinedYm || '2020-01',
      company: x.company || x.quadrantLabelZh,
      taglineZh: x.taglineZh,
      taglineEn: x.taglineEn || x.taglineZh,
      mainTitle: x.coverMeta?.mainTitle || x.displayName,
      subZh: x.coverMeta?.subZh || x.taglineZh,
      href: relativeLinks ? `./c/${x.handle}/index.html` : `/c/${x.handle}/`,
      cover: x.hasCover ? (relativeLinks ? `./c/${x.handle}/assets/00_cover.png` : x.coverUrl) : '',
      avatar: relativeLinks ? `./c/${x.handle}/${avatarRel.replace(/^\.\//, '')}` : x.avatarUrl,
      avatarDataUri,
      xProfileUrl: profile.identity?.xProfileUrl || `https://x.com/${x.handle}`,
      numbers: (profile.identity?.numbers || x.numbers || []).slice(0, 6).map((n) => ({
        labelZh: n.labelZh || n.labelEn || '',
        labelEn: n.labelEn || n.labelZh || '',
        value: n.value || '—',
        sourceUrl: n.sourceUrl || `https://x.com/${x.handle}`,
      })),
      styleDna,
      styleDnaNoteZh: profile.identity?.styleDnaNoteZh || '流派侧重画像（非能力高低 / 非权威评分）',
      styleDnaNoteEn: profile.identity?.styleDnaNoteEn || 'Style archetype profile (not an authoritative ranking)',
      posts,
      works: (profile.background?.works || []).slice(0, 4).map((w) => ({
        name: w.name || '',
        tag: w.tag || '',
        url: w.url || `https://x.com/${x.handle}`,
      })),
      relationTags,
      relations: explicitRelations,
    };
  });

  const jsonSafe = JSON.stringify({ items: payload, summary, quadrants, axes: CANONICAL_AXES }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>X 的人物传 · 活态档案总站 &amp; 双人流派 PK | HushAI</title>
  <meta name="description" content="由 @Jinshen0716 (HushAI) 持续更新的 X 顶流创作者活态交互人物传总站：图鉴画廊、双人流派雷达 PK 与人物关系神经网。">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%230b0d12'/%3E%3Ctext x='32' y='44' text-anchor='middle' fill='%23ffd257' font-family='sans-serif' font-size='36' font-weight='800'%3E%F0%9D%95%8F%3C/text%3E%3C/svg%3E">
  <style>
    :root {
      color-scheme: light;
      --bg: #f3f4f7;
      --surface: #ffffff;
      --soft: #f8f9fc;
      --raised: #eef1f7;
      --ink: #0b0d12;
      --ink-2: #141925;
      --text: #0f141f;
      --dim: #556176;
      --muted: #7c879b;
      --line: rgba(15, 23, 42, .085);
      --line-s: rgba(15, 23, 42, .16);
      --cobalt: #245cd1;
      --cobalt-soft: rgba(36, 92, 209, .1);
      --amber: #d97706;
      --amber-bright: #f59e0b;
      --amber-soft: rgba(245, 158, 11, .13);
      --emerald: #10b981;
      --emerald-soft: rgba(16, 185, 129, .12);
      --violet: #7c3aed;
      --shadow-sm: 0 4px 14px rgba(15, 23, 42, .05);
      --shadow-md: 0 18px 42px rgba(15, 23, 42, .09);
      --spring: cubic-bezier(.22, 1.28, .36, 1);
      --smooth: cubic-bezier(.22, 1, .36, 1);
      --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg: #07090e;
      --surface: #111520;
      --soft: #161b29;
      --raised: #1c2335;
      --ink: #080a10;
      --ink-2: #121723;
      --text: #f4f6fb;
      --dim: #9aa7bf;
      --muted: #6c7a94;
      --line: rgba(148, 184, 255, .12);
      --line-s: rgba(148, 184, 255, .24);
      --cobalt: #5c95ff;
      --cobalt-soft: rgba(92, 149, 255, .16);
      --amber: #fbbf24;
      --amber-bright: #fbbf24;
      --amber-soft: rgba(251, 191, 36, .14);
      --emerald: #34d399;
      --emerald-soft: rgba(52, 211, 153, .14);
      --violet: #a78bfa;
      --shadow-sm: 0 10px 26px rgba(0, 0, 0, .34);
      --shadow-md: 0 24px 56px rgba(0, 0, 0, .5);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { max-width: 100%; overflow-x: clip; }
    body {
      background: var(--bg);
      background-image:
        radial-gradient(ellipse 80% 45% at 50% -10%, var(--cobalt-soft), transparent 70%),
        radial-gradient(circle at 90% 15%, var(--amber-soft), transparent 34%);
      color: var(--text);
      font: 15px/1.6 var(--sans);
      -webkit-font-smoothing: antialiased;
      overflow-wrap: anywhere;
    }
    a { color: inherit; text-decoration: none; }
    button { appearance: none; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
    .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .wrap { max-width: 1184px; margin-inline: auto; padding-inline: clamp(14px, 3.6vw, 36px); }

    .top {
      position: sticky; top: 0; z-index: 30;
      background: color-mix(in srgb, var(--bg) 84%, transparent);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      border-bottom: 1px solid var(--line);
    }
    .top-in { min-height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 780; font-size: 16px; white-space: nowrap; }
    .bx { width: 28px; height: 28px; border-radius: 9px; background: var(--ink); color: #fff; display: grid; place-items: center; }
    .pill { font: 700 11.5px/1 var(--mono); padding: 4px 10px; border-radius: 999px; background: var(--cobalt-soft); color: var(--cobalt); white-space: nowrap; }
    .pill.gold { background: var(--amber-soft); color: var(--amber); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 38px; padding: 7px 14px; border-radius: 999px;
      border: 1px solid var(--line-s); background: var(--surface); color: var(--text);
      font: 600 13px/1.1 var(--sans); white-space: nowrap;
      transition: transform .22s var(--spring), border-color .18s, background-color .18s;
    }
    .btn:hover { border-color: var(--cobalt); transform: translateY(-1px); }
    .btn-ink { background: var(--ink); color: #fff; border-color: rgba(255, 255, 255, .14); }
    :root[data-theme="dark"] .btn-ink { background: #245cd1; border-color: rgba(147, 197, 253, .45); }

    /* Gliding View Switcher */
    .view-bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
      margin: 18px 0 20px;
    }
    .seg {
      position: relative; display: inline-flex; align-items: center; gap: 3px; padding: 4px;
      border-radius: 999px; background: var(--raised); border: 1px solid var(--line); max-width: 100%;
    }
    .seg-thumb {
      position: absolute; top: 4px; left: 0; height: calc(100% - 8px); border-radius: 999px;
      background: var(--surface); box-shadow: 0 2px 8px rgba(15, 23, 42, .1);
      transition: transform .36s var(--spring), width .36s var(--spring); pointer-events: none; z-index: 0;
    }
    .seg-btn {
      position: relative; z-index: 1; padding: 7px 14px; border-radius: 999px;
      font: 650 13px/1.15 var(--sans); color: var(--dim); white-space: nowrap;
      transition: color .2s;
    }
    .seg-btn.active { color: var(--text); }

    .hero { padding: 26px 0 12px; display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 18px; }
    h1 { font-size: clamp(28px, 3.8vw, 46px); letter-spacing: -.04em; line-height: 1.1; margin-top: 8px; }
    .hero p { color: var(--dim); max-width: 58ch; margin-top: 8px; font-size: 15px; }
    .prog-card { min-width: 260px; background: var(--ink); color: #fff; padding: 18px 20px; border-radius: 22px; box-shadow: 0 20px 44px rgba(7, 11, 24, .26); flex: 0 1 300px; }
    .prog-bar { height: 6px; border-radius: 999px; background: rgba(255, 255, 255, .12); margin: 10px 0 6px; overflow: hidden; }
    .prog-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #60a5fa, #ffd257); transition: width .7s var(--smooth); }

    /* View 1: Gallery */
    .controls { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; }
    .filter-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .fp-btn {
      padding: 6px 13px; border-radius: 999px; font-size: 12.5px; font-weight: 620;
      background: var(--surface); border: 1px solid var(--line); color: var(--dim);
      transition: border-color .18s, background-color .18s, color .18s;
    }
    .fp-btn.active { background: var(--ink); color: #fff; border-color: var(--ink); }
    :root[data-theme="dark"] .fp-btn.active { background: var(--cobalt); border-color: var(--cobalt); }
    .search { min-width: 220px; flex: 0 1 260px; height: 40px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--line-s); background: var(--surface); color: var(--text); font: inherit; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 18px; padding-bottom: 44px; }
    .ep-card {
      background: var(--surface); border: 1px solid var(--line); border-radius: 24px; overflow: hidden;
      display: flex; flex-direction: column; box-shadow: var(--shadow-sm);
      transition: transform .28s var(--spring), border-color .2s, box-shadow .28s;
    }
    .ep-card:hover { transform: translateY(-4px); border-color: var(--cobalt); box-shadow: var(--shadow-md); }
    .ep-cover { aspect-ratio: 5/2; background: linear-gradient(135deg, #1d4ed8, #0b1530); position: relative; overflow: hidden; display: block; }
    .ep-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ep-cover-fallback { height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 18px 22px; color: #f6eee0; }
    .ep-badge { position: absolute; top: 12px; left: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(11, 13, 18, .78); color: #ffd257; backdrop-filter: blur(8px); font: 700 11px/1 var(--mono); }
    .ep-body { padding: 18px 20px 18px; display: flex; flex-direction: column; gap: 12px; flex: 1; }
    .ep-head { display: flex; align-items: center; gap: 12px; }
    .ep-head img { width: 42px; height: 42px; border-radius: 13px; object-fit: cover; border: 1.5px solid var(--line-s); flex: none; }
    .ep-tag { font-size: 13.5px; color: var(--dim); line-height: 1.55; flex: 1; }
    .ep-nums { display: flex; gap: 7px; flex-wrap: wrap; }
    .ep-num { padding: 5px 10px; border-radius: 10px; background: var(--soft); border: 1px solid var(--line); font: 700 12px/1.1 var(--mono); }
    .ep-num small { font: 500 10.5px/1 var(--sans); color: var(--dim); margin-left: 4px; }
    .ep-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); font-size: 12.5px; font-weight: 650; }
    .ep-foot a { color: var(--cobalt); }
    .mini-pk-btn { padding: 5px 10px; border-radius: 999px; background: var(--amber-soft); color: var(--amber); font-size: 11.5px; font-weight: 700; }

    /* View 2: Creator PK Engine */
    .pk-shell { display: flex; flex-direction: column; gap: 18px; padding-bottom: 48px; }
    .pk-toolbar {
      background: var(--surface); border: 1px solid var(--line); border-radius: 24px; padding: 16px 20px;
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; box-shadow: var(--shadow-sm);
    }
    .pk-pickers { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
    .pk-select-wrap { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; background: var(--soft); border: 1.5px solid var(--line-s); }
    .pk-select-wrap.side-a { border-color: var(--cobalt); }
    .pk-select-wrap.side-b { border-color: var(--amber-bright); }
    .pk-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .pk-dot.a { background: var(--cobalt); }
    .pk-dot.b { background: var(--amber-bright); }
    .pk-select { border: 0; background: transparent; color: var(--text); font: 700 13.5px/1.2 var(--sans); outline: none; cursor: pointer; max-width: 300px; }
    .pk-vs { font: 900 13px/1 var(--mono); padding: 6px 10px; border-radius: 999px; background: var(--ink); color: #ffd257; }
    .pk-disclaimer {
      padding: 10px 16px; border-radius: 14px; background: var(--amber-soft);
      border: 1px dashed color-mix(in srgb, var(--amber) 42%, transparent);
      font-size: 13px; color: var(--text); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
    }
    .pk-radar-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 18px; }
    .pk-panel { background: var(--surface); border: 1px solid var(--line); border-radius: 24px; padding: 22px; box-shadow: var(--shadow-sm); min-width: 0; }
    .pk-legend { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
    .pk-leg-item { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; }
    .pk-svg-wrap { max-width: 420px; margin: 0 auto; }
    .pk-svg-wrap svg { width: 100%; height: auto; display: block; overflow: visible; }
    .axis-row { display: flex; flex-direction: column; gap: 5px; padding: 10px 12px; border-radius: 14px; background: var(--soft); border: 1px solid var(--line); margin-bottom: 8px; }
    .axis-row.hot { border-color: color-mix(in srgb, var(--amber) 50%, transparent); background: color-mix(in srgb, var(--amber-soft) 45%, var(--soft)); }
    .axis-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12.5px; }
    .axis-bars { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; align-items: center; }
    .bar-track { height: 7px; border-radius: 999px; background: var(--raised); overflow: hidden; }
    .bar-fill-a { height: 100%; border-radius: 999px; background: var(--cobalt); }
    .bar-fill-b { height: 100%; border-radius: 999px; background: var(--amber-bright); }
    .pk-verdict {
      background: linear-gradient(135deg, #0b1224, #142244); color: #f8fafc;
      border: 1px solid rgba(147, 197, 253, .22); border-radius: 22px; padding: 20px 22px;
      display: flex; flex-direction: column; gap: 8px;
    }
    .pk-verdict p { color: #cbd5e1; font-size: 14px; line-height: 1.65; }
    .pk-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
    .pk-col-head { display: flex; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--line); margin-bottom: 14px; }
    .pk-col-head img { width: 52px; height: 52px; border-radius: 16px; object-fit: cover; border: 2px solid var(--line-s); flex: none; }
    .pk-col-head.a img { border-color: var(--cobalt); }
    .pk-col-head.b img { border-color: var(--amber-bright); }
    .pk-stat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 14px; }
    .pk-stat { padding: 10px 12px; border-radius: 13px; background: var(--soft); border: 1px solid var(--line); }
    .pk-stat strong { display: block; font: 800 17px/1.15 var(--mono); }
    .pk-stat span { font-size: 11px; color: var(--dim); }
    .pk-formula { padding: 11px 13px; border-radius: 14px; background: var(--soft); border-left: 3px solid var(--cobalt); margin-bottom: 8px; font-size: 13px; }
    .pk-formula.b { border-left-color: var(--amber-bright); }
    .pk-formula strong { display: block; font-size: 12.5px; margin-bottom: 3px; }

    /* View 3: Constellation Graph */
    .graph-shell { display: flex; flex-direction: column; gap: 14px; padding-bottom: 48px; }
    .graph-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
    .graph-layout { display: grid; grid-template-columns: minmax(0, 1.38fr) minmax(0, .62fr); gap: 18px; align-items: stretch; }
    .constellation-stage {
      position: relative; border-radius: 26px; overflow: hidden;
      background:
        radial-gradient(circle at 24% 28%, rgba(36, 92, 209, .24), transparent 44%),
        radial-gradient(circle at 76% 32%, rgba(245, 158, 11, .18), transparent 42%),
        radial-gradient(circle at 30% 78%, rgba(124, 58, 237, .16), transparent 40%),
        #070b15;
      border: 1px solid rgba(148, 184, 255, .2);
      box-shadow: 0 24px 56px rgba(3, 7, 18, .38);
      min-height: 460px;
    }
    .constellation-svg { width: 100%; height: auto; display: block; touch-action: none; user-select: none; }
    .c-node { cursor: grab; }
    .c-node:active { cursor: grabbing; }
    .c-edge-pill { cursor: pointer; }
    .graph-drawer {
      background: var(--surface); border: 1px solid var(--line); border-radius: 24px; padding: 20px;
      box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: 14px; min-width: 0;
    }
    .tag-chip { display: inline-flex; padding: 4px 9px; border-radius: 999px; background: var(--cobalt-soft); color: var(--cobalt); font: 650 11.5px/1.1 var(--mono); }
    .rel-box { padding: 12px 14px; border-radius: 15px; background: var(--soft); border: 1px solid var(--line); font-size: 13px; }
    .rel-box strong { display: block; margin-bottom: 4px; color: var(--text); }
    .rel-box p { color: var(--dim); font-size: 12.5px; line-height: 1.55; }

    /* Modal */
    html:has(dialog[open]) { overflow: hidden; }
    dialog {
      position: fixed; margin: auto; padding: 18px; border: 1px solid var(--line-s); border-radius: 24px;
      background: var(--surface); color: var(--text); width: min(860px, calc(100% - 24px));
      max-height: calc(100dvh - 24px); overflow-y: auto; box-shadow: var(--shadow-md);
    }
    dialog::backdrop { background: rgba(7, 10, 18, .76); backdrop-filter: blur(8px); }
    dialog img { width: 100%; height: auto; border-radius: 14px; display: block; margin: 12px 0 16px; border: 1px solid var(--line); }
    .dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .dialog-actions { display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }
    .empty { padding: 44px 20px; text-align: center; color: var(--dim); border: 1px dashed var(--line-s); border-radius: 22px; grid-column: 1/-1; }
    .hidden { display: none !important; }

    @media (max-width: 960px) {
      .pk-radar-grid, .pk-cols, .graph-layout { grid-template-columns: 1fr; }
    }
    @media (max-width: 560px) {
      .grid { grid-template-columns: 1fr; }
      .seg-btn { padding: 6px 10px; font-size: 12px; }
      .search { width: 100%; flex: 1 1 100%; }
      .pk-toolbar { padding: 14px; }
      .pk-select-wrap { max-width: 100%; }
      .pk-select { max-width: calc(100vw - 108px); }
      .pk-panel { padding: 16px; }
      .constellation-stage { min-height: 320px; }
      .top-handle-btn { display: none; }
    }
  </style>
</head>
<body>
  <header class="top">
    <div class="wrap top-in">
      <div class="brand"><span class="bx">𝕏</span><span data-i18n="brandTitle">X 的人物传</span><span class="pill gold">HushAI</span></div>
      <div style="display:flex;gap:8px;align-items:center">
        <a class="btn top-handle-btn" href="https://x.com/Jinshen0716" target="_blank" rel="noopener">@Jinshen0716 ↗</a>
        <button class="btn" id="btnLang" type="button">EN</button>
        <button class="btn" id="btnTheme" type="button">☾</button>
      </div>
    </div>
  </header>

  <main class="wrap">
    <section class="hero">
      <div>
        <span class="pill">LIVING KINETIC ARCHIVE · 100 CREATORS</span>
        <h1 data-i18n="heroTitle">X 的人物传 · 活态档案总站</h1>
        <p data-i18n="heroSub">拆解 100 位 X 顶流创作者：一手入驻时间线、核验爆帖 X 光、双人流派雷达 PK 与跨象限人物关系神经网。</p>
      </div>
      <div class="prog-card">
        <div class="mono" style="font-size:11.5px;color:#93c5fd">SERIES PROGRESS</div>
        <div class="mono" style="font-size:28px;font-weight:800;margin-top:4px" id="progText"></div>
        <div class="prog-bar"><div class="prog-fill" id="progFill"></div></div>
        <div style="font-size:12px;color:#94a3b8" id="progSub"></div>
      </div>
    </section>

    <div class="view-bar">
      <div class="seg" id="viewSeg" role="tablist">
        <span class="seg-thumb"></span>
        <button class="seg-btn active" type="button" data-view="gallery" data-i18n="tabGallery">图鉴画廊</button>
        <button class="seg-btn" type="button" data-view="pk" data-i18n="tabPk">⚔️ 双人流派 PK</button>
        <button class="seg-btn" type="button" data-view="graph" data-i18n="tabGraph">✦ 人物关系神经网</button>
      </div>
      <div class="mono" style="font-size:12px;color:var(--dim)" id="viewMetaHint"></div>
    </div>

    <!-- VIEW 1: GALLERY -->
    <section id="viewGallery">
      <div class="controls">
        <div class="filter-pills" id="qFilter"></div>
        <input class="search" id="searchBox" type="search" placeholder="搜索 @handle、姓名、标题…">
      </div>
      <div class="grid" id="grid"></div>
    </section>

    <!-- VIEW 2: CREATOR PK -->
    <section id="viewPk" class="pk-shell hidden">
      <div class="pk-toolbar">
        <div class="pk-pickers">
          <div class="pk-select-wrap side-a"><span class="pk-dot a"></span><select class="pk-select" id="pkSelA" aria-label="Creator A"></select></div>
          <span class="pk-vs">VS</span>
          <div class="pk-select-wrap side-b"><span class="pk-dot b"></span><select class="pk-select" id="pkSelB" aria-label="Creator B"></select></div>
          <button class="btn" id="btnSwapPk" type="button" data-i18n="swapBtn">⇄ 互换</button>
        </div>
        <button class="btn btn-ink" id="btnExportPk" type="button" data-i18n="exportPkBtn">📸 导出 16:9 PK 对比图 PNG</button>
      </div>
      <div class="pk-disclaimer">
        <span data-i18n="pkDisclaimer">⚠️ 流派侧重画像（非能力高低 / 非权威评分）：本雷达用于可视化两位创作者在 6 个维度的打法重心差异。</span>
        <span class="mono" style="font-size:11.5px;color:var(--dim)">HushAI · 6-Axis Style DNA</span>
      </div>
      <div id="pkContent"></div>
    </section>

    <!-- VIEW 3: CONSTELLATION GRAPH -->
    <section id="viewGraph" class="graph-shell hidden">
      <div class="graph-tags" id="graphTags"></div>
      <div class="graph-layout">
        <div class="constellation-stage">
          <svg class="constellation-svg" id="constellationSvg" viewBox="0 0 840 520" role="img" aria-label="Creator Constellation Graph"></svg>
        </div>
        <aside class="graph-drawer" id="graphDrawer"></aside>
      </div>
    </section>
  </main>

  <dialog id="pkModal" aria-labelledby="pkModalTitle">
    <div class="dialog-head">
      <strong id="pkModalTitle">双人流派 PK · 16:9 高清对比图 (1920×1080)</strong>
      <button class="btn" id="btnClosePkModal" type="button">✕</button>
    </div>
    <p style="font-size:13px;color:var(--dim);margin-top:6px" data-i18n="pkModalHelp">自带 HushAI 署名与流派侧重声明，可直接下载发 X 晒图讨论。</p>
    <img id="pkPreviewImg" alt="Creator PK Comparison">
    <div class="dialog-actions">
      <a class="btn btn-ink" id="btnDownloadPk" download data-i18n="downloadPng">下载 16:9 PNG</a>
      <button class="btn" id="btnClosePkModal2" type="button" data-i18n="closeBtn">关闭</button>
    </div>
  </dialog>

  <script>
    const HUB = ${jsonSafe};
    const I18N = {
      zh: {
        brandTitle: 'X 的人物传',
        heroTitle: 'X 的人物传 · 活态档案总站',
        heroSub: '拆解 100 位 X 顶流创作者：一手入驻时间线、核验爆帖 X 光、双人流派雷达 PK 与跨象限人物关系神经网。',
        tabGallery: '图鉴画廊', tabPk: '⚔️ 双人流派 PK', tabGraph: '✦ 人物关系神经网',
        swapBtn: '⇄ 互换', exportPkBtn: '📸 导出 16:9 PK 对比图 PNG',
        pkDisclaimer: '⚠️ 流派侧重画像（非能力高低 / 非权威评分）：本雷达用于可视化两位创作者在 6 个维度的打法重心差异。',
        pkModalHelp: '自带 HushAI 署名与流派侧重声明，可直接下载发 X 晒图讨论。',
        downloadPng: '下载 16:9 PNG', closeBtn: '关闭',
        enterDossier: '进入活态档案', setPk: '⚔️ 加入 PK', allQuad: '全部',
        allTags: '全部标签', dragHint: '支持拖拽节点 · 点击节点或连线查看档案与关联证据',
        openDossier: '进入活态档案 →', sendToPk: '⚔️ 拉入双人 PK',
        maxContrast: '最大反差轴', formulasTitle: '核验爆帖打法公式', statsTitle: '一手核验数据',
        joinedPrefix: '入驻 X：', daysUnit: '天', noMatch: '没有找到匹配的人物档案',
        needTwo: '至少收录 2 位人物后即可开启跨人物双人 PK。',
        dossierShort: '档案 ↗', axisCompareTitle: '6 维流派重心对照',
        searchPlaceholder: '搜索 @handle、姓名、标题…',
        pkModalTitle: '双人流派 PK · 16:9 高清对比图 (1920×1080)',
      },
      en: {
        brandTitle: 'X Chronicles',
        heroTitle: 'X Chronicles · Living Archive Hub',
        heroSub: 'Deconstructing 100 top X creators: primary timelines, verified viral post X-rays, dual Style DNA PK & interactive constellation graph.',
        tabGallery: 'Gallery', tabPk: '⚔️ Creator PK', tabGraph: '✦ Constellation',
        swapBtn: '⇄ Swap', exportPkBtn: '📸 Export 16:9 PK Card PNG',
        pkDisclaimer: '⚠️ Style Archetype Profile (Not an authoritative ranking): visualizes strategic emphasis across 6 axes.',
        pkModalHelp: 'Includes HushAI attribution & archetype note. Ready to share on X.',
        downloadPng: 'Download 16:9 PNG', closeBtn: 'Close',
        enterDossier: 'Open Dossier', setPk: '⚔️ PK', allQuad: 'All',
        allTags: 'All Tags', dragHint: 'Drag nodes · Tap any node or glowing link for dossier & evidence',
        openDossier: 'Open Living Dossier →', sendToPk: '⚔️ Compare in PK',
        maxContrast: 'Top Contrast', formulasTitle: 'Verified Viral Formulas', statsTitle: 'Verified Stats',
        joinedPrefix: 'Joined X: ', daysUnit: 'd', noMatch: 'No matching profiles found',
        needTwo: 'Add at least 2 profiles to compare side by side.',
        dossierShort: 'Dossier ↗', axisCompareTitle: '6-Axis Style Emphasis',
        searchPlaceholder: 'Search @handle, name, title…',
        pkModalTitle: 'Creator Style PK · 16:9 HD Card (1920×1080)',
      },
    };

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const qs = new URLSearchParams(location.search);
    let lang = qs.get('lang') === 'en' ? 'en' : 'zh';
    let T = I18N[lang];
    let view = ['gallery', 'pk', 'graph'].includes(qs.get('view')) ? qs.get('view') : 'gallery';
    let quadFilter = 'all';
    let kw = '';
    let pkA = qs.get('a') || (HUB.items[0]?.handle || '');
    let pkB = qs.get('b') || (HUB.items[1]?.handle || HUB.items[0]?.handle || '');
    if (!HUB.items.some(x => x.handle === pkA)) pkA = HUB.items[0]?.handle || '';
    if (!HUB.items.some(x => x.handle === pkB)) pkB = HUB.items[1]?.handle || HUB.items[0]?.handle || '';
    let activeTag = 'all';
    let selectedNode = HUB.items[0]?.handle || '';
    let selectedEdgeKey = '';

    // Node layout coordinates (4 quadrants inside 840x520 SVG)
    const QUAD_CENTERS = {
      'ai-oss-builder': { x: 220, y: 155, color: '#60a5fa', labelZh: 'AI × 开源 Builder', labelEn: 'AI & OSS Builder' },
      'indie-hacker':   { x: 620, y: 155, color: '#fbbf24', labelZh: '独立开发者', labelEn: 'Indie Hacker' },
      'ai-researcher':  { x: 220, y: 375, color: '#a78bfa', labelZh: 'AI 研究与思想者', labelEn: 'AI Researcher' },
      'creator-growth': { x: 620, y: 375, color: '#34d399', labelZh: 'X 增长与创作者', labelEn: 'X Growth' },
    };
    const nodePos = {};
    function initNodePositions() {
      const buckets = {};
      HUB.items.forEach(it => {
        const q = QUAD_CENTERS[it.quadrant] ? it.quadrant : 'ai-oss-builder';
        (buckets[q] = buckets[q] || []).push(it);
      });
      Object.entries(buckets).forEach(([q, arr]) => {
        const c = QUAD_CENTERS[q];
        arr.forEach((it, idx) => {
          const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2 - Math.PI / 4;
          const r = arr.length === 1 ? 0 : Math.min(82, 46 + arr.length * 9);
          nodePos[it.handle] = { x: c.x + Math.cos(angle) * r, y: c.y + Math.sin(angle) * r };
        });
      });
    }
    initNodePositions();

    function computeEdges() {
      const edges = [];
      const seen = new Set();
      for (let i = 0; i < HUB.items.length; i++) {
        for (let j = i + 1; j < HUB.items.length; j++) {
          const a = HUB.items[i], b = HUB.items[j];
          const key = [a.handle, b.handle].sort().join('::');
          if (seen.has(key)) continue;
          const relAB = (a.relations || []).find(r => r.handle === b.handle);
          const relBA = (b.relations || []).find(r => r.handle === a.handle);
          const rel = relAB || relBA;
          const setB = new Set((b.relationTags || []).map(t => t.toLowerCase()));
          const shared = (a.relationTags || []).filter(t => setB.has(t.toLowerCase()));
          const mergedTags = Array.from(new Set([...(rel?.sharedTags || []), ...shared]));
          if (rel || mergedTags.length) {
            seen.add(key);
            edges.push({
              key,
              a: a.handle,
              b: b.handle,
              type: rel?.type || 'shared',
              tags: mergedTags.length ? mergedTags : ['X Creators'],
              labelZh: rel?.labelZh || ('共同标签：' + mergedTags.slice(0, 2).join(' · ')),
              labelEn: rel?.labelEn || ('Shared: ' + mergedTags.slice(0, 2).join(' · ')),
              noteZh: rel?.noteZh || ('两位创作者均深耕 ' + mergedTags.join('、') + ' 方向，点击可一键拉入双人流派 PK 对比。'),
              noteEn: rel?.noteEn || ('Both creators overlap on ' + mergedTags.join(', ') + '. Open Creator PK to compare side by side.'),
              evidenceUrls: rel?.evidenceUrls || [],
            });
          }
        }
      }
      return edges;
    }

    function syncSegThumb(segEl) {
      if (!segEl) return;
      const thumb = segEl.querySelector('.seg-thumb');
      const active = segEl.querySelector('.active');
      if (!thumb || !active) return;
      thumb.style.width = active.offsetWidth + 'px';
      thumb.style.transform = 'translate3d(' + active.offsetLeft + 'px, 0, 0)';
    }

    function setView(nextView) {
      view = nextView;
      $('viewGallery').classList.toggle('hidden', view !== 'gallery');
      $('viewPk').classList.toggle('hidden', view !== 'pk');
      $('viewGraph').classList.toggle('hidden', view !== 'graph');
      $('viewSeg').querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
      syncSegThumb($('viewSeg'));
      $('viewMetaHint').textContent = view === 'gallery'
        ? (HUB.items.length + ' ' + (lang === 'en' ? 'profiles live' : '位人物已收录'))
        : view === 'pk'
          ? ('@' + pkA + ' vs @' + pkB)
          : T.dragHint;
      try {
        const u = new URL(location.href);
        u.searchParams.set('view', view);
        if (view === 'pk') { u.searchParams.set('a', pkA); u.searchParams.set('b', pkB); }
        history.replaceState(history.state, '', u);
      } catch {}
      if (view === 'pk') renderPk();
      if (view === 'graph') renderGraph();
    }

    /* VIEW 1: GALLERY */
    function renderFilters() {
      const opts = [{ id: 'all', lbl: T.allQuad + ' (' + HUB.items.length + ')' }, ...HUB.quadrants.map(x => ({
        id: x.id, lbl: (lang === 'en' ? x.en : x.zh) + ' (' + HUB.items.filter(i => i.quadrant === x.id).length + ')'
      }))];
      $('qFilter').innerHTML = opts.map(o => '<button type="button" class="fp-btn ' + (quadFilter === o.id ? 'active' : '') + '" data-q="' + esc(o.id) + '">' + esc(o.lbl) + '</button>').join('');
    }
    function renderGrid() {
      const list = HUB.items.filter(it => {
        if (quadFilter !== 'all' && it.quadrant !== quadFilter) return false;
        if (kw) {
          const hay = [it.handle, it.displayName, it.mainTitle, it.taglineZh, it.taglineEn, it.quadrantLabelZh, ...(it.relationTags || [])].join(' ').toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      });
      if (!list.length) { $('grid').innerHTML = '<div class="empty">' + esc(T.noMatch) + '</div>'; return; }
      $('grid').innerHTML = list.map(it =>
        '<article class="ep-card">' +
          '<a class="ep-cover" href="' + esc(it.href) + '">' +
            (it.cover ? '<img src="' + esc(it.cover) + '" alt="' + esc(it.displayName) + '">' : '<div class="ep-cover-fallback"><strong style="font-size:24px">' + esc(it.mainTitle) + '</strong><span class="mono" style="font-size:12px;opacity:.8">@' + esc(it.handle) + '</span></div>') +
            '<span class="ep-badge">' + esc(it.issueNo) + '</span>' +
          '</a>' +
          '<div class="ep-body">' +
            '<div class="ep-head"><img src="' + esc(it.avatar) + '" alt="@' + esc(it.handle) + '"><div><strong style="font-size:16px">' + esc(it.displayName) + '</strong><div class="mono" style="font-size:12px;color:var(--dim)">@' + esc(it.handle) + ' · ' + esc(lang === 'en' ? it.quadrantLabelEn : it.quadrantLabelZh) + '</div></div></div>' +
            '<p class="ep-tag">' + esc(lang === 'en' ? it.taglineEn : it.taglineZh) + '</p>' +
            '<div class="ep-nums">' + it.numbers.slice(0, 3).map(n => '<span class="ep-num">' + esc(n.value) + '<small>' + esc(lang === 'en' ? n.labelEn : n.labelZh) + '</small></span>').join('') + '</div>' +
            '<div class="ep-foot">' +
              '<a href="' + esc(it.href) + '">' + esc(T.enterDossier) + ' →</a>' +
              (HUB.items.length >= 2 ? '<button type="button" class="mini-pk-btn" data-jump-pk="' + esc(it.handle) + '">' + esc(T.setPk) + '</button>' : '') +
            '</div>' +
          '</div>' +
        '</article>'
      ).join('');
    }

    /* VIEW 2: CREATOR PK ENGINE */
    function populatePkSelects() {
      const opts = HUB.items.map(it => '<option value="' + esc(it.handle) + '">' + esc(it.issueNo) + ' · @' + esc(it.handle) + ' (' + esc(it.displayName) + ')</option>').join('');
      $('pkSelA').innerHTML = opts;
      $('pkSelB').innerHTML = opts;
      $('pkSelA').value = pkA;
      $('pkSelB').value = pkB;
    }
    function findPairRelation(a, b) {
      return (a.relations || []).find(r => r.handle === b.handle) || (b.relations || []).find(r => r.handle === a.handle) || null;
    }
    function renderPk() {
      populatePkSelects();
      const a = HUB.items.find(x => x.handle === pkA);
      const b = HUB.items.find(x => x.handle === pkB);
      if (!a || !b) {
        $('pkContent').innerHTML = '<div class="empty">' + esc(T.needTwo) + '</div>';
        return;
      }
      const axes = HUB.axes.map((ax, i) => {
        const da = a.styleDna[i] || { val: 75, zh: ax.zh, en: ax.en };
        const db = b.styleDna[i] || { val: 75, zh: ax.zh, en: ax.en };
        return { key: ax.key, zh: ax.zh, en: ax.en, aVal: da.val, bVal: db.val, diff: Math.abs(da.val - db.val) };
      });
      const maxDiff = Math.max(...axes.map(x => x.diff));
      const topContrast = [...axes].sort((x, y) => y.diff - x.diff).slice(0, 2);

      // Dual-color SVG Radar
      const cx = 210, cy = 165, R = 108;
      const pt = (i, val) => {
        const ang = (i * Math.PI) / 3 - Math.PI / 2;
        const r = (val / 100) * R;
        return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
      };
      const ring = pct => axes.map((_, i) => pt(i, pct).join(',')).join(' ');
      const polyA = axes.map((x, i) => pt(i, x.aVal).join(',')).join(' ');
      const polyB = axes.map((x, i) => pt(i, x.bVal).join(',')).join(' ');
      const labelsSvg = axes.map((x, i) => {
        const [lx, ly] = pt(i, 126);
        const anchor = Math.abs(lx - cx) < 12 ? 'middle' : lx > cx ? 'start' : 'end';
        return '<text x="' + lx.toFixed(1) + '" y="' + (ly + 4).toFixed(1) + '" text-anchor="' + anchor + '" fill="currentColor" font-size="11.5" font-weight="700">' + esc(lang === 'en' ? x.en : x.zh) + '</text>';
      }).join('');

      const radarSvg =
        '<svg viewBox="0 0 420 330" role="img" aria-label="Dual Style DNA Radar">' +
          '<g fill="none" stroke="var(--cobalt)" stroke-opacity=".22" stroke-width="1">' +
            [25, 50, 75, 100].map(p => '<polygon points="' + ring(p) + '"/>').join('') +
            axes.map((_, i) => '<line x1="' + cx + '" y1="' + cy + '" x2="' + pt(i, 100)[0].toFixed(1) + '" y2="' + pt(i, 100)[1].toFixed(1) + '"/>').join('') +
          '</g>' +
          '<polygon points="' + polyA + '" fill="rgba(36,92,209,.24)" stroke="#245cd1" stroke-width="2.8" stroke-linejoin="round"/>' +
          '<polygon points="' + polyB + '" fill="rgba(245,158,11,.22)" stroke="#f59e0b" stroke-width="2.8" stroke-linejoin="round" stroke-dasharray="6 3"/>' +
          axes.map((x, i) => {
            const [ax, ay] = pt(i, x.aVal);
            const [bx, by] = pt(i, x.bVal);
            return '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="4.5" fill="#245cd1" stroke="#fff" stroke-width="1.8"/>' +
                   '<circle cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="4.5" fill="#f59e0b" stroke="#fff" stroke-width="1.8"/>';
          }).join('') +
          labelsSvg +
        '</svg>';

      const rel = findPairRelation(a, b);
      const verdictTitle = rel
        ? (lang === 'en' ? rel.labelEn : rel.labelZh)
        : (lang === 'en'
            ? '@' + a.handle + ' vs @' + b.handle + ' · Top Contrast: ' + topContrast.map(x => x.en).join(' & ')
            : '@' + a.handle + ' vs @' + b.handle + ' · 最大流派反差：' + topContrast.map(x => x.zh).join(' / '));
      const verdictBody = rel
        ? (lang === 'en' ? rel.noteEn : rel.noteZh)
        : (lang === 'en'
            ? 'Largest emphasis gap appears on ' + topContrast[0].en + ' (' + topContrast[0].aVal + ' vs ' + topContrast[0].bVal + '). Both profiles reflect verified primary public records.'
            : '两位创作者在「' + topContrast[0].zh + '」（' + topContrast[0].aVal + ' vs ' + topContrast[0].bVal + '）与「' + topContrast[1].zh + '」（' + topContrast[1].aVal + ' vs ' + topContrast[1].bVal + '）呈现鲜明流派分工。');

      const daysOf = ym => Math.max(1, Math.floor((Date.now() - Date.parse(ym + '-01')) / 86400000)).toLocaleString('en-US');
      const renderCol = (c, side) =>
        '<div class="pk-panel">' +
          '<div class="pk-col-head ' + side + '">' +
            '<img src="' + esc(c.avatar) + '" alt="@' + esc(c.handle) + '">' +
            '<div style="min-width:0;flex:1">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong style="font-size:17px">' + esc(c.displayName) + '</strong><span class="pill">' + esc(c.issueNo) + '</span></div>' +
              '<div class="mono" style="font-size:12px;color:var(--dim)">@' + esc(c.handle) + ' · ' + esc(lang === 'en' ? c.quadrantLabelEn : c.quadrantLabelZh) + '</div>' +
              '<div class="mono" style="font-size:11.5px;color:var(--cobalt);margin-top:2px">' + esc(T.joinedPrefix) + esc(c.joinedYm) + ' (≈' + daysOf(c.joinedYm) + ' ' + esc(T.daysUnit) + ')</div>' +
            '</div>' +
            '<a class="btn" href="' + esc(c.href) + '" style="min-height:32px;padding:4px 11px;font-size:12px">' + esc(T.dossierShort) + '</a>' +
          '</div>' +
          '<div class="mono" style="font-size:11px;color:var(--dim);margin-bottom:8px;font-weight:700">' + esc(T.statsTitle) + '</div>' +
          '<div class="pk-stat-grid">' +
            c.numbers.slice(0, 4).map(n => '<a class="pk-stat" href="' + esc(n.sourceUrl) + '" target="_blank" rel="noopener"><strong>' + esc(n.value) + '</strong><span>' + esc(lang === 'en' ? n.labelEn : n.labelZh) + '</span></a>').join('') +
          '</div>' +
          '<div class="mono" style="font-size:11px;color:var(--dim);margin-bottom:8px;font-weight:700">' + esc(T.formulasTitle) + '</div>' +
          c.posts.slice(0, 3).map(vp =>
            '<div class="pk-formula ' + side + '"><strong>' + esc(lang === 'en' ? vp.formulaNameEn : vp.formulaNameZh) + ' <span class="mono" style="font-weight:500;opacity:.7">(' + esc(vp.date) + ')</span></strong>' + esc(lang === 'en' ? vp.formulaEn : vp.formulaZh) + '</div>'
          ).join('') +
        '</div>';

      $('pkContent').innerHTML =
        '<div class="pk-radar-grid">' +
          '<div class="pk-panel">' +
            '<div class="pk-legend">' +
              '<span class="pk-leg-item"><span class="pk-dot a"></span>@' + esc(a.handle) + ' (' + esc(a.issueNo) + ')</span>' +
              '<span class="pk-leg-item"><span class="pk-dot b"></span>@' + esc(b.handle) + ' (' + esc(b.issueNo) + ')</span>' +
            '</div>' +
            '<div class="pk-svg-wrap">' + radarSvg + '</div>' +
          '</div>' +
          '<div class="pk-panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><strong>' + esc(T.axisCompareTitle) + '</strong><span class="mono" style="font-size:11.5px;color:var(--dim)">Δ = |A - B|</span></div>' +
            axes.map(ax => {
              const isHot = ax.diff === maxDiff && ax.diff >= 20;
              return '<div class="axis-row ' + (isHot ? 'hot' : '') + '">' +
                '<div class="axis-top"><strong>' + esc(lang === 'en' ? ax.en : ax.zh) + (isHot ? ' <span class="pill gold" style="margin-left:4px">' + esc(T.maxContrast) + '</span>' : '') + '</strong><span class="mono"><span style="color:var(--cobalt)">' + ax.aVal + '</span> vs <span style="color:var(--amber)">' + ax.bVal + '</span> (Δ' + ax.diff + ')</span></div>' +
                '<div class="axis-bars"><div class="bar-track"><div class="bar-fill-a" style="width:' + ax.aVal + '%"></div></div><div class="bar-track"><div class="bar-fill-b" style="width:' + ax.bVal + '%"></div></div></div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>' +
        '<div class="pk-verdict">' +
          '<div class="mono" style="font-size:11px;color:#93c5fd;letter-spacing:.08em">HUSHAI CONTRAST BRIEF</div>' +
          '<strong style="font-size:18px">' + esc(verdictTitle) + '</strong>' +
          '<p>' + esc(verdictBody) + '</p>' +
        '</div>' +
        '<div class="pk-cols">' + renderCol(a, 'a') + renderCol(b, 'b') + '</div>';
    }

    /* 16:9 Canvas PK PNG Generator (1920x1080, Offline file:// Safe, HushAI Signature) */
    async function loadSafeImg(item) {
      const src = item.avatarDataUri || item.avatar;
      if (!src) return null;
      return new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
          try {
            const p = document.createElement('canvas').getContext('2d');
            p.drawImage(img, 0, 0, 1, 1);
            p.getImageData(0, 0, 1, 1);
            resolve(img);
          } catch { resolve(null); }
        };
        img.onerror = () => resolve(null);
        img.src = src;
      });
    }

    async function exportPkPng() {
      const a = HUB.items.find(x => x.handle === pkA);
      const b = HUB.items.find(x => x.handle === pkB);
      if (!a || !b) return;
      const [imgA, imgB] = await Promise.all([loadSafeImg(a), loadSafeImg(b)]);

      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      const sans = '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif';
      const mono = 'ui-monospace,Menlo,monospace';

      // Studio obsidian-cobalt background
      const bg = ctx.createLinearGradient(0, 0, 1920, 1080);
      bg.addColorStop(0, '#070c1b');
      bg.addColorStop(0.5, '#0c1836');
      bg.addColorStop(1, '#080e1c');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1920, 1080);

      // Glows
      const gA = ctx.createRadialGradient(340, 260, 0, 340, 260, 520);
      gA.addColorStop(0, 'rgba(36,92,209,0.28)'); gA.addColorStop(1, 'rgba(36,92,209,0)');
      ctx.fillStyle = gA; ctx.fillRect(0, 0, 1920, 1080);
      const gB = ctx.createRadialGradient(1580, 260, 0, 1580, 260, 520);
      gB.addColorStop(0, 'rgba(245,158,11,0.24)'); gB.addColorStop(1, 'rgba(245,158,11,0)');
      ctx.fillStyle = gB; ctx.fillRect(0, 0, 1920, 1080);

      // Grid
      ctx.fillStyle = 'rgba(203,213,225,0.04)';
      for (let x = 0; x < 1920; x += 60) ctx.fillRect(x, 0, 1, 1080);
      for (let y = 0; y < 1080; y += 60) ctx.fillRect(0, y, 1920, 1);

      // Top gold accent bar
      ctx.fillStyle = '#ffd257';
      ctx.fillRect(0, 0, 1920, 8);

      // Header
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 34px ' + sans;
      ctx.textAlign = 'left';
      ctx.fillText(lang === 'en' ? '𝕏 · X CHRONICLES · CREATOR STYLE PK' : '𝕏 · X 的人物传 · 双人流派雷达 PK', 64, 72);
      ctx.fillStyle = '#ffd257';
      ctx.font = '700 24px ' + mono;
      ctx.textAlign = 'right';
      ctx.fillText('HushAI · @Jinshen0716', 1856, 70);

      ctx.fillStyle = 'rgba(148,184,255,0.25)';
      ctx.fillRect(64, 102, 1792, 1.5);

      function drawAvatar(img, handle, cx, cy, r, stroke) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
        else {
          ctx.fillStyle = '#f8fafc';
          ctx.font = '800 44px ' + sans;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(handle.slice(0, 2).toUpperCase(), cx, cy);
        }
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 4;
        ctx.stroke();
      }

      function drawWrap(text, x, y, maxW, lh, maxLines) {
        const chars = Array.from(String(text || ''));
        const lines = [];
        let line = '';
        let overflowed = false;
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i];
          if (ctx.measureText(line + ch).width > maxW && line) {
            lines.push(line.trim());
            if (lines.length >= maxLines) { overflowed = true; break; }
            line = ch;
          } else {
            line += ch;
          }
        }
        if (!overflowed && line.trim()) lines.push(line.trim());
        if (overflowed && lines.length) {
          let last = lines[lines.length - 1];
          while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
          lines[lines.length - 1] = last.trimEnd() + '…';
        }
        lines.forEach((ln, idx) => ctx.fillText(ln, x, y + idx * lh));
      }

      function drawSideCard(item, img, x, accent) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, 138, 530, 810, 26);
        ctx.fill();
        ctx.stroke();

        drawAvatar(img, item.handle, x + 84, 224, 52, accent);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 36px ' + sans;
        ctx.fillText(item.displayName.slice(0, 16), x + 156, 214);
        ctx.fillStyle = accent;
        ctx.font = '700 22px ' + mono;
        ctx.fillText('@' + item.handle + ' · ' + item.issueNo, x + 156, 250);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 18px ' + sans;
        ctx.fillText((lang === 'en' ? item.quadrantLabelEn : item.quadrantLabelZh) + ' · Joined ' + item.joinedYm, x + 156, 282);

        // 3 stats
        item.numbers.slice(0, 3).forEach((n, idx) => {
          const sx = x + 28 + idx * 162;
          ctx.fillStyle = 'rgba(255,255,255,0.05)';
          ctx.beginPath(); ctx.roundRect(sx, 326, 150, 96, 16); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 26px ' + mono;
          ctx.textAlign = 'center';
          ctx.fillText(String(n.value).slice(0, 9), sx + 75, 370);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '500 15px ' + sans;
          ctx.fillText(String(lang === 'en' ? n.labelEn : n.labelZh).slice(0, 10), sx + 75, 402);
        });

        // Tagline
        ctx.textAlign = 'left';
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '500 19px ' + sans;
        drawWrap(lang === 'en' ? item.taglineEn : item.taglineZh, x + 30, 456, 470, 28, 4);

        // Viral formula highlight
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath(); ctx.roundRect(x + 28, 588, 474, 330, 18); ctx.fill();
        ctx.fillStyle = accent;
        ctx.font = '700 18px ' + mono;
        ctx.fillText(lang === 'en' ? 'VERIFIED VIRAL PLAYBOOK' : '核验爆帖核心公式', x + 48, 624);
        item.posts.slice(0, 2).forEach((vp, i) => {
          const fy = 664 + i * 124;
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 18.5px ' + sans;
          drawWrap('0' + (i + 1) + ' · ' + String(lang === 'en' ? vp.formulaNameEn : vp.formulaNameZh), x + 48, fy, 434, 24, 1);
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '500 16.5px ' + sans;
          drawWrap(lang === 'en' ? vp.formulaEn : vp.formulaZh, x + 48, fy + 28, 434, 24, 3);
        });
      }

      drawSideCard(a, imgA, 64, '#5c95ff');
      drawSideCard(b, imgB, 1326, '#fbbf24');

      // Center Radar
      const rcx = 960, rcy = 520, rad = 225;
      const rpt = (i, val) => {
        const ang = (i * Math.PI) / 3 - Math.PI / 2;
        return [rcx + Math.cos(ang) * (val / 100) * rad, rcy + Math.sin(ang) * (val / 100) * rad];
      };
      ctx.strokeStyle = 'rgba(148,184,255,0.22)';
      ctx.lineWidth = 1.5;
      [25, 50, 75, 100].forEach(p => {
        ctx.beginPath();
        HUB.axes.forEach((_, i) => { const [px, py] = rpt(i, p); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        ctx.closePath(); ctx.stroke();
      });
      HUB.axes.forEach((_, i) => {
        const [px, py] = rpt(i, 100);
        ctx.beginPath(); ctx.moveTo(rcx, rcy); ctx.lineTo(px, py); ctx.stroke();
      });

      function drawRadarPoly(dna, fill, stroke, dash) {
        ctx.save();
        ctx.beginPath();
        HUB.axes.forEach((_, i) => {
          const val = (dna[i]?.val) || 70;
          const [px, py] = rpt(i, val);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = stroke; ctx.lineWidth = 4;
        if (dash) ctx.setLineDash([12, 6]);
        ctx.stroke();
        ctx.restore();
      }
      drawRadarPoly(a.styleDna, 'rgba(92,149,255,0.26)', '#5c95ff', false);
      drawRadarPoly(b.styleDna, 'rgba(251,191,36,0.24)', '#fbbf24', true);

      // Axis labels
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 20px ' + sans;
      HUB.axes.forEach((ax, i) => {
        const [lx, ly] = rpt(i, 122);
        ctx.textAlign = Math.abs(lx - rcx) < 16 ? 'center' : lx > rcx ? 'left' : 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(lang === 'en' ? ax.en : ax.zh, lx, ly);
      });

      // Center title & disclaimer
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#ffd257';
      ctx.font = '900 32px ' + mono;
      ctx.fillText('STYLE DNA VS', rcx, 200);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 18px ' + sans;
      ctx.fillText(lang === 'en' ? 'Archetype emphasis only (not a ranking)' : '流派侧重对照 · 非权威能力评分', rcx, 858);

      // Legend pills
      ctx.fillStyle = '#5c95ff'; ctx.fillRect(790, 886, 18, 18);
      ctx.fillStyle = '#e2e8f0'; ctx.font = '700 20px ' + mono; ctx.textAlign = 'left';
      ctx.fillText('@' + a.handle, 818, 902);
      ctx.fillStyle = '#fbbf24'; ctx.fillRect(995, 886, 18, 18);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText('@' + b.handle, 1023, 902);

      // Footer bar
      ctx.fillStyle = '#050914';
      ctx.fillRect(0, 984, 1920, 96);
      ctx.fillStyle = 'rgba(148,184,255,0.28)';
      ctx.fillRect(0, 984, 1920, 1.5);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 24px ' + mono;
      ctx.textAlign = 'left';
      ctx.fillText('HUSHAI | X CREATOR CHRONICLES PK | @JINSHEN0716', 64, 1042);
      ctx.fillStyle = '#ffd257';
      ctx.textAlign = 'right';
      ctx.fillText('/chronicles-hub', 1856, 1042);

      const url = canvas.toDataURL('image/png');
      $('pkPreviewImg').src = url;
      $('btnDownloadPk').download = 'HushAI_PK_' + a.handle + '_vs_' + b.handle + '.png';
      $('btnDownloadPk').href = url;
      $('pkModal').showModal();
    }

    /* VIEW 3: INTERACTIVE CONSTELLATION GRAPH */
    function renderGraphTags(edges) {
      const counts = {};
      HUB.items.forEach(it => (it.relationTags || []).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
      const tags = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
      $('graphTags').innerHTML =
        '<button type="button" class="fp-btn ' + (activeTag === 'all' ? 'active' : '') + '" data-gtag="all">' + esc(T.allTags) + ' (' + HUB.items.length + ')</button>' +
        tags.map(([t, n]) => '<button type="button" class="fp-btn ' + (activeTag === t ? 'active' : '') + '" data-gtag="' + esc(t) + '">' + esc(t) + ' (' + n + ')</button>').join('');
    }

    function renderGraphDrawer(edges) {
      const box = $('graphDrawer');
      if (selectedEdgeKey) {
        const ed = edges.find(e => e.key === selectedEdgeKey);
        if (ed) {
          const itemA = HUB.items.find(x => x.handle === ed.a);
          const itemB = HUB.items.find(x => x.handle === ed.b);
          box.innerHTML =
            '<span class="pill gold">' + (ed.type === 'contrast' ? '⚡ CONTRAST LINK' : '✦ NEURAL LINK') + '</span>' +
            '<h3 style="font-size:19px">@' + esc(ed.a) + ' ↔ @' + esc(ed.b) + '</h3>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px">' + ed.tags.map(t => '<span class="tag-chip">' + esc(t) + '</span>').join('') + '</div>' +
            '<div class="rel-box"><strong>' + esc(lang === 'en' ? ed.labelEn : ed.labelZh) + '</strong><p>' + esc(lang === 'en' ? ed.noteEn : ed.noteZh) + '</p></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-ink" data-open-pk-pair="' + esc(ed.a) + ',' + esc(ed.b) + '">⚔️ ' + esc(T.sendToPk) + '</button>' +
              (itemA ? '<a class="btn" href="' + esc(itemA.href) + '">@' + esc(itemA.handle) + ' →</a>' : '') +
              (itemB ? '<a class="btn" href="' + esc(itemB.href) + '">@' + esc(itemB.handle) + ' →</a>' : '') +
            '</div>';
          return;
        }
      }
      const it = HUB.items.find(x => x.handle === selectedNode) || HUB.items[0];
      if (!it) { box.innerHTML = '<div class="empty">No nodes</div>'; return; }
      const myEdges = edges.filter(e => e.a === it.handle || e.b === it.handle);
      const other = HUB.items.find(x => x.handle !== it.handle);
      box.innerHTML =
        '<div style="display:flex;align-items:center;gap:12px">' +
          '<img src="' + esc(it.avatar) + '" alt="@' + esc(it.handle) + '" style="width:54px;height:54px;border-radius:16px;object-fit:cover;border:2px solid var(--cobalt)">' +
          '<div><div style="display:flex;align-items:center;gap:6px"><strong style="font-size:18px">' + esc(it.displayName) + '</strong><span class="pill">' + esc(it.issueNo) + '</span></div>' +
          '<div class="mono" style="font-size:12px;color:var(--dim)">@' + esc(it.handle) + ' · ' + esc(lang === 'en' ? it.quadrantLabelEn : it.quadrantLabelZh) + '</div></div>' +
        '</div>' +
        '<p style="font-size:13.5px;color:var(--dim)">' + esc(lang === 'en' ? it.taglineEn : it.taglineZh) + '</p>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px">' + (it.relationTags || []).map(t => '<span class="tag-chip">' + esc(t) + '</span>').join('') + '</div>' +
        myEdges.map(ed => {
          const peer = ed.a === it.handle ? ed.b : ed.a;
          return '<div class="rel-box"><strong>↔ @' + esc(peer) + ' · ' + esc(lang === 'en' ? ed.labelEn : ed.labelZh) + '</strong><p>' + esc(lang === 'en' ? ed.noteEn : ed.noteZh) + '</p></div>';
        }).join('') +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto">' +
          '<a class="btn btn-ink" href="' + esc(it.href) + '">' + esc(T.openDossier) + '</a>' +
          (other ? '<button type="button" class="btn" data-open-pk-pair="' + esc(it.handle) + ',' + esc(other.handle) + '">' + esc(T.sendToPk) + '</button>' : '') +
        '</div>';
    }

    function renderGraph() {
      const edges = computeEdges();
      renderGraphTags(edges);
      const svg = $('constellationSvg');
      const matchesTag = it => activeTag === 'all' || (it.relationTags || []).some(t => t.toLowerCase() === activeTag.toLowerCase());

      // Quadrant grid + corner labels
      let out =
        '<defs>' +
          '<filter id="glow"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
          HUB.items.map((it, idx) => '<clipPath id="cp-' + idx + '"><circle cx="0" cy="0" r="28"/></clipPath>').join('') +
        '</defs>' +
        '<line x1="420" y1="22" x2="420" y2="498" stroke="rgba(148,184,255,0.16)" stroke-dasharray="4 6"/>' +
        '<line x1="22" y1="260" x2="818" y2="260" stroke="rgba(148,184,255,0.16)" stroke-dasharray="4 6"/>' +
        '<text x="34" y="42" fill="#60a5fa" font-size="11.5" font-weight="700" opacity=".82">' + esc(lang === 'en' ? QUAD_CENTERS['ai-oss-builder'].labelEn : QUAD_CENTERS['ai-oss-builder'].labelZh) + '</text>' +
        '<text x="806" y="42" text-anchor="end" fill="#fbbf24" font-size="11.5" font-weight="700" opacity=".82">' + esc(lang === 'en' ? QUAD_CENTERS['indie-hacker'].labelEn : QUAD_CENTERS['indie-hacker'].labelZh) + '</text>' +
        '<text x="34" y="494" fill="#a78bfa" font-size="11.5" font-weight="700" opacity=".82">' + esc(lang === 'en' ? QUAD_CENTERS['ai-researcher'].labelEn : QUAD_CENTERS['ai-researcher'].labelZh) + '</text>' +
        '<text x="806" y="494" text-anchor="end" fill="#34d399" font-size="11.5" font-weight="700" opacity=".82">' + esc(lang === 'en' ? QUAD_CENTERS['creator-growth'].labelEn : QUAD_CENTERS['creator-growth'].labelZh) + '</text>';

      // Edges
      edges.forEach((ed, idx) => {
        const p1 = nodePos[ed.a], p2 = nodePos[ed.b];
        if (!p1 || !p2) return;
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2 - 42;
        const dPath = 'M ' + p1.x + ' ' + p1.y + ' Q ' + mx + ' ' + my + ' ' + p2.x + ' ' + p2.y;
        const active = selectedEdgeKey === ed.key || activeTag === 'all' || ed.tags.some(t => t.toLowerCase() === activeTag.toLowerCase());
        const stroke = ed.type === 'contrast' ? '#fbbf24' : '#60a5fa';
        const pillText = ed.tags.slice(0, 2).join(' · ');
        const pw = Math.max(110, pillText.length * 8.2 + 24);
        out +=
          '<g class="c-edge" data-edge="' + esc(ed.key) + '" opacity="' + (active ? '1' : '.25') + '">' +
            '<path id="ep-' + idx + '" d="' + dPath + '" fill="none" stroke="' + stroke + '" stroke-width="' + (selectedEdgeKey === ed.key ? 3.2 : 2) + '" stroke-opacity=".75" filter="url(#glow)"/>' +
            '<circle r="3.5" fill="#fff"><animateMotion dur="3.6s" repeatCount="indefinite"><mpath href="#ep-' + idx + '"/></animateMotion></circle>' +
            '<g class="c-edge-pill" transform="translate(' + mx + ',' + (my + 16) + ')">' +
              '<rect x="' + (-pw / 2) + '" y="-13" width="' + pw + '" height="26" rx="13" fill="#0d1527" stroke="' + stroke + '" stroke-opacity=".65"/>' +
              '<text y="4" text-anchor="middle" fill="#e2e8f0" font-size="11" font-weight="650">' + esc(pillText) + '</text>' +
            '</g>' +
          '</g>';
      });

      // Nodes
      HUB.items.forEach((it, idx) => {
        const pos = nodePos[it.handle] || { x: 420, y: 260 };
        const qColor = (QUAD_CENTERS[it.quadrant] || QUAD_CENTERS['ai-oss-builder']).color;
        const isSel = !selectedEdgeKey && selectedNode === it.handle;
        const dim = !matchesTag(it);
        out +=
          '<g class="c-node" data-node="' + esc(it.handle) + '" transform="translate(' + pos.x + ',' + pos.y + ')" opacity="' + (dim ? '.3' : '1') + '">' +
            (isSel ? '<circle r="38" fill="none" stroke="' + qColor + '" stroke-width="2.5" stroke-opacity=".65" filter="url(#glow)"/>' : '') +
            '<circle r="31" fill="#0d1527" stroke="' + qColor + '" stroke-width="' + (isSel ? 3.5 : 2.2) + '"/>' +
            '<image href="' + esc(it.avatar) + '" x="-28" y="-28" width="56" height="56" clip-path="url(#cp-' + idx + ')" preserveAspectRatio="xMidYMid slice"/>' +
            '<rect x="-46" y="36" width="92" height="22" rx="11" fill="rgba(11,15,28,0.88)" stroke="' + qColor + '" stroke-opacity=".5"/>' +
            '<text y="51" text-anchor="middle" fill="#f8fafc" font-size="11.5" font-weight="700">@' + esc(it.handle) + '</text>' +
            '<text y="-39" text-anchor="middle" fill="#ffd257" font-size="10.5" font-weight="700" font-family="monospace">' + esc(it.issueNo) + '</text>' +
          '</g>';
      });

      svg.innerHTML = out;
      renderGraphDrawer(edges);
    }

    // Dragging support on constellation SVG
    let dragHandle = null;
    $('constellationSvg').addEventListener('pointerdown', e => {
      const nodeEl = e.target.closest('.c-node');
      if (nodeEl) {
        dragHandle = nodeEl.dataset.node;
        selectedNode = dragHandle;
        selectedEdgeKey = '';
        renderGraph();
        $('constellationSvg').setPointerCapture(e.pointerId);
        return;
      }
      const edgeEl = e.target.closest('.c-edge');
      if (edgeEl) {
        selectedEdgeKey = edgeEl.dataset.edge;
        renderGraph();
      }
    });
    $('constellationSvg').addEventListener('pointermove', e => {
      if (!dragHandle) return;
      const svg = $('constellationSvg');
      const rect = svg.getBoundingClientRect();
      const x = Math.max(54, Math.min(786, ((e.clientX - rect.left) / rect.width) * 840));
      const y = Math.max(54, Math.min(460, ((e.clientY - rect.top) / rect.height) * 520));
      nodePos[dragHandle] = { x, y };
      renderGraph();
    });
    $('constellationSvg').addEventListener('pointerup', () => { dragHandle = null; });

    function applyI18n() {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      $('btnLang').textContent = lang === 'zh' ? 'EN' : 'ZH';
      document.querySelectorAll('[data-i18n]').forEach(el => {
        if (T[el.dataset.i18n]) el.textContent = T[el.dataset.i18n];
      });
      if ($('searchBox')) $('searchBox').placeholder = T.searchPlaceholder;
      if ($('pkModalTitle')) $('pkModalTitle').textContent = T.pkModalTitle;
      $('progText').textContent = String(HUB.summary.total).padStart(2, '0') + ' / ' + HUB.summary.target;
      $('progFill').style.width = Math.max(2, Math.min(100, HUB.summary.total)) + '%';
      $('progSub').textContent = lang === 'en'
        ? HUB.summary.total + ' archived · ' + HUB.summary.gatePassed + ' gate passed'
        : '已收录 ' + HUB.summary.total + ' 位 · 通过门禁 ' + HUB.summary.gatePassed + ' 位';
      renderFilters();
      renderGrid();
      setView(view);
    }

    // Event bindings
    $('viewSeg').addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (b) setView(b.dataset.view);
    });
    $('qFilter').addEventListener('click', e => {
      const b = e.target.closest('[data-q]');
      if (!b) return;
      quadFilter = b.dataset.q;
      renderFilters();
      renderGrid();
    });
    $('searchBox').addEventListener('input', e => { kw = e.target.value.trim().toLowerCase(); renderGrid(); });
    $('grid').addEventListener('click', e => {
      const b = e.target.closest('[data-jump-pk]');
      if (!b) return;
      const target = b.dataset.jumpPk;
      const other = HUB.items.find(x => x.handle !== target)?.handle || target;
      pkA = other;
      pkB = target;
      setView('pk');
    });
    $('pkSelA').addEventListener('change', e => { pkA = e.target.value; renderPk(); });
    $('pkSelB').addEventListener('change', e => { pkB = e.target.value; renderPk(); });
    $('btnSwapPk').addEventListener('click', () => { [pkA, pkB] = [pkB, pkA]; renderPk(); });
    $('btnExportPk').addEventListener('click', () => exportPkPng());
    $('graphTags').addEventListener('click', e => {
      const b = e.target.closest('[data-gtag]');
      if (!b) return;
      activeTag = b.dataset.gtag;
      renderGraph();
    });
    $('graphDrawer').addEventListener('click', e => {
      const b = e.target.closest('[data-open-pk-pair]');
      if (!b) return;
      const [a, c] = b.dataset.openPkPair.split(',');
      pkA = a; pkB = c;
      setView('pk');
    });
    $('btnLang').addEventListener('click', () => { lang = lang === 'zh' ? 'en' : 'zh'; T = I18N[lang]; applyI18n(); });
    $('btnTheme').addEventListener('click', () => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; });
    ['btnClosePkModal', 'btnClosePkModal2'].forEach(id => $(id).addEventListener('click', () => $('pkModal').close()));
    window.addEventListener('resize', () => syncSegThumb($('viewSeg')));

    applyI18n();
    requestAnimationFrame(() => syncSegThumb($('viewSeg')));
  </script>
</body>
</html>`;
}

export function exportChroniclesSite() {
  const outDir = path.join(ROOT, 'dist', 'chronicles');
  fs.mkdirSync(outDir, { recursive: true });
  const { items } = listChronicles();

  fs.writeFileSync(path.join(outDir, 'index.html'), buildChroniclesHubHtml({ relativeLinks: true }), 'utf8');

  let exported = 0;
  for (const it of items) {
    const srcDir = path.join(CHRONICLES_DIR, it.dirName);
    const destDir = path.join(outDir, 'c', it.handle);
    fs.mkdirSync(destDir, { recursive: true });
    const srcHtml = path.join(srcDir, 'index.html');
    if (fs.existsSync(srcHtml)) {
      let html = fs.readFileSync(srcHtml, 'utf8');
      html = html.replace(
        /\/\*__BASE_ROUTES__\*\/[\s\S]*?\/\*__END_ROUTES__\*\//g,
        "{ hub: '../../index.html', epPrefix: '../', epSuffix: '/index.html' }"
      );
      html = html.replace(/href="\/chronicles-hub"/g, 'href="../../index.html"');
      html = html.replace(/href="\/chronicles-hub\?/g, 'href="../../index.html?');
      html = html.replace(/href="\/c\/([a-zA-Z0-9_]+)\/"/g, 'href="../$1/index.html"');
      fs.writeFileSync(path.join(destDir, 'index.html'), html, 'utf8');
    }
    const srcAssets = path.join(srcDir, 'assets');
    if (fs.existsSync(srcAssets)) {
      const destAssets = path.join(destDir, 'assets');
      fs.mkdirSync(destAssets, { recursive: true });
      for (const f of fs.readdirSync(srcAssets)) {
        if (f.endsWith('_raw.jpg') || f === '.DS_Store') continue;
        const sf = path.join(srcAssets, f);
        if (fs.statSync(sf).isFile()) {
          fs.copyFileSync(sf, path.join(destAssets, f));
        }
      }
    }
    exported++;
  }

  return {
    ok: true,
    outDir,
    relDir: 'dist/chronicles',
    exportedCount: exported,
    hubUrl: '/chronicles-hub',
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const cmd = args[0] || '';
  const getArg = (flag, fb = '') => {
    const i = args.indexOf(flag);
    return i !== -1 && i + 1 < args.length ? args[i + 1] : fb;
  };
  if (cmd === 'bet-backfill') {
    const handle = getArg('--handle', args[1] && !args[1].startsWith('--') ? args[1] : '');
    if (!handle) {
      console.error('Usage: node scripts/bio_engine.mjs bet-backfill --handle <handle> --bookmarks <n> --impressions <n> [--verified-by-csv]');
      process.exit(1);
    }
    const res = recordChronicleBetOutcome(handle, {
      bookmarks: Number(getArg('--bookmarks', '0')),
      impressions: Number(getArg('--impressions', '0')),
      likes: Number(getArg('--likes', '0')),
      verifiedByCsv: args.includes('--verified-by-csv'),
      note: getArg('--note', ''),
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'recommend') {
    const { rsiRecommendation } = listChronicles();
    console.log(JSON.stringify(rsiRecommendation, null, 2));
  } else {
    console.log('Usage: node scripts/bio_engine.mjs <bet-backfill|recommend> [options]');
  }
}
