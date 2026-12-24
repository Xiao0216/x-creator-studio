#!/usr/bin/env node
/**
 * 「X 的人物传」代码兜底 5:2 封面渲染器 (2000x800) + 1200x630 OG 图
 * 美学升级：100% 锁定 assets/cover_master.jpg 原生克莱因钴蓝水粉画布、奶白干笔毛笔字阶、
 * 纯白发光圆点进度条与右侧手绘少年 IP，辅以克制通透的钴蓝蓝图人物徽章（告别黑框 SaaS 廉价感）。
 * 首选仍为将 cover_master.jpg 拖入 Gemini 网页版 (gemini.google.com/app) 直出手绘肖像版。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { escapeHtml } from './lib/markdown.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function toDataUri(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
}

function screenshotHtml(html, width, height, outPath) {
  const tmpHtml = path.join(os.tmpdir(), `hushai-bio-cover-${Date.now()}-${width}x${height}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');
  try {
    execFileSync(CHROME_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      `--window-size=${width},${height}`,
      `--screenshot=${outPath}`,
      `file://${tmpHtml}`,
    ], { stdio: 'pipe' });
  } finally {
    try { fs.unlinkSync(tmpHtml); } catch {}
  }
}

function buildFontsCss() {
  const zhFont = path.join(ROOT, 'assets', 'fonts', 'MaShanZheng-Regular.ttf');
  const enFont = path.join(ROOT, 'assets', 'fonts', 'CaveatBrush-Regular.ttf');
  return [
    fs.existsSync(zhFont)
      ? `@font-face { font-family: "CoverBrushZH"; src: url("file://${zhFont}") format("truetype"); font-weight: 400 900; font-display: block; }`
      : '',
    fs.existsSync(enFont)
      ? `@font-face { font-family: "CoverBrushEN"; src: url("file://${enFont}") format("truetype"); font-weight: 400 900; font-display: block; }`
      : '',
  ].filter(Boolean).join('\n');
}

function renderBioCover(dirArg) {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`未找到本机 Google Chrome: ${CHROME_PATH}`);
  }
  const dir = path.resolve(ROOT, dirArg || 'chronicles/shadcn');
  const profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
  const avatarPath = path.resolve(dir, profile.identity.avatar);
  const masterPath = path.join(ROOT, 'assets', 'cover_master.jpg');
  const avatarUri = toDataUri(avatarPath);
  const masterUri = toDataUri(masterPath);
  const fontCss = buildFontsCss();

  const joined = profile.identity.joinedX.yearMonth;
  const asOf = profile.snapshot?.capturedAt ?? profile.meta.publishDate;
  const days = Math.floor((Date.parse(asOf) - Date.parse(`${joined}-01`)) / 86400000).toLocaleString('en-US');
  const topStats = (profile.identity.numbers || []).slice(0, 2);
  const cover = profile.cover;
  const issueNo = profile.meta.issueNo;
  const issueNum = Number(issueNo.replace(/\D/g, '')) || 1;
  const pct = Math.max(6, Math.min(100, issueNum));
  const mainLen = Array.from(cover.mainTitle).length;
  const mainSize = mainLen <= 4 ? '176px' : mainLen === 5 ? '166px' : '146px';

  const html5x2 = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  ${fontCss}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 2000px; height: 800px; overflow: hidden;
    background: #1b429d;
    font-family: "PingFang SC", "Hiragino Sans GB", "SF Pro Display", sans-serif;
    color: #fdf8ea;
  }
  .canvas {
    position: relative; width: 2000px; height: 800px;
    background-image: url("${masterUri}");
    background-size: cover;
    background-position: center;
  }
  /* Seamless painterly cobalt repaint over left typography zone, preserving right hand-drawn boy & cat */
  .left-scrim {
    position: absolute; inset: 0;
    background: linear-gradient(90deg, #193f9a 0%, #2049af 47%, #2755c2 55%, rgba(39, 85, 194, 0) 62%);
  }
  .grid-overlay {
    position: absolute; left: 0; top: 0; width: 1080px; height: 800px;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.075) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.075) 1px, transparent 1px);
    background-size: 56px 56px;
    mask-image: linear-gradient(90deg, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.36) 62%, transparent 100%);
    -webkit-mask-image: linear-gradient(90deg, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.36) 62%, transparent 100%);
  }
  .content {
    position: relative; z-index: 3;
    width: 1120px; height: 800px;
    padding: 68px 0 54px 132px;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .series-top {
    font-size: 40px; font-weight: 800; letter-spacing: 0.03em; color: #fdf8ea;
    text-shadow: 0 4px 16px rgba(10, 24, 68, 0.28);
  }
  .progress-row {
    display: flex; align-items: baseline; gap: 24px; margin-top: 12px;
  }
  .brush-no {
    font-family: "CoverBrushEN", cursive;
    font-size: 126px; line-height: 0.92; color: #fdf8ea;
    letter-spacing: 0.01em;
    text-shadow: 0 8px 24px rgba(10, 25, 74, 0.34);
  }
  .bar-wrap {
    display: flex; align-items: center; gap: 16px; width: 320px; transform: translateY(-10px);
  }
  .bar-track {
    position: relative; flex: 1; height: 12px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.26);
  }
  .bar-fill {
    width: ${pct}%; min-width: 24px; height: 100%; border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 18px rgba(255, 255, 255, 0.85);
  }
  .bar-num {
    font-family: "SF Pro Display", ui-monospace, sans-serif;
    font-size: 21px; font-weight: 700; letter-spacing: 0.06em;
    color: rgba(253, 248, 234, 0.9);
  }
  .title-block {
    margin: 2px 0 8px;
  }
  .main-title {
    font-family: "CoverBrushZH", "PingFang SC", sans-serif;
    font-size: ${mainSize}; line-height: 1.04; letter-spacing: 0.025em;
    color: #fdf8ea; white-space: nowrap;
    text-shadow: 0 10px 28px rgba(10, 24, 68, 0.36);
  }
  .sub-en {
    margin-top: 10px; padding-left: 84px;
    font-size: 24px; font-weight: 800; letter-spacing: 0.07em;
    color: #ffffff; text-transform: uppercase;
  }
  .bottom-block {
    display: flex; flex-direction: column; gap: 8px;
  }
  .sub-zh {
    font-size: 31px; font-weight: 700; color: #fdf8ea; letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .footer-en {
    font-size: 19px; font-weight: 600; letter-spacing: 0.07em;
    color: rgba(219, 234, 254, 0.84); text-transform: uppercase;
  }
  .sig {
    margin-top: 18px;
    font-size: 25px; font-weight: 700; color: #fdf8ea; letter-spacing: 0.01em;
  }

  /* Subtle Editorial Blueprint Subject Medallion floating cleanly in Cobalt mid-space */
  .subject-medallion {
    position: absolute; left: 748px; top: 60px; z-index: 3;
    display: flex; align-items: center; gap: 15px;
    padding: 12px 22px 12px 12px; border-radius: 999px;
    background: linear-gradient(135deg, rgba(20, 50, 130, 0.82), rgba(32, 74, 178, 0.62));
    backdrop-filter: blur(16px);
    border: 1.5px solid rgba(255, 255, 255, 0.36);
    box-shadow: 0 18px 40px rgba(8, 22, 68, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.35);
  }
  .med-av {
    width: 72px; height: 72px; border-radius: 50%; padding: 2.5px;
    background: linear-gradient(135deg, #ffffff, #ffd699);
    flex-shrink: 0;
  }
  .med-av img {
    width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block;
  }
  .med-handle {
    font-size: 25px; font-weight: 850; color: #fdf8ea; line-height: 1.1; letter-spacing: -0.02em;
  }
  .med-meta {
    font-family: ui-monospace, "SF Pro Display", monospace;
    font-size: 14.5px; font-weight: 700; color: #dbeafe; margin-top: 3px;
  }
  .med-stats {
    font-family: ui-monospace, monospace;
    font-size: 14px; font-weight: 800; color: #ffe08a; margin-top: 2px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="left-scrim"></div>
    <div class="grid-overlay"></div>

    <div class="subject-medallion">
      <div class="med-av"><img src="${avatarUri}" alt="avatar" /></div>
      <div>
        <div class="med-handle">@${escapeHtml(profile.meta.handle)}</div>
        <div class="med-meta">JOINED ${escapeHtml(joined)} · ${days} DAYS</div>
        <div class="med-stats">${topStats.map(s => `${escapeHtml(s.value)} ${escapeHtml(s.labelEn)}`).join(' · ')}</div>
      </div>
    </div>

    <div class="content">
      <div>
        <div class="series-top">𝕏 · 人物传 · 顶级玩家逆向档案</div>
        <div class="progress-row">
          <div class="brush-no">${escapeHtml(issueNo)}</div>
          <div class="bar-wrap">
            <div class="bar-track"><div class="bar-fill"></div></div>
            <div class="bar-num">${String(issueNum).padStart(3, '0')} / 100</div>
          </div>
        </div>
      </div>

      <div class="title-block">
        <div class="main-title">${escapeHtml(cover.mainTitle)}</div>
        <div class="sub-en">${escapeHtml(cover.subEn)}</div>
      </div>

      <div class="bottom-block">
        <div class="sub-zh">${escapeHtml(cover.subZh)}</div>
        <div class="footer-en">${escapeHtml(cover.footerEn)}</div>
        <div class="sig">Hush-Ai @Jinshen0716</div>
      </div>
    </div>
  </div>
</body>
</html>`;

  const htmlOg = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  ${fontCss}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1200px; height: 630px; overflow: hidden;
    background: #1b429d; color: #fdf8ea;
    font-family: "PingFang SC", "SF Pro Display", sans-serif;
  }
  .bg {
    position: relative; width: 1200px; height: 630px;
    background-image: url("${masterUri}");
    background-size: cover; background-position: 62% center;
  }
  .scrim {
    position: absolute; inset: 0;
    background: linear-gradient(90deg, #183d96 0%, #2049af 54%, rgba(32, 73, 175, 0.28) 100%);
  }
  .grid {
    position: absolute; inset: 0;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.07) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.07) 1px, transparent 1px);
    background-size: 46px 46px;
  }
  .wrap {
    position: relative; z-index: 2; padding: 48px 58px; height: 100%;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .top { display: flex; justify-content: space-between; align-items: center; font-size: 26px; font-weight: 800; }
  .mid { display: flex; align-items: center; gap: 30px; }
  .av { width: 138px; height: 138px; border-radius: 50%; padding: 4px; background: linear-gradient(135deg,#fff,#ffd699); flex-shrink:0; box-shadow:0 16px 36px rgba(8,20,60,.35); }
  .av img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block; }
  .no { font-family: "CoverBrushEN", cursive; font-size: 64px; line-height: 1; color: #fdf8ea; }
  .big { font-family: "CoverBrushZH", sans-serif; font-size: 112px; line-height: 1.04; color: #fdf8ea; text-shadow: 0 8px 24px rgba(8,20,60,.35); }
  .sub { font-size: 26px; font-weight: 700; color: #fdf8ea; margin-top: 8px; }
  .foot { display: flex; justify-content: space-between; font-family: ui-monospace, monospace; font-size: 18px; font-weight: 700; color: rgba(253,248,234,0.88); border-top: 1px solid rgba(255,255,255,0.24); padding-top: 16px; }
</style>
</head>
<body>
  <div class="bg">
    <div class="scrim"></div>
    <div class="grid"></div>
    <div class="wrap">
      <div class="top">
        <span>𝕏 · 人物传 · 顶级玩家逆向档案</span>
        <span>HushAI</span>
      </div>
      <div class="mid">
        <div class="av"><img src="${avatarUri}" alt="avatar" /></div>
        <div>
          <div class="no">${escapeHtml(issueNo)} · @${escapeHtml(profile.meta.handle)}</div>
          <div class="big">${escapeHtml(cover.mainTitle)}</div>
          <div class="sub">${escapeHtml(cover.subZh)}</div>
        </div>
      </div>
      <div class="foot">
        <span>JOINED ${escapeHtml(joined)} · 164K ★ · 50M/MO REGISTRY · Hush-Ai @Jinshen0716</span>
        <span>/c/${escapeHtml(profile.meta.handle)}</span>
      </div>
    </div>
  </div>
</body>
</html>`;

  const outCover = path.join(dir, 'assets', '00_cover.png');
  const outOg = path.join(dir, 'assets', 'og_card.png');
  screenshotHtml(html5x2, 2000, 800, outCover);
  screenshotHtml(htmlOg, 1200, 630, outOg);

  console.log(`✅ 5:2 母版级封面已生成 (2000×800): ${path.relative(ROOT, outCover)}`);
  console.log(`✅ OG 分享卡已生成 (1200×630): ${path.relative(ROOT, outOg)}`);
}

renderBioCover(process.argv[2]);
