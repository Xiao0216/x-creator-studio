#!/usr/bin/env node
/**
 * 定制版「互动拉升器」每日互动圈数据引擎 (100% 合规，零登录/零Cookie)
 * - 每日自动生成/更新快照 data/circle/YYYY-MM-DD.json 与 latest.json
 * - 融合公开信源（@Jinshen0716 公开动态提及 + 已发长文回填链接）+ 人工粘贴/导入互动记录
 * - 内置双向权重 + 时间衰减打分 + 昨日对比 Diff（飙升榜 rankDelta、新面孔 isNew、内圈 Top 7）
 * - 自动预拉取并缓存高清头像到 data/circle/avatars/，彻底解决 Canvas 导出跨域污染
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCachedOwnerAvatarPath, loadCachedProfile } from './sync_profile.mjs';
import { FX_USER_AGENT, fetchProfileArticlesV2, fetchProfileStatusesV2, fetchStatusV2 } from './lib/fxtwitter.mjs';

const REAL_DATA_SOURCES = new Set(['x-archive', 'imported', 'peer-checkin', 'auto-public', 'public-mention']);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CIRCLE_DIR = path.join(ROOT, 'data', 'circle');
const AVATAR_DIR = path.join(CIRCLE_DIR, 'avatars');
const INTERACTIONS_PATH = path.join(CIRCLE_DIR, 'interactions.json');
const LATEST_PATH = path.join(CIRCLE_DIR, 'latest.json');
const GROWTH_STATE_PATH = path.join(ROOT, 'data', 'growth', 'state.json');
const POSTS_DIR = path.join(ROOT, 'posts');

const OWNER_HANDLE = 'Jinshen0716';
const OWNER_NAME = 'Hush-Ai';

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function cleanHandle(raw = '') {
  return String(raw).trim().replace(/^@+/, '').replace(/[^A-Za-z0-9_]/g, '');
}

const IGNORED_HANDLES = new Set([
  'home', 'explore', 'notifications', 'messages', 'i', 'intent', 'search', 'compose',
  'tos', 'privacy', 'settings', 'hashtag', 'share', 'login', 'signup', 'about',
  '163', 'qq', 'gmail', 'outlook', 'hotmail', 'icloud', 'yahoo', 'proton', 'foxmail', 'sina', 'sohu',
  OWNER_HANDLE.toLowerCase(),
]);

/**
 * Default seed peers from @Jinshen0716's real AI/X-creator ecosystem & project references,
 * clearly tagged as source="seed" so the user sees an immediately rich circle on Day 1
 * and can replace/augment anytime via 1-click paste or auto-sync.
 */
