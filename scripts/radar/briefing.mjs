#!/usr/bin/env node
/**
 * Horizon-inspired AI Topic Briefing & Evidence Enricher for X Creator Studio.
 *
 * 3-stage pipeline:
 *   1. Evidence & Community Discussion Enricher (HN top comments, GitHub README/meta, X v2 thread/article)
 *   2. AI Editorial Scoring & Result-First Gate (0-10 rubric + deliverable check + plain-Chinese money angle)
 *   3. Daily Structured Markdown + JSON Briefing Archive (data/topics/briefings/YYYY-MM-DD.md)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callAgyWarm, shutdownAgyWarm } from '../agy_warm.mjs';
import { fetchStatusV2, fetchThreadV2, parseXUrl } from '../lib/fxtwitter.mjs';
import { clean, safeUrl } from './http.mjs';
import { identity, sha1 } from './cluster.mjs';
import { createStore } from './store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_TOPICS_DIR = path.join(ROOT, 'data', 'topics');
const DEFAULT_CACHE_DIR = path.join(ROOT, '.cache', 'radar_enrich');
const ENRICH_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6500;
const USER_AGENT = 'HushAI-Studio/2.0';

function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function stripHtmlText(html = '', maxLen = 280) {
  const txt = clean(
    String(html || '')
      .replace(/<p\b[^>]*>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, ' [代码片段] ')
      .replace(/<[^>]+>/g, ' ')
  );
  return txt.length > maxLen ? txt.slice(0, maxLen).trimEnd() + '…' : txt;
}

function extractHnItemId(topic) {
  const urls = [topic?.url, ...(topic?.members || []).map((m) => m.url)].filter(Boolean);
  for (const u of urls) {
    const m = String(u).match(/news\.ycombinator\.com\/item\?id=(\d+)/i);
    if (m) return m[1];
  }
  for (const m of topic?.members || []) {
    if ((m.sourceId === 'hn-front' || m.sourceId === 'hn-show') && /^\d+$/.test(String(m.externalId || ''))) {
      return String(m.externalId);
    }
  }
  return '';
}

function extractGithubRepo(topic) {
  const candidates = [topic?.url, ...(topic?.members || []).map((m) => m.url), ...(topic?.members || []).map((m) => m.repo)].filter(Boolean);
  for (const c of candidates) {
    if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(String(c))) return String(c);
    const id = identity(c);
    if (id.repo) return id.repo;
  }
  return '';
}

function extractXStatusId(topic) {
  const urls = [topic?.url, ...(topic?.members || []).map((m) => m.url)].filter(Boolean);
  for (const u of urls) {
    const parsed = parseXUrl(u);
    if (parsed?.statusId) return parsed.statusId;
  }
  return '';
}

async function fetchJsonSafe(url, { fetchImpl = globalThis.fetch, timeoutMs = FETCH_TIMEOUT_MS, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    return { ok: true, status: res.status, data: await res.json() };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextSafe(url, { fetchImpl = globalThis.fetch, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) return { ok: false, status: res.status, text: '' };
    return { ok: true, status: res.status, text: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHnDiscussion(itemId, { fetchImpl = globalThis.fetch, maxComments = 4 } = {}) {
  const storyRes = await fetchJsonSafe(`https://hacker-news.firebaseio.com/v0/item/${itemId}.json`, { fetchImpl });
  if (!storyRes.ok || !storyRes.data) return null;
  const story = storyRes.data;
  const kids = Array.isArray(story.kids) ? story.kids.slice(0, maxComments + 2) : [];
  const comments = [];
  for (const kid of kids) {
    if (comments.length >= maxComments) break;
    const cRes = await fetchJsonSafe(`https://hacker-news.firebaseio.com/v0/item/${kid}.json`, {
      fetchImpl,
      timeoutMs: 4000,
    });
    if (!cRes.ok || !cRes.data || cRes.data.deleted || cRes.data.dead || !cRes.data.text) continue;
    const body = stripHtmlText(cRes.data.text, 260);
    if (body.length < 18) continue;
    comments.push({
      source: 'Hacker News',
      author: cRes.data.by || 'anon',
      text: body,
    });
  }
  return {
    itemId,
    points: Number(story.score) || 0,
    commentCount: Number(story.descendants) || comments.length,
    comments,
  };
}

async function fetchGithubContext(repo, { fetchImpl = globalThis.fetch } = {}) {
  const metaRes = await fetchJsonSafe(`https://api.github.com/repos/${repo}`, { fetchImpl });
  let readmeSnippet = '';
  const defaultBranch = metaRes.data?.default_branch || 'main';
  const readmeRes = await fetchTextSafe(`https://raw.githubusercontent.com/${repo}/${defaultBranch}/README.md`, {
    fetchImpl,
    timeoutMs: 4500,
  });
  if (readmeRes.ok && readmeRes.text) {
    const cleaned = readmeRes.text
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#>*`~_-]{2,}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    readmeSnippet = cleaned.slice(0, 750);
  }
  if (!metaRes.ok && !readmeSnippet) return null;
  return {
    repo,
    stars: Number(metaRes.data?.stargazers_count) || 0,
    language: metaRes.data?.language || '',
    license: metaRes.data?.license?.spdx_id || '',
    description: clean(metaRes.data?.description || ''),
    readmeSnippet,
  };
}

/**
 * Enrich a candidate topic with real upstream evidence & community discussion
 * (HN top comments, GitHub repo metadata + README excerpt, X v2 full post/article/metrics).
 */
