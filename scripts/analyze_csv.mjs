#!/usr/bin/env node
/**
 * X Analytics 官方导出 CSV 合规分析器 v3.1（彻底修复 #02 按日概览误算 & #13 异构/无关 CSV 污染）
 * - 100% 离线解析官方导出 CSV，零爬虫、零 Cookie、零封号风险
 * - 严格按表头分类：
 *    1) daily_overview（按日汇总，如 account_overview_analytics.csv）：按自然日 YYYY-MM-DD 去重，取最新导出批次，绝不混入单帖统计，也不输出伪转化率或扑街篇数；
 *    2) post_detail（单帖明细，如 X Content Export CSV）：严格按精确 Post id / Tweet id / status/<id> 去重（绝不做模糊包含 "id" 匹配，彻底杜绝把 Video views 当 ID！）；
 *    3) invalid（无关表格如商品表）：直接拒绝入库，绝不污染现有报告！
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANALYTICS_DIR = path.join(ROOT, 'data', 'analytics');
const POSTS_DIR = path.join(ROOT, 'posts');
const SHORT_POSTS_PATH = path.join(ROOT, 'data', 'short_posts', 'latest.json');
const REPLIES_HISTORY_PATH = path.join(ROOT, 'data', 'replies', 'history.json');
const CHRONICLES_DIR = path.join(ROOT, 'chronicles');

const REVENUE_IMPRESSIONS_TARGET = 5_000_000;
const TWITTER_SNOWFLAKE_EPOCH_MS = 1288834974657n;

/**
 * Decode exact UTC epoch milliseconds from a 64-bit X (Twitter) Snowflake Post ID.
 * Pure offline math — zero network calls.
 */
export function decodeSnowflakeMs(id) {
  const clean = String(id ?? '').trim();
  if (!/^\d{15,20}$/.test(clean)) return null;
  try {
    const ms = Number((BigInt(clean) >> 22n) + TWITTER_SNOWFLAKE_EPOCH_MS);
    if (!Number.isFinite(ms)) return null;
    if (ms < Date.UTC(2010, 0, 1) || ms > Date.UTC(2100, 0, 1)) return null;
    return ms;
  } catch {
    return null;
  }
}

export function getBeijingHourFromMs(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 8 * 3600000).getUTCHours();
}

export function getBeijingDateDayFromMs(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}

export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return { headers: rows[0] || [], rows: [] };
  const headers = rows[0].map((h) => h.trim());
  const objs = rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (cols[idx] ?? '').trim();
    });
    return obj;
  });
  return { headers, rows: objs };
}

/**
 * Exact-name header lookup ONLY (no substring matching so "Video views" NEVER matches "id"!)
 */
function pickExact(obj, candidates) {
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    const exact = keys.find((k) => k.toLowerCase() === cand.toLowerCase());
    if (exact && obj[exact] !== undefined && obj[exact] !== '') return obj[exact];
  }
  return '';
}

function hasAnyHeader(headers, candidates) {
  const lowerSet = new Set(headers.map((h) => h.trim().toLowerCase()));
  return candidates.some((c) => lowerSet.has(c.toLowerCase()));
}

function parseStrictNum(v, { required = false, allowNegative = false } = {}) {
  const raw = String(v ?? '').trim();
  if (!raw) return { ok: !required, value: 0 };
  const cleaned = raw.replace(/,/g, '').replace(/%$/, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return { ok: false, value: null };
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { ok: false, value: null };
  if (!allowNegative && n < 0) return { ok: false, value: null };
  return { ok: true, value: n };
}

function toNum(v) {
  const r = parseStrictNum(v, { required: false, allowNegative: true });
  return r.ok ? r.value : 0;
}

function isValidCalendarYMD(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2006 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function normalizeDateDay(dateStr) {
  const raw = String(dateStr || '').trim();
  if (!raw) return '';
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidCalendarYMD(y, m, d)) return '';
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  // Reject bare malformed numeric dates like 2026-13-54 or 13/54/2026
  if (/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(raw)) return '';
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if (!isValidCalendarYMD(y, m, day)) return '';
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return '';
}

const OVERVIEW_METRIC_HEADERS = [
  ['Impressions', 'Views', '展示次数', '曝光'],
  ['Likes', '点赞'],
  ['Engagements', '互动次数', '总互动'],
  ['Bookmarks', '书签', '收藏'],
  ['Shares', 'Reposts', 'Retweets', '转发'],
  ['Reposts', 'Retweets', '转推'],
  ['Replies', '回复'],
  ['New follows', 'Follows', '新增关注'],
  ['Unfollows', '取消关注'],
  ['Profile visits', 'User profile clicks', '主页访问'],
  ['Create Post', '发帖数'],
  ['Detail Expands', 'Detail expands', '详情展开'],
  ['URL Clicks', 'URL clicks', '链接点击'],
  ['Hashtag Clicks', 'Hashtag clicks', '标签点击'],
  ['Permalink Clicks', 'Permalink clicks', '固定链接点击'],
  ['Media views', '媒体观看量'],
  ['Video views', '视频播放量'],
];

function validateAnalyticsRow(r, fileType) {
  const dateRaw = pickExact(r, ['Date', 'Time', 'Created at', '日期', '时间']);
  const dStr = normalizeDateDay(dateRaw);

  if (fileType === 'daily_overview') {
    if (!dStr) return { ok: false, reason: `无效日期「${dateRaw || '(空)'}」`, dateDay: '' };
    const impRaw = pickExact(r, ['Impressions', 'Views', '展示次数', '曝光']);
    const impCheck = parseStrictNum(impRaw, { required: true });
    if (!impCheck.ok) return { ok: false, reason: `无效曝光数值「${impRaw || '(空)'}」`, dateDay: dStr };
    for (const group of OVERVIEW_METRIC_HEADERS.slice(1)) {
      const val = pickExact(r, group);
      if (val !== '' && !parseStrictNum(val, { required: false }).ok) {
        return { ok: false, reason: `无效数值「${val}」(${group[0]})`, dateDay: dStr };
      }
    }
    return { ok: true, dateDay: dStr };
  }

  // post_detail
  const pid = pickExact(r, ['Post id', 'Tweet id', '帖子 ID', '推文 ID']);
  const plink = pickExact(r, ['Post Link', 'Tweet permalink', 'Permalink', '链接']);
  const ptext = pickExact(r, ['Post text', 'Tweet text', '帖子内容', '推文内容']);
  if (!pid && !plink && !ptext) return { ok: false, reason: '缺少帖子标识与内容', dateDay: dStr };
  if (dateRaw && !dStr) return { ok: false, reason: `无效日期「${dateRaw}」`, dateDay: '' };
  const impRaw = pickExact(r, ['Impressions', 'Views', '展示次数', '曝光']);
  if (impRaw !== '' && !parseStrictNum(impRaw, { required: false }).ok) {
    return { ok: false, reason: `无效曝光数值「${impRaw}」`, dateDay: dStr };
  }
  for (const group of OVERVIEW_METRIC_HEADERS.slice(1)) {
    const val = pickExact(r, group);
    if (val !== '' && !parseStrictNum(val, { required: false }).ok) {
      return { ok: false, reason: `无效数值「${val}」(${group[0]})`, dateDay: dStr };
    }
  }
  return { ok: true, dateDay: dStr };
}

/**
 * Parse stacked multi-section X Video Overview Analytics CSV:
 *   Section 1: "Video overview" -> Date,Views,Watch Time (ms),Completion Rate,Average Watch Time (ms),Estimated Revenue
 *   Section 2: "Your videos"    -> Uploaded on:,Video ID,Video title,Views,Duration,Video Link,Monetized,Estimated Revenue,Published date,Post Link
 */
export function parseVideoOverviewCsv(csvContent, filename = '') {
  const clean = String(csvContent || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = clean.split('\n');
  const parseLine = (line) => {
    const out = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i++;
          } else inQuotes = false;
        } else field += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ',') {
        out.push(field.trim());
        field = '';
      } else field += ch;
    }
    out.push(field.trim());
    return out;
  };

  let section = '';
  let headers = [];
  const daily = [];
  const videos = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const cols = parseLine(rawLine);
    if (cols.every((c) => c === '')) continue;
    const first = (cols[0] || '').toLowerCase();
    if (first === 'video overview') {
      section = 'daily_hdr';
      headers = [];
      continue;
    }
    if (first === 'your videos') {
      section = 'videos_hdr';
      headers = [];
      continue;
    }
    if (section === 'daily_hdr') {
      headers = cols;
      section = 'daily';
      continue;
    }
    if (section === 'videos_hdr') {
      headers = cols;
      section = 'videos';
      continue;
    }
    if (!headers.length) continue;
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });

    if (section === 'daily') {
      const dateDay = normalizeDateDay(pickExact(obj, ['Date', '日期']));
      if (!dateDay) continue;
      daily.push({
        dateDay,
        sourceFile: filename,
        views: toNum(pickExact(obj, ['Views', '播放量'])),
        watchTimeMs: toNum(pickExact(obj, ['Watch Time (ms)', '观看时长'])),
        completionRate: toNum(pickExact(obj, ['Completion Rate', '完播率'])),
        avgWatchTimeMs: toNum(pickExact(obj, ['Average Watch Time (ms)', '平均观看时长'])),
        estimatedRevenue: toNum(pickExact(obj, ['Estimated Revenue', '预估收入'])),
      });
    } else if (section === 'videos') {
      const videoId = pickExact(obj, ['Video ID', '视频 ID']);
      if (!videoId) continue;
      videos.push({
        videoId,
        uploadedOn: normalizeDateDay(pickExact(obj, ['Uploaded on:', 'Uploaded on', '上传日期'])),
        title: pickExact(obj, ['Video title', '标题']) || 'Untitled',
        views: toNum(pickExact(obj, ['Views', '播放量'])),
        duration: pickExact(obj, ['Duration', '时长']),
        videoLink: pickExact(obj, ['Video Link', '视频链接']),
        monetized: pickExact(obj, ['Monetized']) || 'No',
        estimatedRevenue: toNum(pickExact(obj, ['Estimated Revenue'])),
        publishedDate: normalizeDateDay(pickExact(obj, ['Published date'])),
        postLink: pickExact(obj, ['Post Link']),
        sourceFile: filename,
      });
    }
  }
  return { daily, videos };
}

