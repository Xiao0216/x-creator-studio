#!/usr/bin/env node
/**
 * X 90天手搓公开实验 · 本地总工作台服务 (http://127.0.0.1:4310)
 * 集成四大核心工作区：
 *  1. X 长文一键富文本复制发布台
 *  2. 热点选题雷达
 *  3. X Analytics 官方 CSV 合规复盘
 *  4. 定制版互动拉升器（每日自动更新最新互动圈 + 本地缓存头像代理 + 2000×2000 HD PNG 导出）
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  convertMarkdownForX,
  extractTables,
  normalizeMarkdownBodyForDiff,
  parseFrontmatter,
  syncMarkdownTitle,
} from '../scripts/lib/markdown.mjs';
import { createPostFolder } from '../scripts/new_post.mjs';
import { radar, runTopicRadar, queryTopicsView, applyTopicAction, addManualTopic } from '../scripts/fetch_topics.mjs';
import { generateTopicBriefing, readLatestBriefing } from '../scripts/radar/briefing.mjs';
import { buildDouyinEgoDraftPrompt, buildEgoDraftPrompt, checkEgoEnvironment, runPostPublishCloseout } from '../scripts/ego_workflow.mjs';
import { analyzeAnalyticsCsvs, inspectAnalyticsCsv } from '../scripts/analyze_csv.mjs';
import { syncLiveXMetrics } from '../scripts/sync_x_live.mjs';
import { buildPublishBundle } from '../scripts/build_bundle.mjs';
import {
  ensureAvatarCached,
  getOrRefreshDailyCircle,
  importCirclePeers,
  purgeSeedPeers,
  recordPeerInteractionInCircle,
  refreshCircleSnapshot,
  togglePinPeer,
} from '../scripts/fetch_circle.mjs';
import {
  checkDouyinStatus,
  ingestDouyinMetrics,
  initDouyinProject,
  runTtsAndTimeline,
  runSwapVoAndTimeline,
  runTripleGate,
  runSerialRenderMasterAndArchive,
  runDouyinPublish,
} from '../scripts/douyin_bridge.mjs';
import {
  auditShortPost,
  deleteShortPostRecord,
  generateSelfQuoteFlywheel,
  generateSeriesContinuation,
  inspectPostEvidenceConsolidated,
  inspectReferenceUrl,
  loadShortPostsHistory,
  publishShortPostRecord,
  recordSelfQuotePump,
  saveShortPostRecord,
} from '../scripts/audit_post.mjs';
import { clearPublishFromGrowth, loadGrowthState, saveGrowthState } from '../scripts/growth_state.mjs';
import { getCachedBannerPath, syncLiveProfile } from '../scripts/sync_profile.mjs';
import {
  generateLongArticle,
  generateSmartShortPosts,
  getAvailableAiEngines,
  getBinaries,
  saveAiConfig,
  saveGeneratedArticleToPost,
} from '../scripts/generate_content.mjs';
import { prewarmAgy, shutdownAgyWarm } from '../scripts/agy_warm.mjs';
import {
  generateReplies,
  getReplyCopilotStatus,
  recordReplyInteraction,
  saveReplyCopilotConfig,
} from '../scripts/reply_copilot.mjs';
import {
  getDeaiRsiStatus,
  rollbackDeaiRsi,
  runDeaiRsiRounds,
} from '../scripts/deai_rsi.mjs';
import {
  buildChronicleHtml,
  buildChroniclesHubHtml,
  createChronicleEpisode,
  exportChroniclesSite,
  getChronicleDetail,
  listChronicles,
  recordChronicleBetOutcome,
  runChronicleGenCover,
  runChronicleStylizeAvatar,
  saveChronicleEpisode,
} from '../scripts/bio_engine.mjs';
import {
  attachNeuralSse,
  getNeuralState,
  startNeuralRun,
  stopNeuralRun,
} from '../scripts/neural_pipeline.mjs';
import {
  computeGenomeDiff,
  getRsiState,
  promoteProposal,
  rejectOrDeferProposal,
  rollbackGenome,
  runOfflineReplay,
} from '../scripts/rsi/eval_gate.mjs';
import { runRsiCycle } from '../scripts/rsi/cli.mjs';
import { appendEpisode, withRsiLock } from '../scripts/rsi/episodes.mjs';
import {
  auditLongArticle,
  captureEditDiffPreference,
  runHookTournament,
} from '../scripts/rsi/inner_loop.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 4310);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

// IP 资产库 · keep the source tree read-only, including when running QA.
const IP_ROOT = path.join(ROOT, 'assets', 'ip_hushai');
const ipRelPath = file => 'assets/ip_hushai/' + file;
const ipUrl = file => '/ip-assets/' + file.split('/').map(encodeURIComponent).join('/');

function ipPath(file) {
  const inside = p => p === IP_ROOT || p.startsWith(IP_ROOT + path.sep);
  const forbidden = () => { throw Object.assign(new Error('Forbidden'), { statusCode: 403 }); };
  if (file.includes('\0') || file.includes('\\') || file.split('/').includes('..') || path.isAbsolute(file)) forbidden();
  const resolved = path.resolve(IP_ROOT, file);
  if (!inside(resolved)) forbidden();
  const real = fs.realpathSync(resolved);
  if (!inside(real)) forbidden();
  return real;
}

function serveIpAsset(rawPath, res) {
  let file;
  try {
    file = decodeURIComponent(rawPath).slice('/ip-assets/'.length);
  } catch {
    return sendJson(res, 400, { ok: false, error: 'Malformed URI' });
  }
  try {
    const target = ipPath(file);
    if (!fs.statSync(target).isFile()) return sendJson(res, 404, { ok: false, error: 'Not found' });
    const headers = {
      'Content-Type': MIME_MAP[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    // The standalone kit also references two shared fonts and the repository cover.
    if (target === path.join(IP_ROOT, 'kit/index.html')) {
      const html = fs.readFileSync(target, 'utf8').replace(/\.\.\/\.\.\/(?=fonts\/|cover_master\.jpg)/g, '/assets/');
      res.writeHead(200, headers);
      return res.end(html);
    }
    const stream = fs.createReadStream(target);
    stream.on('error', () => res.destroy());
    res.writeHead(200, headers);
    stream.pipe(res);
  } catch (err) {
    if (err.statusCode === 403) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
    if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(err.code)) return sendJson(res, 404, { ok: false, error: 'Not found' });
    throw err;
  }
}

function parseIpPrompts(markdown) {
  const packs = [];
  let pack, label, lines;
  for (const line of markdown.split(/\r?\n/)) {
    if (lines) {
      if (/^```\s*$/.test(line)) {
        pack.blocks.push({ label: label || 'Prompt', text: lines.join('\n') });
        lines = null;
        label = '';
      } else lines.push(line);
      continue;
    }
    const heading = line.match(/^##\s+Pack\s+(\d+)\s*[:：-]\s*(.+)$/i);
    if (heading) {
      const [title, ...subtitle] = heading[2].split(/\s+—\s+/);
      pack = { id: Number(heading[1]), title, subtitle: subtitle.join(' — '), references: [], blocks: [] };
      packs.push(pack);
      label = '';
    } else if (pack) {
      if (/^```/.test(line)) lines = [];
      else if (/^###\s/.test(line)) label = line.slice(4).trim();
      else if (/^\*\*Prompt/i.test(line)) label = line.replace(/^\*\*|\*\*[:：]?\s*$/g, '');
      else {
        for (const [, ref] of line.matchAll(/`(assets\/[^`]+\.(?:png|jpe?g|webp|svg))`/gi)) {
          if (!pack.references.includes(ref)) pack.references.push(ref);
        }
      }
    }
  }
  return packs.sort((a, b) => a.id - b.id);
}

const ipText = file => fs.readFileSync(ipPath(file), 'utf8');
function ipJson(file, fallback) {
  try { return JSON.parse(ipText(file)); }
  catch (err) {
    if (fallback !== undefined && (err.code === 'ENOENT' || err instanceof SyntaxError)) return fallback;
    throw err;
  }
}

function ipAsset(file) {
  return { relPath: ipRelPath(file), url: ipUrl(file), fileSize: fs.statSync(ipPath(file)).size };
}

function ipVectors(category) {
  const files = fs.readdirSync(ipPath(category)).sort();
  return files.filter(name => /\.svg$/i.test(name)).map(name => {
    const id = path.parse(name).name;
    const svg = category + '/' + name;
    const png = files.includes(id + '.png') ? category + '/' + id + '.png' : null;
    return {
      id, category, svgUrl: ipUrl(svg), svgRelPath: ipRelPath(svg), svgCode: ipText(svg),
      pngUrl: png && ipUrl(png), pngRelPath: png && ipRelPath(png),
    };
  });
}

function ipPngSize(file) {
  const fd = fs.openSync(ipPath(file), 'r');
  try {
    const header = Buffer.alloc(24);
    fs.readSync(fd, header, 0, header.length, 0);
    return [header.readUInt32BE(16), header.readUInt32BE(20)];
  } finally { fs.closeSync(fd); }
}

function ipSocialKit() {
  const manifest = ipJson('social_kit/copy_manifest.json', {}).assets || {};
  const labels = {
    avatar: '头像', avatar_x_painterly: '手绘头像', banner: '主页横幅', banner_bilibili: '哔哩哔哩横幅',
    cover_template_16x9: '横版封面 · 16:9', cover_template_9x16: '竖版封面 · 9:16',
    watermark: '透明水印', hushai_brand_board_master: '品牌视觉总览',
  };
  return fs.readdirSync(ipPath('social_kit')).filter(name => /\.png$/i.test(name)).sort().map(name => {
    const id = path.parse(name).name;
    const file = 'social_kit/' + name;
    const meta = manifest[file] || {};
    const edition = meta.edition || id.match(/_(x|douyin)(?:_|$)/)?.[1] || 'neutral';
    const [width, height] = meta.width && meta.height ? [meta.width, meta.height] : ipPngSize(file);
    const key = Object.keys(labels).reverse().find(k => id.startsWith(k));
    return {
      id, file, edition, width, height, ...ipAsset(file),
      label: meta.label || labels[key] || id, isMasterBoard: id === 'hushai_brand_board_master',
    };
  });
}

function ipOverview() {
  const tokens = ipJson('tokens/brand_tokens.json');
  const { brand } = tokens;
  const sprites = Object.entries(ipJson('sprites/manifest.json').sprites).map(([id, s]) => ({
    ...s, id, name: s.name || id, displayName: s.displayName || s.name || id,
    character: s.character || (s.group === 'sidekick' ? brand.sidekickName || brand.sidekick?.name || '小亿' : brand.primaryName),
    ...ipAsset(s.file),
  }));
  const safeZonePreviewUrl = ipUrl('qa/safe_zone_preview.png');
  return {
    ok: true, brandBiblePath: ipRelPath('BRAND_BIBLE.md'), hubUrl: ipUrl('kit/index.html'),
    tokens, sprites, vectors: { logos: ipVectors('logos'), icons: ipVectors('icons'), fx: ipVectors('fx') },
    socialKit: ipSocialKit(), safeZonePreviewUrl,
    qa: {
      douyinLint: ipJson('qa/douyin_lint.json', null), linkCheck: ipJson('qa/link_check.json', null),
      spriteAuditUrl: ipUrl('qa/sprite_audit_sheet.png'), logoSheetUrl: ipUrl('qa/logo_icon_sheet.png'),
      safeZoneUrl: safeZonePreviewUrl,
    },
    prompts: parseIpPrompts(ipText('prompts/GEMINI_WEB_PROMPTS.md')),
  };
}

// Both upstream CLIs write JSON via a named fs import even on a failed check.
// Redirect just the expected report to stdout in the child. Node denies all disk writes.
function runIpCheck(script, reportFile) {
  const preload = `
    import fs from 'node:fs';
    import path from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    fs.writeFileSync = (file, data) => {
      if (path.resolve(file) !== path.resolve('qa/' + process.env.IP_REPORT)) throw Error('Unexpected QA output');
      console.log('IP_REPORT=' + JSON.stringify(JSON.parse(data)));
    };
    syncBuiltinESMExports();`;
  const args = ['--permission', '--allow-fs-read=' + path.join(ROOT, 'assets'),
    '--import=data:text/javascript,' + encodeURIComponent(preload), ipPath('scripts/' + script)];
  return new Promise(resolve => {
    execFile(process.execPath, args, {
      cwd: IP_ROOT, env: { ...process.env, IP_REPORT: reportFile }, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      let report;
      const output = stdout.replace(/^IP_REPORT=(.*)$/m, (_, json) => {
        try { report = JSON.parse(json); } catch { /* Missing or incomplete report fails closed. */ }
        return '';
      }).trim();
      const logs = [script, output, stderr.trim(), error && !stderr && 'Exit ' + error.code].filter(Boolean).join('\n');
      resolve({ report: { ...report, passed: !error && report?.passed === true }, logs });
    });
  });
}

