import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FX_USER_AGENT,
  clearFxCache,
  extractArticleText,
  fetchProfileArticlesV2,
  fetchProfileStatusesV2,
  fetchProfileV2,
  fetchStatusV2,
  fetchThreadV2,
  fetchTrendsV2,
  parseXUrl,
} from '../scripts/lib/fxtwitter.mjs';
import { inspectReferenceUrl } from '../scripts/audit_post.mjs';

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function makeTempCacheDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fxtwitter-test-'));
}

test('FX_USER_AGENT is custom HushAI-Studio/2.0 and never Mozilla/5.0', () => {
  assert.equal(FX_USER_AGENT, 'HushAI-Studio/2.0');
  assert.equal(/mozilla\/5\.0/i.test(FX_USER_AGENT), false);
});

test('parseXUrl handles x.com, twitter.com, status, article, /i/status, and strips query params', () => {
  assert.deepEqual(
    parseXUrl('https://x.com/Jinshen0716/status/2135762638516937072?s=20&t=abc'),
    { handle: 'Jinshen0716', statusId: '2135762638516937072' }
  );
  assert.deepEqual(
    parseXUrl('https://twitter.com/voidJan/status/2135702888450052593/photo/1?ref=home'),
    { handle: 'voidJan', statusId: '2135702888450052593' }
  );
  assert.deepEqual(
    parseXUrl('https://mobile.x.com/i/status/1234567890123456789'),
    { handle: 'i', statusId: '1234567890123456789' }
  );
  assert.deepEqual(
    parseXUrl('https://x.com/i/article/2135761275770855424?utm=1'),
    { handle: 'i', statusId: '2135761275770855424' }
  );
  assert.deepEqual(
    parseXUrl('https://x.com/Jinshen0716/article/2135761275770855424'),
    { handle: 'Jinshen0716', statusId: '2135761275770855424' }
  );
  assert.deepEqual(
    parseXUrl('https://x.com/i/web/status/999888777'),
    { handle: 'i', statusId: '999888777' }
  );
  assert.equal(parseXUrl('https://github.com/owner/repo'), null);
  assert.equal(parseXUrl('https://x.com/Jinshen0716'), null);
  assert.equal(parseXUrl(''), null);
});

test('fetchStatusV2 sends custom UA, normalizes regular status, metrics, and bookmarkLikeRatio', async () => {
  clearFxCache();
  let seenUrl = '';
  let seenHeaders = null;

  const mockFetch = async (url, init) => {
    seenUrl = url;
    seenHeaders = init.headers;
    return makeJsonResponse({
      code: 200,
      status: {
        id: '2135702888450052593',
        url: 'https://x.com/voidJan/status/2135702888450052593',
        text: 'Hello FxTwitter v2',
        raw_text: { text: 'Hello FxTwitter v2 https://t.co/xyz' },
        author: {
          screen_name: 'voidJan',
          name: 'Jan',
          avatar_url: 'https://pbs.twimg.com/a.jpg',
          followers: 15645,
          following: 7617,
          statuses: 13493,
        },
        views: 354799,
        likes: 1000,
        bookmarks: 1850,
        replies: 167,
        reposts: 277,
        quotes: 46,
        created_at: 'Wed Dec 23 11:43:42 +0000 2026',
        replying_to: null,
        media: { photos: [{ url: 'https://pbs.twimg.com/media/1.jpg' }] },
      },
    });
  };

  const res = await fetchStatusV2('2135702888450052593', {
    fetchImpl: mockFetch,
    noDiskCache: true,
    minIntervalMs: 0,
  });

  assert.equal(seenUrl, 'https://api.fxtwitter.com/2/status/2135702888450052593');
  assert.equal(seenHeaders['User-Agent'], FX_USER_AGENT);
  assert.equal(res.ok, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.cached, false);
  assert.equal(res.status.id, '2135702888450052593');
  assert.equal(res.status.text, 'Hello FxTwitter v2');
  assert.equal(res.status.rawText, 'Hello FxTwitter v2 https://t.co/xyz');
  assert.equal(res.status.isArticle, false);
  assert.equal(res.status.author.screenName, 'voidJan');
  assert.equal(res.status.author.tweets, 13493);
  assert.equal(res.status.views, 354799);
  assert.equal(res.status.likes, 1000);
  assert.equal(res.status.bookmarks, 1850);
  assert.equal(res.status.reposts, 277);
  assert.equal(res.status.bookmarkLikeRatio, 1.85);
});