/**
 * Classify & validate an X Analytics CSV strictly by headers before saving or aggregating.
 */
export function inspectAnalyticsCsv(csvContent, filename = '') {
  const cleanText = String(csvContent || '').replace(/^\uFEFF/, '');
  if (/^\s*Video overview\b/im.test(cleanText) && /Watch Time \(ms\)|Your videos/i.test(cleanText)) {
    const parsed = parseVideoOverviewCsv(cleanText, filename);
    const dates = parsed.daily.map((d) => d.dateDay).filter(Boolean).sort();
    const totalRows = parsed.daily.length + parsed.videos.length;
    if (totalRows === 0) {
      return {
        valid: false,
        fileType: 'invalid',
        reason: 'Video Overview CSV 缺少有效日数据或视频明细行',
        filename,
        validRows: 0,
        duplicateRows: 0,
        dateRange: null,
      };
    }
    return {
      valid: true,
      fileType: 'video_overview',
      filename,
      headers: ['Date', 'Views', 'Watch Time (ms)', 'Completion Rate', 'Average Watch Time (ms)', 'Estimated Revenue'],
      totalRows,
      validRows: totalRows,
      skippedRows: 0,
      invalidRows: [],
      dateRange: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    };
  }

  const { headers, rows } = parseCsv(csvContent);
  if (!headers.length || !rows.length) {
    return {
      valid: false,
      fileType: 'invalid',
      reason: 'CSV 为空或缺少有效数据行',
      filename,
      validRows: 0,
      duplicateRows: 0,
      dateRange: null,
    };
  }

  const hasPostIdentity = hasAnyHeader(headers, [
    'Post id', 'Tweet id', 'Post Link', 'Tweet permalink', 'Permalink', '帖子 ID', '推文 ID',
  ]);
  const hasPostText = hasAnyHeader(headers, [
    'Post text', 'Tweet text', '帖子内容', '推文内容',
  ]);
  const hasImpressions = hasAnyHeader(headers, ['Impressions', 'Views', '展示次数', '曝光']);
  const hasDate = hasAnyHeader(headers, ['Date', 'Time', 'Created at', '日期', '时间']);
  const hasOverviewMetrics = hasAnyHeader(headers, [
    'New follows', 'Follows', 'Likes', 'Engagements', 'Profile visits', 'Bookmarks', '新增关注', '点赞', '互动次数',
  ]);

  let fileType = 'invalid';
  if ((hasPostIdentity || hasPostText) && (hasImpressions || hasOverviewMetrics)) {
    fileType = 'post_detail';
  } else if (hasDate && hasImpressions && hasOverviewMetrics && !hasPostIdentity && !hasPostText) {
    fileType = 'daily_overview';
  }

  if (fileType === 'invalid') {
    return {
      valid: false,
      fileType: 'invalid',
      reason: `未识别为 X Analytics 官方导出表（检测到的列：${headers.slice(0, 6).join(', ')}）。请上传 X 后台导出的 Content 单帖明细 CSV 或 Account Overview 按日概览 CSV。`,
      filename,
      headers,
      validRows: 0,
      duplicateRows: 0,
      dateRange: null,
    };
  }

  const dates = [];
  let validRows = 0;
  const invalidRows = [];
  rows.forEach((r, idx) => {
    const rowNum = idx + 2; // 1-based line number including header
    const check = validateAnalyticsRow(r, fileType);
    if (check.ok) {
      validRows++;
      if (check.dateDay) dates.push(check.dateDay);
    } else {
      invalidRows.push({ row: rowNum, reason: check.reason });
    }
  });
  dates.sort();

  if (validRows === 0) {
    const detailMsg = invalidRows.slice(0, 3).map((x) => `第 ${x.row} 行：${x.reason}`).join('；');
    return {
      valid: false,
      fileType: 'invalid',
      reason: `所有数据行均无效（共 ${rows.length} 行）：${detailMsg || '未解析到有效日期或数值'}`,
      filename,
      totalRows: rows.length,
      validRows: 0,
      skippedRows: invalidRows.length,
      invalidRows: invalidRows.slice(0, 20),
      duplicateRows: 0,
      dateRange: null,
    };
  }

  return {
    valid: true,
    fileType,
    filename,
    headers,
    totalRows: rows.length,
    validRows,
    skippedRows: invalidRows.length,
    invalidRows: invalidRows.slice(0, 20),
    dateRange: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
  };
}

/**
 * Deterministic export batch ordering:
 * - Date-ranged exports (e.g. *_2026-12-14_2026-12-20.csv) sort by their end date / mtime
 *   so newer exports ALWAYS override older snapshots (e.g. account_overview_analytics__3_.csv)
 *   for overlapping calendar days.
 * - Legacy numbered exports without date ranges preserve batch order:
 *   account_overview_analytics.csv (0) < __1_ (1) < __2_ (2) < __3_ (3).
 */
