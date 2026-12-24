#!/usr/bin/env node
/**
 * HushAI RSI · Canonical Episode Ledger, Single-Flight Lock & Analytics Ingestion
 * Zero-dependency Node ESM.
 *
 * - Append-only JSONL ledger: data/rsi/episodes.jsonl
 * - Neural DAG run persistence: data/rsi/neural_runs.jsonl
 * - Global single-flight lock: data/rsi/.rsi.lock (PID + 20m TTL stale recovery)
 * - Offline 64-bit X Snowflake timestamp decoder
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadGenome, ROOT, RSI_DIR, writeAtomic } from './genome.mjs';

export const EPISODES_PATH = path.join(RSI_DIR, 'episodes.jsonl');
export const NEURAL_RUNS_PATH = path.join(RSI_DIR, 'neural_runs.jsonl');
export const LOCK_PATH = path.join(RSI_DIR, '.rsi.lock');

export const HOOK_TYPE_ALIAS_MAP = Object.freeze({
  'hands-on-proof': 'contrast-metric',
  'hands-on-benchmark': 'contrast-metric',
  'pitfall-guide': 'pitfall-first',
  'debug-log': 'pitfall-first',
  'tutorial-bundle': 'step-copy',
  'workflow-guide': 'step-copy',
  'build-in-public': 'story-scar',
  'postmortem': 'story-scar',
});

export function normalizeHookType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'organic';
  return HOOK_TYPE_ALIAS_MAP[s] || s;
}

const TWITTER_SNOWFLAKE_EPOCH_MS = 1288834974657n;
const DEFAULT_LOCK_TTL_MS = 20 * 60 * 1000;

const SECRET_SCRUB_RE = /(sk-[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]{16,})/gi;

function scrubSecrets(val) {
  if (typeof val === 'string') return val.replace(SECRET_SCRUB_RE, '[REDACTED]');
  if (Array.isArray(val)) return val.map(scrubSecrets);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (/apiKey|secret|cookie|password|token/i.test(k) && typeof v === 'string' && v.length > 0) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubSecrets(v);
      }
    }
    return out;
  }
  return val;
}

/**
 * Offline 64-bit X Snowflake ID -> UTC milliseconds.
 */
export function decodeSnowflakeMs(id) {
  const s = String(id || '').trim();
  if (!/^\d{15,20}$/.test(s)) return null;
  try {
    const ms = Number((BigInt(s) >> 22n) + TWITTER_SNOWFLAKE_EPOCH_MS);
    // Sanity check: between 2010-11-04 and 2100-01-01
    if (!Number.isFinite(ms) || ms < 1288834974657 || ms > 4102444800000) return null;
    return ms;
  } catch {
    return null;
  }
}

export function toBeijingHour(tsMs) {
  if (!Number.isFinite(tsMs)) return null;
  return new Date(tsMs + 8 * 3600 * 1000).getUTCHours();
}

