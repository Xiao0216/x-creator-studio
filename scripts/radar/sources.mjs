import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, iso, isX, parseFeed, prohibited, request, safeUrl } from './http.mjs';
import { canonicalize, HOUR, sha1 } from './cluster.mjs';
import { DEFAULT_SOURCES, X_WATCHLIST_FALLBACK_HANDLES } from './config.mjs';
import { fetchProfileArticlesV2, fetchProfileStatusesV2, fetchTrendsV2 } from '../lib/fxtwitter.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WATCHLIST_MAX_HANDLES = 10;
const WATCHLIST_WINDOW_MS = 72 * HOUR;
const WATCHLIST_ARTICLE_TOP_N = 6;

export function configuredSources(config = {}) {
  const overrides = config.sources || config;
  const list = DEFAULT_SOURCES.map((s) => {
    const o = (Array.isArray(overrides) ? overrides.find((x) => x.id === s.id) : overrides[s.id]) || {};
    return {
      ...s,
      enabled: s.id === 'manual-inbox' || o.enabled !== false,
      weight: Number.isFinite(o.weight) ? Math.min(1, Math.max(0, o.weight)) : s.weight,
    };
  }).filter((s) => s.enabled);
  const news = config.newsnow || overrides.newsnow || {};
  const base = safeUrl(news.baseUrl);
  if (base && news.enabled !== false && !prohibited(new URL(base).hostname)) {
    for (const id of news.ids || ['baidu']) {
      if (!/^[a-z0-9-]{1,48}$/.test(id) || /weibo|reddit|twitter/.test(id)) continue;
      list.push({
        id: 'newsnow-' + id,
        name: '自建 NewsNow · ' + id,
        family: 'cn-hot',
        ttlMs: 600000,
        weight: 0.65,
        url: new URL('/api/s?id=' + id, base).href,
      });
    }
  }
  return list;
}

export function sourceUrl(source, now) {
  if (source.id !== 'github-new-ai') return source.url;
  const since = new Date(now - 168 * HOUR).toISOString().slice(0, 19) + 'Z';
  const q =
    'AI OR agent OR LLM OR MCP in:name,description,topics created:>=' + since + ' stars:>=15 fork:false archived:false';
  return source.url + '?' + new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: '50' });
}

function aihot(x, id) {
  const url = safeUrl(x.links?.original) || safeUrl(x.links?.aihot);
  const author = clean(x.source?.name);
  const isXSignal = /^X[：:]/i.test(author) || (!!url && isX(new URL(url).hostname));
  const selected = x.selected || id === 'aihot-selected';
  return {
    externalId: x.id,
    title: x.title,
    originalTitle: clean(x.originalTitle),
    summary: x.summary,
    url,
    sourceName: (author || '热点') + ' via AIHOT',
    originGroup: 'aihot',
    author,
    isXSignal,
    family: isXSignal ? 'x' : 'cn-ai',
    publishedAt: x.publishedAt,
    discoveredAt: iso(x.discoveredAt),
    categoryHint: 'ai-lab',
    selected,
    score: x.score,
    reason: clean(x.reason),
    rank: x.rank,
    storyPublicId: x.storyPublicId,
    sourceCount: x.sourceCount,
    signalCount: x.signalCount,
    sourceNames: x.sourceNames?.map(clean),
    latestAt: iso(x.latestAt),
    heatRaw: x.score ?? x.signalCount,
    attribution: {
      name: 'AIHOT',
      url: safeUrl(x.attribution?.url) || safeUrl(x.links?.aihot) || 'https://aihot.news/',
    },
    metricLabel: x.rank
      ? '热点 #' + x.rank + ' · ' + x.signalCount + ' 条信号'
      : (selected ? '精选 ' : '') + 'AIHOT ' + x.score + ' 分',
  };
}

