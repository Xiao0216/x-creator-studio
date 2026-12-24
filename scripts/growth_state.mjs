#!/usr/bin/env node
/**
 * X 0->5000 粉运营焚诀状态与节奏引擎 v2.6（融合 @Tanghulu188 + @LiEvancool 双方法论）
 * - 主页基建：四要素 Bio 体检 + 置顶「个人真实自述帖」5 维留人漏斗体检
 * - 优势×刚需交集定位器（内置 @LiEvancool 三步 AI 定位梳理 Prompt 生成器）
 * - 每日发布节奏护栏（北京时间黄金窗口 10-12 / 18-21、23点后禁发长文、防2.5h连发衰减）
 * - 非单机 · 同频贵人/原创社群真诚互动清单（纯手工合规 CRM，绝非互关刷量）
 * - 18+1 份 X 万粉复盘 · 5 大流派结构化作战库 + 学习拆解进度
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCachedProfile } from './sync_profile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GROWTH_DIR = process.env.HUSHAI_GROWTH_DIR ? path.resolve(process.env.HUSHAI_GROWTH_DIR) : path.join(ROOT, 'data', 'growth');
const STATE_PATH = path.join(GROWTH_DIR, 'state.json');

export const CASE_STUDY_ARCHETYPES = [
  {
    id: 'hands-on',
    name: '1. 实战项目与深度实测派',
    fitForUser: true,
    desc: '亲手下场跑通完整项目或重磅实测，把真实过程、坑点和结果摊开讲，靠硬干货拉起高收藏与转粉。',
    cases: [
      {
        id: 'lievancool',
        author: 'Eric',
        handle: '@LiEvancool',
        title: '不到两周涨粉 1 万全过程拆解复盘（三线协同 + 交集定位）',
        url: 'https://x.com/LiEvancool/status/2132389427213451661',
        takeaway: '不拼熬夜追热点，靠「工程老底子×大众痛点」交集、正反馈连打 4 篇系列长文 + 21.5万曝光置顶自述接住转粉 + 非单机同行圈。',
      },
      {
        id: 'ayi',
        author: 'AYi',
        handle: '@AYi_AInotes',
        title: '10 个月 7 万粉，AI 拆了 662 条推文',
        url: 'https://x.com/AYi_AInotes/status/2112163256278073375',
        takeaway: '662 条推文回看：真正让人点关注的，是读者愿意点收藏、存下来回头照着跑一遍的实测。',
      },
      {
        id: 'miller',
        author: 'Miller',
        handle: '@TuyetloanP81840',
        title: '12 天，从 156 到 1.3 万',
        url: 'https://x.com/TuyetloanP81840/status/2124010924407415215',
        takeaway: '靠一篇讲清从头到尾全流程的 AI 短剧实战长文出圈，两天直冲 9,000 粉，单篇实战长文起号标杆。',
      },
      {
        id: 'dalei',
        author: '大雷',
        handle: '@AaronYiaazw',
        title: '48 小时从 100 粉到 6000 粉',
        url: 'https://x.com/AaronYiaazw/status/2095504367327776798',
        takeaway: '盯着别人跑通的 AI 项目亲手复现一遍，拆成小白一步步能跟着做的实操长文，冷启动起量极快。',
      },
    ],
  },
  {
    id: 'workflow',
    name: '2. 高频工作流与长文复利派',
    fitForUser: true,
    desc: '把写长文做成稳定可复用的工程工作流，靠持续输出、短推测题和老文反复自引用滚雪球。',
    cases: [
      {
        id: 'leaf',
        author: 'Leaf Yeah!',
        handle: '@leaf_sanren',
        title: '一个月涨 9000 粉：Write in Public 爆更 20 篇长文复盘',
        url: 'https://x.com/leaf_sanren/status/2128798045592805768',
        takeaway: '坦白「干不过追热点的人」，先公开发帖测反馈再沉淀成月更 20 篇长文，单篇 125 万浏览带起全号。',
      },
      {
        id: 'xiamu',
        author: '夏木GROW',
        handle: '@Tanghulu188',
        title: '0 粉丝起号，30 天 510 万曝光、涨粉 1.1 万',
        url: 'https://x.com/Tanghulu188/status/2128449689263673346',
        takeaway: '0 粉 0 人脉，靠主页 5 件套、0–5000 粉死守树干、交付式冷启动 + 母体长文自引用泵血跑满 30 天。',
      },
      {
        id: 'chaojifeng',
        author: '超级峰',
        handle: '@Mileson07',
        title: '2 个多月涨到 1 万粉，新手 5 步实操',
        url: 'https://x.com/Mileson07/status/2125166491838582826',
        takeaway: '用高共鸣短帖测痛点，再用详细长文与 AI 写稿工作流稳住高频更新，两个多月跑出 760 万曝光。',
      },
      {
        id: 'tiezhu',
        author: '铁柱',
        handle: '@cgnot996',
        title: '100 天万粉实录',
        url: 'https://x.com/cgnot996/status/2118142754626609205',
        takeaway: '老老实实写利他长文，发完后不同时间反复自引用放大长尾，坚持每条评论都真人认真回。',
      },
    ],
  },
  {
    id: 'tutorial',
    name: '3. 超详细新手教程派',
    fitForUser: false,
    desc: '把新工具拆到「点下去没反应怎么办」的极致细致程度，帮读者省掉所有摸索时间。',
    cases: [
      {
        id: 'lange',
        author: '蓝哥',
        handle: '@0xlangeai',
        title: '万粉路上的复盘',
        url: 'https://x.com/0xlangeai/status/2112516355455066170',
        takeaway: '把新工具写到新手「点下去没反应怎么办」的细致程度，收藏和转粉极稳。',
      },
      {
        id: 'miles',
        author: 'Miles Ma',
        handle: '@miles_mazy',
        title: '15 天万粉，一周三篇百万长文',
        url: 'https://x.com/miles_mazy/status/2093658373216739385',
        takeaway: '把技术经验翻译成小白照着就能跑通的详细教程，配合评论区认真与同行交流。',
      },
      {
        id: 'punk',
        author: 'Adrian Punk',
        handle: '@AdrianPunk115',
        title: '五个月 4 万粉：普通人从 0 开始的 X 涨粉指北',
        url: 'https://x.com/AdrianPunk115/status/2109191727177449581',
        takeaway: '刚弄明白一个小工具就趁热写成新手教程，顺手做成工具分享给大家，一步步滚到 4 万粉。',
      },
      {
        id: 'kin',
        author: 'Kin',
        handle: '@KinGao476942',
        title: '推特万粉复盘',
        url: 'https://x.com/KinGao476942/status/2112198262661017812',
        takeaway: '围绕最常用 AI 工具，针对不同人群使用场景反复写出一系列超详细延伸教程。',
      },
    ],
  },
  {
    id: 'public-growth',
    name: '4. 公开成长与长期经营派',
    fitForUser: true,
    desc: '把真实学习踩坑、阶段复盘和真诚交流公开摊开，靠「鲜活人味 + 长期陪伴」留住同频铁粉。',
    cases: [
      {
        id: 'woyun',
        author: 'Levi 卧云',
        handle: '@Leviwoyun',
        title: '13 天 6k 到 1w 粉，全面拆解我是如何做到的',
        url: 'https://x.com/Leviwoyun/status/2122583907581223172',
        takeaway: '公开折腾试错三个月，靠跨界找人少的方向与抓准读者情绪痛点，13 天冲过万粉。',
      },
      {
        id: 'yanyan',
        author: 'dreamer妍妍',
        handle: '@yanliudreamer',
        title: 'X 万粉攻略',
        url: 'https://x.com/yanliudreamer/status/2084894101418414543',
        takeaway: '把学习和踩坑过程大大方方公开出来，用真实成长轨迹吸引同频关注。',
      },
      {
        id: 'ximen',
        author: '西门',
        handle: '@xmmxovo',
        title: '2 个月从 0 到 1w 粉',
        url: 'https://x.com/xmmxovo/status/2106665922220245377',
        takeaway: '带差异化跨平台实战经验来 X，改发大家好奇的真实数据与运营拆解。',
      },
      {
        id: 'kunge',
        author: '昆哥（Kenter.Chen）',
        handle: '@YikunChen1983',
        title: '新人做 X 冷启动，怎么快速破万粉？三个秘诀',
        url: 'https://x.com/YikunChen1983/status/2131909345571151988',
        takeaway: '把 X 当交流广场，在活跃圈子里认真互动 + 每周坚持一篇原创思考长文。',
      },
      {
        id: 'xiaomu',
        author: '黄小木',
        handle: '@ai_xiaomu',
        title: '半年 5 万粉，变现 6 位数',
        url: 'https://x.com/ai_xiaomu/status/2105845619915157543',
        takeaway: '把 1 万、3 万、5 万粉拆成不同阶段，讲清每个阶段该怎么换打法与变现。',
      },
    ],
  },
  {
    id: 'data-analysis',
    name: '5. 大样本数据拆解派',
    fitForUser: false,
    desc: '跨账号横向统计大样本数据，用客观概率看清长文转折点、体裁收藏率与发帖节奏差距。',
    cases: [
      {
        id: 'raywang',
        author: 'Ray Wang',
        handle: '@raywang',
        title: '如何用 1 天，把你的 X 号做对',
        url: 'https://x.com/raywang/status/2120752492711707043',
        takeaway: '逐条拆了 63 个破万粉真实账号，统计出长文转折点、发帖频率和题材选择对起号速度的影响。',
      },
      {
        id: 'situking',
        author: '司徒K',
        handle: '@situking',
        title: '深度拆解 X 快速涨粉的 8 种路子',
        url: 'https://x.com/situking/status/2129767616332112366',
        takeaway: '扒完 27 位中英文博主 4,000+ 帖子，按「先选内容 + 再让人看见」归纳 8 条路子并实测收藏率。',
      },
    ],
  },
];

export function getBeijingNow() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const bj = new Date(utcMs + 8 * 3600000);
  const y = bj.getFullYear();
  const m = String(bj.getMonth() + 1).padStart(2, '0');
  const d = String(bj.getDate()).padStart(2, '0');
  const hh = bj.getHours();
  const mm = bj.getMinutes();
  return {
    dateStr: `${y}-${m}-${d}`,
    hour: hh,
    minute: mm,
    timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    iso: now.toISOString(),
    ms: now.getTime(),
  };
}

export function defaultGrowthState() {
  const bj = getBeijingNow();
  return {
    updatedAt: bj.iso,
    currentFollowers: 897,
    targetFollowers: 5000,
    bioDraft:
      '3年前端｜在三亚边看海边做「X 90天手搓公开实验」｜开源零依赖 X 创作者工作台作者｜每天分享真机实测 AI 工具、多 Agent 工作流与真实增长数据复盘｜合作/交流：your@email.com',
    pinnedPostUrl: '',
    pinnedStoryDraft:
      '你好，我是 Hush-Ai（@Jinshen0716），一名写了 3 年代码的普通前端开发，现在在三亚边看海边做「X 90 天手搓公开实验」。\n\n说实话，前阵子看着 AI 模型半夜刷屏，我也焦虑过：抢不过全职追热点的资讯号，自己闷头写代码又没人看。后来想明白了——既然拼不了手速，就老老实实用工程老底子把热门 AI 工具拉到本机真机跑一遍，把显存、耗时、报错和源码全摊开给你抄作业。\n\n前几天我刚把这套自用的 0 依赖 X 创作者工作台（6539 行原生代码、36ms 冷启动）开源到了 GitHub，也真机听测了 12.7 万星配音工具把变声坑揪了出来。\n\n如果你也想看一个真实在一线折腾的前端，怎么用 90 天把开源工具、多 Agent 工作流和真实数据从 0 滚起来，欢迎点个关注一起走完这场实验。',
    positioning: {
      deepWork: '3年前端工程开发 + 本地手搓零依赖 Web/Node 工具 + 多 Agent 协同自动化工作流',
      battleScars: '在 Apple M2 16GB 本机真机部署开源 AI 模型/MCP/工作台踩过无数环境、显存、协议和跨域坑',
      frequentAsks: '1. 爆火开源 AI 工具本地跑到底吃多少显存、中文稳不稳；2. 怎么零成本搭自动化内容/Agent 工作流；3. 普通开发者怎么做 X 公开成长',
      longTermImage: '不吹牛不搬运、敢把真实报错和源码摊开、用工程思维真机实测 AI 工具的一线手搓者',
    },
    peerRoster: [
      { id: 'peer_lievancool', handle: 'LiEvancool', name: 'Eric', role: '前辈导师', note: 'Agent 架构 + 两周破万三线协同复盘，交集定位与系列连打标杆', lastInteractedAt: '', count: 0 },
      { id: 'peer_tanghulu188', handle: 'Tanghulu188', name: '夏木GROW', role: '前辈导师', note: '0粉30天起号焚诀、母体长文+自引用泵血与4指标复盘体系', lastInteractedAt: '', count: 0 },
      { id: 'peer_leaf_sanren', handle: 'leaf_sanren', name: 'Leaf Yeah!', role: '同频搭子', note: 'Write in Public 不追热点、月更20篇长文复利流派', lastInteractedAt: '', count: 0 },
      { id: 'peer_0xlangeai', handle: '0xlangeai', name: '蓝哥', role: '前辈导师', note: '超详细新手教程派，连「点下去没反应怎么办」都写清', lastInteractedAt: '', count: 0 },
      { id: 'peer_ayi', handle: 'AYi_AInotes', name: 'AYi', role: '高能社群', note: '实战项目与深度实测派、提携新人的原创交流圈', lastInteractedAt: '', count: 0 },
    ],
    studiedCases: {
      lievancool: true,
      xiamu: true,
    },
    lastPublishedAt: '',
    lastPublishedTitle: '',
    goldenHourEndAt: '',
    lastPublished: null,
    recentPublishes: [],
    dailyDate: bj.dateStr,
    dailyRepliesDone: 0,
    dailyRepliesTarget: 8,
    dailyQuotesDone: 0,
    dailyQuotesTarget: 2,
    redLinesChecked: {
      noBotMutualFollow: true,
      noMainPostLinks: true,
      noBurstUnder2h: true,
      noEmptyBait: true,
      noAiArtifacts: true,
      stayOnTrunk: true,
      noNightArticle: true,
      noSensitiveTopics: true,
    },
    milestones: {
      profile5Set: false,
      pinnedStoryLive: false,
      materialBank20: false,
      draftBuffer5: false,
      coldStartDelivery: false,
      pillarArticle3: false,
      seriesFollowup3: false,
      selfQuote10: false,
      weeklyReview4Metrics: false,
      creatorRevenue5M: false,
    },
  };
}

export function loadGrowthState() {
  fs.mkdirSync(GROWTH_DIR, { recursive: true });
  const base = defaultGrowthState();
  if (!fs.existsSync(STATE_PATH)) {
    fs.writeFileSync(STATE_PATH, JSON.stringify(base, null, 2) + '\n', 'utf8');
    return enrichGrowthState(base);
  }
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    const merged = {
      ...base,
      ...saved,
      positioning: { ...base.positioning, ...(saved.positioning || {}) },
      peerRoster: Array.isArray(saved.peerRoster) ? saved.peerRoster : base.peerRoster,
      studiedCases: { ...base.studiedCases, ...(saved.studiedCases || {}) },
      redLinesChecked: { ...base.redLinesChecked, ...(saved.redLinesChecked || {}) },
      milestones: { ...base.milestones, ...(saved.milestones || {}) },
    };
    const bj = getBeijingNow();
    if (merged.dailyDate !== bj.dateStr) {
      merged.dailyDate = bj.dateStr;
      merged.dailyRepliesDone = 0;
      merged.dailyQuotesDone = 0;
      fs.writeFileSync(STATE_PATH, JSON.stringify(merged, null, 2) + '\n', 'utf8');
    }
    return enrichGrowthState(merged);
  } catch {
    return enrichGrowthState(base);
  }
}

export function saveGrowthState(patch = {}) {
  fs.mkdirSync(GROWTH_DIR, { recursive: true });
  const current = loadGrowthState();
  const next = {
    updatedAt: new Date().toISOString(),
    currentFollowers: patch.currentFollowers ?? current.currentFollowers,
    targetFollowers: patch.targetFollowers ?? current.targetFollowers,
    bioDraft: patch.bioDraft !== undefined ? String(patch.bioDraft) : current.bioDraft,
    pinnedPostUrl: patch.pinnedPostUrl !== undefined ? String(patch.pinnedPostUrl) : current.pinnedPostUrl,
    pinnedStoryDraft: patch.pinnedStoryDraft !== undefined ? String(patch.pinnedStoryDraft) : current.pinnedStoryDraft,
    positioning: patch.positioning ? { ...current.positioning, ...patch.positioning } : current.positioning,
    peerRoster: Array.isArray(patch.peerRoster) ? patch.peerRoster : current.peerRoster,
    studiedCases: patch.studiedCases ? { ...current.studiedCases, ...patch.studiedCases } : current.studiedCases,
    lastPublishedAt: patch.lastPublishedAt !== undefined ? String(patch.lastPublishedAt) : current.lastPublishedAt,
    lastPublishedTitle: patch.lastPublishedTitle !== undefined ? String(patch.lastPublishedTitle) : current.lastPublishedTitle,
    goldenHourEndAt: patch.goldenHourEndAt !== undefined ? String(patch.goldenHourEndAt) : current.goldenHourEndAt,
    lastPublished: patch.lastPublished !== undefined ? patch.lastPublished : (current.lastPublished || null),
    recentPublishes: Array.isArray(patch.recentPublishes)
      ? patch.recentPublishes
      : (Array.isArray(current.recentPublishes) ? current.recentPublishes.slice() : []),
    dailyDate: current.dailyDate,
    dailyRepliesDone: patch.dailyRepliesDone !== undefined ? Math.max(0, Number(patch.dailyRepliesDone) || 0) : current.dailyRepliesDone,
    dailyRepliesTarget: patch.dailyRepliesTarget ?? current.dailyRepliesTarget,
    dailyQuotesDone: patch.dailyQuotesDone !== undefined ? Math.max(0, Number(patch.dailyQuotesDone) || 0) : current.dailyQuotesDone,
    dailyQuotesTarget: patch.dailyQuotesTarget ?? current.dailyQuotesTarget,
    redLinesChecked: { ...current.redLinesChecked, ...(patch.redLinesChecked || {}) },
    milestones: { ...current.milestones, ...(patch.milestones || {}) },
  };

  // Peer Roster mutations
  if (patch.addPeer && patch.addPeer.handle) {
    const cleanHandle = String(patch.addPeer.handle).replace(/^@+/, '').trim();
    if (cleanHandle) {
      const exists = next.peerRoster.find((p) => p.handle.toLowerCase() === cleanHandle.toLowerCase());
      if (!exists) {
        next.peerRoster.unshift({
          id: `peer_${Date.now()}`,
          handle: cleanHandle,
          name: String(patch.addPeer.name || cleanHandle).trim(),
          role: String(patch.addPeer.role || '同频搭子').trim(),
          note: String(patch.addPeer.note || '').trim(),
          lastInteractedAt: '',
          count: 0,
        });
      }
    }
  }
  if (patch.removePeerId) {
    next.peerRoster = next.peerRoster.filter((p) => p.id !== patch.removePeerId);
  }
  if (patch.interactPeerId) {
    const bj = getBeijingNow();
    next.peerRoster = next.peerRoster.map((p) =>
      p.id === patch.interactPeerId
        ? { ...p, count: (Number(p.count) || 0) + 1, lastInteractedAt: bj.dateStr }
        : p
    );
    next.dailyRepliesDone = (Number(next.dailyRepliesDone) || 0) + 1;
  }

  if (patch.markPublishedNow) {
    const incomingXPostId = String(patch.publishedXPostId || '').trim();
    const incomingType = patch.publishedType || 'article';
    const incomingRecordId = String(patch.publishedRecordId || '').trim();
    const existingSame =
      (incomingXPostId && next.lastPublished?.xPostId === incomingXPostId && next.lastPublished) ||
      (incomingXPostId && next.recentPublishes.find((r) => r.xPostId === incomingXPostId)) ||
      null;

    if (existingSame) {
      // Same canonical X post ID: preserve original publishedAt & goldenHourEndAt!
      const refreshed = {
        ...existingSame,
        type: incomingType || existingSame.type,
        recordId: incomingRecordId || existingSame.recordId,
        xUrl: patch.publishedUrl || existingSame.xUrl || '',
        title: patch.publishedTitle ? String(patch.publishedTitle) : existingSame.title,
        day: patch.publishedDay !== undefined ? patch.publishedDay : existingSame.day,
      };
      next.recentPublishes = [
        refreshed,
        ...next.recentPublishes.filter((r) => r.xPostId !== incomingXPostId),
      ].slice(0, 10);
      if (next.lastPublished?.xPostId === incomingXPostId) {
        next.lastPublished = refreshed;
        next.lastPublishedTitle = refreshed.title;
      }
    } else {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const endIso = new Date(now + 60 * 60 * 1000).toISOString();
      const entry = {
        type: incomingType,
        recordId: incomingRecordId,
        xPostId: incomingXPostId,
        xUrl: String(patch.publishedUrl || '').trim(),
        title: String(patch.publishedTitle || '最新内容'),
        day: patch.publishedDay !== undefined ? patch.publishedDay : null,
        publishedAt: nowIso,
        goldenHourEndAt: endIso,
      };
      next.lastPublished = entry;
      next.lastPublishedAt = nowIso;
      next.goldenHourEndAt = endIso;
      next.lastPublishedTitle = entry.title;
      next.recentPublishes = [
        entry,
        ...next.recentPublishes.filter(
          (r) =>
            !(incomingXPostId && r.xPostId === incomingXPostId) &&
            !(incomingRecordId && r.type === incomingType && r.recordId === incomingRecordId)
        ),
      ].slice(0, 10);
    }
  }
  fs.writeFileSync(STATE_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return enrichGrowthState(next);
}

export function clearPublishFromGrowth({ type = '', recordId = '', xPostId = '' } = {}) {
  const current = loadGrowthState();
  const matches = (entry) => {
    if (!entry) return false;
    if (xPostId && entry.xPostId && entry.xPostId === xPostId) return true;
    if (recordId && entry.recordId === recordId && (!type || entry.type === type)) return true;
    return false;
  };
  const remaining = (Array.isArray(current.recentPublishes) ? current.recentPublishes : []).filter((r) => !matches(r));
  let nextLast = current.lastPublished && !matches(current.lastPublished) ? current.lastPublished : null;
  if (!nextLast) {
    // Restore the most recent still-valid entry (preferring active golden hour)
    const nowMs = Date.now();
    const active = remaining.find((r) => r.goldenHourEndAt && new Date(r.goldenHourEndAt).getTime() > nowMs);
    nextLast = active || remaining[0] || null;
  }
  return saveGrowthState({
    recentPublishes: remaining,
    lastPublished: nextLast,
    lastPublishedAt: nextLast?.publishedAt || '',
    lastPublishedTitle: nextLast?.title || '',
    goldenHourEndAt: nextLast?.goldenHourEndAt || '',
  });
}

export function auditBioFourElements(bio = '') {
  const text = String(bio || '').trim();
  const checks = [
    {
      key: 'identity',
      label: '亮身份',
      ok: /(前端|开发|工程师|博主|独立|创作者|设计师|程序员|Dev|Builder|Maker)/i.test(text),
      hint: '交代真实职业/角色（如：3年前端开发 / 独立工具手搓者）',
    },
    {
      key: 'muscle',
      label: '秀肌肉',
      ok: /(开源|工作台|项目|星|star|实测|跑分|万|年|作品|GitHub|产品|营收|客户)/i.test(text),
      hint: '放 1 个具体成果或背书（如：开源零依赖 X 创作者工作台作者）',
    },
    {
      key: 'resonance',
      label: '找共鸣',
      ok: /(三亚|90天|公开实验|看海|折腾|记录|从0|实操|出海|日记|成长)/i.test(text),
      hint: '用鲜活记忆点建立人味连接（如：在三亚边看海边做 90 天公开实验）',
    },
    {
      key: 'value',
      label: '给价值',
      ok: /(分享|教程|实测|工作流|复盘|工具|Agent|AI|避坑|数据|每天|干货)/i.test(text),
      hint: '明确告诉路人关注你能持续拿到什么干货',
    },
    {
      key: 'contact',
      label: '联系方式',
      ok: /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|DM|私信|邮箱|联系|github\.com)/i.test(text),
      hint: '留邮箱或私信/GitHub 入口，承接商单与合作',
    },
  ];
  const passed = checks.filter((c) => c.ok).length;
  return {
    score: Math.round((passed / checks.length) * 100),
    passed,
    total: checks.length,
    charLength: text.length,
    overLimit: text.length > 160,
    checks,
  };
}

/**
 * 置顶「个人真实自述帖」5 维留人漏斗体检（来自 @LiEvancool 21.5 万曝光置顶帖转粉心法）
 * 核心：工具教程请人进门，个人自述的真诚、纠结与鲜活人味才真正留住人点关注！
 */