async function verifyIpBrand() {
  const lint = await runIpCheck('lint_douyin.mjs', 'douyin_lint.json');
  const links = await runIpCheck('check_links.mjs', 'link_check.json');
  return {
    ok: true, passed: lint.report.passed && links.report.passed,
    douyinLint: lint.report, linkCheck: links.report, logs: [lint.logs, links.logs],
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function parseJsonBody(req) {
  const raw = await readBody(req);
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('请求体必须是 JSON 对象');
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err?.statusCode) throw err;
    const parseErr = new Error('无效的 JSON 请求体');
    parseErr.statusCode = 400;
    throw parseErr;
  }
}

function isAllowedReplyCopilotOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  return (
    /^chrome-extension:\/\//i.test(origin) ||
    origin === 'http://127.0.0.1:4310' ||
    origin === 'http://localhost:4310' ||
    origin === `http://127.0.0.1:${PORT}` ||
    origin === `http://localhost:${PORT}`
  );
}

const LOCAL_RSI_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i;

function isAllowedRsiOrigin(origin) {
  if (origin === undefined || origin === null || origin === '') return true;
  if (typeof origin !== 'string') return false;
  return LOCAL_RSI_ORIGIN_RE.test(origin.trim());
}

function assertRsiCsrf(req, res) {
  const origin = req.headers?.origin;
  if (!isAllowedRsiOrigin(origin)) {
    sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: cross-origin RSI mutation rejected (localhost/127.0.0.1 only)',
    });
    return false;
  }
  return true;
}

function assertReplyCopilotRsiCsrf(req, res) {
  const origin = req.headers?.origin;
  if (origin !== undefined && origin !== null && origin !== '' && !isAllowedReplyCopilotOrigin(origin)) {
    sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: cross-origin RSI mutation rejected',
    });
    return false;
  }
  return true;
}

function runScriptAsync(scriptRel, args = []) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [path.join(ROOT, scriptRel), ...args],
      { cwd: ROOT, timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || '渲染脚本失败').slice(0, 300)));
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function listPosts() {
  const postsDir = path.join(ROOT, 'posts');
  if (!fs.existsSync(postsDir)) return [];
  const dirs = fs.readdirSync(postsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const list = [];
  for (const d of dirs) {
    const postDir = path.join(postsDir, d.name);
    const metaPath = path.join(postDir, 'meta.json');
    // Only true long-form article directories with meta.json enter the Long Article list (#15)
    if (!fs.existsSync(metaPath)) continue;
    let meta = null;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      continue;
    }
    if (!meta || meta.type === 'short-post') continue;
    const mdPath = path.join(postDir, '06_final_article.md');
    const rawMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
    const ev = inspectPostEvidence(postDir, rawMd);
    const effectiveStatus =
      meta.status === 'published' && meta.xUrl
        ? 'published'
        : (ev.ready ? (meta.status === 'polished' ? 'polished' : 'ready') : 'drafting');
    const coverPath = path.join(postDir, '03_assets', '00_cover.png');
    list.push({
      ...meta,
      status: effectiveStatus,
      evidenceReady: ev.ready,
      evidenceMissingCount: ev.missing.length,
      id: meta.id || d.name,
      pumpCount: Array.isArray(meta.selfQuotes) ? meta.selfQuotes.length : 0,
      hasCover: fs.existsSync(coverPath),
      coverUrl: fs.existsSync(coverPath) ? `/post-asset/${encodeURIComponent(d.name)}/03_assets/00_cover.png` : '',
    });
  }
  list.sort((a, b) => (b.day || 0) - (a.day || 0) || b.id.localeCompare(a.id));
  return list;
}

function listOrphanAssetDirs() {
  const postsDir = path.join(ROOT, 'posts');
  if (!fs.existsSync(postsDir)) return [];
  return fs
    .readdirSync(postsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !fs.existsSync(path.join(postsDir, d.name, 'meta.json')))
    .map((d) => d.name)
    .sort()
    .reverse();
}

function inspectPostEvidence(postDir, rawMd) {
  return inspectPostEvidenceConsolidated(postDir, rawMd);
}

function getPostDetail(id) {
  const safeId = path.basename(id);
  const postDir = path.join(ROOT, 'posts', safeId);
  if (!fs.existsSync(postDir)) return null;
  const metaPath = path.join(postDir, 'meta.json');
  const mdPath = path.join(postDir, '06_final_article.md');
  const reportPath = path.join(postDir, '05_deai_report.md');
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : { id: safeId };
  const rawMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
  const { frontmatter, body } = parseFrontmatter(rawMd);
  const converted = convertMarkdownForX(body, { assetBaseUrl: `/post-asset/${encodeURIComponent(safeId)}` });
  const assetsDir = path.join(postDir, '03_assets');
  const actualAssets = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)).sort()
    : [];
  const evidence = inspectPostEvidence(postDir, rawMd);
  if (meta.status !== 'published' || !meta.xUrl) {
    meta.status = evidence.ready ? (meta.status === 'polished' ? 'polished' : 'ready') : 'drafting';
  }

  // Replace missing local <img> tags in previewHtml with safe placeholders so browser never fires 404 (#08)
  let previewHtml = converted.previewHtml || '';
  if (evidence.missingImages.length) {
    for (const rel of evidence.missingImages) {
      const escapedRel = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const imgTagRe = new RegExp(`<img[^>]*src="[^"]*${escapedRel}"[^>]*>`, 'gi');
      previewHtml = previewHtml.replace(
        imgTagRe,
        `<div class="missing-img-placeholder">📷 待补充真实截图：<code>${rel}</code>（请放入 03_assets/ 目录后再发布）</div>`
      );
    }
  }

  // Unified title priority: meta.articleTitle (canonical) -> frontmatter.title -> shortTitle (#05)
  const canonicalTitle = meta.articleTitle || frontmatter.title || meta.shortTitle || safeId;
  const coverPath = path.join(postDir, '03_assets', '00_cover.png');
  const hasCover = fs.existsSync(coverPath);
  const coverUrl = hasCover ? `/post-asset/${encodeURIComponent(safeId)}/03_assets/00_cover.png` : '';
  const assets = (converted.assetsOrder || []).map((a) => {
    const rel = a.src || path.join('03_assets', a.filename || '');
    return {
      ...a,
      exists: fs.existsSync(path.resolve(postDir, rel)),
    };
  });

  return {
    meta,
    articleTitle: canonicalTitle,
    rawMd,
    rawMarkdown: rawMd,
    hasCover,
    coverUrl,
    assets,
    deaiReport: fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '',
    ...converted,
    previewHtml,
    evidence,
    actualAssets,
  };
}

function makeFallbackAvatarSvg(handle = '?') {
  const clean = String(handle || '?').replace(/[^A-Za-z0-9_]/g, '') || '?';
  const initials = clean.slice(0, 2).toUpperCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) hash = (hash * 31 + clean.charCodeAt(i)) % 360;
  const c1 = `hsl(${hash}, 72%, 48%)`;
  const c2 = `hsl(${(hash + 38) % 360}, 78%, 34%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <rect width="200" height="200" rx="100" fill="url(#g)"/>
    <text x="100" y="114" text-anchor="middle" fill="#ffffff" font-family="-apple-system,PingFang SC,sans-serif" font-size="68" font-weight="800">${initials}</text>
  </svg>`;
}

const topicClients = new Set();
const logRadarError = (error) => console.warn('选题雷达更新失败', error.message);
const topicEvent = (name, data) => 'event: ' + name + '\n' + 'data: ' + JSON.stringify(data) + '\n\n';
function topicSummary({ version, newCount, sourceStatus, fetchedAt }) {
  return {
    version,
    newCount,
    fetchedAt,
    health: { ok: sourceStatus.filter((s) => s.ok).length, total: sourceStatus.length },
  };
}
function broadcastTopics(name, data) {
  for (const client of topicClients) {
    if (client.destroyed || client.writableNeedDrain) continue;
    client.write(topicEvent(name, data));
  }
}
radar.onUpdate((payload) => broadcastTopics('updated', topicSummary(payload)));
function refreshDueTopics() {
  try {
    if (!radar.refreshing() && radar.state().autoRefresh && radar.due().length)
      runTopicRadar({ onlyDue: true }).catch(logRadarError);
  } catch (error) {
    logRadarError(error);
  }
}

