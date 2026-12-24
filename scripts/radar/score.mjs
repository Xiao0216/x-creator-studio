import { AI_KEYWORDS, DEFAULT_SOURCES, SERIES_DEFS } from './config.mjs';
import { clusterItems, HOUR, hits, entities, identity } from './cluster.mjs';
import { makeAngles } from './angles.mjs';
import { loadGenome } from '../rsi/genome.mjs';

const defaultSourceWeights = new Map(DEFAULT_SOURCES.map((s) => [s.id, s.weight]));
const clamp = (x) => Math.max(0, Math.min(1, x));

function getRadarGenome() {
  try {
    const g = loadGenome();
    return g?.radar || {};
  } catch {
    return {};
  }
}

function getNormalizedWeights(raw, defaults) {
  const out = {};
  let sum = 0;
  for (const [k, defVal] of Object.entries(defaults)) {
    const v = Number(raw?.[k]);
    out[k] = Number.isFinite(v) && v >= 0 ? v : defVal;
    sum += out[k];
  }
  if (sum <= 0) return { ...defaults };
  for (const k of Object.keys(out)) out[k] = out[k] / sum;
  return out;
}
const tech = [
  'API',
  'CLI',
  'GPU',
  'GPU算力',
  '开源',
  '算法',
  '机器人',
  '芯片',
  '编程',
  '程序员',
  '软件',
  '显卡',
  '算力',
  '数据库',
  'Linux',
  'Python',
  'JavaScript',
  'Rust',
  'TypeScript',
];
const lab = [
  'agent',
  'agents',
  'MCP',
  'CLI',
  'API',
  'Blender',
  'Codex',
  'ComfyUI',
  'Cursor',
  'prompt',
  '工作流',
  '开源',
  '本地',
  '复原',
  '复刻',
  '还原',
  '教程',
  '一键',
  '实测',
  '建模',
  '渲染',
  '自动化',
  '推理',
  '部署',
  '插件',
  '脚本',
  '代码',
  'SDK',
  'workflow',
  'open-source',
  'local',
  'skills',
  'skill',
  'benchmark',
  'install',
  'docker',
  'inference',
  'toolkit',
];
const mass = [
  '免费',
  '省钱',
  '变现',
  '赚钱',
  '副业',
  '出海',
  '短剧',
  '漫剧',
  '接单',
  '降本',
  '套利',
  '收费',
  '配音',
  '剪辑',
  '视频',
  '热搜',
  '播放',
  '出圈',
  '刷屏',
  '提效',
  '爆款',
  '避坑',
  '翻译',
  'free',
  'video',
  'voice',
  'drama',
  'monetize',
  'revenue',
  'SaaS',
  'pricing',
];
const banned =
  /色情|成人(?:片|资源|内容|网站|直播|视频|游戏|用品|小说|动漫|图片|漫画|电影|服务|论坛|平台|专区|向)|(?:^|\s)成人(?:\s|$)|黄色网站|黄赌毒|博彩|赌博|赌场|棋牌|赌钱|赌注平台|毒品|贩毒|吸毒|冰毒|海洛因|大麻交易|女优|裸聊|招嫖|\b(?:hentai|nsfw|porn|xxx|jav|casino|gambling|futa|erotic|nudes?|adult)\b/i;

