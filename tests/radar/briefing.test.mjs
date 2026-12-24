import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enrichTopicEvidence, generateTopicBriefing, readLatestBriefing } from '../../scripts/radar/briefing.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'radar-briefing-test-'));
}

test('enrichTopicEvidence fetches HN comments and GitHub README cleanly offline', async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('hacker-news.firebaseio.com/v0/item/51001.json')) {
      return new Response(JSON.stringify({ id: 51001, score: 240, descendants: 42, kids: [51002, 51003] }), { status: 200 });
    }
    if (s.includes('hacker-news.firebaseio.com/v0/item/51002.json')) {
      return new Response(
        JSON.stringify({ id: 51002, by: 'alice', text: '<p>Ran this locally on M2 and rendered 1080p in 12s, huge savings.</p>' }),
        { status: 200 }
      );
    }
    if (s.includes('hacker-news.firebaseio.com/v0/item/51003.json')) {
      return new Response(JSON.stringify({ id: 51003, by: 'bob', deleted: true }), { status: 200 });
    }
    if (s.includes('api.github.com/repos/acme/demo-video')) {
      return new Response(
        JSON.stringify({ stargazers_count: 3400, language: 'Python', default_branch: 'main', description: 'Free local launch video studio' }),
        { status: 200 }
      );
    }
    if (s.includes('raw.githubusercontent.com/acme/demo-video/main/README.md')) {
      return new Response('# Demo Video\nRender free 60fps product launch videos locally.', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const topic = {
    fingerprint: 'fp-hn-gh-1',
    title: 'Show HN: Demo Video free local renderer',
    url: 'https://github.com/acme/demo-video',
    members: [
      { sourceId: 'hn-show', externalId: '51001', url: 'https://news.ycombinator.com/item?id=51001' },
      { sourceId: 'github-trending', repo: 'acme/demo-video', url: 'https://github.com/acme/demo-video' },
    ],
  };

  const ev = await enrichTopicEvidence(topic, { fetchImpl: mockFetch, noDiskCache: true });
  assert.equal(ev.github.stars, 3400);
  assert.match(ev.github.readmeSnippet, /60fps product launch videos/i);
  assert.equal(ev.hn.points, 240);
  assert.equal(ev.communityComments.length, 1);
  assert.equal(ev.communityComments[0].author, 'alice');
  assert.equal(ev.hasCommunityDiscussion, true);
});

test('generateTopicBriefing runs AI scoring, filters hype news, and writes archive files', async () => {
  const dir = makeTmpDir();
  try {
    const topics = [
      {
        fingerprint: 'fp-tool',
        title: '开源免费视频发布片工具 Cinetic',
        url: 'https://github.com/acme/cinetic',
        source: 'GitHub Trending',
        scores: { total: 82 },
        summary: '本地免费生成 60 帧产品发布片',
        members: [{ sourceId: 'hn-show', externalId: '60001', url: 'https://news.ycombinator.com/item?id=60001' }],
      },
      {
        fingerprint: 'fp-hype',
        title: '某公司宣布完成 2 亿美元融资估值飙升',
        url: 'https://example.com/funding',
        source: '快讯',
        scores: { total: 68 },
        summary: '融资新闻，无可用产品',
        members: [],
      },
    ];

    const mockFetch = async (url) => {
      if (String(url).includes('60001')) {
        return new Response(JSON.stringify({ id: 60001, score: 120, descendants: 8, kids: [60002] }), { status: 200 });
      }
      if (String(url).includes('60002')) {
        return new Response(JSON.stringify({ id: 60002, by: 'dev1', text: 'Works great on Mac, zero API fees!' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const mockLlm = async () =>
      JSON.stringify({
        editorNote: '今日优先做可本地出片的 Cinetic，过滤掉纯融资快讯。',
        items: [
          {
            fingerprint: 'fp-tool',
            aiScore: 9.2,
            tier: 'must_do',
            canBuildRealOutput: true,
            sampleIdea: '亲手导出 18 秒 60 帧商业发布片',
            moneyAngle: '省下 3000-8000 元外包费，还能接 800-3500 元商单',
            summary: '开源工具支持本地 0 元渲染产品发布片。',
            whyNow: '刚上热门榜，中文区实测少。',
            contentAngle: '可做角度：真机跑出 18 秒成片并测改色耗时。',
            communityDiscussion: 'HN 网友反馈 Mac 本机流畅，零抽卡费。',
            skipReason: '',
            tags: ['开源视频', '降本', '接单'],
          },
          {
            fingerprint: 'fp-hype',
            aiScore: 3.0,
            tier: 'skip',
            canBuildRealOutput: false,
            sampleIdea: '无可用成品',
            moneyAngle: '对普通创作者无直接省赚落点',
            summary: '纯融资公告，暂无公测工具。',
            whyNow: '不建议跟进。',
            contentAngle: '可做角度：跳过。',
            communityDiscussion: '编造评论应被忽略',
            skipReason: '纯融资快讯，拿不出真实成品',
            tags: ['融资'],
          },
        ],
      });

    const res = await generateTopicBriefing({
      topicsDir: dir,
      topics,
      limit: 5,
      useAi: true,
      noDiskCache: true,
      fetchImpl: mockFetch,
      llmRunner: mockLlm,
    });

    assert.equal(res.mode, 'ai');
    assert.equal(res.counts.must_do, 1);
    assert.equal(res.counts.skip, 1);
    assert.equal(res.items[0].fingerprint, 'fp-tool');
    assert.equal(res.items[0].communityDiscussion, 'HN 网友反馈 Mac 本机流畅，零抽卡费。');
    // Crucial truthfulness guard: item with no upstream comments MUST have empty communityDiscussion!
    assert.equal(res.items[1].communityDiscussion, '');

    const { latest, archiveDates } = readLatestBriefing(dir);
    assert.ok(latest);
    assert.equal(archiveDates.length, 1);
    assert.ok(fs.existsSync(path.join(dir, 'briefings', `${res.date}.md`)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generateTopicBriefing degrades gracefully to rule fallback when AI fails', async () => {
  const dir = makeTmpDir();
  try {
    const res = await generateTopicBriefing({
      topicsDir: dir,
      topics: [
        {
          fingerprint: 'fp-fallback-1',
          title: '开源免费本地配音工具 VoiceStudio',
          url: 'https://example.com/vs',
          source: 'GitHub Trending',
          scores: { total: 80 },
          members: [],
        },
      ],
      useAi: true,
      noDiskCache: true,
      fetchImpl: async () => new Response('', { status: 404 }),
      llmRunner: async () => {
        throw new Error('simulated timeout');
      },
    });
    assert.equal(res.mode, 'fallback');
    assert.match(res.warning, /simulated timeout/);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].deliverableCheck.canBuildRealOutput, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
