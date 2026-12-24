#!/usr/bin/env node
/**
 * HushAI Studio · 神经自动化流水线执行引擎 (scripts/neural_pipeline.mjs)
 * 将本地全部真实自动化脚本编排为可执行的有向神经网络（DAG）：
 *  1. chronicles · 《X 的人物传》全自动流水线
 *  2. article    · X 长文 90天手搓日更流
 *  3. douyin     · 抖音一鱼多吃视频流水线（严格串行 + 干跑预检守卫）
 *
 * 铁律守卫：
 *  - 全局单飞串行锁（严禁并行两个渲染进程）
 *  - 渲染/脚本子进程强制注入 PATH="/opt/homebrew/bin:$PATH"
 *  - 抖音发布节点强制仅允许 --dry-run 预检，绝不自动真发
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildChronicleHtml,
  exportChroniclesSite,
  listChronicles,
  recommendNextChroniclePlan,
} from './bio_engine.mjs';
import { appendNeuralRun, readNeuralRuns } from './rsi/episodes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const PIPELINES = [
  {
    id: 'chronicles',
    name: '人物传全自动流',
    subtitle: '从单主源 profile.json → 门禁体检 → 头像/双图封面 → 活态 HTML → 合集总站打包',
    targetType: 'chronicle',
    nodes: [
      {
        id: 'bio_validate',
        layer: 0,
        x: 0.13,
        y: 0.30,
        tag: 'L0 · GATE',
        title: 'Evidence Gate 校验',
        cmdPreview: 'node scripts/bio_validate.mjs chronicles/{target}',
        desc: '强校验单主源 profile.json：零占位符、时间线≥3、爆帖≥3、封面5层文案与 HushAI 署名。',
        color: '#38bdf8',
      },
      {
        id: 'bio_stylize',
        layer: 0,
        x: 0.13,
        y: 0.72,
        tag: 'L0 · ASSET',
        title: '水粉头像预处理',
        cmdPreview: 'node scripts/bio_stylize_avatar.mjs chronicles/{target}',
        desc: '把人物原始头像统一渲染为深普鲁士海军蓝 + 钴蓝干笔 + 暖奶油高光水粉版画头像。',
        color: '#38bdf8',
      },
      {
        id: 'bio_prompt',
        layer: 1,
        x: 0.38,
        y: 0.50,
        tag: 'L1 · PROMPT',
        title: '双图母版 Prompt',
        cmdPreview: 'node scripts/bio_prompt.mjs chronicles/{target}',
        desc: '读取 profile.json 5 层封面文案，生成锁死 bio_cover_master.jpg 的 Gemini 双图提示词。',
        color: '#60a5fa',
      },
      {
        id: 'bio_cover',
        layer: 2,
        x: 0.64,
        y: 0.28,
        tag: 'L2 · GEMINI',
        title: 'Chrome 桥接出封面',
        cmdPreview: 'node scripts/gemini_web_image.mjs --bio chronicles/{target} --keep-tab',
        desc: '通过常驻本机 Chrome 桥接（0 弹窗）向 Gemini 网页版提交双图生图并无损裁切 2000×800 与 OG 卡。',
        color: '#a78bfa',
        defaultSkip: true,
        skipHint: '默认跳过（需 Chrome 桥接在线，点「启用」即可一键直出）',
      },
      {
        id: 'bio_html',
        layer: 2,
        x: 0.64,
        y: 0.72,
        tag: 'L2 · KINETIC',
        title: '编译活态 HTML',
        cmdPreview: 'bio_engine.buildChronicleHtml({target})',
        desc: '依据最新 profile.json 编译零依赖 Living Kinetic UI 单文件交互档案页。',
        color: '#34d399',
      },
      {
        id: 'bio_export',
        layer: 3,
        x: 0.86,
        y: 0.34,
        tag: 'L3 · DEPLOY',
        title: '打包合集总站',
        cmdPreview: 'bio_engine.exportChroniclesSite() → dist/chronicles/',
        desc: '生成多期公开合集大厅 (/chronicles-hub) + 全部 /c/<handle> 零依赖静态包，可直接推上 Cloudflare Pages。',
        color: '#34d399',
      },
      {
        id: 'bio_bet_sync',
        layer: 3,
        x: 0.86,
        y: 0.72,
        tag: 'L3 · RSI BET',
        title: '对赌回填与下期推荐',
        cmdPreview: 'node scripts/bio_engine.mjs recommend',
        desc: '读取基因组 quadrantPriors / pkContrastPriors 与 Thompson Sampling 推荐下期象限与 PK 组合，核对客观对赌状态。',
        color: '#fbbf24',
      },
    ],
    edges: [
      { from: 'bio_validate', to: 'bio_prompt', label: '门禁通过放行' },
      { from: 'bio_stylize', to: 'bio_prompt', label: '风格头像就绪' },
      { from: 'bio_prompt', to: 'bio_cover', label: '双图锁母版词' },
      { from: 'bio_validate', to: 'bio_html', label: '核验事实源' },
      { from: 'bio_cover', to: 'bio_export', label: '5:2 & OG 落盘' },
      { from: 'bio_html', to: 'bio_export', label: '同步 /c/路由' },
      { from: 'bio_export', to: 'bio_bet_sync', label: '复盘与推荐', reverse: true },
    ],
  },
  {
    id: 'article',
    name: 'X 长文日更流',
    subtitle: '热点雷达抓取 → 长文门禁体检 → 表格卡片 PNG → 封面合成 → 富文本发布台 → CSV 复盘归因',
    targetType: 'post',
    nodes: [
      {
        id: 'topics_fetch',
        layer: 0,
        x: 0.12,
        y: 0.28,
        tag: 'L0 · RADAR',
        title: '24路热点雷达抓取',
        cmdPreview: 'node scripts/fetch_topics.mjs',
        desc: '抓取 AI、开源、泛科技 24 路公开信源，打分输出最新候选池 data/topics/latest.json。',
        color: '#38bdf8',
        defaultSkip: true,
        skipHint: '默认跳过以加速单篇构建（可随时勾选实时抓取）',
      },
      {
        id: 'article_l1_gate',
        layer: 0,
        x: 0.12,
        y: 0.72,
        tag: 'L0 · L1 GATE',
        title: '长文去AI味体检',
        cmdPreview: 'node scripts/rsi/cli.mjs audit posts/{target}',
        desc: '执行零 LLM 确定性长文门禁（去 AI 味、个人声纹、隐私路径/密钥拦截、占位符拦截），并记录原稿改写 Diff。',
        color: '#fbbf24',
      },
      {
        id: 'tables_png',
        layer: 1,
        x: 0.37,
        y: 0.28,
        tag: 'L1 · ASSETS',
        title: '表格转高清卡片',
        cmdPreview: 'node scripts/render_tables.mjs posts/{target}',
        desc: '扫描 06_final_article.md 中的 Markdown 表格，自动渲染带 HushAI 署名的高清 PNG 卡片。',
        color: '#60a5fa',
      },
      {
        id: 'cover_render',
        layer: 1,
        x: 0.37,
        y: 0.72,
        tag: 'L1 · COVER',
        title: '合成 5:2 封面图',
        cmdPreview: 'node scripts/render_cover.mjs posts/{target}',
        desc: '按 5 层封面铁律与毛笔母版合成 2000×800 高清封面至 03_assets/00_cover.png。',
        color: '#a78bfa',
        defaultSkip: true,
        skipHint: '若已用 Gemini 网页版直出封面，保持跳过防止覆盖',
      },
      {
        id: 'bundle_build',
        layer: 2,
        x: 0.63,
        y: 0.48,
        tag: 'L2 · BUNDLE',
        title: '构建富文本发布台',
        cmdPreview: 'node scripts/build_bundle.mjs posts/{target}',
        desc: '生成离线独立 07_publish_ready.html，集成一键复制引流主推、标题与 X 长文富文本。',
        color: '#34d399',
      },
      {
        id: 'csv_analyze',
        layer: 3,
        x: 0.88,
        y: 0.48,
        tag: 'L3 · BACKPROP',
        title: 'CSV 复盘归因 & RSI 提案',
        cmdPreview: 'node scripts/analyze_csv.mjs && node scripts/rsi/cli.mjs cycle',
        desc: '分析 data/analytics/ 官方 CSV（Snowflake 还原时段 + 回复泳道隔离），并运行 RSI 归因提案周期（只出建议，绝不自动晋升）。',
        color: '#fbbf24',
      },
    ],
    edges: [
      { from: 'topics_fetch', to: 'tables_png', label: '选题立项输入' },
      { from: 'article_l1_gate', to: 'tables_png', label: '门禁通过放行' },
      { from: 'article_l1_gate', to: 'bundle_build', label: '体检合格' },
      { from: 'tables_png', to: 'bundle_build', label: '卡片 PNG 注入' },
      { from: 'cover_render', to: 'bundle_build', label: '5:2 封面挂载' },
      { from: 'bundle_build', to: 'csv_analyze', label: '发后数据回流', reverse: true },
    ],
  },
  {
    id: 'douyin',
    name: '抖音一鱼多吃流',
    subtitle: '环境 Cookie 预检 → 飞书双向状态 → 三重门禁 → 串行母带渲染 → 定时发布干跑（严守人工拍板）',
    targetType: 'douyin',
    nodes: [
      {
        id: 'dy_status',
        layer: 0,
        x: 0.14,
        y: 0.50,
        tag: 'L0 · ENV',
        title: '环境与 Cookie 预检',
        cmdPreview: 'node scripts/douyin_bridge.mjs status',
        desc: '检查 Node/FFmpeg、抖音账号登录 Cookie 与工程目录健康度。',
        color: '#38bdf8',
      },
      {
        id: 'dy_feishu',
        layer: 1,
        x: 0.38,
        y: 0.28,
        tag: 'L1 · FEISHU',
        title: '飞书协作状态检查',
        cmdPreview: 'node scripts/feishu_studio.mjs status --episode {target}',
        desc: '检查口播单主源与飞书审片文档同步状态，避免覆盖用户改动。',
        color: '#60a5fa',
      },
      {
        id: 'dy_gate',
        layer: 1,
        x: 0.38,
        y: 0.72,
        tag: 'L1 · GATE',
        title: '三重质量门禁',
        cmdPreview: 'node scripts/douyin_bridge.mjs gate --episode {target}',
        desc: '自动核查分镜时长、字数密度、音画对齐与黑帧静音门禁。',
        color: '#fbbf24',
      },
      {
        id: 'dy_render',
        layer: 2,
        x: 0.65,
        y: 0.50,
        tag: 'L2 · MASTER',
        title: '串行母带渲染',
        cmdPreview: 'node scripts/douyin_bridge.mjs render-master --episode {target}',
        desc: '严格单进程串行渲染 1080p 成片 + -16 LUFS 侧链闪避母带 + 双封面归档。',
        color: '#a78bfa',
        defaultSkip: true,
        skipHint: '重算力渲染节点，默认跳过防误触（按需点「启用」）',
      },
      {
        id: 'dy_dryrun',
        layer: 3,
        x: 0.88,
        y: 0.50,
        tag: 'L3 · DRY-RUN',
        title: '定时发布预检干跑',
        cmdPreview: 'node scripts/douyin_bridge.mjs publish --episode {target} --dry-run',
        desc: '安全干跑校验标题（≤30字）、双封面与定时排期，严守人工确认红线，不自动真发。',
        color: '#34d399',
      },
    ],
    edges: [
      { from: 'dy_status', to: 'dy_feishu', label: '环境就绪' },
      { from: 'dy_status', to: 'dy_gate', label: '工具链通过' },
      { from: 'dy_feishu', to: 'dy_render', label: '口播主源锁定' },
      { from: 'dy_gate', to: 'dy_render', label: '三重门禁放行' },
      { from: 'dy_render', to: 'dy_dryrun', label: '母带成品核验' },
    ],
  },
  {
    id: 'rsi_backprop',
    name: 'L4 · RSI 反向传播链',
    subtitle: '真数据回收 → 经验贝叶斯归因与提案 → 离线回放自检 → 32项金标与守门员 → 停在人工审批台（绝不自动改权重）',
    targetType: 'rsi_lane',
    isBackprop: true,
    nodes: [
      {
        id: 'rsi_csv_ingest',
        layer: 0,
        x: 0.11,
        y: 0.50,
        tag: 'L0 · INGEST',
        title: '真数据与账本回收',
        cmdPreview: 'node scripts/rsi/cli.mjs ingest',
        desc: '读取 X Analytics CSV、人物传对赌与抖音指标快照，按 2026-12-16 切分日隔离历史脏数据，写入只增账本。',
        color: '#fbbf24',
      },
      {
        id: 'rsi_reward_attr',
        layer: 1,
        x: 0.34,
        y: 0.28,
        tag: 'L1 · PROPOSE',
        title: '归因打分与生成建议',
        cmdPreview: 'node scripts/rsi/cli.mjs propose --lane {target} --skip-analyze',
        desc: '计算稳健收益 R（收藏/转化/防互关上限），跑经验贝叶斯收缩并生成步长 ≤10% 的候选调优建议。',
        color: '#f59e0b',
      },
      {
        id: 'rsi_replay_check',
        layer: 1,
        x: 0.34,
        y: 0.72,
        tag: 'L1 · REPLAY',
        title: '历史离线回放验证',
        cmdPreview: 'node scripts/rsi/cli.mjs replay --lane {target}',
        desc: '按时间切分验证历史排序一致率与 Top-Half 提升（有效样本 <15 条时诚实跳过，拒绝小样本自嗨）。',
        color: '#e879f9',
      },
      {
        id: 'rsi_eval_gate',
        layer: 2,
        x: 0.60,
        y: 0.50,
        tag: 'L2 · EVAL GATE',
        title: '32项金标与健康体检',
        cmdPreview: 'node scripts/rsi/cli.mjs eval && node scripts/rsi/cli.mjs canary',
        desc: '执行 32 项零回归安全底线自检与 Canary 试运行窗口监控，确保不碰红线、不降低去 AI 味门槛。',
        color: '#c084fc',
      },
      {
        id: 'rsi_canary_hitl',
        layer: 3,
        x: 0.86,
        y: 0.50,
        tag: 'L3 · HITL GATE',
        title: '人工拍板与灰度试运行',
        cmdPreview: 'HITL Pause → 在下方审批台点「采纳试运行」或「一键恢复」',
        desc: '所有权重与动态规则槽改动强制在此暂停等待你人工确认：对比 Diff、核查样本量门禁后，再决定是否放行试运行。',
        color: '#f472b6',
        hitlGate: true,
      },
    ],
    edges: [
      { from: 'rsi_csv_ingest', to: 'rsi_reward_attr', label: '合格样本入模', reverse: true },
      { from: 'rsi_csv_ingest', to: 'rsi_replay_check', label: '历史序列回放', reverse: true },
      { from: 'rsi_reward_attr', to: 'rsi_eval_gate', label: '候选补丁送检', reverse: true },
      { from: 'rsi_replay_check', to: 'rsi_eval_gate', label: '回放报告归档', reverse: true },
      { from: 'rsi_eval_gate', to: 'rsi_canary_hitl', label: '等待人工拍板', reverse: true },
    ],
  },
];

// Live singleton execution state
const sseClients = new Set();
let activeChild = null;
let currentRun = null;
const runHistory = (() => {
  try {
    return readNeuralRuns(20);
  } catch {
    return [];
  }
})();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

export function attachNeuralSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.write(`event: hello\ndata: ${JSON.stringify({ run: currentRun, at: new Date().toISOString() })}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
}

function listAvailableTargets() {
  const chronicles = listChronicles().items.map((c) => ({
    id: c.handle,
    label: `${c.issueNo} · @${c.handle} (${c.displayName})`,
  }));

  const postsDir = path.join(ROOT, 'posts');
  const posts = [];
  if (fs.existsSync(postsDir)) {
    for (const d of fs.readdirSync(postsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const metaPath = path.join(postsDir, d.name, 'meta.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (m.type === 'short-post') continue;
        posts.push({ id: d.name, label: `Day ${m.day || '?'} · ${m.shortTitle || d.name}`, day: m.day || 0 });
      } catch {}
    }
  }
  posts.sort((a, b) => (b.day || 0) - (a.day || 0) || b.id.localeCompare(a.id));

  const douyin = [];
  const dyRoot = '/Users/ze/Desktop/抖音自媒体';
  if (fs.existsSync(dyRoot)) {
    try {
      for (const d of fs.readdirSync(dyRoot, { withFileTypes: true })) {
        if (d.isDirectory() && /^(EP\d+|BIO\d+)/i.test(d.name)) {
          const ep = d.name.match(/^(EP\d+|BIO\d+)/i)[1].toUpperCase();
          douyin.push({ id: ep, label: d.name });
        }
      }
    } catch {}
  }
  if (!douyin.length) douyin.push({ id: 'EP10', label: 'EP10 (示例期号)' });

  const rsi_lane = [
    { id: 'all', label: '全部通道 (All Lanes)' },
    { id: 'article', label: 'X 长文通道 (article)' },
    { id: 'short', label: 'X 短推通道 (short)' },
    { id: 'reply', label: '互动回复通道 (reply)' },
    { id: 'chronicle', label: '人物传通道 (chronicle)' },
    { id: 'douyin', label: '抖音一鱼多吃 (douyin)' },
  ];

  return { chronicle: chronicles, post: posts, douyin, rsi_lane };
}

export async function getNeuralState() {
  let bridgeOnline = false;
  try {
    const r = await fetch('http://127.0.0.1:4319/health', { signal: AbortSignal.timeout(600) });
    bridgeOnline = r.ok;
  } catch {}
  let persistedHistory = runHistory;
  try {
    const diskRuns = readNeuralRuns(12);
    if (diskRuns.length) persistedHistory = diskRuns;
  } catch {}
  return {
    ok: true,
    pipelines: PIPELINES,
    targets: listAvailableTargets(),
    bridgeOnline,
    activeRun: currentRun,
    history: persistedHistory.slice(0, 12),
  };
}

function appendLog(line, level = 'info', nodeId = '') {
  if (!currentRun) return;
  const entry = {
    ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    level,
    nodeId,
    text: String(line || ''),
  };
  currentRun.logs.push(entry);
  if (currentRun.logs.length > 400) currentRun.logs.shift();
  broadcast('log', { runId: currentRun.id, entry });
}

function execNodeScript(scriptRel, args, nodeId) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` };
    appendLog(`$ node ${scriptRel} ${args.join(' ')}`.trim(), 'cmd', nodeId);
    const child = spawn(process.execPath, [path.join(ROOT, scriptRel), ...args], {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeChild = child;

    const handleChunk = (buf, lvl) => {
      const lines = buf.toString('utf8').split(/\r?\n/);
      for (const l of lines) {
        if (l.trim()) appendLog(l, lvl, nodeId);
      }
    };
    child.stdout.on('data', (b) => handleChunk(b, 'info'));
    child.stderr.on('data', (b) => handleChunk(b, 'warn'));

    child.on('error', (err) => {
      activeChild = null;
      reject(err);
    });
    child.on('close', (code, signal) => {
      activeChild = null;
      if (signal) return reject(new Error(`已被信号中断 (${signal})`));
      if (code !== 0) return reject(new Error(`进程退出码 ${code}`));
      resolve();
    });
  });
}

async function runSingleNodeImpl(nodeId, target) {
  const safeTarget = path.basename(String(target || '').trim());
  switch (nodeId) {
    // Chronicles
    case 'bio_validate':
      return execNodeScript('scripts/bio_validate.mjs', [`chronicles/${safeTarget}`], nodeId);
    case 'bio_stylize':
      return execNodeScript('scripts/bio_stylize_avatar.mjs', [`chronicles/${safeTarget}`], nodeId);
    case 'bio_prompt':
      return execNodeScript('scripts/bio_prompt.mjs', [`chronicles/${safeTarget}`], nodeId);
    case 'bio_cover':
      return execNodeScript('scripts/gemini_web_image.mjs', ['--bio', `chronicles/${safeTarget}`, '--keep-tab'], nodeId);
    case 'bio_html': {
      appendLog(`⚡ 编译活态交互 HTML → chronicles/${safeTarget}/index.html`, 'cmd', nodeId);
      const r = buildChronicleHtml(safeTarget);
      appendLog(r.preservedCustom ? '✔ 保留定制活态交互页 (shadcn) 并确认完整性' : `✔ 已写入 ${path.relative(ROOT, r.path)}`, 'ok', nodeId);
      return;
    }
    case 'bio_export': {
      appendLog('⚡ 导出多期合集静态站 → dist/chronicles/', 'cmd', nodeId);
      const r = exportChroniclesSite();
      appendLog(`✔ 合集导出完成：共 ${r.exportedCount} 期 → ${r.relDir}（总站 ${r.hubUrl}）`, 'ok', nodeId);
      return;
    }
    case 'bio_bet_sync': {
      appendLog('⚡ 读取基因组先验并生成下期象限 / PK 推荐...', 'cmd', nodeId);
      const { items } = listChronicles();
      const rec = recommendNextChroniclePlan(items);
      appendLog(
        `✔ 策略 ${rec.genomeVersion} 推荐下期象限：${rec.recommendedQuadrant?.labelZh || rec.recommendedQuadrant?.arm} | 推荐 PK 组合：${rec.recommendedPkContrast?.arm || 'n/a'}`,
        'ok',
        nodeId
      );
      return;
    }

    // X Long-form Article
    case 'topics_fetch':
      return execNodeScript('scripts/fetch_topics.mjs', [], nodeId);
    case 'article_l1_gate':
      return execNodeScript('scripts/rsi/cli.mjs', ['audit', `posts/${safeTarget}`], nodeId);
    case 'tables_png':
      return execNodeScript('scripts/render_tables.mjs', [`posts/${safeTarget}`], nodeId);
    case 'cover_render':
      return execNodeScript('scripts/render_cover.mjs', [`posts/${safeTarget}`], nodeId);
    case 'bundle_build':
      return execNodeScript('scripts/build_bundle.mjs', [`posts/${safeTarget}`], nodeId);
    case 'csv_analyze': {
      await execNodeScript('scripts/analyze_csv.mjs', [], nodeId);
      appendLog('⚡ 启动 RSI 归因与提案自检周期（proposal-only · 绝不自动晋升）...', 'cmd', nodeId);
      try {
        const { runRsiCycle } = await import('./rsi/cli.mjs');
        const cycleRes = await runRsiCycle({ lane: 'all', skipAnalyze: true });
        if (cycleRes?.throttled || cycleRes?.skipped) {
          appendLog(`ℹ️ RSI 周期跳过：${cycleRes.message || cycleRes.reason || '当日配额已执行'}`, 'info', nodeId);
        } else {
          const propCount = Number(cycleRes?.newProposalsCount ?? cycleRes?.totalProposals ?? 0);
          const eligible = Number(cycleRes?.eligibleTotal ?? 0);
          const modeTag = cycleRes?.shadowOnlyMode ? ' · Shadow/Advisory Only' : '';
          appendLog(
            `✔ RSI 归因周期完成：合格样本 ${eligible} 条 · 本轮新增提案 ${propCount} 条（共 ${cycleRes?.totalProposals ?? propCount} 条${modeTag}，需人工审批晋升）`,
            'ok',
            nodeId
          );
        }
      } catch (err) {
        appendLog(`⚠️ RSI 归因周期未完成（CSV 报告已落盘）：${err?.message || err}`, 'warn', nodeId);
      }
      return;
    }

    // Douyin
    case 'dy_status':
      return execNodeScript('scripts/douyin_bridge.mjs', ['status'], nodeId);
    case 'dy_feishu':
      return execNodeScript('scripts/feishu_studio.mjs', ['status', '--episode', safeTarget], nodeId);
    case 'dy_gate':
      return execNodeScript('scripts/douyin_bridge.mjs', ['gate', '--episode', safeTarget], nodeId);
    case 'dy_render':
      return execNodeScript('scripts/douyin_bridge.mjs', ['render-master', '--episode', safeTarget], nodeId);
    case 'dy_dryrun':
      return execNodeScript('scripts/douyin_bridge.mjs', ['publish', '--episode', safeTarget, '--dry-run'], nodeId);

    // L4 · RSI Backprop DAG
    case 'rsi_csv_ingest':
      return execNodeScript('scripts/rsi/cli.mjs', ['ingest'], nodeId);
    case 'rsi_reward_attr':
      return execNodeScript('scripts/rsi/cli.mjs', ['propose', '--lane', safeTarget || 'all', '--skip-analyze'], nodeId);
    case 'rsi_replay_check':
      return execNodeScript('scripts/rsi/cli.mjs', ['replay', '--lane', safeTarget || 'all'], nodeId);
    case 'rsi_eval_gate': {
      await execNodeScript('scripts/rsi/cli.mjs', ['eval'], nodeId);
      return execNodeScript('scripts/rsi/cli.mjs', ['canary'], nodeId);
    }
    case 'rsi_canary_hitl': {
      appendLog('⏸ 反向传播已送达【人工审批门禁】—— 严格遵守人工拍板红线，绝不自动覆盖权重！', 'warn', nodeId);
      const { getRsiState } = await import('./rsi/eval_gate.mjs');
      const st = getRsiState();
      const pending = (st.hypotheses || []).filter((h) => !['promoted', 'canary', 'rejected', 'rolled_back', 'deferred'].includes(h.status));
      const ready = pending.filter((h) => !h.advisoryOnly && h.evalReport?.canPromote);
      appendLog(
        `📋 当前版本 ${st.genome.version} · 待决策建议 ${pending.length} 条（可直接采纳 ${ready.length} 条 · 观察期 ${pending.length - ready.length} 条）· 金标 ${st.goldenEval.total - st.goldenEval.failedCount}/${st.goldenEval.total}`,
        'ok',
        nodeId
      );
      return { awaitingHuman: true };
    }

    default:
      throw new Error(`未知节点: ${nodeId}`);
  }
}

export function startNeuralRun({ pipelineId, target, nodeIds = null, skipIds = [] } = {}) {
  if (currentRun && currentRun.status === 'running') {
    const err = new Error('当前已有神经流水线正在串行执行，请等待完成或先点击停止（严禁并行渲染）');
    err.statusCode = 409;
    throw err;
  }
  const pipe = PIPELINES.find((p) => p.id === pipelineId);
  if (!pipe) {
    const err = new Error(`未找到流水线: ${pipelineId}`);
    err.statusCode = 400;
    throw err;
  }
  const targets = listAvailableTargets()[pipe.targetType] || [];
  const chosenTarget = String(target || targets[0]?.id || '').trim();
  if (!chosenTarget && pipe.targetType !== 'none') {
    const err = new Error('请先选择目标人物 / 文章 / 期号');
    err.statusCode = 400;
    throw err;
  }

  const skipSet = new Set(Array.isArray(skipIds) ? skipIds : []);
  const filterSet = Array.isArray(nodeIds) && nodeIds.length ? new Set(nodeIds) : null;

  const nodeStates = {};
  for (const n of pipe.nodes) {
    const willRun = filterSet ? filterSet.has(n.id) : !skipSet.has(n.id);
    nodeStates[n.id] = {
      status: willRun ? 'queued' : 'skipped',
      ms: 0,
      error: '',
    };
  }

  const run = {
    id: `run_${Date.now().toString(36)}`,
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    target: chosenTarget,
    mode: filterSet && filterSet.size === 1 ? 'single' : 'chain',
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: '',
    totalMs: 0,
    aborted: false,
    nodeStates,
    logs: [],
  };
  currentRun = run;
  broadcast('run-start', { run });

  // Execute strictly serially in background
  (async () => {
    const t0 = Date.now();
    appendLog(`🚀 启动【${pipe.name}】 · 目标: ${chosenTarget} (${run.mode === 'single' ? '单节点点射' : '全链前向传播'})`, 'ok');
    let failed = false;
    let awaitingHuman = false;

    for (const n of pipe.nodes) {
      if (run.aborted) break;
      const st = run.nodeStates[n.id];
      if (!st || st.status !== 'queued') continue;

      st.status = 'running';
      const nt0 = Date.now();
      broadcast('node-update', { runId: run.id, nodeId: n.id, state: st });
      try {
        const res = await runSingleNodeImpl(n.id, chosenTarget);
        const isHitlPause = Boolean(n.hitlGate || res?.awaitingHuman);
        st.status = isHitlPause ? 'awaiting_human' : 'done';
        st.ms = Date.now() - nt0;
        if (isHitlPause) awaitingHuman = true;
        broadcast('node-update', { runId: run.id, nodeId: n.id, state: st });
      } catch (err) {
        st.status = run.aborted ? 'skipped' : 'error';
        st.ms = Date.now() - nt0;
        st.error = err.message || String(err);
        appendLog(`❌ 节点 [${n.title}] 熔断停止：${st.error}`, 'err', n.id);
        broadcast('node-update', { runId: run.id, nodeId: n.id, state: st });
        failed = true;
        break;
      }
    }

    run.totalMs = Date.now() - t0;
    run.finishedAt = new Date().toISOString();
    run.status = run.aborted ? 'aborted' : failed ? 'error' : awaitingHuman ? 'awaiting_human' : 'done';
    appendLog(
      run.status === 'done'
        ? `✅ 神经链执行完成！总耗时 ${(run.totalMs / 1000).toFixed(2)}s`
        : run.status === 'awaiting_human'
          ? `⏸ 反向传播完成，已停在人工审批门禁 (${(run.totalMs / 1000).toFixed(2)}s) — 请在下方审批台查看 Diff 并拍板`
          : run.status === 'aborted'
            ? `⏹ 已手动熔断停止 (${(run.totalMs / 1000).toFixed(2)}s)`
            : `⚠️ 流水线已在异常节点熔断 (${(run.totalMs / 1000).toFixed(2)}s)`,
      run.status === 'done' ? 'ok' : run.status === 'awaiting_human' ? 'warn' : 'err'
    );

    const historyEntry = {
      id: run.id,
      pipelineId: run.pipelineId,
      pipelineName: run.pipelineName,
      target: run.target,
      mode: run.mode,
      status: run.status,
      totalMs: run.totalMs,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    };
    runHistory.unshift(historyEntry);
    if (runHistory.length > 20) runHistory.length = 20;
    try {
      appendNeuralRun(historyEntry);
    } catch {}

    broadcast('run-end', { run, history: runHistory.slice(0, 12) });
  })();

  return run;
}

export function stopNeuralRun() {
  if (!currentRun || currentRun.status !== 'running') {
    return { ok: true, stopped: false };
  }
  currentRun.aborted = true;
  if (activeChild) {
    try {
      activeChild.kill('SIGTERM');
    } catch {}
  }
  return { ok: true, stopped: true, runId: currentRun.id };
}