export function persona(text, families, f = families.length, hasRepo = false, titleText = text, radarCfg = null) {
  const cfg = radarCfg || getRadarGenome();
  const extraLab = Array.isArray(cfg.extraLabKeywords) ? cfg.extraLabKeywords.filter(Boolean) : [];
  const extraMass = Array.isArray(cfg.extraMassKeywords) ? cfg.extraMassKeywords.filter(Boolean) : [];
  const labList = extraLab.length ? [...lab, ...extraLab] : lab;
  const massList = extraMass.length ? [...mass, ...extraMass] : mass;
  const pw = getNormalizedWeights(cfg.personaWeights, { lab: 0.4, mass: 0.3, trunk: 0.3 });

  const ai =
    hits(text, AI_KEYWORDS).length ||
    entities(text).some((e) => !['卡兹克', '圆明园', 'GitHub', 'Blender'].includes(e));
  const technology = !!(ai || hasRepo || hits(text, tech).length || hits(text, ['GitHub', 'Blender']).length);
  const publicHot = families.includes('cn-hot');
  const Lab = clamp(hits(text, labList).length * 0.25);
  const Mass = clamp(hits(text, massList).length * 0.3 + (publicHot ? 0.4 : 0));
  const news = /快讯|宣布|发布|融资|估值|上市|\b(?:launches|announces|IPO)\b/i.test(text);
  const Trunk = technology ? (news && !Lab ? 0.5 : 1) : 0;
  const guardAction = /复原|还原|复刻|重建|生成(?!式)|创作|制作|用[^，。！？,.!?\n]{1,24}做|工作流|一键/.test(titleText);
  const guard = !!(ai && guardAction && (Mass || f >= 2));
  const penalty = !Lab && /八卦|融资|估值|起诉|\b(?:IPO|funding|valuation|lawsuit)\b/i.test(text) ? 0.4 : 0;
  const P = clamp(Math.max(guard ? 0.85 : 0, pw.lab * Lab + pw.mass * Mass + pw.trunk * Trunk) - penalty);
  const G = banned.test(text) || (families.every((x) => x === 'cn-hot') && !technology) ? 0 : 1;
  return { P, G, Lab, Mass, Trunk, guard, news };
}

export function normalizeHeat(items) {
  const bySource = new Map();
  for (const item of items) {
    if (!bySource.has(item.sourceId)) bySource.set(item.sourceId, []);
    bySource.get(item.sourceId).push(item);
  }
  const out = [];
  for (const rows of bySource.values()) {
    const values = rows
      .map((x) => x.heatRaw)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const pct = new Map(values.map((v, i) => [v, (i + 1) / values.length]));
    for (const [i, m] of rows.entries()) {
      const h =
        m.sourceId === 'manual-inbox'
          ? 0.8
          : m.sourceId.startsWith('aihot-') && Number.isFinite(m.score)
            ? m.score / 100
            : m.rank
              ? 1 - (m.rank - 1) / rows.length
              : (pct.get(m.heatRaw) ?? 1 - i / rows.length);
      out.push({ ...m, h: clamp(h) });
    }
  }
  return out;
}

export function coverageIndex(posts = []) {
  const keys = new Set(),
    titles = new Set(),
    sets = [];
  for (const post of posts) {
    if (post.topicFingerprint) keys.add(post.topicFingerprint);
    const urls = [
      post.sourceUrl,
      ...(Array.isArray(post.sourceUrls) ? post.sourceUrls : []),
      ...(post.selfReply?.match?.(/https?:\/\/[^\s，。！）]+/g) || []),
    ];
    for (const url of urls) {
      const { canonicalUrl, repo, statusId, hfId } = identity(url);
      for (const v of [canonicalUrl, repo, statusId, hfId]) if (v) keys.add(v);
    }
    const text = [post.shortTitle, post.articleTitle].filter(Boolean);
    text.forEach((t) => titles.add(t.toLowerCase()));
    sets.push(new Set(entities(text.join(' ')).filter((e) => !['GitHub', 'MCP', 'Claude', 'OpenAI'].includes(e))));
  }
  return (topic) =>
    keys.has(topic.fingerprint) ||
    topic.members.some(
      (m) => [m.canonicalUrl, m.repo, m.statusId, m.hfId].some((v) => keys.has(v)) || titles.has(m.title.toLowerCase()),
    ) ||
    sets.some((set) => set.size >= 2 && topic.entities.filter((e) => set.has(e)).length >= 2);
}

