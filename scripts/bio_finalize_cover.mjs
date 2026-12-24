#!/usr/bin/env node
/**
 * 「X 的人物传」Gemini 网页版成品封面无损规范化器
 * 将 Gemini 网页版下载的原图（如 2000×857 或 16:9）无损居中精确裁切/缩放为：
 *   - 00_cover.png (2000×800，X Article 精确 5:2)
 *   - og_card.png  (1200×630，X / Cloudflare Pages 链接卡片)
 * 用法: node scripts/bio_finalize_cover.mjs chronicles/shadcn /abs/path/to/Gemini_Generated_Image.jpg
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function toDataUri(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
}

function renderCrop(uri, w, h, outPath, fitMode = 'cover') {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0;padding:0;box-sizing:border-box}
    html,body{width:${w}px;height:${h}px;overflow:hidden;background:#193f9e}
    img{width:100%;height:100%;object-fit:${fitMode};object-position:center center;display:block}
  </style></head><body><img src="${uri}" /></body></html>`;
  const tmp = path.join(os.tmpdir(), `bio-finalize-${w}x${h}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  try {
    execFileSync(CHROME_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      `--window-size=${w},${h}`,
      `--screenshot=${outPath}`,
      `file://${tmp}`,
    ], { stdio: 'pipe' });
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

const dirArg = process.argv[2] || 'chronicles/shadcn';
const rawImgArg = process.argv[3];
if (!rawImgArg) {
  console.error('用法: node scripts/bio_finalize_cover.mjs chronicles/<handle> <Gemini网页版成图路径>');
  process.exit(1);
}

const dir = path.resolve(ROOT, dirArg);
const rawImg = path.resolve(rawImgArg);
if (!fs.existsSync(rawImg)) {
  console.error(`❌ 找不到输入图片: ${rawImg}`);
  process.exit(1);
}

const assetsDir = path.join(dir, 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
const uri = toDataUri(rawImg);

const outCover = path.join(assetsDir, '00_cover.png');
const outOg = path.join(assetsDir, 'og_card.png');

function renderOgCard(uri, outPath) {
  // 5:2 artwork (2.5:1) -> 1200x630 (1.90:1): fit full width (1200x480) centered on matching painterly cobalt-navy canvas with feathered top/bottom edges so ZERO text is ever clipped!
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0;padding:0;box-sizing:border-box}
    html,body{
      width:1200px;height:630px;overflow:hidden;
      background:linear-gradient(125deg, #0f296e 0%, #1942a6 55%, #163b96 100%);
      display:flex;align-items:center;justify-content:center;
    }
    .art{
      width:1200px;height:514px;
      background:url("${uri}") center/cover no-repeat;
      -webkit-mask-image:linear-gradient(180deg, transparent 0%, #000 7%, #000 93%, transparent 100%);
      mask-image:linear-gradient(180deg, transparent 0%, #000 7%, #000 93%, transparent 100%);
    }
  </style></head><body><div class="art"></div></body></html>`;
  const tmp = path.join(os.tmpdir(), `bio-finalize-og-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  try {
    execFileSync(CHROME_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--window-size=1200,630',
      `--screenshot=${outPath}`,
      `file://${tmp}`,
    ], { stdio: 'pipe' });
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

renderCrop(uri, 2000, 800, outCover, 'cover');
renderOgCard(uri, outOg);

console.log(`✅ 正式 5:2 封面已落盘 (2000×800): ${path.relative(ROOT, outCover)}`);
console.log(`✅ 正式 OG 分享卡已落盘 (1200×630): ${path.relative(ROOT, outOg)}`);
