import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  buildBuiltinReplies,
  compactLongTweetText,
  effectiveCharLen,
  generateReplies,
  getRecommendedEngine,
  getReplyCopilotStatus,
  indexMyPosts,
  matchRelevantMyPosts,
  parseReplyJson,
  recordReplyInteraction,
  resolveAutoChain,
  resolveEnginePlan,
  sanitizeReplyText,
  saveReplyCopilotConfig,
  scoreRepliesBatch,
} from '../scripts/reply_copilot.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reply-copilot-test-'));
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
      const res = await fetch(`${baseUrl}/api/reply-copilot/status`);
      if (res.ok) return { baseUrl, port, child };
    } catch {}
    await delay(100);
  }
  throw new Error(`Temp workbench server did not start on port ${port}: ${stderr}`);
}

function backupFile(t, filePath) {
  const existed = fs.existsSync(filePath);
  const content = existed ? fs.readFileSync(filePath) : null;
  t.after(() => {
    if (existed) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content);
    } else if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
    }
  });
}

test('Engine priority strictly follows agy-helium -> agy-neon -> claude-cli -> codex-cli -> custom-api -> builtin', () => {
  assert.equal(
    getRecommendedEngine({ agy: '/bin/agy', claude: '/bin/claude', codex: '/bin/codex' }, { apiKey: 'sk-1' }),
    'agy-helium'
  );
  assert.equal(getRecommendedEngine({ agy: '', claude: '/bin/claude', codex: '/bin/codex' }, { apiKey: 'sk-1' }), 'claude-cli');
  assert.equal(getRecommendedEngine({ agy: '', claude: '', codex: '/bin/codex' }, { apiKey: 'sk-1' }), 'codex-cli');
  assert.equal(getRecommendedEngine({ agy: '', claude: '', codex: '' }, { apiKey: 'sk-1' }), 'custom-api');
  assert.equal(getRecommendedEngine({ agy: '', claude: '', codex: '' }, { apiKey: '' }), 'builtin');

  assert.deepEqual(
    resolveAutoChain({ agy: '/bin/agy', claude: '/bin/claude', codex: '/bin/codex' }, { apiKey: 'sk-1' }),
    ['agy-helium', 'agy-neon', 'claude-cli', 'codex-cli', 'custom-api', 'builtin']
  );
  assert.deepEqual(
    resolveAutoChain({ agy: '', claude: '', codex: '/bin/codex' }, { apiKey: '' }),
    ['codex-cli', 'builtin']
  );
});

test('resolveEnginePlan validates explicit/auto/unavailable engines including agy-helium, agy-neon & agy-neon-high', () => {
  const planAuto = resolveEnginePlan('auto', { agy: '/bin/agy', claude: '/bin/claude', codex: '' }, { apiKey: '' });
  assert.equal(planAuto.mode, 'auto');
  assert.deepEqual(planAuto.candidates, ['agy-helium', 'agy-neon', 'claude-cli', 'builtin']);

  const planHelium = resolveEnginePlan('agy-helium', { agy: '/bin/agy', claude: '', codex: '' }, {});
  assert.equal(planHelium.mode, 'explicit');
  assert.deepEqual(planHelium.candidates, ['agy-helium']);

  const planNeonHigh = resolveEnginePlan('agy-neon-high', { agy: '/bin/agy', claude: '', codex: '' }, {});
  assert.equal(planNeonHigh.mode, 'explicit');
  assert.deepEqual(planNeonHigh.candidates, ['agy-neon-high']);

  const planFromSaved = resolveEnginePlan('', { agy: '', claude: '', codex: '/bin/codex' }, { replyDefaultEngine: 'codex-cli' });
  assert.equal(planFromSaved.mode, 'explicit');
  assert.deepEqual(planFromSaved.candidates, ['codex-cli']);

  assert.throws(
    () => resolveEnginePlan('unknown-engine', { agy: '', claude: '', codex: '' }, {}),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => resolveEnginePlan('agy-helium', { agy: '', claude: '/bin/claude', codex: '' }, {}),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => resolveEnginePlan('agy-neon', { agy: '', claude: '/bin/claude', codex: '' }, {}),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => resolveEnginePlan('agy-neon-high', { agy: '', claude: '/bin/claude', codex: '' }, {}),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => resolveEnginePlan('custom-api', { agy: '', claude: '', codex: '' }, { apiKey: '' }),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => resolveEnginePlan('claude-cli', { agy: '', claude: '', codex: '/bin/codex' }, {}),
    (err) => err.statusCode === 400
  );
});

