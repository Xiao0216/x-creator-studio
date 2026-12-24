#!/usr/bin/env node
/**
 * X Article 2000x800 (5:2) 封面图文字与进度条精准叠加器
 * - 优先使用当日由当前账号 image-generator 基于 assets/cover_master.jpg 生成的无字底图 (03_assets/00_cover_bg.png)
 * - 若未提供无字底图，也可直接基于 assets/cover_master.jpg 保留右侧 IP 人物，左侧用同色系钴蓝网格底板覆盖并精准渲染文字与 Day N/90 进度条
 * - 使用本机 Chrome Headless 渲染，零错字、进度条像素级精准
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

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      args[key] = val;
    }
  }
  return args;
}

function toDataUri(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function renderCover({ postDir, bgPath, outPath, overrides = {} }) {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`未找到本机 Google Chrome: ${CHROME_PATH}`);
  }

  let meta = {
    day: 3,
    totalDays: 90,
    cover: {
      seriesTop: 'X · 90天手搓公开实验',
      mainTitle: '深挖核弹能力',
      subEn: 'LOCAL HANDS-ON BENCHMARK',
      subZh: '本地真机实测与完整避坑教程',
      footerEn: 'LOCAL WORKBENCH BENCHMARK | DAY 3 OF 90',
    },
  };

  if (postDir) {
    const absPostDir = path.resolve(ROOT, postDir);
    const metaPath = path.join(absPostDir, 'meta.json');
    if (fs.existsSync(metaPath)) {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }
    const candidateBg = path.join(absPostDir, '03_assets', '00_cover_bg.png');
    if (!bgPath && fs.existsSync(candidateBg)) bgPath = candidateBg;
    if (!outPath) outPath = path.join(absPostDir, '03_assets', '00_cover.png');
  }

  const masterPath = path.join(ROOT, 'assets', 'cover_master.jpg');
  const usingMasterFallback = !bgPath;
  const resolvedBg = bgPath ? path.resolve(ROOT, bgPath) : masterPath;
  if (!fs.existsSync(resolvedBg)) {
    throw new Error(`找不到背景图: ${resolvedBg}`);
  }

  const day = Number(overrides.day || meta.day || 1);
  const totalDays = Number(overrides.totalDays || meta.totalDays || 90);
  const pct = Math.max(2, Math.min(100, (day / totalDays) * 100));
  const dayPadded = String(day).padStart(2, '0');

  const seriesTop = overrides.seriesTop || meta.cover?.seriesTop || 'X · 90天手搓公开实验';
  const authorTag = overrides.author || meta.cover?.author || 'HushAI';
  const mainTitle = overrides.mainTitle || meta.cover?.mainTitle || meta.shortTitle || '本地硬核实测';
  const subEn = overrides.subEn || meta.cover?.subEn || 'HANDS-ON DEEP DIVE';
  const subZh = overrides.subZh || meta.cover?.subZh || meta.articleTitle || '';
  const rawFooter = overrides.footerEn || meta.cover?.footerEn || `LOCAL WORKBENCH BENCHMARK | DAY ${day} OF ${totalDays}`;
  const footerEn = /hushai/i.test(rawFooter) ? rawFooter : `${authorTag.toUpperCase()} | ${rawFooter}`;

  const bgDataUri = toDataUri(resolvedBg);
  const brushZhFont = path.join(ROOT, 'assets', 'fonts', 'MaShanZheng-Regular.ttf');
  const brushEnFont = path.join(ROOT, 'assets', 'fonts', 'CaveatBrush-Regular.ttf');
  const fontFaceCss = [
    fs.existsSync(brushZhFont)
      ? `@font-face { font-family: "CoverBrushZH"; src: url("file://${brushZhFont}") format("truetype"); font-weight: 400 900; font-display: block; }`
      : '',
    fs.existsSync(brushEnFont)
      ? `@font-face { font-family: "CoverBrushEN"; src: url("file://${brushEnFont}") format("truetype"); font-weight: 400 900; font-display: block; }`
      : '',
  ].filter(Boolean).join('\n  ');

  const zhLen = Array.from(mainTitle).length;
  const mainFontSize = zhLen <= 5 ? '164px' : zhLen === 6 ? '154px' : zhLen === 7 ? '134px' : '116px';
  const subZhFontSize = Array.from(subZh).length > 26 ? '27px' : '31px';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  ${fontFaceCss}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 2000px;
    height: 800px;
    overflow: hidden;
    background: #1d44a8;
    font-family: "PingFang SC", "Hiragino Sans GB", "SF Pro Display", "Microsoft YaHei", sans-serif;
  }
  .canvas {
    position: relative;
    width: 2000px;
    height: 800px;
    background-image: url("${bgDataUri}");
    background-size: cover;
    background-position: center;
  }
  /* When falling back directly to cover_master.jpg, cleanly repaint left text zone in matching cobalt painterly gradient + grid */
  .left-scrim {
    position: absolute;
    inset: 0;
    background: ${
      usingMasterFallback
        ? 'linear-gradient(90deg, #1b429d 0%, #224cb2 48%, #2856c2 55%, rgba(40, 86, 194, 0.0) 60%)'
        : 'linear-gradient(90deg, rgba(16, 39, 102, 0.72) 0%, rgba(24, 54, 134, 0.36) 44%, rgba(24, 54, 134, 0) 60%)'
    };
  }
  .grid-overlay {
    position: absolute;
    left: 0;
    top: 0;
    width: 1020px;
    height: 800px;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.07) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.07) 1px, transparent 1px);
    background-size: 56px 56px;
    mask-image: linear-gradient(90deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.4) 65%, transparent 100%);
    -webkit-mask-image: linear-gradient(90deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.4) 65%, transparent 100%);
  }
  .content {
    position: relative;
    z-index: 2;
    width: 1140px;
    height: 800px;
    padding: 82px 0 64px 136px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: #fdf8ea;
  }
  .top-series {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: 46px;
    font-weight: 700;
    letter-spacing: 2px;
    color: #fdf8ea;
    text-shadow: 0 4px 18px rgba(10, 22, 60, 0.42);
  }
  .author-pill {
    margin-left: 8px;
    display: inline-flex;
    align-items: center;
    height: 36px;
    padding: 0 14px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    border: 1px solid rgba(255, 255, 255, 0.3);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: 1px;
    color: #ffffff;
    text-shadow: none;
  }
  .x-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 52px;
    font-weight: 900;
    line-height: 1;
  }
  .day-row {
    display: flex;
    align-items: baseline;
    gap: 26px;
    margin-top: 22px;
  }
  .day-text {
    font-family: "CoverBrushEN", "Brush Script MT", "Marker Felt", cursive;
    font-size: 162px;
    font-weight: 700;
    line-height: 0.92;
    color: #fdf8ea;
    text-shadow: 0 8px 26px rgba(8, 20, 56, 0.44);
    letter-spacing: 1px;
    transform: skewX(-5deg);
    transform-origin: left bottom;
  }
  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 12px;
    transform: translateY(-16px);
  }
  .progress-dot {
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: #fdf8ea;
    box-shadow: 0 0 12px rgba(255,255,255,0.7);
  }
  .progress-track {
    width: 124px;
    height: 7px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    width: ${pct.toFixed(1)}%;
    border-radius: 999px;
    background: #fdf8ea;
  }
  .progress-label {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: 1px;
    color: rgba(246, 243, 232, 0.88);
    font-variant-numeric: tabular-nums;
  }
  .main-title {
    margin-top: 14px;
    font-family: "CoverBrushZH", "Xingkai SC", "STXingkai", "Kaiti SC", "PingFang SC", serif;
    font-size: ${mainFontSize};
    font-weight: 400;
    line-height: 1.02;
    letter-spacing: 4px;
    color: #fdf8ea;
    -webkit-text-stroke: 1.8px rgba(253, 248, 234, 0.42);
    paint-order: stroke fill;
    text-shadow: 0 10px 28px rgba(8, 20, 56, 0.5);
    max-width: 980px;
    white-space: nowrap;
  }
  .sub-en {
    margin-top: 10px;
    margin-left: 146px;
    font-size: 27px;
    font-weight: 700;
    letter-spacing: 2.2px;
    text-transform: uppercase;
    color: #eef3ff;
    text-shadow: 0 3px 12px rgba(8, 20, 56, 0.42);
    white-space: nowrap;
  }
  .bottom-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 4px;
  }
  .sub-zh {
    font-size: ${subZhFontSize};
    font-weight: 500;
    color: rgba(245, 248, 255, 0.94);
    letter-spacing: 0.8px;
    white-space: nowrap;
    line-height: 1.3;
    text-shadow: 0 2px 10px rgba(8, 20, 56, 0.36);
  }
  .footer-en {
    font-size: 20px;
    font-weight: 500;
    letter-spacing: 2.2px;
    text-transform: uppercase;
    color: rgba(218, 228, 255, 0.76);
    white-space: nowrap;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="left-scrim"></div>
    <div class="grid-overlay"></div>
    <div class="content">
      <div>
        <div class="top-series">
          <span class="x-mark">𝕏</span>
          <span>${escapeHtml(seriesTop.replace(/^X\s*·?\s*/i, '· '))}</span>
          <span class="author-pill">${escapeHtml(authorTag)}</span>
        </div>
        <div class="day-row">
          <div class="day-text">Day ${day}/${totalDays}</div>
          <div class="progress-wrap">
            <div class="progress-dot"></div>
            <div class="progress-track"><div class="progress-fill"></div></div>
            <div class="progress-label">${dayPadded} / ${totalDays}</div>
          </div>
        </div>
        <div class="main-title">${escapeHtml(mainTitle)}</div>
        <div class="sub-en">${escapeHtml(subEn)}</div>
      </div>
      <div class="bottom-block">
        <div class="sub-zh">${escapeHtml(subZh)}</div>
        <div class="footer-en">${escapeHtml(footerEn)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;

  const tmpHtml = path.join(os.tmpdir(), `x_cover_${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');

  const resolvedOut = path.resolve(ROOT, outPath || 'assets/cover_preview.png');
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  try {
    execFileSync(
      CHROME_PATH,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        '--window-size=2000,800',
        `--screenshot=${resolvedOut}`,
        `file://${tmpHtml}`,
      ],
      { stdio: 'pipe', timeout: 25000 }
    );
  } finally {
    if (fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml);
  }

  return { outPath: resolvedOut, usingMasterFallback };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const res = renderCover({
      postDir: args.post,
      bgPath: args.bg,
      outPath: args.out,
      overrides: {
        day: args.day,
        totalDays: args['total-days'],
        author: args.author,
        mainTitle: args.main || args.title,
        subEn: args['sub-en'] || args.en,
        subZh: args['sub-zh'] || args.subtitle,
        footerEn: args.footer,
      },
    });
    console.log(`✅ 封面已渲染 (2000×800): ${res.outPath}`);
    if (res.usingMasterFallback) {
      console.log('   ℹ️ 使用了母版 cover_master.jpg 底板。若需换背景/动作，可先用内置 image-generator 生成无字底图存为 03_assets/00_cover_bg.png 再运行本命令。');
    }
  } catch (err) {
    console.error('❌ 封面渲染失败:', err.message);
    process.exit(1);
  }
}