test('fetchStatusV2 extracts full X Article blocks, atomic MARKDOWN code blocks, and quoted X Article', async () => {
  clearFxCache();
  const mockArticle = {
    id: '2135761275770855424',
    title: 'Day 15/90：本地 0 元做出 18 秒 60 帧发布片',
    preview_text: '预览摘要文本',
    content: {
      blocks: [
        { type: 'header-one', text: '一、成品结果' },
        { type: 'unstyled', text: '第一段正文内容。' },
        { type: 'unordered-list-item', text: '要点 A' },
        { type: 'unordered-list-item', text: '要点 B' },
        { type: 'ordered-list-item', text: '步骤 1' },
        { type: 'ordered-list-item', text: '步骤 2' },
        { type: 'atomic', text: '', entityRanges: [{ key: 5, offset: 0, length: 1 }] },
        { type: 'atomic', text: '', entityRanges: [{ key: 1, offset: 0, length: 1 }] },
      ],
      entityMap: [
        { key: '1', value: { type: 'MEDIA', data: { mediaItems: [] } } },
        { key: '5', value: { type: 'MARKDOWN', data: { markdown: '```bash\ngit clone https://github.com/Leonxlnx/cinetic.git\n```' } } },
      ],
    },
  };

  const mockFetch = async () =>
    makeJsonResponse({
      code: 200,
      status: {
        id: '2135762899260117181',
        url: 'https://x.com/Jinshen0716/status/2135762899260117181',
        text: '这是引用推文的正文点评',
        author: { screen_name: 'Jinshen0716', name: 'Hush-Ai', followers: 1122, following: 815, statuses: 1771 },
        views: 900,
        likes: 20,
        bookmarks: 15,
        reposts: 3,
        replies: 2,
        quotes: 1,
        quote: {
          id: '2135762638516937072',
          url: 'https://x.com/Jinshen0716/status/2135762638516937072',
          text: 'https://x.com/i/article/2135761275770855424',
          raw_text: { text: 'https://t.co/piol3kYzk5' },
          author: { screen_name: 'Jinshen0716', name: 'Hush-Ai', followers: 1122, following: 815, statuses: 1771 },
          views: 458,
          likes: 1,
          bookmarks: 0,
          article: mockArticle,
        },
      },
    });

  const res = await fetchStatusV2('https://x.com/Jinshen0716/status/2135762899260117181', {
    fetchImpl: mockFetch,
    noDiskCache: true,
    minIntervalMs: 0,
  });

  assert.equal(res.ok, true);
  assert.equal(res.status.isArticle, false);
  assert.equal(res.status.text, '这是引用推文的正文点评');
  assert.ok(res.status.quote);
  assert.equal(res.status.quote.isArticle, true);
  assert.equal(res.status.quote.articleTitle, 'Day 15/90：本地 0 元做出 18 秒 60 帧发布片');
  assert.match(res.status.quote.articleText, /# 一、成品结果/);
  assert.match(res.status.quote.articleText, /- 要点 A\n- 要点 B/);
  assert.match(res.status.quote.articleText, /1\. 步骤 1\n2\. 步骤 2/);
  assert.match(res.status.quote.articleText, /git clone https:\/\/github\.com\/Leonxlnx\/cinetic\.git/);
  assert.equal(res.status.quote.rawText, 'https://t.co/piol3kYzk5');
  assert.match(res.status.quote.text, /Day 15\/90/);

  // Preview fallback when blocks are empty (e.g. profile articles list)
  assert.equal(
    extractArticleText({ title: 'T', preview_text: '仅预览摘要', content: { blocks: [] } }),
    '仅预览摘要'
  );
});

test('fetchThreadV2 normalizes full thread and joins fullText', async () => {
  clearFxCache();
  const mockFetch = async (url) => {
    assert.equal(url, 'https://api.fxtwitter.com/2/thread/1001');
    return makeJsonResponse({
      code: 200,
      author: { screen_name: 'voidJan', name: 'Jan', followers: 15000, following: 500, statuses: 1000 },
      status: { id: '1001', text: 'Part 1', author: { screen_name: 'voidJan', name: 'Jan' }, likes: 10, bookmarks: 20, views: 500 },
      thread: [
        { id: '1001', text: 'Part 1', author: { screen_name: 'voidJan', name: 'Jan' }, likes: 10, bookmarks: 20, views: 500 },
        { id: '1002', text: 'Part 2 follow-up', author: { screen_name: 'voidJan', name: 'Jan' }, likes: 5, bookmarks: 8, views: 200 },
      ],
    });
  };

  const res = await fetchThreadV2('1001', { fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 0 });
  assert.equal(res.ok, true);
  assert.equal(res.thread.length, 2);
  assert.equal(res.fullText, 'Part 1\n\nPart 2 follow-up');
  assert.equal(res.author.screenName, 'voidJan');
  assert.equal(res.status.bookmarkLikeRatio, 2);
});

test('fetchProfileV2, fetchProfileStatusesV2, fetchProfileArticlesV2, and fetchTrendsV2 normalize properly', async () => {
  clearFxCache();
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(url);
    if (url.endsWith('/2/profile/Jinshen0716')) {
      return makeJsonResponse({
        code: 200,
        user: {
          screen_name: 'Jinshen0716',
          name: 'Hush-Ai',
          description: 'Bio line',
          avatar_url: 'https://pbs.twimg.com/avatar.jpg',
          banner_url: 'https://pbs.twimg.com/banner.jpg',
          followers: 1122,
          following: 815,
          statuses: 1771,
          likes: 1790,
          joined: 'Sat Nov 15 03:19:48 +0000 2025',
          website: { url: 'https://hushai.dev' },
          location: '三亚',
        },
      });
    }
    if (url.includes('/2/profile/Jinshen0716/statuses')) {
      return makeJsonResponse({
        code: 200,
        results: [
          { id: '1', text: 's1', author: { screen_name: 'Jinshen0716' }, likes: 2, bookmarks: 1, views: 100 },
          { id: '2', text: 's2', author: { screen_name: 'Jinshen0716' }, likes: 4, bookmarks: 2, views: 200 },
          { id: '3', text: 's3', author: { screen_name: 'Jinshen0716' }, likes: 6, bookmarks: 3, views: 300 },
        ],
        cursor: { top: 'TOP1', bottom: 'BOT1' },
      });
    }
    if (url.includes('/2/profile/Jinshen0716/articles')) {
      return makeJsonResponse({
        code: 200,
        results: [
          {
            id: '2135762638516937072',
            text: 'https://x.com/i/article/2135761275770855424',
            author: { screen_name: 'Jinshen0716' },
            views: 458,
            likes: 1,
            bookmarks: 0,
            article: { id: '2135761275770855424', title: 'Article One', preview_text: 'Preview body', content: { blocks: [] } },
          },
        ],
        cursor: { top: 'ATOP', bottom: 'ABOT' },
      });
    }
    if (url.endsWith('/2/trends')) {
      return makeJsonResponse({
        code: 200,
        trends: [
          { name: 'AI Agents', context: 'Technology · Trending', tweet_count: 12400 },
          { name: 'OpenSource', query: 'OpenSource AI', domainContext: 'Tech' },
        ],
      });
    }
    return makeJsonResponse({ message: 'Not found' }, 404);
  };

  const prof = await fetchProfileV2('@Jinshen0716', { fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 0 });
  assert.equal(prof.ok, true);
  assert.equal(prof.user.screenName, 'Jinshen0716');
  assert.equal(prof.user.tweets, 1771);
  assert.equal(prof.user.website, 'https://hushai.dev');

  const stList = await fetchProfileStatusesV2('Jinshen0716', {
    cursor: 'CUR0',
    limit: 2,
    fetchImpl: mockFetch,
    noDiskCache: true,
    minIntervalMs: 0,
  });
  assert.equal(stList.ok, true);
  assert.equal(stList.results.length, 2);
  assert.deepEqual(stList.cursor, { top: 'TOP1', bottom: 'BOT1' });
  assert.match(seenUrls[1], /cursor=CUR0/);
  assert.match(seenUrls[1], /count=2/);

  const artList = await fetchProfileArticlesV2('Jinshen0716', { fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 0 });
  assert.equal(artList.ok, true);
  assert.equal(artList.results.length, 1);
  assert.equal(artList.results[0].isArticle, true);
  assert.equal(artList.results[0].articleTitle, 'Article One');
  assert.equal(artList.results[0].articleText, 'Preview body');

  const tr = await fetchTrendsV2({ fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 0 });
  assert.equal(tr.ok, true);
  assert.equal(tr.trends.length, 2);
  assert.deepEqual(tr.trends[0], {
    name: 'AI Agents',
    query: 'AI Agents',
    domainContext: 'Technology · Trending',
    tweetCount: 12400,
    url: 'https://x.com/search?q=AI%20Agents',
  });
  assert.equal(tr.trends[1].query, 'OpenSource AI');
  assert.equal(tr.trends[1].tweetCount, null);
});