test('parseReplyJson handles clean JSON, fenced JSON with CLI noise/ANSI, and rejects invalid shapes', () => {
  const sample = {
    hookAnalysis: '开头抛反差结论，中段有实测数字，结尾抛开放式提问，适合直接接结尾顺带补一个细节。',
    replies: [
      { id: 'opt_1', angleTitle: '直接接住结尾问题 + 幽默玩梗', angleTag: '最容易吸路人赞', text: '“先举手认领，我也踩过同款坑。”' },
      { id: 'opt_2', angleTitle: '夸具体细节 + 场景延展', angleTag: '容易被作者点赞/回复', text: '你这段缓存策略写得很具体，放进日常 CLI 里能省掉一半等待时间。' },
      { id: 'opt_3', angleTitle: '务实避坑视角', angleTag: '有干货感，引发同行共鸣', text: '补一个实战里容易忽略的点：并发一高记得把超时的子进程也收掉。' },
      { id: 'opt_4', angleTitle: '极简好奇追问', angleTag: '自然、有活人感', text: '好奇这套在 16GB 内存机器上峰值大概吃多少？' },
    ],
  };

  const noisy = `\x1b[33mwarning: {ignored: true}\x1b[0m\nSome CLI banner\n\`\`\`json\n${JSON.stringify(sample, null, 2)}\n\`\`\`\ntokens used: 1234`;
  const parsed = parseReplyJson(noisy);
  assert.ok(parsed);
  assert.equal(parsed.replies.length, 4);
  assert.equal(parsed.replies[0].text, '先举手认领，我也踩过同款坑。');
  assert.equal(sanitizeReplyText('"hello"'), 'hello');

  assert.equal(parseReplyJson('not json at all'), null);
  assert.equal(parseReplyJson(JSON.stringify({ hookAnalysis: '太短了但只有2条', replies: [{ text: 'a' }, { text: 'b' }] })), null);
});

test('indexMyPosts & matchRelevantMyPosts index real posts and match relevant topics accurately', () => {
  const posts = indexMyPosts();
  assert.ok(posts.length >= 5, `expected at least 5 local posts, got ${posts.length}`);

  const hfMatches = matchRelevantMyPosts('刚试了 HyperFrames 用 HTML 写代码直接渲染 1080p60 视频，太爽了', posts, 2);
  assert.ok(hfMatches.length >= 1 && hfMatches.length <= 2);
  assert.ok(hfMatches.some((m) => m.id.includes('HyperFrames')));
  assert.ok(hfMatches[0].reason.includes('命中关键词'));

  const ctxMatches = matchRelevantMyPosts('Coding Agent 跑半小时就失忆，试了下 context-mode 压缩上下文数据', posts, 2);
  assert.ok(ctxMatches.some((m) => m.id.includes('context-mode')));

  const unrelated = matchRelevantMyPosts('今天中午去楼下吃了一碗牛肉面，辣椒油挺香的。', posts, 2);
  assert.equal(unrelated.length, 0);
});

