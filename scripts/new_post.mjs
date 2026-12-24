#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenome } from './rsi/genome.mjs';

function getActiveGenomeVersion() {
  try {
    return loadGenome()?.version || 'g_0001';
  } catch {
    return 'g_0001';
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'posts');
const INDEX_PATH = path.join(POSTS_DIR, 'index.json');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      args[key] = val;
    }
  }
  return args;
}

function getLocalDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeSlug(str) {
  return str
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 32);
}

function loadIndex() {
  if (!fs.existsSync(INDEX_PATH)) {
    return { series: 'X · 90天手搓公开实验', totalDays: 90, posts: [] };
  }
  return JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
}

export function createPostFolder({
  title,
  day,
  date = getLocalDateStr(),
  category = 'ai-lab',
  source = '',
  sourceUrls = [],
  topicFingerprint = '',
  archetype = '',
  coverMain = '',
  coverSubEn = '',
  coverSubZh = '',
  hookType = 'hands-on-proof',
}) {
  if (!title || !String(title).trim()) {
    const err = new Error('请填写有效的选题标题');
    err.statusCode = 400;
    throw err;
  }

  fs.mkdirSync(POSTS_DIR, { recursive: true });
  const index = loadIndex();
  const nextDay =
    day != null && day !== ''
      ? Number(day)
      : index.posts.length > 0
        ? Math.max(...index.posts.map((p) => Number(p.day) || 0)) + 1
        : 1;

  const shortTitle = sanitizeSlug(title);
  const folderName = `${date}_${shortTitle}`;
  const postDir = path.join(POSTS_DIR, folderName);

  if (fs.existsSync(postDir)) {
    const err = new Error(`已存在同名草稿目录「${folderName}」，请更换标题或直接打开已有草稿`);
    err.statusCode = 409;
    err.existingId = folderName;
    throw err;
  }

  fs.mkdirSync(path.join(postDir, '02_lab'), { recursive: true });
  fs.mkdirSync(path.join(postDir, '03_assets'), { recursive: true });

  const meta = {
    id: folderName,
    type: 'article',
    folder: `posts/${folderName}`,
    day: nextDay,
    totalDays: index.totalDays || 90,
    date,
    shortTitle,
    articleTitle: `${title}（附完整实测步骤与提示词）`,
    category, // ai-lab | tech-review | growth | visual
    series: category === 'growth' ? '系列C · X增长/真实数据复盘' : '系列A · AI工具/新模型硬核实测',
    hookType, // hands-on-proof | contrarian | tutorial-bundle | teardown
    archetype: String(archetype || '').trim(),
    sourceUrl: source,
    sourceUrls: Array.isArray(sourceUrls) ? sourceUrls.filter(Boolean) : [],
    topicFingerprint: String(topicFingerprint || '').trim(),
    genomeVersion: getActiveGenomeVersion(),
    status: 'drafting', // drafting | tested | polished | published
    selfQuotes: [],
    cover: {
      seriesTop: 'X · 90天手搓公开实验',
      author: 'HushAI',
      mainTitle: coverMain || shortTitle.replace(/[A-Za-z0-9_-]+/g, '').slice(0, 6) || '本地硬核实测',
      subEn: coverSubEn || 'PROJECT DEEP DIVE',
      subZh: coverSubZh || `别只听吹捧了 · ${title.slice(0, 12)} 本地真机实测`,
      footerEn: `HUSHAI | LOCAL WORKBENCH BENCHMARK | DAY ${nextDay} OF ${index.totalDays || 90}`,
    },
    teasers: [
      `别光看别人吹 ${title} 了，今天 Day ${nextDay}/90 我本地真机跑完说几句大实话。\n\n踩了 2 个搬运帖根本没提的坑，但也跑出了很硬核的实测结果。\n\n完整截图、命令和可抄作业配置都打包好了（建议先收藏）👇`,
      `花了一下午手搓实测 ${title}，结论和网传通稿差太远了。\n\n没有虚头巴脑的概念，直接放真实显存/耗时、报错修复和 3 步照抄配置 👇`,
      `Day ${nextDay}/90 交付作业：${title} 本地 0 踩坑完整指南。\n\n全文 3000 字配真实跑分图与源码配置，照着复制就能跑通 👇`,
    ],
    selfReply: `完整实测脚本 / 配置清单我都整理在文末了。如果照着跑遇到环境报错，直接把报错截图贴评论区我帮你定位！`,
    nextDayClip: `昨天测 ${title} 时最意外的一个实测细节（附图）——很多教程根本没提这个坑。\n\n完整 0 踩坑母体长文直接点下方引用查看 👇`,
    publishedAt: '',
    xUrl: '',
    xPostId: '',
    createdAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(postDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

  fs.writeFileSync(
    path.join(postDir, '01_topic_brief.md'),
    `# 选题简报：${title}（Day ${nextDay}/90）

- **日期**：${date}
- **分类**：${category}
- **来源链接**：${source || '待补充'}
- **差异化切入点**：
  - 别人怎么写：搬运新闻 / 贴官方 Demo
  - 我怎么写：本地真机从零跑通，晒真实截图、耗时、踩坑过程，交付可直接复制的脚本/Prompt

## 实测计划（Evidence Gate）
- [ ] 环境准备与安装步骤记录
- [ ] 至少 2 个核心场景实测（保存原始日志到 \`02_lab/\`）
- [ ] 截取关键节点真实画面到 \`03_assets/01_xxx.png\`
- [ ] 整理可直接抄作业的配置/提示词
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(postDir, '02_lab', 'README.md'),
    `# Day ${nextDay} 实测沙盒（02_lab）

本目录用于存放本次选题的所有真实实验证据：
- 实测脚本 / 配置文件 / 提示词
- 原始命令行输出日志（*.log / *.txt）
- 跑分或耗时对比原始数据（*.json / *.csv）

> 铁律：正文里提到的每一个数字和现象，都必须能在本目录里找到出处。
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(postDir, '04_draft_raw.md'),
    `# ${meta.articleTitle}

> 初稿区：根据 \`02_lab/\` 真实运行记录撰写，完成后按 \`rules/de_ai_writing.md\` + \`rules/VOICE_PROFILE.md\` 产出 \`05_deai_report.md\` 与 \`06_final_article.md\`。
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(postDir, '05_deai_report.md'),
    `# AI 味四维诊断报告（待执行）

执行标准：
1. \`rules/de_ai_writing.md\` 四维检测（结构与逻辑腔 / 句法与翻译腔 / 措辞与用力过猛 / 语气与完美人设）
2. \`rules/VOICE_PROFILE.md\` 个人风格对齐（@Jinshen0716 真实手搓吐槽感 + 前端务实底色）
3. 事实一致性复核：所有命令、参数、数据与 \`02_lab/\` 完全一致
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(postDir, '06_final_article.md'),
    `---
title: "${meta.articleTitle}"
day: ${nextDay}
date: "${date}"
category: "${category}"
---

今天是 **X 90 天手搓公开实验 Day ${nextDay}/90**。

（开篇先亮立场、实测前提与最直接的一句实测结论，不写空话。）

看完这篇你会直接拿到：
- 从零把 **${title}** 在本地跑起来的完整步骤（复制粘贴即可）
- 我实际跑出来的真实耗时、效果和对比数据
- 实测踩过的坑以及对应的解法
- 一份整理好的可复用 Prompt / 配置文件

## 第一部分：为什么值得测？跟常见方案差在哪

（用大白话讲清底层机制和真正值钱的差异点，放一张清晰对比表，运行 \`npm run render-tables\` 会自动转成高清 PNG 卡片图。）

| 对比维度 | 常规做法 | 本次实测方案 | 实测结论 |
| --- | --- | --- | --- |
| 上手门槛 | 待实测填入 | 待实测填入 | 待实测填入 |
| 实测耗时 | 待实测填入 | 待实测填入 | 待实测填入 |
| 真实成本 | 待实测填入 | 待实测填入 | 待实测填入 |

## 第二部分：从零手把手实测教程

### 第 1 步：准备环境

\`\`\`bash
# 填入经 02_lab 验证过的真实命令
\`\`\`

![第1步实测截图](03_assets/01_step1.png)

### 第 2 步：跑通核心任务

（写清楚每一步输入了什么、系统输出了什么，顺带交代翻车点和修复方法。）

![第2步实测结果](03_assets/02_result.png)

## 第三部分：实测复盘与完整可抄作业配置

（总结什么场景真好用、什么场景别硬上，附上完整 Prompt / 配置。）

> 实测环境与说明：测试时间 ${date}，所有数据均来自本地 \`02_lab/\` 真实运行记录。

Day ${nextDay}/90 打卡完成。大家如果照着跑遇到问题，直接评论区甩报错截图；下一期想看我手搓实测什么，也可以直接点题。
`,
    'utf8'
  );

  // Update posts/index.json
  index.posts = index.posts.filter((p) => p.id !== meta.id);
  index.posts.unshift({
    id: meta.id,
    folder: meta.folder,
    day: meta.day,
    date: meta.date,
    shortTitle: meta.shortTitle,
    articleTitle: meta.articleTitle,
    category: meta.category,
    status: meta.status,
    xUrl: meta.xUrl,
  });
  index.posts.sort((a, b) => (b.day || 0) - (a.day || 0));
  fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2) + '\n', 'utf8');

  return { postDir, folderName, meta };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const res = createPostFolder({
      title: args.title,
      day: args.day,
      date: args.date || getLocalDateStr(),
      category: args.category || 'ai-lab',
      source: args.source || '',
      topicFingerprint: args['topic-fingerprint'] || args.topicFingerprint || '',
      archetype: args.archetype || '',
      hookType: args['hook-type'] || args.hookType || 'hands-on-proof',
      coverMain: args['cover-main'] || '',
      coverSubEn: args['cover-sub-en'] || '',
      coverSubZh: args['cover-sub-zh'] || '',
    });
    console.log(`✅ 已创建每日产物目录: ${res.postDir}`);
    console.log(`   Day ${res.meta.day}/${res.meta.totalDays} | 分类: ${res.meta.category}`);
  } catch (err) {
    console.error('❌ 创建失败:', err.message);
    process.exit(1);
  }
}