function prepare(cluster, history, now, covered, claimed, radarCfg) {
  const { members } = cluster;
  const genomeSourceWeights = radarCfg?.sourceWeights || {};
  const hl = radarCfg?.halfLifeHours || {};
  const prior = cluster.aliases
    .map((a) => history.ids[history.aliases[a] || a])
    .filter((p) => p && !claimed.has(p.fingerprint))
    .sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt))[0];
  const fingerprint = prior?.fingerprint || cluster.aliases.find((id) => !claimed.has(id)) || cluster.fingerprint;
  claimed.add(fingerprint);
  const firstSeenAt =
    prior?.firstSeenAt ||
    members
      .map((m) => m.firstSeenAt)
      .filter(Boolean)
      .sort()[0] ||
    new Date(now).toISOString();
  const groupHeat = new Map(),
    familyGroups = new Map();
  for (const m of members) {
    const defW = defaultSourceWeights.get(m.sourceId);
    const gW = Number(genomeSourceWeights[m.sourceId]);
    const effectiveWeight =
      m.weight !== undefined && m.weight !== defW
        ? m.weight
        : Number.isFinite(gW) && gW >= 0.2 && gW <= 1.0
          ? gW
          : (m.weight ?? defW ?? 0.6);
    const value = effectiveWeight * m.h;
    groupHeat.set(m.originGroup, Math.max(value, groupHeat.get(m.originGroup) || 0));
    // AIHOT's X and Chinese feeds share one channel even when their labels differ.
    if (!familyGroups.has(m.originGroup) || m.family === 'cn-ai') familyGroups.set(m.originGroup, m.family);
  }
  const H = 1 - [...groupHeat.values()].reduce((p, h) => p * (1 - h), 1);
  const families = [...new Set(members.map((m) => m.family))];
  const independent = [...new Set(familyGroups.values())];
  const sourceCount = Math.max(...members.map((m) => m.sourceCount || m.extra?.sourceCount || 0));
  const f = Math.max(independent.length, Math.min(5, sourceCount));
  const cn = independent.some((x) => x.startsWith('cn-'));
  const global = independent.some((x) => ['x', 'global-dev', 'paper'].includes(x));
  const Rn = clamp((f - 1) / 3 + (cn && global ? 0.15 : 0));
  const hot = members.find((m) => m.storyPublicId);
  const representative = [...members].sort(
    (a, b) =>
      Number(!!b.selected) - Number(!!a.selected) ||
      Number(!!b.reason) - Number(!!a.reason) ||
      b.h - a.h ||
      b.title.length - a.title.length,
  )[0];
  const text = members.map((m) => m.title + ' ' + (m.summary || '')).join(' ');
  const titleText = members.map((m) => m.title).join(' ');
  const fit = persona(
    text,
    families,
    f,
    members.some((m) => m.repo || m.hfId),
    titleText,
    radarCfg,
  );
  const alreadyCovered = covered({ ...cluster, fingerprint });
  const N = alreadyCovered ? 0 : !cn && global && H > 0.6 ? 1 : 0.5;
  const latest =
    members
      .map((m) => m.publishedAt || m.latestAt)
      .filter(Boolean)
      .sort()
      .at(-1) || null;
  const originTimes = members.map((m) =>
    Date.parse(
      m.sourceId === 'github-trending' || m.family === 'cn-hot'
        ? m.firstSeenAt || firstSeenAt
        : m.publishedAt || m.latestAt || m.firstSeenAt || firstSeenAt,
    ),
  );
  const ageHours = Math.max(0, (now - Math.min(...originTimes)) / HOUR);
  const halfLife = families.includes('cn-hot')
    ? (Number(hl.cnHot) || 6)
    : members.some((m) => m.sourceId === 'hf-papers')
      ? (Number(hl.paper) || 48)
      : members.some((m) => m.repo || m.hfId)
        ? (Number(hl.repo) || 36)
        : /教程|工作流|复刻|复原|\bworkflow\b/i.test(text)
          ? (Number(hl.workflow) || 96)
          : (Number(hl.default) || 12);
  const familyTimes = { ...prior?.familyTimes };
  for (const family of independent) familyTimes[family] ??= now;
  const revived =
    Object.values(familyTimes).length > 1 &&
    independent.some(
      (family) => familyTimes[family] > Date.parse(firstSeenAt) && now - familyTimes[family] <= 6 * HOUR,
    );
  const F = Math.max(2 ** (-ageHours / halfLife), revived ? 0.7 : 0);
  const category = fit.Trunk && fit.Lab ? 'ai-lab' : representative.categoryHint || 'tech-review';
  const series =
    SERIES_DEFS[
      category === 'growth'
        ? 2
        : /工作流|开源|\b(?:agent|workflow|MCP)\b/i.test(text) || representative.repo
          ? 1
          : category === 'ai-lab' || fit.Lab
            ? 0
            : 3
    ].label;
  const [paceMode, paceLabel] =
    fit.P >= 0.65
      ? ['evergreen_pillar', '💎 高交集母体长文']
      : fit.news
        ? ['speed_news', '⚡ 快讯实测与证伪']
        : ['niche_lab', '🧪 公域试水题'];
  const scores = {
    ...fit,
    H,
    F,
    Rn,
    R: Rn,
    N,
    f,
    ageHours,
    halfLife,
    revived,
    handsOn: Math.round(fit.Lab * 35),
    heat: Math.round(H * 25),
    nicheFit: Math.round(fit.Trunk * 20),
    intersection: Math.round(fit.P * 20),
  };
  const topic = {
    ...representative,
    fingerprint,
    members,
    entities: cluster.entities,
    families,
    f,
    sourceCount,
    selected: members.some((m) => m.selected),
    score: Math.max(...members.map((m) => m.score || 0)) || null,
    reason: members.find((m) => m.reason)?.reason || '',
    storyPublicId: hot?.storyPublicId,
    signalCount: hot?.signalCount,
    sourceNames: hot?.sourceNames,
    latestAt: hot?.latestAt,
    attribution: representative.attribution || members.find((m) => m.attribution)?.attribution,
    isXSignal: members.some((m) => m.isXSignal || m.family === 'x'),
    source: representative.sourceName || representative.sourceId,
    category,
    series,
    paceMode,
    paceLabel,
    onTrunk: !!fit.Trunk,
    firstSeenAt,
    publishedAt: representative.publishedAt || null,
    lastSignalAt: latest || firstSeenAt,
    alreadyCovered,
    scores,
  };
  return { topic, prior, familyTimes, aliases: cluster.aliases };
}

