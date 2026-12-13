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
  const mainTitle = overrides.mainTitle || meta.cover?.mainTitle || meta.shortTitle || '本地硬核实测';
  const subEn = overrides.subEn || meta.cover?.subEn || 'LOCAL HANDS-ON BENCHMARK';
  const subZh = overrides.subZh || meta.cover?.subZh || meta.articleTitle || '';
  const footerEn = overrides.footerEn || meta.cover?.footerEn || `LOCAL WORKBENCH BENCHMARK | DAY ${day} OF ${totalDays}`;

  const bgDataUri = toDataUri(resolvedBg);

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 2000px;
    height: 800px;
    overflow: hidden;
    background: #1d44a8;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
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
        : 'linear-gradient(90deg, rgba(18, 42, 108, 0.72) 0%, rgba(24, 54, 134, 0.42) 45%, rgba(24, 54, 134, 0) 62%)'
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
    width: 1120px;
    height: 800px;
    padding: 88px 0 70px 136px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: #f6f3e8;
  }
  .top-series {
    display: flex;
    align-items: center;
    gap: 18px;
    font-size: 46px;
    font-weight: 700;
    letter-spacing: 2px;
    color: #f7f4ea;
    text-shadow: 0 4px 18px rgba(10, 22, 60, 0.4);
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
    gap: 28px;
    margin-top: 14px;
  }
  .day-text {
    font-family: "Brush Script MT", "Snell Roundhand", "Chalkboard SE", "Marker Felt", cursive;
    font-size: 138px;
    font-weight: 700;
    line-height: 1;
    color: #fdf9ec;
    text-shadow: 0 8px 28px rgba(10, 22, 60, 0.38);
    letter-spacing: 1px;
  }
  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 14px;
    transform: translateY(-10px);
  }
  .progress-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fdf9ec;
    box-shadow: 0 0 12px rgba(255,255,255,0.65);
  }
  .progress-track {
    width: 120px;
    height: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    width: ${pct.toFixed(1)}%;
    border-radius: 999px;
    background: #fdf9ec;
  }
  .progress-label {
    font-size: 26px;
    font-weight: 600;
    letter-spacing: 1px;
    color: rgba(246, 243, 232, 0.88);
    font-variant-numeric: tabular-nums;
  }
  .main-title {
    margin-top: 10px;
    font-family: "Xingkai SC", "STXingkai", "HanziPen SC", "Kaiti SC", "PingFang SC", serif;
    font-size: ${mainTitle.length > 7 ? '118px' : '142px'};
    font-weight: 800;
    line-height: 1.08;
    letter-spacing: 4px;
    color: #fdf9ec;
    text-shadow: 0 10px 30px rgba(10, 22, 60, 0.45);
    max-width: 960px;
    white-space: nowrap;
  }
  .bottom-block {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .sub-en {
    font-size: 31px;
    font-weight: 700;
    letter-spacing: 3px;
    text-transform: uppercase;
    color: #eef2ff;
    opacity: 0.96;
  }
  .sub-zh {
    font-size: 36px;
    font-weight: 600;
    color: rgba(245, 247, 255, 0.94);
    letter-spacing: 1px;
    max-width: 920px;
    line-height: 1.35;
  }
  .footer-en {
    margin-top: 4px;
    font-size: 23px;
    font-weight: 500;
    letter-spacing: 2.5px;
    text-transform: uppercase;
    color: rgba(226, 234, 255, 0.72);
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="left-scrim"></div>
    <div class="grid-overlay"></div>
    <div class="content">
      <div>
        <div class="top-series"><span class="x-mark">𝕏</span><span>${escapeHtml(seriesTop.replace(/^X\s*·?\s*/i, '· '))}</span></div>
        <div class="day-row">
          <div class="day-text">Day ${day}/${totalDays}</div>
          <div class="progress-wrap">
            <div class="progress-dot"></div>
            <div class="progress-track"><div class="progress-fill"></div></div>
            <div class="progress-label">${dayPadded} / ${totalDays}</div>
          </div>
        </div>
        <div class="main-title">${escapeHtml(mainTitle)}</div>
      </div>
      <div class="bottom-block">
        <div class="sub-en">${escapeHtml(subEn)}</div>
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
        mainTitle: args.main,
        subEn: args['sub-en'],
        subZh: args['sub-zh'],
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