export function toBeijingDateDay(tsMs) {
  if (!Number.isFinite(tsMs)) return '';
  return new Date(tsMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function bucketBeijingWindow(hourCN) {
  if (hourCN === null || hourCN === undefined || !Number.isFinite(Number(hourCN))) return 'unknown';
  const h = Number(hourCN);
  if (h >= 10 && h <= 12) return '10-12';
  if (h >= 13 && h <= 17) return '13-17';
  if (h >= 18 && h <= 21) return '18-21';
  if ((h >= 6 && h <= 9) || h === 22) return '06-09,22';
  return '23-05';
}

function isProcessAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function isRsiLocked(opts = {}) {
  const lockPath = opts.lockPath || LOCK_PATH;
  const ttlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : DEFAULT_LOCK_TTL_MS;
  if (!fs.existsSync(lockPath)) return false;
  try {
    const info = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const age = Date.now() - Number(info.startedAt || 0);
    if (age > ttlMs) return false;
    if (info.pid && !isProcessAlive(info.pid)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Global single-flight lock with PID liveness + 20m TTL stale-lock recovery.
 */
export async function withRsiLock(fn, opts = {}) {
  const lockPath = opts.lockPath || LOCK_PATH;
  const ttlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : DEFAULT_LOCK_TTL_MS;
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const lockPayload = JSON.stringify({
    pid: process.pid,
    startedAt: Date.now(),
    iso: new Date().toISOString(),
    label: opts.label || 'rsi',
  });

  let acquired = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeSync(fd, lockPayload, 0, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      // Inspect existing lock for staleness
      let stale = false;
      try {
        const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        const age = Date.now() - Number(existing.startedAt || 0);
        if (age > ttlMs || (existing.pid && !isProcessAlive(existing.pid))) {
          stale = true;
        }
      } catch {
        // Corrupt lock file -> recover if older than 5s
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 5000) stale = true;
        } catch {
          stale = true;
        }
      }
      if (stale) {
        try {
          fs.unlinkSync(lockPath);
        } catch {}
        continue;
      }
      const busy = new Error('RSI 单飞锁占用中（另一轮归因或进化任务正在运行），请稍后重试');
      busy.statusCode = 409;
      throw busy;
    }
  }

  if (!acquired) {
    const busy = new Error('无法获取 RSI 单飞锁，请稍后重试');
    busy.statusCode = 409;
    throw busy;
  }

  try {
    return await fn();
  } finally {
    try {
      const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (current?.pid === process.pid) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      try {
        if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
      } catch {}
    }
  }
}

export function appendEpisode(record = {}, opts = {}) {
  const episodesPath = opts.episodesPath || EPISODES_PATH;
  fs.mkdirSync(path.dirname(episodesPath), { recursive: true });
  const genome = opts.genome || loadGenome(opts);
  const nowIso = new Date().toISOString();
  const clean = scrubSecrets({
    episodeId: record.episodeId || `ep_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    ts: record.ts || nowIso,
    kind: record.kind || record.type || 'event',
    lane: record.lane || 'general',
    refId: record.refId || record.id || '',
    xPostId: record.xPostId || '',
    topicFingerprint: record.topicFingerprint || '',
    genomeVersion: record.genomeVersion || genome.version || 'g_0001',
    ...record,
  });
  fs.appendFileSync(episodesPath, JSON.stringify(clean) + '\n', 'utf8');
  return clean;
}

export function readEpisodes(filter = {}, opts = {}) {
  const episodesPath = opts.episodesPath || EPISODES_PATH;
  if (!fs.existsSync(episodesPath)) return [];
  const lines = fs.readFileSync(episodesPath, 'utf8').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (filter.kind && obj.kind !== filter.kind && obj.type !== filter.kind) continue;
      if (filter.lane && obj.lane !== filter.lane) continue;
      if (filter.refId && obj.refId !== filter.refId) continue;
      if (filter.xPostId && obj.xPostId !== filter.xPostId) continue;
      if (filter.since && String(obj.ts || '') < String(filter.since)) continue;
      out.push(obj);
    } catch {}
  }
  return out;
}

export function appendNeuralRun(runRecord = {}, opts = {}) {
  const runsPath = opts.runsPath || NEURAL_RUNS_PATH;
  fs.mkdirSync(path.dirname(runsPath), { recursive: true });
  const entry = scrubSecrets({
    id: runRecord.id || `run_${Date.now().toString(36)}`,
    pipelineId: runRecord.pipelineId || '',
    pipelineName: runRecord.pipelineName || '',
    target: runRecord.target || '',
    mode: runRecord.mode || 'chain',
    status: runRecord.status || 'done',
    totalMs: Number(runRecord.totalMs) || 0,
    startedAt: runRecord.startedAt || '',
    finishedAt: runRecord.finishedAt || new Date().toISOString(),
  });
  fs.appendFileSync(runsPath, JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

export function readNeuralRuns(limit = 20, opts = {}) {
  const runsPath = opts.runsPath || NEURAL_RUNS_PATH;
  if (!fs.existsSync(runsPath)) return [];
  const lines = fs.readFileSync(runsPath, 'utf8').split(/\r?\n/).filter((l) => l.trim());
  const parsed = [];
  for (const l of lines) {
    try {
      parsed.push(JSON.parse(l));
    } catch {}
  }
  return parsed.reverse().slice(0, Math.max(1, Number(limit) || 20));
}

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadAllLocalMetadata(rootDir = ROOT) {
  const articles = [];
  const selfQuotes = [];
  const postsDir = path.join(rootDir, 'posts');
  if (fs.existsSync(postsDir)) {
    for (const d of fs.readdirSync(postsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const meta = readJsonSafe(path.join(postsDir, d.name, 'meta.json'));
      if (!meta || meta.type === 'short-post') continue;
      const mdPath = path.join(postsDir, d.name, '06_final_article.md');
      let bodyChars = 0;
      try {
        if (fs.existsSync(mdPath)) bodyChars = fs.readFileSync(mdPath, 'utf8').length;
      } catch {}
      articles.push({ ...meta, id: meta.id || d.name, bodyChars });
      if (Array.isArray(meta.selfQuotes)) {
        for (const sq of meta.selfQuotes) {
          const sqId = String(sq.quoteUrl || '').match(/status\/(\d+)/)?.[1] || sq.xPostId || '';
          selfQuotes.push({ ...sq, pillarPostId: meta.id || d.name, xPostId: sqId, category: meta.category });
        }
      }
    }
  }

  const shortStore = readJsonSafe(path.join(rootDir, 'data', 'short_posts', 'latest.json'), { items: [] });
  const shortPosts = Array.isArray(shortStore?.items) ? shortStore.items : [];

  const chronicles = [];
  const chDir = path.join(rootDir, 'chronicles');
  if (fs.existsSync(chDir)) {
    for (const d of fs.readdirSync(chDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const prof = readJsonSafe(path.join(chDir, d.name, 'profile.json'));
      if (!prof) continue;
      const xPostUrl = prof?.meta?.xPostUrl || '';
      const xPostId = String(xPostUrl).match(/status\/(\d+)/)?.[1] || prof?.meta?.xPostId || '';
      chronicles.push({
        handle: prof?.meta?.handle || d.name,
        issueNo: prof?.meta?.issueNo || '',
        quadrant: prof?.meta?.quadrant || '',
        genomeVersion: prof?.meta?.genomeVersion || '',
        xPostUrl,
        xPostId,
      });
    }
  }

  const repliesDir = process.env.HUSHAI_REPLIES_DIR
    ? path.resolve(process.env.HUSHAI_REPLIES_DIR)
    : path.join(rootDir, 'data', 'replies');
  const replyStore = readJsonSafe(path.join(repliesDir, 'history.json'), { items: [] });
  const replies = Array.isArray(replyStore?.items) ? replyStore.items : [];

  const radarUserState = readJsonSafe(path.join(rootDir, 'data', 'topics', 'user_state.json'), {});
  const radarLatest = readJsonSafe(path.join(rootDir, 'data', 'topics', 'latest.json'), {});

  return { articles, selfQuotes, shortPosts, chronicles, replies, radarUserState, radarLatest };
}

/**
 * Ingest X Analytics CSV report + local metadata + reply history into canonical episodes.jsonl.
 */
export async function ingestAnalyticsAndEpisodes(opts = {}) {
  const rootDir = opts.rootDir || ROOT;
  const reportPath = path.join(rootDir, 'data', 'analytics', 'latest_report.json');
  let report = opts.report || null;

  if (!report && !opts.skipAnalyze) {
    try {
      const mod = await import('../analyze_csv.mjs');
      if (typeof mod.analyzeAnalyticsCsvs === 'function') {
        report = mod.analyzeAnalyticsCsvs();
      }
    } catch {}
  }
  if (!report) {
    report = readJsonSafe(reportPath, { mode: 'empty', posts: [], dailyOverview: [] });
  }

  const localMeta = loadAllLocalMetadata(rootDir);
  const genome = opts.genome || loadGenome(opts);
  const existing = readEpisodes({}, opts);

  // Build dedup index for x_metric_snapshot by (xPostId, impressions, bookmarks, newFollows)
  const seenSnapshots = new Set();
  const seenReplyIds = new Set();
  for (const ep of existing) {
    if (ep.kind === 'x_metric_snapshot' && ep.xPostId) {
      const o = ep.outcome || {};
      seenSnapshots.add(`${ep.xPostId}:${o.impressions ?? 0}:${o.bookmarks ?? 0}:${o.newFollows ?? 0}`);
    }
    if ((ep.kind === 'reply_feedback' || ep.type === 'reply_feedback') && ep.refId) {
      seenReplyIds.add(ep.refId);
    }
  }

  const articleById = new Map();
  for (const a of localMeta.articles) {
    const pid = a.xPostId || String(a.xUrl || '').match(/status\/(\d+)/)?.[1] || '';
    if (pid) articleById.set(pid, a);
  }
  const shortById = new Map();
  for (const s of localMeta.shortPosts) {
    const pid = s.xPostId || String(s.xUrl || '').match(/status\/(\d+)/)?.[1] || '';
    if (pid) shortById.set(pid, s);
  }
  const selfQuoteById = new Map();
  for (const sq of localMeta.selfQuotes) {
    if (sq.xPostId) selfQuoteById.set(sq.xPostId, sq);
  }
  const chronicleById = new Map();
  for (const c of localMeta.chronicles) {
    if (c.xPostId) chronicleById.set(c.xPostId, c);
  }

  let ingestedCount = 0;
  const enrichedRows = [];

  for (const row of report?.posts || []) {
    const pid = String(row.id || '').trim();
    const matchedArticle = articleById.get(pid) || null;
    const matchedShort = shortById.get(pid) || null;
    const matchedQuote = selfQuoteById.get(pid) || null;
    const matchedChronicle = chronicleById.get(pid) || null;

    const decodedMs = row.timestampMs ?? decodeSnowflakeMs(pid);
    const hourCN = row.hourCN ?? toBeijingHour(decodedMs);
    const dateDay = row.dateDay || toBeijingDateDay(decodedMs);

    const rawGenomeVersion =
      row.genomeVersion || matchedArticle?.genomeVersion || matchedShort?.genomeVersion || matchedChronicle?.genomeVersion || '';
    const rawHookType = row.hookType || matchedArticle?.hookType || matchedShort?.hookType || matchedQuote?.mode || 'organic';
    const enriched = {
      ...row,
      timestampMs: decodedMs,
      hourCN,
      dateDay,
      publishWindowCN: bucketBeijingWindow(hourCN),
      matchedArticle,
      matchedShort,
      matchedQuote,
      matchedChronicle,
      matchedLocal: Boolean(matchedArticle || matchedShort || matchedQuote || matchedChronicle || row.day != null),
      topicFingerprint: row.topicFingerprint || matchedArticle?.topicFingerprint || matchedShort?.topicFingerprint || '',
      // Keep unstamped legacy rows as "" so rsiCutoffDate quarantine is never bypassed; track lineage separately
      genomeVersion: rawGenomeVersion === 'legacy_pre_rsi' ? '' : rawGenomeVersion,
      lineage: rawGenomeVersion && rawGenomeVersion !== 'legacy_pre_rsi' ? 'rsi_stamped' : 'legacy_pre_rsi',
      hookType: normalizeHookType(rawHookType),
      rawHookType,
      category: matchedArticle?.category || matchedShort?.category || matchedChronicle?.quadrant || row.category || 'short-post',
      bodyChars: matchedArticle?.bodyChars || String(row.text || '').length,
      cadenceWarn: Boolean(row.cadenceWarn),
    };
    enrichedRows.push(enriched);

    const snapKey = `${pid}:${row.impressions ?? 0}:${row.bookmarks ?? 0}:${row.newFollows ?? 0}`;
    if (pid && !seenSnapshots.has(snapKey) && !opts.dryRun) {
      seenSnapshots.add(snapKey);
      const publishedAtIso = decodedMs ? new Date(decodedMs).toISOString() : dateDay ? `${dateDay}T00:00:00.000Z` : '';
      appendEpisode(
        {
          kind: 'x_metric_snapshot',
          lane: row.lane || (matchedArticle ? 'article' : matchedChronicle ? 'chronicle' : matchedQuote ? 'self_quote' : matchedShort ? 'short_post' : 'unattributed'),
          refId: matchedArticle?.id || matchedShort?.id || matchedChronicle?.handle || pid,
          xPostId: pid,
          dateDay,
          publishedAt: publishedAtIso,
          ingestedAt: new Date().toISOString(),
          topicFingerprint: enriched.topicFingerprint,
          genomeVersion: enriched.genomeVersion || genome.version,
          features: {
            category: enriched.category,
            hookType: enriched.hookType,
            lengthChars: enriched.bodyChars,
            publishHourCN: hourCN,
            publishWindowCN: enriched.publishWindowCN,
            dateDay,
          },
          outcome: {
            impressions: Number(row.impressions) || 0,
            likes: Number(row.likes) || 0,
            bookmarks: Number(row.bookmarks) || 0,
            replies: Number(row.replies) || 0,
            shares: Number(row.shares) || 0,
            newFollows: Number(row.newFollows) || 0,
            profileVisits: Number(row.profileVisits) || 0,
            detailExpands: Number(row.detailExpands) || 0,
          },
        },
        { ...opts, genome }
      );
      ingestedCount++;
    }
  }

  // Sync legacy data/replies/history.json into episodes if not already present
  for (const r of localMeta.replies) {
    if (!r?.id || seenReplyIds.has(r.id)) continue;
    seenReplyIds.add(r.id);
    if (!opts.dryRun) {
      appendEpisode(
        {
          kind: 'reply_feedback',
          lane: 'reply',
          refId: r.id,
          ts: r.createdAt || new Date().toISOString(),
          genomeVersion: r.genomeVersion || genome.version,
          features: {
            angleTitle: r.angleTitle || '',
            engineUsed: r.engineUsed || '',
            replyLength: String(r.replyText || '').length,
          },
          replyText: r.replyText || '',
          authorHandle: r.authorHandle || '',
          tweetUrl: r.tweetUrl || '',
        },
        { ...opts, genome }
      );
      ingestedCount++;
    }
  }

  return {
    report,
    enrichedRows,
    localMeta,
    ingestedCount,
    totalEpisodes: existing.length + ingestedCount,
  };
}