function total(s, V, tw) {
  const w = tw || { H: 0.3, P: 0.25, Rn: 0.2, V: 0.15, N: 0.1 };
  return 100 * Math.sqrt(s.G * (0.2 + 0.8 * s.F) * (w.H * s.H + w.P * s.P + w.Rn * s.Rn + w.V * V + w.N * s.N));
}

export function diversify(sorted) {
  const top = [],
    rest = [],
    families = new Map(),
    sources = new Map();
  for (const t of sorted) {
    const fc = families.get(t.family) || 0,
      sc = sources.get(t.sourceId) || 0;
    if (
      top.length === 10 ||
      fc >= 3 ||
      sc >= 2 ||
      (t.sourceId === 'github-trending' && t.scores.ageHours >= 72 && !t.badges.includes('RISING'))
    )
      rest.push(t);
    else {
      top.push(t);
      families.set(t.family, fc + 1);
      sources.set(t.sourceId, sc + 1);
    }
  }
  return { topRecommended: top, allTopics: [...top, ...rest] };
}

export function rankTopics(items, { history = {}, now = Date.now(), posts = [], baseline = true } = {}) {
  history.ids ??= {};
  history.aliases ??= {};
  const radarCfg = getRadarGenome();
  const totalWeights = getNormalizedWeights(radarCfg.totalWeights, { H: 0.3, P: 0.25, Rn: 0.2, V: 0.15, N: 0.1 });
  const covered = coverageIndex(posts);
  const claimed = new Set();
  const rows = clusterItems(normalizeHeat(items), now)
    .sort((a, b) => Number(!!history.ids[b.fingerprint]) - Number(!!history.ids[a.fingerprint]))
    .map((c) => prepare(c, history, now, covered, claimed, radarCfg));
  // Measure movement before applying velocity or diversity to avoid a ranking feedback loop.
  rows.sort((a, b) => total(b.topic.scores, 0, totalWeights) - total(a.topic.scores, 0, totalWeights));
  const topics = [];
  for (const [i, { topic, prior, familyTimes, aliases }] of rows.entries()) {
    const { scores: s, fingerprint, firstSeenAt, f } = topic;
    const rankHistory = (prior?.rankHistory || []).filter((x) => now - x.t <= 72 * HOUR);
    const board = topic.rank ? topic.sourceId : 'overall';
    const samples = rankHistory.filter((x) => x.board === board && now - x.t <= 3.5 * HOUR);
    const prev = samples.findLast((x) => x.t <= now - 3 * HOUR) || samples[0];
    const rank = topic.rank || i + 1;
    const prevRank = prev?.rank ?? null;
    const rankGain = prev ? prevRank - rank : 0;
    const heatDelta = prev ? s.H - prev.H : 0;
    const V = prev ? clamp((0.6 * rankGain) / Math.max(10, prevRank) + (0.4 * heatDelta) / 0.3) : 0;
    const rising = rankGain >= 5 || heatDelta >= 0.2;
    if (!rising && s.ageHours > 168) s.F = Math.min(s.F, 0.15);
    Object.assign(s, { F_eff: 0.2 + 0.8 * s.F, V, prevRank, rankGain, heatDelta, total: Math.round(total(s, V, totalWeights)) });
    const isNew = prior ? prior.isNew && now - Date.parse(firstSeenAt) <= 2 * HOUR : !!history.baselineReady;
    const badges = [
      isNew && 'NEW',
      rising && 'RISING',
      f >= 2 && 'RESONANCE',
      topic.isXSignal && 'X',
      (rankGain <= -10 || s.F < 0.25) && 'COOLING',
    ].filter(Boolean);
    const labels = {
      NEW: 'NEW',
      RISING: rankGain >= 5 ? '↑' + rankGain : '热度上升',
      RESONANCE: '🔗 ' + f + '源',
      X: '𝕏',
      COOLING: '降温',
    };
    Object.assign(topic, {
      badges,
      badgeLabels: badges.map((b) => labels[b]),
      prevRank,
      rankGain,
      heatDelta,
      observedRank: rank,
    });
    if (s.G) {
      const ang = makeAngles(topic);
      const priors = radarCfg.anglePriors && typeof radarCfg.anglePriors === 'object' ? radarCfg.anglePriors : null;
      if (priors && ang && typeof ang === 'object') {
        const rankedAngles = Object.entries(priors)
          .filter(([, v]) => Number.isFinite(Number(v)))
          .sort((a, b) => Number(b[1]) - Number(a[1]))
          .map(([k]) => k);
        if (rankedAngles.length) ang.preferredAngleOrder = rankedAngles;
      }
      topics.push(Object.assign(topic, ang));
    }
    if (
      !rankHistory.length ||
      rankHistory.at(-1).board !== board ||
      now - rankHistory.at(-1).t >= 15 * 60000 ||
      rankHistory.at(-1).rank !== rank ||
      rankHistory.at(-1).H !== s.H
    )
      rankHistory.push({ t: now, rank, board, H: s.H });
    history.ids[fingerprint] = {
      fingerprint,
      firstSeenAt,
      lastSeenAt: new Date(now).toISOString(),
      isNew,
      rankHistory,
      familyTimes,
    };
    for (const a of aliases) history.aliases[a] = fingerprint;
  }
  for (const [id, entry] of Object.entries(history.ids)) {
    if (now - Date.parse(entry.lastSeenAt) > 720 * HOUR) delete history.ids[id];
    else entry.rankHistory = entry.rankHistory.filter((x) => now - x.t <= 72 * HOUR);
  }
  for (const [key, id] of Object.entries(history.aliases)) if (!history.ids[id]) delete history.aliases[key];
  if (baseline && items.some((x) => x.sourceId !== 'manual-inbox')) history.baselineReady = true;
  return diversify(topics.sort((a, b) => b.scores.total - a.scores.total || b.scores.P - a.scores.P));
}
