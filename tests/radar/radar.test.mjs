import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { xWeightedLength, extractUrls } from '../../scripts/lib/x_text.mjs';
import { DEFAULT_SOURCES, createRadar, inspectManualTopicUrl } from '../../scripts/fetch_topics.mjs';
import { rankTopics, persona, diversify } from '../../scripts/radar/score.mjs';
import { identity, canonicalize, clusterItems, HOUR } from '../../scripts/radar/cluster.mjs';
import { parseFeed, request } from '../../scripts/radar/http.mjs';
import { parseSource, sourceUrl } from '../../scripts/radar/sources.mjs';

const now = Date.parse('2026-12-18T10:00:00Z');
const source = (id) => DEFAULT_SOURCES.find((s) => s.id === id);
function item(id, title, extra = {}) {
  const s = source(id);
  return {
    title,
    sourceId: id,
    family: s.family,
    sourceName: s.name,
    summary: '',
    url: 'https://example.org/' + encodeURIComponent(title),
    publishedAt: null,
    rank: 1,
    ...extra,
  };
}
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-radar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const kazik = item('aihot-selected', '卡兹克用 GPT-6.3 Astra + Blender 复原圆明园', {
  score: 78,
  selected: true,
  reason: '可复用的建模流程',
  summary: '热搜视频，附 Codex 工作流与 Prompt',
});
const baidu = item('baidu-hot', 'AI复原圆明园');
const other = item('toutiao-hot', '圆明园冰蝴蝶');

test('圆明园同事件聚合，地名不串题，AI 创作保护通道生效', () => {
  const pool = [kazik, baidu, other, item('hn-front', 'Open source CLI'), item('juejin-hot', '免费开源模型')];
  assert.equal(clusterItems(pool, now).length, 4);
  const rows = rankTopics(pool, { now }).topRecommended;
  const topic = rows.slice(0, 3).find((t) => t.title === kazik.title);
  assert.equal(topic.members.length, 2);
  assert.ok(topic.f >= 2 && topic.scores.total >= 75);
  assert.ok(topic.badges.includes('RESONANCE'));
  assert.ok(topic.whyNow.includes(kazik.reason));
  assert.ok(rankTopics([baidu], { now }).allTopics[0].scores.P >= 0.85);
  assert.equal(
    clusterItems([kazik, { ...baidu, publishedAt: new Date(now - 73 * HOUR).toISOString() }], now).length,
    2,
  );
});

test('同一 AIHOT 渠道取最大热度，保留精选、故事和来源，X 不重复加票', () => {
  const rows = [
    kazik,
    { ...kazik, sourceId: 'aihot-all', family: 'x', isXSignal: true, score: 72 },
    { ...kazik, sourceId: 'aihot-hot', storyPublicId: 'story', score: null, sourceCount: 1 },
  ];
  const [t] = rankTopics(rows, { now }).allTopics;
  assert.equal(t.f, 1);
  assert.equal(t.scores.Rn, 0);
  assert.equal(t.scores.H, 1);
  assert.equal(t.score, 78);
  assert.ok(t.selected && t.badges.includes('X'));
  assert.equal(t.storyPublicId, 'story');
  assert.equal(rankTopics(rows.slice(0, 2), { now }).allTopics[0].scores.H, 0.95 * 0.78);
});

test('中文与英文闸门、整词识别、融资新闻有工具时保留', () => {
  for (const text of [
    '双色球一等奖',
    '圆明园冰蝴蝶',
    'AI赌博平台',
    'AI成人网站',
    'AI博彩教程',
    'AI色情资源',
    'AI毒品',
    'AI porn',
  ]) {
    assert.equal(persona(text, ['cn-hot']).G, 0);
    assert.equal(rankTopics([item('baidu-hot', text)], { now }).allTopics.length, 0);
  }
  assert.equal(persona('capital client click', ['cn-hot']).Lab, 0);
  assert.equal(persona('AI成年人口统计', ['cn-hot']).G, 1);
  assert.ok(persona('AI融资同时开源工作流', ['cn-ai']).P >= 0.5);
});