export function auditPinnedStory(story = '') {
  const text = String(story || '').trim();
  const hasPretentious = /(顶级大佬|业内天花板|降维打击|全网唯一|听我一句劝|认知碾压|教你们做人)/.test(text);
  const checks = [
    {
      key: 'struggle',
      label: '真实纠结/转折',
      ok: /(说实话|焦虑|纠结|踩过|弯路|干不过|抢不过|迷茫|退学|失败|从0|卡在|折腾)/i.test(text),
      hint: '不端着讲大道理，摊开真实遇过的纠结或转折点，建立人味信任',
    },
    {
      key: 'whyNow',
      label: '为什么下场做',
      ok: /(后来想明白|所以决定|选择|下场|既然|为什么|做这个|公开实验)/i.test(text),
      hint: '说清楚你为什么偏偏选这条路（比如拼不了手速，就拼真机实测与工程手搓）',
    },
    {
      key: 'proof',
      label: '一线真实成果',
      ok: /(\d+(?:\.\d+)?\s*(?:行|万|天|ms|GB|篇|个|年|倍)|开源|GitHub|工作台|实测|副业|跑通)/i.test(text),
      hint: '放 1–2 个你亲手跑通的真实具体产物（源码行数/真机实测/开源项目）',
    },
    {
      key: 'authentic',
      label: '鲜活不装腔',
      ok: text.length >= 80 && !hasPretentious,
      hint: '用大白话真人聊天口吻，严禁贴「顶级大佬/全网唯一/降维打击」等硬凹标签',
    },
    {
      key: 'nextPath',
      label: '下一步去哪/留人钩子',
      ok: /(接下来|继续|90\s*天|一起|关注|每天|持续|分享|抄作业|走到哪)/i.test(text),
      hint: '告诉点进主页的陌生人：关注你之后，接下来能持续看到什么真实进展',
    },
  ];
  const passed = checks.filter((c) => c.ok).length;
  return {
    score: Math.round((passed / checks.length) * 100),
    passed,
    total: checks.length,
    charLength: text.length,
    hasPretentious,
    checks,
  };
}

