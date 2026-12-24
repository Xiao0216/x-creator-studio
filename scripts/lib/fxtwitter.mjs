/**
 * Shared FxTwitter v2 API Client (Zero-login, read-only public X metadata & content)
 * Base URL: https://api.fxtwitter.com
 *
 * Rules:
 * - Always send a custom User-Agent (FX_USER_AGENT = 'HushAI-Studio/2.0', NEVER Mozilla/5.0).
 * - Never crash callers: always return structured { ok, statusCode, cached, ..., error? }.
 * - Built-in 8s timeout, polite 120ms min-interval throttle, in-memory + disk cache.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');

export const FX_API_BASE = 'https://api.fxtwitter.com';
export const FX_USER_AGENT = 'HushAI-Studio/2.0';
export const DEFAULT_CACHE_DIR = path.join(PROJECT_ROOT, '.cache', 'fxtwitter_v2');

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TRENDS_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MIN_INTERVAL_MS = 120;

const memCache = new Map();
let lastLiveHitAt = 0;
let throttleChain = Promise.resolve();

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function cleanHandle(handle) {
  return String(handle || '').trim().replace(/^@+/, '');
}

function isOnlyArticleLinkText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;
  return /^https?:\/\/(?:(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:i\/)?article\/\d+|t\.co\/[A-Za-z0-9]+)\/?(?:\?[^\s]*)?$/i.test(trimmed);
}

/**
 * Parse an X / Twitter URL into { handle, statusId } or null.
 * Supports x.com, twitter.com (and mobile/www/fxtwitter/vxtwitter/fixupx mirrors),
 * /status/ID, /article/ID, /i/status/ID, /i/article/ID, /i/web/status/ID,
 * and strips query strings / hash fragments.
 */
export function parseXUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;

  let pathname = '';
  let hostname = '';
  try {
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const u = new URL(withProto);
    hostname = u.hostname.toLowerCase();
    pathname = u.pathname;
  } catch {
    return null;
  }

  if (!/^(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)$/.test(hostname)) {
    return null;
  }

  // /i/web/status/1234567890
  const iWebMatch = pathname.match(/^\/i\/web\/(?:status|statuses|article)\/(\d+)(?:\/|$)/i);
  if (iWebMatch) {
    return { handle: 'i', statusId: iWebMatch[1] };
  }

  // /handle/status/1234567890, /i/status/1234567890, /handle/article/1234567890, /i/article/1234567890
  const stdMatch = pathname.match(/^\/([A-Za-z0-9_]+)\/(?:status|statuses|article)\/(\d+)(?:\/|$)/i);
  if (stdMatch) {
    return { handle: stdMatch[1], statusId: stdMatch[2] };
  }

  // /status/1234567890 or /article/1234567890
  const bareMatch = pathname.match(/^\/(?:status|statuses|article)\/(\d+)(?:\/|$)/i);
  if (bareMatch) {
    return { handle: '', statusId: bareMatch[1] };
  }

  return null;
}

function resolveStatusId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return raw;
  const parsed = parseXUrl(raw);
  return parsed?.statusId || '';
}

function buildEntityMap(rawEntityMap) {
  const map = new Map();
  if (Array.isArray(rawEntityMap)) {
    for (const entry of rawEntityMap) {
      if (entry && entry.key !== undefined) {
        map.set(String(entry.key), entry.value ?? entry);
      }
    }
  } else if (rawEntityMap && typeof rawEntityMap === 'object') {
    for (const [k, v] of Object.entries(rawEntityMap)) {
      map.set(String(k), v);
    }
  }
  return map;
}

/**
 * Extract clean Markdown/plain body text from an FxTwitter v2 status.article object.
 * Handles content.blocks (unstyled, headers, lists, blockquote, code-block, atomic MARKDOWN entities)
 * and gracefully falls back to preview_text when blocks are empty (e.g. profile/articles listing).
 */