test('Trending 只按首见老化，五天后分数下降，Top 10 严守来源上限', () => {
  const history = {};
  const repo = item('github-trending', 'org/test', {
    url: 'https://github.com/Org/Test',
    summary: 'free video local CLI agent workflow',
  });
  const first = rankTopics([repo], { history, now }).allTopics[0];
  const old = rankTopics([repo], { history, now: now + 120 * HOUR }).allTopics[0];
  assert.ok(first.scores.total - old.scores.total > 25);
  assert.ok(old.scores.total >= 34 && old.scores.total <= 41);
  assert.ok(old.badges.includes('COOLING'));
  const data = DEFAULT_SOURCES.flatMap((s) =>
    Array.from({ length: 6 }, (_, i) => item(s.id, s.id + i, { scores: {}, badges: [] })),
  );
  const { topRecommended } = diversify(data);
  assert.equal(topRecommended.length, 10);
  for (const t of topRecommended) {
    assert.ok(topRecommended.filter((x) => x.family === t.family).length <= 3);
    assert.ok(topRecommended.filter((x) => x.sourceId === t.sourceId).length <= 2);
  }
});

test('快照冷启动、基线后 NEW、RISING、复燃与过期清理', () => {
  const history = {};
  const first = rankTopics([{ ...kazik, rank: 9, publishedAt: new Date(now - 96 * HOUR).toISOString() }], {
    now,
    history,
  }).allTopics[0];
  assert.ok(!first.badges.includes('NEW'));
  const second = rankTopics([{ ...kazik, rank: 3 }, baidu, item('hn-front', 'new')], {
    now: now + HOUR,
    history,
  }).allTopics;
  const seen = second.find((t) => t.fingerprint === first.fingerprint);
  assert.ok(seen.badges.includes('RISING') && seen.scores.revived);
  assert.equal(seen.rankGain, 6);
  assert.ok(second.find((t) => t.title === 'new').badges.includes('NEW'));
  rankTopics([], { now: now + 74 * HOUR, history });
  assert.equal(history.ids[first.fingerprint].rankHistory.length, 0);
  rankTopics([], { now: now + 800 * HOUR, history });
  assert.equal(Object.keys(history.ids).length, 0);
});

test('不同选题的角度有区分度，包含实体、保留 Node.js、短帖不带外链且加权 ≤280', () => {
  const topics = rankTopics(
    Array.from({ length: 20 }, (_, i) =>
      item('hn-show', (i === 0 ? 'Node.js ' : 'Codex ') + i + ' https://example.org/' + i + '，' + '字'.repeat(200), {
        url: 'https://github.com/owner/repo' + i,
      }),
    ),
    { now },
  ).allTopics;
  assert.ok(new Set(topics.map((t) => t.angles.article)).size >= 18);
  for (const t of topics) {
    assert.ok(xWeightedLength(t.angles.short) <= 280);
    assert.equal(extractUrls(t.angles.short).length, 0);
    assert.equal(t.angleSuggestion, t.angles.article);
    assert.ok(t.angles.douyin && t.whyNow);
    assert.ok(t.entities.length >= 1, '每簇至少应有 1 个实体');
    assert.ok(
      t.entities.some((e) => t.angles.article.toLowerCase().includes(e.toLowerCase())),
      '长文角度应包含至少 1 个本簇实体: ' + t.angles.article,
    );
  }
  const nodeTopic = topics.find((t) => t.title.startsWith('Node.js '));
  assert.ok(nodeTopic.angles.douyin.includes('Node.js'));
});

test('Kazik 保护通道不误判摘要中的生成式或跨句用做', () => {
  const ranked = rankTopics(
    [
      item('zhihu-hot', '怎么看 Levent 把 1450 万行代码混淆，称 AI 能看懂？', {
        summary: '网友讨论用生成式模型测试混淆代码',
      }),
      item('ithome', 'Adobe 新增关闭生成式 AI 设置开关'),
      item('v2ex-latest', '一款本地视频去水印工具，好用，视频不上传，它能做批量处理'),
    ],
    { now },
  ).allTopics;
  for (const t of ranked) {
    assert.equal(t.scores.guard, false, '不应误触发保护通道: ' + t.title);
  }
});