function trending(text) {
  return Array.from(
    text.matchAll(/<article[^>]*class="[^"]*Box-row[^"]*"[^>]*>([\s\S]*?)<\/article>/gi),
    ([, block], i) => {
      const repo = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"/)?.[1];
      const stars = Number(block.match(/([\d,]+)\s+stars? today/i)?.[1]?.replaceAll(',', '') || 0);
      return {
        title: repo,
        url: 'https://github.com/' + repo,
        summary: block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/)?.[1],
        heatRaw: stars,
        rank: i + 1,
        metricLabel: stars + ' stars today',
        categoryHint: 'ai-lab',
      };
    },
  );
}

function jsonRows(id, d, now) {
  if (id.startsWith('aihot-')) return d.items.map((x) => aihot(x, id));
  if (id.startsWith('newsnow-'))
    return d.items.map((x, i) => ({ title: x.title, url: x.url, rank: i + 1, externalId: x.id }));
  switch (id) {
    case 'baidu-hot':
      return d.data.cards
        .flatMap((c) => c.content.flatMap((x) => x.content || x))
        .map((x, i) => ({
          title: x.word || x.query,
          summary: x.desc,
          url: x.rawUrl || x.url,
          rank: x.index || i + 1,
          heatRaw: Number(x.hotScore) || null,
        }));
    case 'toutiao-hot':
      return d.data.map((x, i) => ({
        externalId: x.ClusterIdStr || x.Url.match(/trending\/(\d+)/)?.[1],
        title: x.Title,
        url: x.Url,
        rank: i + 1,
        heatRaw: Number(x.HotValue) || null,
      }));
    case 'zhihu-hot':
      return d.data.map(({ target: x, detail_text }, i) => {
        const key = x.url?.match(/questions?\/(\d+)/)?.[1];
        return {
          title: x.title,
          summary: x.excerpt,
          externalId: key,
          url: key && 'https://www.zhihu.com/question/' + key,
          publishedAt: x.created,
          rank: i + 1,
          metricLabel: clean(detail_text),
        };
      });
    case 'juejin-hot':
      return d.data.map(({ content: x, content_counter: c, author }, i) => ({
        title: x.title,
        summary: x.brief,
        url: 'https://juejin.cn/post/' + x.content_id,
        externalId: x.content_id,
        author: clean(author?.name),
        publishedAt: x.ctime,
        rank: i + 1,
        heatRaw: c?.hot_rank,
        metricLabel: (c?.view || 0) + ' 阅读',
      }));
    case 'v2ex-hot':
    case 'v2ex-latest':
      return d.map((x, i) => ({
        title: x.title,
        summary: x.content,
        url: x.url,
        originGroup: 'v2ex',
        externalId: x.id,
        publishedAt: x.created,
        heatRaw: x.replies,
        author: clean(x.member?.username),
        rank: id === 'v2ex-hot' ? i + 1 : undefined,
        metricLabel: x.replies + ' 回复',
      }));
    case 'github-new-ai':
      return d.items
        .filter(
          (x) => !x.fork && !x.archived && x.stargazers_count >= 15 && Date.parse(x.created_at) >= now - 168 * HOUR,
        )
        .map((x) => ({
          title: x.full_name,
          url: x.html_url,
          summary: x.description,
          externalId: x.id,
          categoryHint: 'ai-lab',
          publishedAt: x.created_at,
          heatRaw: x.stargazers_count,
          metricLabel: x.stargazers_count + ' stars',
          extra: { created_at: x.created_at, stargazers_count: x.stargazers_count },
        }));
    case 'hn-front':
    case 'hn-show':
      return d.hits.map((x) => {
        const discussionUrl = 'https://news.ycombinator.com/item?id=' + x.objectID;
        return {
          title: x.title,
          url: safeUrl(x.url) || discussionUrl,
          discussionUrl,
          summary: x.story_text,
          author: clean(x.author),
          originGroup: 'hn',
          externalId: x.objectID,
          heatRaw: x.points,
          metricLabel: x.points + ' points',
          publishedAt: x.created_at,
        };
      });
    case 'hf-papers':
      return d.map(({ paper: x, publishedAt }) => ({
        title: x.title,
        url: 'https://huggingface.co/papers/' + x.id,
        summary: x.summary,
        publishedAt: x.publishedAt || publishedAt,
        extra: { dailyPublishedAt: publishedAt, submittedOnDailyAt: x.submittedOnDailyAt },
        heatRaw: x.upvotes,
        metricLabel: x.upvotes + ' votes',
        categoryHint: 'ai-lab',
      }));
    case 'hf-models':
      return d.map((x) => ({
        title: x.id,
        url: 'https://huggingface.co/' + x.id,
        publishedAt: x.createdAt,
        heatRaw: x.trendingScore,
        extra: { createdAt: x.createdAt, trendingScore: x.trendingScore },
        metricLabel: 'Trending ' + x.trendingScore,
        categoryHint: 'ai-lab',
      }));
    case 'lobsters':
      return d.map((x) => ({
        title: x.title,
        url: x.url || x.comments_url,
        summary: x.description,
        discussionUrl: safeUrl(x.comments_url),
        heatRaw: x.score,
        metricLabel: x.score + ' points',
        publishedAt: x.created_at,
      }));
    case 'manual-inbox':
      return d.map((x) => ({
        title: x.title || x.url,
        url: x.url,
        sourceName: clean(x.source),
        summary: x.note || x.summary,
        externalId: x.id || sha1(x.url || x.title),
        author: clean(x.author),
        isXSignal: !!safeUrl(x.url) && isX(new URL(x.url).hostname),
        categoryHint: x.category,
        publishedAt: x.publishedAt,
        firstSeenAt: iso(x.addedAt),
        metricLabel: '手动投喂',
      }));
    default:
      throw new Error('未知信源 ' + id);
  }
}

