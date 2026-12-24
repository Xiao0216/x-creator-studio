#!/usr/bin/env node
/**
 * 「X 的人物传」人物头像风格化预处理工具 v2（1:1 对齐 assets/bio_cover_master.jpg）
 * 将任意博主原头像处理为「深普鲁士海军蓝剪影 (#08153B → #132F7A) + 钴蓝干笔 (#245CD1)
 * + 暖奶油高光 (#F6EEE0) + 水粉纸纹」杂志版画质感头像 (1024×1024)，
 * 供与 assets/bio_cover_master.jpg 一同上传 Gemini 网页版 1:1 融图使用。
 * 用法: node scripts/bio_stylize_avatar.mjs chronicles/shadcn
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

function stylizeAvatar(dirArg) {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`未找到本机 Google Chrome: ${CHROME_PATH}`);
  }
  const dir = path.resolve(ROOT, dirArg || 'chronicles/shadcn');
  const profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
  const rawAvatarPath = path.resolve(dir, profile.identity.avatar);
  if (!fs.existsSync(rawAvatarPath)) {
    throw new Error(`找不到原始头像: ${rawAvatarPath}`);
  }

  const outPath = path.join(dir, 'assets', 'avatar_styled.png');
  const avatarUri = toDataUri(rawAvatarPath);

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1024px; height: 1024px; overflow: hidden; background: #143382; }
  canvas { display: block; width: 1024px; height: 1024px; }
</style>
</head>
<body>
<canvas id="c" width="1024" height="1024"></canvas>
<script>
  const img = new Image();
  img.onload = () => {
    const W = 1024, H = 1024;
    const c = document.getElementById('c');
    const ctx = c.getContext('2d');

    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const octx = off.getContext('2d');
    const scale = Math.max(W / img.width, H / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    octx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);

    // 1:1 palette calibrated to assets/bio_cover_master.jpg (deep Prussian navy silhouette + cobalt midtone + warm cream highlights)
    const id = octx.getImageData(0, 0, W, H);
    const d = id.data;
    const stops = [
      { t: 0.00, r: 8,   g: 20,  b: 56  }, // #081438 deep ink silhouette
      { t: 0.34, r: 15,  g: 39,  b: 102 }, // #0F2766 Prussian navy
      { t: 0.58, r: 28,  g: 74,  b: 176 }, // #1C4AB0 deep cobalt gouache
      { t: 0.76, r: 44,  g: 100, b: 214 }, // #2C64D6 bright cobalt stroke
      { t: 0.90, r: 218, g: 205, b: 184 }, // warm parchment mid-highlight
      { t: 1.00, r: 246, g: 238, b: 224 }  // #F6EEE0 warm cream gouache rim
    ];

    function sampleStop(v) {
      for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i], b = stops[i + 1];
        if (v >= a.t && v <= b.t) {
          const u = (v - a.t) / (b.t - a.t);
          return [a.r + (b.r - a.r) * u, a.g + (b.g - a.g) * u, a.b + (b.b - a.b) * u];
        }
      }
      const last = stops[stops.length - 1];
      return [last.r, last.g, last.b];
    }

    for (let i = 0; i < d.length; i += 4) {
      const px = (i >> 2) % W;
      const py = ((i >> 2) / W) | 0;
      const r = d[i], g = d[i + 1], b = d[i + 2];

      // Stronger dramatic editorial chiaroscuro S-curve (matches right-side portrait silhouette in bio_cover_master.jpg)
      let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lum = Math.max(0, Math.min(1, (lum - 0.52) * 1.48 + 0.46));
      const poster = Math.round(lum * 8) / 8;
      const v = lum * 0.58 + poster * 0.42;

      const [tr, tg, tb] = sampleStop(v);
      // Directional dry-brush paper tooth grain
      const n1 = (Math.sin(px * 12.9898 + py * 78.233) * 43758.5453) % 1;
      const n2 = (Math.sin((px * 0.35 + py * 0.12) * 9.13) * 19283.23) % 1;
      const grain = (n1 - 0.5) * 16 + (n2 - 0.5) * 9;

      // Very subtle 5% original color whisper so glasses/features stay recognizable without breaking palette
      d[i]     = Math.max(0, Math.min(255, tr * 0.95 + r * 0.05 + grain));
      d[i + 1] = Math.max(0, Math.min(255, tg * 0.95 + g * 0.05 + grain));
      d[i + 2] = Math.max(0, Math.min(255, tb * 0.95 + b * 0.05 + grain));
    }
    octx.putImageData(id, 0, 0);

    // Base cobalt gouache canvas
    ctx.fillStyle = '#1840A0';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(off, 0, 0);

    // Subtle warm cream gouache paper swatch glow behind upper-right (echoing bio_cover_master.jpg collage)
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const warmPatch = ctx.createLinearGradient(W * 0.55, 0, W, H * 0.55);
    warmPatch.addColorStop(0, 'rgba(246, 238, 224, 0)');
    warmPatch.addColorStop(0.6, 'rgba(246, 238, 224, 0.24)');
    warmPatch.addColorStop(1, 'rgba(246, 238, 224, 0.06)');
    ctx.fillStyle = warmPatch;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // Soft cobalt-navy vignette so it melts cleanly into bio_cover_master.jpg with zero rectangular seam
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.48, W * 0.30, W * 0.5, H * 0.5, W * 0.64);
    vig.addColorStop(0, 'rgba(24, 64, 160, 0)');
    vig.addColorStop(0.75, 'rgba(20, 52, 136, 0.32)');
    vig.addColorStop(1, 'rgba(18, 46, 122, 0.88)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  };
  img.src = "${avatarUri}";
</script>
</body>
</html>`;

  const tmpHtml = path.join(os.tmpdir(), `hushai-stylize-v2-${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');
  try {
    execFileSync(CHROME_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--virtual-time-budget=2000',
      '--window-size=1024,1024',
      `--screenshot=${outPath}`,
      `file://${tmpHtml}`,
    ], { stdio: 'pipe' });
  } finally {
    try { fs.unlinkSync(tmpHtml); } catch {}
  }

  console.log(`✅ v2 杂志深蓝版画头像已生成 (1024×1024): ${path.relative(ROOT, outPath)}`);
}

stylizeAvatar(process.argv[2]);