test('URL、长 ID、RSS/Atom、采集器时间字段和覆盖检测', () => {
  assert.equal(canonicalize('https://www.example.com/A?utm_source=x&id=1#x'), 'https://example.com/A?id=1');
  assert.equal(identity('https://twitter.com/test/status/2133770464149623120?s=1').statusId, '2133770464149623120');
  assert.equal(identity('https://github.com/A/B/tree/main').repo, 'a/b');
  assert.equal(identity('https://huggingface.co/Org/Model/tree/main').hfId, 'Org/Model');
  assert.equal(canonicalize('javascript:alert(1)'), '');
  assert.equal(identity('https://huggingface.co/blog/nvidia/hello').hfId, undefined);
  assert.equal(
    clusterItems(
      ['one', 'two'].map((key) => item('aihot-all', key, { url: 'https://huggingface.co/blog/nvidia/' + key })),
    ).length,
    2,
  );
  const [rss] = parseFeed(
    '<rss><item><title><![CDATA[甲\n乙]]></title><link>https://a.com/</link><dc:date>2026-12-18</dc:date></item></rss>',
  );
  assert.equal(rss.title, '甲 乙');
  assert.ok(rss.publishedAt);
  const [atom] = parseFeed(
    '<feed><entry><title>hi</title><link rel="self" href="https://a.com/self"/><link href="https://a.com/alt" rel="alternate"/><updated>2026-12-18</updated></entry></feed>',
  );
  assert.equal(atom.url, 'https://a.com/alt');
  const [zhihu] = parseSource(
    source('zhihu-hot'),
    '{"data":[{"target":{"id":2116132578923233785,"url":"https://api.zhihu.com/questions/2116132578923233785","created":1797305322,"title":"AI"}}]}',
  );
  assert.equal(zhihu.externalId, '2116132578923233785');
  assert.ok(zhihu.publishedAt);
  assert.equal(
    parseSource(source('juejin-hot'), '{"data":[{"content":{"title":"AI","content_id":"123","ctime":0}}]}')[0]
      .publishedAt,
    null,
  );
  assert.ok(decodeURIComponent(sourceUrl(source('github-new-ai'), now)).includes('created:>=2026-12-11T10:00:00Z'));
  const r = rankTopics([item('hn-show', '工具', { url: 'https://github.com/O/R/tree/main' })], {
    now,
    posts: [{ sourceUrl: 'https://github.com/o/r' }],
  });
  assert.equal(r.allTopics[0].alreadyCovered, true);
});

test('并发单飞、手动投喂在网络刷新期间立即落盘、失败保留缓存和退避', async (t) => {
  const dir = temp(t);
  let count = 0,
    release,
    time = now;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const radar = createRadar({
    dir,
    clock: () => time,
    sources: [source('hn-front'), source('manual-inbox')],
    collect: async () => {
      count++;
      await wait;
      if (count > 1) throw new Error('offline');
      return { items: [item('hn-front', 'AI test')] };
    },
  });
  const first = radar.runTopicRadar();
  assert.equal(first, radar.runTopicRadar());
  const single = radar.runTopicRadar({ sourceIds: ['hn-front'] });
  assert.equal(single, first);
  time++;
  const manual = await radar.addManualTopic({ title: '手工输入' });
  assert.equal(manual.payload.allTopics.length, 1);
  assert.equal(count, 1);
  release();
  await Promise.all([first, single]);
  assert.equal(count, 1);
  assert.equal(radar.queryTopicsView().allTopics.length, 2);
  await radar.runTopicRadar({ onlyDue: true });
  assert.equal(count, 1);
  await radar.runTopicRadar({ force: true, sourceIds: ['hn-front'] });
  assert.equal(count, 2);
  assert.equal(radar.health()['hn-front'].failStreak, 1);
  assert.equal(radar.queryTopicsView().allTopics.length, 2);
  const fp = radar.queryTopicsView({ q: '手工' }).allTopics[0].fingerprint;
  await radar.applyTopicAction({ action: 'star', fingerprint: fp });
  assert.equal(radar.queryTopicsView({ tab: 'starred' }).allTopics.length, 1);
  await radar.applyTopicAction({ action: 'hide', fingerprint: fp });
  assert.equal(radar.queryTopicsView({ tab: 'starred' }).allTopics.length, 0);
  assert.equal(radar.queryTopicsView({ tab: 'starred', includeHidden: '1' }).allTopics.length, 1);
});

