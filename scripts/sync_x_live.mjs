#!/usr/bin/env node
/**
 * X 公开文章与帖子实时指标同步引擎（100% 合规，免登录 / 零 Cookie / 零封号风险）
 * - 通过 scripts/lib/fxtwitter.mjs (v2 只读公开接口) 拉取账号 X Articles 与近期推文
 * - 自动与本地 posts/* /meta.json 和 posts/index.json 精准对齐：
 *   1) 优先按已有 meta.xPostId 或 meta.xUrl 中的 status ID 精确匹配
 *   2) 当 meta.xUrl 为空且开启 backfill（且非 --dry-run）时，仅在无歧义的前提下通过
 *      Day N/90 标题前缀或标题高相似度 (>= 0.6) 安全回填 xUrl / xPostId / publishedAt / status
 *   3) 绝不覆盖已有非空 xUrl
 * - 写入独立快照 data/analytics/live_x_metrics.json（与 CSV 目录隔离，绝不与 analyze_csv.mjs 双重统计）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchProfileArticlesV2,
  fetchProfileStatusesV2,
  parseXUrl,
} from './lib/fxtwitter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'posts');
const INDEX_PATH = path.join(POSTS_DIR, 'index.json');
const ANALYTICS_DIR = path.join(ROOT, 'data', 'analytics');
const LIVE_METRICS_PATH = path.join(ANALYTICS_DIR, 'live_x_metrics.json');

const DEFAULT_HANDLE = 'Jinshen0716';

function toSafeNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function calcBookmarkLikeRatio(bookmarks, likes) {
  const b = toSafeNum(bookmarks);
  const l = toSafeNum(likes);
  if (l <= 0) return 0;
  return Number((b / l).toFixed(2));
}

export function extractStatusId(url = '') {
  const parsed = parseXUrl ? parseXUrl(String(url || '')) : null;
  if (parsed?.statusId) return String(parsed.statusId);
  const m = String(url || '').match(/(?:status|article)\/(\d{10,22})/i);
  return m ? m[1] : '';
}

export function extractDayTag(text = '') {
  const m = String(text || '').match(/\bDay\s*(\d{1,3})\s*\/\s*90\b/i);
  if (!m) return null;
  const day = Number(m[1]);
  return Number.isInteger(day) && day > 0 && day <= 90 ? day : null;
}

/**
 * Normalize Chinese + ASCII title into discriminative tokens (CJK bigrams + ASCII words)
 * after removing boilerplate Day N/90 prefix and punctuation.
 */
