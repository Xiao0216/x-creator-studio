#!/usr/bin/env node
/**
 * 实时热点选题抓取与打分雷达
 * - 自动抓取多路高信噪比公开一手源（AI / 开源 / 泛科技 / 独立增长）
 * - 内置 @xiping_ai 推荐的 12 个创作者热点站快捷导航 + 人工链接收集箱
 * - 按 @Jinshen0716 账号人设（可本地手搓实测 × 信息差 × 热度）自动打分与生成切入角度
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TOPICS_DIR = path.join(ROOT, 'data', 'topics');

export const XIPING_SITES = [
  { name: 'AIHOT', url: 'https://aihot.news/', note: '卡兹克做的 AI 热点监控站，时间线干净', auto: false },
  { name: '今日热榜', url: 'https://tophub.today/', note: '国内全网热榜聚合（微信/微博/知乎/B站/GitHub）', auto: false },
  { name: 'NewsNow', url: 'https://newsnow.busiyi.world/', note: '开源全网热搜聚合（知乎/微博/B站/V2EX）', auto: false },
  { name: 'BlueV', url: 'https://bluev.fun/viral', note: 'X 平台热推监控 + 差异化切入角度生成打分', auto: false },
  { name: 'SoPilot', url: 'https://sopilot.net/zh/rank', note: '实时追踪 X 正在起爆的创作者/帖子/话题', auto: false },
  { name: 'XHunt', url: 'https://trends.xhunt.ai/zh/kol', note: '华语区/全球 KOL 热门对标', auto: false },
  { name: '推楼1号网', url: 'https://tl1.com/', note: '中文区热帖趋势 + AI 灵感拆解爆款底层需求', auto: false },
  { name: 'X榜单', url: 'https://xbangdan.com/', note: '中文区博主每日情报站（长文榜/黑马榜/赛道榜）', auto: false },
  { name: 'xfeed', url: 'https://xfeed.ai/', note: '1400+ AI 博主动态聚合，防信息过载', auto: false },
  { name: 'Google Trends', url: 'https://trends.google.com/trends/', note: '谷歌搜索量突然暴涨的话题', auto: false },
  { name: 'TikTok Creative Center', url: 'https://ads.tiktok.com/creative/creativeCenter', note: 'TikTok 正在爆的内容趋势', auto: false },
  { name: 'GitHub Trending', url: 'https://github.com/trending', note: '星标飙升、中文教程还少的项目（已接入自动抓取）', auto: true },
];

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchGitHubTrending() {
  const res = await fetchWithTimeout('https://github.com/trending?since=daily');
  const html = await res.text();
  const items = [];
  const articleRegex = /<article class="Box-row">([\s\S]*?)<\/article>/g;
  let m;
  while ((m = articleRegex.exec(html)) !== null && items.length < 15) {
    const block = m[1];
    const repoMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"/);
    if (!repoMatch) continue;
    const repo = repoMatch[1].trim();
    const descMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    const desc = descMatch ? decodeXmlEntities(descMatch[1]) : '';
    const starsTodayMatch = block.match(/([\d,]+)\s+stars today/i);
    const starsToday = starsTodayMatch ? Number(starsTodayMatch[1].replace(/,/g, '')) : 0;
    const langMatch = block.match(/itemprop="programmingLanguage">([^<]+)</);
    const lang = langMatch ? langMatch[1].trim() : '';
    items.push({
      source: 'GitHub Trending',
      categoryHint: 'ai-lab',
      title: `${repo}${lang ? ` [${lang}]` : ''}`,
      summary: desc || 'GitHub 今日飙升开源项目',
      url: `https://github.com/${repo}`,
      metricLabel: `${starsToday} stars today`,
      heatRaw: starsToday,
    });
  }
  return items;
}

async function fetchHackerNews() {
  const [topRes, showRes] = await Promise.all([
    fetchWithTimeout('https://hacker-news.firebaseio.com/v0/topstories.json'),
    fetchWithTimeout('https://hacker-news.firebaseio.com/v0/showstories.json'),
  ]);
  const topIds = (await topRes.json()).slice(0, 14);
  const showIds = (await showRes.json()).slice(0, 8);
  const uniqueIds = [...new Set([...showIds, ...topIds])].slice(0, 18);

  const stories = await Promise.all(
    uniqueIds.map(async (id) => {
      try {
        const r = await fetchWithTimeout(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {}, 8000);
        return await r.json();
      } catch {
        return null;
      }
    })
  );

  return stories
    .filter((s) => s && s.title && !s.dead && !s.deleted)
    .map((s) => ({
      source: s.title.startsWith('Show HN') ? 'Show HN' : 'Hacker News',
      categoryHint: s.title.startsWith('Show HN') ? 'ai-lab' : 'tech-review',
      title: s.title,
      summary: `${s.score || 0} 分 · ${s.descendants || 0} 条讨论`,
      url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
      discussionUrl: `https://news.ycombinator.com/item?id=${s.id}`,
      metricLabel: `${s.score || 0} pts / ${s.descendants || 0} comments`,
      heatRaw: (s.score || 0) + (s.descendants || 0) * 1.5,
    }));
}

async function fetchHuggingFacePapers() {
  const res = await fetchWithTimeout('https://huggingface.co/api/daily_papers');
  const data = await res.json();
  return (Array.isArray(data) ? data : []).slice(0, 10).map((entry) => {
    const p = entry.paper || entry;
    const upvotes = p.upvotes || entry.upvotes || 0;
    return {
      source: 'HuggingFace Daily',
      categoryHint: 'ai-lab',
      title: p.title || entry.title || 'Untitled Paper',
      summary: (p.summary || '').slice(0, 160).replace(/\s+/g, ' '),
      url: p.id ? `https://huggingface.co/papers/${p.id}` : 'https://huggingface.co/papers',
      metricLabel: `${upvotes} upvotes`,
      heatRaw: upvotes * 6,
    };
  });
}

async function fetchV2EXHot() {
  const res = await fetchWithTimeout('https://www.v2ex.com/api/topics/hot.json');
  const data = await res.json();
  return (Array.isArray(data) ? data : []).slice(0, 10).map((t) => ({
    source: 'V2EX Hot',
    categoryHint: 'tech-review',
    title: t.title,
    summary: `[${t.node?.title || '热议'}] ${(t.content || '').slice(0, 120).replace(/\s+/g, ' ')}`,
    url: t.url || `https://www.v2ex.com/t/${t.id}`,
    metricLabel: `${t.replies || 0} 回复`,
    heatRaw: (t.replies || 0) * 3,
  }));
}

async function fetchRssFeed(url, sourceName, categoryHint = 'tech-review', limit = 8) {
  const res = await fetchWithTimeout(url);
  const xml = await res.text();
  const items = [];
  const entryRegex = /<(?:item|entry)>([\s\S]*?)<\/(?:item|entry)>/g;
  let m;
  while ((m = entryRegex.exec(xml)) !== null && items.length < limit) {
    const block = m[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/);
    const linkHrefMatch = block.match(/<link[^>]*href="([^"]+)"/);
    const linkTagMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/);
    const summaryMatch = block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const link = linkHrefMatch ? linkHrefMatch[1] : linkTagMatch ? decodeXmlEntities(linkTagMatch[1]) : '';
    if (!title || !link) continue;
    items.push({
      source: sourceName,
      categoryHint,
      title,
      summary: summaryMatch ? decodeXmlEntities(summaryMatch[1]).slice(0, 160) : '',
      url: link,
      metricLabel: '一手更新',
      heatRaw: 120,
    });
  }
  return items;
}

function loadManualInbox() {
  const inboxPath = path.join(TOPICS_DIR, 'manual_inbox.json');
  if (!fs.existsSync(inboxPath)) return [];
  try {
    const list = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    return (Array.isArray(list) ? list : []).map((x) => ({
      source: x.source || '人工灵感库',
      categoryHint: x.category || 'ai-lab',
      title: x.title || x.url,
      summary: x.note || '来自 X 生态榜单/手动投喂',
      url: x.url || '',
      metricLabel: '手动加权',
      heatRaw: 350,
    }));
  } catch {
    return [];
  }
}

/**
 * Persona scoring for @Jinshen0716:
 * AI new models / CLI / Agent / Open Source hands-on + Broad tech & Indie growth
 */