test('请求限流、体积、304、UA、X 授权边界与手动 URL 解析', async () => {
  let active = 0,
    max = 0;
  const collect = async (url, { headers }) => {
    max = Math.max(max, ++active);
    assert.equal(headers['User-Agent'], 'aihot-api/2.0.0 aihot-actor/x-creator-studio');
    assert.equal(headers['Accept-Encoding'], undefined);
    await delay(5);
    active--;
    return new Response('abcdef');
  };
  await Promise.all(Array.from({ length: 5 }, () => request('https://aihot.news/test', { fetchImpl: collect })));
  assert.equal(max, 2);
  await assert.rejects(request('https://aihot.news/test', { fetchImpl: collect, maxBytes: 2 }), /限制/);
  await assert.rejects(request('https://mobile.x.com/test', { fetchImpl: collect }), /禁止/);
  const result = await request('https://test.example', {
    etag: 'abc',
    lastModified: 'date',
    fetchImpl: async (_, opts) => {
      assert.equal(opts.headers['If-None-Match'], 'abc');
      assert.equal(opts.headers['If-Modified-Since'], 'date');
      return new Response(null, { status: 304 });
    },
  });
  assert.ok(result.notModified);
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return new Response(JSON.stringify({ html: '<p>示例</p>', full_name: 'Test/Repo' }));
  };
  assert.equal((await inspectManualTopicUrl('https://x.com/u/status/123', { fetchImpl })).title, '示例');
  await inspectManualTopicUrl('https://github.com/Test/Repo', { fetchImpl });
  assert.deepEqual(seen, [
    'https://publish.twitter.com/oembed?url=https%3A%2F%2Fx.com%2Fu%2Fstatus%2F123',
    'https://api.github.com/repos/test/repo',
  ]);
  assert.equal(
    (
      await inspectManualTopicUrl('https://example.org', {
        resolve: async () => [{ address: '8.8.8.8' }],
        fetchImpl: async () => new Response('<meta content="OG title" property="og:title">'),
      })
    ).title,
    'OG title',
  );
});