export function parseSource(source, text, now = Date.now()) {
  const { id, family, name, weight } = source;
  let rows;
  if (source.rss && /<(?:[\w-]+:)?(?:rss|feed|RDF)\b/i.test(text)) rows = parseFeed(text, source.url);
  else if (id === 'github-trending') rows = trending(text);
  else if (id === '36kr') {
    const json = text.match(/window\.initialState\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i)?.[1];
    if (!json) throw new Error('36氪未返回订阅内容');
    rows = JSON.parse(json).newsflashCatalogData.data.newsflashList.data.itemList.map((x) => ({
      title: x.templateMaterial.widgetTitle,
      summary: x.templateMaterial.widgetContent,
      publishedAt: x.templateMaterial.publishTime,
      url: 'https://www.36kr.com/newsflashes/' + x.itemId,
    }));
  } else {
    if (id === 'baidu-hot') text = text.match(/<!--\s*s-data\s*:\s*([\s\S]*?)-->/)?.[1] || text;
    rows = jsonRows(id, JSON.parse(text), now);
  }
  const items = [];
  for (const row of rows) {
    const url = safeUrl(row.url),
      title = clean(row.title).slice(0, 400);
    if (!title || (!url && id !== 'manual-inbox')) continue;
    items.push({
      ...row,
      url,
      title,
      summary: clean(row.summary).slice(0, 700),
      canonicalUrl: canonicalize(url),
      sourceId: id,
      sourceName: row.sourceName || name,
      family: row.family || family,
      weight,
      originGroup: row.originGroup || (id.startsWith('github-') ? 'github' : id),
      externalId: String(row.externalId || canonicalize(url)),
      publishedAt: iso(row.publishedAt),
      categoryHint: row.categoryHint || (id === 'producthunt' ? 'growth' : 'tech-review'),
      metricLabel: row.metricLabel || (row.rank ? '#' + row.rank : name),
    });
  }
  if (!items.length && id !== 'manual-inbox') throw new Error('没有有效条目，保留上次缓存');
  return items;
}

