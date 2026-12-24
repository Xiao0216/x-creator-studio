#!/usr/bin/env node
/**
 * 本机 Chrome 官方远程调试常驻桥接守护进程 (127.0.0.1:4319)
 * 作用：只建立并保持 1 条经用户点击「Allow」授权的官方 WebSocket 会话，
 * 只要 Chrome 不关闭，后续任意次数调用 gemini_web_image.mjs 复用同一条连接，无需反复弹窗点 Allow！
 * 支持 macOS LaunchAgent 常驻保活 (com.hushai.chrome-bridge.plist)。
 * 用法: PATH="/opt/homebrew/bin:$PATH" node scripts/chrome_bridge_daemon.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const PORT = Number(process.env.CHROME_BRIDGE_PORT || 4319);
const PORT_FILE = path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'DevToolsActivePort');

function hasPortFile() {
  return fs.existsSync(PORT_FILE);
}

function getChromeWsUrl() {
  if (!hasPortFile()) {
    throw new Error('未找到 DevToolsActivePort，请先在 Chrome 开启 chrome://inspect/#remote-debugging');
  }
  const lines = fs.readFileSync(PORT_FILE, 'utf8').trim().split(/\r?\n/);
  if (lines.length < 2 || !lines[0]?.trim() || !lines[1]?.trim()) {
    throw new Error('DevToolsActivePort 格式异常，请重启 Chrome 或重新勾选远程调试');
  }
  return `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`;
}

let ws = null;
let connected = false;
let connecting = null;
let lastError = null;
let connectedAt = null;
let nextId = 1;
const pending = new Map();
const recentEvents = [];

function connectChrome({ activate = true, timeoutMs = 180000 } = {}) {
  if (connected && ws && ws.readyState === WebSocket.OPEN) return Promise.resolve();
  if (connecting) return connecting;

  connecting = new Promise((resolve, reject) => {
    let wsUrl;
    try {
      wsUrl = getChromeWsUrl();
    } catch (err) {
      connecting = null;
      lastError = err.message;
      reject(err);
      return;
    }

    console.log(`🔌 [chrome-bridge] 正在建立单次常驻连接（请在 Chrome 弹窗点一次 Allow，之后本次会话不再弹窗）...`);
    if (activate && process.platform === 'darwin') {
      try { execFileSync('osascript', ['-e', 'tell application "Google Chrome" to activate'], { stdio: 'ignore' }); } catch {}
    }

    const sock = new WebSocket(wsUrl);
    ws = sock;
    const timer = setTimeout(() => {
      connecting = null;
      lastError = `等待 Chrome Allow 授权超时 (${Math.round(timeoutMs / 1000)}s)`;
      try { sock.close(); } catch {}
      reject(new Error(lastError));
    }, timeoutMs);

    sock.addEventListener('open', () => {
      clearTimeout(timer);
      connected = true;
      connecting = null;
      lastError = null;
      connectedAt = new Date().toISOString();
      console.log(`✅ [chrome-bridge] 已建立常驻会话！监听 http://127.0.0.1:${PORT}（后续生图 0 弹窗复用）`);
      resolve();
    });

    sock.addEventListener('close', () => {
      clearTimeout(timer);
      connected = false;
      connecting = null;
      for (const [, p] of pending) p.rej(new Error('Chrome WebSocket 已关闭'));
      pending.clear();
      console.log('⚠️ [chrome-bridge] Chrome 连接已断开（下次请求将重新连接）');
    });

    sock.addEventListener('error', (err) => {
      clearTimeout(timer);
      connected = false;
      connecting = null;
      lastError = `WebSocket 错误: ${err?.message || '连接被拒绝'}`;
      reject(new Error(lastError));
    });

    sock.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      } else if (msg.method) {
        recentEvents.push({ ts: Date.now(), sessionId: msg.sessionId || '', method: msg.method, params: msg.params });
        if (recentEvents.length > 200) recentEvents.splice(0, recentEvents.length - 200);
      }
    });
  });
  return connecting;
}

function sendCdp(method, params = {}, sessionId = undefined) {
  return connectChrome().then(() => new Promise((res, rej) => {
    const id = nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify(payload));
  }));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  try {
    if (req.method === 'GET' && req.url === '/health') {
      res.end(JSON.stringify({
        ok: true,
        connected,
        connecting: Boolean(connecting),
        port: PORT,
        hasPortFile: hasPortFile(),
        connectedAt,
        lastError,
      }));
      return;
    }
    if (req.method === 'POST' && req.url === '/connect') {
      connectChrome({ activate: true }).catch((err) => {
        console.error(`⚠️ [chrome-bridge] /connect 失败: ${err.message}`);
      });
      res.end(JSON.stringify({ ok: true, connected, connecting: Boolean(connecting) }));
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/events')) {
      const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
      const since = Number(u.searchParams.get('since') || 0);
      const method = u.searchParams.get('method') || '';
      const sessionId = u.searchParams.get('sessionId') || '';
      const matched = recentEvents.filter((e) =>
        e.ts >= since &&
        (!method || e.method === method) &&
        (!sessionId || e.sessionId === sessionId)
      );
      res.end(JSON.stringify({ ok: true, events: matched }));
      return;
    }
    if (req.method === 'POST' && req.url === '/cdp') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const result = await sendCdp(body.method, body.params || {}, body.sessionId);
      res.end(JSON.stringify({ ok: true, result }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: err.message }));
  }
});

server.on('error', (err) => {
  console.error(`❌ [chrome-bridge] 监听失败 (127.0.0.1:${PORT}): ${err.message}`);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`🚀 [chrome-bridge] 守护服务已启动: http://127.0.0.1:${PORT}`);
  if (hasPortFile()) {
    connectChrome({ activate: true }).catch((err) => console.error(`⚠️ 初始连接未完成: ${err.message}`));
  } else {
    console.log('ℹ️ 当前未检测到 DevToolsActivePort，桥接服务保持待命；Chrome 开启远程调试后首次调用将自动连接。');
  }
});
