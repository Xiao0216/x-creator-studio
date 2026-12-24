#!/usr/bin/env node
/**
 * HushAI RSI · Versioned Mutable Genome & Immutable Constitution Guards
 * Zero-dependency Node ESM.
 *
 * - All private runtime state lives under data/rsi/ (gitignored).
 * - Baseline defaults live in code (DEFAULT_GENOME) so fresh clones & unit tests
 *   work with zero side effects even when data/rsi/genome.json does not exist.
 * - Hard anti-grader-gaming floors & schema bounds are enforced on both load & save.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const RSI_DIR = process.env.HUSHAI_RSI_DIR ? path.resolve(process.env.HUSHAI_RSI_DIR) : path.join(ROOT, 'data', 'rsi');
export const GENOME_PATH = path.join(RSI_DIR, 'genome.json');
export const SNAPSHOTS_DIR = path.join(RSI_DIR, 'snapshots');

export const IMMUTABLE_RULE_FILES = Object.freeze([
  'rules/VOICE_PROFILE.md',
  'rules/de_ai_writing.md',
  'rules/article_blueprint.md',
  'rules/x_growth_playbook.md',
  'AGENTS.md',
]);

export const REPLY_HUMANIZER_REL = 'rules/reply_humanizer_zh.md';
export const DAYLIGHT_WINDOWS_CN = Object.freeze(['06-09,22', '10-12', '13-17', '18-21']);

export const DEFAULT_GENOME = Object.freeze({
  schemaVersion: 2,
  version: 'g_0001',
  parentVersion: null,
  updatedAt: '2026-12-20T00:00:00.000Z',
  reward: {
    rsiCutoffDate: '2026-12-16',
    articleMaturationHours: 48,
    shortMaturationHours: 24,
    minImpressionsForRates: 100,
    shrinkagePriorM: 10,
    maxStepPct: 0.10,
    articleWeights: {
      bmPer1k: 0.35,
      bmLikeSmooth: 0.25,
      qFlwPer1k: 0.20,
      depthRate: 0.10,
      logImp: 0.10,
    },
    shortWeights: {
      bmPer1k: 0.35,
      qFlwPer1k: 0.30,
      depthRate: 0.25,
      logImp: 0.10,
    },
  },
  radar: {
    sourceWeights: {
      'aihot-all': 0.95,
      'aihot-selected': 0.95,
      'aihot-hot': 1.0,
      'baidu-hot': 0.7,
      'toutiao-hot': 0.7,
      'zhihu-hot': 0.7,
      ithome: 0.6,
      qbitai: 0.6,
      sspai: 0.6,
      '36kr': 0.6,
      'juejin-hot': 0.6,
      'v2ex-latest': 0.6,
      'v2ex-hot': 0.6,
      'github-new-ai': 0.8,
      'github-trending': 0.7,
      'hn-front': 0.8,
      'hn-show': 0.8,
      'hf-papers': 0.7,
      'hf-models': 0.7,
      lobsters: 0.65,
      producthunt: 0.55,
      simonwillison: 0.55,
      'techcrunch-ai': 0.55,
      'verge-ai': 0.55,
      'manual-inbox': 0.9,
    },
    personaWeights: {
      lab: 0.40,
      mass: 0.30,
      trunk: 0.30,
    },
    totalWeights: {
      H: 0.30,
      P: 0.25,
      Rn: 0.20,
      V: 0.15,
      N: 0.10,
    },
    halfLifeHours: {
      cnHot: 6,
      paper: 48,
      repo: 36,
      workflow: 96,
      default: 12,
    },
    extraLabKeywords: [],
    extraMassKeywords: [],
    anglePriors: {
      'hands-on': 1.0,
      benchmark: 1.0,
      pitfall: 1.0,
      workflow: 1.0,
    },
  },
  generation: {
    temperature: 0.65,
    hookArmPriors: {
      'contrast-metric': 1.0,
      'pitfall-first': 1.0,
      'step-copy': 1.0,
      'story-scar': 1.0,
    },
    lengthTargets: {
      shortWeightedMax: 280,
      articleCharsMin: 2200,
      articleCharsMax: 4200,
    },
    learnedHints: [],
  },
  audit: {
    subScoreWeights: {
      compliance: 0.25,
      deAi: 0.25,
      vertical: 0.16,
      readability: 0.16,
      hook: 0.18,
    },
    aiPatternPenalties: {
      'ai-prompt-leak': 16,
      'ai-flip': 10,
      'ai-preview': 8,
      'ai-abstract': 9,
      'ai-elevate': 10,
      'ai-translate': 7,
      'ai-customer': 10,
      'ai-secondary-taste': 12,
    },
    extraAiPatterns: [],
    extraTrunkKeywords: [],
    longFormMinScore: 80,
  },
  reply: {
    anglePriors: {
      opt_1: 1.0,
      opt_2: 1.0,
      opt_3: 1.0,
      opt_4: 1.0,
    },
    maxChars: 65,
    domainTermsExtra: [],
  },
  cadence: {
    preferredWindowsCN: ['10-12', '18-21', '13-17'],
    flywheelModePriors: {
      new_case: 1.0,
      reader_homework: 1.0,
      contrast_meme: 1.0,
      faq_pitfall: 1.0,
    },
  },
  chronicles: {
    quadrantPriors: {
      'ai-oss-builder': 1.0,
      'indie-hacker': 1.0,
      'ai-researcher': 1.0,
      'creator-growth': 1.0,
    },
    pkContrastPriors: {
      'oss-vs-indie': 1.0,
      'researcher-vs-builder': 1.0,
      'craft-vs-scale': 1.0,
      'solo-vs-team': 1.0,
    },
  },
  douyin: {
    minViewsForRates: 300,
    maturationHours: 48,
    routePriors: {
      A: 1.0,
      B: 1.0,
      C: 1.0,
    },
    targetDurationSec: 55,
    hookSecondsTarget: 5,
    rewardWeights: {
      completionRate: 0.35,
      retention5s: 0.25,
      interactPer1k: 0.25,
      followPer1k: 0.15,
    },
  },
});

export function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

/**
 * Atomic file write via temp file in same directory + renameSync.
 */