/**
 * @LiEvancool 原版三步 AI 定位梳理框架（自动带入用户填写的真实背景）
 */
export function buildPositioningPrompt(pos = {}) {
  return `请作为一名帮创作者梳理个人定位与内容方向的深度对话伙伴，帮我找到「我真正擅长」和「读者长期需要」之间的交集。不要给浮于表面的流量套路，先帮我把底子想清楚。

【我的真实背景】
- 我平时工作或生活里花时间最多、积累最深的事：${pos.deepWork || '[填写]'}
- 我亲身踩过坑、或者比身边大多数人多懂一点的领域：${pos.battleScars || '[填写]'}
- 朋友和同行最常来问我的 2-3 类问题：${pos.frequentAsks || '[填写]'}
- 我希望长期在公域里被大家记住的样子：${pos.longTermImage || '[填写]'}

【请按以下 3 步帮我梳理】
1. 提炼独特优势：剥离泛泛的头衔，找出我身上最难被别人复制的 2-3 个真实视角或一手经验。
2. 定位内容交集：把我的真实优势，和当下读者长期关心的核心需求做匹配，帮我收束出 2-3 条适合长期深耕的内容主线。
3. 明确价值切口：说明每条主线最该给读者交付什么独特价值（开眼界、省弯路、还是亲测验证），并给 5 个我马上就能结合亲身经历动笔的切入角度。`;
}