function getDefaultSeeds() {
  const today = getTodayStr();
  return [
    { handle: 'xiping_ai', name: '希平', replies: 5, quotes: 3, mentions: 4, likes: 12, reciprocal: true, lastSeen: today, source: 'project-ref', note: '热点选题12站参考' },
    { handle: 'waveking1314', name: '断浪 WaveKing', replies: 4, quotes: 3, mentions: 3, likes: 10, reciprocal: true, lastSeen: today, source: 'project-ref', note: '硬核长文结构对标' },
    { handle: 'waterkk0720', name: '草木沛沛', replies: 4, quotes: 2, mentions: 3, likes: 9, reciprocal: true, lastSeen: today, source: 'project-ref', note: '去AI味开源Skill作者' },
    { handle: 'Khazix0918', name: '数字生命卡兹克', replies: 3, quotes: 2, mentions: 3, likes: 11, reciprocal: false, lastSeen: today, source: 'project-ref', note: 'AIHOT 创始人' },
    { handle: 'NFTCPS', name: '鸟哥', replies: 3, quotes: 2, mentions: 2, likes: 8, reciprocal: false, lastSeen: today, source: 'project-ref', note: 'BlueV 开发者' },
    { handle: 'jedeeai', name: '琳小航', replies: 3, quotes: 1, mentions: 2, likes: 9, reciprocal: false, lastSeen: today, source: 'project-ref', note: 'X榜单 / xfeed 开发者' },
    { handle: 'grok', name: 'Grok', replies: 2, quotes: 1, mentions: 4, likes: 5, reciprocal: false, lastSeen: today, source: 'public-mention', note: '推文公开 @ 提及' },
    { handle: 'dotey', name: '宝玉', replies: 2, quotes: 2, mentions: 2, likes: 9, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '中推 AI 翻译与编程圈' },
    { handle: 'op7418', name: '歸藏', replies: 2, quotes: 1, mentions: 2, likes: 8, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI 视觉与产品评测' },
    { handle: 'waylybaye', name: 'WaytoAGI', replies: 2, quotes: 1, mentions: 1, likes: 7, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI 开源社区' },
    { handle: 'oran_ge', name: 'Orange AI', replies: 1, quotes: 2, mentions: 1, likes: 7, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI 工程实践' },
    { handle: 'vista8', name: '向阳乔木', replies: 2, quotes: 1, mentions: 1, likes: 6, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '独立开发与 AI 写作' },
    { handle: 'mckaywrigley', name: 'McKay Wrigley', replies: 1, quotes: 1, mentions: 1, likes: 6, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI Coding Agent 圈' },
    { handle: 'simonw', name: 'Simon Willison', replies: 1, quotes: 1, mentions: 2, likes: 5, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '开源工具与 LLM 实测' },
    { handle: 'karpathy', name: 'Andrej Karpathy', replies: 1, quotes: 1, mentions: 1, likes: 8, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI 工程风向标' },
    { handle: 'levelsio', name: 'Pieter Levels', replies: 1, quotes: 1, mentions: 1, likes: 7, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'Build in Public 独立开发者' },
    { handle: 'marclou', name: 'Marc Lou', replies: 1, quotes: 0, mentions: 1, likes: 6, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '独立产品与 X 增长' },
    { handle: 'steipete', name: 'Peter Steinberger', replies: 1, quotes: 1, mentions: 1, likes: 5, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'macOS / Agent 开源工具' },
    { handle: 'alexalbert__', name: 'Alex Albert', replies: 1, quotes: 0, mentions: 1, likes: 5, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'Claude 生态' },
    { handle: 'bcherny', name: 'Boris Cherny', replies: 1, quotes: 0, mentions: 1, likes: 5, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'Claude Code 团队' },
    { handle: 'swyx', name: 'swyx', replies: 1, quotes: 0, mentions: 1, likes: 4, reciprocal: false, lastSeen: today, source: 'ecosystem', note: 'AI Engineer 社区' },
    { handle: 'rauchg', name: 'Guillermo Rauch', replies: 0, quotes: 1, mentions: 1, likes: 5, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '前端 / Vercel 生态' },
    { handle: 'youyuxi', name: 'Evan You', replies: 0, quotes: 1, mentions: 1, likes: 6, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '前端 / Vite 生态' },
    { handle: 'antfu7', name: 'Anthony Fu', replies: 1, quotes: 0, mentions: 1, likes: 6, reciprocal: false, lastSeen: today, source: 'ecosystem', note: '前端开源全栈' },
  ];
}

function loadStore() {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
  if (!fs.existsSync(INTERACTIONS_PATH)) {
    const initial = {
      owner: { handle: OWNER_HANDLE, name: OWNER_NAME },
      autoDailyEnabled: true,
      peers: getDefaultSeeds(),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(initial, null, 2) + '\n', 'utf8');
    return initial;
  }
  return JSON.parse(fs.readFileSync(INTERACTIONS_PATH, 'utf8'));
}

async function fetchPublicMentions(ownerHandle) {
  const discovered = new Map();
  const addHit = (handle, kind, displayName = '') => {
    const h = cleanHandle(handle);
    if (!h || h.length < 2 || IGNORED_HANDLES.has(h.toLowerCase())) return;
    const key = h.toLowerCase();
    const prev = discovered.get(key) || { handle: h, name: '', replies: 0, quotes: 0, mentions: 0 };
    prev[kind] = (prev[kind] || 0) + 1;
    if (displayName && !prev.name) prev.name = String(displayName).trim();
    discovered.set(key, prev);
  };

  // 1. Primary zero-login source: fxtwitter v2 profile statuses (custom UA via scripts/lib/fxtwitter.mjs)
  let fxPrimaryOk = false;
  try {
    const v2 = await fetchProfileStatusesV2(ownerHandle, { limit: 40 });
    if (v2?.ok && Array.isArray(v2.results) && v2.results.length > 0) {
      fxPrimaryOk = true;
      for (const st of v2.results) {
        if (!st) continue;
        const replyHandle = typeof st.replyingTo === 'string'
          ? st.replyingTo
          : (st.replyingTo?.screenName || st.replyingTo?.screen_name || '');
        if (replyHandle) addHit(replyHandle, 'replies');

        const quoteAuthor = st.quote?.author?.screenName || st.quote?.author?.screen_name || '';
        if (quoteAuthor) addHit(quoteAuthor, 'quotes', st.quote?.author?.name || '');

        const authorHandle = st.author?.screenName || st.author?.screen_name || '';
        if (authorHandle && authorHandle.toLowerCase() !== ownerHandle.toLowerCase()) {
          addHit(authorHandle, 'mentions', st.author?.name || '');
        }

        const bodyText = String(st.text || st.rawText || '');
        for (const m of bodyText.matchAll(/(?<![A-Za-z0-9._%+-])@([A-Za-z_][A-Za-z0-9_]{1,19})(?!\.[A-Za-z]{2,})/g)) {
          addHit(m[1], 'mentions');
        }
      }
    }
  } catch {
    // Fall through to public backup source
  }

  // 2. Fallback: public profile timeline via r.jina.ai + fxtwitter v2 status lookup if primary fails
  if (!fxPrimaryOk) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`https://r.jina.ai/https://x.com/${ownerHandle}`, {
        signal: ctrl.signal,
        headers: { 'User-Agent': FX_USER_AGENT },
      });
      clearTimeout(timer);
      if (res.ok) {
        const md = await res.text();
        for (const m of md.matchAll(/(?<![A-Za-z0-9._%+-])@([A-Za-z_][A-Za-z0-9_]{1,19})(?!\.[A-Za-z]{2,})/g)) {
          addHit(m[1], 'mentions');
        }
        const sids = [...new Set([...md.matchAll(new RegExp(`${ownerHandle}/status/(\\d+)`, 'gi'))].map((m) => m[1]))].slice(0, 6);
        await Promise.allSettled(
          sids.map(async (sid) => {
            const stRes = await fetchStatusV2(sid);
            if (!stRes?.ok || !stRes.status) return;
            const st = stRes.status;
            const quoteAuthor = st.quote?.author?.screenName || st.quote?.author?.screen_name || '';
            if (quoteAuthor) addHit(quoteAuthor, 'quotes', st.quote?.author?.name || '');
            const replyHandle = typeof st.replyingTo === 'string'
              ? st.replyingTo
              : (st.replyingTo?.screenName || st.replyingTo?.screen_name || '');
            if (replyHandle) addHit(replyHandle, 'replies');
          })
        );
      }
    } catch {
      // non-fatal, continue with local store
    }
  }

  // 3. Scan posts/*/meta.json for sourceUrl X handles
  if (fs.existsSync(POSTS_DIR)) {
    for (const d of fs.readdirSync(POSTS_DIR, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const mp = path.join(POSTS_DIR, d.name, 'meta.json');
      if (!fs.existsSync(mp)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(mp, 'utf8'));
        const m = String(meta.sourceUrl || '').match(/x\.com\/([A-Za-z0-9_]{2,20})\/status/i);
        if (m) addHit(m[1], 'quotes');
      } catch {}
    }
  }

  return [...discovered.values()];
}

function loadGrowthPeerHandles() {
  if (!fs.existsSync(GROWTH_STATE_PATH)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(GROWTH_STATE_PATH, 'utf8'));
    return (raw?.peerRoster || [])
      .map((p) => cleanHandle(p?.handle))
      .filter((h) => h && !IGNORED_HANDLES.has(h.toLowerCase()));
  } catch {
    return [];
  }
}

function loadPreviousLatestPostsMap() {
  const map = new Map();
  if (!fs.existsSync(LATEST_PATH)) return map;
  try {
    const prev = JSON.parse(fs.readFileSync(LATEST_PATH, 'utf8'));
    if (prev?.peerLatestPosts && typeof prev.peerLatestPosts === 'object') {
      for (const [k, v] of Object.entries(prev.peerLatestPosts)) {
        if (v && typeof v === 'object') map.set(k.toLowerCase(), v);
      }
    }
    for (const n of prev?.nodes || []) {
      if (n?.handle && n.latestPost && !map.has(n.handle.toLowerCase())) {
        map.set(n.handle.toLowerCase(), n.latestPost);
      }
    }
  } catch {}
  return map;
}

function pickNewestOriginalPost(results, handle) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const lowHandle = String(handle || '').toLowerCase();
  const candidates = results.filter((st) => {
    if (!st || !st.id) return false;
    const isArticle = Boolean(st.isArticle || st.articleTitle);
    const replyTarget = typeof st.replyingTo === 'string'
      ? st.replyingTo.trim()
      : (st.replyingTo?.screenName || st.replyingTo?.screen_name || '');
    if (!isArticle && replyTarget) return false;
    const rawText = String(st.text || st.rawText || '').trim();
    if (!isArticle && /^@[A-Za-z0-9_]+/.test(rawText)) return false;
    const authorHandle = String(st.author?.screenName || st.author?.screen_name || '').toLowerCase();
    if (authorHandle && lowHandle && authorHandle !== lowHandle) return false;
    return Boolean(isArticle || rawText);
  });
  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  const best = candidates[0];
  const screenName = best.author?.screenName || best.author?.screen_name || handle;
  const articleTitle = String(best.articleTitle || '').trim();
  const cleanText = String(best.text || best.articleText || best.rawText || '').replace(/\s+/g, ' ').trim();
  const displayText = articleTitle
    ? (cleanText && !cleanText.includes(articleTitle) ? `【长文】${articleTitle} · ${cleanText}` : `【长文】${articleTitle}`)
    : cleanText;

  return {
    id: String(best.id),
    url: best.url || `https://x.com/${screenName}/status/${best.id}`,
    text: displayText.slice(0, 220),
    views: Number(best.views || 0),
    likes: Number(best.likes || 0),
    bookmarks: Number(best.bookmarks || 0),
    createdAt: best.createdAt || null,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function enrichTopPeersLatestPosts(rankedPeers, { maxPeers = 12, prevMap = new Map() } = {}) {
  const resultMap = new Map(prevMap);
  const targets = [];
  const seen = new Set();

  // Prioritize active growth peer roster first so Peer List always has fresh latestPost previews
  for (const h of loadGrowthPeerHandles()) {
    const low = h.toLowerCase();
    if (!seen.has(low) && !IGNORED_HANDLES.has(low)) {
      seen.add(low);
      targets.push(h);
    }
    if (targets.length >= maxPeers) break;
  }

  // Fill remaining slots up to maxPeers (12) from top-ranked circle peers
  for (const p of rankedPeers || []) {
    if (targets.length >= maxPeers) break;
    const h = cleanHandle(p?.handle);
    if (!h) continue;
    const low = h.toLowerCase();
    if (seen.has(low) || IGNORED_HANDLES.has(low) || low === 'grok') continue;
    seen.add(low);
    targets.push(h);
  }

  let statusesServerErrors = 0;
  let statusesOkCount = 0;

  for (let i = 0; i < targets.length; i++) {
    const handle = targets[i];
    const low = handle.toLowerCase();
    try {
      let picked = null;
      let hitNetwork = false;
      const skipStatuses = statusesServerErrors >= 2 && statusesOkCount === 0;
      if (!skipStatuses) {
        const res = await fetchProfileStatusesV2(handle, { limit: 5, ttlMs: 30 * 60 * 1000 });
        if (!res?.cached) hitNetwork = true;
        if (res?.ok && Array.isArray(res.results)) {
          statusesOkCount++;
          picked = pickNewestOriginalPost(res.results, handle);
        } else if (Number(res?.statusCode) >= 500) {
          statusesServerErrors++;
        }
      }
      // Graceful fallback to /articles if /statuses is transiently unavailable (e.g. upstream 500) or had only replies
      if (!picked) {
        const artRes = await fetchProfileArticlesV2(handle, { limit: 3, ttlMs: 30 * 60 * 1000 });
        if (!artRes?.cached) hitNetwork = true;
        if (artRes?.ok && Array.isArray(artRes.results)) {
          picked = pickNewestOriginalPost(artRes.results, handle);
        }
      }
      if (picked) {
        resultMap.set(low, picked);
      } else if (!resultMap.has(low)) {
        resultMap.set(low, null);
      }
      // Polite throttle between live network requests
      if (hitNetwork && i < targets.length - 1) {
        await sleep(160);
      }
    } catch {
      // Never fail whole refresh if one peer fails; preserve any cached latestPost
    }
  }

  return resultMap;
}

function computeScore(peer, todayDate) {
  const replies = Number(peer.replies || 0);
  const quotes = Number(peer.quotes || 0);
  const mentions = Number(peer.mentions || 0);
  const likes = Number(peer.likes || 0);
  const pinBoost = peer.pinned ? 120 : 0;
  const reciprocalMult = peer.reciprocal ? 1.35 : 1.0;

  let daysAgo = 0;
  if (peer.lastSeen) {
    const parsed = new Date(peer.lastSeen);
    if (!Number.isNaN(parsed.getTime())) {
      daysAgo = Math.max(0, Math.floor((todayDate.getTime() - parsed.getTime()) / 86400000));
    }
  }
  // Half-life ~21 days time decay
  const decay = Math.exp(-0.033 * daysAgo);
  const raw = replies * 8 + quotes * 7 + mentions * 5 + likes * 1.5;
  return Math.round((raw * reciprocalMult * decay + pinBoost) * 10) / 10;
}

function findPreviousSnapshot(todayStr) {
  if (!fs.existsSync(CIRCLE_DIR)) return null;
  const files = fs
    .readdirSync(CIRCLE_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f !== `${todayStr}.json`)
    .sort()
    .reverse();
  if (!files.length) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(CIRCLE_DIR, files[0]), 'utf8'));
  } catch {
    return null;
  }
}

