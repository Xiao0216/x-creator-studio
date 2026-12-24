import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reply-rsi-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startTempServer(t) {
  const port = await getFreePort();
  const isoDir = makeTempDir(t);
  const child = spawn(process.execPath, [path.join(ROOT, 'workbench', 'server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      SKIP_AGY_PREWARM: '1',
      HUSHAI_RSI_DIR: path.join(isoDir, 'rsi'),
      HUSHAI_REPLIES_DIR: path.join(isoDir, 'replies'),
      HUSHAI_GROWTH_DIR: path.join(isoDir, 'growth'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  t.after(async () => {
    if (!child.killed) {
      child.kill('SIGTERM');
      await delay(150);
      if (!child.killed) child.kill('SIGKILL');
    }
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/reply-copilot/rsi/status`);
      if (res.ok) return { baseUrl, port, child, isoDir };
    } catch {}
    await delay(100);
  }
  throw new Error(`Temp workbench server failed to start: ${stderr}`);
}

test('scripts/reply_rsi.mjs eval & evolve delegate cleanly to unified scripts/rsi/ with temp isolation', (t) => {
  const isoDir = makeTempDir(t);
  const env = {
    ...process.env,
    HUSHAI_RSI_DIR: path.join(isoDir, 'rsi'),
    HUSHAI_REPLIES_DIR: path.join(isoDir, 'replies'),
    HUSHAI_GROWTH_DIR: path.join(isoDir, 'growth'),
  };

  const evalOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'reply_rsi.mjs'), 'eval'], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
  const evalJson = JSON.parse(evalOut);
  assert.equal(evalJson.ok, true);
  assert.equal(evalJson.goldenEval.passed, true);
  assert.ok(evalJson.goldenEval.total >= 20);

  const evolveOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'reply_rsi.mjs'), 'evolve', '--force'], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
  const evolveJson = JSON.parse(evolveOut);
  assert.equal(evolveJson.ok, true);
  assert.equal(evolveJson.lane, 'reply');
  assert.equal(evolveJson.goldenEvalPassed, true);
});

test('HTTP /api/reply-copilot/rsi/* routes run in isolated temp dir and capture reply edit diffs', async (t) => {
  const { baseUrl, isoDir } = await startTempServer(t);
  const extOrigin = 'chrome-extension://abcdefghijklmnop';

  const stRes = await fetch(`${baseUrl}/api/reply-copilot/rsi/status`, {
    headers: { Origin: extOrigin },
  });
  assert.equal(stRes.status, 200);
  assert.equal(stRes.headers.get('access-control-allow-origin'), extOrigin);
  const st = await stRes.json();
  assert.equal(st.ok, true);

  // Post edited feedback -> should write reply_feedback AND inner_preference into isolated episodes.jsonl
  const fbRes = await fetch(`${baseUrl}/api/reply-copilot/rsi/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: extOrigin },
    body: JSON.stringify({
      authorHandle: '@demo_author',
      tweetUrl: 'https://x.com/demo_author/status/123456',
      replyText: '这玩意确实香，省得折腾了，老铁加油！',
      finalEditedText: '实测下来冷启动快了三倍，就是配置文件路径有点绕',
      chosenId: 'opt_1',
    }),
  });
  assert.equal(fbRes.status, 200);
  const fbJson = await fbRes.json();
  assert.equal(fbJson.ok, true);

  const epFile = path.join(isoDir, 'rsi', 'episodes.jsonl');
  assert.ok(fs.existsSync(epFile));
  const rows = fs.readFileSync(epFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(rows.some((r) => r.kind === 'reply_feedback'));
  // Production episodes.jsonl must NOT contain @demo_author
  const prod = fs.readFileSync(path.join(ROOT, 'data', 'rsi', 'episodes.jsonl'), 'utf8');
  assert.equal(prod.includes('@demo_author'), false);
});