export function extractArticleText(article) {
  if (!article || typeof article !== 'object') return '';

  const blocks = Array.isArray(article.content?.blocks) ? article.content.blocks : [];
  const entityMap = buildEntityMap(article.content?.entityMap);

  const chunks = [];
  let orderedIndex = 0;

  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const type = String(block.type || 'unstyled');
    const text = String(block.text || '').trim();

    if (type !== 'ordered-list-item') {
      orderedIndex = 0;
    }

    if (type === 'atomic') {
      const ranges = Array.isArray(block.entityRanges) ? block.entityRanges : [];
      for (const range of ranges) {
        const entity = entityMap.get(String(range?.key));
        const entityType = String(entity?.type || '').toUpperCase();
        const md = entity?.data?.markdown;
        if (entityType === 'MARKDOWN' && typeof md === 'string' && md.trim()) {
          chunks.push({ type: 'markdown', text: md.trim() });
        }
      }
      if (text) {
        chunks.push({ type: 'unstyled', text });
      }
      continue;
    }

    if (!text) continue;

    if (type === 'header-one') {
      chunks.push({ type, text: `# ${text}` });
    } else if (type === 'header-two') {
      chunks.push({ type, text: `## ${text}` });
    } else if (type === 'header-three') {
      chunks.push({ type, text: `### ${text}` });
    } else if (type === 'unordered-list-item') {
      chunks.push({ type, text: `- ${text}` });
    } else if (type === 'ordered-list-item') {
      orderedIndex += 1;
      chunks.push({ type, text: `${orderedIndex}. ${text}` });
    } else if (type === 'blockquote') {
      chunks.push({ type, text: `> ${text}` });
    } else if (type === 'code-block') {
      chunks.push({ type, text: `\`\`\`\n${text}\n\`\`\`` });
    } else {
      chunks.push({ type: 'unstyled', text });
    }
  }

  if (chunks.length > 0) {
    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      const cur = chunks[i];
      const prev = i > 0 ? chunks[i - 1] : null;
      const isList = cur.type === 'unordered-list-item' || cur.type === 'ordered-list-item';
      const prevSameList = prev && prev.type === cur.type && isList;
      if (i > 0) {
        out.push(prevSameList ? '\n' : '\n\n');
      }
      out.push(cur.text);
    }
    return out.join('').trim();
  }

  const preview = String(article.preview_text || article.previewText || '').trim();
  if (preview) return preview;

  return '';
}

function normalizeAuthorMini(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  return {
    screenName: String(a.screen_name || a.screenName || ''),
    name: String(a.name || ''),
    avatarUrl: String(a.avatar_url || a.avatarUrl || ''),
    followers: toNum(a.followers),
    following: toNum(a.following),
    tweets: toNum(a.statuses ?? a.tweets),
  };
}

function normalizeProfileUser(raw, fallbackHandle = '') {
  const u = raw && typeof raw === 'object' ? raw : {};
  let website = null;
  if (typeof u.website === 'string') {
    website = u.website || null;
  } else if (u.website && typeof u.website === 'object') {
    website = u.website.url || u.website.display_url || null;
  }
  return {
    screenName: String(u.screen_name || u.screenName || fallbackHandle),
    name: String(u.name || ''),
    description: String(u.description || ''),
    avatarUrl: String(u.avatar_url || u.avatarUrl || ''),
    bannerUrl: String(u.banner_url || u.bannerUrl || ''),
    followers: toNum(u.followers),
    following: toNum(u.following),
    tweets: toNum(u.statuses ?? u.tweets),
    likes: toNum(u.likes),
    joined: String(u.joined || ''),
    website,
    location: String(u.location || ''),
  };
}

function normalizeCursor(rawCursor) {
  if (!rawCursor || typeof rawCursor !== 'object') return null;
  const top = rawCursor.top ?? null;
  const bottom = rawCursor.bottom ?? null;
  if (top === null && bottom === null) return null;
  return { top, bottom };
}