test('in-memory cache, disk cache, force refresh, and throttle behave correctly', async () => {
  const cacheDir = makeTempCacheDir();
  clearFxCache();
  let calls = 0;

  const mockFetch = async () => {
    calls += 1;
    return makeJsonResponse({
      code: 200,
      status: { id: '555', text: `call-${calls}`, author: { screen_name: 'tester' }, likes: calls },
    });
  };

  try {
    // 1. Cold fetch -> network hit #1
    const r1 = await fetchStatusV2('555', { fetchImpl: mockFetch, cacheDir, minIntervalMs: 0 });
    assert.equal(r1.ok, true);
    assert.equal(r1.cached, false);
    assert.equal(calls, 1);

    // 2. Warm memory cache -> no network hit
    const r2 = await fetchStatusV2('555', { fetchImpl: mockFetch, cacheDir, minIntervalMs: 0 });
    assert.equal(r2.ok, true);
    assert.equal(r2.cached, true);
    assert.equal(r2.status.text, 'call-1');
    assert.equal(calls, 1);

    // 3. Clear memory cache only -> disk cache hit!
    clearFxCache();
    const r3 = await fetchStatusV2('555', { fetchImpl: mockFetch, cacheDir, minIntervalMs: 0 });
    assert.equal(r3.ok, true);
    assert.equal(r3.cached, true);
    assert.equal(r3.status.text, 'call-1');
    assert.equal(calls, 1);

    // 4. force: true bypasses cache -> network hit #2
    const r4 = await fetchStatusV2('555', { fetchImpl: mockFetch, cacheDir, force: true, minIntervalMs: 0 });
    assert.equal(r4.ok, true);
    assert.equal(r4.cached, false);
    assert.equal(r4.status.text, 'call-2');
    assert.equal(calls, 2);

    // 5. Throttle spaces consecutive live requests
    clearFxCache();
    const t0 = Date.now();
    await fetchStatusV2('701', { fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 40 });
    await fetchStatusV2('702', { fetchImpl: mockFetch, noDiskCache: true, minIntervalMs: 40 });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 35, `Expected throttle >= 35ms, got ${elapsed}ms`);
  } finally {
    clearFxCache({ disk: true, cacheDir });
  }
});