export async function enrichTopicEvidence(
  topic,
  { fetchImpl = globalThis.fetch, cacheDir = DEFAULT_CACHE_DIR, noDiskCache = false, force = false } = {}
) {
  const key = sha1(String(topic?.fingerprint || topic?.url || topic?.title || ''));
  const cacheFile = !noDiskCache && cacheDir ? path.join(cacheDir, `${key}.json`) : '';
  if (!force && cacheFile && fs.existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached?.enrichedAt && Date.now() - Date.parse(cached.enrichedAt) < ENRICH_TTL_MS) {
        return { ...cached, fromCache: true };
      }
    } catch {}
  }

  const hnId = extractHnItemId(topic);
  const ghRepo = extractGithubRepo(topic);
  const xStatusId = extractXStatusId(topic);

  const [hn, github, xData] = await Promise.all([
    hnId ? fetchHnDiscussion(hnId, { fetchImpl }).catch(() => null) : Promise.resolve(null),
    ghRepo ? fetchGithubContext(ghRepo, { fetchImpl }).catch(() => null) : Promise.resolve(null),
    xStatusId
      ? (async () => {
          const thr = await fetchThreadV2(xStatusId, { fetchImpl, noDiskCache }).catch(() => null);
          const st = thr?.ok ? thr.status : (await fetchStatusV2(xStatusId, { fetchImpl, noDiskCache }).catch(() => null))?.status;
          if (!st) return null;
          return {
            statusId: st.id,
            author: st.author?.screenName || '',
            views: st.views || 0,
            likes: st.likes || 0,
            bookmarks: st.bookmarks || 0,
            replies: st.replies || 0,
            bookmarkLikeRatio: st.bookmarkLikeRatio || 0,
            isArticle: Boolean(st.isArticle),
            articleTitle: st.articleTitle || '',
            excerpt: clean(thr?.fullText || st.articleText || st.text || '').slice(0, 800),
          };
        })()
      : Promise.resolve(null),
  ]);

  const communityComments = [];
  if (hn?.comments?.length) {
    communityComments.push(...hn.comments);
  }

  const result = {
    enrichedAt: new Date().toISOString(),
    hn,
    github,
    xData,
    communityComments,
    hasCommunityDiscussion: communityComments.length > 0 || Boolean(xData && (xData.replies >= 5 || xData.bookmarks >= 20)),
  };

  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(result, null, 2) + '\n', 'utf8');
    } catch {}
  }
  return { ...result, fromCache: false };
}

