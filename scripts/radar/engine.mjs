import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { XIPING_SITES, RESEARCH_GUIDES, SERIES_DEFS, X_WATCH_DEFAULTS } from './config.mjs';
import { attr, clean, iso, isX, request, safeUrl } from './http.mjs';
import { canonicalize, HOUR, identity, sha1 } from './cluster.mjs';
import { collectSource, configuredSources, parseSource } from './sources.mjs';
import { coverageIndex, diversify, rankTopics } from './score.mjs';
import { createStore, markdown, readPosts, STATE_DEFAULTS } from './store.mjs';
import { appendEpisode } from '../rsi/episodes.mjs';
import { fetchStatusV2, fetchThreadV2, parseXUrl } from '../lib/fxtwitter.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_TOPICS_DIR = path.resolve(ROOT, 'data/topics');
const invalid = (message) => Object.assign(new Error(message), { statusCode: 400 });
const cacheName = (id) => 'sources_cache/' + id + '.json';
const matches = (t, q) =>
  [
    t.title,
    t.summary,
    t.source,
    ...(t.entities || []),
    ...(t.members || []).flatMap((m) => [m.title, m.summary, m.sourceName, m.sourceId, m.author, m.originalTitle]),
  ]
    .join(' ')
    .toLowerCase()
    .includes(q);
const tabs = {
  hot: () => true,
  all: () => true,
  'cn-ai': (t) => t.families?.some((f) => f.startsWith('cn-')),
  opensource: (t) => t.families?.some((f) => ['paper', 'global-dev'].includes(f)) && t.scores.Lab >= 0.5,
  x: (t) => t.isXSignal || t.watchHit,
  resonance: (t) => t.f >= 2,
  starred: (t) => t.starred,
};

function counters(topics) {
  const seriesCounts = Object.fromEntries(SERIES_DEFS.map((s) => [s.label, 0]));
  let manualCount = 0,
    highFitCount = 0;
  for (const t of topics) {
    seriesCounts[t.series] = (seriesCounts[t.series] || 0) + 1;
    if (t.members?.some((m) => m.sourceId === 'manual-inbox')) manualCount++;
    if (t.onTrunk && t.scores.total >= 65 && !t.alreadyCovered) highFitCount++;
  }
  return {
    seriesCounts,
    materialBank: {
      manualCount,
      highFitCount,
      targetCount: 25,
      readyPct: Math.min(100, 4 * (manualCount + highFitCount)),
    },
  };
}

function publicAddress(ip) {
  if (ip.includes(':')) return /^[23][\da-f]{3}:/i.test(ip);
  return !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|22[4-9]|23\d|24\d|25[0-5])\./.test(
    ip,
  );
}