export function normalizeStatus(raw, depth = 0) {
  if (!raw || typeof raw !== 'object') return null;

  const author = normalizeAuthorMini(raw.author);
  const article = raw.article && typeof raw.article === 'object' ? raw.article : null;
  const articleTitle = String(article?.title || '').trim();
  const articleText = extractArticleText(article);
  const isArticle = Boolean(article && (articleTitle || articleText || article.id));

  const rawTextStr = typeof raw.raw_text === 'string'
    ? raw.raw_text
    : String(raw.raw_text?.text ?? raw.text ?? '');

  const baseText = String(raw.text || '');
  let text = baseText;
  if (isArticle && isOnlyArticleLinkText(baseText)) {
    const combined = [articleTitle, articleText].filter(Boolean).join('\n\n').trim();
    if (combined) text = combined;
  }

  const likes = toNum(raw.likes);
  const bookmarks = toNum(raw.bookmarks);
  const bookmarkLikeRatio = likes > 0 ? Number((bookmarks / likes).toFixed(4)) : 0;

  const id = String(raw.id || '');
  const url = String(
    raw.url || (author.screenName && id ? `https://x.com/${author.screenName}/status/${id}` : '')
  );

  const createdAt = raw.created_at
    ? String(raw.created_at)
    : raw.created_timestamp
      ? new Date(Number(raw.created_timestamp) * 1000).toISOString()
      : '';

  const quote = raw.quote && typeof raw.quote === 'object' && depth < 2
    ? normalizeStatus(raw.quote, depth + 1)
    : null;

  return {
    id,
    url,
    text,
    rawText: rawTextStr,
    isArticle,
    articleTitle,
    articleText,
    author,
    views: toNum(raw.views),
    likes,
    bookmarks,
    replies: toNum(raw.replies),
    reposts: toNum(raw.reposts ?? raw.retweets),
    quotes: toNum(raw.quotes),
    bookmarkLikeRatio,
    createdAt,
    replyingTo: raw.replying_to ?? null,
    media: raw.media && typeof raw.media === 'object' ? raw.media : {},
    quote,
  };
}

function cacheFilePath(cacheDir, key) {
  const hash = crypto.createHash('sha1').update(key).digest('hex');
  return path.join(cacheDir, `${hash}.json`);
}

function readCache(key, { ttlMs = DEFAULT_TTL_MS, force = false, noDiskCache = false, cacheDir = DEFAULT_CACHE_DIR } = {}) {
  if (force || ttlMs <= 0) return null;
  const now = Date.now();

  const mem = memCache.get(key);
  if (mem && now - mem.ts < ttlMs) {
    return mem.data;
  }

  if (noDiskCache) return null;
  try {
    const file = cacheFilePath(cacheDir, key);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed.ts === 'number' && now - parsed.ts < ttlMs) {
      memCache.set(key, { ts: parsed.ts, data: parsed.data });
      return parsed.data;
    }
  } catch {
    // Ignore corrupted cache files
  }
  return null;
}

function writeCache(key, data, { noDiskCache = false, cacheDir = DEFAULT_CACHE_DIR } = {}) {
  const entry = { ts: Date.now(), data };
  memCache.set(key, entry);
  if (noDiskCache) return;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    const file = cacheFilePath(cacheDir, key);
    fs.writeFileSync(file, JSON.stringify(entry), 'utf8');
  } catch {
    // Never fail caller on disk cache write error
  }
}

