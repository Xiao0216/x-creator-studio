#!/usr/bin/env node
/**
 * 页面内 X 长文 / 短推双模创作生成引擎（支持 4 种引擎无缝切换）
 * 1. builtin    : 零依赖内置蓝图结构化引擎（0.1 秒即出，严格遵循 VOICE_PROFILE + de_ai_writing + 8 红线）
 * 2. claude-cli : 调用本机已登录 Claude Code CLI（免配 API Key）
 * 3. codex-cli  : 调用本机已登录 Codex CLI（免配 API Key）
 * 4. custom-api : 调用用户本地配置的 OpenAI 兼容 API（data/ai/config.json，已加入 .gitignore 永不上传）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AI_PATTERNS, auditShortPost, generateShortPostVariants, inspectPostEvidenceConsolidated } from './audit_post.mjs';
import { createPostFolder } from './new_post.mjs';
import { renderTablesForPost } from './render_tables.mjs';
import { buildPublishBundle } from './build_bundle.mjs';
import { callAgyWarm } from './agy_warm.mjs';
import { loadGenome } from './rsi/genome.mjs';
import { appendEpisode } from './rsi/episodes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AI_DIR = path.join(ROOT, 'data', 'ai');
export const AI_CONFIG_PATH = path.join(AI_DIR, 'config.json');
const POSTS_DIR = path.join(ROOT, 'posts');

function getGenerationGenome() {
  try {
    return loadGenome()?.generation || {};
  } catch {
    return {};
  }
}

export function buildLearnedHintsBlock(maxChars = 600) {
  const gen = getGenerationGenome();
  const hints = Array.isArray(gen.learnedHints) ? gen.learnedHints : [];
  const cleaned = hints
    .map((h) => String(h || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((h) => (h.startsWith('-') ? h : `- ${h}`));
  if (!cleaned.length) return '';
  let body = cleaned.join('\n');
  if (body.length > maxChars) {
    body = body.slice(0, maxChars).trimEnd();
  }
  return `\n\n【RSI 动态习得补充提示（受限于上方不可变规范，≤${maxChars}字）】\n${body}`;
}

function findBinary(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return '';
}

export function getBinaries() {
  const pathDirs = String(process.env.PATH || '').split(':').filter(Boolean);
  const agy = findBinary([
    path.join(os.homedir(), '.local', 'bin', 'agy'),
    '/Users/ze/.local/bin/agy',
    ...pathDirs.map((d) => path.join(d, 'agy')),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ]);
  const claude = findBinary([
    '/Users/ze/.nvm/versions/node/v20.11.1/bin/claude',
    ...pathDirs.map((d) => path.join(d, 'claude')),
    '/usr/local/bin/claude',
    '/opt/homebrew/bin/claude',
  ]);
  const codex = findBinary([
    '/Users/ze/.nvm/versions/node/v20.11.1/bin/codex',
    ...pathDirs.map((d) => path.join(d, 'codex')),
    '/usr/local/bin/codex',
    '/opt/homebrew/bin/codex',
  ]);
  return { agy, claude, codex };
}

export function loadAiConfig(configPath = AI_CONFIG_PATH) {
  const defaults = { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '', defaultEngine: 'builtin' };
  if (!fs.existsSync(configPath)) {
    return { ...defaults };
  }
  try {
    const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return {
      ...saved,
      baseUrl: saved.baseUrl || defaults.baseUrl,
      model: saved.model || defaults.model,
      apiKey: saved.apiKey || '',
      defaultEngine: saved.defaultEngine || defaults.defaultEngine,
    };
  } catch {
    return { ...defaults };
  }
}

export function saveAiConfig({ baseUrl, model, apiKey, clearApiKey, defaultEngine } = {}) {
  fs.mkdirSync(AI_DIR, { recursive: true });
  const cur = loadAiConfig();
  const cleanBaseUrl = baseUrl !== undefined ? String(baseUrl).trim() : '';
  const cleanModel = model !== undefined ? String(model).trim() : '';
  const cleanKey = apiKey !== undefined ? String(apiKey).trim() : '';
  let nextApiKey = cur.apiKey;
  if (clearApiKey === true) {
    nextApiKey = '';
  } else if (cleanKey && cleanKey !== '********') {
    nextApiKey = cleanKey;
  }
  const validEngines = new Set(['builtin', 'agy-helium', 'agy-neon', 'agy-neon-high', 'claude-cli', 'codex-cli', 'custom-api']);
  const nextDefaultEngine =
    defaultEngine !== undefined && validEngines.has(String(defaultEngine).trim())
      ? String(defaultEngine).trim()
      : (cur.defaultEngine || 'builtin');

  const next = {
    ...cur,
    baseUrl: cleanBaseUrl || cur.baseUrl,
    model: cleanModel || cur.model,
    apiKey: nextApiKey,
    defaultEngine: nextDefaultEngine,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AI_CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return getAvailableAiEngines();
}

export function getAvailableAiEngines() {
  const bins = getBinaries();
  const cfg = loadAiConfig();
  return {
    defaultEngine: cfg.defaultEngine || 'builtin',
    engines: [
      {
        id: 'builtin',
        label: '⚡ 内置蓝图引擎（0延迟即时出稿）',
        available: true,
        desc: '纯本地规则 + 个人口吻 + 去 AI 味模板，0.1 秒即出结构完整长文或 5 套短推。',
      },
      {
        id: 'claude-cli',
        label: '🤖 本机 Claude Code 深度写作（免配 Key）',
        available: Boolean(bins.claude),
        desc: bins.claude ? `已检测到本机 CLI (${path.basename(bins.claude)})，直接深度写稿。` : '未检测到 claude CLI',
      },
      {
        id: 'codex-cli',
        label: '🤖 本机 Codex CLI 深度写作（免配 Key）',
        available: Boolean(bins.codex),
        desc: bins.codex ? `已检测到本机 CLI (${path.basename(bins.codex)})，直接深度写稿。` : '未检测到 codex CLI',
      },
      {
        id: 'custom-api',
        label: `🔌 自定义 API (${cfg.model || 'OpenAI 兼容'})`,
        available: Boolean(cfg.apiKey),
        desc: cfg.apiKey ? `已配置本地 Key (${cfg.baseUrl})，仅存本地 .gitignore 不上传。` : '点「引擎配置」填入 DeepSeek / OpenAI 等 Key 即可启用。',
      },
    ],
    customConfig: {
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: Boolean(cfg.apiKey),
    },
  };
}

function getNextDayNumber() {
  const idxPath = path.join(POSTS_DIR, 'index.json');
  if (!fs.existsSync(idxPath)) return 1;
  try {
    const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    if (idx.posts?.length) {
      return Math.max(...idx.posts.map((p) => Number(p.day) || 0)) + 1;
    }
  } catch {}
  return 1;
}

function resolveBoundPostMeta(input = {}) {
  const postId = input.postId ? path.basename(String(input.postId)) : '';
  let boundMeta = null;
  if (postId) {
    const mp = path.join(POSTS_DIR, postId, 'meta.json');
    if (fs.existsSync(mp)) {
      try { boundMeta = JSON.parse(fs.readFileSync(mp, 'utf8')); } catch {}
    }
  }
  const explicitDay = Number(input.day);
  const boundDay = Number(boundMeta?.day);
  const dayNum = (Number.isFinite(explicitDay) && explicitDay > 0)
    ? explicitDay
    : (Number.isFinite(boundDay) && boundDay > 0 ? boundDay : getNextDayNumber());
  const rawTopic = String(input.topic || boundMeta?.shortTitle || '').trim();
  // Strip any existing "Day N/90 实测｜..." prefix so regenerating an existing draft never double-prefixes
  const cleanTopic = rawTopic
    .replace(/^Day\s*\d+(?:\s*\/\s*\d+)?\s*(?:实测)?[：:｜|·\-\s]*/i, '')
    .replace(/（附完整实测步骤与提示词）$/, '')
    .replace(/：我把真实跑分、踩坑和抄作业配置全摊开了$/, '')
    .trim();
  return {
    dayNum,
    topic: cleanTopic || boundMeta?.shortTitle || '本机真机实测热门开源 AI 工具',
    sourceUrl: String(input.sourceUrl ?? boundMeta?.sourceUrl ?? '').trim(),
    category: input.category || boundMeta?.category || 'ai-lab',
  };
}