export function tokenizeTitle(title = '') {
  const cleaned = String(title || '')
    .toLowerCase()
    .replace(/\bday\s*\d{1,3}\s*\/\s*90\b/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[【】「」『』《》（）()\[\]{}：:，,。.！!？?·—–\-_/\\|"'`~@#$%^&*+=<>；;、\s]+/g, ' ')
    .trim();

  if (!cleaned) return new Set();

  const tokens = new Set();

  // Extract ASCII/number words
  for (const m of cleaned.matchAll(/[a-z0-9]+/g)) {
    const w = m[0];
    if (w.length >= 2) tokens.add(w);
  }

  // Extract CJK bigrams (and single char if isolated CJK run of length 1)
  for (const m of cleaned.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = m[0];
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

/**
 * Compute token overlap similarity in [0, 1] between two titles.
 * Uses Dice coefficient on CJK bigrams + ASCII words, requiring a minimum token count
 * to avoid false positives on very short strings.
 */
export function computeTitleSimilarity(titleA = '', titleB = '') {
  const setA = tokenizeTitle(titleA);
  const setB = tokenizeTitle(titleB);
  const minSize = Math.min(setA.size, setB.size);
  if (minSize < 3) return 0;

  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) overlap++;
  }
  if (overlap === 0) return 0;

  const dice = (2 * overlap) / (setA.size + setB.size);
  const overlapCoeff = overlap / minSize;
  // Blend gently: require meaningful Dice so a short substring can't falsely match a long unrelated title,
  // while allowing truncated/suffix-trimmed X titles (overlapCoeff >= 0.85 and minSize >= 6) to score accurately.
  if (minSize >= 6 && overlapCoeff >= 0.85) {
    return Number(Math.max(dice, overlapCoeff * 0.9).toFixed(4));
  }
  return Number(dice.toFixed(4));
}

function normalizeLiveItem(raw, fallbackHandle, { defaultIsArticle = false } = {}) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id);
  const authorHandle = raw.author?.screenName || raw.author?.screen_name || fallbackHandle;
  const canonicalUrl = raw.url && /status\/\d+/i.test(raw.url)
    ? String(raw.url).split('?')[0]
    : `https://x.com/${authorHandle}/status/${id}`;
  const views = toSafeNum(raw.views);
  const likes = toSafeNum(raw.likes);
  const bookmarks = toSafeNum(raw.bookmarks);
  const replies = toSafeNum(raw.replies);
  const reposts = toSafeNum(raw.reposts);
  const quotes = toSafeNum(raw.quotes);
  const bookmarkLikeRatio = Number.isFinite(Number(raw.bookmarkLikeRatio))
    ? Number(Number(raw.bookmarkLikeRatio).toFixed(2))
    : calcBookmarkLikeRatio(bookmarks, likes);

  const isArticle = Boolean(raw.isArticle || defaultIsArticle || raw.articleTitle);
  const articleTitle = String(raw.articleTitle || '').trim();
  const text = String(raw.text || raw.rawText || '').trim();
  const createdAt = raw.createdAt ? new Date(raw.createdAt).toISOString() : '';
  const safeCreatedAt = createdAt && !Number.isNaN(Date.parse(createdAt)) ? createdAt : (raw.createdAt || '');

  return {
    id,
    url: canonicalUrl,
    isArticle,
    articleTitle,
    title: articleTitle || text.split('\n')[0].slice(0, 120),
    text,
    author: authorHandle,
    views,
    likes,
    bookmarks,
    replies,
    reposts,
    quotes,
    bookmarkLikeRatio,
    createdAt: safeCreatedAt,
    replyingTo: raw.replyingTo || null,
  };
}

function mergeLiveItems(existing, incoming) {
  if (!existing) return incoming;
  return {
    ...existing,
    ...incoming,
    url: incoming.url || existing.url,
    isArticle: existing.isArticle || incoming.isArticle,
    articleTitle: incoming.articleTitle || existing.articleTitle,
    title: incoming.articleTitle || existing.articleTitle || incoming.title || existing.title,
    text: incoming.text.length >= existing.text.length ? incoming.text : existing.text,
    views: Math.max(existing.views, incoming.views),
    likes: Math.max(existing.likes, incoming.likes),
    bookmarks: Math.max(existing.bookmarks, incoming.bookmarks),
    replies: Math.max(existing.replies, incoming.replies),
    reposts: Math.max(existing.reposts, incoming.reposts),
    quotes: Math.max(existing.quotes, incoming.quotes),
    bookmarkLikeRatio: calcBookmarkLikeRatio(
      Math.max(existing.bookmarks, incoming.bookmarks),
      Math.max(existing.likes, incoming.likes)
    ),
    createdAt: incoming.createdAt || existing.createdAt,
    replyingTo: existing.replyingTo || incoming.replyingTo || null,
  };
}