function cleanXHandle(raw) {
  return String(raw || '').trim().replace(/^@+/, '');
}

function formatZhCount(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 10000) return (num / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return Math.round(num).toLocaleString('en-US');
}

export function loadWatchlistHandles(maxHandles = WATCHLIST_MAX_HANDLES) {
  const seen = new Set(['jinshen0716']);
  const handles = [];
  const push = (raw) => {
    const h = cleanXHandle(raw);
    if (!h || !/^[A-Za-z0-9_]{1,30}$/.test(h)) return;
    const key = h.toLowerCase();
    if (seen.has(key) || handles.length >= maxHandles) return;
    seen.add(key);
    handles.push(h);
  };
  try {
    const statePath = path.resolve(ROOT, 'data/growth/state.json');
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const rawPeers = [
      ...(Array.isArray(state?.peerRoster) ? state.peerRoster : []),
      ...(Array.isArray(state?.peers) ? state.peers : []),
    ];
    const prioritized = [
      ...rawPeers.filter((p) => p && typeof p === 'object' && (p.role || p.note)),
      ...rawPeers.filter((p) => p && (typeof p !== 'object' || (!p.role && !p.note))),
    ];
    for (const p of prioritized) {
      push(typeof p === 'string' ? p : p.handle || p.screenName || p.username);
    }
  } catch {}
  for (const h of X_WATCHLIST_FALLBACK_HANDLES) push(h);
  return handles;
}

function extractWatchlistTitle(status, fallbackHandle) {
  if (status.isArticle && status.articleTitle) {
    return clean(status.articleTitle).slice(0, 400);
  }
  const raw = String(status.text || '').trim();
  const lines = raw
    .split(/\r?\n+/)
    .map((line) => clean(line.replace(/https?:\/\/t\.co\/\S+/gi, '')))
    .filter(Boolean);
  const first = lines[0] || clean(raw.replace(/https?:\/\/t\.co\/\S+/gi, '')) || clean(raw);
  if (!first) return fallbackHandle ? `@${fallbackHandle} 的 X 动态` : '';
  return first.length > 160 ? first.slice(0, 159) + '…' : first;
}

function formatWatchlistMetric(status, ratio) {
  const parts = [];
  if (status.isArticle) parts.push('长文');
  if (status.views > 0) parts.push(formatZhCount(status.views) + '播');
  if (status.bookmarks > 0) {
    const ratioLabel = ratio > 0 && status.likes > 0 ? ` (${ratio.toFixed(1)}x)` : '';
    parts.push(formatZhCount(status.bookmarks) + '藏' + ratioLabel);
  } else if (status.likes > 0) {
    parts.push(formatZhCount(status.likes) + '赞');
  }
  return parts.join(' · ') || (status.isArticle ? 'X 长文' : 'X 对标');
}

function mergeStatusCandidate(existing, next) {
  if (!existing) return next;
  const existingRich = (existing.isArticle ? 2 : 0) + (existing.articleTitle ? 1 : 0) + (existing.articleText?.length || 0) / 10000;
  const nextRich = (next.isArticle ? 2 : 0) + (next.articleTitle ? 1 : 0) + (next.articleText?.length || 0) / 10000;
  return nextRich > existingRich ? { ...existing, ...next } : existing;
}