function scoreTopic(item) {
  const text = `${item.title} ${item.summary}`.toLowerCase();

  const handsOnKeywords = [
    'agent', 'cli', 'mcp', 'skill', 'workflow', 'local', 'open source', 'opensource',
    'github', 'codex', 'claude', 'gemini', 'gpt', 'llm', 'prompt', 'benchmark',
    'rust', 'typescript', 'browser', 'automation', 'playwright', 'docker', 'api',
    'blender', 'video', 'image', 'shader', 'canvas', 'frontend', 'react', 'next',
    '手搓', '开源', '工作流', '实测', '提示词', '前端', '脚本', '自动化',
  ];
  const growthKeywords = [
    'growth', 'creator', 'indie', 'saas', 'monetize', 'viral', 'newsletter', 'seo',
    'x ', 'twitter', 'distribution', 'marketing', 'launch', 'solo', 'revenue', 'mrr',
    '涨粉', '流量', '独立开发', '变现', '爆款', '增长', '方法论', '出海', '复盘',
  ];

  let handsOnHits = 0;
  for (const kw of handsOnKeywords) if (text.includes(kw)) handsOnHits++;

  let growthHits = 0;
  for (const kw of growthKeywords) if (text.includes(kw)) growthHits++;

  const handsOnScore = Math.min(40, (item.source === 'GitHub Trending' || item.source === 'Show HN' ? 18 : 8) + handsOnHits * 7);
  const heatScore = Math.min(35, Math.round(Math.log10((item.heatRaw || 10) + 10) * 12));
  const nicheFitScore = Math.min(25, 8 + Math.min(handsOnHits, 3) * 4 + Math.min(growthHits, 3) * 5);
  const totalScore = Math.min(100, handsOnScore + heatScore + nicheFitScore);

  let category = item.categoryHint || 'tech-review';
  if (growthHits >= 2 && growthHits > handsOnHits) category = 'growth';
  else if (handsOnHits >= 2 || item.source === 'GitHub Trending') category = 'ai-lab';

  let angleSuggestion = '深挖底层逻辑 + 拆出可复用的实操清单与踩坑点';
  if (category === 'ai-lab') {
    angleSuggestion = '本地真机从零跑通（记录耗时/报错/前后对比图），附完整一键配置与 Prompt';
  } else if (category === 'growth') {
    angleSuggestion = '拆解核心增长杠杆，对照自己 90 天公开实验的真实数据验证是否有效';
  } else {
    angleSuggestion = '跳过公关通稿，从 3 年前端/独立折腾者视角实测它到底能不能直接提效';
  }

  return {
    ...item,
    category,
    scores: {
      total: totalScore,
      handsOn: handsOnScore,
      heat: heatScore,
      nicheFit: nicheFitScore,
    },
    angleSuggestion,
  };
}