export function clearFxCache(opts = {}) {
  memCache.clear();
  lastLiveHitAt = 0;
  if (opts?.disk || opts?.cacheDir) {
    const dir = opts.cacheDir || DEFAULT_CACHE_DIR;
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function waitForThrottleSlot(minIntervalMs) {
  if (!Number.isFinite(minIntervalMs) || minIntervalMs <= 0) return;
  const prev = throttleChain;
  let release;
  throttleChain = new Promise((r) => { release = r; });
  await prev;
  try {
    const now = Date.now();
    const waitMs = Math.max(0, lastLiveHitAt + minIntervalMs - now);
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    lastLiveHitAt = Date.now();
  } finally {
    release();
  }
}

async function fxGetJson(endpointPath, opts = {}) {
  const {
    force = false,
    ttlMs = DEFAULT_TTL_MS,
    noDiskCache = false,
    cacheDir = DEFAULT_CACHE_DIR,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
    fetchImpl = globalThis.fetch,
    userAgent = FX_USER_AGENT,
    apiBase = FX_API_BASE,
  } = opts || {};

  const fullUrl = `${String(apiBase).replace(/\/+$/, '')}${endpointPath}`;
  const cacheKey = `${fullUrl}`;

  const cachedData = readCache(cacheKey, { ttlMs, force, noDiskCache, cacheDir });
  if (cachedData !== null) {
    return { ok: true, statusCode: 200, cached: true, data: cachedData };
  }

  if (typeof fetchImpl !== 'function') {
    return { ok: false, statusCode: 0, cached: false, data: null, error: 'fetch implementation is not available' };
  }

  await waitForThrottleSlot(minIntervalMs);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);

  try {
    const res = await fetchImpl(fullUrl, {
      method: 'GET',
      headers: {
        'User-Agent': userAgent || FX_USER_AGENT,
        'Accept': 'application/json',
      },
      signal: controller.signal,
    });

    const statusCode = Number(res?.status || 0);
    const bodyText = typeof res?.text === 'function' ? await res.text() : '';
    let data = null;
    try {
      data = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      data = null;
    }

    if (!res?.ok) {
      const apiMsg = data?.message || data?.error || bodyText.slice(0, 160);
      return {
        ok: false,
        statusCode,
        cached: false,
        data,
        error: `FxTwitter HTTP ${statusCode}${apiMsg ? `: ${apiMsg}` : ''}`,
      };
    }

    if (data && typeof data.code === 'number' && data.code >= 400) {
      return {
        ok: false,
        statusCode: data.code,
        cached: false,
        data,
        error: `FxTwitter API code ${data.code}${data.message ? `: ${data.message}` : ''}`,
      };
    }

    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        statusCode,
        cached: false,
        data: null,
        error: 'FxTwitter returned empty or non-JSON response',
      };
    }

    writeCache(cacheKey, data, { noDiskCache, cacheDir });
    return { ok: true, statusCode: statusCode || 200, cached: false, data };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || /timeout|aborted/i.test(String(err?.message || ''));
    return {
      ok: false,
      statusCode: 0,
      cached: false,
      data: null,
      error: isAbort ? `FxTwitter request timed out after ${timeoutMs}ms` : `FxTwitter network error: ${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchStatusV2(statusId, opts = {}) {
  const id = resolveStatusId(statusId);
  if (!id) {
    return { ok: false, statusCode: 0, cached: false, status: null, raw: null, error: 'Invalid statusId or X URL' };
  }

  const res = await fxGetJson(`/2/status/${encodeURIComponent(id)}`, opts);
  if (!res.ok) {
    return { ok: false, statusCode: res.statusCode, cached: false, status: null, raw: res.data, error: res.error };
  }

  const rawStatus = res.data?.status || res.data?.tweet || null;
  if (!rawStatus) {
    return { ok: false, statusCode: res.statusCode, cached: res.cached, status: null, raw: res.data, error: 'Missing status payload in FxTwitter response' };
  }

  return {
    ok: true,
    statusCode: res.statusCode,
    cached: res.cached,
    status: normalizeStatus(rawStatus),
    raw: res.data,
  };
}

export async function fetchThreadV2(statusId, opts = {}) {
  const id = resolveStatusId(statusId);
  if (!id) {
    return { ok: false, statusCode: 0, cached: false, status: null, thread: [], fullText: '', author: null, raw: null, error: 'Invalid statusId or X URL' };
  }

  const res = await fxGetJson(`/2/thread/${encodeURIComponent(id)}`, opts);
  if (!res.ok) {
    return {
      ok: false,
      statusCode: res.statusCode,
      cached: false,
      status: null,
      thread: [],
      fullText: '',
      author: null,
      raw: res.data,
      error: res.error,
    };
  }

  const primary = res.data?.status ? normalizeStatus(res.data.status) : null;
  const rawList = Array.isArray(res.data?.thread) && res.data.thread.length > 0
    ? res.data.thread
    : res.data?.status
      ? [res.data.status]
      : [];
  const thread = rawList.map((item) => normalizeStatus(item)).filter(Boolean);
  const fullText = thread.map((item) => item.text).filter(Boolean).join('\n\n');
  const author = res.data?.author
    ? normalizeAuthorMini(res.data.author)
    : (primary?.author || thread[0]?.author || null);

  return {
    ok: true,
    statusCode: res.statusCode,
    cached: res.cached,
    status: primary || thread[0] || null,
    thread,
    fullText,
    author,
    raw: res.data,
  };
}

export async function fetchProfileV2(handle, opts = {}) {
  const clean = cleanHandle(handle);
  if (!clean) {
    return { ok: false, statusCode: 0, cached: false, user: null, raw: null, error: 'Invalid X handle' };
  }

  const res = await fxGetJson(`/2/profile/${encodeURIComponent(clean)}`, opts);
  if (!res.ok) {
    return { ok: false, statusCode: res.statusCode, cached: false, user: null, raw: res.data, error: res.error };
  }

  const rawUser = res.data?.user || res.data?.profile || null;
  if (!rawUser) {
    return { ok: false, statusCode: res.statusCode, cached: res.cached, user: null, raw: res.data, error: 'Missing user payload in FxTwitter profile response' };
  }

  return {
    ok: true,
    statusCode: res.statusCode,
    cached: res.cached,
    user: normalizeProfileUser(rawUser, clean),
    raw: res.data,
  };
}

async function fetchProfileCollectionV2(handle, collection, opts = {}) {
  const clean = cleanHandle(handle);
  if (!clean) {
    return { ok: false, statusCode: 0, cached: false, results: [], cursor: null, raw: null, error: 'Invalid X handle' };
  }

  const { cursor, limit, ...restOpts } = opts || {};
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', String(cursor));
  if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
    params.set('count', String(Math.floor(Number(limit))));
  }
  const qs = params.toString();
  const endpoint = `/2/profile/${encodeURIComponent(clean)}/${collection}${qs ? `?${qs}` : ''}`;

  const res = await fxGetJson(endpoint, restOpts);
  if (!res.ok) {
    return {
      ok: false,
      statusCode: res.statusCode,
      cached: false,
      results: [],
      cursor: null,
      raw: res.data,
      error: res.error,
    };
  }

  const rawResults = Array.isArray(res.data?.results) ? res.data.results : [];
  let results = rawResults.map((item) => normalizeStatus(item)).filter(Boolean);
  if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
    results = results.slice(0, Math.floor(Number(limit)));
  }

  return {
    ok: true,
    statusCode: res.statusCode,
    cached: res.cached,
    results,
    cursor: normalizeCursor(res.data?.cursor),
    raw: res.data,
  };
}

export async function fetchProfileStatusesV2(handle, opts = {}) {
  return fetchProfileCollectionV2(handle, 'statuses', opts);
}

export async function fetchProfileArticlesV2(handle, opts = {}) {
  return fetchProfileCollectionV2(handle, 'articles', opts);
}

export async function fetchTrendsV2(opts = {}) {
  const mergedOpts = { ttlMs: DEFAULT_TRENDS_TTL_MS, ...(opts || {}) };
  const res = await fxGetJson('/2/trends', mergedOpts);
  if (!res.ok) {
    return { ok: false, statusCode: res.statusCode, cached: false, trends: [], raw: res.data, error: res.error };
  }

  const rawTrends = Array.isArray(res.data?.trends) ? res.data.trends : [];
  const trends = rawTrends
    .filter((t) => t && typeof t === 'object' && t.name)
    .map((t) => {
      const name = String(t.name || '').trim();
      const query = String(t.query || name).trim();
      const domainContext = String(t.domainContext || t.domain_context || t.context || '').trim();
      const rawCount = t.tweetCount ?? t.tweet_count ?? t.tweets ?? null;
      const tweetCount = rawCount === null || rawCount === undefined || rawCount === ''
        ? null
        : (Number.isFinite(Number(rawCount)) ? Number(rawCount) : null);
      const url = String(t.url || (query ? `https://x.com/search?q=${encodeURIComponent(query)}` : ''));
      return { name, query, domainContext, tweetCount, url };
    });

  return {
    ok: true,
    statusCode: res.statusCode,
    cached: res.cached,
    trends,
    raw: res.data,
  };
}