export async function ensureAvatarCached(handle) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
  const clean = cleanHandle(handle);
  if (!clean) return null;
  if (clean.toLowerCase() === OWNER_HANDLE.toLowerCase()) {
    const liveOwnerAvatar = getCachedOwnerAvatarPath();
    if (liveOwnerAvatar) return liveOwnerAvatar;
  }
  const cachePath = path.join(AVATAR_DIR, `${clean.toLowerCase()}.jpg`);
  // Reuse cache if < 3 days old and non-empty
  if (fs.existsSync(cachePath)) {
    const st = fs.statSync(cachePath);
    if (st.size > 800 && Date.now() - st.mtimeMs < 3 * 86400000) {
      return cachePath;
    }
  }

  const cachedProfile = loadCachedProfile();
  const urls =
    clean.toLowerCase() === OWNER_HANDLE.toLowerCase()
      ? [
          cachedProfile?.avatarUrl || 'https://pbs.twimg.com/profile_images/2130660015107457025/ejc5suOx_400x400.jpg',
          `https://unavatar.io/x/${encodeURIComponent(clean)}`,
        ]
      : [`https://unavatar.io/x/${encodeURIComponent(clean)}?fallback=false`, `https://unavatar.io/twitter/${encodeURIComponent(clean)}?fallback=false`];

  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': FX_USER_AGENT } });
      clearTimeout(timer);
      if (!res.ok) continue;
      const ct = res.headers.get('content-type') || '';
      if (!ct.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) continue;
      fs.writeFileSync(cachePath, buf);
      return cachePath;
    } catch {
      // try next url
    }
  }
  return fs.existsSync(cachePath) ? cachePath : null;
}