function heuristicBriefingItem(topic, evidence) {
  const sc = topic.scores || {};
  const text = `${topic.title || ''} ${topic.summary || ''} ${evidence?.github?.description || ''}`;
  const hasRepo = Boolean(evidence?.github?.repo);
  const canDemoTool =
    hasRepo ||
    /开源|工具|插件|脚本|视频|配音|漫剧|建站|模板|3D|渲染|动画|工作流|open-source|video|voice|render|editor|generator|studio/i.test(text);
  const isPureNews =
    !hasRepo &&
    /融资|估值|起诉|开业|大会|政策|财报|预测|宪法|安全报告|通报|IPO|funding|lawsuit/i.test(text);
  const hasMoneyHook =
    /免费|省钱|平替|变现|接单|出海|副业|带货|短剧|漫剧|降本|定价|pricing|free|alternative|monetize|revenue/i.test(text);

  let aiScore = Math.round(((Number(sc.total) || 50) / 10) * 10) / 10;
  if (canDemoTool && hasMoneyHook) aiScore = Math.min(9.5, aiScore + 1.4);
  else if (canDemoTool) aiScore = Math.min(8.6, aiScore + 0.7);
  if (isPureNews) aiScore = Math.max(2.5, aiScore - 2.6);
  aiScore = Math.max(1, Math.min(10, Math.round(aiScore * 10) / 10));

  const tier =
    aiScore >= 8.5 && canDemoTool
      ? 'must_do'
      : aiScore >= 7.0
        ? 'worth_writing'
        : aiScore >= 5.0
          ? 'material'
          : 'skip';

  const sampleIdea = hasRepo
    ? `克隆 ${evidence.github.repo} 本地跑通，产出可直接播放或肉眼可见的真实成品截图/成片`
    : canDemoTool
      ? '亲手用该工具跑出 1 个普通人一眼看懂的真实样片/成品页，附前后对比和耗时账本'
      : '纯行业资讯/观点类，难以产出可体验成品，建议仅作短帖或背景素材';

  const moneyAngle = hasMoneyHook
    ? '可围绕「替代高价付费订阅 / 压低外包试错成本 / 接单变现账本」给普通创作者算清省赚差价'
    : canDemoTool
      ? '先测清免费边界与普通电脑跑通门槛，再算清比市面收费工具能省多少钱'
      : '缺少直接的普通人省钱/赚钱落点，不建议做重磅长文';

  const summaryParts = [];
  if (topic.summary) summaryParts.push(clean(topic.summary).slice(0, 140));
  else if (evidence?.github?.description) summaryParts.push(evidence.github.description.slice(0, 140));
  else if (evidence?.xData?.excerpt) summaryParts.push(evidence.xData.excerpt.slice(0, 140));
  else summaryParts.push(`来自 ${topic.source || '公开信源'} 的最新热点线索。`);
  if (evidence?.github?.stars) {
    summaryParts.push(`开源仓库 ${evidence.github.repo} 当前 ${evidence.github.stars.toLocaleString('en-US')} 星${evidence.github.language ? '（' + evidence.github.language + '）' : ''}。`);
  }
  if (evidence?.xData?.views) {
    summaryParts.push(`X 原帖目前 ${evidence.xData.views.toLocaleString('en-US')} 浏览、${evidence.xData.bookmarks || 0} 收藏。`);
  }

  let communityDiscussion = '';
  if (evidence?.communityComments?.length) {
    const sample = evidence.communityComments
      .slice(0, 2)
      .map((c) => `${c.author}: ${c.text.slice(0, 90)}`)
      .join('；');
    communityDiscussion = `Hacker News（${evidence.hn?.commentCount || evidence.communityComments.length} 条讨论）摘录：${sample}`;
  } else if (evidence?.xData && (evidence.xData.replies >= 5 || evidence.xData.bookmarks >= 20)) {
    communityDiscussion = `X 社区高互动（${evidence.xData.likes} 赞 / ${evidence.xData.bookmarks} 收藏 / ${evidence.xData.replies} 回复，收藏点赞比 ${evidence.xData.bookmarkLikeRatio}x）。`;
  }

  return {
    fingerprint: topic.fingerprint,
    title: topic.title,
    url: topic.url || '',
    source: topic.source || topic.sourceName || '',
    radarScore: Number(sc.total) || 0,
    aiScore,
    tier,
    deliverableCheck: {
      canBuildRealOutput: canDemoTool,
      sampleIdea,
    },
    moneyAngle,
    summary: summaryParts.join(' '),
    whyNow: topic.whyNow || `${topic.source || '多源'} 近期热度攀升`,
    contentAngle: `可做角度：${topic.angleSuggestion || sampleIdea}`,
    communityDiscussion,
    skipReason: tier === 'skip' ? '偏纯新闻/口嗨预告或缺少普通人可见成品与省赚落点，触发成品结果铁律过滤' : '',
    tags: Array.isArray(topic.entities) ? topic.entities.slice(0, 4) : [],
    evidenceMeta: {
      hnComments: evidence?.communityComments?.length || 0,
      githubRepo: evidence?.github?.repo || '',
      githubStars: evidence?.github?.stars || 0,
      xViews: evidence?.xData?.views || 0,
      xBookmarks: evidence?.xData?.bookmarks || 0,
    },
  };
}

