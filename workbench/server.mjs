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
import { convertMarkdownForX, parseFrontmatter } from '../scripts/lib/markdown.mjs';
import { createPostFolder } from '../scripts/new_post.mjs';
import { runTopicRadar, XIPING_SITES } from '../scripts/fetch_topics.mjs';
import { analyzeAnalyticsCsvs } from '../scripts/analyze_csv.mjs';
import { renderCover } from '../scripts/render_cover.mjs';
import { renderTablesForPost } from '../scripts/render_tables.mjs';
import { buildPublishBundle } from '../scripts/build_bundle.mjs';
import {
  ensureAvatarCached,
  getOrRefreshDailyCircle,
  importCirclePeers,
  refreshCircleSnapshot,
  togglePinPeer,
} from '../scripts/fetch_circle.mjs';
import {
  auditShortPost,
  generateShortPostVariants,
  inspectReferenceUrl,
  loadShortPostsHistory,
  saveShortPostRecord,
} from '../scripts/audit_post.mjs';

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
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function listPosts() {
  const postsDir = path.join(ROOT, 'posts');
  if (!fs.existsSync(postsDir)) return [];
  const dirs = fs.readdirSync(postsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const list = dirs.map((d) => {
    const metaPath = path.join(postsDir, d.name, 'meta.json');
    let meta = { id: d.name, folder: `posts/${d.name}`, shortTitle: d.name, day: 0, date: d.name.slice(0, 10), status: 'drafting' };
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch {}
    }
    const coverPath = path.join(postsDir, d.name, '03_assets', '00_cover.png');
    return {
      ...meta,
      hasCover: fs.existsSync(coverPath),
      coverUrl: fs.existsSync(coverPath) ? `/post-asset/${encodeURIComponent(d.name)}/03_assets/00_cover.png` : '',
    };
  });
  list.sort((a, b) => (b.day || 0) - (a.day || 0) || b.id.localeCompare(a.id));
  return list;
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

  return {
    meta,
    articleTitle: frontmatter.title || meta.articleTitle || meta.shortTitle || safeId,
    rawMd,
    deaiReport: fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '',
    ...converted,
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

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;

  try {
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
          'Cache-Control': 'public, max-age=86400',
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

    // API: List posts
    if (req.method === 'GET' && pathname === '/api/posts') {
      sendJson(res, 200, { posts: listPosts() });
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

    // API: Update post meta
    if (req.method === 'PATCH' && pathname.startsWith('/api/posts/')) {
      const id = path.basename(decodeURIComponent(pathname.replace('/api/posts/', '')));
      const metaPath = path.join(ROOT, 'posts', id, 'meta.json');
      if (!fs.existsSync(metaPath)) return sendJson(res, 404, { error: 'Post not found' });
      const patch = JSON.parse(await readBody(req));
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const updated = { ...meta, ...patch };
      if (updated.xUrl) {
        const m = updated.xUrl.match(/status\/(\d+)/);
        if (m) updated.xPostId = m[1];
        if (!updated.publishedAt) updated.publishedAt = new Date().toISOString();
        updated.status = 'published';
      }
      fs.writeFileSync(metaPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
      const indexPath = path.join(ROOT, 'posts', 'index.json');
      if (fs.existsSync(indexPath)) {
        const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        idx.posts = idx.posts.map((p) => (p.id === id ? { ...p, status: updated.status, xUrl: updated.xUrl } : p));
        fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
      }
      sendJson(res, 200, { ok: true, meta: updated });
      return;
    }

    // API: Render cover & tables & bundle
    if (req.method === 'POST' && pathname === '/api/render-assets') {
      const { id } = JSON.parse(await readBody(req));
      const postRel = path.join('posts', path.basename(id));
      const cover = renderCover({ postDir: postRel });
      const tables = renderTablesForPost(postRel);
      const bundle = buildPublishBundle(postRel);
      sendJson(res, 200, { ok: true, cover, tables, bundle });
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

    // API: Topics
    if (req.method === 'GET' && pathname === '/api/topics') {
      const latestPath = path.join(ROOT, 'data', 'topics', 'latest.json');
      if (fs.existsSync(latestPath)) {
        sendJson(res, 200, JSON.parse(fs.readFileSync(latestPath, 'utf8')));
      } else {
        sendJson(res, 200, { fetchedAt: null, sourceStatus: [], topRecommended: [], allTopics: [], xipingSites: XIPING_SITES });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/topics/refresh') {
      const payload = await runTopicRadar();
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/topics/manual') {
      const { title, url, source, note, category } = JSON.parse(await readBody(req));
      const inboxPath = path.join(ROOT, 'data', 'topics', 'manual_inbox.json');
      fs.mkdirSync(path.dirname(inboxPath), { recursive: true });
      const list = fs.existsSync(inboxPath) ? JSON.parse(fs.readFileSync(inboxPath, 'utf8')) : [];
      list.unshift({ title: title || url, url, source: source || '人工灵感库', note: note || '', category: category || 'ai-lab', addedAt: new Date().toISOString() });
      fs.writeFileSync(inboxPath, JSON.stringify(list, null, 2) + '\n', 'utf8');
      const payload = await runTopicRadar();
      sendJson(res, 200, { ok: true, payload });
      return;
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

    if (req.method === 'POST' && pathname === '/api/analytics/upload') {
      const { filename, csvContent } = JSON.parse(await readBody(req));
      const safeName = (filename || `x_analytics_${Date.now()}.csv`).replace(/[^A-Za-z0-9._-]/g, '_');
      const finalName = safeName.endsWith('.csv') ? safeName : `${safeName}.csv`;
      const dest = path.join(ROOT, 'data', 'analytics', finalName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, csvContent, 'utf8');
      const report = analyzeAnalyticsCsvs();
      sendJson(res, 200, { ok: true, savedAs: finalName, report });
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

    // API: Daily Short-Post Pre-Flight Auditor & Generator
    if (req.method === 'GET' && pathname === '/api/short-posts') {
      sendJson(res, 200, loadShortPostsHistory());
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
      const variants = generateShortPostVariants(body);
      sendJson(res, 200, { ok: true, variants });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/short-posts/save') {
      const body = JSON.parse(await readBody(req));
      const saved = saveShortPostRecord(body);
      sendJson(res, 200, { ok: true, item: saved, history: loadShortPostsHistory() });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { error: err.message || String(err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`🚀 X 90天日更工作台已启动: http://127.0.0.1:${PORT}`);
});