test('generateReplies auto mode falls back cleanly across CLI -> API -> builtin and reports fallbackFrom', async () => {
  const validJson = JSON.stringify({
    hookAnalysis: '这条推文开头用强反差抓眼球，中间给出具体参数，结尾抛出选择难题，直接接结尾或夸细节最容易被作者翻牌。',
    replies: [
      { id: 'opt_1', angleTitle: '直接接住结尾问题 + 幽默玩梗', angleTag: '最容易吸路人赞', text: '我选第二种，第一种上次跑完风扇声比我家抽油烟机还响。' },
      { id: 'opt_2', angleTitle: '夸具体细节 + 场景延展', angleTag: '容易被作者点赞/回复', text: '把超时回收单独拎出来说太实用了，接自动化脚本时这步最容易漏。' },
      { id: 'opt_3', angleTitle: '务实避坑视角', angleTag: '有干货感，引发同行共鸣', text: '实操里建议先用隔离目录试跑，免得脚本顺手把全局配置改乱。' },
      { id: 'opt_4', angleTitle: '极简好奇追问', angleTag: '自然、有活人感', text: '顺便问下，这套现在冷启动大概要几秒？' },
    ],
  });

  // Case 1: agy-helium fails -> agy-neon fails -> claude-cli fails -> codex-cli succeeds
  const calls = [];
  const res1 = await generateReplies(
    { tweetText: '刚刚把本地自动化脚本重构了一遍，速度提了 3 倍，你们平时更看重速度还是稳定性？', engine: 'auto' },
    {
      getBinaries: () => ({ agy: '/bin/agy', claude: '/bin/claude', codex: '/bin/codex' }),
      loadAiConfig: () => ({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: '', defaultEngine: 'builtin' }),
      callLlmEngine: async (engine) => {
        calls.push(engine);
        if (engine === 'agy-helium') throw new Error('helium temp error');
        if (engine === 'agy-neon') throw new Error('agy temp error');
        if (engine === 'claude-cli') throw new Error('Server error · retrying');
        return validJson;
      },
      skipTelemetry: true,
    }
  );
  assert.deepEqual(calls, ['agy-helium', 'agy-neon', 'claude-cli', 'codex-cli']);
  assert.equal(res1.ok, true);
  assert.ok(typeof res1.sessionId === 'string' && res1.sessionId.startsWith('sess_'));
  assert.ok(typeof res1.qualityScore?.totalScore === 'number');
  assert.equal(res1.engineUsed, 'codex-cli');
  assert.equal(res1.fallbackFrom, 'agy-helium → agy-neon → claude-cli');
  assert.equal(res1.replies.length, 4);

  // Case 2: all LLM engines fail in auto -> graceful builtin fallback
  const res2 = await generateReplies(
    { tweetText: '测了一下 HyperFrames 写 HTML 渲染视频，感觉前端做视频终于有盼头了', engine: 'auto' },
    {
      getBinaries: () => ({ agy: '/bin/agy', claude: '/bin/claude', codex: '/bin/codex' }),
      loadAiConfig: () => ({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk-test', defaultEngine: 'builtin' }),
      callLlmEngine: async (engine) => {
        throw new Error(`${engine} timeout`);
      },
      skipTelemetry: true,
    }
  );
  assert.equal(res2.engineUsed, 'builtin');
  assert.equal(res2.fallbackFrom, 'agy-helium → agy-neon → claude-cli → codex-cli → custom-api');
  assert.equal(res2.replies.length, 4);
  assert.ok(res2.matchedMyPosts.some((p) => p.id.includes('HyperFrames')));

  // Case 3: explicit engine failure throws 502 (NO silent fallback)
  await assert.rejects(
    () =>
      generateReplies(
        { tweetText: '一条测试推文', engine: 'claude-cli' },
        {
          getBinaries: () => ({ claude: '/bin/claude', codex: '/bin/codex' }),
          loadAiConfig: () => ({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: '' }),
          callLlmEngine: async () => {
            throw new Error('Upstream 503');
          },
        }
      ),
    (err) => err.statusCode === 502 && err.message.includes('claude-cli')
  );

  // Case 4: empty tweetText rejected with 400
  await assert.rejects(
    () => generateReplies({ tweetText: '   ', engine: 'builtin' }),
    (err) => err.statusCode === 400
  );
});

test('saveReplyCopilotConfig preserves existing workbench fields & never leaks raw apiKey', (t) => {
  const dir = makeTempDir(t);
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({ baseUrl: 'https://old.example/v1', model: 'old-m', apiKey: '', defaultEngine: 'builtin' })
  );

  const saved = saveReplyCopilotConfig(
    { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-secret-123', defaultEngine: 'codex-cli' },
    {
      configPath,
      getBinaries: () => ({ claude: '', codex: '/bin/codex' }),
      loadGrowthState: () => ({ dailyRepliesDone: 3 }),
      posts: [{ id: 'p1', day: 1, shortTitle: 't', articleTitle: 't' }],
    }
  );

  assert.equal(saved.ok, true);
  assert.equal(saved.defaultEngine, 'codex-cli');
  assert.equal(saved.recommendedEngine, 'codex-cli');
  assert.equal(saved.customConfig.hasApiKey, true);
  assert.equal('apiKey' in saved.customConfig, false);
  assert.equal(saved.myPostsCount, 1);
  assert.equal(saved.dailyCommentsDone, 3);

  const onDisk = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(onDisk.defaultEngine, 'builtin'); // workbench defaultEngine preserved!
  assert.equal(onDisk.replyDefaultEngine, 'codex-cli');
  assert.equal(onDisk.apiKey, 'sk-secret-123');

  // Clear key
  const cleared = saveReplyCopilotConfig(
    { clearApiKey: true },
    {
      configPath,
      getBinaries: () => ({ claude: '', codex: '' }),
      loadGrowthState: () => ({ dailyRepliesDone: 3 }),
      posts: [],
    }
  );
  assert.equal(cleared.customConfig.hasApiKey, false);
  assert.equal(cleared.recommendedEngine, 'builtin');
});

test('recordReplyInteraction writes history.json and increments dailyCommentsDone via growth state', (t) => {
  const dir = makeTempDir(t);
  const historyPath = path.join(dir, 'history.json');
  let repliesCount = 2;

  const res = recordReplyInteraction(
    {
      authorHandle: '@demo',
      tweetUrl: 'https://x.com/demo/status/12345',
      angleTitle: '极简好奇追问',
      replyText: '好奇这块本地跑耗时大概几秒？',
      engineUsed: 'codex-cli',
    },
    {
      historyPath,
      loadGrowthState: () => ({ dailyRepliesDone: repliesCount }),
      saveGrowthState: (patch) => {
        repliesCount = patch.dailyRepliesDone;
        return { dailyRepliesDone: repliesCount };
      },
    }
  );

  assert.deepEqual(res, { ok: true, dailyCommentsDone: 3 });
  const hist = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
  assert.equal(hist.items.length, 1);
  assert.equal(hist.items[0].authorHandle, '@demo');
  assert.equal(hist.items[0].engineUsed, 'codex-cli');
});

test('HTTP integration: CORS + all 4 /api/reply-copilot/* routes on workbench server', async (t) => {
  backupFile(t, path.join(ROOT, 'data', 'ai', 'config.json'));
  backupFile(t, path.join(ROOT, 'data', 'growth', 'state.json'));
  backupFile(t, path.join(ROOT, 'data', 'replies', 'history.json'));
  backupFile(t, path.join(ROOT, 'data', 'replies', 'telemetry.jsonl'));

  const { baseUrl } = await startTempServer(t);
  const extOrigin = 'chrome-extension://abcdefghijklmnop';

  // 1. OPTIONS preflight with chrome-extension Origin
  const optRes = await fetch(`${baseUrl}/api/reply-copilot/generate`, {
    method: 'OPTIONS',
    headers: { Origin: extOrigin },
  });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), extOrigin);
  assert.equal(optRes.headers.get('access-control-allow-private-network'), 'true');
  assert.match(optRes.headers.get('access-control-allow-methods') || '', /POST/);
  assert.match(optRes.headers.get('access-control-allow-headers') || '', /Content-Type/i);

  // 2. OPTIONS preflight with disallowed Origin
  const badOptRes = await fetch(`${baseUrl}/api/reply-copilot/generate`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(badOptRes.status, 403);
  assert.equal(badOptRes.headers.get('access-control-allow-origin'), null);

  // 3. GET /api/reply-copilot/status
  const statusRes = await fetch(`${baseUrl}/api/reply-copilot/status`, {
    headers: { Origin: extOrigin },
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.headers.get('access-control-allow-origin'), extOrigin);
  assert.equal(statusRes.headers.get('access-control-allow-private-network'), 'true');
  const statusJson = await statusRes.json();
  assert.equal(statusJson.ok, true);
  assert.ok(['agy-helium', 'agy-neon', 'claude-cli', 'codex-cli', 'custom-api', 'builtin'].includes(statusJson.recommendedEngine));
  assert.ok(Array.isArray(statusJson.engines) && statusJson.engines.length === 8);
  assert.ok(statusJson.engines.some((e) => e.id === 'agy-helium'));
  assert.ok(statusJson.engines.some((e) => e.id === 'agy-neon'));
  assert.ok(statusJson.engines.some((e) => e.id === 'agy-neon-high'));
  assert.equal('apiKey' in statusJson.customConfig, false);
  assert.equal(typeof statusJson.myPostsCount, 'number');
  assert.equal(typeof statusJson.dailyCommentsDone, 'number');

  // 4. POST /api/reply-copilot/generate validation (empty tweetText -> 400 + CORS header preserved)
  const emptyRes = await fetch(`${baseUrl}/api/reply-copilot/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: extOrigin },
    body: JSON.stringify({ tweetText: '', engine: 'builtin' }),
  });
  assert.equal(emptyRes.status, 400);
  assert.equal(emptyRes.headers.get('access-control-allow-origin'), extOrigin);
  const emptyJson = await emptyRes.json();
  assert.equal(emptyJson.ok, false);

  // 5. POST /api/reply-copilot/generate with builtin engine
  const genRes = await fetch(`${baseUrl}/api/reply-copilot/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: extOrigin },
    body: JSON.stringify({
      tweetText: '今天把 HyperFrames 接进了我们的 HTML 视频流水线，1080p60 渲染比想象快不少，你们平时剪片最头疼哪一步？',
      authorName: '测试作者',
      authorHandle: '@tester',
      engine: 'builtin',
      includeMyPosts: true,
    }),
  });
  assert.equal(genRes.status, 200);
  assert.equal(genRes.headers.get('access-control-allow-origin'), extOrigin);
  const genJson = await genRes.json();
  assert.equal(genJson.ok, true);
  assert.equal(genJson.engineUsed, 'builtin');
  assert.equal(genJson.fallbackFrom, null);
  assert.ok(genJson.hookAnalysis.length >= 20);
  assert.equal(genJson.replies.length, 4);
  assert.equal(new Set(genJson.replies.map((r) => r.text)).size, 4);
  assert.ok(genJson.matchedMyPosts.some((p) => p.id.includes('HyperFrames')));

  // 6. POST /api/reply-copilot/config
  const cfgRes = await fetch(`${baseUrl}/api/reply-copilot/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: extOrigin },
    body: JSON.stringify({
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      defaultEngine: 'auto',
    }),
  });
  assert.equal(cfgRes.status, 200);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.ok, true);
  assert.equal(cfgJson.defaultEngine, 'auto');
  assert.equal('apiKey' in cfgJson.customConfig, false);

  // 7. POST /api/reply-copilot/record
  const beforeCount = statusJson.dailyCommentsDone;
  const recRes = await fetch(`${baseUrl}/api/reply-copilot/record`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: extOrigin },
    body: JSON.stringify({
      authorHandle: '@tester',
      tweetUrl: 'https://x.com/tester/status/999',
      angleTitle: '极简好奇追问',
      replyText: '好奇这套在 M2 上跑 1 分钟片子大概要多久？',
      engineUsed: 'builtin',
    }),
  });
  assert.equal(recRes.status, 200);
  const recJson = await recRes.json();
  assert.equal(recJson.ok, true);
  assert.equal(recJson.dailyCommentsDone, beforeCount + 1);
});

test('buildBuiltinReplies produces 4 distinct replies without AI clichés or links (short casual & long tech)', () => {
  const banned = /(综上所述|不仅如此|本质上|归根结底|作为AI|写得真好|写得好|666|干货满满|膜拜大佬|说实话|不得不说|——|；|https?:\/\/)/;

  const longRes = buildBuiltinReplies({
    tweetText: '花两天重写了自己的 AI Coding Agent 上下文压缩器，token 省了 70%，顺便把重试队列和日志采样也重构了，大家平时怎么防长对话失忆？',
  });
  assert.ok(longRes.hookAnalysis.length >= 20);
  assert.equal(longRes.replies.length, 4);
  for (const r of longRes.replies) {
    assert.ok(r.id && r.angleTitle && r.angleTag && r.text);
    assert.equal(banned.test(r.text), false, `Found banned phrase in long reply: ${r.text}`);
  }

  const shortRes = buildBuiltinReplies({
    tweetText: '假如 ai 御三家都出了人形机器人，你觉得谁的是最好的？',
  });
  assert.ok(shortRes.hookAnalysis.length >= 15);
  assert.equal(shortRes.replies.length, 4);
  assert.equal(shortRes.replies[0].angleTitle.includes('梗'), true);
  for (const r of shortRes.replies) {
    assert.ok(r.text.length <= 65, `Short reply too long (${r.text.length}): ${r.text}`);
    assert.equal(banned.test(r.text), false, `Found banned phrase in short reply: ${r.text}`);
  }
});

test('rules/reply_humanizer_zh.md is loaded dynamically into LLM system prompt with cacheKey', async () => {
  let capturedSystem = '';
  let capturedOpts = null;
  const validJson = JSON.stringify({
    hookAnalysis: '直球短问帖，自带厂牌梗空间，越短越脆越容易吸赞。',
    replies: [
      { id: 'opt_1', angleTitle: '懂梗吐槽', angleTag: '最容易吸路人赞', text: 'OpenAI 先发期货等半年，Google 刚用顺手就砍项目 😂' },
      { id: 'opt_2', angleTitle: '极简站队', angleTag: '短平快', text: '先观望，第一代谁买谁当小白鼠' },
      { id: 'opt_3', angleTitle: '脑洞画面', angleTag: '画面感强', text: '让 Claude 切菜，它先给我科普十分钟厨房安全规范' },
      { id: 'opt_4', angleTitle: '顺手反问', angleTag: '有活人感', text: '断了 Pro 订阅会不会原地关机？' },
    ],
  });
  await generateReplies(
    { tweetText: '假如 ai 御三家都出了人形机器人，你觉得谁的是最好的？', engine: 'agy-helium' },
    {
      getBinaries: () => ({ agy: '/bin/agy', claude: '', codex: '' }),
      loadAiConfig: () => ({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: '' }),
      callLlmEngine: async (_eng, sys, _usr, opts) => {
        capturedSystem = sys;
        capturedOpts = opts;
        return validJson;
      },
      skipTelemetry: true,
    }
  );
  assert.ok(capturedSystem.includes('中文 X（Twitter）评论区去 AI 味与活人感指南'));
  assert.ok(capturedSystem.includes('我的真实回复样本'));
  assert.ok(typeof capturedOpts?.cacheKey === 'string' && capturedOpts.cacheKey.startsWith('humanizer:'));
});

test('compactLongTweetText & long-article prompt preserve opening hook and closing question for >6000 char X Articles', async () => {
  const shortText = '这是一条短推文，不需要截断。';
  assert.equal(compactLongTweetText(shortText, 6000), shortText);

  const opening = '【X长文开头钩子】我花一周真机对比了 5 套本地 Agent 架构。';
  const middle = '中段详细基准测试记录与日志分析。'.repeat(450);
  const closing = '总结下来最省心的方案还是轻量化组合。你们现在生产环境落地最稳的是哪一套？';
  const hugeArticle = `${opening}\n\n${middle}\n\n${closing}`;
  assert.ok(hugeArticle.length > 6500);

  const compacted = compactLongTweetText(hugeArticle, 6000);
  assert.ok(compacted.startsWith(opening));
  assert.ok(compacted.includes('[…长文中段略，已完整保留开头钩子、中段干货与结尾结论/提问…]'));
  assert.ok(compacted.endsWith(closing));
  assert.ok(compacted.length < hugeArticle.length);

  let capturedUser = '';
  const validJson = JSON.stringify({
    hookAnalysis: '深度实测长文，开头抛真机对比，结尾用提问收口，抓具体细节延展最容易让作者回复。',
    replies: [
      { id: 'opt_1', angleTitle: '接结尾问题 + 轻松玩梗', angleTag: '最容易吸路人赞', text: '我投轻量化组合一票，重框架调两天配置人先麻了 😂' },
      { id: 'opt_2', angleTitle: '精准抓原文 1 个具体细节延展', angleTag: '容易被作者点赞/回复', text: '把 5 套架构拉到同一台机器跑对比太实在了，省掉大家一个个试错的时间' },
      { id: 'opt_3', angleTitle: '务实算账 / 同行视角', angleTag: '有干货感，引发同行共鸣', text: '生产落地最怕依赖链太长，少一层抽象后面排障快一半' },
      { id: 'opt_4', angleTitle: '极简好奇追问', angleTag: '自然、有活人感', text: '好奇这 5 套里内存占用最低的是哪一套？' },
    ],
  });

  await generateReplies(
    { tweetText: hugeArticle, contentKind: 'article', engine: 'agy-helium' },
    {
      getBinaries: () => ({ agy: '/bin/agy', claude: '', codex: '' }),
      loadAiConfig: () => ({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: '' }),
      callLlmEngine: async (_eng, _sys, usr) => {
        capturedUser = usr;
        return validJson;
      },
      skipTelemetry: true,
    }
  );
  assert.ok(capturedUser.includes('【原推类型】X 长文 / 深度长帖'));
  assert.ok(capturedUser.includes(opening));
  assert.ok(capturedUser.includes(closing));
});

test('V3 scorer flags secondary AI oral clichés & uniform >24-char batches, while scoring English fairly', () => {
  const secBatch = [
    { text: '断线不回退本地太关键了，不然写一半 Claude 分分钟给你表演一个原地封号' },
    { text: '300tok/s 加上额度几乎不动，当日常主力跑杂活确实香，高阶额度留着啃硬骨头' },
    { text: '好在终于戒掉了祖传的蓝紫黑渐变，眼睛总算保住了，用起来确实省心' },
    { text: '好奇问下，你平时给它配 Review 的时候一般是用 Neon 兜底还是跨厂直接上 Claude？' },
  ];
  const secRes = scoreRepliesBatch(secBatch, [], { tweetText: '测试 Gemini Helium 体验' });
  assert.ok(secRes.totalScore < 60, `expected < 60, got ${secRes.totalScore}`);
  assert.ok(secRes.issues.some((i) => i.includes('二次 AI')));
  assert.ok(secRes.issues.some((i) => i.includes('采访式二选一')));
  assert.ok(secRes.issues.some((i) => i.includes('极短秒回')));

  // Concise English replies (~120-135 raw chars) must NOT be penalized as essays
  const enBatch = [
    { text: '45 seconds in a single run without the character melting into a new person is wild for a preview model.' },
    { text: 'The villain design reads really clean, especially when the lighting shifts across fast camera cuts.' },
    { text: "Pushing a preview build straight into a real show pipeline saves so much time if retries don't wreck credits." },
    { text: 'Was that 45s clip one raw pass or stitched together?' },
  ];
  assert.ok(effectiveCharLen(enBatch[2].text) < 60);
  const enRes = scoreRepliesBatch(enBatch, [], { tweetText: 'Kling 4.5 anime test 45s gen', contentKind: 'thread' });
  assert.equal(enRes.totalScore, 100, `unexpected issues: ${enRes.issues.join('; ')}`);
});