const EDITORIAL_SYSTEM_PROMPT = `你是 @Jinshen0716（Hush-Ai）的「AI 选题编辑部」主编（借鉴 Horizon ai-creator 编辑准则 + 两条永久铁律）。
你的任务：对输入的候选热点做严格筛选、0-10 分打分、来龙去脉总结、网友讨论提炼与切入角度设计。

【两条永久一票否决铁律】
1. 成品结果铁律：必须判断博主能否在自己电脑上亲手做出「普通人肉眼可见、可播放或可体验的真实成品」（如可播视频、成品网页、可用开源工具效果图）。只谈宏观预测、融资八卦、公司政治、纯口嗨预告且无法出成品的，一律压低到 4 分以下并归为 skip！
2. 说人话搞钱铁律：面向想省钱、想搞钱、想抄作业的普通创作者与一人公司老板。所有输出严禁堆砌程序员黑话，必须讲清楚能帮普通人省多少钱或怎么赚钱。

【评分量表（0–10 分，保留 1 位小数）】
- 9.0–10.0（must_do · 今日必跟）：已发布可实测的新工具/新玩法 + 能亲手跑出震撼可见成品 + 普通人省钱/赚钱账本极清晰。
- 7.0–8.9（worth_writing · 值得写）：有明确新事实或可复核体验，能写成克制扎实的长文或高收藏短帖。
- 5.0–6.9（material · 留作素材）：有一定新意但细节不足或偏小众，适合拼进合集。
- 0.0–4.9（skip · 过滤劝退）：纯融资/八卦/预告、无法实测出成品、或对普通创作者无实际落点。

【硬性事实规则】
- 只依据给出的材料（标题、摘要、GitHub README、HN 评论、X 原文），严禁编造评论、数字或性能结论！
- 明确区分「已发布可跑事实」与「公司宣传/预告」。
- communityDiscussion 仅在材料中确实提供了 HN 评论或 X 互动数据时填写（1-2 句概括网友共识/吐槽/分歧），没有评论数据就输出空字符串 ""，绝不编造！

请严格输出合法 JSON（不要 markdown 代码块围栏，不要任何前后解释），格式：
{
  "editorNote": "1-2句今日大盘选题总判断（大白话）",
  "items": [
    {
      "fingerprint": "原样回传输入中的 fingerprint",
      "aiScore": 8.8,
      "tier": "must_do | worth_writing | material | skip",
      "canBuildRealOutput": true,
      "sampleIdea": "用1句大白话写清能亲手做出什么真实可见成品",
      "moneyAngle": "用1句大白话写清帮普通人省多少钱或怎么赚钱",
      "summary": "2-3句中文讲清发生了什么、关键可验证事实与适用场景",
      "whyNow": "1句说明为什么未来24-72小时值得跟",
      "contentAngle": "可做角度：1句具体克制的中文切入角度（不标题党）",
      "communityDiscussion": "有真实评论/互动时用1-2句概括共识或吐槽，无则空字符串",
      "skipReason": "若 tier 为 skip 或低分写清劝退原因，否则空字符串",
      "tags": ["标签1", "标签2", "标签3"]
    }
  ]
}`;