function readRuleSnippet(relPath, maxLen = 12000) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return '';
  const content = fs.readFileSync(full, 'utf8');
  if (!Number.isFinite(maxLen) || maxLen <= 0 || content.length <= maxLen) return content;
  // Avoid cutting mid-sentence/mid-line when a cap is hit
  const sliced = content.slice(0, maxLen);
  const lastBreak = Math.max(sliced.lastIndexOf('\n'), sliced.lastIndexOf('。'));
  return lastBreak > maxLen * 0.7 ? sliced.slice(0, lastBreak + 1) : sliced;
}

function runExecText(bin, args, timeoutMs = 95000, opts = {}) {
  const maxBuffer = 4 * 1024 * 1024;
  const failFastOnServerRetry = Boolean(opts.failFastOnServerRetry);
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    const child = spawn(bin, args, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    const killChild = () => {
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 1500).unref();
    };

    const timer = setTimeout(() => {
      killChild();
      finish(new Error(`CLI 执行超时 (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    const checkFailFast = (text) => {
      if (!failFastOnServerRetry) return;
      const plain = text.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');
      if (/(?:Server error\s*·\s*retrying|Overloaded|rate[_ ]limit).*attempt\s+[2-9]/i.test(plain)) {
        killChild();
        finish(new Error(`上游服务暂时异常重试中: ${plain.trim().slice(-200)}`));
      }
    };

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > maxBuffer) {
        killChild();
        finish(new Error('CLI 输出超过缓冲区限制'));
      }
      checkFailFast(stdout);
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > maxBuffer) {
        stderr = stderr.slice(-maxBuffer);
      }
      checkFailFast(stderr);
    });

    child.on('error', (err) => {
      finish(new Error((err.message || 'CLI 启动失败').slice(0, 320)));
    });

    child.on('close', (code) => {
      if (code !== 0) {
        finish(new Error((stderr || stdout || `CLI 退出码 ${code}`).trim().slice(0, 320)));
        return;
      }
      finish(null, stdout.trim());
    });
  });
}

export async function callLlmEngine(engine, systemPrompt, userPrompt, options = {}) {
  const bins = options.binaries || getBinaries();
  const fullPrompt = `${systemPrompt}\n\n---\n\n${userPrompt}`;
  const hasExplicitTimeout = Number(options.timeoutMs) > 0;
  const timeoutMs = hasExplicitTimeout ? Number(options.timeoutMs) : 110000;

  const agyModels = {
    'agy-helium': { model: 'gemini-helium-low', printTimeout: '55s', defaultTimeout: 60000 },
    'agy-neon': { model: 'gemini-4-neon-low', printTimeout: '75s', defaultTimeout: 85000 },
    'agy-neon-high': { model: 'gemini-4-neon-high', printTimeout: '110s', defaultTimeout: 120000 },
  };

  if (agyModels[engine]) {
    if (!bins.agy) throw new Error('本机未检测到 agy CLI');
    const spec = agyModels[engine];
    const effTimeout = hasExplicitTimeout ? timeoutMs : spec.defaultTimeout;
    if (options.useWarm !== false) {
      return await callAgyWarm({
        bin: bins.agy,
        model: spec.model,
        systemPrompt,
        userPrompt,
        timeoutMs: effTimeout,
        cacheKey: options.cacheKey || '',
      });
    }
    const extraArgs = Array.isArray(options.agyArgs) ? options.agyArgs : [];
    return await runExecText(
      bins.agy,
      [
        '-p',
        fullPrompt,
        '--model',
        spec.model,
        '--disable-slash-commands',
        '--output-format',
        'text',
        '--print-timeout',
        spec.printTimeout,
        ...extraArgs,
      ],
      effTimeout,
      { failFastOnServerRetry: Boolean(options.failFastOnServerRetry) }
    );
  }

  if (engine === 'claude-cli') {
    if (!bins.claude) throw new Error('本机未检测到 claude CLI');
    const extraArgs = Array.isArray(options.claudeArgs) ? options.claudeArgs : [];
    return await runExecText(
      bins.claude,
      ['-p', fullPrompt, '--output-format', 'text', ...extraArgs],
      timeoutMs,
      { failFastOnServerRetry: Boolean(options.failFastOnServerRetry) }
    );
  }

  if (engine === 'codex-cli') {
    if (!bins.codex) throw new Error('本机未检测到 codex CLI');
    const extraArgs = Array.isArray(options.codexArgs) ? options.codexArgs : [];
    return await runExecText(
      bins.codex,
      ['exec', '--skip-git-repo-check', ...extraArgs, fullPrompt],
      timeoutMs,
      { failFastOnServerRetry: Boolean(options.failFastOnServerRetry) }
    );
  }

  if (engine === 'custom-api') {
    const cfg = options.config || loadAiConfig();
    if (!cfg.apiKey) throw new Error('请先点击「AI 引擎配置」填写 API Key');
    const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const ctrl = new AbortController();
    const apiTimeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 90000;
    const timer = setTimeout(() => ctrl.abort(), apiTimeout);
    try {
      const fetchImpl = options.fetchImpl || fetch;
      const res = await fetchImpl(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model || 'deepseek-chat',
          temperature:
            options.temperature ??
            Math.max(0.3, Math.min(0.85, Number(getGenerationGenome().temperature) || 0.7)),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`API HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error('API 返回内容为空');
      return String(content).trim();
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`未知生成引擎: ${engine}`);
}

export function extractJsonBlock(text = '') {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function buildBuiltinLongArticle(input = {}) {
  const {
    verdict = '',
    metrics = '',
    pitfalls = '',
  } = input;
  const bound = resolveBoundPostMeta(input);
  const dayNum = bound.dayNum;
  const titleCore = bound.topic;
  const sourceUrl = bound.sourceUrl;
  const category = bound.category;
  const articleTitle = `Day ${dayNum}/90 实测｜${titleCore}：我把真实跑分、踩坑和抄作业配置全摊开了`;
  const verdictLine = String(verdict || '').trim() || '真机跑通确实省了不少事，但有几个关键门槛和隐藏坑，全网搬运帖压根没提。';
  const metricList = String(metrics || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pitfallList = String(pitfalls || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const hasRealMetrics = metricList.length > 0;
  const hasRealPitfalls = pitfallList.length > 0;
  const safeMetrics = hasRealMetrics
    ? metricList
    : [
        '[待真机实测] 测试硬件与本地环境版本（在 02_lab/ 实跑后填入）',
        '[待真机实测] 冷启动耗时（秒）与峰值内存/显存（GB）',
        '[待真机实测] 与同类方案的关键对比结果（附日志留档）',
      ];
  const safePitfalls = hasRealPitfalls
    ? pitfallList
    : [
        '[待补充实测坑点] 记录环境安装或依赖版本报错与具体解法',
        '[待补充协议/硬件门槛] 核对默认权重或仓库开源协议及显存要求',
      ];

  const today = new Date().toISOString().slice(0, 10);
  const introLine = hasRealMetrics
    ? `说实话，前两天刷到全网都在吹「${titleCore}」，我第一反应不是跟着转发，而是先把它拉到本机真机跑了一遍。`
    : `（草稿提示：当前尚未填入本地实测日志，以下为写作框架，请在 02_lab/ 真机跑通后替换 [待真机实测] 占位符再定稿发布。）\n\n看到大家都在讨论「${titleCore}」，我准备把它拉到本机真机跑一遍：显存吃多少、跑起来慢不慢、有哪些报错坑、值不值得放进日常工作流。`;

  const markdown = `---
title: "${articleTitle.replace(/"/g, '\\"')}"
day: ${dayNum}
date: "${today}"
category: "${category}"
source: "${sourceUrl}"
---

${introLine}

我一个普通 3 年前端开发，拼熬夜抢首发肯定干不过全职资讯号。既然拼不了手速，就老老实实把大家真想抄作业的东西亲手测透。

核心结论：${verdictLine}

看完这篇长文，你能直接带走三样东西：
- 一份**本机真机跑出来的真实指标与横向对比**（不搬运官方 PPT）
- 一套**按步照抄就能跑通的搭建步骤与排障清单**
- 提前帮你避开 **${safePitfalls.length} 个高频关键坑点**

## 一、为什么值得测：它跟同类方案到底差在哪

信息流里吹得天花乱坠的工具每天都有，但真正能留下来天天用的，往往只看三件事：上手门槛低不低、本机资源吃得住吃不住、跑出来的结果稳不稳定。

把最关键的测评维度整理成下面这张对照表（落盘时工作台会自动把这张表转成高清暗色卡片图）：

| 测评维度 | 实测记录 / 待验证项 | 实操建议 |
| --- | --- | --- |
| 核心体验总评 | ${verdictLine.slice(0, 34)} | 建议先跑最小示例再进生产 |
| 硬核指标 #1 | ${(safeMetrics[0] || '[待真机实测]').slice(0, 36)} | 优先确认本机内存/环境 |
| 硬核指标 #2 | ${(safeMetrics[1] || '[待真机实测]').slice(0, 36)} | 保留日志方便排障 |
| 关键避坑点 | ${(safePitfalls[0] || '[待补充实测坑点]').slice(0, 36)} | 动手前先看第三部分 |

## 二、从零手把手实测步骤（照着敲就行）

### 第 1 步：准备干净环境，避开版本冲突
先把参考源码或工具拉到独立目录里跑，别直接污染全局环境。${sourceUrl ? `参考一手入口见 [项目主页](${sourceUrl})。` : ''}

\`\`\`bash
# 1. 新建独立实测目录（建议放当日 02_lab/ 下方便留档）
mkdir -p lab_test && cd lab_test

# 2. 按官方文档完成最小安装并打印版本留档
# （将真实执行命令与输出截图存为 03_assets/01_setup.png）
\`\`\`

![本地环境搭建与首次运行实测截图](03_assets/01_setup.png)

### 第 2 步：实跑核心场景，把真实数字记下来
围绕大家最关心的几个高频场景逐项记录测试结果：

${safeMetrics.map((m, idx) => `${idx + 1}. **实测项 ${idx + 1}**：${m}`).join('\n')}

![核心指标真机运行输出截图](03_assets/02_benchmark.png)

## 三、动手前一定要看的踩坑记录

真正省时间的其实是提前避开高频报错：

${safePitfalls.map((p, idx) => `### 坑点 ${idx + 1}：${p}\n- **现场表现**：直接按默认方式跑容易在这里卡住或效果打折。\n- **处理建议**：先把配置项和依赖对齐，按上面第 2 步的最小可复现参数先跑通，再逐步放大输入规模。`).join('\n\n')}

## 四、什么人值得装、什么场景别碰

- **建议上手**：手里有 Mac（16GB+）或独显机器，想把「${titleCore}」接进自己日常 AI / 多 Agent 工作流里提效的人。
- **建议观望**：只想开箱点两下零配置直接商用的朋友，动手前务必先看清开源协议和硬件门槛。

---

这是我在三亚边看海边做 **「X 90 天手搓公开实验」的 Day ${dayNum}/90**。

所有实测命令、配置参数和排障笔记我都会同步留档，如果你照着跑的时候遇到报错，直接把报错截图贴在评论区一起排查。
`;

  const teasers = [
    `别光看别人吹 ${titleCore} 了，我把本机真机实测的坑全踩了一遍。\n\n${verdictLine}\n\n${safeMetrics.slice(0, 3).map((m) => `• ${m}`).join('\n')}\n\n完整搭建步骤、实测对比表和避坑清单全写进 Day ${dayNum}/90 长文了（开源地址放 1 楼）👇`,
    `花了一下午在 M2 16GB 上把 ${titleCore} 从零跑通，顺手避开了 ${safePitfalls.length} 个大坑。\n\n最大避坑点：${safePitfalls[0]}\n\n不想自己踩雷瞎排查的，直接看下面这篇保姆级真机实测长文，照着步骤抄作业就行 👇`,
    `Day ${dayNum}/90 公开实验实测交作业：${titleCore}。\n\n不转二手通稿，直接上真机硬指标 + 踩坑解法 + 可复制配置。完整长文在下方，跑不通直接评论区贴报错我帮你看 👇`,
  ];

  const replyText = sourceUrl
    ? `一手参考 / 开源项目直达放 1 楼（防主推降权）：\n${sourceUrl}\n\n长文里提到的实测日志和配置我都留了档，实操卡在哪一步直接回复报错。`
    : `Day ${dayNum}/90 实测补充：完整配置和跑分细节都在主贴长文里，遇到环境报错直接评论区贴图我帮你排查。`;

  const clipText = `昨天发完「${titleCore}」长文，把大家最关心的 1 个大坑单独拎出来说：${safePitfalls[0]}。\n\n完整 0 踩坑图文步骤在原长文里，还没收藏的直接点下方引用抄作业 👇`;

  return {
    engine: 'builtin',
    day: dayNum,
    shortTitle: titleCore.slice(0, 14),
    articleTitle,
    category,
    sourceUrl,
    markdown,
    teasers,
    replyText,
    clipText,
    teaserAudit: auditShortPost(teasers[0]),
  };
}

export async function generateLongArticle(input = {}) {
  const engine = input.engine || 'builtin';
  const bound = resolveBoundPostMeta(input);
  const normalizedInput = {
    ...input,
    day: bound.dayNum,
    topic: bound.topic,
    sourceUrl: bound.sourceUrl,
    category: bound.category,
  };
  if (engine === 'builtin') {
    return buildBuiltinLongArticle(normalizedInput);
  }

  const dayNum = bound.dayNum;
  const voice = readRuleSnippet('rules/VOICE_PROFILE.md', 12000);
  const deai = readRuleSnippet('rules/de_ai_writing.md', 12000);
  const blueprint = readRuleSnippet('rules/article_blueprint.md', 12000);
  const learnedHintsBlock = buildLearnedHintsBlock(600);
  const lenCfg = getGenerationGenome().lengthTargets || {};
  const longMin = Number(lenCfg.articleMinChars) || 2000;
  const longMax = Number(lenCfg.articleMaxChars) || 3500;

  const systemPrompt = `你是 @Jinshen0716（Hush-Ai，3年前端开发，在三亚做「X 90天手搓公开实验」）的专属长文联合创作者。
你必须严格遵守以下写作规范，严禁编造未提供的硬件/跑分数据（缺失指标请用 [待补充实测数据] 占位），严禁出现「综上所述」「不仅如此」「作为AI」「不是…而是…」「你觉得呢？评论区告诉我」等 AI 味与低质钓评论套话：

【个人口吻档案】
${voice}

【去 AI 味红线】
${deai}

【X 长文结构蓝图】
${blueprint}${learnedHintsBlock}

输出必须是严格合法的 JSON（不要输出其他解释文字），格式如下：
{
  "articleTitle": "吸引人的 X 长文标题（带 Day ${dayNum}/90）",
  "shortTitle": "6-14字简短文件夹名",
  "markdown": "完整 ${longMin}-${longMax} 字 Markdown 正文（含 ## 和 ### 标题、1张 Markdown 对比表、实操步骤、踩坑复盘与自然结尾）",
  "teasers": ["外层引流主推1（首行钩子后空一行，无外链，<=280加权字符）", "外层引流主推2", "外层引流主推3"],
  "replyText": "1楼自评（放项目链接与补充说明）",
  "clipText": "次日自引用泵血短推"
}`;

  const userPrompt = `请基于以下素材，为 Day ${dayNum}/90 创作一篇高收藏（目标收藏 ≥ 点赞）X 长文：
- 选题名称：${bound.topic}
- 参考链接：${bound.sourceUrl || '无'}
- 真实总评/立场：${input.verdict || '真机实测，不转二手通稿'}
- 实测硬指标：
${input.metrics || '（请根据选题写出真实测试步骤框架，未提供的具体数值用 [待真机实测] 标注）'}
- 踩坑与劝退点：
${input.pitfalls || '（请结合同类开源工具常见环境/显存/协议坑点给出务实提醒）'}`;

  const rawOut = await callLlmEngine(engine, systemPrompt, userPrompt);
  const parsed = extractJsonBlock(rawOut);
  if (!parsed || !parsed.markdown) {
    // Graceful fallback: wrap raw markdown returned by LLM
    const fallback = buildBuiltinLongArticle(normalizedInput);
    return {
      ...fallback,
      engine,
      markdown: rawOut.length > 300 ? rawOut : fallback.markdown,
      note: '模型返回了纯文本 Markdown，已自动补全引流主推与 1 楼自评。',
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const title = parsed.articleTitle || `Day ${dayNum}/90｜${bound.topic}`;
  const bodyMd = parsed.markdown.startsWith('---')
    ? parsed.markdown
    : `---\ntitle: "${title.replace(/"/g, '\\"')}"\nday: ${dayNum}\ndate: "${today}"\ncategory: "${bound.category}"\nsource: "${bound.sourceUrl}"\n---\n\n${parsed.markdown}`;

  const teasers = Array.isArray(parsed.teasers) && parsed.teasers.length ? parsed.teasers : buildBuiltinLongArticle(normalizedInput).teasers;
  return {
    engine,
    day: dayNum,
    shortTitle: (parsed.shortTitle || bound.topic || '新实测长文').slice(0, 16),
    articleTitle: title,
    category: bound.category,
    sourceUrl: bound.sourceUrl,
    markdown: bodyMd,
    teasers,
    replyText: parsed.replyText || (bound.sourceUrl ? `开源地址放 1 楼：\n${bound.sourceUrl}` : ''),
    clipText: parsed.clipText || '',
    teaserAudit: auditShortPost(teasers[0] || ''),
  };
}

export async function generateSmartShortPosts(input = {}) {
  const engine = input.engine || 'builtin';
  if (engine === 'builtin') {
    return { engine: 'builtin', variants: generateShortPostVariants(input) };
  }

  const voice = readRuleSnippet('rules/VOICE_PROFILE.md', 12000);
  const learnedHintsBlock = buildLearnedHintsBlock(600);
  const shortMax = Number(getGenerationGenome().lengthTargets?.shortMaxWeighted) || 280;
  const systemPrompt = `你是 @Jinshen0716（3年前端、在三亚做 X 90天公开实验）的短推联合编辑。
必须严守：
1. 首行钩子 ≤ 25 字，首行后面必须空一行，单条目标 ≤ ${shortMax} 加权字符；
2. 主推文绝不放任何 http 链接（外链放 replyText）；
3. 严禁「作为AI」「综上所述」「不是…而是…」「你觉得呢？评论区告诉我」「全网唯一」等 AI 味、装腔词与空洞钓评论；
4. 必须站在读者时间这边，提供至少 2 项价值（一手真相 / 避坑省弯路 / 马上能用）。
【口吻参考】
${voice}${learnedHintsBlock}

只输出严格 JSON：
{
  "variants": [
    { "id": "ai-contrast", "label": "🤖 AI 深度改写 · 反差大实话", "formula": "反差钩子+硬指标+避坑", "mainText": "...", "replyText": "..." },
    { "id": "ai-steps", "label": "🤖 AI 深度改写 · 3 步抄作业", "formula": "3步实操清单", "mainText": "...", "replyText": "..." },
    { "id": "ai-compact", "label": "🤖 AI 深度改写 · ≤280 一屏高收藏", "formula": "一屏无折叠硬核清单", "mainText": "...", "replyText": "..." }
  ]
}`;

  const userPrompt = `请围绕以下真实素材写出 3 条风格各异、可直接发 X 的高质量短推：
- 对象：${input.topic || '开源 AI 工具'}
- 链接（放 1 楼）：${input.repoUrl || input.sourceUrl || '无'}
- 总评：${input.verdict || ''}
- 实测硬指标：${input.metrics || ''}
- 避坑点：${input.pitfalls || ''}`;

  const rawOut = await callLlmEngine(engine, systemPrompt, userPrompt);
  const parsed = extractJsonBlock(rawOut);
  if (!parsed || !Array.isArray(parsed.variants) || !parsed.variants.length) {
    throw new Error('模型未返回规范 JSON，请改用内置引擎或重试');
  }

  return {
    engine,
    variants: parsed.variants.map((v, i) => ({
      id: v.id || `ai_${i}`,
      label: v.label || `🤖 AI 生成版 #${i + 1}`,
      formula: v.formula || engine,
      mainText: String(v.mainText || '').trim(),
      replyText: String(v.replyText || '').trim(),
      audit: auditShortPost(v.mainText || ''),
    })),
  };
}

function syncMarkdownFrontmatterTitle(markdown, finalTitle) {
  const escaped = String(finalTitle || '').replace(/"/g, '\\"');
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(markdown)) {
    return markdown.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (full, inner) => {
      if (/^title\s*:/m.test(inner)) {
        return `---\n${inner.replace(/^title\s*:.*$/m, `title: "${escaped}"`)}\n---`;
      }
      return `---\ntitle: "${escaped}"\n${inner}\n---`;
    });
  }
  return `---\ntitle: "${escaped}"\n---\n\n${markdown}`;
}

function inspectEvidenceGate(postDir, markdown) {
  return inspectPostEvidenceConsolidated(postDir, markdown);
}

function logArticleEditDiffPreference(postDir, postId, finalMd) {
  try {
    const rawDraftPath = path.join(postDir, '04_draft_raw.md');
    if (!fs.existsSync(rawDraftPath)) return;
    const before = fs.readFileSync(rawDraftPath, 'utf8').trim();
    const after = String(finalMd || '').trim();
    if (!before || !after || before === after) return;
    const beforeHits = AI_PATTERNS.flatMap((r) => [...before.matchAll(r.regex)].map((m) => m[0]));
    const afterHits = new Set(AI_PATTERNS.flatMap((r) => [...after.matchAll(r.regex)].map((m) => m[0])));
    const removedAiPhrases = [...new Set(beforeHits.filter((h) => !afterHits.has(h)))].slice(0, 12);
    const maxLen = Math.max(before.length, after.length, 1);
    const lengthDelta = after.length - before.length;
    const approxEditRatio = Number(Math.min(1, (Math.abs(lengthDelta) + removedAiPhrases.length * 6) / maxLen).toFixed(4));
    appendEpisode({
      type: 'inner_preference',
      kind: 'inner_preference',
      editKind: 'article_draft_to_final',
      lane: 'article',
      refId: postId,
      lengthDelta,
      approxEditRatio,
      removedAiPhrases,
    });
  } catch {}
}

export function saveGeneratedArticleToPost({
  shortTitle,
  articleTitle,
  day,
  category = 'ai-lab',
  sourceUrl = '',
  markdown = '',
  teasers = [],
  replyText = '',
  clipText = '',
}) {
  const cleanMd = String(markdown || '').trim();
  if (!cleanMd) {
    const err = new Error('长文正文不能为空');
    err.statusCode = 400;
    throw err;
  }
  const finalTitle = String(articleTitle || shortTitle || '新实测长文').trim();
  const created = createPostFolder({
    title: shortTitle || finalTitle.slice(0, 14) || '新实测长文',
    day: Number(day) || getNextDayNumber(),
    category,
    source: sourceUrl,
  });

  // Single source of truth for title: sync frontmatter, meta.json, index.json, and offline bundle (#05)
  const syncedMd = syncMarkdownFrontmatterTitle(cleanMd, finalTitle);
  const mdPath = path.join(created.postDir, '06_final_article.md');
  fs.writeFileSync(mdPath, syncedMd, 'utf8');
  logArticleEditDiffPreference(created.postDir, created.folderName, syncedMd);

  // Render any Markdown tables into HD PNG cards first
  let tables = [];
  try {
    tables = renderTablesForPost(created.postDir);
  } catch {}

  const evidence = inspectEvidenceGate(created.postDir, syncedMd);

  const metaPath = path.join(created.postDir, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  meta.type = 'article';
  meta.articleTitle = finalTitle;
  if (Array.isArray(teasers) && teasers.length) meta.teasers = teasers;
  if (replyText) meta.replyText = replyText;
  if (clipText) meta.clipText = clipText;
  // Evidence Gate (#08): only mark ready when zero placeholders & all referenced local images exist
  meta.status = evidence.ready ? 'ready' : 'drafting';
  meta.missingEvidence = evidence.missing;
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  // Keep posts/index.json strictly synced with finalTitle & status (#05)
  const indexPath = path.join(POSTS_DIR, 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      idx.posts = (idx.posts || []).map((p) =>
        p.id === created.folderName
          ? { ...p, articleTitle: finalTitle, shortTitle: meta.shortTitle, status: meta.status }
          : p
      );
      fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2) + '\n', 'utf8');
    } catch {}
  }

  try {
    buildPublishBundle(created.postDir);
  } catch {}

  return {
    ...created,
    meta,
    evidence,
    tablesCount: Array.isArray(tables) ? tables.length : 0,
  };
}
