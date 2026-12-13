#!/usr/bin/env node
/**
 * Day 3/90 真实本地实测脚本：通过标准 MCP stdio 协议直连 context-mode v2.2.18
 * 零伪造数据：所有输入数据落盘 datasets/，所有返回结果落盘 bench_results.json 与 04_mcp_bench.log
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const LAB_DIR = process.cwd();
const DATASETS_DIR = path.join(LAB_DIR, 'datasets');
const SANDBOX_HOME = path.join(LAB_DIR, 'sandbox_home');

fs.mkdirSync(DATASETS_DIR, { recursive: true });
fs.rmSync(SANDBOX_HOME, { recursive: true, force: true });
fs.mkdirSync(SANDBOX_HOME, { recursive: true });

async function ensureDataset(filename, url) {
  const dest = path.join(DATASETS_DIR, filename);
  if (!fs.existsSync(dest)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed ${url}: HTTP ${res.status}`);
    const txt = await res.text();
    fs.writeFileSync(dest, txt, 'utf8');
  }
  return { path: dest, bytes: fs.statSync(dest).size };
}

async function main() {
  console.log('=== 1. 准备真实公开测试数据集 ===');
  const photos = await ensureDataset('photos_5000.json', 'https://jsonplaceholder.typicode.com/photos');
  const syslog = await ensureDataset('Linux_2k.log', 'https://raw.githubusercontent.com/logpai/loghub/master/Linux/Linux_2k.log');
  const readmeSrc = path.join(LAB_DIR, 'node_modules', 'context-mode', 'README.md');
  const readmeDest = path.join(DATASETS_DIR, 'context_mode_readme.md');
  fs.copyFileSync(readmeSrc, readmeDest);
  const readmeInfo = { path: readmeDest, bytes: fs.statSync(readmeDest).size };

  console.log(`  • photos_5000.json: ${photos.bytes.toLocaleString()} bytes`);
  console.log(`  • Linux_2k.log:     ${syslog.bytes.toLocaleString()} bytes`);
  console.log(`  • README.md:        ${readmeInfo.bytes.toLocaleString()} bytes\n`);

  console.log('=== 2. 启动本地 context-mode MCP Server (Node ' + process.version + ') ===');
  const proc = spawn(process.execPath, ['./node_modules/.bin/context-mode', 'server', '--agent', 'claude-code'], {
    cwd: LAB_DIR,
    env: { ...process.env, HOME: SANDBOX_HOME },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let nextId = 1;
  const pending = new Map();
  let buf = '';
  const stderrLines = [];

  proc.stderr.on('data', (d) => stderrLines.push(d.toString()));
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    }
  });

  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  const notify = (method, params = {}) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  };

  const callTool = async (name, args) => {
    const t0 = performance.now();
    const res = await rpc('tools/call', { name, arguments: args });
    const ms = Math.round(performance.now() - t0);
    const text = (res.content || []).map((c) => c.text || '').join('\n');
    return { ms, text, bytes: Buffer.byteLength(text, 'utf8'), isError: !!res.isError };
  };

  await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'day3-lab-bench', version: '1.0.0' },
  });
  notify('notifications/initialized');

  const toolsRes = await rpc('tools/list', {});
  console.log(`  • MCP 握手成功，暴露 ${toolsRes.tools.length} 个工具: ${toolsRes.tools.map((t) => t.name).join(', ')}\n`);

  const results = [];

  // Test 1: 5000 JSON records via ctx_execute (Code Mode)
  console.log('=== 3. 实测场景 1：ctx_execute 沙盒分析 5,000 条 JSON API 数据 ===');
  const t1 = await callTool('ctx_execute', {
    language: 'javascript',
    file: photos.path,
    intent: 'find longest photo title and count titles containing est',
    code: `
const fs = require('fs');
const data = JSON.parse(fs.readFileSync(process.env.FILE_PATH || ${JSON.stringify(photos.path)}, 'utf8'));
let longest = data[0];
let estCount = 0;
for (const item of data) {
  if (item.title.length > longest.title.length) longest = item;
  if (item.title.includes('est')) estCount++;
}
console.log(JSON.stringify({ totalRecords: data.length, longestId: longest.id, longestLen: longest.title.length, longestTitle: longest.title, estCount }, null, 2));
`,
  });
  const s1Saved = Number(((1 - t1.bytes / photos.bytes) * 100).toFixed(2));
  console.log(`  Raw: ${photos.bytes.toLocaleString()} B -> Context: ${t1.bytes.toLocaleString()} B | Saved: ${s1Saved}% | Time: ${t1.ms} ms`);
  console.log('  Output:\n' + t1.text.trim() + '\n');
  results.push({ scenario: '5,000 条 JSON API 分析', tool: 'ctx_execute (Code Mode)', rawBytes: photos.bytes, ctxBytes: t1.bytes, savedPct: s1Saved, ms: t1.ms, output: t1.text.trim() });

  // Test 2: 2000-line Linux syslog via ctx_execute
  console.log('=== 4. 实测场景 2：ctx_execute 沙盒分析 2,000 行 Linux 系统日志 ===');
  const t2 = await callTool('ctx_execute', {
    language: 'javascript',
    file: syslog.path,
    intent: 'count authentication failures and top 3 rhost IPs',
    code: `
const fs = require('fs');
const lines = fs.readFileSync(${JSON.stringify(syslog.path)}, 'utf8').split(/\\r?\\n/);
let authFailures = 0;
const hosts = new Map();
for (const line of lines) {
  if (line.includes('authentication failure')) {
    authFailures++;
    const m = line.match(/rhost=([^\\s]+)/);
    if (m) hosts.set(m[1], (hosts.get(m[1]) || 0) + 1);
  }
}
const top3 = [...hosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
console.log(JSON.stringify({ totalLines: lines.length, authFailures, top3Hosts: top3 }, null, 2));
`,
  });
  const s2Saved = Number(((1 - t2.bytes / syslog.bytes) * 100).toFixed(2));
  console.log(`  Raw: ${syslog.bytes.toLocaleString()} B -> Context: ${t2.bytes.toLocaleString()} B | Saved: ${s2Saved}% | Time: ${t2.ms} ms`);
  console.log('  Output:\n' + t2.text.trim() + '\n');
  results.push({ scenario: '2,000 行 Linux 系统日志排障', tool: 'ctx_execute (Code Mode)', rawBytes: syslog.bytes, ctxBytes: t2.bytes, savedPct: s2Saved, ms: t2.ms, output: t2.text.trim() });

  // Test 3: ctx_index + ctx_search on full README.md
  console.log('=== 5. 实测场景 3：ctx_index 建 SQLite FTS5 索引 + ctx_search 精准召回 ===');
  const t3Index = await callTool('ctx_index', {
    path: readmeInfo.path,
    source: 'context-mode-readme',
  });
  const t3Search = await callTool('ctx_search', {
    queries: ['zero telemetry network calls', 'SQLite FTS5 context.db'],
    source: 'context-mode-readme',
  });
  const totalT3Ctx = t3Index.bytes + t3Search.bytes;
  const s3Saved = Number(((1 - totalT3Ctx / readmeInfo.bytes) * 100).toFixed(2));
  console.log(`  Index: ${t3Index.ms} ms (${t3Index.bytes} B) | Search: ${t3Search.ms} ms (${t3Search.bytes} B)`);
  console.log(`  Raw README: ${readmeInfo.bytes.toLocaleString()} B -> Index+Search Context: ${totalT3Ctx.toLocaleString()} B | Saved: ${s3Saved}%`);
  console.log('  Index Output:\n' + t3Index.text.trim());
  console.log('  Search Output (preview):\n' + t3Search.text.trim().slice(0, 600) + '\n');
  results.push({ scenario: '长技术文档入库 + 按需检索', tool: 'ctx_index + ctx_search (FTS5)', rawBytes: readmeInfo.bytes, ctxBytes: totalT3Ctx, savedPct: s3Saved, ms: t3Index.ms + t3Search.ms, indexMs: t3Index.ms, searchMs: t3Search.ms, output: t3Search.text.trim() });

  // Test 3b: Raw huge stdout dump (216KB) via ctx_execute with intent -> triggers automatic sandbox truncation + FTS5 indexing!
  console.log('=== 5b. 实测场景 3b：命令直接刷屏 216 KB 原始日志时，ctx_execute 自动拦截压缩 ===');
  const t3b = await callTool('ctx_execute', {
    language: 'shell',
    intent: 'authentication failure rhost errors',
    code: `cat ${JSON.stringify(syslog.path)}`,
  });
  const s3bSaved = Number(((1 - t3b.bytes / syslog.bytes) * 100).toFixed(2));
  console.log(`  Raw stdout: ${syslog.bytes.toLocaleString()} B -> Context: ${t3b.bytes.toLocaleString()} B | Saved: ${s3bSaved}% | Time: ${t3b.ms} ms`);
  console.log('  Output (preview):\n' + t3b.text.trim().slice(0, 600) + '\n');
  results.push({ scenario: '命令直接刷屏 216KB 日志（自动拦截）', tool: 'ctx_execute (Auto-Filter + FTS5)', rawBytes: syslog.bytes, ctxBytes: t3b.bytes, savedPct: s3bSaved, ms: t3b.ms, output: t3b.text.trim() });

  // Test 4: ctx_stats native report
  console.log('=== 6. 实测场景 4：调用 ctx_stats 输出官方原生压缩报告 ===');
  const t4 = await callTool('ctx_stats', {});
  console.log(t4.text.trim() + '\n');

  // Inspect generated SQLite db files on disk
  const dbFiles = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else dbFiles.push({ path: path.relative(SANDBOX_HOME, full), bytes: fs.statSync(full).size });
    }
  }
  walk(path.join(SANDBOX_HOME, '.context-mode'));
  console.log('=== 7. 本地磁盘产物（~/.context-mode） ===');
  for (const f of dbFiles) {
    console.log(`  • ~/.context-mode/${f.path} (${f.bytes.toLocaleString()} bytes)`);
  }

  const summary = {
    testedAt: new Date().toISOString(),
    nodeVersion: process.version,
    packageVersion: '2.2.18',
    toolsCount: toolsRes.tools.length,
    tools: toolsRes.tools.map((t) => t.name),
    benchmarks: results,
    ctxStatsReport: t4.text.trim(),
    localDbFiles: dbFiles,
    stderr: stderrLines.join(''),
  };
  fs.writeFileSync(path.join(LAB_DIR, 'bench_results.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  proc.kill();
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Benchmark failed:', err);
  process.exit(1);
});