test('工作台 HTTP、SSE、304、投喂、收藏及关闭自动刷新', { timeout: 10000 }, async (t) => {
  const dir = temp(t);
  fs.writeFileSync(
    path.join(dir, 'sources.json'),
    JSON.stringify(Object.fromEntries(DEFAULT_SOURCES.map((s) => [s.id, { enabled: s.id === 'manual-inbox' }]))),
  );
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  const child = spawn(process.execPath, ['workbench/server.mjs'], {
    env: { ...process.env, PORT: String(port), TOPIC_RADAR_DIR: dir },
  });
  t.after(() => child.kill());
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  await once(child.stdout, 'data');
  const api = (route = '', body, headers = {}) =>
    fetch('http://127.0.0.1:' + port + '/api/topics' + route, {
      headers,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  await api('/action', { action: 'set-auto-refresh', autoRefresh: false });
  const stream = await api('/stream');
  const reader = stream.body.getReader();
  t.after(() => reader.cancel());
  const event = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await event(), /event: hello/);
  const result = await (await api('/manual', { title: 'AI本地测试' })).json();
  assert.ok(result.ok && result.payload.allTopics.length === 1);
  assert.match(await event(), /event: updated/);
  const response = await api();
  const data = await response.json();
  const conditional = await api('', null, { 'If-None-Match': response.headers.get('etag') });
  assert.equal(conditional.status, 304);
  assert.equal(await conditional.text(), '');
  assert.equal((await api('?since=' + data.version)).status, 304);
  await api('/action', { action: 'star', fingerprint: data.allTopics[0].fingerprint });
  assert.equal((await (await api('?tab=starred')).json()).allTopics.length, 1);
  const today = await (await fetch('http://127.0.0.1:' + port + '/api/today')).json();
  assert.equal(today.topTopics[0].fingerprint, data.allTopics[0].fingerprint);
  assert.ok(today.topTopics[0].starred && today.topTopics[0].whyNow);
  assert.equal((await (await api('/health')).json()).autoRefresh, false);
  assert.equal((await api('/refresh', { async: true })).status, 202);
  assert.equal((await api('/refresh', { sourceId: 'bad' })).status, 400);
});

test('同一事件增删证据后保持选中，精确覆盖仓库，单个产品名不判已写', () => {
  const history = {};
  const opts = { history, now, posts: [{ shortTitle: 'Claude 使用手册', sourceUrl: 'https://github.com/A/B' }] };
  const original = rankTopics([kazik], opts).allTopics[0];
  const merged = rankTopics([baidu, kazik], { ...opts, now: now + HOUR }).allTopics[0];
  assert.equal(original.fingerprint, merged.fingerprint);
  assert.equal(merged.fingerprint, rankTopics([baidu], { ...opts, now: now + 2 * HOUR }).allTopics[0].fingerprint);
  assert.equal(rankTopics([item('aihot-all', 'Claude 新功能')], opts).allTopics[0].alreadyCovered, false);
  assert.equal(
    rankTopics([item('hn-show', 'GitHub demo', { url: 'https://github.com/a/b/blob/main/demo.js' })], opts).allTopics[0]
      .alreadyCovered,
    true,
  );
});

test('TTL、失败回退、无变化 304、静音撤销以及标签筛选', async (t) => {
  const dir = temp(t);
  let time = now;
  let calls = 0;
  const radar = createRadar({
    dir,
    clock: () => time,
    sources: [source('hn-front')],
    fetchImpl: async (_, opts) => {
      calls++;
      if (calls === 1)
        return new Response(
          JSON.stringify({
            hits: [{ objectID: '66', title: 'OpenAI Codex CLI', created_at: new Date(now).toISOString(), points: 7 }],
          }),
          { headers: { etag: '"1"' } },
        );
      assert.equal(opts.headers['If-None-Match'], '"1"');
      if (calls === 2) return new Response(null, { status: 304 });
      return new Response('{"hits":[]}');
    },
  });
  const initial = await radar.runTopicRadar();
  assert.equal(initial.allTopics.length, 1);
  time += 16 * 60000;
  const unchanged = await radar.runTopicRadar({ onlyDue: true });
  assert.equal(unchanged.sourceStatus[0].lastChangedAt, initial.sourceStatus[0].lastChangedAt);
  assert.equal(unchanged.allTopics[0].fingerprint, initial.allTopics[0].fingerprint);
  assert.equal(radar.queryTopicsView({ tab: 'opensource' }).allTopics.length, 1);
  assert.equal(radar.queryTopicsView({ tab: 'cn-ai' }).allTopics.length, 0);
  for (const [action, data] of [
    ['mute-source', { sourceId: 'hn-front' }],
    ['mute-keyword', { keyword: 'codex' }],
  ]) {
    await radar.applyTopicAction({ action, ...data });
    assert.equal(radar.queryTopicsView().allTopics.length, 0);
    await radar.applyTopicAction({ action: 'un' + action, ...data });
    assert.equal(radar.queryTopicsView().allTopics.length, 1);
  }
  time += 7 * HOUR;
  const fail = await radar.runTopicRadar({ onlyDue: true });
  assert.equal(fail.sourceStatus[0].ok, false);
  assert.equal(fail.allTopics.length, 1);
  assert.equal(radar.queryTopicsView({ window: '6h' }).allTopics.length, 0);
  assert.equal(radar.queryTopicsView({ window: '24h' }).allTopics.length, 1);
});