test('gracefully returns { ok: false, error } on 4xx, 5xx, timeout, and network error without throwing', async () => {
  clearFxCache();

  const r404 = await fetchStatusV2('999', {
    fetchImpl: async () => makeJsonResponse({ code: 404, message: 'NOT_FOUND' }, 404),
    noDiskCache: true,
    minIntervalMs: 0,
  });
  assert.equal(r404.ok, false);
  assert.equal(r404.statusCode, 404);
  assert.match(r404.error, /404/);

  const r500 = await fetchProfileStatusesV2('Jinshen0716', {
    fetchImpl: async () => makeJsonResponse({ code: 500, results: [], cursor: { top: null, bottom: null } }, 500),
    noDiskCache: true,
    minIntervalMs: 0,
  });
  assert.equal(r500.ok, false);
  assert.equal(r500.statusCode, 500);
  assert.deepEqual(r500.results, []);
  assert.equal(r500.cursor, null);

  const rTimeout = await fetchTrendsV2({
    timeoutMs: 30,
    noDiskCache: true,
    minIntervalMs: 0,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('The operation was aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
  });
  assert.equal(rTimeout.ok, false);
  assert.match(rTimeout.error, /timed out/i);

  const rNet = await fetchProfileV2('Jinshen0716', {
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
    noDiskCache: true,
    minIntervalMs: 0,
  });
  assert.equal(rNet.ok, false);
  assert.match(rNet.error, /ECONNRESET/);
});

test('audit_post.inspectReferenceUrl uses FxTwitter v2 thread/status & enriches article + quote + metrics', async () => {
  clearFxCache();
  const mockFetch = async (url) => {
    if (url.includes('/2/thread/2135762899260117181')) {
      return makeJsonResponse({
        code: 200,
        status: {
          id: '2135762899260117181',
          url: 'https://x.com/Jinshen0716/status/2135762899260117181',
          text: '主推总结：本地 0 元跑通',
          author: { screen_name: 'Jinshen0716', name: 'Hush-Ai' },
          views: 1200,
          likes: 50,
          reposts: 12,
          bookmarks: 80,
          replies: 9,
          quotes: 4,
          quote: {
            id: '2135762638516937072',
            text: 'https://x.com/i/article/2135761275770855424',
            author: { screen_name: 'Jinshen0716', name: 'Hush-Ai' },
            article: {
              id: '2135761275770855424',
              title: '引用长文标题',
              content: {
                blocks: [{ type: 'unstyled', text: '开源仓库 https://github.com/Leonxlnx/cinetic' }],
              },
            },
          },
        },
        thread: [
          {
            id: '2135762899260117181',
            text: '主推总结：本地 0 元跑通',
            author: { screen_name: 'Jinshen0716', name: 'Hush-Ai' },
          },
          {
            id: '2135762899260117182',
            text: '补充 2 楼：完整踩坑步骤',
            author: { screen_name: 'Jinshen0716', name: 'Hush-Ai' },
          },
        ],
      });
    }
    return makeJsonResponse({}, 404);
  };

  const info = await inspectReferenceUrl('https://x.com/Jinshen0716/status/2135762899260117181', {
    fetchImpl: mockFetch,
    noDiskCache: true,
    minIntervalMs: 0,
    skipGithub: true,
  });

  assert.equal(info.type, 'x-status');
  assert.equal(info.author, '@Jinshen0716');
  assert.equal(info.threadCount, 2);
  assert.match(info.text, /补充 2 楼/);
  assert.equal(info.metrics.views, 1200);
  assert.equal(info.metrics.likes, 50);
  assert.equal(info.metrics.bookmarks, 80);
  assert.equal(info.metrics.retweets, 12);
  assert.equal(info.metrics.reposts, 12);
  assert.equal(info.quote.isArticle, true);
  assert.equal(info.quote.articleTitle, '引用长文标题');
  assert.match(info.quote.articleText, /Leonxlnx\/cinetic/);
});