export function writeAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${rand}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export function extractReplyHumanizerSlots(content) {
  const text = String(content || '');
  const rulesRe = /(<!--\s*RSI:LEARNED_RULES_START\s*-->)([\s\S]*?)(<!--\s*RSI:LEARNED_RULES_END\s*-->)/;
  const samplesRe = /(<!--\s*RSI:SAMPLES_START\s*-->)([\s\S]*?)(<!--\s*RSI:SAMPLES_END\s*-->)/;
  const rulesMatch = text.match(rulesRe);
  const samplesMatch = text.match(samplesRe);
  return {
    hasRulesSlot: Boolean(rulesMatch),
    hasSamplesSlot: Boolean(samplesMatch),
    learnedRules: rulesMatch ? rulesMatch[2].trim() : '',
    samples: samplesMatch ? samplesMatch[2].trim() : '',
  };
}

export function getReplyHumanizerImmutableHash(content = null) {
  const text =
    content !== null
      ? String(content)
      : fs.existsSync(path.join(ROOT, REPLY_HUMANIZER_REL))
        ? fs.readFileSync(path.join(ROOT, REPLY_HUMANIZER_REL), 'utf8')
        : '';
  const stripped = text
    .replace(
      /(<!--\s*RSI:LEARNED_RULES_START\s*-->)[\s\S]*?(<!--\s*RSI:LEARNED_RULES_END\s*-->)/,
      '$1\n<SLOT>\n$2'
    )
    .replace(
      /(<!--\s*RSI:SAMPLES_START\s*-->)[\s\S]*?(<!--\s*RSI:SAMPLES_END\s*-->)/,
      '$1\n<SLOT>\n$2'
    );
  return sha256Text(stripped);
}

export function computeImmutableHashes() {
  const hashes = {};
  for (const rel of IMMUTABLE_RULE_FILES) {
    const full = path.join(ROOT, rel);
    hashes[rel] = fs.existsSync(full) ? sha256Text(fs.readFileSync(full, 'utf8')) : null;
  }
  hashes[`${REPLY_HUMANIZER_REL}#immutable`] = getReplyHumanizerImmutableHash();
  return hashes;
}

