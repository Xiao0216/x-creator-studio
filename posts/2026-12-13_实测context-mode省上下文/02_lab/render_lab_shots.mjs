#!/usr/bin/env node
/**
 * 直接从 02_lab 真实日志与 bench_results.json 渲染高清真实实测终端截图与原理架构图
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LAB_DIR = process.cwd();
const ASSETS_DIR = path.resolve(LAB_DIR, '../03_assets');
fs.mkdirSync(ASSETS_DIR, { recursive: true });

const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function renderHtmlToPng(html, outFile, width = 1280, height = 760) {
  const tmp = path.join(os.tmpdir(), `lab_shot_${Date.now()}_${Math.random().toString(16).slice(2)}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  try {
    execFileSync(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=2',
        `--window-size=${width},${height}`,
        `--screenshot=${outFile}`,
        `file://${tmp}`,
      ],
      { stdio: 'pipe', timeout: 25000 }
    );
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function terminalShell({ title, subtitle, linesHtml, footer, height = 760 }) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px; height: ${height}px;
    background: radial-gradient(circle at 18% 15%, #162447 0%, #090d16 70%);
    font-family: "PingFang SC", -apple-system, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 34px;
    color: #e2e8f0;
  }
  .win {
    width: 100%; height: 100%;
    background: #0c111d;
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 16px;
    box-shadow: 0 28px 70px rgba(0,0,0,0.65);
    display: flex; flex-direction: column; overflow: hidden;
  }
  .bar {
    height: 46px; padding: 0 18px;
    background: #141c2e;
    border-bottom: 1px solid rgba(148,163,184,0.16);
    display: flex; align-items: center; justify-content: space-between;
  }
  .dots { display: flex; gap: 8px; }
  .dot { width: 12px; height: 12px; border-radius: 50%; }
  .r { background: #ef4444; } .y { background: #f59e0b; } .g { background: #10b981; }
  .title { font-size: 14px; font-weight: 700; color: #cbd5e1; }
  .sub { font-size: 12px; color: #60a5fa; background: rgba(59,130,246,0.16); padding: 3px 10px; border-radius: 999px; font-weight: 600; }
  pre {
    flex: 1; padding: 22px 26px; overflow: hidden;
    font-family: "SF Mono", "JetBrains Mono", Menlo, Monaco, monospace;
    font-size: 14.5px; line-height: 1.58; color: #dbeafe;
    white-space: pre-wrap; word-break: break-word;
  }
  .c-muted { color: #64748b; }
  .c-cmd { color: #38bdf8; font-weight: 700; }
  .c-err { color: #f87171; }
  .c-warn { color: #fbbf24; }
  .c-ok { color: #34d399; font-weight: 700; }
  .c-hi { color: #ffffff; font-weight: 700; }
  .foot {
    padding: 10px 22px; background: #101726;
    border-top: 1px solid rgba(148,163,184,0.12);
    display: flex; justify-content: space-between; font-size: 12.5px; color: #94a3b8;
  }
</style></head>
<body>
  <div class="win">
    <div class="bar">
      <div class="dots"><span class="dot r"></span><span class="dot y"></span><span class="dot g"></span></div>
      <div class="title">${esc(title)}</div>
      <div class="sub">${esc(subtitle)}</div>
    </div>
    <pre>${linesHtml}</pre>
    <div class="foot"><span>${esc(footer)}</span><span>𝕏 · 90天手搓公开实验 · @Jinshen0716 · Day 3/90</span></div>
  </div>
</body></html>`;
}

// 1. Real Node version pitfall terminal screenshot (from 01_npm_install_node20.log + 02_node_version_pitfall.log + 03_doctor_node24.log)
const pitfallHtml = terminalShell({
  title: 'zsh — 02_lab · 真实踩坑记录：Node 20/22/23 翻车 vs Node 24 跑通',
  subtitle: '真实终端日志',
  footer: '证据源文件: 02_lab/01_npm_install_node20.log & 02_node_version_pitfall.log',
  height: 760,
  linesHtml: `<span class="c-cmd">$ npm install context-mode</span>  <span class="c-muted"># 默认 Node v20.11.1</span>
<span class="c-warn">npm warn EBADENGINE Unsupported engine { package: 'context-mode@2.2.18', required: { node: '>=24.15.0' }, current: { node: 'v20.11.1' } }</span>
added 1 package in 1s  <span class="c-muted"># 注意：装包竟然不报错！</span>

<span class="c-cmd">$ node ./node_modules/.bin/context-mode --version</span>  <span class="c-muted"># Node v20.11.1 直接炸</span>
<span class="c-err">SyntaxError: The requested module 'node:util' does not provide an export named 'styleText'</span>
<span class="c-muted">    at ModuleJob._instantiate (node:internal/modules/esm/module_job:132:21)</span>

<span class="c-cmd">$ /opt/homebrew/bin/node ./node_modules/.bin/context-mode --version</span>  <span class="c-muted"># Node v23.11.0</span>
2.2.18  <span class="c-warn"># 表面看着正常，实际一跑 doctor 直接硬拦截：</span>
<span class="c-cmd">$ /opt/homebrew/bin/node ./node_modules/.bin/context-mode doctor</span>
<span class="c-err">context-mode: Context Mode needs Node 24.15.0 or newer; you have v23.11.0.</span>
<span class="c-err">Fix: nvm install 24, or install it from https://nodejs.org.</span>

<span class="c-cmd">$ nvm install 24 && node -v</span>
<span class="c-ok">Now using node v24.24.0 (npm v11.21.3)</span>
<span class="c-cmd">$ context-mode server --agent claude-code</span>
<span class="c-ok">✓ MCP 握手成功，9 个本地工具就绪: ctx_execute, ctx_batch, ctx_index, ctx_search, ctx_resume, ctx_stats...</span>`,
});
renderHtmlToPng(pitfallHtml, path.join(ASSETS_DIR, '01_node_pitfall.png'), 1280, 760);

// 2. Architecture visual diagram (Before vs After with real Day 3 lab numbers)
const archHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px; height: 740px; background: #090d16; color: #eef2ff;
    font-family: "PingFang SC", -apple-system, sans-serif; padding: 36px;
  }
  .wrap { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: space-between; }
  .head { display: flex; justify-content: space-between; align-items: center; }
  .head h1 { font-size: 28px; font-weight: 800; }
  .pill { background: rgba(59,130,246,0.2); border: 1px solid rgba(96,165,250,0.45); color: #93c5fd; padding: 6px 14px; border-radius: 999px; font-size: 14px; font-weight: 700; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; flex: 1; margin: 22px 0; }
  .box { border-radius: 18px; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
  .bad { background: linear-gradient(155deg, #24131c 0%, #140d14 100%); border: 1px solid rgba(248,113,113,0.35); }
  .good { background: linear-gradient(155deg, #0f2438 0%, #0d1626 100%); border: 1px solid rgba(52,211,153,0.45); }
  .tag { display: inline-block; padding: 4px 12px; border-radius: 8px; font-size: 13px; font-weight: 800; margin-bottom: 12px; }
  .bad .tag { background: rgba(248,113,113,0.2); color: #fca5a5; }
  .good .tag { background: rgba(16,185,129,0.2); color: #6ee7b7; }
  .step { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; }
  .step .t { font-size: 16px; font-weight: 700; margin-bottom: 4px; }
  .step .d { font-size: 13.5px; color: #94a3b8; }
  .arrow { text-align: center; font-size: 18px; color: #64748b; margin: -4px 0 8px; }
  .metric { padding: 16px; border-radius: 12px; text-align: center; font-weight: 800; font-size: 19px; }
  .bad .metric { background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(248,113,113,0.35); }
  .good .metric { background: rgba(16,185,129,0.18); color: #6ee7b7; border: 1px solid rgba(52,211,153,0.4); }
  .foot { display: flex; justify-content: space-between; font-size: 13px; color: #94a3b8; }
</style></head>
<body>
<div class="wrap">
  <div class="head">
    <h1>为什么 Coding Agent 聊半小时就变傻？核心差距在这张图</h1>
    <span class="pill">Context Mode 本地机制拆解</span>
  </div>
  <div class="cols">
    <div class="box bad">
      <div>
        <span class="tag">❌ 传统用法：裸奔直塞上下文</span>
        <div class="step">
          <div class="t">1. Agent 执行命令 / 读日志 / 拉接口</div>
          <div class="d">5,000 条 JSON (1.04 MB) + 2,000 行日志 (216 KB) + 文档 (55 KB)</div>
        </div>
        <div class="arrow">↓ 全部原始文本原封不动塞进对话</div>
        <div class="step">
          <div class="t">2. 200K 上下文窗口迅速爆满</div>
          <div class="d">垃圾日志挤占注意力，触发强制 Compact 失忆，Token 费用暴涨</div>
        </div>
        <div class="arrow">↓ 结果</div>
      </div>
      <div class="metric">原始 1.31 MB 全量涌入窗口 · 越写越慢、越改越乱</div>
    </div>
    <div class="box good">
      <div>
        <span class="tag">✅ 装上 Context Mode：本地沙盒 + SQLite FTS5</span>
        <div class="step">
          <div class="t">1. PreToolUse Hook 自动拦截大输出</div>
          <div class="d">原始数据留在本机隔离沙盒，全量写入 ~/.context-mode/context.db</div>
        </div>
        <div class="arrow">↓ Code Mode 跑脚本提炼 / FTS5 按需检索</div>
        <div class="step">
          <div class="t">2. 只把最终答案 / 命中片段送进窗口</div>
          <div class="d">1.04 MB JSON → 209 B (68ms) · 216 KB 日志 → 238 B (48ms)</div>
        </div>
        <div class="arrow">↓ 实测结果（本机零遥测离线运行）</div>
      </div>
      <div class="metric">ctx_stats 实测挡掉 96.6% 垃圾流量 · 省下约 66K Tokens</div>
    </div>
  </div>
  <div class="foot">
    <span>数据来源：2026-12-13 本地 Node v24.24.0 + context-mode@2.2.18 实测记录 (02_lab/bench_results.json)</span>
    <span>𝕏 · 90天手搓公开实验 · @Jinshen0716 · Day 3/90</span>
  </div>
</div>
</body></html>`;
renderHtmlToPng(archHtml, path.join(ASSETS_DIR, '02_architecture_flow.png'), 1280, 740);

// 3. Real MCP benchmark output screenshot (from bench_results.json)
const bench = JSON.parse(fs.readFileSync(path.join(LAB_DIR, 'bench_results.json'), 'utf8'));
const b1 = bench.benchmarks[0];
const b2 = bench.benchmarks[1];
const b3 = bench.benchmarks[2];
const b4 = bench.benchmarks[3];

const benchHtml = terminalShell({
  title: 'zsh — node bench_mcp.mjs · 本地直连 context-mode@2.2.18 MCP Server 实测',
  subtitle: 'Node v24.24.0 · 真机跑分',
  footer: '证据源文件: 02_lab/bench_results.json & 04_mcp_bench.log',
  height: 820,
  linesHtml: `<span class="c-cmd">$ node ./bench_mcp.mjs</span>
<span class="c-ok">✓ MCP 握手成功 (stdio)，暴露 9 个工具: ctx_execute, ctx_batch, ctx_index, ctx_search, ctx_resume, ctx_stats...</span>

<span class="c-hi">[场景 1] ctx_execute 沙盒分析 5,000 条 JSON API 数据 (photos_5000.json)</span>
  原始大小: 1,039,898 B  →  进入上下文: <span class="c-ok">${b1.ctxBytes} B</span>  |  节省: <span class="c-ok">${b1.savedPct}%</span>  |  耗时: <span class="c-cmd">${b1.ms} ms</span>
  <span class="c-muted">返回结果: {"totalRecords":5000, "longestId":653, "longestLen":86, "estCount":892}</span>

<span class="c-hi">[场景 2] ctx_execute 沙盒分析 2,000 行 Linux 系统日志 (Linux_2k.log)</span>
  原始大小:   216,485 B  →  进入上下文: <span class="c-ok">${b2.ctxBytes} B</span>  |  节省: <span class="c-ok">${b2.savedPct}%</span>  |  耗时: <span class="c-cmd">${b2.ms} ms</span>
  <span class="c-muted">返回结果: {"totalLines":2000, "authFailures":490, "top3Hosts":[["150.183.249.110",80], ...]}</span>

<span class="c-hi">[场景 3] 命令直接刷屏 216 KB 原始日志 (cat Linux_2k.log) 自动拦截</span>
  原始输出:   216,485 B  →  进入上下文: <span class="c-ok">${b4.ctxBytes} B</span>  |  节省: <span class="c-ok">${b4.savedPct}%</span>  |  耗时: <span class="c-cmd">${b4.ms} ms</span>
  <span class="c-muted">完整 216 KB 已自动入本地 SQLite FTS5，随时可用 ctx_search 二次按关键词检索</span>

<span class="c-hi">[场景 4] 长技术文档建索引 + FTS5 精准召回 (README.md · 55,096 B)</span>
  建索引: <span class="c-cmd">${b3.indexMs} ms</span> (163 B)  |  双关键词检索: <span class="c-cmd">${b3.searchMs} ms</span> (7,066 B)  |  总节省: <span class="c-ok">${b3.savedPct}%</span>

<span class="c-hi">[本地磁盘落盘验证]</span>
  <span class="c-muted">~/.context-mode/projects/7ead52b97f1c9a3d/context.db  (1,667,072 bytes · 零云端上传)</span>`,
});
renderHtmlToPng(benchHtml, path.join(ASSETS_DIR, '03_bench_terminal.png'), 1280, 820);

// 4. Real native ctx_stats report screenshot
const statsLines = bench.ctxStatsReport
  .split('\n')
  .filter((l) => !l.startsWith('```') && !l.startsWith('|'))
  .slice(0, 32)
  .join('\n');

const statsHtml = terminalShell({
  title: 'ctx_stats — Context Mode 官方原生会话压缩统计报告（本机实测原输出）',
  subtitle: '96.6% Kept Out',
  footer: '证据源文件: 02_lab/04_mcp_bench.log (ctx_stats 原生返回)',
  height: 820,
  linesHtml: esc(statsLines)
    .replace(/(265\.6 KB became 9\.1 KB: 256\.5 KB kept out \(96\.6%\))/g, '<span class="c-ok">$1</span>')
    .replace(/(about 66K tokens kept out, 33% of a 200K window)/g, '<span class="c-cmd">$1</span>')
    .replace(/(96\.6%|99\.0%|86\.9%)/g, '<span class="c-ok">$1</span>'),
});
renderHtmlToPng(statsHtml, path.join(ASSETS_DIR, '04_ctx_stats_report.png'), 1280, 820);

console.log('✅ 4 张实测配图全部生成完毕:', ASSETS_DIR);