async function collectXWatchlist(source, cache, now, fetchImpl) {
  const handles = loadWatchlistHandles(WATCHLIST_MAX_HANDLES);
  const fxOpts = { ttlMs: source.ttlMs, ...(fetchImpl ? { fetchImpl } : {}) };
  const byId = new Map();
  let okRequests = 0;
  const warnings = [];

  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < handles.length) {
      const idx = nextIdx++;
      const handle = handles[idx];
      let statusFailed = false;
      try {
        const res = await fetchProfileStatusesV2(handle, { ...fxOpts, limit: 15 });
        if (res?.ok) {
          okRequests++;
          for (const s of res.results || []) {
            if (!s?.id) continue;
            byId.set(s.id, mergeStatusCandidate(byId.get(s.id), { ...s, _watchHandle: handle }));
          }
        } else {
          statusFailed = true;
          if (res?.error) warnings.push(`@${handle}/statuses: ${res.error}`);
        }
      } catch (err) {
        statusFailed = true;
        warnings.push(`@${handle}/statuses: ${err?.message || String(err)}`);
      }

      if (idx < WATCHLIST_ARTICLE_TOP_N || statusFailed) {
        try {
          const artRes = await fetchProfileArticlesV2(handle, { ...fxOpts, limit: 5 });
          if (artRes?.ok) {
            okRequests++;
            for (const s of artRes.results || []) {
              if (!s?.id) continue;
              byId.set(s.id, mergeStatusCandidate(byId.get(s.id), { ...s, isArticle: true, _watchHandle: handle }));
            }
          } else if (artRes?.error) {
            warnings.push(`@${handle}/articles: ${artRes.error}`);
          }
        } catch (err) {
          warnings.push(`@${handle}/articles: ${err?.message || String(err)}`);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, handles.length) }, () => worker()));

  if (okRequests === 0) {
    const warning = warnings[0] || 'api.fxtwitter.com 暂不可用或触发限流';
    console.warn('[radar:x-watchlist]', warning);
    return cache?.items?.length ? { ...cache, warning } : { items: [], warning };
  }

  const cutoff = now - WATCHLIST_WINDOW_MS;
  const items = [];
  for (const status of byId.values()) {
    if (status.replyingTo) continue;
    const rawText = String(status.text || '').trim();
    if (!status.isArticle && /^RT\s+@/i.test(rawText)) continue;

    const publishedAt = iso(status.createdAt);
    const publishedMs = publishedAt ? Date.parse(publishedAt) : NaN;
    if (Number.isFinite(publishedMs) && publishedMs < cutoff) continue;

    const views = Number(status.views) || 0;
    const likes = Number(status.likes) || 0;
    const bookmarks = Number(status.bookmarks) || 0;
    const reposts = Number(status.reposts) || 0;
    const replies = Number(status.replies) || 0;
    const quotes = Number(status.quotes) || 0;
    const bookmarkLikeRatio = Number.isFinite(Number(status.bookmarkLikeRatio))
      ? Number(status.bookmarkLikeRatio)
      : likes > 0
        ? Number((bookmarks / likes).toFixed(4))
        : 0;

    const strongEngagement =
      views >= 5000 || bookmarks >= 30 || status.isArticle || (views === 0 && likes >= 100);
    if (!strongEngagement) continue;

    const authorHandle = cleanXHandle(status.author?.screenName || status._watchHandle);
    const title = extractWatchlistTitle(status, authorHandle);
    const stripped = title.replace(/https?:\/\/\S+/gi, '').trim();
    if (!title || (!status.isArticle && stripped.length < 12 && views < 20000 && bookmarks < 100)) continue;

    const url =
      authorHandle && status.id
        ? `https://x.com/${authorHandle}/status/${status.id}`
        : safeUrl(status.url);
    if (!url) continue;

    const summary = clean(status.isArticle ? status.articleText || status.text : status.text).slice(0, 700);
    const heatRaw = Math.round(
      bookmarks * 12 * (1 + Math.min(2, bookmarkLikeRatio)) +
        likes * 2 +
        reposts * 4 +
        views * 0.02 +
        (status.isArticle ? 500 : 0),
    );

    items.push({
      url,
      canonicalUrl: canonicalize(url),
      title,
      summary,
      sourceId: source.id,
      sourceName: authorHandle ? `@${authorHandle} · X 对标` : source.name,
      family: 'x',
      isXSignal: true,
      weight: source.weight,
      originGroup: 'x-watchlist',
      externalId: String(status.id),
      author: authorHandle ? `@${authorHandle}` : clean(status.author?.name),
      publishedAt,
      categoryHint: status.isArticle ? 'ai-lab' : 'tech-review',
      heatRaw,
      metricLabel: formatWatchlistMetric(status, bookmarkLikeRatio),
      extra: {
        handle: authorHandle,
        views,
        likes,
        bookmarks,
        replies,
        reposts,
        quotes,
        bookmarkLikeRatio,
        isArticle: Boolean(status.isArticle),
      },
    });
  }

  items.sort((a, b) => (b.heatRaw || 0) - (a.heatRaw || 0));
  const warning = warnings.length && !items.length ? warnings[0] : null;
  if (warning) console.warn('[radar:x-watchlist]', warning);
  return { items: items.slice(0, 40), ...(warning ? { warning } : {}) };
}