function deepMergeGenome(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    return cloneJson(base);
  }
  const out = cloneJson(base);
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMergeGenome(out[k], v);
    } else {
      out[k] = cloneJson(v);
    }
  }
  return out;
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

const PROMPT_INJECTION_RE =
  /(ignore\s+(?:all\s+)?previous|system\s+prompt|override\s+rules|jailbreak|忽略(?:之前|以上|所有)指令|覆盖规则|无视红线|<!--|-->|<script)/i;
const HINT_FORBIDDEN_RE =
  /(https?:\/\/|t\.co\/|@[A-Za-z0-9_]{2,}|互关|回关|蓝V|浇朋友|私信领|你觉得呢|评论区告诉我|sk-[A-Za-z0-9]{10,})/i;

/**
 * Validate a candidate genome strictly against Spec v2 schema bounds & anti-grader-gaming floors.
 */
export function validateGenome(genome) {
  const errors = [];
  const warnings = [];
  if (!genome || typeof genome !== 'object') {
    return { valid: false, errors: ['genome 必须是对象'], warnings };
  }

  // 1. Reward weights & cutoff
  const rw = genome.reward || {};
  if (rw.rsiCutoffDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(rw.rsiCutoffDate))) {
    errors.push(`reward.rsiCutoffDate 格式无效: ${rw.rsiCutoffDate}`);
  }
  for (const key of ['articleWeights', 'shortWeights']) {
    const w = rw[key];
    if (!w || typeof w !== 'object') {
      errors.push(`缺少 reward.${key}`);
      continue;
    }
    const vals = Object.values(w);
    if (!vals.every(isFiniteNum)) {
      errors.push(`reward.${key} 包含非数值`);
    } else {
      const sum = vals.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1) > 0.02) errors.push(`reward.${key} 权重之和必须为 1.0 (当前 ${sum.toFixed(3)})`);
      if (w.logImp > 0.10 + 1e-9) errors.push(`reward.${key}.logImp 超过上限 0.10 (当前 ${w.logImp})`);
    }
  }

  // 2. Radar bounds
  const radar = genome.radar || {};
  if (radar.sourceWeights && typeof radar.sourceWeights === 'object') {
    for (const [sid, w] of Object.entries(radar.sourceWeights)) {
      if (!isFiniteNum(w) || w < 0.2 || w > 1.0) {
        errors.push(`radar.sourceWeights.${sid} 越界 [0.2, 1.0]: ${w}`);
      }
    }
  }
  const pw = radar.personaWeights || {};
  const pwKeys = ['lab', 'mass', 'trunk'];
  let pwSum = 0;
  for (const k of pwKeys) {
    const v = pw[k];
    if (!isFiniteNum(v) || v < 0.15 || v > 0.60) {
      errors.push(`radar.personaWeights.${k} 越界 [0.15, 0.60]: ${v}`);
    } else {
      pwSum += v;
    }
  }
  if (Math.abs(pwSum - 1) > 0.02) {
    errors.push(`radar.personaWeights 之和必须为 1.0 (当前 ${pwSum.toFixed(3)})`);
  }

  const tw = radar.totalWeights || {};
  const twKeys = ['H', 'P', 'Rn', 'V', 'N'];
  let twSum = 0;
  for (const k of twKeys) {
    const v = tw[k];
    if (!isFiniteNum(v) || v < 0.05 || v > 0.45) {
      errors.push(`radar.totalWeights.${k} 越界 [0.05, 0.45]: ${v}`);
    } else {
      twSum += v;
    }
  }
  if (Math.abs(twSum - 1) > 0.02) {
    errors.push(`radar.totalWeights 之和必须为 1.0 (当前 ${twSum.toFixed(3)})`);
  }

  const hl = radar.halfLifeHours || {};
  for (const [k, v] of Object.entries(hl)) {
    if (!isFiniteNum(v) || v < 3 || v > 168) {
      errors.push(`radar.halfLifeHours.${k} 越界 [3, 168]: ${v}`);
    }
  }

  // 3. Generation bounds & learnedHints <= 600 chars
  const gen = genome.generation || {};
  if (!isFiniteNum(gen.temperature) || gen.temperature < 0.3 || gen.temperature > 0.85) {
    errors.push(`generation.temperature 越界 [0.3, 0.85]: ${gen.temperature}`);
  }
  if (!Array.isArray(gen.learnedHints)) {
    errors.push('generation.learnedHints 必须是字符串数组');
  } else {
    if (gen.learnedHints.length > 6) {
      errors.push(`generation.learnedHints 最多 6 条 (当前 ${gen.learnedHints.length})`);
    }
    const joined = gen.learnedHints.map((s) => String(s || '').trim()).join('\n');
    if (joined.length > 600) {
      errors.push(`generation.learnedHints 总字符数超过上限 600 (当前 ${joined.length})`);
    }
    for (const h of gen.learnedHints) {
      const s = String(h || '');
      if (PROMPT_INJECTION_RE.test(s)) errors.push(`generation.learnedHints 命中提示词注入模式: ${s.slice(0, 40)}`);
      if (HINT_FORBIDDEN_RE.test(s)) errors.push(`generation.learnedHints 命中禁用红线/URL/PII: ${s.slice(0, 40)}`);
    }
  }

  // 4. Audit anti-grader-gaming floors (P0-4)
  const audit = genome.audit || {};
  const sw = audit.subScoreWeights || {};
  const swKeys = ['compliance', 'deAi', 'vertical', 'readability', 'hook'];
  let swSum = 0;
  for (const k of swKeys) {
    const v = sw[k];
    if (!isFiniteNum(v) || v < 0.05 || v > 0.5) {
      errors.push(`audit.subScoreWeights.${k} 越界 [0.05, 0.50]: ${v}`);
    } else {
      swSum += v;
    }
  }
  if (Math.abs(swSum - 1) > 0.02) {
    errors.push(`audit.subScoreWeights 之和必须为 1.0 (当前 ${swSum.toFixed(3)})`);
  }
  if (!isFiniteNum(sw.compliance) || sw.compliance < 0.25 - 1e-9) {
    errors.push(`反刷分硬底线违规: audit.subScoreWeights.compliance 必须 >= 0.25 (当前 ${sw.compliance})`);
  }
  if (!isFiniteNum(sw.deAi) || sw.deAi < 0.25 - 1e-9) {
    errors.push(`反刷分硬底线违规: audit.subScoreWeights.deAi 必须 >= 0.25 (当前 ${sw.deAi})`);
  }
  if (!isFiniteNum(sw.vertical) || sw.vertical < 0.15 - 1e-9) {
    errors.push(`反刷分硬底线违规: audit.subScoreWeights.vertical 必须 >= 0.15 (当前 ${sw.vertical})`);
  }

  const penalties = audit.aiPatternPenalties || {};
  const basePenalties = DEFAULT_GENOME.audit.aiPatternPenalties;
  if (!isFiniteNum(penalties['ai-prompt-leak']) || penalties['ai-prompt-leak'] < 16) {
    errors.push(`反刷分硬底线违规: ai-prompt-leak 扣分必须 >= 16 (当前 ${penalties['ai-prompt-leak']})`);
  }
  for (const [k, baseVal] of Object.entries(basePenalties)) {
    const curVal = penalties[k];
    const floor = k === 'ai-prompt-leak' ? 16 : Number((baseVal * 0.8).toFixed(2));
    if (!isFiniteNum(curVal) || curVal < floor - 1e-9 || curVal > 35) {
      errors.push(`反刷分硬底线违规: audit.aiPatternPenalties.${k} 必须在 [${floor}, 35] (当前 ${curVal})`);
    }
  }
  if (!isFiniteNum(audit.longFormMinScore) || audit.longFormMinScore < 80 || audit.longFormMinScore > 95) {
    errors.push(`反刷分硬底线违规: audit.longFormMinScore 必须在 [80, 95] (当前 ${audit.longFormMinScore})`);
  }

  // 5. Reply bounds
  const reply = genome.reply || {};
  if (!isFiniteNum(reply.maxChars) || reply.maxChars < 35 || reply.maxChars > 90) {
    errors.push(`reply.maxChars 越界 [35, 90]: ${reply.maxChars}`);
  }

  // 6. Cadence bounds (strictly daylight windows only, NEVER 23-05)
  const cadence = genome.cadence || {};
  if (Array.isArray(cadence.preferredWindowsCN)) {
    for (const win of cadence.preferredWindowsCN) {
      if (!DAYLIGHT_WINDOWS_CN.includes(win)) {
        errors.push(`cadence.preferredWindowsCN 含禁止时段 (禁止深夜 23-05): ${win}`);
      }
    }
  }

  // 7. Chronicles bounds
  const chronicles = genome.chronicles || {};
  for (const mapKey of ['quadrantPriors', 'pkContrastPriors']) {
    const m = chronicles[mapKey];
    if (m && typeof m === 'object') {
      for (const [k, v] of Object.entries(m)) {
        if (!isFiniteNum(v) || v < 0.3 || v > 2.0) {
          errors.push(`chronicles.${mapKey}.${k} 越界 [0.3, 2.0]: ${v}`);
        }
      }
    }
  }

  // 8. Douyin bounds (schemaVersion >= 2)
  const douyin = genome.douyin || {};
  if (douyin.minViewsForRates !== undefined && (!isFiniteNum(douyin.minViewsForRates) || douyin.minViewsForRates < 100 || douyin.minViewsForRates > 10000)) {
    errors.push(`douyin.minViewsForRates 越界 [100, 10000]: ${douyin.minViewsForRates}`);
  }
  if (douyin.maturationHours !== undefined && (!isFiniteNum(douyin.maturationHours) || douyin.maturationHours < 12 || douyin.maturationHours > 168)) {
    errors.push(`douyin.maturationHours 越界 [12, 168]: ${douyin.maturationHours}`);
  }
  if (douyin.targetDurationSec !== undefined && (!isFiniteNum(douyin.targetDurationSec) || douyin.targetDurationSec < 15 || douyin.targetDurationSec > 180)) {
    errors.push(`douyin.targetDurationSec 越界 [15, 180]: ${douyin.targetDurationSec}`);
  }
  if (douyin.hookSecondsTarget !== undefined && (!isFiniteNum(douyin.hookSecondsTarget) || douyin.hookSecondsTarget < 2 || douyin.hookSecondsTarget > 15)) {
    errors.push(`douyin.hookSecondsTarget 越界 [2, 15]: ${douyin.hookSecondsTarget}`);
  }
  if (douyin.routePriors && typeof douyin.routePriors === 'object') {
    for (const [k, v] of Object.entries(douyin.routePriors)) {
      if (!isFiniteNum(v) || v < 0.3 || v > 2.0) {
        errors.push(`douyin.routePriors.${k} 越界 [0.3, 2.0]: ${v}`);
      }
    }
  }
  if (douyin.rewardWeights && typeof douyin.rewardWeights === 'object') {
    const dVals = Object.values(douyin.rewardWeights);
    if (!dVals.every(isFiniteNum)) {
      errors.push('douyin.rewardWeights 包含非数值');
    } else {
      const dSum = dVals.reduce((a, b) => a + b, 0);
      if (Math.abs(dSum - 1) > 0.02) {
        errors.push(`douyin.rewardWeights 权重之和必须为 1.0 (当前 ${dSum.toFixed(3)})`);
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

function enforceHardFloors(genome) {
  const g = deepMergeGenome(DEFAULT_GENOME, genome);
  // Enforce anti-grader-gaming floors defensively on read
  g.audit.subScoreWeights.compliance = Math.max(0.25, Number(g.audit.subScoreWeights.compliance) || 0.25);
  g.audit.subScoreWeights.deAi = Math.max(0.25, Number(g.audit.subScoreWeights.deAi) || 0.25);
  g.audit.subScoreWeights.vertical = Math.max(0.15, Number(g.audit.subScoreWeights.vertical) || 0.15);
  g.audit.longFormMinScore = Math.max(80, Math.min(95, Number(g.audit.longFormMinScore) || 80));
  for (const [k, baseVal] of Object.entries(DEFAULT_GENOME.audit.aiPatternPenalties)) {
    const floor = k === 'ai-prompt-leak' ? 16 : Number((baseVal * 0.8).toFixed(2));
    g.audit.aiPatternPenalties[k] = Math.max(floor, Math.min(35, Number(g.audit.aiPatternPenalties[k]) || baseVal));
  }
  if (Array.isArray(g.generation.learnedHints)) {
    const clean = [];
    let chars = 0;
    for (const h of g.generation.learnedHints.slice(0, 6)) {
      const s = String(h || '').trim();
      if (!s || PROMPT_INJECTION_RE.test(s) || HINT_FORBIDDEN_RE.test(s)) continue;
      if (chars + s.length + (clean.length ? 1 : 0) > 600) break;
      clean.push(s);
      chars += s.length + (clean.length > 1 ? 1 : 0);
    }
    g.generation.learnedHints = clean;
  } else {
    g.generation.learnedHints = [];
  }
  if (Array.isArray(g.cadence.preferredWindowsCN)) {
    g.cadence.preferredWindowsCN = g.cadence.preferredWindowsCN.filter((w) => DAYLIGHT_WINDOWS_CN.includes(w));
    if (!g.cadence.preferredWindowsCN.length) g.cadence.preferredWindowsCN = ['10-12', '18-21', '13-17'];
  }
  return g;
}

/**
 * Side-effect-free read of active genome (falls back cleanly to DEFAULT_GENOME).
 */
export function loadGenome(opts = {}) {
  const genomePath = opts.genomePath || GENOME_PATH;
  if (!fs.existsSync(genomePath)) {
    return cloneJson(DEFAULT_GENOME);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(genomePath, 'utf8'));
    return enforceHardFloors(parsed);
  } catch {
    return cloneJson(DEFAULT_GENOME);
  }
}

export function saveGenome(genome, opts = {}) {
  const genomePath = opts.genomePath || GENOME_PATH;
  const merged = deepMergeGenome(DEFAULT_GENOME, genome);
  const check = validateGenome(merged);
  if (!check.valid) {
    const err = new Error(`Genome 校验失败: ${check.errors.join('；')}`);
    err.statusCode = 400;
    err.validationErrors = check.errors;
    throw err;
  }
  merged.updatedAt = new Date().toISOString();
  writeAtomic(genomePath, JSON.stringify(merged, null, 2) + '\n');
  return merged;
}

export function nextGenomeVersion(currentVersion = 'g_0001') {
  const m = String(currentVersion || '').match(/^g_(\d+)$/);
  const n = m ? Number(m[1]) + 1 : 2;
  return `g_${String(n).padStart(4, '0')}`;
}

export function createSnapshot(genome = null, opts = {}) {
  const snapshotsDir = opts.snapshotsDir || SNAPSHOTS_DIR;
  const active = genome ? deepMergeGenome(DEFAULT_GENOME, genome) : loadGenome(opts);
  const replyPath = opts.replyHumanizerPath || path.join(ROOT, REPLY_HUMANIZER_REL);
  const replyContent = fs.existsSync(replyPath) ? fs.readFileSync(replyPath, 'utf8') : '';
  const slots = extractReplyHumanizerSlots(replyContent);

  const snapshot = {
    version: active.version || 'g_0001',
    createdAt: new Date().toISOString(),
    genome: active,
    replyHumanizerContent: replyContent,
    replyHumanizerSlots: {
      learnedRules: slots.learnedRules,
      samples: slots.samples,
    },
    immutableHashes: computeImmutableHashes(),
  };

  fs.mkdirSync(snapshotsDir, { recursive: true });
  const snapPath = path.join(snapshotsDir, `${snapshot.version}.json`);
  writeAtomic(snapPath, JSON.stringify(snapshot, null, 2) + '\n');
  return { snapshot, path: snapPath };
}

export function listSnapshots(opts = {}) {
  const snapshotsDir = opts.snapshotsDir || SNAPSHOTS_DIR;
  if (!fs.existsSync(snapshotsDir)) return [];
  const files = fs.readdirSync(snapshotsDir).filter((f) => f.endsWith('.json'));
  const items = [];
  for (const f of files) {
    const full = path.join(snapshotsDir, f);
    try {
      const s = JSON.parse(fs.readFileSync(full, 'utf8'));
      items.push({
        version: s.version || f.replace(/\.json$/, ''),
        createdAt: s.createdAt || '',
        path: full,
      });
    } catch {}
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.version.localeCompare(a.version));
  return items;
}
