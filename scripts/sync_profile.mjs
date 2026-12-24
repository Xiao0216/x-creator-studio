#!/usr/bin/env node
/**
 * X 公开主页实时同步引擎（100% 合规，免登录 / 零 Cookie / 零封号风险）
 * - 通过 scripts/lib/fxtwitter.mjs (fetchProfileV2, 自定义 UA) 实时拉取 @Jinshen0716 的 Bio、头像、Banner、粉丝数、关注数、推文数、点赞数
 * - 自动在本地缓存高清头像与 Banner（data/profile/avatar.jpg, banner.jpg）
 * - 自动按北京时间每日留存快照到 data/profile/history.json，计算每日涨粉增量与新发推文检测
 * - 同步把最新粉丝数与线上实时 Bio 联动给运营焚诀清单（growth_state.mjs）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FX_USER_AGENT, fetchProfileV2 } from './lib/fxtwitter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROFILE_DIR = path.join(ROOT, 'data', 'profile');
const CIRCLE_AVATAR_DIR = path.join(ROOT, 'data', 'circle', 'avatars');
const LATEST_PATH = path.join(PROFILE_DIR, 'latest.json');
const HISTORY_PATH = path.join(PROFILE_DIR, 'history.json');

const DEFAULT_HANDLE = 'Jinshen0716';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 分钟自动静默刷新防抖

function getBeijingDateStr() {
  const now = new Date();
  const bj = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 8 * 3600000);
  return `${bj.getFullYear()}-${String(bj.getMonth() + 1).padStart(2, '0')}-${String(bj.getDate()).padStart(2, '0')}`;
}

async function downloadImage(url, destPath) {
  if (!url) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': FX_USER_AGENT },
    });
    clearTimeout(timer);
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) return false;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
    return true;
  } catch {
    return false;
  }
}

export function loadCachedProfile() {
  if (!fs.existsSync(LATEST_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(LATEST_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function loadProfileHistory() {
  if (!fs.existsSync(HISTORY_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function getCachedBannerPath() {
  const p = path.join(PROFILE_DIR, 'banner.jpg');
  return fs.existsSync(p) ? p : null;
}

export function getCachedOwnerAvatarPath() {
  const p = path.join(PROFILE_DIR, 'avatar.jpg');
  return fs.existsSync(p) ? p : null;
}

export async function syncLiveProfile(handle = DEFAULT_HANDLE, { force = false } = {}) {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const cleanHandle = String(handle || DEFAULT_HANDLE).replace(/^@+/, '').trim() || DEFAULT_HANDLE;

  const cached = loadCachedProfile();
  if (!force && cached && cached.screenName?.toLowerCase() === cleanHandle.toLowerCase() && cached.syncedAt) {
    const ageMs = Date.now() - new Date(cached.syncedAt).getTime();
    if (ageMs >= 0 && ageMs < CACHE_TTL_MS) {
      return { ...cached, fromCache: true };
    }
  }

  let user = null;
  let rawUser = null;
  const source = 'fxtwitter';
  try {
    const res = await fetchProfileV2(cleanHandle, { force, ttlMs: CACHE_TTL_MS });
    if (!res || !res.ok || !res.user) {
      throw new Error(res?.error || `fxtwitter HTTP ${res?.statusCode || 'unknown'}`);
    }
    user = res.user;
    rawUser = res.raw?.user || res.raw || null;
  } catch (err) {
    if (cached) {
      return { ...cached, fromCache: true, syncError: err.message };
    }
    throw new Error(`实时拉取 @${cleanHandle} 主页失败: ${err.message}`);
  }

  if (!user) {
    if (cached) return { ...cached, fromCache: true, syncError: '接口未返回用户字段' };
    throw new Error(`未找到 X 账号 @${cleanHandle}`);
  }

  const rawAvatarUrl = String(user.avatarUrl || user.avatar_url || rawUser?.avatar_url || '');
  const rawBannerUrl = String(user.bannerUrl || user.banner_url || rawUser?.banner_url || '');
  const avatarHd = rawAvatarUrl.replace('_normal.', '_400x400.');
  const bannerHd = rawBannerUrl
    ? rawBannerUrl.endsWith('/1500x500')
      ? rawBannerUrl
      : `${rawBannerUrl}/1500x500`
    : '';

  const [avatarOk, bannerOk] = await Promise.all([
    downloadImage(avatarHd, path.join(PROFILE_DIR, 'avatar.jpg')),
    downloadImage(bannerHd || rawBannerUrl, path.join(PROFILE_DIR, 'banner.jpg')),
  ]);
  // Also refresh circle avatar cache for the owner so Circle Canvas immediately gets updated avatar
  if (avatarOk) {
    try {
      fs.mkdirSync(CIRCLE_AVATAR_DIR, { recursive: true });
      fs.copyFileSync(
        path.join(PROFILE_DIR, 'avatar.jpg'),
        path.join(CIRCLE_AVATAR_DIR, `${cleanHandle.toLowerCase()}.jpg`)
      );
    } catch {}
  }

  const today = getBeijingDateStr();
  const history = loadProfileHistory();
  const prevDay = [...history].reverse().find((h) => h.date !== today) || null;
  const prevTweets = cached?.tweets ?? null;

  const entry = {
    date: today,
    followers: Number(user.followers ?? rawUser?.followers ?? 0),
    following: Number(user.following ?? rawUser?.following ?? 0),
    tweets: Number(user.tweets ?? rawUser?.tweets ?? 0),
    likes: Number(user.likes ?? rawUser?.likes ?? 0),
    mediaCount: Number(user.mediaCount ?? user.media_count ?? rawUser?.media_count ?? 0),
    updatedAt: new Date().toISOString(),
  };
  const nextHistory = [...history.filter((h) => h.date !== today), entry].slice(-90);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(nextHistory, null, 2) + '\n', 'utf8');

  const deltaFollowers = prevDay ? entry.followers - prevDay.followers : 0;
  const deltaFollowing = prevDay ? entry.following - prevDay.following : 0;
  const deltaTweetsToday = prevDay ? entry.tweets - prevDay.tweets : 0;
  const newTweetSinceLastSync = prevTweets !== null && entry.tweets > prevTweets ? entry.tweets - prevTweets : 0;

  const screenName = user.screenName || user.screen_name || rawUser?.screen_name || cleanHandle;
  const profile = {
    source,
    syncedAt: new Date().toISOString(),
    date: today,
    id: String(user.id || rawUser?.id || ''),
    screenName,
    name: user.name || rawUser?.name || cleanHandle,
    url: user.url || rawUser?.url || `https://x.com/${screenName}`,
    bio: user.description ?? rawUser?.description ?? '',
    location: user.location ?? rawUser?.location ?? '',
    joined: user.joined ?? rawUser?.joined ?? '',
    verified: Boolean(user.verified ?? rawUser?.verification?.verified ?? false),
    followers: entry.followers,
    following: entry.following,
    tweets: entry.tweets,
    likes: entry.likes,
    mediaCount: entry.mediaCount,
    avatarUrl: avatarHd,
    bannerUrl: rawBannerUrl,
    hasLocalAvatar: avatarOk || fs.existsSync(path.join(PROFILE_DIR, 'avatar.jpg')),
    hasLocalBanner: bannerOk || fs.existsSync(path.join(PROFILE_DIR, 'banner.jpg')),
    deltas: {
      followers: deltaFollowers,
      following: deltaFollowing,
      tweetsToday: deltaTweetsToday,
      newTweetSinceLastSync,
    },
    history: nextHistory.slice(-14),
    fromCache: false,
  };

  fs.writeFileSync(LATEST_PATH, JSON.stringify(profile, null, 2) + '\n', 'utf8');
  return profile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const handle = process.argv[2] || DEFAULT_HANDLE;
  syncLiveProfile(handle, { force: true })
    .then((p) => {
      console.log(`✅ 实时同步完成: ${p.name} (@${p.screenName})`);
      console.log(`   粉丝: ${p.followers} (${p.deltas.followers >= 0 ? '+' : ''}${p.deltas.followers}) | 关注: ${p.following} | 推文: ${p.tweets} | 点赞: ${p.likes}`);
      console.log(`   头像缓存: ${p.hasLocalAvatar ? '✅' : '✗'} | Banner 缓存: ${p.hasLocalBanner ? '✅' : '✗'}`);
      console.log(`   实时 Bio:\n${p.bio}`);
    })
    .catch((err) => {
      console.error('❌ 同步失败:', err.message);
      process.exit(1);
    });
}