export async function inspectManualTopicUrl(input, { fetchImpl, resolve = lookup } = {}) {
  const url = safeUrl(input);
  if (!url) throw invalid('仅支持 HTTP 或 HTTPS 链接');
  const { hostname, port } = new URL(url);
  const { repo } = identity(url);
  const fallback = { title: url, url };
  const options = { fetchImpl, timeoutMs: 1250, noRedirect: true };
  async function inspect() {
    if (isX(hostname)) {
      const parsed = !fetchImpl ? parseXUrl(url) : null;
      if (parsed?.statusId) {
        const thr = await fetchThreadV2(parsed.statusId, { noDiskCache: true }).catch(() => null);
        const st = thr?.ok
          ? thr.status
          : (await fetchStatusV2(parsed.statusId, { noDiskCache: true }).catch(() => null))?.status;
        if (st) {
          const title = clean(st.articleTitle || st.text || '').slice(0, 140) || url;
          const summary = clean(thr?.fullText || st.articleText || st.text || '').slice(0, 320);
          return {
            url,
            title,
            summary,
            author: clean(st.author?.name || st.author?.screenName || ''),
            publishedAt: iso(st.createdAt),
          };
        }
      }
      const endpoint = 'https://publish.twitter.com/oembed?url=' + encodeURIComponent(url);
      const data = JSON.parse((await request(endpoint, { ...options, oembed: true })).text);
      return {
        url,
        title: clean(data.html?.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || data.html) || url,
        author: clean(data.author_name),
      };
    }
    if (repo) {
      const data = JSON.parse((await request('https://api.github.com/repos/' + repo, options)).text);
      return {
        url,
        title: clean(data.full_name) || repo,
        summary: clean(data.description),
        publishedAt: iso(data.created_at),
      };
    }
    if (
      port ||
      !(await resolve(hostname.replace(/^\[|\]$/g, ''), { all: true })).every((a) => publicAddress(a.address))
    )
      return fallback;
    const { text } = await request(url, options);
    const og = (text.match(/<meta\b[^>]*>/gi) || []).find((x) => attr(x, 'property') === 'og:title');
    return {
      url,
      title: attr(og || '', 'content') || clean(text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]) || url,
    };
  }
  let timer;
  try {
    return await Promise.race([
      inspect(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), 1350);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export function createRadar({
  dir = path.join(ROOT, 'data/topics'),
  postsDir = path.join(ROOT, 'posts'),
  clock = Date.now,
  fetchImpl,
  collect = collectSource,
  sources,
} = {}) {
  const store = createStore(dir);
  const active = () => sources || configuredSources(store.read('sources.json', {}));
  const state = () => ({ ...STATE_DEFAULTS, ...store.read('user_state.json', {}) });
  const health = () => store.read('health.json', {});
  const flights = new Map(),
    listeners = new Set(),
    pool = new Map();
  let full, snapshot, stamp;
  const refreshing = () => !!full || flights.size > 0;
  function current() {
    const changed = fs.statSync(store.file('latest.json'), { throwIfNoEntry: false })?.mtimeMs;
    if (!snapshot || stamp !== changed) {
      snapshot = store.read('latest.json', { fetchedAt: null, sourceStatus: [], allTopics: [], topRecommended: [] });
      stamp = changed;
    }
    return snapshot;
  }
  function cached(id) {
    const name = cacheName(id);
    const modified = fs.statSync(store.file(name), { throwIfNoEntry: false })?.mtimeMs;
    if (!pool.has(id) || pool.get(id).modified !== modified) pool.set(id, { modified, cache: store.read(name, null) });
    return pool.get(id).cache;
  }
  function due() {
    const status = health();
    return active().filter((s) => !(Date.parse(status[s.id]?.nextDueAt) > clock()));
  }

  function queryTopicsView({
    tab = 'hot',
    window = 'all',
    q = '',
    sort = 'score',
    hideCovered = false,
    includeHidden = false,
  } = {}) {
    const base = current(),
      userState = state(),
      now = clock();
    const posts = readPosts(postsDir),
      covered = coverageIndex(posts);
    const saved = store.read('starred_cache.json', {});
    const byId = new Map(base.allTopics.map((t) => [t.fingerprint || sha1(t.url || t.title), t]));
    for (const id of userState.starred) if (!byId.has(id) && saved[id]) byId.set(id, { ...saved[id], archived: true });
    const minTime = ['6h', '24h', '72h'].includes(window) ? now - parseInt(window) * HOUR : -Infinity;
    const enabled = (v) => [true, 1, '1', 'true'].includes(v);
    const search = q.trim().toLowerCase();
    const visible = [];
    for (const [fingerprint, t] of byId) {
      const hidden =
        userState.hidden.includes(fingerprint) ||
        t.members?.some((m) => userState.mutedSources.includes(m.sourceId)) ||
        userState.mutedKeywords.some((k) => matches(t, k.toLowerCase()));
      if (hidden && !enabled(includeHidden)) continue;
      const alreadyCovered = t.members ? covered(t) : !!t.alreadyCovered;
      if ((alreadyCovered && enabled(hideCovered)) || (search && !matches(t, search))) continue;
      if (Date.parse(t.lastSignalAt || t.publishedAt || t.firstSeenAt || base.fetchedAt) < minTime) continue;
      visible.push({
        ...t,
        fingerprint,
        hidden: !!hidden,
        starred: userState.starred.includes(fingerprint),
        alreadyCovered,
      });
    }
    const tabCounts = Object.fromEntries(
      Object.entries(tabs).map(([k, fn]) => [
        k,
        visible.filter((t) => (!t.archived || k === 'starred') && fn(t)).length,
      ]),
    );
    const filtered = visible.filter(
      (t) => (!t.archived || tab === 'starred') && (Object.hasOwn(tabs, tab) ? tabs[tab] : tabs.hot)(t),
    );
    filtered.sort(
      (a, b) =>
        (sort === 'latest'
          ? Date.parse(b.lastSignalAt) - Date.parse(a.lastSignalAt)
          : sort === 'rising'
            ? b.scores.V - a.scores.V
            : 0) || b.scores.total - a.scores.total,
    );
    const result = diversify(filtered);
    if (sort === 'latest' || sort === 'rising') result.allTopics = filtered;
    const sourceHealth = base.sourceHealth || health();
    const nextDueAt =
      Object.values(sourceHealth)
        .map((s) => s.nextDueAt)
        .filter(Boolean)
        .sort()[0] || null;
    const version = sha1(
      JSON.stringify([
        base.version || base.fetchedAt,
        userState,
        tab,
        window,
        search,
        sort,
        enabled(hideCovered),
        enabled(includeHidden),
        visible.map((t) => [t.fingerprint, t.alreadyCovered]),
      ]),
    );
    return {
      ...base,
      ...result,
      ...counters(filtered),
      version,
      userState,
      tabCounts,
      sourceHealth,
      nextDueAt,
      refreshing: refreshing(),
      newCount: filtered.filter((t) => t.badges?.includes('NEW')).length,
      xipingSites: XIPING_SITES,
      researchGuides: RESEARCH_GUIDES,
    };
  }

  function rebuild(changes, baseline) {
    const now = clock(),
      status = health(),
      activeSources = active();
    for (const { source, cache, details } of changes) {
      if (status[source.id]?.lastAttemptAt > details.lastAttemptAt) continue;
      // An inbox edit can complete while an external batch is still in flight.
      if (source.id === 'manual-inbox' && cache) {
        cache.items = parseSource(source, JSON.stringify(store.read('manual_inbox.json', [])));
        details.count = cache.items.length;
      }
      if (cache) store.write(cacheName(source.id), cache);
      status[source.id] = details;
    }
    const history = store.read('history.json', { baselineReady: false });
    const raw = activeSources.flatMap((s) => (cached(s.id)?.items || []).map((m) => ({ ...m, weight: s.weight })));
    const ranked = rankTopics(raw, { history, now, posts: readPosts(postsDir), baseline });
    // A previously separate event may have joined an older cluster. Keep the user's
    // choice on the surviving id, including after members leave the live feeds.
    const preferences = state();
    const live = new Map(ranked.allTopics.map((t) => [t.fingerprint, t]));
    const resolveId = (id) => (live.has(id) ? id : history.aliases[id] || id);
    const updated = {
      ...preferences,
      starred: [...new Set(preferences.starred.map(resolveId))],
      hidden: [...new Set(preferences.hidden.map(resolveId))],
    };
    if (JSON.stringify(preferences) !== JSON.stringify(updated)) store.write('user_state.json', updated);
    if (updated.starred.length) {
      const saved = store.read('starred_cache.json', {});
      store.write(
        'starred_cache.json',
        Object.fromEntries(updated.starred.map((id) => [id, live.get(id) || saved[id]])),
      );
    }
    const watch = store.read('x_watch.json', X_WATCH_DEFAULTS);
    const watched = [...(watch.keywords || []), ...(watch.accounts || [])].map((w) => w.toLowerCase());
    for (const t of ranked.allTopics) t.watchHit = watched.some((q) => matches(t, q));
    const sourceStatus = activeSources.map((s) => status[s.id]).filter(Boolean);
    const sourceHealth = Object.fromEntries(sourceStatus.map((s) => [s.id, s]));
    const prevDigest = snapshot?.contentDigest || '';
    const contentDigest = sha1(
      JSON.stringify(ranked.allTopics.map((t) => [t.fingerprint, t.scores.total, t.members.length, t.badges])),
    );
    const contentChanged = !snapshot || contentDigest !== prevDigest;
    const next = {
      version: contentChanged ? randomUUID() : snapshot.version,
      contentDigest,
      fetchedAt: new Date(now).toISOString(),
      sourceStatus,
      sourceHealth,
      ...ranked,
      ...counters(ranked.allTopics),
      xipingSites: XIPING_SITES,
      researchGuides: RESEARCH_GUIDES,
    };
    if (!fs.existsSync(store.file('user_state.json'))) store.write('user_state.json', STATE_DEFAULTS);
    store.write('health.json', sourceHealth);
    store.write('history.json', history);
    store.write('latest.md', markdown(next));
    store.write('latest.json', next);
    snapshot = next;
    stamp = fs.statSync(store.file('latest.json')).mtimeMs;
    return contentChanged;
  }

  async function fetchOne(source, prior) {
    const start = clock(),
      lastAttemptAt = new Date(start).toISOString();
    const previous = cached(source.id);
    let cache,
      error = null,
      retry = 0;
    try {
      cache =
        source.id === 'manual-inbox'
          ? { items: parseSource(source, JSON.stringify(store.read('manual_inbox.json', [])), start) }
          : await collect(source, previous, start, fetchImpl);
    } catch (e) {
      error = e.message;
      retry = e.retryMs || 0;
    }
    const end = clock(),
      time = new Date(end).toISOString(),
      failStreak = error ? (prior?.failStreak || 0) + 1 : 0;
    const changed = cache && JSON.stringify(cache.items) !== JSON.stringify(previous?.items);
    const wait = Math.max(retry, Math.min(2 * HOUR, source.ttlMs * 2 ** failStreak));
    const details = {
      id: source.id,
      sourceId: source.id,
      name: source.name,
      family: source.family,
      ok: !error,
      error,
      latencyMs: end - start,
      count: (cache || previous)?.items.length || 0,
      lastAttemptAt,
      lastOkAt: error ? prior?.lastOkAt || null : time,
      lastChangedAt: changed ? time : prior?.lastChangedAt || null,
      nextDueAt: new Date(end + wait).toISOString(),
      retryAfter:
        retry > 0 || source.id.startsWith('aihot-')
          ? new Date(end + Math.max(retry, cache?.minAgeMs || 60000)).toISOString()
          : null,
      failStreak,
      circuit: failStreak >= 3 ? 'open' : error ? 'backoff' : 'closed',
      ...(cache?.warning ? { warning: cache.warning } : {}),
    };
    return { source, details, cache: cache === previous ? null : cache };
  }

  function notify() {
    const payload = queryTopicsView();
    for (const fn of listeners) fn(payload);
    return payload;
  }

  function runTopicRadar({ force = false, sourceIds, onlyDue = false } = {}) {
    if (!sourceIds && !force && full) return full;
    const status = health(),
      list = active();
    if (sourceIds?.some((id) => !list.some((s) => s.id === id))) throw invalid('未知或已停用的信源');
    const selected = list.filter(
      (s) =>
        (!sourceIds || sourceIds.includes(s.id)) &&
        !(Date.parse(status[s.id]?.retryAfter) > clock()) &&
        (force || !onlyDue || !(Date.parse(status[s.id]?.nextDueAt) > clock())),
    );
    if (!selected.length) return Promise.resolve(queryTopicsView());
    const waiting = [...new Set(selected.map((s) => flights.get(s.id)).filter(Boolean))];
    const missing = selected.filter((s) => !flights.has(s.id));
    if (!missing.length) return waiting.length === 1 ? waiting[0] : Promise.all(waiting).then(() => queryTopicsView());
    let didChange = true;
    const task = Promise.allSettled(missing.map((s) => fetchOne(s, status[s.id]))).then(async (results) => {
      const changes = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      if (!changes.length) throw results[0].reason;
      await Promise.allSettled(waiting);
      didChange = await store.commit(() =>
        rebuild(changes, !sourceIds && changes.some((c) => c.source.id !== 'manual-inbox' && c.details.ok)),
      );
    });
    const result = task
      .finally(() => {
        for (const s of missing) flights.delete(s.id);
        if (full === result) full = null;
      })
      .then(() => (didChange || force ? notify() : queryTopicsView()));
    for (const s of missing) flights.set(s.id, result);
    if (!sourceIds && !onlyDue) full = result;
    return result;
  }

  async function addManualTopic(body) {
    const url = safeUrl(body.url);
    if (url.length > 4096 || (body.url && !url) || (!url && !clean(body.title)))
      throw invalid('请填写标题或有效的 HTTP(S) 链接');
    const info = url && !clean(body.title) ? await inspectManualTopicUrl(url, { fetchImpl }) : {};
    const category = ['growth', 'tech-review', 'ai-lab'].includes(body.category) ? body.category : 'ai-lab';
    const item = {
      ...info,
      id: sha1(canonicalize(url) || clean(body.title)),
      url,
      title: clean(body.title || info.title).slice(0, 400),
      note: clean(body.note || info.summary),
      category,
      source: clean(body.source) || '人工灵感库',
      addedAt: new Date(clock()).toISOString(),
    };
    await store.commit(() => {
      const inbox = store
        .read('manual_inbox.json', [])
        .filter((m) => m.id !== item.id && !(url && canonicalize(m.url) === canonicalize(url)));
      inbox.unshift(item);
      store.write('manual_inbox.json', inbox);
      const source = active().find((s) => s.id === 'manual-inbox');
      const cache = { items: parseSource(source, JSON.stringify(inbox)) };
      const details = {
        id: source.id,
        sourceId: source.id,
        name: source.name,
        family: source.family,
        count: inbox.length,
        ok: true,
        latencyMs: 0,
        lastOkAt: item.addedAt,
        lastAttemptAt: item.addedAt,
        lastChangedAt: item.addedAt,
        nextDueAt: new Date(clock() + source.ttlMs).toISOString(),
        failStreak: 0,
        circuit: 'closed',
        error: null,
      };
      rebuild([{ source, cache, details }], false);
    });
    const payload = notify();
    const canon = url ? canonicalize(url) : '';
    const matched = (payload.allTopics || []).find((t) =>
      (t.members || []).some((m) => m.externalId === item.id || (canon && m.canonicalUrl === canon)),
    );
    if (matched?.fingerprint) item.fingerprint = matched.fingerprint;
    return { ok: true, item, payload };
  }

  async function applyTopicAction(body) {
    const { action, fingerprint, sourceId } = body;
    const keyword = String(body.keyword || '').trim();
    const actions = {
      star: ['starred', fingerprint],
      unstar: ['starred', fingerprint],
      hide: ['hidden', fingerprint],
      unhide: ['hidden', fingerprint],
      'mute-source': ['mutedSources', sourceId],
      'unmute-source': ['mutedSources', sourceId],
      'mute-keyword': ['mutedKeywords', keyword],
      'unmute-keyword': ['mutedKeywords', keyword],
    };
    const userState = await store.commit(() => {
      const next = state();
      if (action === 'set-auto-refresh') {
        const value = body.autoRefresh ?? body.enabled ?? body.value;
        if (typeof value !== 'boolean') throw invalid('autoRefresh 必须是布尔值');
        next.autoRefresh = value;
      } else {
        if (typeof action !== 'string' || !Object.hasOwn(actions, action)) throw invalid('未知操作');
        const [field, value] = actions[action];
        if (!value || typeof value !== 'string' || value.length > 200) throw invalid('缺少或无效的操作目标');
        const set = new Set(next[field]);
        if (action.startsWith('un')) set.delete(value);
        else set.add(value);
        next[field] = [...set];
        if (field === 'starred') {
          const saved = store.read('starred_cache.json', {});
          if (action === 'star') {
            const topic = current().allTopics.find((t) => t.fingerprint === value);
            if (!topic) throw invalid('选题已过期');
            saved[value] = topic;
          } else delete saved[value];
          store.write('starred_cache.json', saved);
        }
      }
      store.write('user_state.json', next);
      return next;
    });
    const isDefaultTopicsDir = path.resolve(dir) === DEFAULT_TOPICS_DIR;
    if (isDefaultTopicsDir && action !== 'set-auto-refresh' && Object.hasOwn(actions, action)) {
      try {
        const [field, value] = actions[action];
        appendEpisode({
          type: 'radar_preference',
          kind: 'radar_preference',
          lane: 'radar',
          action,
          field,
          target: value,
          topicFingerprint: field === 'starred' || field === 'hidden' ? value : '',
          sourceId: field === 'mutedSources' ? value : '',
          keyword: field === 'mutedKeywords' ? value : '',
        });
      } catch {}
    }
    return { ok: true, userState, payload: notify() };
  }
  return {
    runTopicRadar,
    queryTopicsView,
    addManualTopic,
    applyTopicAction,
    health,
    due,
    state,
    refreshing,
    onUpdate(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export const radar = createRadar({ dir: process.env.TOPIC_RADAR_DIR });
export const { runTopicRadar, queryTopicsView, addManualTopic, applyTopicAction } = radar;