async function collectXTrends(source, _cache, _now, fetchImpl) {
  try {
    const res = await fetchTrendsV2({ ttlMs: source.ttlMs, ...(fetchImpl ? { fetchImpl } : {}) });
    if (!res?.ok || !Array.isArray(res.trends) || !res.trends.length) {
      const warning = res?.error || 'X 实时热搜暂不可用';
      console.warn('[radar:x-trends]', warning);
      return { items: [], warning };
    }
    const items = [];
    for (const [i, trend] of res.trends.slice(0, 30).entries()) {
      const title = clean(trend.name).slice(0, 400);
      if (!title) continue;
      const query = String(trend.query || trend.name || '').trim();
      const url = safeUrl(trend.url) || `https://x.com/search?q=${encodeURIComponent(query || title)}`;
      if (!url) continue;
      const tweetCount = Number(trend.tweetCount);
      const hasCount = Number.isFinite(tweetCount) && tweetCount > 0;
      const domainContext = clean(trend.domainContext);
      const metricParts = [];
      if (hasCount) metricParts.push(formatZhCount(tweetCount) + ' 讨论');
      else metricParts.push('热搜 #' + (i + 1));
      if (domainContext) metricParts.push(domainContext);
      const summary = clean([domainContext, hasCount ? `${Math.round(tweetCount).toLocaleString('en-US')} posts` : ''].filter(Boolean).join(' · ')).slice(0, 700);

      items.push({
        url,
        canonicalUrl: canonicalize(url),
        title,
        summary,
        sourceId: source.id,
        sourceName: source.name,
        family: 'x',
        isXSignal: true,
        weight: source.weight,
        originGroup: 'x-trends',
        externalId: sha1('x-trend:' + (query || title).toLowerCase()),
        publishedAt: null,
        rank: i + 1,
        heatRaw: hasCount ? tweetCount : Math.max(1, 100 - i),
        categoryHint: 'tech-review',
        metricLabel: metricParts.join(' · '),
        extra: {
          query,
          domainContext,
          tweetCount: hasCount ? tweetCount : null,
        },
      });
    }
    return { items };
  } catch (err) {
    const warning = err?.message || String(err);
    console.warn('[radar:x-trends]', warning);
    return { items: [], warning };
  }
}

export async function collectSource(source, cache, now = Date.now(), fetchImpl) {
  if (source.id === 'x-watchlist') return collectXWatchlist(source, cache, now, fetchImpl);
  if (source.id === 'x-trends') return collectXTrends(source, cache, now, fetchImpl);
  const url = sourceUrl(source, now);
  const response = await request(url, {
    ...source,
    fetchImpl,
    noRedirect: source.id.startsWith('newsnow-'),
    etag: cache?.url === url && cache.etag,
    lastModified: cache?.url === url && cache.lastModified,
  });
  if (response.notModified && cache?.items?.length) return cache;
  const { text, ...headers } = response;
  return { ...headers, url, items: parseSource(source, text, now) };
}