export function getCadenceStatus(stateInput) {
  const bj = getBeijingNow();
  const hour = bj.hour;

  let windowStatus = 'off_peak';
  let windowLabel = '常规错峰时段';
  let windowTip = '适合发轻量短推或互动评论；重磅母体长文建议留给 10:00–12:00 或 18:00–21:00。';
  let allowLongArticle = true;

  if ((hour >= 10 && hour < 12) || (hour >= 18 && hour < 21)) {
    windowStatus = 'golden';
    windowLabel = hour < 12 ? '上午黄金窗口 (10–12点)' : '晚间黄金窗口 (18–21点)';
    windowTip = '中文区高活跃黄金时段！非常适合发母体长文、核心实测短推与自引用泵血。';
  } else if (hour >= 23 || hour < 6) {
    windowStatus = 'danger_night';
    windowLabel = '深夜禁发长文 (23–06点)';
    windowTip = '此时段中文读者都在睡觉，发 X 长文会直接错失黄金 1 小时冷启动！建议存进草稿箱明天 10:00 发。';
    allowLongArticle = false;
  }

  let hoursSinceLast = null;
  let spacingOk = true;
  let spacingLabel = '今日尚未记录发帖（随时可发）';
  if (stateInput?.lastPublishedAt) {
    const diffMs = bj.ms - new Date(stateInput.lastPublishedAt).getTime();
    if (Number.isFinite(diffMs) && diffMs >= 0) {
      hoursSinceLast = Number((diffMs / 3600000).toFixed(2));
      if (hoursSinceLast < 2.5) {
        spacingOk = false;
        const remainMin = Math.max(1, Math.ceil((2.5 - hoursSinceLast) * 60));
        spacingLabel = `距上次发帖仅 ${hoursSinceLast} 小时（防作者多样性衰减，建议再等 ${remainMin} 分钟）`;
      } else {
        spacingLabel = `距上次发帖已过 ${hoursSinceLast} 小时（安全间隔 ≥ 2.5h ✅）`;
      }
    }
  }

  let goldenHourRemainMin = 0;
  if (stateInput?.goldenHourEndAt) {
    const remMs = new Date(stateInput.goldenHourEndAt).getTime() - bj.ms;
    if (remMs > 0) goldenHourRemainMin = Math.ceil(remMs / 60000);
  }

  return {
    beijingTime: `${bj.dateStr} ${bj.timeStr}`,
    hour,
    windowStatus,
    windowLabel,
    windowTip,
    allowLongArticle,
    hoursSinceLast,
    spacingOk,
    spacingLabel,
    goldenHourActive: goldenHourRemainMin > 0,
    goldenHourRemainMin,
  };
}

function enrichGrowthState(raw) {
  const liveProfile = loadCachedProfile();
  const effectiveFollowers = liveProfile && Number(liveProfile.followers) > 0
    ? Number(liveProfile.followers)
    : Number(raw.currentFollowers || 0);
  const liveBio = liveProfile?.bio || '';
  const liveBioAudit = liveBio ? auditBioFourElements(liveBio) : null;
  const bioDraftToUse =
    raw.bioDraft && !raw.bioDraft.includes('your@email.com')
      ? raw.bioDraft
      : liveBio || raw.bioDraft;

  return {
    ...raw,
    currentFollowers: effectiveFollowers,
    bioDraft: bioDraftToUse,
    liveProfile: liveProfile || null,
    liveBioAudit,
    bioSyncedWithLive: Boolean(liveBio && bioDraftToUse.trim() === liveBio.trim()),
    bioAudit: auditBioFourElements(bioDraftToUse),
    pinnedStoryAudit: auditPinnedStory(raw.pinnedStoryDraft),
    positioningPrompt: buildPositioningPrompt(raw.positioning),
    caseArchetypes: CASE_STUDY_ARCHETYPES,
    cadence: getCadenceStatus(raw),
  };
}