const server = http.createServer(async (req, res) => {
  // Inspect the request target before WHATWG URL removes literal or encoded dot segments.
  const rawPath = req.url.split(/[?#]/, 1)[0];
  if (req.method === 'GET' && /^\/ip-assets(?:\/|%2f|\\|%5c)/i.test(rawPath)) {
    try { return serveIpAsset(rawPath, res); }
    catch { return sendJson(res, 500, { ok: false, error: 'Asset unavailable' }); }
  }
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;

  // Safe CORS handling for X Reply Copilot Chrome Extension & localhost workbench
  if (pathname.startsWith('/api/reply-copilot/')) {
    const origin = req.headers.origin;
    const allowed = isAllowedReplyCopilotOrigin(origin);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !allowed) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Origin not allowed' }));
        return;
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204);
      res.end();
      return;
    }
  }

  try {
    if (req.method === 'GET' && pathname === '/api/ip-brand/overview') {
      res.setHeader('Cache-Control', 'no-store');
      return sendJson(res, 200, ipOverview());
    }
    if (req.method === 'POST' && pathname === '/api/ip-brand/verify') {
      return sendJson(res, 200, await verifyIpBrand());
    }

    // Serve index.html
    if (req.method === 'GET' && pathname === '/') {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    // Serve static files inside workbench/ (e.g. /static/styles.css, /static/app.js)
    if (req.method === 'GET' && pathname.startsWith('/static/')) {
      const rel = pathname.replace('/static/', '');
      const safeFile = path.resolve(__dirname, rel);
      if (!safeFile.startsWith(__dirname) || !fs.existsSync(safeFile) || fs.statSync(safeFile).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safeFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(safeFile).pipe(res);
      return;
    }

    // Serve workspace assets (/assets/cover_master.jpg etc.)
    if (req.method === 'GET' && pathname.startsWith('/assets/')) {
      const rel = pathname.replace('/assets/', '');
      const assetsBase = path.resolve(ROOT, 'assets');
      const safeFile = path.resolve(assetsBase, rel);
      if (!safeFile.startsWith(assetsBase) || !fs.existsSync(safeFile)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safeFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(safeFile).pipe(res);
      return;
    }

    // Serve Chronicles Multi-Episode Public Hub (/chronicles-hub)
    if (req.method === 'GET' && (pathname === '/chronicles-hub' || pathname === '/chronicles-hub/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildChroniclesHubHtml({ relativeLinks: false }));
      return;
    }

    // Serve Individual Chronicle Living HTML & Assets (/c/:handle/...)
    if (req.method === 'GET' && pathname.startsWith('/c/')) {
      const rest = pathname.slice(3);
      const parts = rest.split('/').map(decodeURIComponent);
      const handle = path.basename(parts[0] || '');
      if (!handle) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      // Redirect /c/shadcn -> /c/shadcn/ so relative ./assets/ links resolve cleanly
      if (parts.length === 1 && !pathname.endsWith('/')) {
        const qs = urlObj.search || '';
        res.writeHead(302, { Location: `/c/${encodeURIComponent(handle)}/${qs}` });
        res.end();
        return;
      }
      const relPath = parts.slice(1).join('/') || 'index.html';
      const baseDir = path.resolve(ROOT, 'chronicles', handle);
      const safeFile = path.resolve(baseDir, relPath);
      if (!safeFile.startsWith(baseDir) || !fs.existsSync(safeFile) || fs.statSync(safeFile).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safeFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(safeFile).pipe(res);
      return;
    }

    // Serve post assets (images)
    if (req.method === 'GET' && pathname.startsWith('/post-asset/')) {
      const parts = pathname.replace('/post-asset/', '').split('/').map(decodeURIComponent);
      const postId = path.basename(parts[0]);
      const relPath = parts.slice(1).join('/');
      const safeFile = path.resolve(ROOT, 'posts', postId, relPath);
      const allowedBase = path.resolve(ROOT, 'posts', postId);
      if (!safeFile.startsWith(allowedBase) || !fs.existsSync(safeFile)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safeFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'image/png' });
      fs.createReadStream(safeFile).pipe(res);
      return;
    }

    // CORS-safe cached avatar proxy for Canvas 2000x2000 export
    if (req.method === 'GET' && pathname === '/api/avatar') {
      const handle = urlObj.searchParams.get('handle') || '';
      const cached = await ensureAvatarCached(handle);
      if (cached && fs.existsSync(cached)) {
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*',
        });
        fs.createReadStream(cached).pipe(res);
        return;
      }
      const svg = makeFallbackAvatarSvg(handle);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(svg);
      return;
    }

    // Cached real X profile banner image
    if (req.method === 'GET' && (pathname === '/api/banner' || pathname === '/api/profile/banner')) {
      const bannerPath = getCachedBannerPath();
      if (bannerPath && fs.existsSync(bannerPath)) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=1800' });
        fs.createReadStream(bannerPath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('No banner cached');
      return;
    }

    // Live X Profile Sync (Bio, Avatar, Banner, Followers, Following, Tweets - 100% public zero-login)
    if (req.method === 'GET' && pathname === '/api/profile') {
      const handle = urlObj.searchParams.get('handle') || 'Jinshen0716';
      const profile = await syncLiveProfile(handle, { force: false });
      sendJson(res, 200, { ok: true, profile });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/profile/sync') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const profile = await syncLiveProfile(body.handle || 'Jinshen0716', { force: true });
      sendJson(res, 200, { ok: true, profile });
      return;
    }

    // API: List posts (long-form articles only; short-post asset folders reported separately #15)
    if (req.method === 'GET' && pathname === '/api/posts') {
      sendJson(res, 200, { posts: listPosts(), orphanDirs: listOrphanAssetDirs() });
      return;
    }

    // API: Post detail
    if (req.method === 'GET' && pathname.startsWith('/api/posts/')) {
      const id = decodeURIComponent(pathname.replace('/api/posts/', ''));
      const detail = getPostDetail(id);
      if (!detail) return sendJson(res, 404, { error: 'Post not found' });
      sendJson(res, 200, detail);
      return;
    }

    // API: Create post
    if (req.method === 'POST' && pathname === '/api/posts') {
      const body = JSON.parse(await readBody(req));
      const created = createPostFolder(body);
      buildPublishBundle(created.postDir);
      sendJson(res, 200, { ok: true, ...created });
      return;
    }

    // API: Update post meta (strict X status URL validation & clean publish/unpublish state #04)
    if (req.method === 'PATCH' && pathname.startsWith('/api/posts/')) {
      const id = path.basename(decodeURIComponent(pathname.replace('/api/posts/', '')));
      const postDir = path.join(ROOT, 'posts', id);
      const metaPath = path.join(postDir, 'meta.json');
      if (!fs.existsSync(metaPath)) return sendJson(res, 404, { error: '未找到对应文章目录' });
      const patch = JSON.parse(await readBody(req));
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const updated = { ...meta };
      let growthUpdated = null;
      let actionNote = '已保存更新';

      if (patch.xUrl !== undefined) {
        const cleanUrl = String(patch.xUrl || '').trim();
        if (!cleanUrl) {
          // Explicitly unpublish / clear link (#04, V4-08, V4-09)
          const prevXPostId = meta.xPostId || '';
          updated.xUrl = '';
          updated.xPostId = '';
          updated.publishedAt = '';
          const mdPath = path.join(postDir, '06_final_article.md');
          const rawMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
          const ev = inspectPostEvidence(postDir, rawMd);
          updated.status = ev.ready ? 'ready' : 'drafting';
          growthUpdated = clearPublishFromGrowth({ type: 'article', recordId: id, xPostId: prevXPostId });
          actionNote = '已清空 X 链接并恢复为未发布状态';
        } else {
          const m = cleanUrl.match(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_]+\/status\/(\d+)/i);
          if (!m) {
            return sendJson(res, 400, {
              error: '无效的 X 帖子链接格式！请粘贴完整链接（如 https://x.com/Jinshen0716/status/1234567890）',
            });
          }
          const canonicalPostId = m[1];
          const prevPostId = meta.xPostId || (String(meta.xUrl || '').match(/\/status\/(\d+)/i)?.[1] || '');
          const isSamePost = Boolean(prevPostId && prevPostId === canonicalPostId);
          updated.xUrl = cleanUrl;
          updated.xPostId = canonicalPostId;
          updated.status = 'published';
          if (!updated.publishedAt) updated.publishedAt = new Date().toISOString();
          if (isSamePost) {
            actionNote = '该帖子已保存过，发布时间与倒计时保持不变';
          } else if (patch.triggerGoldenHour !== false) {
            growthUpdated = saveGrowthState({
              markPublishedNow: true,
              publishedType: 'article',
              publishedRecordId: id,
              publishedXPostId: canonicalPostId,
              publishedUrl: cleanUrl,
              publishedTitle: updated.articleTitle || updated.shortTitle || id,
              publishedDay: updated.day || null,
            });
            actionNote = '已保存 X 链接、标记发布并启动黄金 1 小时回评计时';
          } else {
            actionNote = '已回填历史 X 链接（未重启当前黄金 1 小时计时）';
          }
        }
      }
      let titleChangedInPatch = false;
      if (patch.articleTitle !== undefined && String(patch.articleTitle).trim()) {
        const nextTitle = String(patch.articleTitle).trim();
        if (nextTitle !== updated.articleTitle) {
          titleChangedInPatch = true;
          updated.articleTitle = nextTitle;
          if (updated.copiedSteps && updated.copiedSteps.title) {
            updated.copiedSteps = { ...updated.copiedSteps };
            delete updated.copiedSteps.title;
          }
          const mdPath = path.join(postDir, '06_final_article.md');
          if (fs.existsSync(mdPath)) {
            const synced = syncMarkdownTitle(fs.readFileSync(mdPath, 'utf8'), nextTitle);
            fs.writeFileSync(mdPath, synced, 'utf8');
          }
        }
      }
      if (patch.copiedStep && ['teaser', 'title', 'body'].includes(patch.copiedStep)) {
        updated.copiedSteps = { ...(updated.copiedSteps || {}), [patch.copiedStep]: new Date().toISOString() };
        actionNote = '已记录复制进度';
      }
      updated.savedAt = new Date().toISOString();

      fs.writeFileSync(metaPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
      const indexPath = path.join(ROOT, 'posts', 'index.json');
      if (fs.existsSync(indexPath)) {
        const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        idx.posts = (idx.posts || []).map((p) =>
          p.id === id ? { ...p, status: updated.status, xUrl: updated.xUrl || '', articleTitle: updated.articleTitle } : p
        );
        fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
      }
      if (titleChangedInPatch) {
        try { buildPublishBundle(path.join('posts', id)); } catch {}
      }
      sendJson(res, 200, { ok: true, meta: updated, growth: growthUpdated, message: actionNote });
      return;
    }

    // API: Save Long-Article content IN PLACE (single postId continuity — fence-safe title sync & selective copy reset)
    if (req.method === 'PUT' && pathname.startsWith('/api/posts/') && pathname.endsWith('/content')) {
      const id = path.basename(decodeURIComponent(pathname.replace('/api/posts/', '').replace(/\/content$/, '')));
      const postDir = path.join(ROOT, 'posts', id);
      const metaPath = path.join(postDir, 'meta.json');
      if (!fs.existsSync(metaPath)) return sendJson(res, 404, { error: '未找到对应文章目录' });
      const body = JSON.parse(await readBody(req));
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const mdPath = path.join(postDir, '06_final_article.md');
      const prevMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
      const prevTitle = meta.articleTitle || '';
      const prevTeasersJson = JSON.stringify(meta.teasers || []);

      let nextMd = body.markdown !== undefined ? String(body.markdown) : prevMd;
      const nextTitle = body.articleTitle !== undefined ? String(body.articleTitle).trim() : meta.articleTitle;
      if (nextTitle) {
        meta.articleTitle = nextTitle;
        // Fence-safe sync: updates YAML title & real non-fenced H1 only — never touches code block comments! (V4-01, V4-06)
        nextMd = syncMarkdownTitle(nextMd, nextTitle);
      }
      if (body.shortTitle !== undefined && String(body.shortTitle).trim()) {
        meta.shortTitle = String(body.shortTitle).trim();
      }
      if (Array.isArray(body.teasers)) meta.teasers = body.teasers;
      if (body.selfReply !== undefined) {
        meta.selfReply = String(body.selfReply);
        meta.replyText = String(body.selfReply);
      }
      if (body.nextDayClip !== undefined) {
        meta.nextDayClip = String(body.nextDayClip);
        meta.clipText = String(body.nextDayClip);
      }
      if (body.cover && typeof body.cover === 'object') {
        meta.cover = { ...(meta.cover || {}), ...body.cover };
      }

      // Selective copiedSteps invalidation (V4-12): only reset steps whose content actually changed
      if (meta.copiedSteps && typeof meta.copiedSteps === 'object') {
        const nextCopied = { ...meta.copiedSteps };
        if (nextTitle !== prevTitle) delete nextCopied.title;
        if (JSON.stringify(meta.teasers || []) !== prevTeasersJson) delete nextCopied.teaser;
        if (normalizeMarkdownBodyForDiff(nextMd) !== normalizeMarkdownBodyForDiff(prevMd)) {
          delete nextCopied.body;
        }
        meta.copiedSteps = nextCopied;
      }

      fs.writeFileSync(mdPath, nextMd, 'utf8');
      // Phase 2 RSI: capture edit-diff preference safely (04_draft_raw.md or prevMd vs 06_final_article.md)
      try {
        const rawDraftPath = path.join(postDir, '04_draft_raw.md');
        const rawDraftMd = fs.existsSync(rawDraftPath) ? fs.readFileSync(rawDraftPath, 'utf8') : '';
        const beforeText = rawDraftMd && rawDraftMd !== nextMd ? rawDraftMd : prevMd;
        if (beforeText && beforeText !== nextMd) {
          captureEditDiffPreference({
            type: 'article_edit',
            itemId: id,
            beforeText,
            afterText: nextMd,
            meta: {
              lane: 'article',
              category: meta.category || '',
              comparedAgainst: rawDraftMd && rawDraftMd !== nextMd ? '04_draft_raw.md' : 'prev_saved',
              source: 'workbench_save',
            },
          });
        }
      } catch {}
      const ev = inspectPostEvidence(postDir, nextMd);
      if (meta.status !== 'published') {
        meta.status = ev.ready ? 'ready' : 'drafting';
      }
      meta.savedAt = new Date().toISOString();
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

      const indexPath = path.join(ROOT, 'posts', 'index.json');
      if (fs.existsSync(indexPath)) {
        const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        idx.posts = (idx.posts || []).map((p) =>
          p.id === id ? { ...p, status: meta.status, articleTitle: meta.articleTitle, shortTitle: meta.shortTitle } : p
        );
        fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
      }
      try { buildPublishBundle(path.join('posts', id)); } catch {}
      sendJson(res, 200, { ok: true, detail: getPostDetail(id), savedAt: meta.savedAt });
      return;
    }

    // API: Today Unified State Machine (Studio v4.0 Home)
    if (req.method === 'GET' && pathname === '/api/today') {
      const posts = listPosts();
      const spRaw = loadShortPostsHistory();
      const shortPosts = (spRaw.items || []).map((it) => ({
        ...it,
        status: it.status === 'published' && it.xUrl ? 'published' : 'draft',
        audit: auditShortPost(it.mainText || ''),
      }));
      const growth = loadGrowthState();
      const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
      const pad2 = (n) => String(n).padStart(2, '0');
      const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
      const bjMonth = bjNow.getUTCMonth() + 1;
      const bjDate = bjNow.getUTCDate();
      const bjWeekday = weekdays[bjNow.getUTCDay()];
      const bjHour = bjNow.getUTCHours();
      const bjMin = bjNow.getUTCMinutes();
      const bjTimeStr = `${pad2(bjHour)}:${pad2(bjMin)}`;
      const bjDateLabel = `${bjMonth} 月 ${bjDate} 日，${bjWeekday}`;
      const isNightFreeze = bjHour >= 23 || bjHour < 6;
      const isGoldenWindow = (bjHour >= 10 && bjHour < 12) || (bjHour >= 18 && bjHour < 21);

      const totalDays = 90;
      const maxDay = posts.reduce((m, p) => Math.max(m, Number(p.day) || 0), 0);
      const currentDay = maxDay; // 0 when workspace has no articles yet (V4-18)
      const activeDay = Math.max(1, maxDay || 1);

      // Build 90-day grid derived strictly from real posts/ records (never fabricate published history!)
      const byDay = new Map();
      for (const p of posts) {
        if (p.day) byDay.set(Number(p.day), p);
      }
      const grid = [];
      for (let d = 1; d <= totalDays; d++) {
        const p = byDay.get(d);
        let state = 'empty';
        if (p) {
          if (p.status === 'published' && p.xUrl) state = 'published';
          else if (p.evidenceReady || p.status === 'polished' || p.status === 'ready') state = 'pending_link';
          else state = 'drafting';
        }
        grid.push({
          day: d,
          state,
          isToday: d === activeDay,
          postId: p ? p.id : '',
          title: p ? (p.articleTitle || p.shortTitle) : `Day ${d}`,
        });
      }
      const publishedCount = grid.filter((g) => g.state === 'published').length;
      const inProgressCount = grid.filter((g) => g.state === 'drafting' || g.state === 'pending_link').length;
      const nextDay = posts.length === 0 ? 1 : (posts.some((p) => Number(p.day) === maxDay && !p.xUrl) ? maxDay : Math.min(totalDays, maxDay + 1));

      const unlinkedPosts = posts
        .filter((p) => !p.xUrl && p.evidenceReady && (p.status === 'polished' || p.status === 'ready' || (p.copiedSteps && Object.keys(p.copiedSteps).length > 0)))
        .sort((a, b) => (a.day || 0) - (b.day || 0));
      const latestPost = posts[0] || null;
      const latestDetail = latestPost ? getPostDetail(latestPost.id) : null;

      // Resolve active golden-hour publish record accurately across BOTH articles and short posts (V4-08, V4-09)
      let goldenRemainMin = 0;
      let goldenEndAt = '';
      let goldenRecord = null;
      const candidates = [];
      if (growth.lastPublished) candidates.push(growth.lastPublished);
      if (Array.isArray(growth.recentPublishes)) {
        for (const r of growth.recentPublishes) {
          if (!candidates.some((c) => c.type === r.type && c.recordId === r.recordId && c.xPostId === r.xPostId)) {
            candidates.push(r);
          }
        }
      }
      // Legacy fallback if growth.lastPublishedAt exists without structured lastPublished
      if (!candidates.length && growth.lastPublishedAt) {
        const endIso = growth.goldenHourEndAt || new Date(new Date(growth.lastPublishedAt).getTime() + 60 * 60 * 1000).toISOString();
        const matchingPub = posts.find((p) => p.status === 'published' && p.xUrl);
        if (matchingPub) {
          candidates.push({
            type: 'article',
            recordId: matchingPub.id,
            xPostId: matchingPub.xPostId || '',
            xUrl: matchingPub.xUrl,
            title: matchingPub.articleTitle || matchingPub.shortTitle,
            day: matchingPub.day,
            publishedAt: growth.lastPublishedAt,
            goldenHourEndAt: endIso,
          });
        }
      }
      for (const cand of candidates) {
        const endIso = cand.goldenHourEndAt || (cand.publishedAt ? new Date(new Date(cand.publishedAt).getTime() + 60 * 60 * 1000).toISOString() : '');
        if (!endIso) continue;
        const remMs = new Date(endIso).getTime() - Date.now();
        if (remMs <= 0 || remMs > 61 * 60 * 1000) continue;
        if (cand.type === 'short') {
          const spMatch = shortPosts.find((s) => s.id === cand.recordId && s.status === 'published' && s.xUrl);
          if (!spMatch) continue;
          goldenRecord = {
            type: 'short',
            recordId: spMatch.id,
            title: spMatch.title || cand.title || '最新短帖',
            xUrl: spMatch.xUrl,
            day: null,
            coverUrl: '',
            goldenHourEndAt: endIso,
          };
          goldenRemainMin = Math.max(1, Math.ceil(remMs / 60000));
          goldenEndAt = endIso;
          break;
        } else {
          const artMatch = posts.find((p) => p.id === cand.recordId && p.status === 'published' && p.xUrl);
          if (!artMatch) continue;
          goldenRecord = {
            type: 'article',
            recordId: artMatch.id,
            title: artMatch.articleTitle || artMatch.shortTitle || cand.title,
            xUrl: artMatch.xUrl,
            day: artMatch.day || activeDay,
            coverUrl: artMatch.coverUrl || '',
            goldenHourEndAt: endIso,
          };
          goldenRemainMin = Math.max(1, Math.ceil(remMs / 60000));
          goldenEndAt = endIso;
          break;
        }
      }

      // Compute single top-priority Hero Task
      let heroTask = null;
      if (goldenRemainMin > 0 && goldenRecord) {
        const isShort = goldenRecord.type === 'short';
        heroTask = {
          kind: 'golden_hour',
          recordType: goldenRecord.type,
          recordId: goldenRecord.recordId,
          statusTone: 'green',
          statusLabel: isShort ? '短帖已发布' : '长文已发布',
          day: isShort ? null : goldenRecord.day,
          dayLabel: isShort ? '短帖 · 黄金回评' : `Day ${goldenRecord.day} / ${totalDays}`,
          title: isShort ? '短帖已发布，去看看读者的回复' : '长文已发布，去看看读者的回复',
          subtitle: `${goldenRecord.title} · 发布后黄金互动窗口`,
          hint: `发布后 1 小时黄金回评还剩 ${goldenRemainMin} 分钟`,
          hintTone: 'amber',
          goldenHourEndAt: goldenEndAt,
          primaryCta: { label: '打开 X 通知 ↗', action: 'open-x-notifications', url: 'https://x.com/notifications' },
          secondaryCta: goldenRecord.xUrl
            ? { label: isShort ? '查看已发布短帖 ↗' : '查看已发布文章 ↗', action: 'open-external', url: goldenRecord.xUrl }
            : (isShort
                ? { label: '打开短帖详情', action: 'open-short', id: goldenRecord.recordId }
                : { label: '打开文章详情', action: 'open-article', id: goldenRecord.recordId, tab: 'publish' }),
          coverUrl: isShort ? '' : goldenRecord.coverUrl,
          postId: isShort ? '' : goldenRecord.recordId,
        };
      } else if (latestPost && !latestPost.xUrl && latestDetail && latestDetail.evidence && !latestDetail.evidence.ready) {
        const missCount = (latestDetail.evidence.missing || []).length;
        heroTask = {
          kind: 'missing_evidence',
          statusTone: 'amber',
          statusLabel: '待补充材料',
          day: latestPost.day || activeDay,
          title: `Day ${latestPost.day} 长文还差 ${missCount} 项实测材料`,
          subtitle: latestPost.articleTitle || latestPost.shortTitle,
          hint: (latestDetail.evidence.missing || [])[0] || '补充实测截图和封面后即可发布',
          hintTone: 'amber',
          primaryCta: { label: '去补充配图与检查', action: 'open-article', id: latestPost.id, tab: 'assets' },
          secondaryCta: { label: '继续写正文', action: 'open-article', id: latestPost.id, tab: 'write' },
          coverUrl: latestPost.coverUrl || '',
          postId: latestPost.id,
        };
      } else if (latestPost && !latestPost.xUrl && isNightFreeze) {
        heroTask = {
          kind: 'night_freeze',
          statusTone: 'amber',
          statusLabel: '稿件已就绪 · 深夜暂缓',
          day: latestPost.day || activeDay,
          title: `Day ${latestPost.day} 长文已准备好，建议明早 10:00 发`,
          subtitle: latestPost.articleTitle || latestPost.shortTitle,
          hint: `当前北京时间 ${bjTimeStr}（23:00–06:00 深夜不建议发长文，可先预览或补充链接）`,
          hintTone: 'amber',
          primaryCta: { label: '预览并检查发布清单', action: 'open-article', id: latestPost.id, tab: 'publish' },
          secondaryCta: { label: '已发过？贴上 X 链接', action: 'open-article', id: latestPost.id, tab: 'publish' },
          coverUrl: latestPost.coverUrl || '',
          postId: latestPost.id,
        };
      } else if (latestPost && !latestPost.xUrl) {
        heroTask = {
          kind: 'ready_to_publish',
          statusTone: 'blue',
          statusLabel: isGoldenWindow ? '黄金时段 · 待发布' : '稿件已就绪',
          day: latestPost.day || activeDay,
          title: `Day ${latestPost.day} 长文准备好了，去按步骤发布`,
          subtitle: latestPost.articleTitle || latestPost.shortTitle,
          hint: isGoldenWindow
            ? `当前北京时间 ${bjTimeStr} 正处推荐发布窗口，可直接发`
            : `当前北京时间 ${bjTimeStr}，封面与正文配图已核验就绪`,
          hintTone: isGoldenWindow ? 'green' : 'muted',
          primaryCta: { label: '进入发布清单', action: 'open-article', id: latestPost.id, tab: 'publish' },
          secondaryCta: { label: '继续修改正文', action: 'open-article', id: latestPost.id, tab: 'write' },
          coverUrl: latestPost.coverUrl || '',
          postId: latestPost.id,
        };
      } else if (unlinkedPosts.length > 0) {
        const u = unlinkedPosts[0];
        heroTask = {
          kind: 'unlinked',
          statusTone: 'amber',
          statusLabel: '待补充链接',
          day: u.day || activeDay,
          title: `${unlinkedPosts.map((x) => `Day ${x.day}`).join('、')} 发出去了吗？`,
          subtitle: '贴上 X 帖子链接后，系统才能准确记录进度并解锁二次引流',
          hint: `未关联链接：${u.shortTitle}`,
          hintTone: 'amber',
          primaryCta: { label: '去补充 X 链接', action: 'open-article', id: u.id, tab: 'publish' },
          secondaryCta: { label: '准备 Day ' + nextDay + ' 新选题', action: 'nav', view: 'topics' },
          coverUrl: u.coverUrl || '',
          postId: u.id,
        };
      } else {
        heroTask = {
          kind: 'pick_topic',
          statusTone: 'blue',
          statusLabel: `准备 Day ${nextDay}`,
          day: nextDay,
          title: posts.length === 0 ? '从 Day 1 开始：挑一个选题动手实测' : '今天准备实测什么？挑一个选题开始',
          subtitle: '从 7 路公开信源中选 1 个值得动手的项目，一键建稿',
          hint: `已发布 ${publishedCount} / ${totalDays} 天公开实验`,
          hintTone: 'muted',
          primaryCta: { label: '去挑今天的选题', action: 'nav', view: 'topics' },
          secondaryCta: { label: '直接写一条短帖', action: 'new-shortpost' },
          coverUrl: latestPost?.coverUrl || '',
          postId: '',
        };
      }

      const pending = queryTopicsView({ tab: 'starred', hideCovered: true }).allTopics;
      const fresh = queryTopicsView({ window: '24h', hideCovered: true }).allTopics;
      const topTopics = [...pending, ...fresh.filter((t) => !t.starred)].slice(0, 3);

      // Combine recent actionable drafts (short posts + unlinked articles)
      const recentDrafts = [];
      for (const sp of shortPosts.filter((x) => x.status !== 'published').slice(0, 2)) {
        const linkCount = (sp.audit?.extractedUrls || []).length;
        recentDrafts.push({
          kind: 'short',
          id: sp.id,
          title: sp.title || '未命名短帖',
          meta: `短帖 · ${sp.date || ''}${linkCount > 0 ? ` · 待移出 ${linkCount} 个外链` : ` · ${sp.audit?.weightedLength || 0}/280 字`}`,
          cta: '继续写 →',
        });
      }
      for (const p of unlinkedPosts.slice(0, 2)) {
        if (p.id === heroTask.postId && recentDrafts.length >= 2) continue;
        recentDrafts.push({
          kind: 'article',
          id: p.id,
          title: `Day ${p.day}：${p.shortTitle}`,
          meta: `长文 · 待补充 X 发布链接`,
          cta: '补充链接 →',
          tab: 'publish',
        });
      }

      sendJson(res, 200, {
        ok: true,
        beijing: {
          dateLabel: bjDateLabel,
          timeStr: bjTimeStr,
          hour: bjHour,
          isNightFreeze,
          isGoldenWindow,
        },
        experiment: {
          currentDay,
          activeDay,
          nextDay,
          totalDays,
          publishedCount,
          inProgressCount,
          draftCount: posts.length,
          grid,
        },
        heroTask,
        unlinkedPosts: unlinkedPosts.map((p) => ({ id: p.id, day: p.day, shortTitle: p.shortTitle })),
        recentDrafts: recentDrafts.slice(0, 3),
        topTopics,
        counts: {
          articles: posts.length,
          shortDrafts: shortPosts.filter((x) => x.status !== 'published').length,
          shortPublished: shortPosts.filter((x) => x.status === 'published').length,
          unlinked: unlinkedPosts.length,
        },
      });
      return;
    }

    // API: Render cover & tables & bundle ASYNCHRONOUSLY and recompute evidence/status (V4-07)
    if (req.method === 'POST' && pathname === '/api/render-assets') {
      const { id } = JSON.parse(await readBody(req));
      if (!id) return sendJson(res, 400, { error: '缺少文章目录 ID' });
      const safeId = path.basename(id);
      const postRel = path.join('posts', safeId);
      const postDir = path.join(ROOT, postRel);
      if (!fs.existsSync(postDir)) {
        return sendJson(res, 404, { error: '文章目录不存在' });
      }
      const [coverOut, tablesOut] = await Promise.all([
        runScriptAsync('scripts/render_cover.mjs', ['--post', postRel]),
        runScriptAsync('scripts/render_tables.mjs', [postRel]),
      ]);
      const bundle = buildPublishBundle(postRel);

      // Recompute status from real disk evidence & sync meta.json + posts/index.json (V4-07)
      const metaPath = path.join(postDir, 'meta.json');
      const mdPath = path.join(postDir, '06_final_article.md');
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const rawMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
        const ev = inspectPostEvidence(postDir, rawMd);
        if (meta.status !== 'published') {
          meta.status = ev.ready ? 'ready' : 'drafting';
        }
        meta.savedAt = new Date().toISOString();
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
        const indexPath = path.join(ROOT, 'posts', 'index.json');
        if (fs.existsSync(indexPath)) {
          const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
          idx.posts = (idx.posts || []).map((p) => (p.id === safeId ? { ...p, status: meta.status } : p));
          fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
        }
      }
      sendJson(res, 200, { ok: true, coverOut, tablesOut, bundle, detail: getPostDetail(safeId) });
      return;
    }

    // API: Open folder in macOS Finder
    if (req.method === 'POST' && pathname === '/api/open-assets') {
      const { id } = JSON.parse(await readBody(req));
      const dir = path.join(ROOT, 'posts', path.basename(id), '03_assets');
      if (fs.existsSync(dir)) execFile('open', [dir]);
      sendJson(res, 200, { ok: true, dir });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/topics') {
      refreshDueTopics();
      const payload = queryTopicsView(Object.fromEntries(urlObj.searchParams));
      const etag = '"' + payload.version + '"';
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'private, no-cache');
      if (
        req.headers['if-none-match']?.split(/,\s*/).includes(etag) ||
        urlObj.searchParams.get('since') === payload.version
      ) {
        res.writeHead(304);
        res.end();
      } else sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ego/status') {
      sendJson(res, 200, { ok: true, env: checkEgoEnvironment() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ego/draft-prompt') {
      let body = {};
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {}
      if (!body.postId) return sendJson(res, 400, { ok: false, error: '缺少 postId' });
      const result = buildEgoDraftPrompt(String(body.postId), {
        profileName: String(body.profileName || ''),
        agent: String(body.agent || 'auto'),
      });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ego/douyin-draft-prompt') {
      let body = {};
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {}
      const result = buildDouyinEgoDraftPrompt({
        postId: String(body.postId || ''),
        episode: String(body.episode || ''),
        mode: String(body.mode || 'auto'),
        profileName: String(body.profileName || ''),
        agent: String(body.agent || 'auto'),
      });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ego/post-publish') {
      let body = {};
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {}
      const result = await runPostPublishCloseout({
        handle: String(body.handle || 'Jinshen0716'),
        postId: String(body.postId || ''),
        force: body.force !== false,
      });
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/topics/health') {
      sendJson(res, 200, {
        sourceHealth: radar.health(),
        refreshing: radar.refreshing(),
        autoRefresh: radar.state().autoRefresh,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/topics/briefing') {
      const { latest, archiveDates } = readLatestBriefing();
      sendJson(res, 200, { ok: true, briefing: latest, archiveDates });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/topics/briefing/generate') {
      let body = {};
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {}
      const briefing = await generateTopicBriefing({
        limit: Number(body.limit) || 10,
        useAi: body.useAi !== false,
        force: body.force === true,
      });
      const { archiveDates } = readLatestBriefing();
      sendJson(res, 200, { ok: true, briefing, archiveDates });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/topics/stream') {
      const payload = queryTopicsView();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(topicEvent('hello', topicSummary(payload)));
      topicClients.add(res);
      res.on('close', () => topicClients.delete(res));
      return;
    }

    if (req.method === 'POST' && ['/api/topics/refresh', '/api/topics/manual', '/api/topics/action'].includes(pathname)) {
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {}
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return sendJson(res, 400, { error: '无效的 JSON 请求' });
      if (pathname === '/api/topics/manual') return sendJson(res, 200, await addManualTopic(body));
      if (pathname === '/api/topics/action') return sendJson(res, 200, await applyTopicAction(body));
      const task = runTopicRadar({
        force: body.force !== false,
        onlyDue: body.force === false,
        sourceIds: body.sourceId ? [body.sourceId] : undefined,
      });
      if (body.async === true) {
        task.catch(logRadarError);
        return sendJson(res, 202, { ok: true, refreshing: radar.refreshing() });
      }
      return sendJson(res, 200, await task);
    }

    // API: Analytics
    if (req.method === 'GET' && pathname === '/api/analytics') {
      const reportPath = path.join(ROOT, 'data', 'analytics', 'latest_report.json');
      if (fs.existsSync(reportPath)) {
        sendJson(res, 200, JSON.parse(fs.readFileSync(reportPath, 'utf8')));
      } else {
        sendJson(res, 200, analyzeAnalyticsCsvs());
      }
      return;
    }

    // API: Live X Metrics (zero-login fxtwitter v2 cached snapshot & on-demand sync)
    if (req.method === 'GET' && pathname === '/api/analytics/live') {
      const livePath = path.join(ROOT, 'data', 'analytics', 'live_x_metrics.json');
      const fallback = {
        syncedAt: null,
        handle: 'Jinshen0716',
        articles: [],
        statuses: [],
        summary: null,
        matchedPosts: [],
        backfilledPosts: [],
      };
      if (fs.existsSync(livePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(livePath, 'utf8'));
          sendJson(res, 200, { ...fallback, ...parsed });
          return;
        } catch {}
      }
      sendJson(res, 200, fallback);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/analytics/sync-x-live') {
      const body = await parseJsonBody(req);
      const opts = {
        handle: body.handle || 'Jinshen0716',
        backfill: body.backfill !== false,
        force: body.force !== false,
      };
      if (body.maxPages !== undefined && Number.isFinite(Number(body.maxPages))) {
        opts.maxPages = Math.max(1, Math.min(10, Number(body.maxPages)));
      }
      const result = await syncLiveXMetrics(opts);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/analytics/upload') {
      const { filename, csvContent } = JSON.parse(await readBody(req));
      const validation = inspectAnalyticsCsv(csvContent, filename);
      if (!validation.valid) {
        return sendJson(res, 400, { error: validation.reason, validation });
      }
      const safeName = (filename || `x_analytics_${Date.now()}.csv`).replace(/[^A-Za-z0-9._-]/g, '_');
      const finalName = safeName.endsWith('.csv') ? safeName : `${safeName}.csv`;
      const dest = path.join(ROOT, 'data', 'analytics', finalName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, csvContent, 'utf8');
      const report = analyzeAnalyticsCsvs();
      sendJson(res, 200, { ok: true, savedAs: finalName, validation, report });
      return;
    }

    // API: Daily Interaction Circle (auto-refreshes if today's snapshot does not exist yet!)
    if (req.method === 'GET' && pathname === '/api/circle') {
      const snapshot = await getOrRefreshDailyCircle();
      sendJson(res, 200, snapshot);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/circle/refresh') {
      const snapshot = await refreshCircleSnapshot();
      sendJson(res, 200, { ok: true, snapshot });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/circle/import') {
      const body = JSON.parse(await readBody(req));
      const resData = await importCirclePeers(body);
      sendJson(res, 200, { ok: true, ...resData });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/circle/pin') {
      const { handle } = JSON.parse(await readBody(req));
      const snapshot = await togglePinPeer(handle);
      sendJson(res, 200, { ok: true, snapshot });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/circle/purge-seeds') {
      const resData = await purgeSeedPeers();
      sendJson(res, 200, { ok: true, ...resData });
      return;
    }

    // API: Save exported 2000x2000 Circle PNG into data/circle/exports/
    if (req.method === 'POST' && pathname === '/api/circle/save-png') {
      const { dataUrl, filename } = JSON.parse(await readBody(req));
      const m = String(dataUrl || '').match(/^data:image\/png;base64,(.+)$/);
      if (!m) return sendJson(res, 400, { error: 'Invalid PNG dataUrl' });
      const exportsDir = path.join(ROOT, 'data', 'circle', 'exports');
      fs.mkdirSync(exportsDir, { recursive: true });
      const safeName = (filename || `circle_${new Date().toISOString().slice(0, 10)}.png`).replace(/[^A-Za-z0-9._-]/g, '_');
      const outPath = path.join(exportsDir, safeName);
      fs.writeFileSync(outPath, Buffer.from(m[1], 'base64'));
      sendJson(res, 200, { ok: true, path: outPath });
      return;
    }

    // API: Daily Short-Post Pre-Flight Auditor & Generator (live re-audit so counts never drift)
    if (req.method === 'GET' && pathname === '/api/short-posts') {
      const store = loadShortPostsHistory();
      const items = (store.items || []).map((it) => ({
        ...it,
        status: it.status === 'published' && it.xUrl ? 'published' : 'draft',
        audit: auditShortPost(it.mainText || ''),
      }));
      sendJson(res, 200, { ...store, items });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/publish') {
      const body = JSON.parse(await readBody(req));
      const { id, triggerGoldenHour } = body;
      const updated = publishShortPostRecord(id, body);
      const metaFlags = updated._meta || {};
      delete updated._meta;
      let growth = null;
      if (metaFlags.cleared || updated.status !== 'published') {
        growth = clearPublishFromGrowth({ type: 'short', recordId: updated.id, xPostId: metaFlags.prevXPostId });
      } else if (updated.status === 'published' && !metaFlags.isSamePost && triggerGoldenHour !== false) {
        growth = saveGrowthState({
          markPublishedNow: true,
          publishedType: 'short',
          publishedRecordId: updated.id,
          publishedXPostId: updated.xPostId || '',
          publishedUrl: updated.xUrl || '',
          publishedTitle: updated.title || '短帖',
          publishedDay: null,
        });
      }
      sendJson(res, 200, { ok: true, item: updated, growth, history: loadShortPostsHistory() });
      return;
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/short-posts/')) {
      const id = decodeURIComponent(pathname.replace('/api/short-posts/', ''));
      const prev = (loadShortPostsHistory().items || []).find((x) => x.id === id);
      const history = deleteShortPostRecord(id);
      if (prev && (prev.status === 'published' || prev.xPostId)) {
        clearPublishFromGrowth({ type: 'short', recordId: id, xPostId: prev.xPostId || '' });
      }
      sendJson(res, 200, { ok: true, history });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/audit') {
      const { text, isReply } = JSON.parse(await readBody(req));
      sendJson(res, 200, { ok: true, audit: auditShortPost(text, { isReply }) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/inspect-url') {
      const { url } = JSON.parse(await readBody(req));
      const info = await inspectReferenceUrl(url);
      sendJson(res, 200, { ok: true, info });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/generate') {
      const body = JSON.parse(await readBody(req));
      const result = await generateSmartShortPosts(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    // API: In-Page AI Studio (Long Article & Short Post Generation + Engine Config)
    if (req.method === 'GET' && pathname === '/api/studio/engines') {
      sendJson(res, 200, { ok: true, ...getAvailableAiEngines() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/studio/config') {
      const body = JSON.parse(await readBody(req));
      const info = saveAiConfig(body);
      sendJson(res, 200, { ok: true, ...info });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/studio/generate-article') {
      const body = JSON.parse(await readBody(req));
      const article = await generateLongArticle(body);
      sendJson(res, 200, { ok: true, article });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/studio/save-article') {
      const body = JSON.parse(await readBody(req));
      const saved = saveGeneratedArticleToPost(body);
      sendJson(res, 200, { ok: true, ...saved });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/save') {
      const body = JSON.parse(await readBody(req));
      let prevText = typeof body.beforeText === 'string' ? body.beforeText : '';
      if (!prevText && body.id) {
        try {
          const hist = loadShortPostsHistory();
          const prevItem = (hist.items || []).find((x) => x.id === body.id);
          if (prevItem && typeof prevItem.text === 'string') prevText = prevItem.text;
        } catch {}
      }
      const saved = saveShortPostRecord(body);
      try {
        const afterText = String(saved?.text || body.text || '');
        if (prevText && afterText && prevText !== afterText) {
          captureEditDiffPreference({
            type: 'short_edit',
            itemId: saved?.id || body.id || '',
            beforeText: prevText,
            afterText,
            meta: {
              lane: 'short',
              formulaId: saved?.formulaId || body.formulaId || '',
              source: 'workbench_save',
            },
          });
        }
      } catch {}
      sendJson(res, 200, { ok: true, item: saved, history: loadShortPostsHistory() });
      return;
    }

    // API: Self-Quote Pump Flywheel (母体长文 · 自引用泵血飞轮)
    if (req.method === 'POST' && pathname === '/api/flywheel/generate') {
      const { postId, customInput } = JSON.parse(await readBody(req));
      const result = generateSelfQuoteFlywheel(postId, customInput);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/flywheel/record') {
      const { postId, mode, summary, quoteUrl } = JSON.parse(await readBody(req));
      const meta = recordSelfQuotePump(postId, { mode, summary, quoteUrl });
      const growth = saveGrowthState({
        markPublishedNow: true,
        publishedTitle: `自引用泵血 · ${meta.shortTitle || postId}`,
        dailyQuotesDone: (loadGrowthState().dailyQuotesDone || 0) + 1,
      });
      sendJson(res, 200, { ok: true, meta, growth });
      return;
    }

    // API: Series Continuation Planner (爆款系列连打追击器 · @LiEvancool 三线协同)
    if (req.method === 'POST' && pathname === '/api/series/plan') {
      const { postId, readerQuestion } = JSON.parse(await readBody(req));
      const result = generateSeriesContinuation(postId, readerQuestion);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    // API: Growth Playbook & Cadence State (运营焚诀清单 & 实时联动统计)
    const buildGrowthPayload = (g) => {
      const posts = listPosts();
      const sp = loadShortPostsHistory();
      const totalSelfQuotes = posts.reduce((acc, p) => acc + (p.pumpCount || 0), 0);
      let materialBankCount = 0;
      try {
        const { materialBank } = queryTopicsView();
        materialBankCount = materialBank.manualCount + materialBank.highFitCount;
      } catch {}
      let analyticsImpressions = 0;
      let revenueProgressPct = 0;
      try {
        const ap = path.join(ROOT, 'data', 'analytics', 'latest_report.json');
        if (fs.existsSync(ap)) {
          const ad = JSON.parse(fs.readFileSync(ap, 'utf8'));
          analyticsImpressions = ad.primaryImpressions ?? ad.overviewSummary?.totalImpressions ?? ad.summary?.totalImpressions ?? 0;
          revenueProgressPct = ad.primaryRevenuePct ?? ad.overviewSummary?.revenueProgressPct ?? ad.summary?.revenueProgressPct ?? 0;
        }
      } catch {}
      const latestPostsMap = new Map();
      try {
        const cp = path.join(ROOT, 'data', 'circle', 'latest.json');
        if (fs.existsSync(cp)) {
          const cd = JSON.parse(fs.readFileSync(cp, 'utf8'));
          if (cd?.peerLatestPosts && typeof cd.peerLatestPosts === 'object') {
            for (const [k, v] of Object.entries(cd.peerLatestPosts)) {
              if (v && typeof v === 'object') latestPostsMap.set(k.toLowerCase(), v);
            }
          }
          for (const n of cd?.nodes || []) {
            if (n?.handle && n.latestPost && !latestPostsMap.has(n.handle.toLowerCase())) {
              latestPostsMap.set(n.handle.toLowerCase(), n.latestPost);
            }
          }
        }
      } catch {}
      return {
        ...g,
        peers: (g.peerRoster || []).map((peer) => ({
          ...peer,
          latestPost: latestPostsMap.get(String(peer?.handle || '').toLowerCase()) || peer.latestPost || null,
        })),
        stats: {
          pillarArticlesCount: posts.length,
          publishedArticlesCount: posts.filter((p) => p.status === 'published').length,
          draftBufferCount: (sp.items || []).length,
          totalSelfQuotes,
          materialBankCount,
          analyticsImpressions,
          revenueProgressPct,
        },
      };
    };

    if (req.method === 'GET' && (pathname === '/api/growth/state' || pathname === '/api/growth')) {
      const g = loadGrowthState();
      sendJson(res, 200, buildGrowthPayload(g));
      return;
    }

    if (req.method === 'POST' && (pathname === '/api/growth/state' || pathname === '/api/growth')) {
      const patch = JSON.parse(await readBody(req));
      const g = saveGrowthState(patch);
      // Sync sincere peer check-ins directly into real Interaction Circle data!
      if (patch.interactPeerId) {
        const peer = (g.peerRoster || []).find((p) => p.id === patch.interactPeerId);
        if (peer && peer.handle) {
          try {
            await recordPeerInteractionInCircle(peer.handle, peer.name);
          } catch {}
        }
      }
      const payload = buildGrowthPayload(g);
      sendJson(res, 200, { ok: true, ...payload, state: payload });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/growth/peers/add') {
      const { handle, name, note, role } = JSON.parse(await readBody(req));
      const g = saveGrowthState({ addPeer: { handle, name, note, role } });
      const payload = buildGrowthPayload(g);
      sendJson(res, 200, { ok: true, ...payload, state: payload });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/growth/peers/interact') {
      const { id } = JSON.parse(await readBody(req));
      const g = saveGrowthState({ interactPeerId: id });
      const peer = (g.peerRoster || []).find((p) => p.id === id);
      if (peer && peer.handle) {
        try { await recordPeerInteractionInCircle(peer.handle, peer.name); } catch {}
      }
      const payload = buildGrowthPayload(g);
      sendJson(res, 200, { ok: true, ...payload, state: payload });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/growth/peers/delete') {
      const { id } = JSON.parse(await readBody(req));
      const g = saveGrowthState({ removePeerId: id });
      const payload = buildGrowthPayload(g);
      sendJson(res, 200, { ok: true, ...payload, state: payload });
      return;
    }

    // ---- Douyin (HushAI) 1080p Code Animation Pipeline Bridge ----
    if (req.method === 'GET' && pathname === '/api/douyin/status') {
      const liveCookie = urlObj.searchParams.get('live') === '1';
      const status = checkDouyinStatus({ liveCookie });
      sendJson(res, 200, status);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/init') {
      const body = JSON.parse(await readBody(req) || '{}');
      const resInit = await initDouyinProject({
        fromPost: body.fromPost || '',
        url: body.url || '',
        title: body.title || '',
        episode: body.episode || '',
        style: body.style || '扁平流程图',
      });
      sendJson(res, 200, resInit);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/tts') {
      const body = JSON.parse(await readBody(req) || '{}');
      const out = runTtsAndTimeline(body.episode || body.projectDir, { voice: body.voice, rate: body.rate });
      sendJson(res, 200, out);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/swap-vo') {
      const body = JSON.parse(await readBody(req) || '{}');
      const out = runSwapVoAndTimeline(body.episode || body.projectDir, body.audio, body.cuts || null);
      sendJson(res, 200, out);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/gate') {
      const body = JSON.parse(await readBody(req) || '{}');
      const report = runTripleGate(body.episode || body.projectDir);
      sendJson(res, 200, { ok: report.allPassed, report });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/render-master') {
      const body = JSON.parse(await readBody(req) || '{}');
      const out = runSerialRenderMasterAndArchive(body.episode || body.projectDir, {
        episode: body.episode,
        title: body.title,
        schedule: body.schedule,
        stillSec: body.stillSec,
      });
      sendJson(res, 200, out);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/publish') {
      const body = JSON.parse(await readBody(req) || '{}');
      const confirmed = body.confirmed === true;
      const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : !confirmed;
      const out = runDouyinPublish({
        episode: body.episode,
        schedule: body.schedule || '',
        dryRun,
        confirm: confirmed,
        headless: Boolean(body.headless),
      });
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/douyin/metrics') {
      const body = await parseJsonBody(req);
      const out = ingestDouyinMetrics(body);
      sendJson(res, 200, out);
      return;
    }

    // ---- X Reply Copilot（助回）本地后端 API ----
    if (req.method === 'GET' && pathname === '/api/reply-copilot/status') {
      sendJson(res, 200, getReplyCopilotStatus());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reply-copilot/generate') {
      const body = await parseJsonBody(req);
      const result = await generateReplies(body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reply-copilot/config') {
      const body = await parseJsonBody(req);
      const status = saveReplyCopilotConfig(body);
      sendJson(res, 200, status);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reply-copilot/record') {
      const body = await parseJsonBody(req);
      const result = recordReplyInteraction(body);
      sendJson(res, 200, result);
      return;
    }

    // ---- X Reply Copilot RSI（统一委托至 scripts/rsi/ · lane="reply"）API ----
    if (req.method === 'GET' && pathname === '/api/reply-copilot/rsi/status') {
      sendJson(res, 200, getRsiState());
      return;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/reply-copilot/rsi/')) {
      if (!assertReplyCopilotRsiCsrf(req, res)) return;

      if (pathname === '/api/reply-copilot/rsi/feedback') {
        const body = await parseJsonBody(req);
        const episode = appendEpisode({
          kind: 'reply_feedback',
          lane: 'reply',
          source: 'reply_copilot',
          ...body,
        });
        let editPref = null;
        const origReply = String(body.replyText || body.originalText || '').trim();
        const editedReply = String(body.finalEditedText || '').trim();
        if (origReply && editedReply && origReply !== editedReply) {
          try {
            editPref = captureEditDiffPreference({
              type: 'reply_edit',
              lane: 'reply',
              refId: body.refId || body.tweetUrl || episode?.episodeId || 'reply_edit',
              beforeText: origReply,
              afterText: editedReply,
              meta: { authorHandle: body.authorHandle || '', chosenId: body.chosenId || '' },
            });
          } catch {}
        }
        sendJson(res, 200, { ok: true, episode, editPref });
        return;
      }

      if (pathname === '/api/reply-copilot/rsi/evolve') {
        const body = await parseJsonBody(req);
        const result = await runRsiCycle({
          lane: 'reply',
          force: Boolean(body.force),
          skipAnalyze: true,
        });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/reply-copilot/rsi/rollback') {
        const body = await parseJsonBody(req);
        const result = await withRsiLock(
          () => rollbackGenome({
            targetVersion: body.targetVersion || '',
            reason: body.reason || 'reply-copilot-rollback',
          }),
          { label: 'reply-copilot:rollback' }
        );
        sendJson(res, 200, result);
        return;
      }
    }

    // ---- X Reply Copilot 持续去AI红蓝对抗（Adversarial De-AI RSI）API ----
    if (req.method === 'GET' && pathname === '/api/reply-copilot/deai-rsi/status') {
      sendJson(res, 200, getDeaiRsiStatus());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reply-copilot/deai-rsi/run') {
      const body = await parseJsonBody(req);
      const rounds = Math.max(1, Math.min(2, Number(body.rounds) || 1));
      const resRun = await runDeaiRsiRounds({
        rounds,
        generatorEngine: body.generatorEngine || 'agy-helium',
        criticEngine: body.criticEngine || 'agy-neon',
        liveEval: body.liveEval !== false,
        dryRun: Boolean(body.dryRun),
      });
      sendJson(res, 200, resRun);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reply-copilot/deai-rsi/rollback') {
      const result = rollbackDeaiRsi();
      sendJson(res, 200, result);
      return;
    }

    // ---- 「X 的人物传」多期系列工作台 API ----
    if (req.method === 'GET' && pathname === '/api/chronicles') {
      const data = listChronicles();
      let bridgeOnline = false;
      try {
        const br = await fetch('http://127.0.0.1:4319/health', { signal: AbortSignal.timeout(800) });
        bridgeOnline = br.ok;
      } catch {}
      sendJson(res, 200, { ok: true, ...data, bridgeOnline });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/chronicles') {
      const body = await parseJsonBody(req);
      const detail = await createChronicleEpisode(body);
      sendJson(res, 200, { ok: true, detail, list: listChronicles() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/chronicles/export-site') {
      const result = exportChroniclesSite();
      sendJson(res, 200, result);
      return;
    }

    if (pathname.startsWith('/api/chronicles/')) {
      const sub = pathname.replace('/api/chronicles/', '').split('/').map(decodeURIComponent);
      const handle = sub[0];
      const action = sub[1] || '';

      if (req.method === 'GET' && !action) {
        sendJson(res, 200, { ok: true, detail: getChronicleDetail(handle) });
        return;
      }
      if (req.method === 'PATCH' && !action) {
        const body = await parseJsonBody(req);
        const detail = saveChronicleEpisode(handle, body);
        sendJson(res, 200, { ok: true, detail, list: listChronicles() });
        return;
      }
      if (req.method === 'POST' && action === 'build-html') {
        const resBuild = buildChronicleHtml(handle);
        sendJson(res, 200, { ok: true, ...resBuild, detail: getChronicleDetail(handle) });
        return;
      }
      if (req.method === 'POST' && action === 'stylize-avatar') {
        const out = await runChronicleStylizeAvatar(handle);
        sendJson(res, 200, out);
        return;
      }
      if (req.method === 'POST' && action === 'gen-cover') {
        const out = await runChronicleGenCover(handle);
        sendJson(res, 200, out);
        return;
      }
      if (req.method === 'POST' && action === 'bet-outcome') {
        const body = await parseJsonBody(req);
        const out = recordChronicleBetOutcome(handle, body);
        sendJson(res, 200, out);
        return;
      }
    }

    // ---- 神经自动化流水线 API (Executable Local Automation Neural Graph + SSE) ----
    if (req.method === 'GET' && pathname === '/api/neural/state') {
      sendJson(res, 200, await getNeuralState());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/neural/stream') {
      attachNeuralSse(req, res);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/neural/run') {
      const body = await parseJsonBody(req);
      const run = startNeuralRun(body);
      sendJson(res, 200, { ok: true, run });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/neural/stop') {
      sendJson(res, 200, stopNeuralRun());
      return;
    }

    // ---- HushAI Workbench × X Pipeline RSI (Recursive Self-Improvement) API ----
    if (req.method === 'GET' && pathname === '/api/rsi/state') {
      const state = await getRsiState();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/rsi/genome-diff') {
      const fromVer = urlObj.searchParams.get('from') || '';
      const toVer = urlObj.searchParams.get('to') || '';
      sendJson(res, 200, computeGenomeDiff(fromVer, toVer));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/rsi/replay') {
      const lane = urlObj.searchParams.get('lane') || 'all';
      sendJson(res, 200, runOfflineReplay({ lane }));
      return;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/rsi/')) {
      if (!assertRsiCsrf(req, res)) return;

      if (pathname === '/api/rsi/cycle') {
        const body = await parseJsonBody(req);
        const lane = typeof body.lane === 'string' && body.lane.trim() ? body.lane.trim() : 'all';
        const result = await runRsiCycle({
          lane,
          ...(body.force ? { force: true } : {}),
        });
        const status = result && result.ok === false ? (Number(result.statusCode) || 400) : 200;
        sendJson(res, status, result);
        return;
      }

      const decideMatch = pathname.match(/^\/api\/rsi\/hypotheses\/([^/]+)\/decide$/);
      if (decideMatch) {
        const id = decodeURIComponent(decideMatch[1]);
        const body = await parseJsonBody(req);
        const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
        if (!['approve', 'reject', 'defer'].includes(action)) {
          sendJson(res, 400, { ok: false, error: '无效的决策动作，仅支持 approve / defer / reject' });
          return;
        }
        const note = typeof body.note === 'string' ? body.note.slice(0, 500) : '';
        const result = await withRsiLock(
          () => (action === 'approve'
            ? promoteProposal(id)
            : rejectOrDeferProposal(id, action, note)),
          { label: `ui:decide:${action}` }
        );
        if (result && result.ok === false) {
          sendJson(res, Number(result.statusCode) || 400, {
            ...result,
            error: result.error || result.reason || '提案决策未通过门禁',
          });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/rsi/rollback') {
        const body = await parseJsonBody(req);
        const targetVersion = typeof body.targetVersion === 'string' && body.targetVersion.trim()
          ? body.targetVersion.trim()
          : undefined;
        const reason = typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 200)
          : 'ui-manual';
        const result = await withRsiLock(
          () => rollbackGenome({ targetVersion, reason }),
          { label: 'ui:rollback' }
        );
        if (result && result.ok === false) {
          sendJson(res, Number(result.statusCode) || 400, {
            ...result,
            error: result.error || result.reason || '回滚失败',
          });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/rsi/feedback') {
        const body = await parseJsonBody(req);
        const hasPayload = Boolean(
          body.kind || body.type || body.signal || body.note || body.text ||
          body.chosenId || body.finalEditedText || body.rating !== undefined
        );
        if (!hasPayload) {
          sendJson(res, 400, { ok: false, error: '反馈事件缺少有效字段（需至少提供 type/signal/note/text 之一）' });
          return;
        }
        const record = {
          kind: String(body.kind || body.type || 'human_feedback').slice(0, 64),
          lane: String(body.lane || 'general').slice(0, 32),
          refId: String(body.refId || body.id || '').slice(0, 128),
          source: 'workbench_ui',
        };
        if (body.signal != null) record.signal = String(body.signal).slice(0, 64);
        if (body.rating !== undefined && body.rating !== null) record.rating = Number(body.rating);
        if (body.note != null) record.note = String(body.note).slice(0, 2000);
        if (body.text != null) record.text = String(body.text).slice(0, 4000);
        if (body.chosenId != null) record.chosenId = String(body.chosenId).slice(0, 128);
        if (body.finalEditedText != null) record.finalEditedText = String(body.finalEditedText).slice(0, 4000);
        if (body.xPostId != null) record.xPostId = String(body.xPostId).slice(0, 64);
        if (body.topicFingerprint != null) record.topicFingerprint = String(body.topicFingerprint).slice(0, 128);
        if (body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)) record.meta = body.meta;

        const episode = appendEpisode(record);
        sendJson(res, 200, { ok: true, episode });
        return;
      }

      if (pathname === '/api/rsi/inner/audit-article') {
        const body = await parseJsonBody(req);
        let postDir = '';
        let meta = body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta) ? { ...body.meta } : {};
        let markdown = typeof body.markdown === 'string' ? body.markdown : '';

        if (body.postId) {
          const safeId = path.basename(String(body.postId));
          postDir = path.join(ROOT, 'posts', safeId);
          if (!fs.existsSync(postDir)) {
            sendJson(res, 404, { ok: false, error: `未找到对应文章目录: ${safeId}` });
            return;
          }
          const metaPath = path.join(postDir, 'meta.json');
          if (fs.existsSync(metaPath)) {
            try {
              meta = { ...JSON.parse(fs.readFileSync(metaPath, 'utf8')), ...meta };
            } catch {}
          }
          if (!markdown) {
            const mdPath = path.join(postDir, '06_final_article.md');
            markdown = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
          }
        }

        if (!markdown || !markdown.trim()) {
          sendJson(res, 400, { ok: false, error: '缺少待体检正文内容（请提供 postId 或 markdown）' });
          return;
        }

        const audit = auditLongArticle(markdown, { meta, postDir });
        sendJson(res, 200, { ok: true, audit });
        return;
      }

      if (pathname === '/api/rsi/inner/tournament') {
        const body = await parseJsonBody(req);
        let topic = typeof body.topic === 'string' ? body.topic.trim() : '';
        let articleBody = typeof body.articleBody === 'string' ? body.articleBody : '';
        let category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : '';

        if (body.postId) {
          const safeId = path.basename(String(body.postId));
          const postDir = path.join(ROOT, 'posts', safeId);
          if (fs.existsSync(postDir)) {
            const metaPath = path.join(postDir, 'meta.json');
            if (fs.existsSync(metaPath)) {
              try {
                const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
                if (!topic) topic = String(m.articleTitle || m.shortTitle || '').trim();
                if (!category) category = String(m.category || 'ai-lab').trim();
              } catch {}
            }
            if (!articleBody) {
              const mdPath = path.join(postDir, '06_final_article.md');
              if (fs.existsSync(mdPath)) articleBody = fs.readFileSync(mdPath, 'utf8');
            }
          }
        }

        if (!topic) {
          sendJson(res, 400, { ok: false, error: '缺少竞赛选题 topic（请提供 topic 或有效的 postId）' });
          return;
        }

        const tournament = await runHookTournament({
          topic,
          articleBody,
          category: category || 'ai-lab',
          engine: typeof body.engine === 'string' ? body.engine : undefined,
        });
        sendJson(res, 200, { ok: true, tournament });
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    const code = Number(err?.statusCode) || 500;
    const payload = { error: err?.message || String(err) };
    if (pathname.startsWith('/api/reply-copilot/') || pathname.startsWith('/api/rsi/') || pathname.startsWith('/api/ip-brand/')) payload.ok = false;
    if (err?.existingId) payload.existingId = err.existingId;
    sendJson(res, code, payload);
  }
});

server.on('error', (err) => {
  if (err?.code === 'EADDRINUSE') {
    const req = http.get(
      { hostname: '127.0.0.1', port: PORT, path: '/', timeout: 2000 },
      (probeRes) => {
        let html = '';
        probeRes.setEncoding('utf8');
        probeRes.on('data', (chunk) => {
          if (html.length < 2048) html += chunk;
        });
        probeRes.on('end', () => {
          if (probeRes.statusCode === 200 && html.includes('HushAI Studio')) {
            console.log(`✅ X 90天日更工作台已在运行: http://127.0.0.1:${PORT}`);
            console.log(`   检测到后台常驻实例，无需重复启动；如需另开端口请运行: PORT=${PORT + 1} npm run workbench`);
            process.exit(0);
            return;
          }
          console.error(`❌ 端口 ${PORT} 已被其他程序占用，请换端口启动: PORT=${PORT + 1} npm run workbench`);
          process.exit(1);
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      console.error(`❌ 端口 ${PORT} 已被占用且响应超时，请换端口启动: PORT=${PORT + 1} npm run workbench`);
      process.exit(1);
    });
    req.on('error', () => {
      console.error(`❌ 端口 ${PORT} 已被其他程序占用，请换端口启动: PORT=${PORT + 1} npm run workbench`);
      process.exit(1);
    });
    return;
  }
  console.error('❌ 工作台服务启动失败:', err?.message || err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  if (process.env.SKIP_TOPIC_REFRESH !== '1') {
    setImmediate(refreshDueTopics);
    setInterval(refreshDueTopics, 60000).unref();
  }
  setInterval(() => broadcastTopics('heartbeat', { at: new Date().toISOString() }), 20000).unref();
  if (process.env.SKIP_AGY_PREWARM !== '1') {
    try {
      const bins = getBinaries();
      if (bins.agy) {
        prewarmAgy('gemini-helium-low', { bin: bins.agy });
      }
    } catch {}
  }
  console.log(`🚀 X 90天日更工作台已启动: http://127.0.0.1:${PORT}`);
});

const handleShutdown = () => {
  try { shutdownAgyWarm(); } catch {}
  try { server.close(() => process.exit(0)); } catch { process.exit(0); }
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);