export async function runTopicRadar() {
  fs.mkdirSync(TOPICS_DIR, { recursive: true });

  const collectors = [
    { name: 'GitHub Trending', fn: fetchGitHubTrending },
    { name: 'Hacker News / Show HN', fn: fetchHackerNews },
    { name: 'HuggingFace Daily', fn: fetchHuggingFacePapers },
    { name: 'V2EX Hot', fn: fetchV2EXHot },
    { name: 'Product Hunt RSS', fn: () => fetchRssFeed('https://www.producthunt.com/feed', 'Product Hunt', 'growth', 8) },
    { name: 'Simon Willison AI Blog', fn: () => fetchRssFeed('https://simonwillison.net/atom/everything/', 'Simon Willison', 'ai-lab', 6) },
    { name: 'TechCrunch AI', fn: () => fetchRssFeed('https://techcrunch.com/category/artificial-intelligence/feed/', 'TechCrunch AI', 'tech-review', 6) },
  ];

  const sourceStatus = [];
  let allItems = [...loadManualInbox()];

  const results = await Promise.allSettled(collectors.map((c) => c.fn()));
  results.forEach((res, idx) => {
    const name = collectors[idx].name;
    if (res.status === 'fulfilled') {
      sourceStatus.push({ name, ok: true, count: res.value.length });
      allItems.push(...res.value);
    } else {
      sourceStatus.push({ name, ok: false, count: 0, error: res.reason?.message || String(res.reason) });
    }
  });

  // Deduplicate by URL/title and filter NSFW/irrelevant items
  const blockedPattern = /\b(hentai|nsfw|porn|xxx|jav|av女优|成人|博彩|赌博|棋牌)\b/i;
  const seen = new Set();
  const deduped = [];
  for (const item of allItems) {
    if (blockedPattern.test(`${item.title} ${item.summary}`)) continue;
    const key = (item.url || item.title).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(scoreTopic(item));
  }

  deduped.sort((a, b) => b.scores.total - a.scores.total);

  const payload = {
    fetchedAt: new Date().toISOString(),
    sourceStatus,
    topRecommended: deduped.slice(0, 10),
    allTopics: deduped,
    xipingSites: XIPING_SITES,
  };

  fs.writeFileSync(path.join(TOPICS_DIR, 'latest.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');

  const mdLines = [
    `# 今日热点选题雷达（${new Date().toLocaleString('zh-CN', { hour12: false })}）`,
    '',
    '## 抓取信源状态',
    ...sourceStatus.map((s) => `- ${s.ok ? '✅' : '⚠️'} **${s.name}**：${s.ok ? `${s.count} 条` : `跳过 (${s.error})`}`),
    '',
    '## Top 10 推荐实测选题（按可实测度 × 热度 × 人设契合度排序）',
    '',
    ...payload.topRecommended.map(
      (t, idx) =>
        `### ${idx + 1}. [${t.scores.total}分] ${t.title}\n- **来源**：${t.source}（${t.metricLabel}） | **分类**：\`${t.category}\`\n- **链接**：${t.url}\n- **摘要**：${t.summary || '无'}\n- **建议切入角度**：${t.angleSuggestion}\n`
    ),
    '## @xiping_ai 推荐 12 大热点站快捷入口（人工补灵感 / 查 X 爆款）',
    ...XIPING_SITES.map((s, idx) => `${idx + 1}. **${s.name}** — ${s.url}（${s.note}）`),
    '',
  ];
  fs.writeFileSync(path.join(TOPICS_DIR, 'latest.md'), mdLines.join('\n'), 'utf8');

  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runTopicRadar()
    .then((payload) => {
      console.log(`✅ 选题雷达更新完成，共汇总 ${payload.allTopics.length} 条去重选题。`);
      console.log('--- 信源状态 ---');
      for (const s of payload.sourceStatus) {
        console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}: ${s.ok ? `${s.count} 条` : s.error}`);
      }
      console.log('\n--- Top 5 推荐选题 ---');
      payload.topRecommended.slice(0, 5).forEach((t, i) => {
        console.log(`  ${i + 1}. [${t.scores.total}分][${t.source}] ${t.title}`);
        console.log(`     角度: ${t.angleSuggestion}`);
        console.log(`     链接: ${t.url}`);
      });
      console.log(`\n📄 完整报告已保存至: data/topics/latest.md`);
    })
    .catch((err) => {
      console.error('❌ 选题抓取失败:', err);
      process.exit(1);
    });
}
