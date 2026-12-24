#!/usr/bin/env node
/**
 * 将 06_final_article.md 中的 Markdown 表格自动渲染成高清暗色 PNG 卡片图
 * 解决 X Article 编辑器不支持原生 Markdown 表格的痛点
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { escapeHtml, extractTables, parseFrontmatter, renderInline } from './lib/markdown.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function renderTablesForPost(postDir) {
  const absPostDir = path.resolve(ROOT, postDir);
  const mdPath = path.join(absPostDir, '06_final_article.md');
  const metaPath = path.join(absPostDir, 'meta.json');
  if (!fs.existsSync(mdPath)) throw new Error(`找不到文章文件: ${mdPath}`);
  if (!fs.existsSync(CHROME_PATH)) throw new Error(`未找到本机 Google Chrome: ${CHROME_PATH}`);

  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : { day: '', totalDays: 90 };
  const { body } = parseFrontmatter(fs.readFileSync(mdPath, 'utf8'));
  const tables = extractTables(body);

  if (tables.length === 0) return [];

  const assetsDir = path.join(absPostDir, '03_assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const outputs = [];
  for (const tbl of tables) {
    const outPath = path.join(assetsDir, tbl.filename);
    const estHeight = Math.max(410, 248 + tbl.rows.length * 92);

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1360px;
    height: ${estHeight}px;
    background: #0b1020;
    font-family: "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
    color: #eef2ff;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 36px;
  }
  .card {
    width: 100%;
    background: linear-gradient(145deg, #121a33 0%, #0f162b 100%);
    border: 1px solid rgba(99, 132, 255, 0.28);
    border-radius: 20px;
    padding: 28px 32px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 18px;
    font-size: 16px;
    color: #93a7d8;
    letter-spacing: 1px;
  }
  .badge {
    background: rgba(56, 114, 255, 0.2);
    border: 1px solid rgba(99, 148, 255, 0.45);
    color: #bcd3ff;
    padding: 4px 12px;
    border-radius: 999px;
    font-weight: 600;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 17px;
  }
  th {
    text-align: left;
    padding: 14px 14px;
    background: rgba(45, 92, 224, 0.26);
    color: #ffffff;
    font-weight: 700;
    white-space: nowrap;
    border-bottom: 2px solid rgba(114, 154, 255, 0.45);
  }
  th:first-child { border-radius: 10px 0 0 0; }
  th:last-child { border-radius: 0 10px 0 0; }
  td {
    padding: 14px 14px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    color: #dce5ff;
    line-height: 1.45;
  }
  td:nth-child(n+3) { white-space: nowrap; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td {
    background: rgba(255, 255, 255, 0.025);
  }
  tr:last-child td { border-bottom: none; }
  .card-footer {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 13px;
    color: #8b9fc8;
    letter-spacing: 0.6px;
  }
  .author-sign {
    font-weight: 700;
    color: #cbd9ff;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="header">
      <span>𝕏 · 90天手搓公开实验 · 实测对比表 #${tbl.index}</span>
      <span class="badge">HushAI · @Jinshen0716${meta.day ? ` · Day ${meta.day}/${meta.totalDays || 90}` : ''}</span>
    </div>
    <table>
      <thead><tr>${tbl.headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>
      <tbody>${tbl.rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>
    <div class="card-footer">
      <span>LOCAL WORKBENCH BENCHMARK · EVIDENCE VERIFIED</span>
      <span class="author-sign">Author: HushAI (@Jinshen0716)</span>
    </div>
  </div>
</body>
</html>`;

    const tmpHtml = path.join(os.tmpdir(), `x_table_${Date.now()}_${tbl.index}.html`);
    fs.writeFileSync(tmpHtml, html, 'utf8');
    try {
      execFileSync(
        CHROME_PATH,
        [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--force-device-scale-factor=2',
          `--window-size=1360,${estHeight}`,
          `--screenshot=${outPath}`,
          `file://${tmpHtml}`,
        ],
        { stdio: 'pipe', timeout: 25000 }
      );
      outputs.push(outPath);
    } finally {
      if (fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml);
    }
  }
  return outputs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const postDir = process.argv[2];
  if (!postDir) {
    console.error('用法: npm run render-tables -- posts/YYYY-MM-DD_短标题');
    process.exit(1);
  }
  try {
    const files = renderTablesForPost(postDir);
    if (files.length === 0) {
      console.log('ℹ️ 本文未检测到 Markdown 表格。');
    } else {
      console.log(`✅ 已将 ${files.length} 个表格渲染为高清 PNG:`);
      files.forEach((f) => console.log('  •', f));
    }
  } catch (err) {
    console.error('❌ 表格渲染失败:', err.message);
    process.exit(1);
  }
}
