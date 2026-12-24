#!/usr/bin/env node
/**
 * 零依赖本机 Chrome 官方 Remote Debugging (chrome://inspect/#remote-debugging)
 * 自动操控已登录的 Gemini 网页版 (https://gemini.google.com/app) 生图并回传落盘！
 *
 * 依赖条件:
 *   1. Chrome 已开启 chrome://inspect/#remote-debugging (Allow remote debugging)
 *   2. Node >= 22 (/opt/homebrew/bin/node v23+ 自带原生 WebSocket)
 *
 * 用法:
 *   # 一键为人物传生成封面（自动双图锁母版 + 风格化头像 + 裁切 2000×800 与 1200×630）
 *   PATH="/opt/homebrew/bin:$PATH" node scripts/gemini_web_image.mjs --bio chronicles/shadcn
 *
 *   # 通用任意生图（可传 0~N 张参考图）
 *   PATH="/opt/homebrew/bin:$PATH" node scripts/gemini_web_image.mjs \
 *     -i assets/bio_cover_master.jpg \
 *     -i chronicles/shadcn/assets/avatar_styled.png \
 *     --prompt-file chronicles/shadcn/cover_gemini_prompt.txt \
 *     --out chronicles/shadcn/assets/00_cover_gemini_raw.jpg
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = { inputs: [], finalize: false, finalizePost: null, keepTab: false, grabExisting: false, timeoutSec: 150, autoStartBridge: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bio') args.bio = argv[++i];
    else if (a === '-i' || a === '--input') args.inputs.push(path.resolve(argv[++i]));
    else if (a === '-p' || a === '--prompt') args.prompt = argv[++i];
    else if (a === '--prompt-file') args.promptFile = path.resolve(argv[++i]);
    else if (a === '-o' || a === '--out') args.out = path.resolve(argv[++i]);
    else if (a === '--finalize') args.finalize = true;
    else if (a === '--finalize-post') args.finalizePost = argv[++i];
    else if (a === '--no-auto-bridge') args.autoStartBridge = false;
    else if (a === '--keep-tab') args.keepTab = true;
    else if (a === '--grab-existing') args.grabExisting = true;
    else if (a === '--timeout') args.timeoutSec = Number(argv[++i]) || 150;
  }
  return args;
}

function finalizePostCover2000x800(postDirArg, rawImgPath) {
  const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const absPostDir = path.resolve(ROOT, postDirArg);
  const outCover = path.join(absPostDir, '03_assets', '00_cover.png');
  fs.mkdirSync(path.dirname(outCover), { recursive: true });
  const ext = path.extname(rawImgPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const uri = `data:${mime};base64,${fs.readFileSync(rawImgPath).toString('base64')}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0;padding:0;box-sizing:border-box}
    html,body{width:2000px;height:800px;overflow:hidden;background:#193f9e}
    img{width:100%;height:100%;object-fit:cover;object-position:center center;display:block}
  </style></head><body><img src="${uri}" /></body></html>`;
  const tmp = path.join(os.tmpdir(), `post-finalize-2000x800-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  try {
    execFileSync(CHROME_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--window-size=2000,800',
      `--screenshot=${outCover}`,
      `file://${tmp}`,
    ], { stdio: 'pipe', timeout: 25000 });
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
  console.log(`✅ 正式 5:2 封面已无损规范化 (2000×800): ${path.relative(ROOT, outCover)}`);
  return outCover;
}

async function ensureBridgeRunning() {
  try {
    const h = await fetch('http://127.0.0.1:4319/health');
    if (h.ok) return await h.json();
  } catch {}

  // Try macOS LaunchAgent kickstart first, then fallback to detached daemon spawn
  if (process.platform === 'darwin') {
    const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.hushai.chrome-bridge.plist');
    if (fs.existsSync(plist)) {
      try {
        const uid = process.getuid();
        execFileSync('launchctl', ['kickstart', '-k', `gui/${uid}/com.hushai.chrome-bridge`], { stdio: 'ignore' });
      } catch {
        try { execFileSync('launchctl', ['load', '-w', plist], { stdio: 'ignore' }); } catch {}
      }
    }
  }

  for (let i = 0; i < 10; i++) {
    await sleep(300);
    try {
      const h = await fetch('http://127.0.0.1:4319/health');
      if (h.ok) return await h.json();
    } catch {}
  }

  // Fallback: spawn detached bridge daemon directly
  const daemonPath = path.join(ROOT, 'scripts', 'chrome_bridge_daemon.mjs');
  if (fs.existsSync(daemonPath)) {
    const child = spawn(process.execPath, [daemonPath], {
      cwd: ROOT,
      detached: true,
      stdio: 'ignore',
      env: process.env,
    });
    child.unref();
    for (let i = 0; i < 12; i++) {
      await sleep(350);
      try {
        const h = await fetch('http://127.0.0.1:4319/health');
        if (h.ok) return await h.json();
      } catch {}
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getChromeWsUrl() {
  const portFile = path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'DevToolsActivePort');
  if (!fs.existsSync(portFile)) {
    throw new Error(
      `未找到 Chrome DevToolsActivePort (${portFile})。\n` +
      `请先在 Chrome 打开 chrome://inspect/#remote-debugging 并勾选 "Allow remote debugging for this browser instance"。`
    );
  }
  const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
  const port = lines[0]?.trim();
  const wsPath = lines[1]?.trim();
  if (!port || !wsPath) {
    throw new Error(`DevToolsActivePort 格式异常: ${lines.join(' | ')}`);
  }
  return `ws://127.0.0.1:${port}${wsPath}`;
}

class BridgeCDPClient {
  constructor(baseUrl = 'http://127.0.0.1:4319') {
    this.baseUrl = baseUrl;
    this.listeners = new Map();
    this.pollTimer = null;
    this.lastEventTs = Date.now();
  }

  async connect() {
    const r = await fetch(`${this.baseUrl}/health`);
    if (!r.ok) throw new Error('bridge unhealthy');
    const info = await r.json();
    if (!info.connected && !info.connecting) {
      throw new Error('bridge not connected');
    }
    // Start lightweight event poller for fileChooserOpened if listeners registered
    this.pollTimer = setInterval(async () => {
      if (this.listeners.size === 0) return;
      try {
        const er = await fetch(`${this.baseUrl}/events?since=${this.lastEventTs}`);
        const data = await er.json();
        for (const ev of data.events || []) {
          this.lastEventTs = Math.max(this.lastEventTs, ev.ts + 1);
          const key = `${ev.sessionId || ''}:${ev.method}`;
          const fns = this.listeners.get(key) || [];
          for (const fn of fns) fn(ev.params);
        }
      } catch {}
    }, 300);
  }

  async send(method, params = {}, sessionId = undefined) {
    const r = await fetch(`${this.baseUrl}/cdp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params, sessionId }),
    });
    const data = await r.json();
    if (!data.ok) throw new Error(data.error || 'CDP bridge error');
    return data.result;
  }

  on(method, fn, sessionId = '') {
    const key = `${sessionId}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }

  close() {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect(timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('连接本机 Chrome 超时（请在 Chrome 弹出的 "Allow remote debugging" 提示框点击 Allow 后重试）'));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`WebSocket 连接失败: ${err?.message || 'Chrome 拒绝或未开启远程调试'}`));
      });
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          const key = `${msg.sessionId || ''}:${msg.method}`;
          const fns = this.listeners.get(key) || [];
          for (const fn of fns) fn(msg.params);
        }
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn, sessionId = '') {
    const key = `${sessionId}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function evalJs(cdp, sessionId, expression, userGesture = true) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture,
  }, sessionId);
  if (r.exceptionDetails) {
    throw new Error(`JS Error: ${r.exceptionDetails.text || JSON.stringify(r.exceptionDetails)}`);
  }
  return r.result?.value;
}

async function waitFor(fn, timeoutMs = 30000, intervalMs = 500) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  return null;
}

function listDownloads() {
  const dlDir = path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(dlDir)) return new Map();
  const m = new Map();
  for (const name of fs.readdirSync(dlDir)) {
    if (name.endsWith('.crdownload') || name.startsWith('.')) continue;
    const full = path.join(dlDir, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) m.set(full, st.mtimeMs);
    } catch {}
  }
  return m;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // If --bio mode, auto-prepare stylized avatar + prompt + default dual inputs
  let bioDir = null;
  if (args.bio) {
    bioDir = path.resolve(ROOT, args.bio);
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'bio_stylize_avatar.mjs'), args.bio], { stdio: 'inherit' });
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'bio_prompt.mjs'), args.bio], { stdio: 'inherit' });
    const masterPath = path.join(ROOT, 'assets', 'bio_cover_master.jpg');
    const styledAvatar = path.join(bioDir, 'assets', 'avatar_styled.png');
    if (args.inputs.length === 0) {
      if (fs.existsSync(masterPath)) args.inputs.push(masterPath);
      if (fs.existsSync(styledAvatar)) args.inputs.push(styledAvatar);
    }
    args.promptFile = args.promptFile || path.join(bioDir, 'cover_gemini_prompt.txt');
    args.out = args.out || path.join(bioDir, 'assets', '00_cover_gemini_raw.jpg');
    args.finalize = true;
  }

  const promptText = args.prompt || (args.promptFile ? fs.readFileSync(args.promptFile, 'utf8').trim() : '');
  if (!promptText) {
    throw new Error('缺少提示词：请传 --bio <dir> 或 --prompt / --prompt-file');
  }
  if (!args.out) {
    throw new Error('缺少输出路径：请传 --out <file>');
  }
  for (const f of args.inputs) {
    if (!fs.existsSync(f)) throw new Error(`参考图不存在: ${f}`);
  }

  // Prefer persistent local Chrome bridge daemon (127.0.0.1:4319) so user only clicks Allow ONCE per Chrome session!
  let cdp = null;
  try {
    let info = null;
    try {
      const h = await fetch('http://127.0.0.1:4319/health');
      if (h.ok) info = await h.json();
    } catch {}

    if (!info && args.autoStartBridge) {
      console.log('🔄 检测到 127.0.0.1:4319 Chrome 桥接未运行，正在自动拉起常驻守护服务...');
      info = await ensureBridgeRunning();
    }

    if (info && info.ok) {
      if (!info.connected && !info.connecting) {
        try { await fetch('http://127.0.0.1:4319/connect', { method: 'POST' }); } catch {}
        await sleep(500);
      }
      console.log('⚡ 检测到常驻 Chrome 桥接服务 (127.0.0.1:4319)，直接复用常驻会话！');
      cdp = new BridgeCDPClient('http://127.0.0.1:4319');
      await cdp.connect();
    }
  } catch {}

  if (!cdp) {
    const wsUrl = getChromeWsUrl();
    console.log(`🔌 正在连接本机 Chrome 官方远程调试通道...`);
    console.log(`   (已自动将 Chrome 切至前台，请在弹窗点击 "Allow" 允许连接，最长等待 180 秒)`);
    if (process.platform === 'darwin') {
      try { execFileSync('osascript', ['-e', 'tell application "Google Chrome" to activate'], { stdio: 'ignore' }); } catch {}
    }
    cdp = new CDPClient(wsUrl);
    await cdp.connect(180000);
  }
  console.log('✅ 已连接本机正式 Chrome！');

  let targetId = null;
  try {
    let sid;
    if (args.grabExisting) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const gemTabs = targetInfos.filter((t) => t.type === 'page' && t.url.includes('gemini.google.com'));
      if (!gemTabs.length) throw new Error('未找到已打开的 gemini.google.com 标签页');
      const tab = gemTabs[gemTabs.length - 1];
      targetId = tab.targetId;
      console.log(`🔎 附着到已打开的 Gemini 标签: ${tab.title || tab.url}`);
      const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      sid = attached.sessionId;
      await cdp.send('Runtime.enable', {}, sid);
      await cdp.send('Page.enable', {}, sid);

      const diag = await evalJs(cdp, sid, `(() => {
        function collectAll(root, selector) {
          const out = [...root.querySelectorAll(selector)];
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
          }
          return out;
        }
        const imgs = collectAll(document, 'img').map(img => ({
          src: (img.currentSrc || img.src || '').slice(0, 140),
          fullSrc: img.currentSrc || img.src || '',
          w: img.naturalWidth,
          h: img.naturalHeight,
          alt: img.alt || '',
          cls: String(img.className || '').slice(0, 60)
        })).filter(i => i.w >= 120 || i.h >= 120);
        const dlBtns = collectAll(document, 'button').map(b => ({
          aria: b.getAttribute('aria-label') || '',
          text: (b.textContent || '').trim().slice(0, 40)
        })).filter(b => /download|下载|save|image|copy/i.test(b.aria + ' ' + b.text));
        const bodyTail = (document.body.innerText || '').trim().slice(-600);
        return { url: location.href, imgCount: imgs.length, imgs, dlBtns, bodyTail };
      })()`);

      console.log('📊 页面诊断结果:', JSON.stringify({
        url: diag.url,
        imgCount: diag.imgCount,
        imgs: diag.imgs.map(({ fullSrc, ...rest }) => rest),
        dlBtns: diag.dlBtns,
        bodyTail: diag.bodyTail,
      }, null, 2));

      // Grab the generated AI image (exclude uploaded preview-image thumbnails & avatars)
      const genImgIndex = await evalJs(cdp, sid, `(() => {
        function collectAll(root, selector) {
          const out = [...root.querySelectorAll(selector)];
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
          }
          return out;
        }
        const imgs = collectAll(document, 'img');
        for (let i = imgs.length - 1; i >= 0; i--) {
          const img = imgs[i];
          const cls = String(img.className || '');
          const alt = String(img.alt || '').toLowerCase();
          if (cls.includes('preview-image') || alt.includes('uploaded')) continue;
          if (alt.includes('ai generated') || (cls.includes('loaded') && img.naturalWidth >= 400)) {
            return { idx: i, w: img.naturalWidth, h: img.naturalHeight, src: img.currentSrc || img.src || '' };
          }
        }
        return null;
      })()`);

      if (genImgIndex) {
        console.log(`🎯 锁定 Gemini 网页版 AI 生成图: ${genImgIndex.w}×${genImgIndex.h}`);
        const b64 = await evalJs(cdp, sid, `(async () => {
          function collectAll(root, selector) {
            const out = [...root.querySelectorAll(selector)];
            for (const el of root.querySelectorAll('*')) {
              if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
            }
            return out;
          }
          const img = collectAll(document, 'img')[${genImgIndex.idx}];
          if (!img) throw new Error('Generated img disappeared');
          const url = img.currentSrc || img.src || '';
          // Primary zero-fail path: lossless same-origin canvas extraction directly from decoded <img>
          // (works even if Gemini revoked the blob: URL right after image decode!)
          try {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            c.getContext('2d').drawImage(img, 0, 0);
            return { b64: c.toDataURL('image/png').split(',')[1], mime: 'image/png' };
          } catch (canvasErr) {
            const resp = await fetch(url);
            const buf = await resp.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            return { b64: btoa(bin), mime: resp.headers.get('content-type') || 'image/png' };
          }
        })()`);

        fs.mkdirSync(path.dirname(args.out), { recursive: true });
        fs.writeFileSync(args.out, Buffer.from(b64.b64, 'base64'));
        console.log(`💾 已无损回传 Gemini 网页版原图: ${path.relative(ROOT, args.out)} (${genImgIndex.w}×${genImgIndex.h}, ${b64.mime})`);

        if (args.finalize && bioDir) {
          execFileSync(process.execPath, [
            path.join(ROOT, 'scripts', 'bio_finalize_cover.mjs'),
            path.relative(ROOT, bioDir),
            args.out,
          ], { stdio: 'inherit' });
        }
      } else {
        throw new Error('当前 Gemini 页面未找到 AI 生成图片');
      }
      return;
    }

    // Open a clean New Chat tab on gemini.google.com/app
    const created = await cdp.send('Target.createTarget', { url: 'https://gemini.google.com/app' });
    targetId = created.targetId;
    const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    sid = attached.sessionId;

    await cdp.send('Page.enable', {}, sid);
    await cdp.send('DOM.enable', {}, sid);
    await cdp.send('Runtime.enable', {}, sid);
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid);

    let lastFileChooser = null;
    cdp.on('Page.fileChooserOpened', (params) => {
      lastFileChooser = params;
    }, sid);

    console.log('🌐 等待 Gemini 网页版加载完成...');
    const ready = await waitFor(async () => {
      return await evalJs(cdp, sid, `(() => {
        const el = document.querySelector('div.ql-editor[contenteditable="true"], [role="textbox"][contenteditable="true"], rich-textarea [contenteditable="true"]');
        const signIn = [...document.querySelectorAll('a,button')].some(b => /^sign in$/i.test((b.textContent||'').trim()));
        if (el) return { ready: true, signIn };
        return null;
      })()`);
    }, 35000, 600);

    if (!ready) throw new Error('Gemini 页面加载超时，未找到输入框');
    if (ready.signIn) throw new Error('当前本机 Chrome 未登录 Gemini 网页版，请先在 Chrome 登录 gemini.google.com/app');
    console.log('✅ Gemini 网页版已就绪（已复用本机登录态）');

    // Step 1: Upload reference images if provided
    if (args.inputs.length > 0) {
      console.log(`📎 正在上传 ${args.inputs.length} 张参考图...`);
      for (const filePath of args.inputs) {
        lastFileChooser = null;
        // First try direct "Upload files" / "文件" button if already visible in new Gemini UI; else click "+" ("Upload & tools" / "上传和工具")
        const clickedDirect = await evalJs(cdp, sid, `(() => {
          const items = [...document.querySelectorAll('button, [role="menuitem"], [role="option"], li')];
          const up = items.find(el => {
            const t = (el.textContent || '').trim().toLowerCase();
            const al = (el.getAttribute('aria-label') || '').toLowerCase();
            const visible = el.offsetParent !== null;
            return visible && (
              t === '文件' || t === 'files' ||
              t.includes('upload file') || t.includes('upload image') ||
              t.includes('上传文件') || t.includes('上传图片') ||
              al.includes('upload file') || al.includes('上传文件')
            );
          });
          if (up) { up.click(); return up.textContent?.trim() || 'direct'; }
          return null;
        })()`);

        if (!clickedDirect) {
          const clickedPlus = await evalJs(cdp, sid, `(() => {
            const btns = [...document.querySelectorAll('button')];
            const plus = btns.find(b => {
              const al = (b.getAttribute('aria-label') || '').toLowerCase();
              const txt = (b.textContent || '').trim().toLowerCase();
              return (
                al.includes('upload') || al.includes('add file') || al.includes('open upload') ||
                al.includes('上传') || al.includes('添加文件') ||
                txt === 'add' || txt === 'plus'
              );
            });
            if (plus) { plus.click(); return plus.getAttribute('aria-label') || 'clicked'; }
            return null;
          })()`);
          if (!clickedPlus) throw new Error('未找到 Gemini 的上传按钮 (+ / Upload / 上传和工具)');
          await sleep(700);

          // If a menu popped up, click "Upload files" / "上传文件" / "文件"
          if (!lastFileChooser) {
            await evalJs(cdp, sid, `(() => {
              const items = [...document.querySelectorAll('button, [role="menuitem"], [role="option"], li')];
              const up = items.find(el => {
                const t = (el.textContent || '').trim().toLowerCase();
                const al = (el.getAttribute('aria-label') || '').toLowerCase();
                return (
                  t === '文件' || t === 'files' ||
                  t.includes('upload file') || t.includes('upload image') ||
                  t.includes('上传文件') || t.includes('上传图片') ||
                  al.includes('upload file') || al.includes('上传文件')
                );
              });
              if (up) { up.click(); return true; }
              return false;
            })()`);
          }
        }

        const chooser = await waitFor(() => lastFileChooser, 8000, 200);
        if (chooser && chooser.backendNodeId) {
          await cdp.send('DOM.setFileInputFiles', {
            backendNodeId: chooser.backendNodeId,
            files: [filePath],
          }, sid);
          console.log(`   ✔ 已通过官方文件选择器注入: ${path.basename(filePath)}`);
        } else {
          // Fallback: find <input type="file"> directly in DOM
          const doc = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, sid);
          const found = await cdp.send('DOM.querySelector', {
            nodeId: doc.root.nodeId,
            selector: 'input[type="file"]',
          }, sid);
          if (!found.nodeId) throw new Error(`未能触发文件选择器上传 ${path.basename(filePath)}`);
          await cdp.send('DOM.setFileInputFiles', {
            nodeId: found.nodeId,
            files: [filePath],
          }, sid);
          console.log(`   ✔ 已通过 input[type=file] 注入: ${path.basename(filePath)}`);
        }
        await sleep(1600);
      }
      // Wait slightly for thumbnail previews to finish uploading
      await sleep(2500);
    }

    // Record existing downloads & existing images before sending
    const beforeDownloads = listDownloads();
    const beforeImgCount = await evalJs(cdp, sid, `document.querySelectorAll('img').length`);

    // Step 2: Fill prompt cleanly & send
    console.log('✍️ 正在填入提示词并提交生图任务...');
    const promptJson = JSON.stringify(promptText);
    const filled = await evalJs(cdp, sid, `(() => {
      const ed = document.querySelector('div.ql-editor[contenteditable="true"], [role="textbox"][contenteditable="true"], rich-textarea [contenteditable="true"]');
      if (!ed) return false;
      ed.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, ${promptJson});
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      return (ed.textContent || '').trim().length;
    })()`);
    if (!filled) throw new Error('未能填入提示词');
    await sleep(900);

    const sent = await evalJs(cdp, sid, `(() => {
      const btns = [...document.querySelectorAll('button')];
      const sendBtn = btns.find(b => {
        const al = (b.getAttribute('aria-label') || '').toLowerCase();
        return (al.includes('send') || al.includes('submit') || al.includes('发送')) && !b.disabled;
      });
      if (sendBtn) { sendBtn.click(); return sendBtn.getAttribute('aria-label') || 'sent'; }
      return null;
    })()`);
    if (!sent) {
      // Fallback: press Enter
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, sid);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, sid);
    }
    console.log(`🚀 已提交生图请求，等待 Gemini 网页版出图（最长 ${args.timeoutSec}s）...`);

    // Step 3: Wait for a generated image to appear and stabilize (supports Gemini Web blob: & Shadow DOM)
    const genInfo = await waitFor(async () => {
      return await evalJs(cdp, sid, `(() => {
        function collectAll(root, selector) {
          const out = [...root.querySelectorAll(selector)];
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
          }
          return out;
        }
        const imgs = collectAll(document, 'img');
        let found = null;
        for (let i = imgs.length - 1; i >= 0; i--) {
          const img = imgs[i];
          const cls = String(img.className || '');
          const alt = String(img.alt || '').toLowerCase();
          const src = img.currentSrc || img.src || '';
          if (cls.includes('preview-image') || alt.includes('uploaded')) continue;
          if (img.naturalWidth < 400 || img.naturalHeight < 200) continue;
          if (alt.includes('ai generated') || alt.includes('ai 生成') || alt.includes('生成的图片') || cls.includes('image loaded') || src.includes('googleusercontent.com')) {
            found = { idx: i, src, w: img.naturalWidth, h: img.naturalHeight };
            break;
          }
        }
        if (!found) return null;
        const stopBtn = collectAll(document, 'button').some(b => {
          const al = (b.getAttribute('aria-label') || '').toLowerCase();
          return al.includes('stop') || al.includes('停止');
        });
        const dlBtn = collectAll(document, 'button').some(b => {
          const al = (b.getAttribute('aria-label') || '').toLowerCase();
          return al.includes('download') || al.includes('下载');
        });
        if (!stopBtn || dlBtn) {
          return { ...found, hasDownloadBtn: dlBtn };
        }
        return null;
      })()`);
    }, args.timeoutSec * 1000, 2000);

    if (!genInfo) {
      throw new Error(`等待 ${args.timeoutSec}s 仍未检测到生成的图片（可能是 Gemini 仅回复了文本或仍在排队，可保留标签查看）。`);
    }
    console.log(`🎉 检测到 Gemini 网页版出图！尺寸 ${genInfo.w}×${genInfo.h}，正在无损回传原图...`);
    await sleep(1500);

    // Step 4: Prefer native Download button if present, else lossless same-origin blob/canvas extraction
    let savedPath = null;
    if (genInfo.hasDownloadBtn) {
      await evalJs(cdp, sid, `(() => {
        function collectAll(root, selector) {
          const out = [...root.querySelectorAll(selector)];
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
          }
          return out;
        }
        const btns = collectAll(document, 'button').filter(b => {
          const al = (b.getAttribute('aria-label') || '').toLowerCase();
          return al.includes('download') || al.includes('下载');
        });
        const target = btns[btns.length - 1];
        if (target) { target.click(); return true; }
        return false;
      })()`);

      const newFile = await waitFor(async () => {
        const now = listDownloads();
        for (const [f, mtime] of now.entries()) {
          if (!beforeDownloads.has(f) || mtime > (beforeDownloads.get(f) || 0) + 500) {
            if (/\.(png|jpe?g|webp)$/i.test(f)) return f;
          }
        }
        return null;
      }, 15000, 600);

      if (newFile) {
        fs.mkdirSync(path.dirname(args.out), { recursive: true });
        fs.copyFileSync(newFile, args.out);
        savedPath = args.out;
        console.log(`💾 已通过原生下载按钮抓取满血原图: ${path.relative(ROOT, args.out)} (来源: ${path.basename(newFile)})`);
      }
    }

    if (!savedPath) {
      console.log('⬇️ 正在通过同源 Blob / Canvas 无损提取高清原图...');
      const extracted = await evalJs(cdp, sid, `(async () => {
        function collectAll(root, selector) {
          const out = [...root.querySelectorAll(selector)];
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) out.push(...collectAll(el.shadowRoot, selector));
          }
          return out;
        }
        const img = collectAll(document, 'img')[${genInfo.idx}];
        if (!img) throw new Error('Generated img not found');
        const url = img.currentSrc || img.src || '';
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          c.getContext('2d').drawImage(img, 0, 0);
          return { b64: c.toDataURL('image/png').split(',')[1], mime: 'image/png' };
        } catch (canvasErr) {
          const resp = await fetch(url);
          const buf = await resp.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          return { b64: btoa(bin), mime: resp.headers.get('content-type') || 'image/png' };
        }
      })()`);
      if (!extracted?.b64) throw new Error('未能提取图片字节');
      fs.mkdirSync(path.dirname(args.out), { recursive: true });
      fs.writeFileSync(args.out, Buffer.from(extracted.b64, 'base64'));
      savedPath = args.out;
      console.log(`💾 已无损保存高清原图: ${path.relative(ROOT, args.out)} (${genInfo.w}×${genInfo.h}, ${extracted.mime})`);
    }

    // Step 5: Optional bio finalize or daily post 2000x800 finalize
    if (args.finalize && bioDir) {
      execFileSync(process.execPath, [
        path.join(ROOT, 'scripts', 'bio_finalize_cover.mjs'),
        path.relative(ROOT, bioDir),
        savedPath,
      ], { stdio: 'inherit' });
    } else if (args.finalizePost) {
      finalizePostCover2000x800(args.finalizePost, savedPath);
    }

    if (!args.keepTab && targetId) {
      try { await cdp.send('Target.closeTarget', { targetId }); } catch {}
    }
    console.log('\n✅ 全流程完成！');
  } finally {
    cdp.close();
  }
}

main().catch((err) => {
  console.error(`\n❌ 执行失败: ${err.message}`);
  process.exit(1);
});