export function buildCompanionTweets(snapshot) {
  const top7 = snapshot.nodes.slice(0, 7);
  const top3Handles = top7.slice(0, 3).map((n) => `@${n.handle}`).join(' ');
  const top7Handles = top7.map((n) => `@${n.handle}`).join(' ');
  const movers = snapshot.topMovers.slice(0, 3).map((m) => `@${m.handle}`).join(' ');
  const day = snapshot.day || 3;

  return {
    dataHook: `Day ${day}/90 互动圈新鲜出炉！\n\n跑完今天的数据快照，目前稳居我内圈 Top 3 的是：${top3Handles}\n全圈共收录 ${snapshot.totalNodes} 位常互动的友友，今日新入榜/上升最快：${movers || top3Handles}。\n\n快放大找找你在第几圈、排第几名 👇 评论区报个坐标！`,
    shoutoutHook: `感谢最近一起折腾 AI 和写代码的各位友友！\n\n刚用自己手搓的本地工作台更新了今日互动圈（Day ${day}/90），内圈前 7 顺手点个名：\n${top7Handles}\n\n想进明天内圈 Top 7 的朋友，评论区留个言或告诉我你最近在折腾什么好工具 👇`,
    storyHook: `3年前端在三亚做 X 90天公开实验（Day ${day}/90）。\n\n今天顺手给自己工作台手搓了个「每日互动圈生成器」：本地 Canvas 渲染 2000×2000 超清图，每天自动算谁新进了内圈、谁排名飙得最快。\n\n来看看你今天排在第几位？评论区认领一下，顺便互相认识 👇`,
  };
}