function parseAiJson(rawText = '') {
  const txt = String(rawText || '').trim();
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : txt).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function renderBriefingMarkdown(briefing) {
  const fmtCard = (it, idx) => {
    const badge = it.deliverableCheck?.canBuildRealOutput ? '✅ 可出可见成品' : '⚠️ 偏资讯/难出成品';
    const lines = [
      `### ${idx + 1}. [${it.aiScore}/10 · 雷达 ${it.radarScore}] ${it.title}`,
      `- **来源**：${it.source} | **成品预判**：${badge}${it.tags?.length ? ` | **标签**：${it.tags.join(' / ')}` : ''}`,
      `- **来龙去脉**：${it.summary}`,
      `- **为什么当下值得跟**：${it.whyNow}`,
      `- **成品与省赚落点**：${it.deliverableCheck?.sampleIdea || ''}；${it.moneyAngle || ''}`,
      `- **${it.contentAngle?.startsWith('可做角度') ? it.contentAngle : '可做角度：' + (it.contentAngle || '')}**`,
    ];
    if (it.communityDiscussion) lines.push(`- **网友热议与分歧**：${it.communityDiscussion}`);
    if (it.skipReason) lines.push(`- **劝退提醒**：${it.skipReason}`);
    if (it.url) lines.push(`- **原始入口**：${it.url}`);
    return lines.join('\n');
  };

  const mustDo = briefing.items.filter((x) => x.tier === 'must_do');
  const worth = briefing.items.filter((x) => x.tier === 'worth_writing');
  const rest = briefing.items.filter((x) => x.tier === 'material' || x.tier === 'skip');

  return [
    `# 每日 AI 选题简报（Horizon 模式）· ${briefing.date}`,
    '',
    `> 生成时间：${briefing.generatedAt} | 引擎：${briefing.mode === 'ai' ? 'AI 编辑部 (' + briefing.model + ')' : '规则兜底引擎'} | 候选深挖：${briefing.candidateCount} 条 | 含社区评论/互动：${briefing.enrichedWithDiscussionCount} 条`,
    '',
    briefing.editorNote ? `**主编一句话判断**：${briefing.editorNote}` : '',
    '',
    `## 🔥 今日必跟（Must Do · ${mustDo.length} 条）`,
    mustDo.length ? mustDo.map(fmtCard).join('\n\n') : '_今日暂无 9 分以上强必跟候选，可从下方「值得写」挑切口。_',
    '',
    `## 📝 值得写（Worth Writing · ${worth.length} 条）`,
    worth.length ? worth.map(fmtCard).join('\n\n') : '_暂无。_',
    '',
    `## 🗂 素材池与过滤劝退（${rest.length} 条）`,
    rest.length
      ? rest
          .map(
            (it) =>
              `- **[${it.aiScore}/10 · ${it.tier === 'skip' ? '已过滤' : '素材'}]** ${it.title} — ${it.skipReason || it.summary}`
          )
          .join('\n')
      : '_无。_',
    '',
  ]
    .filter((x) => x !== undefined)
    .join('\n');
}