async function fetchPaginated(fetchFn, handle, { maxPages = 3, force = false } = {}) {
  const items = [];
  const seenIds = new Set();
  const seenCursors = new Set();
  let cursor = undefined;
  let pagesFetched = 0;
  let lastError = null;

  for (let page = 0; page < Math.max(1, maxPages); page++) {
    const opts = { force };
    if (cursor) opts.cursor = cursor;
    const res = await fetchFn(handle, opts);
    pagesFetched++;

    if (!res || !res.ok) {
      lastError = `page ${page + 1}: ${res?.error || `HTTP ${res?.statusCode || 'unknown'}`}`;
      break;
    }

    const batch = Array.isArray(res.results) ? res.results : [];
    let added = 0;
    for (const r of batch) {
      const id = r?.id ? String(r.id) : '';
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      items.push(r);
      added++;
    }

    const nextCursor = typeof res.cursor === 'string'
      ? res.cursor
      : (res.cursor?.bottom || null);

    if (!nextCursor || seenCursors.has(nextCursor) || batch.length === 0 || added === 0) {
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return { items, pagesFetched, error: lastError };
}

function loadLocalPosts() {
  if (!fs.existsSync(POSTS_DIR)) return [];
  const dirs = fs.readdirSync(POSTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const posts = [];

  for (const d of dirs) {
    const metaPath = path.join(POSTS_DIR, d.name, 'meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const xUrl = String(meta.xUrl || '').trim();
      const xPostId = String(meta.xPostId || '').trim() || extractStatusId(xUrl);
      posts.push({
        dirName: d.name,
        folder: meta.folder || `posts/${d.name}`,
        metaPath,
        meta,
        id: meta.id || d.name,
        day: Number.isFinite(Number(meta.day)) ? Number(meta.day) : null,
        titleDayTag: extractDayTag(meta.articleTitle || ''),
        shortTitle: String(meta.shortTitle || ''),
        articleTitle: String(meta.articleTitle || ''),
        xUrl,
        xPostId,
      });
    } catch {}
  }

  return posts.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

function buildLiveMetricsPayload(item, syncedAt) {
  return {
    views: item.views,
    likes: item.likes,
    bookmarks: item.bookmarks,
    replies: item.replies,
    reposts: item.reposts,
    quotes: item.quotes,
    bookmarkLikeRatio: item.bookmarkLikeRatio,
    syncedAt,
  };
}

export async function syncLiveXMetrics({
  handle = DEFAULT_HANDLE,
  backfill = true,
  maxPages = 3,
  force = false,
  dryRun = false,
} = {}) {
  const cleanHandle = String(handle || DEFAULT_HANDLE).replace(/^@+/, '').trim() || DEFAULT_HANDLE;
  const syncedAt = new Date().toISOString();

  // 1. Fetch live X Articles & recent statuses via fxtwitter v2
  const [articlesFetch, statusesFetch] = await Promise.all([
    fetchPaginated(fetchProfileArticlesV2, cleanHandle, { maxPages, force }),
    fetchPaginated(fetchProfileStatusesV2, cleanHandle, { maxPages, force }),
  ]);

  const liveById = new Map();
  const articleMap = new Map();
  const statusMap = new Map();

  for (const raw of articlesFetch.items) {
    const norm = normalizeLiveItem(raw, cleanHandle, { defaultIsArticle: true });
    if (!norm) continue;
    const merged = mergeLiveItems(liveById.get(norm.id), norm);
    liveById.set(norm.id, merged);
    articleMap.set(norm.id, merged);
  }

  for (const raw of statusesFetch.items) {
    const norm = normalizeLiveItem(raw, cleanHandle, { defaultIsArticle: false });
    if (!norm) continue;
    const merged = mergeLiveItems(liveById.get(norm.id), norm);
    liveById.set(norm.id, merged);
    statusMap.set(norm.id, merged);
    if (merged.isArticle) {
      articleMap.set(norm.id, merged);
    }
  }

  const articles = [...articleMap.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return tb - ta || b.views - a.views;
  });

  const statuses = [...statusMap.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return tb - ta || b.views - a.views;
  });

  // 2. Match against local posts/*/meta.json
  const localPosts = loadLocalPosts();
  const matchedPostMap = new Map(); // localPost.id -> match record
  const usedLiveIds = new Set();

  // Count how many local posts share the same day number so we detect multi-post days (e.g. Day 6, Day 16)
  const localDayCount = new Map();
  for (const p of localPosts) {
    if (p.day !== null) {
      localDayCount.set(p.day, (localDayCount.get(p.day) || 0) + 1);
    }
  }

  // Pass 1: Exact match by existing xPostId or status ID in xUrl
  for (const post of localPosts) {
    if (!post.xPostId) continue;
    const live = liveById.get(post.xPostId);
    if (!live) continue;

    usedLiveIds.add(live.id);
    matchedPostMap.set(post.id, {
      post,
      live,
      matchType: 'id',
      similarity: 1,
      shouldBackfill: false,
    });
  }

  // Pass 2: Unambiguous backfill matching for posts with empty xUrl
  if (backfill) {
    const unmatchedPosts = localPosts.filter(
      (p) => !matchedPostMap.has(p.id) && !p.xUrl
    );
    // Candidate live items for backfill: unclaimed X Articles with an articleTitle only
    // (never backfill a short teaser/photo tweet onto a long-form article draft)
    const unclaimedLive = articles
      .filter((item) => !usedLiveIds.has(item.id) && !item.replyingTo && item.isArticle && item.articleTitle)
      .sort((a, b) => b.views - a.views);

    // 2a. Day N/90 prefix matching (unambiguous only)
    const liveByDay = new Map();
    for (const item of unclaimedLive) {
      const d = extractDayTag(item.articleTitle || (item.isArticle ? item.text : ''));
      if (d === null) continue;
      if (!liveByDay.has(d)) liveByDay.set(d, []);
      liveByDay.get(d).push(item);
    }

    const postsByDayTag = new Map();
    for (const p of unmatchedPosts) {
      // Only consider a post eligible for Day N/90 prefix match if its articleTitle explicitly carries Day N/90,
      // OR its day number is unique across all local posts.
      const d = p.titleDayTag ?? ((p.day !== null && localDayCount.get(p.day) === 1) ? p.day : null);
      if (d === null) continue;
      if (!postsByDayTag.has(d)) postsByDayTag.set(d, []);
      postsByDayTag.get(d).push(p);
    }

    for (const [dayNum, candidatePosts] of postsByDayTag.entries()) {
      const candidateLive = liveByDay.get(dayNum) || [];
      if (candidatePosts.length !== 1 || candidateLive.length !== 1) continue;

      const post = candidatePosts[0];
      const live = candidateLive[0];
      if (usedLiveIds.has(live.id) || matchedPostMap.has(post.id)) continue;

      const liveTitle = live.articleTitle || live.title;
      const sim = computeTitleSimilarity(post.articleTitle || post.shortTitle, liveTitle);
      // If multiple local posts exist on this day (e.g. Day 6 has two folders), require a positive title overlap guard
      const isSharedDay = (localDayCount.get(dayNum) || 0) > 1;
      if (isSharedDay && sim < 0.25) continue;

      usedLiveIds.add(live.id);
      matchedPostMap.set(post.id, {
        post,
        live,
        matchType: 'day-prefix',
        similarity: sim,
        shouldBackfill: true,
      });
    }

    // 2b. Strong title similarity (>= 0.6 token overlap on normalized Chinese/ASCII title), unambiguous only
    const remainingPosts = unmatchedPosts.filter((p) => !matchedPostMap.has(p.id));
    const remainingLive = unclaimedLive.filter((item) => !usedLiveIds.has(item.id));

    const scoredPairs = [];
    for (const post of remainingPosts) {
      const localTitle = post.articleTitle || post.shortTitle;
      if (!localTitle) continue;
      const candidates = [];
      for (const live of remainingLive) {
        const liveTitle = live.articleTitle || live.title;
        if (!liveTitle) continue;
        const sim = computeTitleSimilarity(localTitle, liveTitle);
        if (sim >= 0.6) {
          candidates.push({ post, live, sim });
        }
      }
      candidates.sort((a, b) => b.sim - a.sim);
      if (candidates.length === 1) {
        scoredPairs.push(candidates[0]);
      } else if (candidates.length > 1 && candidates[0].sim - candidates[1].sim >= 0.15) {
        scoredPairs.push(candidates[0]);
      }
    }

    // Check reverse uniqueness (no two posts competing closely for the same live item)
    const liveContestants = new Map();
    for (const pair of scoredPairs) {
      if (!liveContestants.has(pair.live.id)) liveContestants.set(pair.live.id, []);
      liveContestants.get(pair.live.id).push(pair);
    }

    scoredPairs.sort((a, b) => b.sim - a.sim);
    for (const pair of scoredPairs) {
      const { post, live, sim } = pair;
      if (matchedPostMap.has(post.id) || usedLiveIds.has(live.id)) continue;
      const rivals = (liveContestants.get(live.id) || []).sort((a, b) => b.sim - a.sim);
      if (rivals.length > 1 && rivals[0].sim - rivals[1].sim < 0.15) continue;

      usedLiveIds.add(live.id);
      matchedPostMap.set(post.id, {
        post,
        live,
        matchType: 'title-similarity',
        similarity: sim,
        shouldBackfill: true,
      });
    }
  }

  // 3. Apply updates to posts/*/meta.json and posts/index.json (unless dryRun)
  const matchedPosts = [];
  const backfilledPosts = [];
  const liveToPostId = new Map();

  for (const match of matchedPostMap.values()) {
    const { post, live, matchType, similarity, shouldBackfill } = match;
    const liveMetrics = buildLiveMetricsPayload(live, syncedAt);
    const canBackfill = Boolean(shouldBackfill && backfill && !String(post.meta.xUrl || '').trim());
    const effectiveUrl = canBackfill ? live.url : (post.meta.xUrl || live.url);
    const effectivePostId = post.meta.xPostId || live.id;

    liveToPostId.set(live.id, post.id);

    const record = {
      postId: post.id,
      folder: post.folder,
      day: post.day,
      shortTitle: post.shortTitle,
      articleTitle: post.articleTitle,
      xPostId: effectivePostId,
      xUrl: effectiveUrl,
      liveTitle: live.articleTitle || live.title,
      matchType,
      similarity,
      backfilled: canBackfill,
      liveMetrics,
    };
    matchedPosts.push(record);
    if (canBackfill) {
      backfilledPosts.push(record);
    }

    if (!dryRun) {
      const nextMeta = { ...post.meta };
      if (canBackfill && !String(nextMeta.xUrl || '').trim()) {
        nextMeta.xUrl = live.url;
        nextMeta.xPostId = live.id;
        if (live.createdAt) nextMeta.publishedAt = live.createdAt;
        nextMeta.status = 'published';
      } else if (!String(nextMeta.xPostId || '').trim() && live.id) {
        nextMeta.xPostId = live.id;
      }
      nextMeta.liveMetrics = liveMetrics;
      fs.writeFileSync(post.metaPath, JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');
    }
  }

  // Sort matchedPosts by day descending, then postId
  matchedPosts.sort((a, b) => (b.day || 0) - (a.day || 0) || b.postId.localeCompare(a.postId));
  backfilledPosts.sort((a, b) => (b.day || 0) - (a.day || 0) || b.postId.localeCompare(a.postId));

  // Mirror liveMetrics (and backfilled xUrl/status) onto posts/index.json without breaking existing fields
  if (!dryRun && fs.existsSync(INDEX_PATH)) {
    try {
      const idxData = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
      if (Array.isArray(idxData.posts)) {
        const matchById = new Map(matchedPosts.map((m) => [m.postId, m]));
        const matchByFolder = new Map(matchedPosts.map((m) => [m.folder, m]));
        let changed = false;

        idxData.posts = idxData.posts.map((entry) => {
          const m = matchById.get(entry.id) || matchByFolder.get(entry.folder);
          if (!m) return entry;
          changed = true;
          const next = { ...entry, liveMetrics: m.liveMetrics };
          if (m.backfilled && !String(next.xUrl || '').trim()) {
            next.xUrl = m.xUrl;
            next.status = 'published';
          }
          return next;
        });

        if (changed) {
          fs.writeFileSync(INDEX_PATH, JSON.stringify(idxData, null, 2) + '\n', 'utf8');
        }
      }
    } catch {}
  }

  // 4. Build summary & live snapshot
  const totalArticleViews = articles.reduce((sum, a) => sum + a.views, 0);
  const totalArticleLikes = articles.reduce((sum, a) => sum + a.likes, 0);
  const totalArticleBookmarks = articles.reduce((sum, a) => sum + a.bookmarks, 0);
  const ratioItems = articles.filter((a) => a.likes > 0);
  const avgBookmarkLikeRatio = ratioItems.length > 0
    ? Number((ratioItems.reduce((sum, a) => sum + a.bookmarkLikeRatio, 0) / ratioItems.length).toFixed(2))
    : calcBookmarkLikeRatio(totalArticleBookmarks, totalArticleLikes);

  const topArticleRaw = articles.length > 0
    ? [...articles].sort((a, b) => b.views - a.views || b.bookmarks - a.bookmarks || b.likes - a.likes)[0]
    : null;

  const topArticle = topArticleRaw
    ? {
        id: topArticleRaw.id,
        url: topArticleRaw.url,
        title: topArticleRaw.articleTitle || topArticleRaw.title,
        views: topArticleRaw.views,
        likes: topArticleRaw.likes,
        bookmarks: topArticleRaw.bookmarks,
        replies: topArticleRaw.replies,
        reposts: topArticleRaw.reposts,
        quotes: topArticleRaw.quotes,
        bookmarkLikeRatio: topArticleRaw.bookmarkLikeRatio,
        createdAt: topArticleRaw.createdAt,
        matchedPostId: liveToPostId.get(topArticleRaw.id) || null,
      }
    : null;

  const snapshot = {
    syncedAt,
    handle: cleanHandle,
    dryRun: Boolean(dryRun),
    summary: {
      articleCount: articles.length,
      statusCount: statuses.length,
      totalArticleViews,
      totalArticleLikes,
      totalArticleBookmarks,
      avgBookmarkLikeRatio,
      topArticle,
      matchedCount: matchedPosts.length,
      backfilledCount: backfilledPosts.length,
    },
    articles: articles.map((a) => ({
      ...a,
      matchedPostId: liveToPostId.get(a.id) || null,
    })),
    statuses: statuses.map((s) => ({
      ...s,
      matchedPostId: liveToPostId.get(s.id) || null,
    })),
    matchedPosts,
    backfilledPosts,
    errors: [
      articlesFetch.error ? `articles: ${articlesFetch.error}` : null,
      statusesFetch.error ? `statuses: ${statusesFetch.error}` : null,
    ].filter(Boolean),
  };

  if (!dryRun) {
    fs.mkdirSync(ANALYTICS_DIR, { recursive: true });
    // Strip dryRun flag from persisted snapshot
    const persisted = { ...snapshot };
    delete persisted.dryRun;
    fs.writeFileSync(LIVE_METRICS_PATH, JSON.stringify(persisted, null, 2) + '\n', 'utf8');
  }

  return snapshot;
}

function parseCliArgs(argv = []) {
  const opts = {
    handle: DEFAULT_HANDLE,
    backfill: true,
    force: false,
    dryRun: false,
    maxPages: 3,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--no-backfill') opts.backfill = false;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--handle' && argv[i + 1]) opts.handle = argv[++i];
    else if (arg.startsWith('--handle=')) opts.handle = arg.slice('--handle='.length);
    else if (arg === '--max-pages' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1 && n <= 10) opts.maxPages = n;
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  syncLiveXMetrics(opts)
    .then((res) => {
      const tag = opts.dryRun ? '[DRY-RUN] ' : '';
      console.log(`✅ ${tag}X 实时指标同步完成 (@${res.handle})`);
      console.log(
        `   Articles: ${res.summary.articleCount} | Statuses: ${res.summary.statusCount} | ` +
          `总阅读: ${res.summary.totalArticleViews.toLocaleString()} | 总赞: ${res.summary.totalArticleLikes.toLocaleString()} | ` +
          `总收藏: ${res.summary.totalArticleBookmarks.toLocaleString()} | 均藏赞比: ${res.summary.avgBookmarkLikeRatio}x`
      );
      if (res.summary.topArticle) {
        const top = res.summary.topArticle;
        console.log(
          `   Top Article: ${top.title} (${top.views.toLocaleString()} 播 / ${top.likes} 赞 / ${top.bookmarks} 藏 / ${top.bookmarkLikeRatio}x)`
        );
      }
      console.log(`   已匹配本地文章: ${res.matchedPosts.length} 篇 | ${opts.dryRun ? '待回填' : '已回填'} xUrl: ${res.backfilledPosts.length} 篇`);
      for (const m of res.matchedPosts) {
        const bf = m.backfilled ? (opts.dryRun ? ' [WOULD BACKFILL]' : ' [BACKFILLED]') : '';
        console.log(
          `   - Day ${m.day ?? '?'} ${m.postId} <= ${m.xPostId} (${m.matchType}, sim=${m.similarity})${bf} | ` +
            `${m.liveMetrics.views.toLocaleString()} 播 / ${m.liveMetrics.likes} 赞 / ${m.liveMetrics.bookmarks} 藏 (${m.liveMetrics.bookmarkLikeRatio}x)`
        );
      }
      if (res.errors?.length) {
        console.warn(`⚠️ 部分拉取告警: ${res.errors.join('; ')}`);
      }
      if (!opts.dryRun) {
        console.log(`   快照已保存: ${path.relative(ROOT, LIVE_METRICS_PATH)}`);
      }
    })
    .catch((err) => {
      console.error('❌ 同步 X 实时指标失败:', err.message);
      process.exit(1);
    });
}
