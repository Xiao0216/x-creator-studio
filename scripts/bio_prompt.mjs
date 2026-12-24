#!/usr/bin/env node
/**
 * 「X 的人物传」Gemini 网页版 (gemini.google.com/app) 终极融合双图锁母版 Prompt 生成器 v3
 * - 左侧：严格对齐 HushAI 5 层爆款信息架构（顶栏 + No.001/100 发光进度条 + 4–6字大毛笔主标 + 英文小标 + 单行中副标 + HUSHAI 底栏）
 * - 右侧与底纹：100% 锁死 assets/bio_cover_master.jpg 的钴蓝水粉干笔肌理 + 暖奶油拼贴纸片 + 虚线时间轴 + 邮戳 + 风格化深蓝人物肖像
 * 用法: node scripts/bio_prompt.mjs chronicles/shadcn
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function buildPrompt(dirArg) {
  const dir = path.resolve(ROOT, dirArg || 'chronicles/shadcn');
  const profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
  const issueNo = profile.meta.issueNo || 'No.001';
  const numInt = Number(issueNo.replace(/\D/g, '')) || 1;
  const num3 = String(numInt).padStart(3, '0');
  const handle = profile.meta.handle;
  const displayName = profile.meta.displayName || handle;
  const joined = profile.identity?.joinedX?.yearMonth || '2009-04';
  const days = Math.floor((Date.now() - Date.parse(`${joined}-01`)) / 86400000).toLocaleString();
  const cover = profile.cover || {};

  const seriesTop = cover.seriesTop || `𝕏 · 人物传 | ${issueNo}`;
  const author = cover.author || 'HushAI';
  const mainTitle = cover.mainTitle || '掀翻组件库';
  const subEn = cover.subEn || `${handle.toUpperCase()} · X CHRONICLES ${issueNo.toUpperCase()}`;
  const subZh = cover.subZh || '潜伏13年 · 他用复制粘贴改写AI时代前端';
  const footerEn = cover.footerEn || `HUSHAI | X CREATOR CHRONICLES | ${issueNo.toUpperCase()} · @${handle.toUpperCase()}`;

  const top3 = (profile.identity?.numbers || []).slice(0, 3).map((n) => `${n.value} ${n.labelEn}`).join(' · ');
  const masterPath = path.join(ROOT, 'assets', 'bio_cover_master.jpg');
  const styledAvatar = path.join(dir, 'assets', 'avatar_styled.png');

  const prompt = [
    `Create an ultra-wide 5:2 editorial magazine cover illustration for an X long-form article series, using Image 1's EXACT painterly cobalt blue (#245CD1) and deep navy (#1A3B8C) dry-brush gouache background texture, subtle fine blueprint grid lines, warm cream (#F6EEE0) dry-brush calligraphy feel, subtle amber sparks, and right-side gallery-grade editorial collage aesthetic.`,
    `LEFT SIDE — strict 5-layer typographic hierarchy (every single Chinese and English character must be crisp, bold, accurate, and zero typos):`,
    `1) Top-left brand bar: clean white/cream sans-serif '${seriesTop}' followed immediately by a warm-gold outlined pill badge reading '${author}'.`,
    `2) Progress row underneath: bold warm-gold brush-script '${issueNo} / 100', followed by a thin glowing horizontal progress bar with a bright glowing gold dot near the left start (~${Math.max(5, numInt)}% filled), and crisp monospace '${num3} / 100' at the right end of the bar.`,
    `3) Hero focal headline: huge, bold, textured warm-cream (#F6EEE0) Chinese dry-brush calligraphy reading '${mainTitle}' (4–6 Chinese characters, vigorous organic brush strokes, completely legible).`,
    `4) Indented subtitle right underneath the brush headline: crisp light-blue/cream uppercase monospace reading '${subEn}'.`,
    `5) Bottom-left two-line footer:`,
    `   - Line 1 (single-line crisp white/cream sans-serif, do not wrap): '${subZh}'`,
    `   - Line 2 (smaller crisp uppercase monospace): '${footerEn}'`,
    `RIGHT SIDE — editorial portrait collage (1:1 matching Image 1's gallery-grade indie magazine brushwork & atmosphere):`,
    `Seamlessly integrate the stylized Prussian-navy and warm-cream portrait of @${handle} (${displayName}) from Image 2 into the right side in the exact dry-brush gouache ink-wash style of Image 1 (zero pasted-sticker edges, no cartoon clash). Surround the portrait with Image 1's layered warm-cream gouache paper swatches, delicate white dotted timeline connector lines, miniature vintage post cards, subtle archive ink stamps, and a sleek minimal translucent dossier tag near the bottom-right subtly showing '@${handle} · JOINED ${joined} (${days} DAYS) · ${top3}'.`,
    `Gallery-grade indie magazine aesthetic, generous breathing room, balanced 5:2 ultra-wide framing, zero UI overlay buttons, no clutter, no garbled text, no watermark.`
  ].join('\n\n');

  const outTxt = path.join(dir, 'cover_gemini_prompt.txt');
  fs.writeFileSync(outTxt, prompt + '\n', 'utf8');

  console.log(`\n🎨 「X 的人物传」Gemini 网页版【5层排版 × 杂志水粉双图锁版】生图包 · ${issueNo} (@${handle})`);
  console.log(`   Image 1 (杂志水粉母版): ${masterPath}`);
  console.log(`   Image 2 (风格化头像):   ${styledAvatar}`);
  console.log(`   Prompt 已保存至:        ${path.relative(ROOT, outTxt)}\n`);
  console.log(prompt);
  console.log('\n=================================================================================\n');
}

buildPrompt(process.argv[2]);