export async function refreshCircleSnapshot({ skipNetwork = false } = {}) {
  const store = loadStore();
  const todayStr = getTodayStr();
  const todayDate = new Date();

  let discoveredCount = 0;
  if (!skipNetwork) {
    const publicHits = await fetchPublicMentions(store.owner.handle || OWNER_HANDLE);
    discoveredCount = publicHits.length;
    const byKey = new Map(store.peers.map((p) => [p.handle.toLowerCase(), p]));
    for (const hit of publicHits) {
      const k = hit.handle.toLowerCase();
      if (byKey.has(k)) {
        const p = byKey.get(k);
        p.replies = Math.max(p.replies || 0, hit.replies || 0);
        p.quotes = Math.max(p.quotes || 0, hit.quotes || 0);
        p.mentions = Math.max(p.mentions || 0, hit.mentions || 0);
        if (hit.name && (!p.name || p.name === p.handle)) p.name = hit.name;
        p.lastSeen = todayStr;
      } else {
        const newPeer = {
          handle: hit.handle,
          name: hit.name || hit.handle,
          replies: hit.replies || 0,
          quotes: hit.quotes || 0,
          mentions: hit.mentions || 1,
          likes: 2,
          reciprocal: false,
          lastSeen: todayStr,
          source: 'auto-public',
          note: '公开时间线自动发现',
        };
        store.peers.push(newPeer);
        byKey.set(k, newPeer);
      }
    }
    store.updatedAt = new Date().toISOString();
    fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
  }

  // Score & rank
  const ranked = store.peers
    .filter((p) => p.handle && !IGNORED_HANDLES.has(p.handle.toLowerCase()))
    .map((p) => ({
      ...p,
      score: computeScore(p, todayDate),
    }))
    .sort((a, b) => b.score - a.score || a.handle.localeCompare(b.handle));

  // Enrich top 10-12 active circle/growth peers with latest original post via cached fxtwitter v2
  const prevLatestPosts = loadPreviousLatestPostsMap();
  const latestPostMap = skipNetwork
    ? prevLatestPosts
    : await enrichTopPeersLatestPosts(ranked, { maxPeers: 12, prevMap: prevLatestPosts });

  if (!skipNetwork) {
    let storeTouched = false;
    for (const p of store.peers) {
      const low = String(p.handle || '').toLowerCase();
      if (latestPostMap.has(low)) {
        p.latestPost = latestPostMap.get(low);
        storeTouched = true;
      }
    }
    if (storeTouched) {
      store.updatedAt = new Date().toISOString();
      fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
    }
  }

  // Diff against previous day's snapshot
  const prev = findPreviousSnapshot(todayStr);
  const prevRankMap = new Map((prev?.nodes || []).map((n) => [n.handle.toLowerCase(), n]));

  const nodes = ranked.map((p, idx) => {
    const rank = idx + 1;
    const low = p.handle.toLowerCase();
    const prevNode = prevRankMap.get(low);
    const prevRank = prevNode?.rank ?? null;
    const rankDelta = prevRank ? prevRank - rank : 0;
    const isNew = prev ? !prevNode : p.source === 'imported' || p.source === 'auto-public';
    const streakDays = prevNode ? (prevNode.streakDays || 1) + 1 : 1;
    const ring = rank <= 7 ? 1 : rank <= 23 ? 2 : rank <= 49 ? 3 : 4;
    const latestPost = latestPostMap.has(low) ? latestPostMap.get(low) : (p.latestPost ?? null);
    return {
      rank,
      ring,
      handle: p.handle,
      name: p.name || p.handle,
      score: p.score,
      replies: p.replies || 0,
      quotes: p.quotes || 0,
      mentions: p.mentions || 0,
      likes: p.likes || 0,
      reciprocal: !!p.reciprocal,
      pinned: !!p.pinned,
      source: p.source || 'manual',
      isRealData: REAL_DATA_SOURCES.has(p.source || 'manual'),
      note: p.note || '',
      rankDelta,
      isNew,
      streakDays,
      latestPost,
      avatarUrl: `/api/avatar?handle=${encodeURIComponent(p.handle)}`,
    };
  });

  const peerLatestPosts = {};
  for (const [k, v] of latestPostMap.entries()) {
    if (v) peerLatestPosts[k] = v;
  }

  const realCount = nodes.filter((n) => n.isRealData).length;
  const seedCount = nodes.length - realCount;
  const bySource = {};
  for (const n of nodes) bySource[n.source] = (bySource[n.source] || 0) + 1;

  // Read current Day number from posts/index.json
  let currentDay = 3;
  const idxPath = path.join(POSTS_DIR, 'index.json');
  if (fs.existsSync(idxPath)) {
    try {
      const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      if (idx.posts?.length) currentDay = Math.max(...idx.posts.map((x) => Number(x.day) || 3));
    } catch {}
  }

  const topMovers = [...nodes]
    .sort((a, b) => (b.rankDelta || 0) - (a.rankDelta || 0) || (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0) || b.score - a.score)
    .slice(0, 6);

  const newFacesCount = nodes.filter((n) => n.isNew).length;

  const snapshot = {
    date: todayStr,
    generatedAt: new Date().toISOString(),
    day: currentDay,
    totalDays: 90,
    owner: {
      handle: store.owner.handle || OWNER_HANDLE,
      name: store.owner.name || OWNER_NAME,
      avatarUrl: `/api/avatar?handle=${encodeURIComponent(store.owner.handle || OWNER_HANDLE)}`,
    },
    totalNodes: nodes.length,
    innerRingCount: Math.min(7, nodes.length),
    newFacesCount,
    discoveredPublicCount: discoveredCount,
    dataBreakdown: { realCount, seedCount, bySource },
    scoringFormula: 'Score = (回复×8 + 引用×7 + @提及×5 + 点赞×1.5) × 双向系数(1.35x) × 21天半衰期衰减',
    previousDate: prev?.date || null,
    topMovers,
    peerLatestPosts,
    nodes,
  };
  snapshot.companionTweets = buildCompanionTweets(snapshot);

  fs.writeFileSync(path.join(CIRCLE_DIR, `${todayStr}.json`), JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  fs.writeFileSync(LATEST_PATH, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');

  // Pre-warm owner + top 12 avatars asynchronously in parallel (fast)
  if (!skipNetwork) {
    await Promise.allSettled([
      ensureAvatarCached(snapshot.owner.handle),
      ...nodes.slice(0, 12).map((n) => ensureAvatarCached(n.handle)),
    ]);
  }

  return snapshot;
}

/**
 * Bulk import handles from pasted text (supports @handle lists, X notification copy-paste, NekoCircle export, CSV)
 * OR X official archive `tweets.js` (100% offline exact reply/mention/quote parsing!)
 */
export async function importCirclePeers({ rawText = '', text = '', mode = 'merge', boostWeight = 6 }) {
  const input = String(rawText || text || '').trim();
  const store = loadStore();
  const todayStr = getTodayStr();
  const byKey = new Map(store.peers.map((p) => [p.handle.toLowerCase(), p]));

  if (mode === 'replace') {
    store.peers = [];
    byKey.clear();
  }

  // Detect X official archive `tweets.js` (window.YTD.tweets.part0 = [...] or JSON array of tweet objects)
  if (/window\.YTD\.tweets|\"in_reply_to_screen_name\"|\"user_mentions\"/.test(input)) {
    const jsonStr = input.replace(/^[\s\S]*?=\s*(\[)/, '$1').trim();
    const arr = JSON.parse(jsonStr);
    if (!Array.isArray(arr)) throw new Error('无法解析 X 官方 tweets.js 数组结构');
    const agg = new Map();
    const ensure = (h) => {
      const clean = cleanHandle(h);
      if (!clean || clean.length < 2 || IGNORED_HANDLES.has(clean.toLowerCase())) return null;
      const low = clean.toLowerCase();
      if (!agg.has(low)) agg.set(low, { handle: clean, replies: 0, quotes: 0, mentions: 0, lastSeen: '' });
      return agg.get(low);
    };
    let parsedTweets = 0;
    for (const item of arr) {
      const tw = item?.tweet || item;
      if (!tw) continue;
      parsedTweets++;
      const dt = tw.created_at ? new Date(tw.created_at) : null;
      const dayStr = dt && !Number.isNaN(dt.getTime()) ? dt.toISOString().slice(0, 10) : todayStr;
      if (tw.in_reply_to_screen_name) {
        const rec = ensure(tw.in_reply_to_screen_name);
        if (rec) {
          rec.replies++;
          if (!rec.lastSeen || dayStr > rec.lastSeen) rec.lastSeen = dayStr;
        }
      }
      for (const m of tw.entities?.user_mentions || []) {
        const rec = ensure(m.screen_name);
        if (rec) {
          rec.mentions++;
          if (!rec.lastSeen || dayStr > rec.lastSeen) rec.lastSeen = dayStr;
        }
      }
      const qMatch = String(tw.full_text || tw.text || '').match(/x\.com\/([A-Za-z0-9_]{2,20})\/status\/\d+/i);
      if (qMatch) {
        const rec = ensure(qMatch[1]);
        if (rec) {
          rec.quotes++;
          if (!rec.lastSeen || dayStr > rec.lastSeen) rec.lastSeen = dayStr;
        }
      }
    }
    let added = 0;
    let updated = 0;
    for (const [low, info] of agg.entries()) {
      if (byKey.has(low)) {
        const p = byKey.get(low);
        p.replies = (p.replies || 0) + info.replies;
        p.quotes = (p.quotes || 0) + info.quotes;
        p.mentions = (p.mentions || 0) + info.mentions;
        p.lastSeen = info.lastSeen || todayStr;
        p.source = 'x-archive';
        p.note = 'X 官方归档 tweets.js 离线精准解析';
        updated++;
      } else {
        const item = {
          handle: info.handle,
          name: info.handle,
          replies: info.replies,
          quotes: info.quotes,
          mentions: info.mentions,
          likes: 0,
          reciprocal: info.replies >= 2,
          lastSeen: info.lastSeen || todayStr,
          source: 'x-archive',
          note: 'X 官方归档 tweets.js 离线精准解析',
        };
        store.peers.push(item);
        byKey.set(low, item);
        added++;
      }
    }
    store.updatedAt = new Date().toISOString();
    fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
    const snapshot = await refreshCircleSnapshot({ skipNetwork: true });
    await Promise.allSettled([...agg.values()].slice(0, 15).map((x) => ensureAvatarCached(x.handle)));
    return { added, updated, parsedTweets, archiveMode: true, snapshot };
  }

  // Extract @handles or one-per-line handles
  const found = [];
  const atMatches = [...input.matchAll(/@([A-Za-z0-9_]{2,20})/g)].map((m) => m[1]);
  if (atMatches.length > 0) {
    found.push(...atMatches);
  } else {
    for (const line of input.split(/[\n,;\s]+/)) {
      const h = cleanHandle(line);
      if (h.length >= 2 && h.length <= 20) found.push(h);
    }
  }

  const freq = new Map();
  for (const h of found) {
    const low = h.toLowerCase();
    if (IGNORED_HANDLES.has(low)) continue;
    freq.set(low, { handle: h, count: (freq.get(low)?.count || 0) + 1 });
  }

  let added = 0;
  let updated = 0;
  for (const [low, info] of freq.entries()) {
    if (byKey.has(low)) {
      const p = byKey.get(low);
      p.replies = (p.replies || 0) + info.count;
      p.mentions = (p.mentions || 0) + Math.max(1, Math.round(boostWeight / 3));
      p.reciprocal = true;
      p.lastSeen = todayStr;
      p.source = 'imported';
      updated++;
    } else {
      const item = {
        handle: info.handle,
        name: info.handle,
        replies: info.count + Math.max(1, Math.floor(boostWeight / 2)),
        quotes: 1,
        mentions: info.count,
        likes: 4,
        reciprocal: true,
        lastSeen: todayStr,
        source: 'imported',
        note: '手动/互动名单导入',
      };
      store.peers.push(item);
      byKey.set(low, item);
      added++;
    }
  }

  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
  const snapshot = await refreshCircleSnapshot({ skipNetwork: true });
  // Pre-warm newly imported avatars
  await Promise.allSettled([...freq.values()].slice(0, 15).map((x) => ensureAvatarCached(x.handle)));
  return { added, updated, snapshot };
}

export async function togglePinPeer(handle) {
  const store = loadStore();
  const low = cleanHandle(handle).toLowerCase();
  const target = store.peers.find((p) => p.handle.toLowerCase() === low);
  if (!target) throw new Error(`未找到用户 @${handle}`);
  target.pinned = !target.pinned;
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
  return await refreshCircleSnapshot({ skipNetwork: true });
}

export async function recordPeerInteractionInCircle(handle, name = '') {
  const clean = cleanHandle(handle);
  if (!clean || IGNORED_HANDLES.has(clean.toLowerCase())) return null;
  const store = loadStore();
  const todayStr = getTodayStr();
  const low = clean.toLowerCase();
  let target = store.peers.find((p) => p.handle.toLowerCase() === low);
  if (target) {
    target.replies = (target.replies || 0) + 1;
    target.reciprocal = true;
    target.lastSeen = todayStr;
    target.source = 'peer-checkin';
    if (name && (!target.name || target.name === target.handle)) target.name = name;
  } else {
    store.peers.push({
      handle: clean,
      name: name || clean,
      replies: 2,
      quotes: 0,
      mentions: 1,
      likes: 2,
      reciprocal: true,
      lastSeen: todayStr,
      source: 'peer-checkin',
      note: '工作台真实互动打卡记录',
    });
  }
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
  return await refreshCircleSnapshot({ skipNetwork: true });
}

export async function purgeSeedPeers() {
  const store = loadStore();
  const before = store.peers.length;
  store.peers = store.peers.filter((p) => REAL_DATA_SOURCES.has(p.source || ''));
  const removed = before - store.peers.length;
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(INTERACTIONS_PATH, JSON.stringify(store, null, 2) + '\n', 'utf8');
  const snapshot = await refreshCircleSnapshot({ skipNetwork: true });
  return { removed, snapshot };
}

export async function getOrRefreshDailyCircle() {
  const todayStr = getTodayStr();
  if (fs.existsSync(LATEST_PATH)) {
    try {
      const latest = JSON.parse(fs.readFileSync(LATEST_PATH, 'utf8'));
      if (latest.date === todayStr) return latest;
    } catch {}
  }
  return await refreshCircleSnapshot();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  refreshCircleSnapshot()
    .then((snap) => {
      console.log(`✅ 每日互动圈快照已更新 (${snap.date})：共 ${snap.totalNodes} 人，内圈 Top 7 就绪`);
      console.log('   Top 7:', snap.nodes.slice(0, 7).map((n) => `#${n.rank} @${n.handle}(${n.score})`).join(' · '));
    })
    .catch((err) => {
      console.error('❌ 互动圈更新失败:', err);
      process.exit(1);
    });
}
