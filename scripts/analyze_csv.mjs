#!/usr/bin/env node
/**
 * X Analytics 官方导出 CSV 合规分析器
 * - 100% 离线解析官方导出 CSV，零爬虫、零 Cookie、零封号风险
 * - 自动关联 posts/[day]/meta.json（选题分类、钩子类型、发布时段）
 * - 核心关注：曝光、互动率、书签率（X长文核心权重）、转粉率
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANALYTICS_DIR = path.join(ROOT, 'data', 'analytics');
const POSTS_DIR = path.join(ROOT, 'posts');

function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (cols[idx] ?? '').trim();
    });
    return obj;
  });
}

function pickField(obj, candidates) {
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    const exact = keys.find((k) => k.toLowerCase() === cand.toLowerCase());
    if (exact && obj[exact] !== undefined && obj[exact] !== '') return obj[exact];
  }
  for (const cand of candidates) {
    const partial = keys.find((k) => k.toLowerCase().includes(cand.toLowerCase()));
    if (partial && obj[partial] !== undefined && obj[partial] !== '') return obj[partial];
  }
  return '';
}

function toNum(v) {
  if (!v) return 0;
  const n = Number(String(v).replace(/,/g, '').replace(/%/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function loadLocalPostMetas() {
  if (!fs.existsSync(POSTS_DIR)) return [];
  const dirs = fs.readdirSync(POSTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const metas = [];
  for (const d of dirs) {
    const metaPath = path.join(POSTS_DIR, d.name, 'meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        metas.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')));
      } catch {
        // ignore invalid json
      }
    }
  }
  return metas;
}

function normalizeRecord(raw) {
  const id = pickField(raw, ['Post id', 'Tweet id', 'id', '帖子 ID', '推文 ID']);
  const link = pickField(raw, ['Post Link', 'Tweet permalink', 'Permalink', 'Link', '链接']);
  const dateStr = pickField(raw, ['Date', 'Time', 'Created at', '日期', '时间']);
  const text = pickField(raw, ['Post text', 'Tweet text', 'Text', 'Content', '帖子内容', '推文内容']);
  const impressions = toNum(pickField(raw, ['Impressions', 'Views', '展示次数', '曝光']));
  const likes = toNum(pickField(raw, ['Likes', '点赞']));
  const engagements = toNum(pickField(raw, ['Engagements', '互动次数', '总互动']));
  const bookmarks = toNum(pickField(raw, ['Bookmarks', '书签', '收藏']));
  const shares = toNum(pickField(raw, ['Shares', 'Reposts', 'Retweets', '转发']));
  const replies = toNum(pickField(raw, ['Replies', '回复']));
  const newFollows = toNum(pickField(raw, ['New follows', 'Follows', '新增关注']));
  const profileVisits = toNum(pickField(raw, ['Profile visits', 'User profile clicks', '主页访问']));
  const detailExpands = toNum(pickField(raw, ['Detail expands', '详情展开']));
  const urlClicks = toNum(pickField(raw, ['URL clicks', '链接点击']));

  const extractedId = id || (link.match(/status\/(\d+)/)?.[1] ?? '') || `${dateStr}_${text.slice(0, 20)}`;
  const parsedDate = dateStr ? new Date(dateStr) : null;
  const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
  const hourCN = validDate ? (validDate.getUTCHours() + 8) % 24 : null;

  const isBareArticleLink = /^https?:\/\/(t\.co|x\.com\/i\/article)\S*$/i.test(text.trim());
  const isLongForm = /x\.com\/i\/article|Day\s*\d+\/90|长文|保姆级|全流程|实测/i.test(text);

  return {
    id: extractedId,
    link,
    date: validDate ? validDate.toISOString() : dateStr,
    dateDay: validDate ? validDate.toISOString().slice(0, 10) : dateStr.slice(0, 10),
    hourCN,
    text,
    impressions,
    likes,
    engagements: engagements || likes + bookmarks + shares + replies,
    bookmarks,
    shares,
    replies,
    newFollows,
    profileVisits,
    detailExpands,
    urlClicks,
    isBareArticleLink,
    isLongForm,
  };
}

export function analyzeAnalyticsCsvs() {
  fs.mkdirSync(ANALYTICS_DIR, { recursive: true });
  const csvFiles = fs
    .readdirSync(ANALYTICS_DIR)
    .filter((f) => f.toLowerCase().endsWith('.csv') && !f.startsWith('sample_template'));

  if (csvFiles.length === 0) {
    const emptyReport = {
      generatedAt: new Date().toISOString(),
      csvFiles: [],
      totalPosts: 0,
      summary: null,
      recommendations: [
        '目前 data/analytics/ 目录还没有你的官方 X Analytics CSV 文件。',
        '请登录 X Premium → Analytics → Content → 点击 Export CSV，将下载的 CSV 文件拖入工作台或放入 data/analytics/ 后重新分析。',
      ],
      posts: [],
    };
    fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.json'), JSON.stringify(emptyReport, null, 2) + '\n', 'utf8');
    return emptyReport;
  }

  const byId = new Map();
  for (const file of csvFiles) {
    const content = fs.readFileSync(path.join(ANALYTICS_DIR, file), 'utf8');
    const rows = parseCsv(content);
    for (const raw of rows) {
      const rec = normalizeRecord(raw);
      if (!rec.id && rec.impressions === 0) continue;
      const prev = byId.get(rec.id);
      if (!prev || rec.impressions >= prev.impressions) {
        byId.set(rec.id, rec);
      }
    }
  }

  const metas = loadLocalPostMetas();
  const posts = [...byId.values()].map((p) => {
    const matchedMeta = metas.find(
      (m) =>
        (m.xPostId && m.xPostId === p.id) ||
        (m.xUrl && p.link && m.xUrl.includes(p.id)) ||
        (m.shortTitle && p.text.includes(m.shortTitle))
    );
    const engagementRate = p.impressions > 0 ? (p.engagements / p.impressions) * 100 : 0;
    const bookmarkPer1k = p.impressions > 0 ? (p.bookmarks / p.impressions) * 1000 : 0;
    const followPer1k = p.impressions > 0 ? (p.newFollows / p.impressions) * 1000 : 0;
    return {
      ...p,
      day: matchedMeta?.day ?? null,
      category: matchedMeta?.category ?? (p.isLongForm ? 'long-form' : 'short-post'),
      hookType: matchedMeta?.hookType ?? (p.isBareArticleLink ? 'bare-link' : 'organic'),
      engagementRate: Number(engagementRate.toFixed(2)),
      bookmarkPer1k: Number(bookmarkPer1k.toFixed(2)),
      followPer1k: Number(followPer1k.toFixed(2)),
    };
  });

  posts.sort((a, b) => b.impressions - a.impressions);

  const sum = (fn) => posts.reduce((acc, p) => acc + fn(p), 0);
  const totalImpressions = sum((p) => p.impressions);
  const totalEngagements = sum((p) => p.engagements);
  const totalBookmarks = sum((p) => p.bookmarks);
  const totalNewFollows = sum((p) => p.newFollows);
  const totalLikes = sum((p) => p.likes);

  const summary = {
    totalPosts: posts.length,
    totalImpressions,
    avgImpressions: posts.length ? Math.round(totalImpressions / posts.length) : 0,
    totalLikes,
    totalBookmarks,
    totalNewFollows,
    avgEngagementRate: totalImpressions > 0 ? Number(((totalEngagements / totalImpressions) * 100).toFixed(2)) : 0,
    avgBookmarkPer1k: totalImpressions > 0 ? Number(((totalBookmarks / totalImpressions) * 1000).toFixed(2)) : 0,
    avgFollowPer1k: totalImpressions > 0 ? Number(((totalNewFollows / totalImpressions) * 1000).toFixed(2)) : 0,
  };

  // Breakdown by category
  const catMap = new Map();
  for (const p of posts) {
    const arr = catMap.get(p.category) || [];
    arr.push(p);
    catMap.set(p.category, arr);
  }
  const byCategory = [...catMap.entries()].map(([category, list]) => {
    const imp = list.reduce((a, b) => a + b.impressions, 0);
    const bm = list.reduce((a, b) => a + b.bookmarks, 0);
    const nf = list.reduce((a, b) => a + b.newFollows, 0);
    return {
      category,
      count: list.length,
      avgImpressions: Math.round(imp / list.length),
      bookmarkPer1k: imp > 0 ? Number(((bm / imp) * 1000).toFixed(2)) : 0,
      newFollows: nf,
    };
  });
  byCategory.sort((a, b) => b.avgImpressions - a.avgImpressions);

  // Breakdown by CN hour window
  const hourBuckets = [
    { label: '早间 (07-11点)', range: [7, 11], posts: [] },
    { label: '午间 (12-16点)', range: [12, 16], posts: [] },
    { label: '晚间黄金 (17-22点)', range: [17, 22], posts: [] },
    { label: '深夜 (23-06点)', range: [23, 6], posts: [] },
  ];
  for (const p of posts) {
    if (p.hourCN === null) continue;
    const b = hourBuckets.find((bk) =>
      bk.range[0] <= bk.range[1]
        ? p.hourCN >= bk.range[0] && p.hourCN <= bk.range[1]
        : p.hourCN >= bk.range[0] || p.hourCN <= bk.range[1]
    );
    if (b) b.posts.push(p);
  }
  const byTimeWindow = hourBuckets.map((b) => ({
    window: b.label,
    count: b.posts.length,
    avgImpressions: b.posts.length ? Math.round(b.posts.reduce((a, c) => a + c.impressions, 0) / b.posts.length) : 0,
  }));

  // Strategy recommendations
  const recommendations = [];
  const bareCount = posts.filter((p) => p.isBareArticleLink).length;
  if (bareCount > 0) {
    recommendations.push(
      `检测到 ${bareCount} 条帖子属于「裸发文章链接无引流短推」，X 信息流冷启动极吃外层文案，务必使用工作台的「3行强钩子引流主推」配合长文发出。`
    );
  }
  if (summary.avgBookmarkPer1k < 5) {
    recommendations.push(
      `当前千次曝光书签率为 ${summary.avgBookmarkPer1k}‰（偏低）。X 长文起量最核心的信号是「收藏/书签」——建议每篇文末必须给「可直接复制的 Prompt / 配置文件 / 对比表图」，显著拉高收藏率。`
    );
  } else {
    recommendations.push(
      `当前千次曝光书签率达到 ${summary.avgBookmarkPer1k}‰（健康/优秀），说明干货密度在线，可以继续强化「实测结论 + 可抄作业物料」结构。`
    );
  }
  if (byCategory.length > 1) {
    const best = byCategory[0];
    recommendations.push(
      `分类归因显示 \`${best.category}\` 表现最强（均曝 ${best.avgImpressions}，书签率 ${best.bookmarkPer1k}‰），下周选题雷达建议给该方向提高权重。`
    );
  }
  const bestTime = [...byTimeWindow].filter((t) => t.count > 0).sort((a, b) => b.avgImpressions - a.avgImpressions)[0];
  if (bestTime) {
    recommendations.push(`历史数据中 **${bestTime.window}** 平均曝光最高（${bestTime.avgImpressions}），建议优先安排长文在该时段发布。`);
  }
  if (summary.avgFollowPer1k < 3) {
    recommendations.push('转粉率偏低时，检查长文开头是否明确亮出「90天手搓公开实验」系列感与下一期预告，并在评论区 1 楼做追更引导。');
  }

  const report = {
    generatedAt: new Date().toISOString(),
    csvFiles,
    totalPosts: posts.length,
    summary,
    byCategory,
    byTimeWindow,
    topByImpressions: posts.slice(0, 5),
    topByBookmarks: [...posts].filter((p) => p.impressions >= 50).sort((a, b) => b.bookmarkPer1k - a.bookmarkPer1k).slice(0, 5),
    recommendations,
    posts,
  };

  fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  const md = [
    `# X 账号数据复盘与策略报告（${new Date().toLocaleString('zh-CN', { hour12: false })}）`,
    '',
    `> 数据来源：官方导出 CSV（${csvFiles.join(', ')}），零爬虫合规分析。`,
    '',
    '## 核心总览',
    `- 统计帖子数：**${summary.totalPosts}**`,
    `- 总曝光：**${summary.totalImpressions.toLocaleString()}**（篇均 **${summary.avgImpressions.toLocaleString()}**）`,
    `- 总书签：**${summary.totalBookmarks}**（千次曝光书签率 **${summary.avgBookmarkPer1k}‰**）`,
    `- 平均互动率：**${summary.avgEngagementRate}%** | 新增关注：**${summary.totalNewFollows}**（千次曝光转粉 **${summary.avgFollowPer1k}‰**）`,
    '',
    '## 策略调整建议',
    ...recommendations.map((r, i) => `${i + 1}. ${r}`),
    '',
    '## 分赛道表现',
    '| 分类 | 篇数 | 篇均曝光 | 书签率(‰) | 新增关注 |',
    '| --- | --- | --- | --- | --- |',
    ...byCategory.map((c) => `| ${c.category} | ${c.count} | ${c.avgImpressions} | ${c.bookmarkPer1k} | ${c.newFollows} |`),
    '',
    '## Top 5 高曝光帖子',
    ...report.topByImpressions.map(
      (p, i) => `${i + 1}. [${p.dateDay}] **${p.impressions} 曝光 / ${p.bookmarks} 书签 / ${p.newFollows} 关注** — ${p.text.replace(/\n/g, ' ').slice(0, 70)}`
    ),
    '',
  ];
  fs.writeFileSync(path.join(ANALYTICS_DIR, 'latest_report.md'), md.join('\n'), 'utf8');

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = analyzeAnalyticsCsvs();
  if (report.totalPosts === 0) {
    console.log('ℹ️ data/analytics/ 目录暂无官方 CSV 文件。');
    report.recommendations.forEach((r) => console.log('  •', r));
  } else {
    console.log(`✅ 分析完成：共 ${report.totalPosts} 条帖子（来源: ${report.csvFiles.join(', ')}）`);
    console.log(`   总曝光: ${report.summary.totalImpressions} | 篇均: ${report.summary.avgImpressions} | 书签率: ${report.summary.avgBookmarkPer1k}‰ | 增粉: ${report.summary.totalNewFollows}`);
    console.log('--- 策略建议 ---');
    report.recommendations.forEach((r, i) => console.log(`  ${i + 1}. ${r}`));
    console.log('📄 详细报告: data/analytics/latest_report.md');
  }
}