export function readLatestBriefing(topicsDir = DEFAULT_TOPICS_DIR) {
  const store = createStore(topicsDir);
  const latest = store.read('briefing_latest.json', null);
  const archiveDir = path.join(topicsDir, 'briefings');
  let archiveDates = [];
  if (fs.existsSync(archiveDir)) {
    archiveDates = fs
      .readdirSync(archiveDir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .map((f) => f.replace(/\.md$/, ''))
      .sort()
      .reverse()
      .slice(0, 30);
  }
  return { latest, archiveDates };
}

export async function generateTopicBriefing({
  topicsDir = DEFAULT_TOPICS_DIR,
  cacheDir = DEFAULT_CACHE_DIR,
  topics = null,
  limit = 10,
  useAi = true,
  model = 'gemini-helium-low',
  force = false,
  noDiskCache = false,
  fetchImpl = globalThis.fetch,
  llmRunner = null,
} = {}) {
  const store = createStore(topicsDir);
  const latestRadar = topics ? { allTopics: topics, topRecommended: topics } : store.read('latest.json', null);
  if (!latestRadar || (!latestRadar.allTopics?.length && !latestRadar.topRecommended?.length)) {
    throw new Error('尚未找到雷达选题数据（请先运行 npm run fetch-topics）');
  }

  // Merge topRecommended + remaining top allTopics (skip alreadyCovered)
  const pool = [];
  const seen = new Set();
  for (const t of [...(latestRadar.topRecommended || []), ...(latestRadar.allTopics || [])]) {
    const fp = t.fingerprint || sha1(t.url || t.title);
    if (seen.has(fp) || t.alreadyCovered) continue;
    seen.add(fp);
    pool.push({ ...t, fingerprint: fp });
    if (pool.length >= Math.max(3, Math.min(18, Number(limit) || 10))) break;
  }

  // Stage 1: Bounded-concurrency enrichment (3 workers)
  const evidenceByFp = new Map();
  let cursor = 0;
  const workerCount = Math.min(3, pool.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < pool.length) {
        const idx = cursor++;
        const topic = pool[idx];
        const ev = await enrichTopicEvidence(topic, { fetchImpl, cacheDir, noDiskCache, force });
        evidenceByFp.set(topic.fingerprint, ev);
      }
    })
  );

  // Build baseline fallback items first (guaranteed valid structure & real evidenceMeta)
  const fallbackMap = new Map(pool.map((t) => [t.fingerprint, heuristicBriefingItem(t, evidenceByFp.get(t.fingerprint))]));

  let mode = 'fallback';
  let editorNote = '当前为规则兜底模式：已按「能否亲手出可见成品 + 开源/省赚价值 + 社区讨论」重排候选。';
  let aiWarning = '';
  const mergedItems = [];

  if (useAi) {
    const payloadForAi = pool.map((t) => {
      const ev = evidenceByFp.get(t.fingerprint);
      return {
        fingerprint: t.fingerprint,
        title: t.title,
        source: t.source || t.sourceName || '',
        url: t.url || '',
        radarScore: t.scores?.total || 0,
        metricLabel: t.metricLabel || '',
        whyNowSignal: t.whyNow || '',
        summary: clean(t.summary || '').slice(0, 260),
        github: ev?.github
          ? {
              repo: ev.github.repo,
              stars: ev.github.stars,
              language: ev.github.language,
              description: ev.github.description,
              readme: ev.github.readmeSnippet.slice(0, 420),
            }
          : null,
        hnDiscussion: ev?.hn
          ? {
              points: ev.hn.points,
              commentCount: ev.hn.commentCount,
              topComments: ev.hn.comments.map((c) => `${c.author}: ${c.text.slice(0, 180)}`),
            }
          : null,
        xPost: ev?.xData
          ? {
              author: ev.xData.author,
              views: ev.xData.views,
              likes: ev.xData.likes,
              bookmarks: ev.xData.bookmarks,
              replies: ev.xData.replies,
              bookmarkLikeRatio: ev.xData.bookmarkLikeRatio,
              isArticle: ev.xData.isArticle,
              excerpt: ev.xData.excerpt.slice(0, 380),
            }
          : null,
      };
    });

    const userPrompt = `今天是 ${todayLocal()}，以下是雷达抓到的 ${payloadForAi.length} 条精选候选与已补全的一手材料/网友评论。请严格按规则筛选、打分并输出 JSON：\n\n${JSON.stringify(payloadForAi)}`;

    try {
      const runLlm =
        llmRunner ||
        ((args) =>
          callAgyWarm({
            model,
            systemPrompt: args.systemPrompt,
            userPrompt: args.userPrompt,
            timeoutMs: 65000,
            cacheKey: 'radar-editorial-briefing-v1',
          }));
      const rawReply = await runLlm({ systemPrompt: EDITORIAL_SYSTEM_PROMPT, userPrompt });
      const parsed = parseAiJson(rawReply);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
        mode = 'ai';
        if (parsed.editorNote) editorNote = clean(parsed.editorNote);
        const byFp = new Map(parsed.items.map((x) => [String(x.fingerprint || ''), x]));
        for (const t of pool) {
          const base = fallbackMap.get(t.fingerprint);
          const ai = byFp.get(t.fingerprint);
          if (!ai) {
            mergedItems.push(base);
            continue;
          }
          const scoreNum = Math.max(0, Math.min(10, Math.round((Number(ai.aiScore) || base.aiScore) * 10) / 10));
          const validTiers = new Set(['must_do', 'worth_writing', 'material', 'skip']);
          const tier = validTiers.has(ai.tier)
            ? ai.tier
            : scoreNum >= 8.5
              ? 'must_do'
              : scoreNum >= 7.0
                ? 'worth_writing'
                : scoreNum >= 5.0
                  ? 'material'
                  : 'skip';
          const ev = evidenceByFp.get(t.fingerprint);
          mergedItems.push({
            ...base,
            aiScore: scoreNum,
            tier,
            deliverableCheck: {
              canBuildRealOutput: typeof ai.canBuildRealOutput === 'boolean' ? ai.canBuildRealOutput : base.deliverableCheck.canBuildRealOutput,
              sampleIdea: clean(ai.sampleIdea || base.deliverableCheck.sampleIdea),
            },
            moneyAngle: clean(ai.moneyAngle || base.moneyAngle),
            summary: clean(ai.summary || base.summary),
            whyNow: clean(ai.whyNow || base.whyNow),
            contentAngle: clean(ai.contentAngle || base.contentAngle),
            communityDiscussion: ev?.hasCommunityDiscussion ? clean(ai.communityDiscussion || base.communityDiscussion) : '',
            skipReason: clean(ai.skipReason || (tier === 'skip' ? base.skipReason : '')),
            tags: Array.isArray(ai.tags) && ai.tags.length ? ai.tags.map((x) => clean(x)).filter(Boolean).slice(0, 5) : base.tags,
          });
        }
      } else {
        aiWarning = 'AI 返回未能解析为标准 JSON，已自动降级为规则兜底简报';
      }
    } catch (err) {
      aiWarning = `AI 编辑部调用降级（${err?.message || '超时/不可用'}），已自动输出规则兜底简报`;
    }
  }

  const finalItems = (mergedItems.length ? mergedItems : [...fallbackMap.values()]).sort(
    (a, b) => b.aiScore - a.aiScore || b.radarScore - a.radarScore
  );

  const date = todayLocal();
  const briefing = {
    version: 'horizon-briefing-v1',
    date,
    generatedAt: new Date().toISOString(),
    mode,
    model: mode === 'ai' ? model : 'rule-fallback',
    warning: aiWarning,
    editorNote,
    candidateCount: pool.length,
    enrichedWithDiscussionCount: finalItems.filter((x) => Boolean(x.communityDiscussion)).length,
    counts: {
      must_do: finalItems.filter((x) => x.tier === 'must_do').length,
      worth_writing: finalItems.filter((x) => x.tier === 'worth_writing').length,
      material: finalItems.filter((x) => x.tier === 'material').length,
      skip: finalItems.filter((x) => x.tier === 'skip').length,
    },
    items: finalItems,
  };

  const md = renderBriefingMarkdown(briefing);
  briefing.markdownPath = `data/topics/briefings/${date}.md`;
  store.write('briefing_latest.json', briefing);
  store.write(`briefings/${date}.md`, md);

  return briefing;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const useAi = !args.includes('--no-ai');
  const force = args.includes('--force');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) || 10 : 10;
  try {
    const res = await generateTopicBriefing({ limit, useAi, force });
    console.log(
      `🌅 每日 AI 选题简报已生成 (${res.date}) · 模式=${res.mode} · 必跟=${res.counts.must_do} · 值得写=${res.counts.worth_writing} · 过滤=${res.counts.skip}`
    );
    if (res.warning) console.log(`⚠️  ${res.warning}`);
    console.log(`📝 归档: ${res.markdownPath}`);
    for (const [i, it] of res.items.slice(0, 5).entries()) {
      console.log(`  ${i + 1}. [${it.aiScore}/10 · ${it.tier}] ${it.title}`);
      console.log(`     成品: ${it.deliverableCheck?.sampleIdea}`);
      console.log(`     省赚: ${it.moneyAngle}`);
      if (it.communityDiscussion) console.log(`     网友: ${it.communityDiscussion.slice(0, 120)}`);
    }
  } finally {
    shutdownAgyWarm();
  }
}
