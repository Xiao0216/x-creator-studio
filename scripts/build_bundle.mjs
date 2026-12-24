#!/usr/bin/env node
/**
 * 为指定每日目录生成独立可双击打开的「X 长文一键富文本复制发布页」: 07_publish_ready.html
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertMarkdownForX, escapeHtml, parseFrontmatter } from './lib/markdown.mjs';
import { readEpisodes } from './rsi/episodes.mjs';
import { captureEditDiffPreference } from './rsi/inner_loop.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export function buildPublishBundle(postDir) {
  const absPostDir = path.resolve(ROOT, postDir);
  const metaPath = path.join(absPostDir, 'meta.json');
  const mdPath = path.join(absPostDir, '06_final_article.md');
  if (!fs.existsSync(mdPath)) throw new Error(`找不到定稿文件: ${mdPath}`);

  const meta = fs.existsSync(metaPath)
    ? JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    : { shortTitle: path.basename(absPostDir), articleTitle: path.basename(absPostDir), teasers: [] };

  const rawMd = fs.readFileSync(mdPath, 'utf8');
  const { frontmatter, body } = parseFrontmatter(rawMd);
  // Capture raw->final edit preference automatically for CLI/Agent-authored articles (SHA-256 deduped)
  const rawDraftPath = path.join(absPostDir, '04_draft_raw.md');
  if (fs.existsSync(rawDraftPath)) {
    try {
      const beforeText = fs.readFileSync(rawDraftPath, 'utf8');
      if (beforeText.trim() && beforeText.trim() !== rawMd.trim()) {
        const diffHash = crypto.createHash('sha256').update(beforeText + '\n---\n' + rawMd).digest('hex').slice(0, 16);
        const refId = meta.id || path.basename(absPostDir);
        const existing = readEpisodes({ kind: 'inner_preference' });
        const alreadyLogged = existing.some((e) => e.refId === refId && e.features?.diffHash === diffHash);
        if (!alreadyLogged) {
          captureEditDiffPreference({
            type: 'article_edit',
            lane: 'article',
            refId,
            beforeText,
            afterText: rawMd,
            meta: { source: 'build_bundle_raw_to_final', diffHash },
          });
        }
      }
    } catch {}
  }
  const articleTitle = meta.articleTitle || frontmatter.title || meta.shortTitle;
  const converted = convertMarkdownForX(body);

  const assetsDir = path.join(absPostDir, '03_assets');
  const actualAssets = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)).sort()
    : [];

  const bundleData = {
    meta,
    articleTitle,
    xHtml: converted.xHtml,
    plainText: converted.plainText,
    segments: converted.segments,
    assetsOrder: converted.assetsOrder,
    actualAssets,
  };

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>X 长文一键发布台 · ${escapeHtml(articleTitle)}</title>
<style>
  :root {
    --bg: #0b0f19;
    --panel: #131a2a;
    --panel2: #192238;
    --border: rgba(148, 163, 184, 0.18);
    --text: #eef2ff;
    --muted: #94a3b8;
    --accent: #3b82f6;
    --green: #10b981;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: "PingFang SC", -apple-system, sans-serif; line-height: 1.65; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 28px 20px 64px; }
  .topbar { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--border); }
  .tag { display: inline-block; background: rgba(59,130,246,0.18); color: #93c5fd; border: 1px solid rgba(59,130,246,0.4); padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .grid { display: grid; grid-template-columns: 360px 1fr; gap: 20px; }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 18px; }
  .card h2 { font-size: 16px; margin: 0 0 12px; display: flex; justify-content: space-between; align-items: center; }
  .btn { background: var(--accent); color: #fff; border: none; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; transition: 0.15s; }
  .btn:hover { filter: brightness(1.1); }
  .btn.green { background: var(--green); }
  .btn.ghost { background: var(--panel2); color: var(--text); border: 1px solid var(--border); }
  textarea, input[type=text] { width: 100%; background: #0d1322; color: var(--text); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-family: inherit; font-size: 14px; line-height: 1.6; }
  .tabs { display: flex; gap: 8px; margin-bottom: 10px; }
  .tab { padding: 4px 10px; font-size: 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--panel2); color: var(--muted); cursor: pointer; }
  .tab.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  .preview { background: #0e1424; border: 1px solid var(--border); border-radius: 12px; padding: 24px 28px; }
  .preview h2, .preview h3 { color: #fff; margin-top: 24px; }
  .preview a { color: #60a5fa; }
  .preview pre { background: #070b14; padding: 14px; border-radius: 10px; overflow-x: auto; border: 1px solid var(--border); }
  .preview blockquote { border-left: 3px solid var(--accent); margin: 14px 0; padding: 6px 14px; color: #cbd5e1; background: rgba(59,130,246,0.08); border-radius: 0 8px 8px 0; }
  .asset-slot, .table-slot { margin: 16px 0; padding: 14px; border: 1px dashed rgba(96,165,250,0.45); border-radius: 10px; background: rgba(59,130,246,0.06); }
  .asset-slot img { max-width: 100%; border-radius: 8px; margin-top: 10px; display: block; }
  .asset-badge { font-size: 12px; font-weight: 700; color: #93c5fd; }
  .asset-list { list-style: none; padding: 0; margin: 0; font-size: 13px; }
  .asset-list li { padding: 8px 10px; background: var(--panel2); border-radius: 8px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
  .seg-card { background: var(--panel2); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  .toast { position: fixed; bottom: 24px; right: 24px; background: #10b981; color: #052e16; font-weight: 700; padding: 10px 18px; border-radius: 10px; opacity: 0; pointer-events: none; transition: 0.2s; }
  .toast.show { opacity: 1; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
  th, td { border: 1px solid var(--border); padding: 8px 10px; text-align: left; }
  th { background: rgba(59,130,246,0.2); }
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div>
      <span class="tag">𝕏 90天手搓公开实验 · Day ${meta.day || '?'}/${meta.totalDays || 90}</span>
      <h1 style="margin:8px 0 0;font-size:22px;">${escapeHtml(articleTitle)}</h1>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button class="btn" onclick="copyText(DATA.articleTitle, '长文标题已复制')">一键复制标题</button>
      <button class="btn green" onclick="copyRich(DATA.xHtml, DATA.plainText, 'X 长文富文本正文已复制！直接去 X Article 粘贴')">一键复制 X 长文富文本</button>
    </div>
  </div>

  <div class="grid">
    <div>
      <div class="card">
        <h2><span>1. 外层引流主推文（3版钩子）</span><button class="btn" onclick="copyTeaser()">复制</button></h2>
        <div class="tabs" id="teaserTabs"></div>
        <textarea id="teaserBox" rows="6"></textarea>
        <div id="teaserCount" style="font-size:12px;color:var(--muted);margin-top:6px;"></div>
      </div>

      <div class="card">
        <h2><span>2. 配图顺序清单（03_assets）</span></h2>
        <p style="font-size:12px;color:var(--muted);margin-top:0;">X Article 粘贴富文本后，按顺序拖入对应图片即可：</p>
        <ul class="asset-list" id="assetList"></ul>
      </div>

      <div class="card">
        <h2><span>3. 评论区 1 楼自评</span><button class="btn ghost" onclick="copyText(document.getElementById('replyBox').value, '评论区自评已复制')">复制</button></h2>
        <textarea id="replyBox" rows="4">${escapeHtml(meta.selfReply || meta.replyText || '')}</textarea>
      </div>

      <div class="card">
        <h2><span>4. 次日切片二次引流短推</span><button class="btn ghost" onclick="copyText(document.getElementById('clipBox').value, '次日切片短推已复制')">复制</button></h2>
        <textarea id="clipBox" rows="4">${escapeHtml(meta.nextDayClip || meta.clipText || '')}</textarea>
      </div>
    </div>

    <div>
      <div class="card">
        <h2>
          <span>X Article 富文本预览（支持整体复制 / 按配图分段复制）</span>
          <div style="display:flex;gap:8px;">
            <button class="btn ghost" onclick="toggleMode()">切换分段复制视图</button>
            <button class="btn green" onclick="copyRich(DATA.xHtml, DATA.plainText, '富文本已复制，直接 Ctrl/Cmd+V 粘进 X Article')">复制整篇富文本</button>
          </div>
        </h2>
        <div id="fullView" class="preview">${converted.previewHtml}</div>
        <div id="segView" style="display:none;"></div>
      </div>
    </div>
  </div>
</div>

<div id="toast" class="toast"></div>
<script>
const DATA = ${JSON.stringify(bundleData)};
let activeTeaser = 0;

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  showToast(msg || '已复制');
}

async function copyRich(html, plain, msg) {
  try {
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      showToast(msg || '富文本已复制');
      return;
    }
  } catch (e) {}
  // Fallback for file:// origin: contenteditable selection copy preserves rich text HTML!
  const div = document.createElement('div');
  div.contentEditable = 'true';
  div.style.position = 'fixed';
  div.style.left = '-9999px';
  div.innerHTML = html;
  document.body.appendChild(div);
  const range = document.createRange();
  range.selectNodeContents(div);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand('copy');
  sel.removeAllRanges();
  div.remove();
  showToast(msg || '富文本已复制');
}

function renderTeasers() {
  const list = DATA.meta.teasers && DATA.meta.teasers.length ? DATA.meta.teasers : [''];
  const tabs = document.getElementById('teaserTabs');
  tabs.innerHTML = list.map((_, i) => \`<button class="tab \${i===activeTeaser?'active':''}" onclick="selectTeaser(\${i})">版本 \${i+1}</button>\`).join('');
  const box = document.getElementById('teaserBox');
  box.value = list[activeTeaser] || '';
  updateCount();
}
function selectTeaser(i) { activeTeaser = i; renderTeasers(); }
function updateCount() {
  const v = document.getElementById('teaserBox').value;
  document.getElementById('teaserCount').textContent = \`当前字数：\${v.length} 字（建议 60–140 字，保证手机一屏读完）\`;
}
function copyTeaser() { copyText(document.getElementById('teaserBox').value, '外层引流主推文案已复制'); }
document.getElementById('teaserBox').addEventListener('input', updateCount);

function renderAssets() {
  const ul = document.getElementById('assetList');
  const rows = [];
  rows.push(\`<li><span><strong>封面图</strong> · 00_cover.png (2000×800)</span><span>\${DATA.actualAssets.includes('00_cover.png') ? '✅ 已就绪' : '⏳ 待生成'}</span></li>\`);
  DATA.assetsOrder.forEach(a => {
    const ok = DATA.actualAssets.includes(a.filename);
    rows.push(\`<li><span><strong>#\${a.order}</strong> \${a.filename}（\${a.alt}）</span><span>\${ok ? '✅' : '⏳'}</span></li>\`);
  });
  ul.innerHTML = rows.join('');
}

function renderSegments() {
  const wrap = document.getElementById('segView');
  wrap.innerHTML = DATA.segments.map((s, idx) => \`
    <div class="seg-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong>第 \${s.index} 段</strong>
        <button class="btn green" onclick="copySeg(\${idx})">复制本段富文本</button>
      </div>
      <div style="font-size:13px;color:#cbd5e1;white-space:pre-wrap;max-height:160px;overflow:auto;">\${s.plainText.replace(/</g,'&lt;')}</div>
      \${s.followedByAsset ? \`<div style="margin-top:10px;padding:6px 10px;border-radius:6px;background:rgba(59,130,246,0.16);color:#93c5fd;font-size:12px;">👇 粘贴完本段后，拖入配图：<strong>\${s.followedByAsset.filename}</strong>（\${s.followedByAsset.alt}）</div>\` : ''}
    </div>
  \`).join('');
}
function copySeg(idx) {
  const s = DATA.segments[idx];
  copyRich(s.xHtml, s.plainText, \`第 \${s.index} 段富文本已复制\`);
}
function toggleMode() {
  const f = document.getElementById('fullView');
  const s = document.getElementById('segView');
  const showSeg = s.style.display === 'none';
  f.style.display = showSeg ? 'none' : 'block';
  s.style.display = showSeg ? 'block' : 'none';
}

renderTeasers();
renderAssets();
renderSegments();
</script>
</body>
</html>`;

  const outPath = path.join(absPostDir, '07_publish_ready.html');
  fs.writeFileSync(outPath, html, 'utf8');
  return { outPath, articleTitle, assetsCount: converted.assetsOrder.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const postDir = process.argv[2];
  if (!postDir) {
    console.error('用法: npm run build-bundle -- posts/YYYY-MM-DD_短标题');
    process.exit(1);
  }
  try {
    const res = buildPublishBundle(postDir);
    console.log(`✅ 一键发布页已生成: ${res.outPath}`);
    console.log(`   标题: ${res.articleTitle} | 检测到插图/表格位: ${res.assetsCount} 处`);
  } catch (err) {
    console.error('❌ 生成发布页失败:', err.message);
    process.exit(1);
  }
}