function exportBatchSortKey(filename, fullPath) {
  const dateMatches = [...String(filename || '').matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
  const endDateStr = dateMatches.length ? dateMatches[dateMatches.length - 1] : '';
  const endDateMs = endDateStr ? Date.parse(`${endDateStr}T23:59:59Z`) : 0;
  const m = filename.match(/(?:__|\()(\d+)(?:_|\))/);
  const seq = m ? Number(m[1]) : 0;
  let mtime = 0;
  try {
    mtime = fs.statSync(fullPath).mtimeMs;
  } catch {}
  return { hasDate: endDateMs > 0 ? 1 : 0, endDateMs, seq, mtime, filename };
}

function extractStatusIdFromUrl(url = '') {
  const m = String(url || '').match(/status\/(\d+)/i);
  return m ? m[1] : '';
}

function normalizeTextForJoin(text = '') {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function loadLocalPostMetas() {
  if (!fs.existsSync(POSTS_DIR)) return [];
  const dirs = fs.readdirSync(POSTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const metas = [];
  for (const d of dirs) {
    const metaPath = path.join(POSTS_DIR, d.name, 'meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        metas.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')));
      } catch {}
    }
  }
  return metas;
}

function loadLocalShortPosts() {
  if (!fs.existsSync(SHORT_POSTS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(SHORT_POSTS_PATH, 'utf8'));
    return Array.isArray(parsed?.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

function loadLocalReplyHistory() {
  if (!fs.existsSync(REPLIES_HISTORY_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(REPLIES_HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed?.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

function loadLocalChronicles() {
  if (!fs.existsSync(CHRONICLES_DIR)) return [];
  const dirs = fs.readdirSync(CHRONICLES_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const list = [];
  for (const d of dirs) {
    const profilePath = path.join(CHRONICLES_DIR, d.name, 'profile.json');
    if (!fs.existsSync(profilePath)) continue;
    try {
      const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
      const handle = profile?.meta?.handle || d.name;
      const xPostUrl = profile?.meta?.xPostUrl || '';
      list.push({
        handle,
        issueNo: profile?.meta?.issueNo || '',
        displayName: profile?.meta?.displayName || handle,
        quadrant: profile?.meta?.quadrant || 'ai-oss-builder',
        series: profile?.meta?.series || 'X 的人物传',
        topicFingerprint: profile?.meta?.topicFingerprint || '',
        xPostUrl,
        xPostId: String(profile?.meta?.xPostId || '').trim() || extractStatusIdFromUrl(xPostUrl),
        genomeVersion: profile?.meta?.genomeVersion || '',
        route: profile?.meta?.route || `/c/${handle}`,
      });
    } catch {}
  }
  return list;
}

function buildSelfQuoteIndex(metas = []) {
  const quotes = [];
  for (const m of metas) {
    if (!Array.isArray(m.selfQuotes)) continue;
    for (const sq of m.selfQuotes) {
      quotes.push({
        ...sq,
        quotePostId: extractStatusIdFromUrl(sq.quoteUrl),
        pillarPostId: m.id || m.folder || '',
        pillarDay: m.day ?? null,
        pillarCategory: m.category || 'ai-lab',
        topicFingerprint: m.topicFingerprint || '',
        genomeVersion: sq.genomeVersion || m.genomeVersion || '',
      });
    }
  }
  return quotes;
}

/**
 * Heuristic reply detector for X Content Export CSV rows that are NOT matched to any
 * local original post/article/chronicle/self-quote. Prevents conversational replies
 * ("好的👌", "牛逼~", "@user ...") from polluting short-post KPIs.
 */
export function isLikelyReplyRow(text = '') {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (/^@[A-Za-z0-9_]+/.test(trimmed)) return true;
  if (/(?:https?:\/\/)?(?:x\.com|twitter\.com)\/i\/article\/\S*/i.test(trimmed)) return false;
  if (/https?:\/\/\S+/i.test(trimmed)) return false;
  if (/#[^\s#]+/.test(trimmed)) return false;
  if (/Day\s*\d+\/90|保姆级|长文|全流程|公开实验|实测报告/i.test(trimmed)) return false;
  if (/\n\s*\n/.test(trimmed) || /(?:^|\n)\s*(?:•|-|\d+\.)\s+/.test(trimmed)) return false;

  const singleLine = trimmed.replace(/\s+/g, ' ');
  const len = Array.from(singleLine).length;
  const hasStrongTrunk = /(claude|gemini|gpt|deepseek|agent|mcp|github|开源|工作台|工作流|跑分|显存|教程|源码|脚本)/i.test(singleLine);

  // Pure short pleasantry / conversational reaction
  if (/^(?:好的|好呀|好滴|牛逼|牛哇|不客气|感谢|谢谢|哈哈|嘿嘿|对[，,。！!]|是的|确实|同感|一起加油|加油|支持|太牛|太强|厉害|赞[！!~]?|学到了|收到|明白|可以的|没问题|有道理|笑死|绷不住|冲[！!~]?|来啦|打卡|已关注|那肯定的|那确实|那就|有的[，,]|刚开始[，,]|我今天好像|现在越来越|让子弹|这和\d+)/i.test(singleLine) && len <= 45) {
    return true;
  }
  // Short single-line banter without technical trunk signal (<= 26 chars)
  if (len <= 26 && !hasStrongTrunk) {
    return true;
  }
  // Conversational English reply cues (short single-paragraph response)
  if (/^(?:wild\.|nice[!.,\s]|congrats|thanks|thank you|agreed|totally|love this|great point|exactly|true[.,!]|same here|fair point|good catch)/i.test(singleLine) && len <= 220) {
    return true;
  }
  // Direct second-person conversational reply without multi-paragraph structure
  if (/^(?:你说的|你说得|你这个|我觉得你|好奇|请问|请问一下|认同你|同意你|换作我也|先投|我先投)/i.test(singleLine) && len <= 120) {
    return true;
  }
  return false;
}

export function normalizePostDetailRecord(raw) {
  const idExact = pickExact(raw, ['Post id', 'Tweet id', '帖子 ID', '推文 ID']);
  const link = pickExact(raw, ['Post Link', 'Tweet permalink', 'Permalink', '链接']);
  const dateStr = pickExact(raw, ['Date', 'Time', 'Created at', '日期', '时间']);
  const text = pickExact(raw, ['Post text', 'Tweet text', '帖子内容', '推文内容']);
  const impressions = toNum(pickExact(raw, ['Impressions', 'Views', '展示次数', '曝光']));
  const likes = toNum(pickExact(raw, ['Likes', '点赞']));
  const engagements = toNum(pickExact(raw, ['Engagements', '互动次数', '总互动']));
  const bookmarks = toNum(pickExact(raw, ['Bookmarks', '书签', '收藏']));
  const reposts = toNum(pickExact(raw, ['Reposts', 'Retweets', '转推']));
  const sharesRaw = toNum(pickExact(raw, ['Shares', '转发']));
  const shares = sharesRaw || reposts;
  const replies = toNum(pickExact(raw, ['Replies', '回复']));
  const newFollows = toNum(pickExact(raw, ['New follows', 'Follows', '新增关注']));
  const profileVisits = toNum(pickExact(raw, ['Profile visits', 'User profile clicks', '主页访问']));
  const detailExpands = toNum(pickExact(raw, ['Detail Expands', 'Detail expands', '详情展开']));
  const urlClicks = toNum(pickExact(raw, ['URL Clicks', 'URL clicks', '链接点击']));
  const hashtagClicks = toNum(pickExact(raw, ['Hashtag Clicks', 'Hashtag clicks', '标签点击']));
  const permalinkClicks = toNum(pickExact(raw, ['Permalink Clicks', 'Permalink clicks', '固定链接点击']));
  const mediaViews = toNum(pickExact(raw, ['Media views', '媒体观看量']));
  const videoViews = toNum(pickExact(raw, ['Video views', '视频播放量']));

  const linkId = link.match(/status\/(\d+)/)?.[1] ?? '';
  const canonicalId = idExact || linkId;
  const extractedId = canonicalId || (dateStr && text ? `${dateStr}_${text.slice(0, 28)}` : '');
  if (!extractedId) return null;

  const csvHasTime = /\d{1,2}:\d{2}/.test(dateStr);
  const parsedDate = dateStr ? new Date(dateStr) : null;
  const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
  const snowflakeMs = !csvHasTime ? decodeSnowflakeMs(canonicalId) : null;

  let timestampMs = null;
  let hasTimeComponent = false;
  let timestampSource = 'none';
  if (validDate && csvHasTime) {
    timestampMs = validDate.getTime();
    hasTimeComponent = true;
    timestampSource = 'csv';
  } else if (snowflakeMs !== null) {
    timestampMs = snowflakeMs;
    hasTimeComponent = true;
    timestampSource = 'snowflake';
  }

  const hourCN = timestampMs !== null ? getBeijingHourFromMs(timestampMs) : null;
  const dateDay =
    normalizeDateDay(dateStr) ||
    (timestampMs !== null ? getBeijingDateDayFromMs(timestampMs) : validDate ? validDate.toISOString().slice(0, 10) : dateStr.slice(0, 10));

  const trimmedText = text.trim();
  const isXArticleCard = /^(?:https?:\/\/)?(?:x\.com|twitter\.com)\/i\/article\/\S*$/i.test(trimmedText);
  const isBareArticleLink = /^https?:\/\/t\.co\/\S*$/i.test(trimmedText);
  const isLongForm = isXArticleCard || /x\.com\/i\/article|Day\s*\d+\/90|长文|保姆级|全流程|实测/i.test(trimmedText);
  const isNightPost = hourCN !== null && (hourCN >= 23 || hourCN < 6);
  const hasTrunkKeyword = /(ai|agent|claude|gemini|gpt|deepseek|开源|实测|工作台|工作流|前端|代码|脚本|教程|避坑|工具|模型|90天|复盘|长文)/i.test(text);

  return {
    id: extractedId,
    link,
    date: timestampMs !== null ? new Date(timestampMs).toISOString() : validDate ? validDate.toISOString() : dateStr,
    timestampMs,
    timestampSource,
    hasTimeComponent,
    dateDay,
    hourCN,
    text,
    impressions,
    likes,
    engagements: engagements || likes + bookmarks + shares + replies,
    bookmarks,
    shares,
    reposts,
    replies,
    newFollows,
    profileVisits,
    detailExpands,
    urlClicks,
    hashtagClicks,
    permalinkClicks,
    mediaViews,
    videoViews,
    isXArticleCard,
    isBareArticleLink,
    isLongForm,
    isNightPost,
    hasTrunkKeyword,
  };
}

function normalizeOverviewDayRecord(raw, batchName) {
  const dateStr = pickExact(raw, ['Date', '日期']);
  const dateDay = normalizeDateDay(dateStr);
  if (!dateDay) return null;
  return {
    dateDay,
    sourceFile: batchName,
    impressions: toNum(pickExact(raw, ['Impressions', 'Views', '展示次数', '曝光'])),
    likes: toNum(pickExact(raw, ['Likes', '点赞'])),
    engagements: toNum(pickExact(raw, ['Engagements', '互动次数', '总互动'])),
    bookmarks: toNum(pickExact(raw, ['Bookmarks', '书签', '收藏'])),
    shares: toNum(pickExact(raw, ['Shares', 'Reposts', 'Retweets', '转发'])),
    replies: toNum(pickExact(raw, ['Replies', '回复'])),
    newFollows: toNum(pickExact(raw, ['New follows', 'Follows', '新增关注'])),
    unfollows: toNum(pickExact(raw, ['Unfollows', '取消关注'])),
    profileVisits: toNum(pickExact(raw, ['Profile visits', 'User profile clicks', '主页访问'])),
    createPost: toNum(pickExact(raw, ['Create Post', '发帖数'])),
    videoViews: toNum(pickExact(raw, ['Video views', '视频播放量'])),
  };
}

export function analyzeAnalyticsCsvs() {
  fs.mkdirSync(ANALYTICS_DIR, { recursive: true });
  const csvFiles = fs
    .readdirSync(ANALYTICS_DIR)
    .filter((f) => f.toLowerCase().endsWith('.csv') && !f.startsWith('sample_template'));

  if (csvFiles.length === 0) {
    const emptyReport = {
      generatedAt: new Date().toISOString(),
      mode: 'empty',
      csvFiles: [],
      overviewFiles: [],
      detailFiles: [],
      ignoredFiles: [],
      totalPosts: 0,
      summary: null,
      overviewSummary: null,
      dailyOverview: [],
      recommendations: [
        '目前 data/analytics/ 目录还没有你的官方 X Analytics CSV 文件。',
        '请登录 X Premium → Analytics → Content → 点击 Export CSV（单帖明细），或 Overview Export（按日概览），拖入工作台即可自动区分并离线分析。',
      ],
      posts: [],
    };
    fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.json'), JSON.stringify(emptyReport, null, 2) + '\n', 'utf8');
    return emptyReport;
  }

  // Sort files deterministically so later export batches (date-ranged or higher seq/mtime) override earlier snapshots
  const sortedFiles = [...csvFiles].sort((a, b) => {
    const ka = exportBatchSortKey(a, path.join(ANALYTICS_DIR, a));
    const kb = exportBatchSortKey(b, path.join(ANALYTICS_DIR, b));
    return (
      ka.hasDate - kb.hasDate ||
      ka.endDateMs - kb.endDateMs ||
      ka.seq - kb.seq ||
      ka.mtime - kb.mtime ||
      ka.filename.localeCompare(kb.filename)
    );
  });

  const overviewFiles = [];
  const detailFiles = [];
  const videoFiles = [];
  const ignoredFiles = [];
  const overviewByDay = new Map();
  const detailById = new Map();
  const videoDailyByDay = new Map();
  const videosById = new Map();

  for (const file of sortedFiles) {
    const fullPath = path.join(ANALYTICS_DIR, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    const check = inspectAnalyticsCsv(content, file);
    if (!check.valid) {
      ignoredFiles.push({ file, reason: check.reason });
      continue;
    }
    if (check.fileType === 'video_overview') {
      videoFiles.push(file);
      const parsed = parseVideoOverviewCsv(content, file);
      for (const d of parsed.daily) {
        // Latest batch wins per calendar day (no double-counting across overlapping exports)
        videoDailyByDay.set(d.dateDay, d);
      }
      for (const v of parsed.videos) {
        const prev = videosById.get(v.videoId);
        if (!prev || v.views >= prev.views) {
          videosById.set(v.videoId, v);
        }
      }
      continue;
    }
    const { rows } = parseCsv(content);
    if (check.fileType === 'daily_overview') {
      overviewFiles.push(file);
      for (const raw of rows) {
        if (!validateAnalyticsRow(raw, 'daily_overview').ok) continue;
        const rec = normalizeOverviewDayRecord(raw, file);
        if (!rec) continue;
        // Take latest export batch for each calendar day (never duplicate across overlapping exports!)
        overviewByDay.set(rec.dateDay, rec);
      }
    } else if (check.fileType === 'post_detail') {
      detailFiles.push(file);
      for (const raw of rows) {
        if (!validateAnalyticsRow(raw, 'post_detail').ok) continue;
        const rec = normalizePostDetailRecord(raw);
        if (!rec) continue;
        const prev = detailById.get(rec.id);
        if (!prev || rec.impressions >= prev.impressions) {
          detailById.set(rec.id, rec);
        }
      }
    }
  }

  // 0) Aggregate Video Overview separately (never mixed with overview or post_detail!)
  const videoDaily = [...videoDailyByDay.values()].sort((a, b) => a.dateDay.localeCompare(b.dateDay));
  const videos = [...videosById.values()].sort((a, b) => b.views - a.views);
  let videoSummary = null;
  if (videoDaily.length > 0 || videos.length > 0) {
    const totalViews = videoDaily.reduce((acc, r) => acc + r.views, 0);
    const totalWatchTimeMs = videoDaily.reduce((acc, r) => acc + r.watchTimeMs, 0);
    const activeDays = videoDaily.filter((r) => r.views > 0);
    const avgCompletionRate = activeDays.length
      ? Number((activeDays.reduce((acc, r) => acc + r.completionRate, 0) / activeDays.length).toFixed(2))
      : 0;
    const avgWatchTimeMs = totalViews > 0 ? Math.round(totalWatchTimeMs / totalViews) : 0;
    videoSummary = {
      daysCount: videoDaily.length,
      dateRange: videoDaily.length ? { from: videoDaily[0].dateDay, to: videoDaily[videoDaily.length - 1].dateDay } : null,
      totalViews,
      totalWatchTimeMs,
      totalWatchTimeSec: Number((totalWatchTimeMs / 1000).toFixed(1)),
      avgCompletionRate,
      avgWatchTimeMs,
      videosCount: videos.length,
      topVideos: videos.slice(0, 6),
    };
  }

  // 1) Aggregate Daily Overview separately (pure calendar-day stats, ZERO fake post-level guesses)
  const dailyOverview = [...overviewByDay.values()].sort((a, b) => a.dateDay.localeCompare(b.dateDay));
  let overviewSummary = null;
  if (dailyOverview.length > 0) {
    const dSum = (fn) => dailyOverview.reduce((acc, r) => acc + fn(r), 0);
    const totalImpressions = dSum((r) => r.impressions);
    const totalLikes = dSum((r) => r.likes);
    const totalBookmarks = dSum((r) => r.bookmarks);
    const totalEngagements = dSum((r) => r.engagements);
    const totalNewFollows = dSum((r) => r.newFollows);
    const totalUnfollows = dSum((r) => r.unfollows);
    const totalProfileVisits = dSum((r) => r.profileVisits);
    const totalPostsCreated = dSum((r) => r.createPost);
    overviewSummary = {
      daysCount: dailyOverview.length,
      dateRange: { from: dailyOverview[0].dateDay, to: dailyOverview[dailyOverview.length - 1].dateDay },
      totalImpressions,
      avgDailyImpressions: Math.round(totalImpressions / dailyOverview.length),
      totalLikes,
      totalBookmarks,
      totalEngagements,
      totalNewFollows,
      totalUnfollows,
      netFollows: totalNewFollows - totalUnfollows,
      totalProfileVisits,
      totalPostsCreated,
      bookmarkToLikeRatio: totalLikes > 0 ? Number((totalBookmarks / totalLikes).toFixed(2)) : 0,
      avgBookmarkPer1k: totalImpressions > 0 ? Number(((totalBookmarks / totalImpressions) * 1000).toFixed(2)) : 0,
      avgFollowPer1k: totalImpressions > 0 ? Number(((totalNewFollows / totalImpressions) * 1000).toFixed(2)) : 0,
      revenueTargetImpressions: REVENUE_IMPRESSIONS_TARGET,
      revenueProgressPct: Number(Math.min(100, (totalImpressions / REVENUE_IMPRESSIONS_TARGET) * 100).toFixed(2)),
    };
  }

  // 2) Aggregate Single-Post Details separately (NEVER summed with dailyOverview!)
  const metas = loadLocalPostMetas();
  const selfQuotes = buildSelfQuoteIndex(metas);
  const shortPosts = loadLocalShortPosts();
  const replyHistory = loadLocalReplyHistory();
  const chronicles = loadLocalChronicles();

  const posts = [...detailById.values()].map((p) => {
    const normText = normalizeTextForJoin(p.text);
    const matchedChronicle = chronicles.find(
      (c) =>
        (c.xPostId && c.xPostId === p.id) ||
        (c.xPostUrl && p.link && c.xPostUrl.includes(p.id)) ||
        (c.issueNo && p.text.includes(c.issueNo) && /人物传|chronicles/i.test(p.text))
    );
    const matchedMeta = metas.find(
      (m) =>
        (m.xPostId && m.xPostId === p.id) ||
        (m.xUrl && p.link && m.xUrl.includes(p.id)) ||
        (m.shortTitle && p.text.includes(m.shortTitle))
    );
    const matchedSelfQuote = selfQuotes.find(
      (sq) =>
        (sq.quotePostId && sq.quotePostId === p.id) ||
        (sq.quoteUrl && p.link && sq.quoteUrl.includes(p.id))
    );
    const matchedShortPost = shortPosts.find(
      (sp) =>
        (sp.xPostId && sp.xPostId === p.id) ||
        (sp.xUrl && p.link && sp.xUrl.includes(p.id)) ||
        (normText.length >= 16 && sp.mainText && normalizeTextForJoin(sp.mainText).startsWith(normText.slice(0, 24)))
    );
    const matchedReply = replyHistory.find(
      (r) =>
        (r.replyXPostId && r.replyXPostId === p.id) ||
        (normText.length >= 4 && r.replyText && normalizeTextForJoin(r.replyText) === normText)
    );

    // Strict 6-lane classification: article | short_post | self_quote | chronicle | reply | unattributed_short
    // NEVER drop x.com/i/article/... or locally matched rows; isolate replies into lane="reply"
    let lane = 'unattributed_short';
    let matchedEntity = null;
    if (matchedChronicle) {
      lane = 'chronicle';
      matchedEntity = { type: 'chronicle', id: matchedChronicle.handle, issueNo: matchedChronicle.issueNo };
    } else if (matchedMeta || p.isXArticleCard || p.isLongForm) {
      lane = 'article';
      if (matchedMeta) matchedEntity = { type: 'article', id: matchedMeta.id || matchedMeta.folder || '' };
    } else if (matchedSelfQuote || (matchedShortPost && (matchedShortPost.pumpMode || matchedShortPost.pillarPostId))) {
      lane = 'self_quote';
      matchedEntity = matchedSelfQuote
        ? { type: 'self_quote', id: matchedSelfQuote.id || '', pillarPostId: matchedSelfQuote.pillarPostId }
        : { type: 'self_quote', id: matchedShortPost.id || '', pillarPostId: matchedShortPost.pillarPostId || '' };
    } else if (matchedShortPost) {
      lane = 'short_post';
      matchedEntity = { type: 'short_post', id: matchedShortPost.id || '' };
    } else if (matchedReply || isLikelyReplyRow(p.text)) {
      lane = 'reply';
      if (matchedReply) matchedEntity = { type: 'reply', id: matchedReply.id || '', angleTitle: matchedReply.angleTitle || '' };
    }

    const engagementRate = p.impressions > 0 ? (p.engagements / p.impressions) * 100 : 0;
    const bookmarkPer1k = p.impressions > 0 ? (p.bookmarks / p.impressions) * 1000 : 0;
    const followPer1k = p.impressions > 0 ? (p.newFollows / p.impressions) * 1000 : 0;
    const bookmarkToLikeRatio = p.likes > 0 ? p.bookmarks / p.likes : p.bookmarks > 0 ? p.bookmarks : 0;
    const followPerVisit = p.profileVisits > 0 ? (p.newFollows / p.profileVisits) * 100 : null;
    const isHighDemandGem = lane !== 'reply' && p.bookmarks >= 5 && bookmarkToLikeRatio >= 1.0;

    return {
      ...p,
      lane,
      matchedEntity,
      day: matchedMeta?.day ?? matchedSelfQuote?.pillarDay ?? null,
      category:
        matchedChronicle?.quadrant ??
        matchedMeta?.category ??
        matchedSelfQuote?.pillarCategory ??
        (lane === 'article' ? 'long-form' : lane === 'reply' ? 'reply' : 'short-post'),
      hookType:
        matchedMeta?.hookType ??
        matchedSelfQuote?.mode ??
        matchedShortPost?.pumpMode ??
        matchedShortPost?.formulaId ??
        (matchedReply?.angleTitle ? 'reply-copilot' : p.isBareArticleLink ? 'bare-link' : 'organic'),
      topicFingerprint:
        matchedChronicle?.topicFingerprint ||
        matchedMeta?.topicFingerprint ||
        matchedSelfQuote?.topicFingerprint ||
        matchedShortPost?.topicFingerprint ||
        '',
      archetype: matchedMeta?.archetype || '',
      quadrant: matchedChronicle?.quadrant || '',
      chronicleHandle: matchedChronicle?.handle || '',
      series: matchedChronicle?.series || matchedMeta?.series || '',
      genomeVersion:
        matchedChronicle?.genomeVersion ||
        matchedMeta?.genomeVersion ||
        matchedSelfQuote?.genomeVersion ||
        matchedShortPost?.genomeVersion ||
        '',
      replyAngleTitle: matchedReply?.angleTitle || '',
      replyEngineUsed: matchedReply?.engineUsed || '',
      engagementRate: Number(engagementRate.toFixed(2)),
      bookmarkPer1k: Number(bookmarkPer1k.toFixed(2)),
      followPer1k: Number(followPer1k.toFixed(2)),
      bookmarkToLikeRatio: Number(bookmarkToLikeRatio.toFixed(2)),
      followPerVisit: followPerVisit !== null ? Number(followPerVisit.toFixed(2)) : null,
      isHighDemandGem,
    };
  });

  // Isolate replies so they NEVER pollute original-post cadence, flop rate, or time-window KPIs
  const originalPosts = posts.filter((p) => p.lane !== 'reply');
  const replyPosts = posts.filter((p) => p.lane === 'reply');

  const datedPosts = originalPosts.filter((p) => p.timestampMs !== null).sort((a, b) => a.timestampMs - b.timestampMs);
  const burstWarnings = [];
  const burstIds = new Set();
  for (let i = 1; i < datedPosts.length; i++) {
    const prev = datedPosts[i - 1];
    const curr = datedPosts[i];
    const gapMin = Math.round((curr.timestampMs - prev.timestampMs) / 60000);
    if (gapMin >= 0 && gapMin < 120) {
      burstIds.add(curr.id);
      burstWarnings.push({
        gapMinutes: gapMin,
        firstDate: prev.dateDay,
        firstText: prev.text.replace(/\n/g, ' ').slice(0, 40),
        secondDate: curr.dateDay,
        secondText: curr.text.replace(/\n/g, ' ').slice(0, 40),
        secondImpressions: curr.impressions,
      });
    }
  }
  for (const p of posts) {
    p.cadenceWarn = burstIds.has(p.id);
  }

  const nightLongFormWarnings = originalPosts
    .filter((p) => (p.lane === 'article' || p.lane === 'chronicle' || p.isLongForm) && p.isNightPost)
    .map((p) => ({
      dateDay: p.dateDay,
      hourCN: p.hourCN,
      impressions: p.impressions,
      text: p.text.replace(/\n/g, ' ').slice(0, 50),
    }));

  const flopPosts = originalPosts
    .filter((p) => p.impressions > 0 && p.impressions < 2000)
    .sort((a, b) => a.impressions - b.impressions)
    .map((p) => {
      const reasons = [];
      if (p.isBareArticleLink) reasons.push('裸发链接无钩子');
      if (!p.hasTrunkKeyword && !p.isXArticleCard) reasons.push('疑似偏离树干/碎碎念');
      if (p.isNightPost) reasons.push(`深夜发布(${p.hourCN}点)`);
      if (burstIds.has(p.id)) reasons.push('连发间隔<2h触发衰减');
      if (/https?:\/\/\S+/i.test(p.text) && !p.isBareArticleLink && !p.isXArticleCard) reasons.push('主推带外链降权');
      if (reasons.length === 0) reasons.push('首行钩子或收藏价值偏弱');
      return {
        dateDay: p.dateDay,
        lane: p.lane,
        impressions: p.impressions,
        likes: p.likes,
        bookmarks: p.bookmarks,
        bookmarkToLikeRatio: p.bookmarkToLikeRatio,
        text: p.text.replace(/\n/g, ' ').slice(0, 60),
        reasons,
      };
    });

  posts.sort((a, b) => b.impressions - a.impressions);

  let detailSummary = null;
  let replySummary = null;
  const highDemandGems = originalPosts
    .filter((p) => p.isHighDemandGem)
    .sort((a, b) => b.bookmarkToLikeRatio - a.bookmarkToLikeRatio);

  let positiveFeedbackSeeds = [];
  let byCategory = [];
  let byLane = [];
  let byQuadrant = [];
  let byTimeWindow = [];

  if (posts.length > 0) {
    const sum = (arr, fn) => arr.reduce((acc, p) => acc + fn(p), 0);
    const totalImpressions = sum(posts, (p) => p.impressions);
    const totalEngagements = sum(posts, (p) => p.engagements);
    const totalBookmarks = sum(posts, (p) => p.bookmarks);
    const totalNewFollows = sum(posts, (p) => p.newFollows);
    const totalLikes = sum(posts, (p) => p.likes);
    const totalProfileVisits = sum(posts, (p) => p.profileVisits);

    const origBase = originalPosts.length > 0 ? originalPosts : posts;
    const origImpressions = sum(origBase, (p) => p.impressions);
    const origBookmarks = sum(origBase, (p) => p.bookmarks);
    const origLikes = sum(origBase, (p) => p.likes);
    const origNewFollows = sum(origBase, (p) => p.newFollows);
    const origProfileVisits = sum(origBase, (p) => p.profileVisits);
    const origEngagements = sum(origBase, (p) => p.engagements);

    const avgImpBase = origImpressions / Math.max(1, origBase.length);
    positiveFeedbackSeeds = origBase
      .filter((p) => p.isHighDemandGem || (p.impressions >= Math.max(3000, avgImpBase * 1.5) && p.bookmarks >= 3))
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 5)
      .map((p) => ({
        dateDay: p.dateDay,
        lane: p.lane,
        impressions: p.impressions,
        bookmarks: p.bookmarks,
        likes: p.likes,
        bookmarkToLikeRatio: p.bookmarkToLikeRatio,
        newFollows: p.newFollows,
        text: p.text.replace(/\n/g, ' ').slice(0, 62),
        nextAction:
          '别急着换题材！翻这条帖子评论区读者问得最多的问题，顺着同一交集连打 3 篇系列长文（模板拆解 → 极端场景压测 → 新手排障大全）',
      }));

    if (replyPosts.length > 0) {
      const rImp = sum(replyPosts, (p) => p.impressions);
      const rLikes = sum(replyPosts, (p) => p.likes);
      const rEng = sum(replyPosts, (p) => p.engagements);
      const rFlw = sum(replyPosts, (p) => p.newFollows);
      replySummary = {
        totalReplies: replyPosts.length,
        totalImpressions: rImp,
        avgImpressions: Math.round(rImp / replyPosts.length),
        totalLikes: rLikes,
        totalEngagements: rEng,
        totalNewFollows: rFlw,
        matchedCopilotCount: replyPosts.filter((p) => p.matchedEntity?.type === 'reply').length,
      };
    }

    detailSummary = {
      totalPosts: posts.length,
      originalPostsCount: originalPosts.length,
      replyPostsCount: replyPosts.length,
      snowflakeDecodedCount: posts.filter((p) => p.timestampSource === 'snowflake').length,
      totalImpressions,
      originalImpressions: origImpressions,
      avgImpressions: Math.round(origImpressions / Math.max(1, origBase.length)),
      totalLikes,
      totalBookmarks,
      totalNewFollows,
      totalProfileVisits,
      avgEngagementRate: origImpressions > 0 ? Number(((origEngagements / origImpressions) * 100).toFixed(2)) : 0,
      avgBookmarkPer1k: origImpressions > 0 ? Number(((origBookmarks / origImpressions) * 1000).toFixed(2)) : 0,
      avgFollowPer1k: origImpressions > 0 ? Number(((origNewFollows / origImpressions) * 1000).toFixed(2)) : 0,
      bookmarkToLikeRatio: origLikes > 0 ? Number((origBookmarks / origLikes).toFixed(2)) : 0,
      followPerVisitRate: origProfileVisits > 0 ? Number(((origNewFollows / origProfileVisits) * 100).toFixed(2)) : null,
      highDemandGemsCount: highDemandGems.length,
      flopPostsCount: flopPosts.length,
      flopRatePct: originalPosts.length > 0 ? Number(((flopPosts.length / originalPosts.length) * 100).toFixed(1)) : 0,
      burstWarningsCount: burstWarnings.length,
      nightLongFormCount: nightLongFormWarnings.length,
      revenueTargetImpressions: REVENUE_IMPRESSIONS_TARGET,
      revenueProgressPct: Number(Math.min(100, (totalImpressions / REVENUE_IMPRESSIONS_TARGET) * 100).toFixed(2)),
    };

    const ALL_LANES = ['article', 'short_post', 'self_quote', 'chronicle', 'reply', 'unattributed_short'];
    const laneMap = new Map(ALL_LANES.map((l) => [l, []]));
    for (const p of posts) {
      const arr = laneMap.get(p.lane) || [];
      arr.push(p);
      laneMap.set(p.lane, arr);
    }
    byLane = ALL_LANES.map((lane) => {
      const list = laneMap.get(lane) || [];
      const imp = list.reduce((a, b) => a + b.impressions, 0);
      const bm = list.reduce((a, b) => a + b.bookmarks, 0);
      const lk = list.reduce((a, b) => a + b.likes, 0);
      const nf = list.reduce((a, b) => a + b.newFollows, 0);
      const pv = list.reduce((a, b) => a + b.profileVisits, 0);
      return {
        lane,
        count: list.length,
        totalImpressions: imp,
        avgImpressions: list.length ? Math.round(imp / list.length) : 0,
        bookmarks: bm,
        likes: lk,
        bookmarkPer1k: imp > 0 ? Number(((bm / imp) * 1000).toFixed(2)) : 0,
        bookmarkToLikeRatio: lk > 0 ? Number((bm / lk).toFixed(2)) : 0,
        newFollows: nf,
        profileVisits: pv,
      };
    });

    const catMap = new Map();
    for (const p of originalPosts) {
      const arr = catMap.get(p.category) || [];
      arr.push(p);
      catMap.set(p.category, arr);
    }
    byCategory = [...catMap.entries()]
      .map(([category, list]) => {
        const imp = list.reduce((a, b) => a + b.impressions, 0);
        const bm = list.reduce((a, b) => a + b.bookmarks, 0);
        const lk = list.reduce((a, b) => a + b.likes, 0);
        const nf = list.reduce((a, b) => a + b.newFollows, 0);
        return {
          category,
          count: list.length,
          avgImpressions: Math.round(imp / list.length),
          bookmarkPer1k: imp > 0 ? Number(((bm / imp) * 1000).toFixed(2)) : 0,
          bookmarkToLikeRatio: lk > 0 ? Number((bm / lk).toFixed(2)) : 0,
          newFollows: nf,
        };
      })
      .sort((a, b) => b.avgImpressions - a.avgImpressions);

    const quadMap = new Map();
    for (const p of posts) {
      if (p.lane !== 'chronicle') continue;
      const q = p.quadrant || p.category || 'ai-oss-builder';
      const arr = quadMap.get(q) || [];
      arr.push(p);
      quadMap.set(q, arr);
    }
    byQuadrant = [...quadMap.entries()]
      .map(([quadrant, list]) => {
        const imp = list.reduce((a, b) => a + b.impressions, 0);
        const bm = list.reduce((a, b) => a + b.bookmarks, 0);
        const lk = list.reduce((a, b) => a + b.likes, 0);
        const nf = list.reduce((a, b) => a + b.newFollows, 0);
        const pv = list.reduce((a, b) => a + b.profileVisits, 0);
        return {
          quadrant,
          count: list.length,
          totalImpressions: imp,
          avgImpressions: Math.round(imp / list.length),
          bookmarks: bm,
          likes: lk,
          bookmarkPer1k: imp > 0 ? Number(((bm / imp) * 1000).toFixed(2)) : 0,
          bookmarkToLikeRatio: lk > 0 ? Number((bm / lk).toFixed(2)) : 0,
          newFollows: nf,
          profileVisits: pv,
        };
      })
      .sort((a, b) => b.avgImpressions - a.avgImpressions);

    const hourBuckets = [
      { label: '上午黄金 (10-12点)', range: [10, 12], posts: [] },
      { label: '午后错峰 (13-17点)', range: [13, 17], posts: [] },
      { label: '晚间黄金 (18-21点)', range: [18, 21], posts: [] },
      { label: '早间/晚尾 (06-09,22点)', range: [6, 9], extra: [22], posts: [] },
      { label: '深夜禁区 (23-05点)', range: [23, 5], posts: [] },
    ];
    for (const p of originalPosts) {
      if (p.hourCN === null) continue;
      const b = hourBuckets.find((bk) => {
        if (bk.extra && bk.extra.includes(p.hourCN)) return true;
        return bk.range[0] <= bk.range[1]
          ? p.hourCN >= bk.range[0] && p.hourCN <= bk.range[1]
          : p.hourCN >= bk.range[0] || p.hourCN <= bk.range[1];
      });
      if (b) b.posts.push(p);
    }
    byTimeWindow = hourBuckets.map((b) => ({
      window: b.label,
      count: b.posts.length,
      avgImpressions: b.posts.length ? Math.round(b.posts.reduce((a, c) => a + c.impressions, 0) / b.posts.length) : 0,
    }));
  }

  const mode =
    posts.length > 0 && dailyOverview.length > 0
      ? 'mixed'
      : posts.length > 0
        ? 'post_detail'
        : dailyOverview.length > 0
          ? 'daily_overview'
          : 'empty';

  // Recommendations strictly match the actual data type (no fake post-level diagnosis for overview-only!)
  const recommendations = [];
  if (mode === 'daily_overview') {
    recommendations.push(
      `当前共汇总 ${overviewSummary.daysCount} 个自然日（${overviewSummary.dateRange.from} ~ ${overviewSummary.dateRange.to}，已按最新导出批次去重）：总曝光 ${overviewSummary.totalImpressions.toLocaleString()}、新增关注 +${overviewSummary.totalNewFollows.toLocaleString()}、点赞 ${overviewSummary.totalLikes.toLocaleString()}、主页访问 ${overviewSummary.totalProfileVisits.toLocaleString()}（注：概览表的新增关注与主页访问不构成同批用户漏斗，不计算伪转粉率）。`
    );
    recommendations.push(
      '当前仅导入了「按日概览 CSV（account_overview）」，缺少逐帖正文与发布时刻，因此不输出单帖篇均曝光、扑街帖归因或连发衰减诊断。'
    );
    recommendations.push(
      '如需开启单帖收藏点赞比（Bookmarks/Likes）、扑街帖归因与种子帖系列连打识别，请去 X Premium → Analytics → Content 页点击 Export 导出单帖明细 CSV 拖入上方！'
    );
  } else if (detailSummary) {
    if (highDemandGems.length > 0) {
      const topGem = highDemandGems[0];
      recommendations.push(
        `发现 ${highDemandGems.length} 篇「收藏 ≥ 点赞」真刚需爆款（最高收藏点赞比 ${topGem.bookmarkToLikeRatio}x：《${topGem.text.replace(/\n/g, ' ').slice(0, 28)}》）！立刻安排续集或用工作台「自引用导流飞轮」持续 Quote。`
      );
    } else {
      recommendations.push(
        `单帖整体收藏点赞比为 ${detailSummary.bookmarkToLikeRatio}x（健康线 ≥ 1.0x）。建议每条核心帖补上「可直接抄作业的配置/步骤/对比表图」拉高收藏意愿。`
      );
    }
    if (positiveFeedbackSeeds.length > 0) {
      const seed = positiveFeedbackSeeds[0];
      recommendations.push(
        `🌱 捕获 ${positiveFeedbackSeeds.length} 条「正反馈种子帖」（Top：《${seed.text.slice(0, 28)}》${seed.impressions.toLocaleString()} 曝光 / ${seed.bookmarks} 收藏）：切忌换新题材，立刻去「爆款系列连打引擎」顺着评论区痛点连写 3 篇续集！`
      );
    }
    if (flopPosts.length > 0) {
      recommendations.push(
        `检测到 ${flopPosts.length} 条扑街帖（< 2,000 曝光，占比 ${detailSummary.flopRatePct}%），请果断砍掉偏离树干/碎碎念方向。`
      );
    }
    if (burstWarnings.length > 0) {
      recommendations.push(
        `⚠️ 触发作者多样性衰减警告：有 ${burstWarnings.length} 次连发间隔不足 2 小时（最短 ${Math.min(...burstWarnings.map((b) => b.gapMinutes))} 分钟），请严格保持 ≥ 2.5–3 小时！`
      );
    }
    if (nightLongFormWarnings.length > 0) {
      recommendations.push(
        `⚠️ 检测到 ${nightLongFormWarnings.length} 篇长文在深夜（23:00–06:00）发布，长文务必排在 10:00–12:00 或 18:00–21:00！`
      );
    }
    if (detailSummary.avgFollowPer1k < 3) {
      recommendations.push(
        `单帖千曝增粉偏低（${detailSummary.avgFollowPer1k}‰）：工具教程请人进门，人味留人关注——请去「运营计划与主页」迭代四要素 Bio 和置顶个人真实自述帖！`
      );
    }
    const bestTime = [...byTimeWindow].filter((t) => t.count > 0).sort((a, b) => b.avgImpressions - a.avgImpressions)[0];
    if (bestTime) {
      recommendations.push(`单帖数据中「${bestTime.window}」篇均曝光最高（${bestTime.avgImpressions.toLocaleString()}），优先排期在该时段发核心内容。`);
    }
    if (replySummary && replySummary.totalReplies > 0) {
      recommendations.push(
        `已自动隔离 ${replySummary.totalReplies} 条评论区回复至独立 reply 泳道（未混入原创短推扑街率），其余 ${detailSummary.originalPostsCount} 条原创主帖均已按 Snowflake ID 还原精确北京时间窗口。`
      );
    }
    if (overviewSummary) {
      recommendations.push(
        `另检测到 ${overviewFiles.length} 份按日概览文件（${overviewSummary.daysCount} 天合计 ${overviewSummary.totalImpressions.toLocaleString()} 曝光），已与单帖明细严格分开展示，绝不重复叠加。`
      );
    }
  }
  if (ignoredFiles.length > 0) {
    recommendations.push(`已自动忽略 ${ignoredFiles.length} 份非 X Analytics 表头的文件（${ignoredFiles.map((x) => x.file).join(', ')}）。`);
  }

  // Unified primary revenue progress prefers dailyOverview (full account impressions) when present, else detailSummary
  const primaryImpressions = overviewSummary ? overviewSummary.totalImpressions : detailSummary ? detailSummary.totalImpressions : 0;
  const primaryRevenuePct = Number(Math.min(100, (primaryImpressions / REVENUE_IMPRESSIONS_TARGET) * 100).toFixed(2));

  const report = {
    generatedAt: new Date().toISOString(),
    mode,
    csvFiles: [...overviewFiles, ...detailFiles, ...videoFiles],
    overviewFiles,
    detailFiles,
    videoFiles,
    ignoredFiles,
    totalPosts: posts.length,
    originalPostsCount: originalPosts.length,
    replyPostsCount: replyPosts.length,
    totalOverviewDays: dailyOverview.length,
    primaryImpressions,
    primaryRevenuePct,
    summary: detailSummary,
    replySummary,
    overviewSummary,
    videoSummary,
    dailyOverview,
    videoDaily,
    videos,
    byLane,
    byCategory,
    byQuadrant,
    byTimeWindow,
    topByImpressions: originalPosts.slice(0, 6),
    topByBookmarks: [...originalPosts].filter((p) => p.impressions >= 50).sort((a, b) => b.bookmarkToLikeRatio - a.bookmarkToLikeRatio).slice(0, 6),
    highDemandGems: highDemandGems.slice(0, 6),
    positiveFeedbackSeeds,
    flopPosts: flopPosts.slice(0, 10),
    burstWarnings,
    nightLongFormWarnings,
    recommendations,
    posts,
  };

  fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  const md = [
    `# X 账号数据复盘报告（${new Date().toLocaleString('zh-CN', { hour12: false })}）`,
    '',
    `> 模式：\`${mode}\` | 按日概览文件：${overviewFiles.length} 份 | 单帖明细文件：${detailFiles.length} 份（两种数据严格分开统计，绝不重复相加）`,
    '',
  ];
  if (overviewSummary) {
    md.push('## 一、按日账号概览汇总（已按自然日取最新导出批次去重）');
    md.push(`- **日期范围**：${overviewSummary.dateRange.from} ~ ${overviewSummary.dateRange.to}（共 ${overviewSummary.daysCount} 天）`);
    md.push(`- **总曝光**：**${overviewSummary.totalImpressions.toLocaleString()}**（日均 ${overviewSummary.avgDailyImpressions.toLocaleString()}）| 500 万收益进度：**${overviewSummary.revenueProgressPct}%**`);
    md.push(`- **新增关注**：**+${overviewSummary.totalNewFollows.toLocaleString()}** | **点赞**：${overviewSummary.totalLikes.toLocaleString()} | **主页访问**：${overviewSummary.totalProfileVisits.toLocaleString()}`);
    md.push('');
  }
  if (detailSummary) {
    md.push('## 二、单帖明细 4 指标复盘');
    md.push(`- **有效帖子**：${detailSummary.totalPosts} 篇 | **单帖总曝光**：${detailSummary.totalImpressions.toLocaleString()}（篇均 ${detailSummary.avgImpressions.toLocaleString()}）`);
    md.push(`- **收藏点赞比**：${detailSummary.bookmarkToLikeRatio}x | **刚需爆款**：${detailSummary.highDemandGemsCount} 篇 | **扑街(<2k)**：${detailSummary.flopPostsCount} 条`);
    md.push('');
  }
  if (videoSummary) {
    md.push('## 二·附、视频表现概览（Video Overview · 独立去重）');
    md.push(
      `- **视频总播放**：**${videoSummary.totalViews.toLocaleString()}**（${videoSummary.daysCount} 天）| **总观看时长**：${videoSummary.totalWatchTimeSec}s | **活跃日均完播率**：${videoSummary.avgCompletionRate}% | **已索引视频**：${videoSummary.videosCount} 条`
    );
    md.push('');
  }
  md.push('## 三、策略建议');
  recommendations.forEach((r, i) => md.push(`${i + 1}. ${r}`));
  md.push('');
  fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.md'), md.join('\n'), 'utf8');

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = analyzeAnalyticsCsvs();
  if (report.mode === 'empty') {
    console.log('ℹ️ data/analytics/ 目录暂无官方 CSV 文件。');
  } else {
    console.log(`✅ 分析完成 [mode=${report.mode}]`);
    if (report.overviewSummary) {
      const o = report.overviewSummary;
      console.log(`   按日概览 (${o.daysCount}天, ${o.dateRange.from}~${o.dateRange.to}): 曝光 ${o.totalImpressions.toLocaleString()} | 新增关注 +${o.totalNewFollows} | 点赞 ${o.totalLikes} | 主页访问 ${o.totalProfileVisits}`);
    }
    if (report.summary) {
      const s = report.summary;
      console.log(`   单帖明细 (${s.totalPosts}篇): 曝光 ${s.totalImpressions.toLocaleString()} | 收藏/赞 ${s.bookmarkToLikeRatio}x | 扑街 ${s.flopPostsCount}条`);
    }
    report.recommendations.forEach((r, i) => console.log(`  ${i + 1}. ${r}`));
  }
}
