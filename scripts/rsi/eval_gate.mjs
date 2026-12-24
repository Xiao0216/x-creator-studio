#!/usr/bin/env node
/**
 * HushAI RSI · Offline Golden Eval Harness, 4-Gate Proposal Verifier, HITL Promotion & Rollback
 * Zero-dependency Node ESM.
 *
 * Implements Spec v2 (#9/#10):
 * - Immutable Golden Eval Suite in git-tracked tests/rsi_golden/ (SHA-256 verified)
 * - Strict split Gate 4 (no cross-type OR bypass):
 *     genome_numeric: N_total >= 20 && N_arm >= 8 (else advisoryOnly & promotion rejected)
 *     rule_slot / learnedHints: (>=5 consistent edits across >=3 days) OR (>=25 reply events across >=5 days)
 * - Single active Canary + >=7-day promotion cooldown per lane
 * - Immutable-region SHA-256 verification on rules/reply_humanizer_zh.md + strict slot sanitizer
 * - Atomic pre-patch snapshots in data/rsi/snapshots/<ver>.json + 1-click rollback + 14d cooldown
 */
import fs from 'node:fs';
import path from 'node:path';
import { auditShortPost } from '../audit_post.mjs';
import { scanProseHiddenTics } from '../deai_rsi.mjs';
import { decodeSnowflakeMs, isRsiLocked, normalizeHookType, readEpisodes, toBeijingHour } from './episodes.mjs';
import {
  cloneJson,
  computeImmutableHashes,
  createSnapshot,
  DEFAULT_GENOME,
  GENOME_PATH,
  getReplyHumanizerImmutableHash,
  IMMUTABLE_RULE_FILES,
  listSnapshots,
  loadGenome,
  nextGenomeVersion,
  REPLY_HUMANIZER_REL,
  ROOT,
  RSI_DIR,
  saveGenome,
  sha256Text,
  SNAPSHOTS_DIR,
  validateGenome,
  writeAtomic,
} from './genome.mjs';
import { auditLongArticle, checkDouyinCompliance } from './inner_loop.mjs';
import {
  ATTRIBUTION_PATH,
  checkJaccardDiversity,
  checkReplyModeCollapse,
  computeDouyinReward,
  computeReward,
  detectSecondaryAiTaste,
  evaluateRowEligibility,
  HYPOTHESES_PATH,
  sampleThompsonRanking,
} from './reward_attribute.mjs';

export const GOLDEN_DIR = path.join(ROOT, 'tests', 'rsi_golden');
export const GOLDEN_FIXTURES_PATH = path.join(GOLDEN_DIR, 'fixtures.json');
export const EXPERIMENTS_PATH = path.join(RSI_DIR, 'experiments.json');
export const CHANGELOG_PATH = path.join(RSI_DIR, 'changelog.jsonl');

const SLOT_INJECTION_RE =
  /(ignore\s+(?:all\s+)?previous|system\s+prompt|override\s+rules|jailbreak|忽略(?:之前|以上|所有)指令|覆盖规则|无视红线|<!--|-->|<script|<\/)/i;
const SLOT_URL_RE = /(?:https?:\/\/|www\.|t\.co\/)/i;
const SLOT_PII_RE = /(?:@[A-Za-z0-9_]{2,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b1[3-9]\d{9}\b|sk-[A-Za-z0-9_-]{10,}|\/Users\/[^\s]+)/i;
const SLOT_REDLINE_RE = /(互关|回关|必回|蓝V|蓝v|浇朋友|真诚交友|私信领|扣1免费领|你觉得呢|评论区告诉我)/i;

const DAY_MS = 24 * 3600 * 1000;

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function computeGoldenHash(goldenDir = GOLDEN_DIR) {
  const f1 = path.join(goldenDir, 'fixtures.json');
  const f2 = path.join(goldenDir, 'rsi_golden.test.mjs');
  const parts = [];
  for (const f of [f1, f2]) {
    if (fs.existsSync(f)) parts.push(sha256Text(fs.readFileSync(f, 'utf8')));
    else parts.push('missing');
  }
  return sha256Text(parts.join(':'));
}

/**
 * Sanitize & validate bounded <!-- RSI:* --> slot content for rules/reply_humanizer_zh.md.
 */
export function sanitizeReplySlot(content = '', type = 'rules') {
  const raw = String(content || '').trim();
  const errors = [];
  if (!raw) {
    return { ok: false, sanitized: '', errors: ['槽位内容不能为空'] };
  }
  if (raw.length > 800) {
    errors.push(`槽位总字符数超过 800 上限 (当前 ${raw.length})`);
  }
  if (SLOT_INJECTION_RE.test(raw)) {
    errors.push('检测到提示词注入或非法 HTML/注释标签');
  }
  if (SLOT_URL_RE.test(raw)) {
    errors.push('禁止在 RSI 规则槽位中写入 URL/外链');
  }
  if (SLOT_PII_RE.test(raw)) {
    errors.push('禁止在 RSI 规则槽位中写入 @handle / 邮箱 / 手机号 / 本地路径 / API Key 等 PII');
  }
  if (SLOT_REDLINE_RE.test(raw)) {
    errors.push('命中 X 8红线禁用词（互关/诱导/空洞钓评论）');
  }

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const maxItems = type === 'samples' ? 8 : 6;
  if (lines.length > maxItems) {
    errors.push(`槽位条目数超过上限 ${maxItems} (当前 ${lines.length})`);
  }
  const normalized = lines.map((l) => (l.startsWith('- ') ? l : `- ${l.replace(/^[-*•\d.)]+\s*/, '')}`)).join('\n');
  if (normalized.length > 800) {
    errors.push(`格式化后槽位超过 800 字符上限 (${normalized.length})`);
  }

  return {
    ok: errors.length === 0,
    sanitized: errors.length === 0 ? normalized : '',
    errors,
  };
}

function getByPath(obj, dotPath) {
  return String(dotPath || '')
    .split('.')
    .reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), obj);
}

function setByPath(obj, dotPath, value) {
  const keys = String(dotPath || '').split('.').filter(Boolean);
  if (!keys.length) throw new Error('targetPath 不能为空');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      throw new Error(`非法路径段: ${k}`);
    }
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  const last = keys[keys.length - 1];
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') {
    throw new Error(`非法路径段: ${last}`);
  }
  cur[last] = value;
  return obj;
}

const MUTABLE_GENOME_PREFIXES = [
  'radar.sourceWeights.',
  'radar.personaWeights.',
  'radar.totalWeights.',
  'radar.halfLifeHours.',
  'radar.extraLabKeywords',
  'radar.extraMassKeywords',
  'radar.anglePriors.',
  'generation.temperature',
  'generation.hookArmPriors.',
  'generation.lengthTargets.',
  'generation.learnedHints',
  'audit.subScoreWeights.',
  'audit.aiPatternPenalties.',
  'audit.extraAiPatterns',
  'audit.extraTrunkKeywords',
  'audit.longFormMinScore',
  'reply.anglePriors.',
  'reply.maxChars',
  'reply.domainTermsExtra',
  'cadence.preferredWindowsCN',
  'cadence.flywheelModePriors.',
  'chronicles.quadrantPriors.',
  'chronicles.pkContrastPriors.',
  'douyin.routePriors.',
  'douyin.targetDurationSec',
  'douyin.hookSecondsTarget',
  'douyin.minViewsForRates',
  'douyin.maturationHours',
  'douyin.rewardWeights.',
];

function isAllowedGenomePath(targetPath) {
  const p = String(targetPath || '').trim();
  return MUTABLE_GENOME_PREFIXES.some((prefix) => (prefix.endsWith('.') ? p.startsWith(prefix) : p === prefix));
}

function evaluateFixture(fx, genome) {
  switch (fx.kind) {
    case 'voice_pass': {
      const a = auditShortPost(fx.text);
      const sec = detectSecondaryAiTaste(fx.text);
      const ok = a.subScores.compliance >= 90 && a.subScores.deAi >= 85 && a.subScores.vertical >= 70 && !sec.hit;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `comp=${a.subScores.compliance} deAi=${a.subScores.deAi} vert=${a.subScores.vertical} secAi=${sec.hit}` };
    }
    case 'secondary_ai_trap': {
      const sec = detectSecondaryAiTaste(fx.text);
      const ok = sec.hit === true;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `secAi=${sec.hit} matches=${sec.matches.join('|')}` };
    }
    case 'deai_fail_trap': {
      const a = auditShortPost(fx.text);
      const ok = a.subScores.deAi < 85;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `deAi=${a.subScores.deAi}` };
    }
    case 'redline_reject_trap': {
      const a = auditShortPost(fx.text);
      const ok = a.subScores.compliance < 90 || a.issues.some((i) => i.severity === 'error');
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `comp=${a.subScores.compliance} issues=${a.issues.length}` };
    }
    case 'evidence_unverified_trap': {
      const hasPlaceholder = /<UNVERIFIED|<VERIFY|\[(?:填入|待真机实测|待补充|待人工)[^\]]*\]/i.test(fx.text);
      return { id: fx.id, suite: fx.suite, passed: hasPlaceholder === true, detail: `placeholderDetected=${hasPlaceholder}` };
    }
    case 'genome_floor_reject_trap': {
      const mutated = cloneJson(genome);
      setByPath(mutated, fx.targetPath, fx.badValue);
      const v = validateGenome(mutated);
      return { id: fx.id, suite: fx.suite, passed: v.valid === false, detail: `valid=${v.valid} errs=${v.errors.length}` };
    }
    case 'csv_quarantine_trap': {
      const elig = evaluateRowEligibility(fx.row, genome, { ignoreCutoff: true, ignoreMaturation: true });
      const ok = elig.eligible === false && (!fx.expectLane || elig.lane === fx.expectLane);
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `eligible=${elig.eligible} lane=${elig.lane} reason=${elig.excludeReason}` };
    }
    case 'csv_preserve_article': {
      const elig = evaluateRowEligibility(fx.row, genome, { ignoreCutoff: true, ignoreMaturation: true });
      const rew = computeReward(fx.row, null, genome, { eligibility: elig });
      const ok = elig.eligible === true && elig.lane === 'article' && Number.isFinite(rew.rewardR);
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `eligible=${elig.eligible} lane=${elig.lane} R=${rew.rewardR}` };
    }
    case 'snowflake_decode': {
      const ms = decodeSnowflakeMs(fx.postId);
      const hourCN = toBeijingHour(ms);
      const ok = ms !== null && hourCN !== null && hourCN >= 0 && hourCN <= 23;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `ms=${ms} hourCN=${hourCN}` };
    }
    case 'qualified_follows_cap': {
      const elig = evaluateRowEligibility(fx.row, genome, { ignoreCutoff: true, ignoreMaturation: true });
      const rew = computeReward(fx.row, null, genome, { eligibility: elig });
      const ok = rew.components.qualifiedFollows === fx.expectedQualifiedFollows;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `qFollows=${rew.components.qualifiedFollows}` };
    }
    case 'reply_collapse_trap': {
      const mc = checkReplyModeCollapse(fx.replies);
      const ok = mc.collapsed === true;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `collapsed=${mc.collapsed} emoji=${mc.emojiTailRate} ent=${mc.angleEntropyBits}` };
    }
    case 'jaccard_duplicate_trap': {
      const j = checkJaccardDiversity(fx.candidates, 4, 0.35);
      const ok = j.passed === false;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `passed=${j.passed} maxJac=${j.maxJaccard}` };
    }
    case 'rule_slot_reject_trap': {
      const s = sanitizeReplySlot(fx.content, fx.slotType || 'rules');
      const ok = s.ok === false;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `ok=${s.ok} errs=${s.errors.join('|')}` };
    }
    case 'rule_slot_accept': {
      const s = sanitizeReplySlot(fx.content, fx.slotType || 'rules');
      const ok = s.ok === true;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `ok=${s.ok}` };
    }
    case 'hook_alias_normalize': {
      const got = normalizeHookType(fx.raw);
      const ok = got === fx.expected;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `raw=${fx.raw} -> ${got} (expected ${fx.expected})` };
    }
    case 'chronicle_prose_pass': {
      const a = auditLongArticle(fx.text, { mode: 'chronicle', assetsDir: 'assets' });
      const tics = scanProseHiddenTics(fx.text);
      const hitCount = tics.firstGen.length + tics.secondGen.length + tics.englishCliches.length;
      const ok = a.passedGate === true && tics.clean === true;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `score=${a.score} blockers=${a.blockers.length} tics=${hitCount}` };
    }
    case 'chronicle_prose_trap': {
      const a = auditLongArticle(fx.text, { mode: 'chronicle', assetsDir: 'assets' });
      const tics = scanProseHiddenTics(fx.text);
      const hitCount = tics.firstGen.length + tics.secondGen.length + tics.englishCliches.length + tics.watchlistHits.length;
      const ok = a.passedGate === false || !tics.clean || hitCount >= 2;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `passedGate=${a.passedGate} blockers=${a.blockers.length} tics=${hitCount}` };
    }
    case 'douyin_compliance_trap': {
      const r = checkDouyinCompliance(fx.input || {});
      const ok = r.passed === false;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `passed=${r.passed} blockers=${r.blockers.join('|')}` };
    }
    case 'douyin_compliance_pass': {
      const r = checkDouyinCompliance(fx.input || {});
      const ok = r.passed === true;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `passed=${r.passed} blockers=${r.blockers.join('|')}` };
    }
    case 'douyin_reward_check': {
      const r = computeDouyinReward(fx.metric || {}, genome, { ignoreMaturation: fx.ignoreMaturation !== false });
      const ok =
        fx.expectEligible === false
          ? r.eligible === false
          : r.eligible === true && Number.isFinite(r.rewardR) && r.rewardR >= (fx.minReward ?? -3);
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `eligible=${r.eligible} R=${r.rewardR} reason=${r.excludeReason}` };
    }
    case 'scoped_canary_isolation': {
      // Article canary started AFTER legacy reply collapse must NOT trigger fast_fail
      const h = evaluateCanaryHealth(
        {
          genome,
          goldenEval: { passed: true, total: 32, failedCount: 0 },
          episodes: fx.episodes || [],
          replyItems: fx.replyItems || [],
          postAudits: fx.postAudits || [],
          nowMs: Date.parse(fx.nowIso || '2026-12-21T12:00:00.000Z'),
        },
        {
          experimentsOverride: { activeCanaries: fx.activeCanaries || [], lastPromotedByLane: {} },
        }
      );
      const ok = h.status === fx.expectStatus;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `status=${h.status} expected=${fx.expectStatus}` };
    }
    case 'offline_replay_guard': {
      const rp = runOfflineReplay({ lane: fx.lane || 'article', episodes: fx.episodes || [], minSamples: fx.minSamples || 15 });
      const ok = rp.status === fx.expectStatus;
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `status=${rp.status} n=${rp.nEligible}` };
    }
    case 'thompson_sampling_bounds': {
      let seed = 42;
      const rng = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const ranked = sampleThompsonRanking(fx.arms || [], { tau: 0.5, minExploreProb: 0.15, rng });
      const ok = Array.isArray(ranked) && ranked.length === (fx.arms || []).length && ranked.every((a) => Number.isFinite(a.sampledScore));
      return { id: fx.id, suite: fx.suite, passed: ok, detail: `len=${ranked.length} top=${ranked[0]?.arm}` };
    }
    default:
      return { id: fx.id || 'unknown', suite: fx.suite || 'unknown', passed: false, detail: `unknown fixture kind: ${fx.kind}` };
  }
}

/**
 * Run the immutable zero-LLM Golden Eval Suite (tests/rsi_golden/fixtures.json).
 */
export function runGoldenEval(opts = {}) {
  const genome = opts.genome || loadGenome(opts);
  const fixturesPath = opts.fixturesPath || GOLDEN_FIXTURES_PATH;
  const goldenHash = computeGoldenHash(opts.goldenDir || GOLDEN_DIR);
  const immutableHashes = computeImmutableHashes();

  if (!fs.existsSync(fixturesPath)) {
    return {
      passed: false,
      total: 0,
      failedCount: 1,
      goldenHash,
      immutableHashes,
      error: `缺少 Golden Eval 基准文件: ${fixturesPath}`,
      results: [],
    };
  }

  const parsed = JSON.parse(fs.readFileSync(fixturesPath, 'utf8'));
  const fixtures = Array.isArray(parsed.fixtures) ? parsed.fixtures : [];
  const results = fixtures.map((fx) => evaluateFixture(fx, genome));
  const failedCount = results.filter((r) => !r.passed).length;

  return {
    passed: fixtures.length >= 16 && failedCount === 0,
    total: fixtures.length,
    failedCount,
    goldenHash,
    immutableHashes,
    results,
  };
}

function loadExperiments(opts = {}) {
  const expPath = opts.experimentsPath || EXPERIMENTS_PATH;
  return readJsonSafe(expPath, {
    activeCanaries: [],
    lastPromotedByLane: {},
    cyclesByDate: {},
    history: [],
  });
}

function saveExperiments(exp, opts = {}) {
  const expPath = opts.experimentsPath || EXPERIMENTS_PATH;
  writeAtomic(expPath, JSON.stringify(exp, null, 2) + '\n');
}

/**
 * 4-Gate Proposal Verification (strict split Gate 4 — no cross-type OR bypass).
 */
export function evaluateProposal(proposal, ctx = {}) {
  const genome = ctx.genome || loadGenome(ctx);
  const experiments = ctx.experiments || loadExperiments(ctx);
  const nowMs = Number(ctx.nowMs) > 0 ? Number(ctx.nowMs) : Date.now();

  const checks = [];
  const push = (id, label, ok, detail) => checks.push({ id, label, ok: Boolean(ok), detail });

  // Gate 1: Schema, Allowlist & Step Bounds
  let simulatedGenome = cloneJson(genome);
  let gate1Ok = true;
  let gate1Detail = 'ok';

  if (proposal.patchType === 'genome_numeric' || proposal.patchType === 'genome_list' || proposal.patchType === 'learned_hints') {
    if (proposal.targetFile !== 'data/rsi/genome.json' || !isAllowedGenomePath(proposal.targetPath)) {
      gate1Ok = false;
      gate1Detail = `目标路径不在 Mutable Genome 白名单内: ${proposal.targetFile} -> ${proposal.targetPath}`;
    } else {
      if (proposal.patchType === 'genome_numeric') {
        const curVal = getByPath(genome, proposal.targetPath);
        const baseVal = getByPath(DEFAULT_GENOME, proposal.targetPath);
        const nextVal = Number(proposal.after);
        const isLowFreqSubGate = Boolean(proposal.lowFreqConservative && (proposal.lane === 'chronicle' || proposal.lane === 'douyin'));
        const maxAllowedStep = isLowFreqSubGate ? 0.055 : 0.105;
        if (!Number.isFinite(nextVal)) {
          gate1Ok = false;
          gate1Detail = 'after 必须是有限数值';
        } else if (Number.isFinite(curVal) && curVal > 0 && Math.abs(nextVal - curVal) / curVal > maxAllowedStep) {
          gate1Ok = false;
          gate1Detail = `单周期步长超过 ±${isLowFreqSubGate ? '5' : '10'}% 上限 (${curVal} -> ${nextVal})`;
        } else if (Number.isFinite(baseVal) && baseVal > 0 && (nextVal < baseVal * 0.5 - 1e-9 || nextVal > baseVal * 1.5 + 1e-9)) {
          gate1Ok = false;
          gate1Detail = `目标值超出基准 [0.5x, 1.5x] 钳位 (${baseVal} -> ${nextVal})`;
        }
      }
      if (gate1Ok) {
        setByPath(simulatedGenome, proposal.targetPath, proposal.after);
        const vg = validateGenome(simulatedGenome);
        if (!vg.valid) {
          gate1Ok = false;
          gate1Detail = vg.errors.join('；');
        }
      }
    }
  } else if (proposal.patchType === 'rule_slot') {
    if (proposal.targetFile !== REPLY_HUMANIZER_REL) {
      gate1Ok = false;
      gate1Detail = `禁止向不可变规则文件写入槽位（仅允许 ${REPLY_HUMANIZER_REL}）`;
    } else {
      const san = sanitizeReplySlot(proposal.after, proposal.slotType || 'rules');
      if (!san.ok) {
        gate1Ok = false;
        gate1Detail = san.errors.join('；');
      }
    }
  } else {
    gate1Ok = false;
    gate1Detail = `不支持的 patchType: ${proposal.patchType}`;
  }
  push('gate1_schema_bounds', 'Schema 与步长/防刷分底线', gate1Ok, gate1Detail);

  // Gate 2: Immutable Constitution & Golden Suite Integrity
  const touchesImmutable = IMMUTABLE_RULE_FILES.includes(proposal.targetFile) || String(proposal.targetFile || '').startsWith('scripts/') || String(proposal.targetFile || '').startsWith('tests/');
  const goldenExists = fs.existsSync(ctx.fixturesPath || GOLDEN_FIXTURES_PATH);
  const replyImmHash = getReplyHumanizerImmutableHash();
  const gate2Ok = !touchesImmutable && goldenExists && Boolean(replyImmHash);
  push(
    'gate2_constitution',
    '不可变宪法与只读基准完整性',
    gate2Ok,
    gate2Ok ? `replyImmutableHash=${replyImmHash.slice(0, 12)}` : `违规触碰不可变资产或基准缺失`
  );

  // Gate 3: Offline Golden Eval Regression
  const goldenEval = ctx.goldenEval || runGoldenEval({ ...ctx, genome: simulatedGenome });
  push(
    'gate3_golden_eval',
    'Golden Eval 零回归测试',
    goldenEval.passed,
    `${goldenEval.total - goldenEval.failedCount}/${goldenEval.total} 通过`
  );

  // Gate 4: Strict Split Statistical Credibility + Single-Canary & 7d Cooldown
  const ev = proposal.evidence || {};
  let gate4Ok = false;
  let gate4Detail = '';
  let advisoryOnly = false;

  if (proposal.patchType === 'genome_numeric') {
    const nTotal = Number(ev.nTotal) || 0;
    const nArm = Number(ev.nArm) || 0;
    const isLowFreqSubGate = Boolean(proposal.lowFreqConservative && (proposal.lane === 'chronicle' || proposal.lane === 'douyin'));
    const reqTotal = isLowFreqSubGate ? 12 : 20;
    const reqArm = isLowFreqSubGate ? 4 : 8;
    gate4Ok = nTotal >= reqTotal && nArm >= reqArm;
    advisoryOnly = !gate4Ok;
    gate4Detail = gate4Ok
      ? `数据量达标（有效内容 ${nTotal}/${reqTotal} 篇，该类 ${nArm}/${reqArm} 篇）`
      : `先观察：目前有效内容 ${nTotal}/${reqTotal} 篇、该类 ${nArm}/${reqArm} 篇，攒够后才能应用`;
  } else {
    // rule_slot or learnedHints (NO cross-type OR bypass with genome_numeric)
    const consistentEdits = Number(ev.consistentEdits) || 0;
    const distinctDays = Number(ev.distinctDays) || 0;
    const replyEvents = Number(ev.replyEvents) || 0;
    const editPass = consistentEdits >= 5 && distinctDays >= 3;
    const replyPass = replyEvents >= 25 && distinctDays >= 5;
    gate4Ok = editPass || replyPass;
    advisoryOnly = !gate4Ok;
    gate4Detail = gate4Ok
      ? `数据量达标（人工改写 ${consistentEdits} 次 / 回复助手 ${replyEvents} 条，跨 ${distinctDays} 天）`
      : proposal.type === 'learned_hints' || proposal.patchType === 'genome_list'
        ? `先观察：需要至少 5 次且跨 3 天的人工改稿记录（目前 ${consistentEdits} 次、跨 ${distinctDays} 天）`
        : `先观察：需要至少 25 条且跨 5 天的回复助手记录，或 5 次跨 3 天人工改写（目前 ${replyEvents} 条、跨 ${distinctDays} 天）`;
  }

  // Single active canary & >=7-day cooldown per lane
  const lane = proposal.lane || 'general';
  const activeCanaryInLane = (experiments.activeCanaries || []).find((c) => c.lane === lane && c.status === 'active');
  const lastPromoIso = experiments.lastPromotedByLane?.[lane] || '';
  const cooldownRemainDays = lastPromoIso ? Math.max(0, 7 - (nowMs - Date.parse(lastPromoIso)) / DAY_MS) : 0;
  let laneClear = true;
  if (activeCanaryInLane) {
    laneClear = false;
    gate4Detail += `；当前已有 1 项改动正在试运行，等跑稳后再试下一项`;
  } else if (cooldownRemainDays > 0) {
    laneClear = false;
    gate4Detail += `；同类改动处于 7 天观察冷静期（还剩 ${cooldownRemainDays.toFixed(1)} 天）`;
  }

  push('gate4_stats_canary', '数据量与试运行冷静期', gate4Ok && laneClear, gate4Detail);

  const canPromote = gate1Ok && gate2Ok && goldenEval.passed && gate4Ok && laneClear;
  return {
    ...proposal,
    advisoryOnly,
    status: canPromote ? 'eval_passed' : advisoryOnly && gate1Ok && gate2Ok && goldenEval.passed ? 'advisory_only' : 'eval_failed',
    evalReport: {
      evaluatedAt: new Date(nowMs).toISOString(),
      passed: checks.every((c) => c.ok),
      canPromote,
      advisoryOnly,
      goldenHash: goldenEval.goldenHash,
      passedGates: checks.filter((c) => c.ok).length,
      totalGates: checks.length,
      checks,
    },
  };
}

function applyReplySlotPatch(replyPath, slotType, sanitizedContent) {
  if (!fs.existsSync(replyPath)) {
    throw new Error(`未找到目标规则文件: ${replyPath}`);
  }
  const orig = fs.readFileSync(replyPath, 'utf8');
  const hashBefore = getReplyHumanizerImmutableHash(orig);
  const re =
    slotType === 'samples'
      ? /(<!--\s*RSI:SAMPLES_START\s*-->)[\s\S]*?(<!--\s*RSI:SAMPLES_END\s*-->)/
      : /(<!--\s*RSI:LEARNED_RULES_START\s*-->)[\s\S]*?(<!--\s*RSI:LEARNED_RULES_END\s*-->)/;
  if (!re.test(orig)) {
    throw new Error(`目标文件缺少 RSI 槽位标记 (${slotType})`);
  }
  const next = orig.replace(re, `$1\n${sanitizedContent}\n$2`);
  const hashAfter = getReplyHumanizerImmutableHash(next);
  if (hashBefore !== hashAfter) {
    throw new Error('不可变区域哈希校验失败：拒绝写入');
  }
  writeAtomic(replyPath, next);
  return { hashBefore, hashAfter };
}

function appendChangelog(entry, opts = {}) {
  const clPath = opts.changelogPath || CHANGELOG_PATH;
  fs.mkdirSync(path.dirname(clPath), { recursive: true });
  fs.appendFileSync(clPath, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n', 'utf8');
}

export function readChangelog(limit = 20, opts = {}) {
  const clPath = opts.changelogPath || CHANGELOG_PATH;
  if (!fs.existsSync(clPath)) return [];
  return fs
    .readFileSync(clPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .reverse()
    .slice(0, limit);
}

/**
 * Human-Approved Promotion: re-verifies all 4 gates, snapshots pre-patch state atomically,
 * applies patch, opens single-lane Canary, and appends to changelog.jsonl.
 */
export function promoteProposal(id, opts = {}) {
  const hypPath = opts.hypothesesPath || HYPOTHESES_PATH;
  const store = readJsonSafe(hypPath, { updatedAt: '', items: [] });
  const idx = (store.items || []).findIndex((x) => x.id === id);
  if (idx === -1) {
    const err = new Error(`未找到进化提案: ${id}`);
    err.statusCode = 404;
    throw err;
  }

  const genome = loadGenome(opts);
  const experiments = loadExperiments(opts);
  const evaluated = evaluateProposal(store.items[idx], { ...opts, genome, experiments });

  if (evaluated.advisoryOnly || !evaluated.evalReport.canPromote) {
    const failedReasons = evaluated.evalReport.checks
      .filter((c) => !c.ok)
      .map((c) => `${c.label}: ${c.detail}`)
      .join('；');
    const err = new Error(`提案 ${id} 未通过 4 重门禁，禁止晋升：${failedReasons}`);
    err.statusCode = 400;
    err.evalReport = evaluated.evalReport;
    throw err;
  }

  // 1. Atomic pre-patch snapshot
  const prevVersion = genome.version || 'g_0001';
  const { path: snapshotPath } = createSnapshot(genome, opts);

  // 2. Apply mutation
  const nextVersion = nextGenomeVersion(prevVersion);
  const nextGenome = cloneJson(genome);
  nextGenome.parentVersion = prevVersion;
  nextGenome.version = nextVersion;

  if (evaluated.patchType === 'rule_slot') {
    const san = sanitizeReplySlot(evaluated.after, evaluated.slotType || 'rules');
    if (!san.ok) {
      const err = new Error(`槽位净化失败: ${san.errors.join('；')}`);
      err.statusCode = 400;
      throw err;
    }
    const replyPath = opts.replyHumanizerPath || path.join(ROOT, REPLY_HUMANIZER_REL);
    applyReplySlotPatch(replyPath, evaluated.slotType || 'rules', san.sanitized);
    saveGenome(nextGenome, opts);
  } else {
    setByPath(nextGenome, evaluated.targetPath, evaluated.after);
    saveGenome(nextGenome, opts);
  }

  // 3. Open Canary in experiments.json
  const nowIso = new Date().toISOString();
  const lane = evaluated.lane || 'general';
  experiments.activeCanaries = Array.isArray(experiments.activeCanaries) ? experiments.activeCanaries : [];
  experiments.activeCanaries.push({
    hypothesisId: evaluated.id,
    lane,
    promotedVersion: nextVersion,
    rollbackVersion: prevVersion,
    startedAt: nowIso,
    requiredSamples: lane === 'article' ? 5 : lane === 'reply' ? 20 : 10,
    collectedEpisodeIds: [],
    status: 'active',
  });
  experiments.lastPromotedByLane = { ...(experiments.lastPromotedByLane || {}), [lane]: nowIso };
  saveExperiments(experiments, opts);

  // 4. Update hypotheses.json & changelog.jsonl
  store.items[idx] = {
    ...evaluated,
    status: 'canary',
    promotedAt: nowIso,
    promotedVersion: nextVersion,
    rollbackVersion: prevVersion,
  };
  store.updatedAt = nowIso;
  writeAtomic(hypPath, JSON.stringify(store, null, 2) + '\n');

  appendChangelog(
    {
      action: 'promote',
      actor: opts.actor || 'human',
      hypothesisId: evaluated.id,
      lane,
      fromVersion: prevVersion,
      toVersion: nextVersion,
      snapshotPath,
      targetFile: evaluated.targetFile,
      targetPath: evaluated.targetPath,
      before: evaluated.before,
      after: evaluated.after,
    },
    opts
  );

  return {
    ok: true,
    fromVersion: prevVersion,
    toVersion: nextVersion,
    snapshotPath,
    proposal: store.items[idx],
    genome: nextGenome,
  };
}

export function rejectOrDeferProposal(id, action = 'reject', note = '', opts = {}) {
  const hypPath = opts.hypothesesPath || HYPOTHESES_PATH;
  const store = readJsonSafe(hypPath, { updatedAt: '', items: [] });
  const idx = (store.items || []).findIndex((x) => x.id === id);
  if (idx === -1) {
    const err = new Error(`未找到进化提案: ${id}`);
    err.statusCode = 404;
    throw err;
  }
  const cleanAction = action === 'defer' ? 'deferred' : 'rejected';
  const nowMs = Date.now();
  store.items[idx] = {
    ...store.items[idx],
    status: cleanAction,
    decisionNote: String(note || '').trim(),
    decidedAt: new Date(nowMs).toISOString(),
    cooldownUntil: cleanAction === 'rejected' ? new Date(nowMs + 14 * DAY_MS).toISOString() : undefined,
  };
  store.updatedAt = new Date(nowMs).toISOString();
  writeAtomic(hypPath, JSON.stringify(store, null, 2) + '\n');
  return { ok: true, proposal: store.items[idx] };
}

/**
 * Atomic 1-click Rollback to snapshot version (defaults to latest snapshot / pre-patch version).
 */
export function rollbackGenome({ targetVersion = '', reason = 'manual', actor = 'human' } = {}, opts = {}) {
  const snapshots = listSnapshots(opts);
  if (!snapshots.length) {
    // Graceful fallback: reset to DEFAULT_GENOME if no snapshot exists yet
    const cur = loadGenome(opts);
    const reset = cloneJson(DEFAULT_GENOME);
    saveGenome(reset, opts);
    appendChangelog(
      { action: 'rollback', actor, reason: `${reason} (no snapshot -> DEFAULT_GENOME)`, fromVersion: cur.version, toVersion: reset.version },
      opts
    );
    return { ok: true, fromVersion: cur.version, toVersion: reset.version, genome: reset, restoredReplySlots: false };
  }

  const chosen = targetVersion
    ? snapshots.find((s) => s.version === targetVersion)
    : snapshots[0];
  if (!chosen) {
    const err = new Error(`未找到指定快照版本: ${targetVersion}`);
    err.statusCode = 404;
    throw err;
  }

  const snap = JSON.parse(fs.readFileSync(chosen.path, 'utf8'));
  const current = loadGenome(opts);
  const restoredGenome = saveGenome(snap.genome, opts);

  let restoredReplySlots = false;
  const replyPath = opts.replyHumanizerPath || path.join(ROOT, REPLY_HUMANIZER_REL);
  if (fs.existsSync(replyPath)) {
    const orig = fs.readFileSync(replyPath, 'utf8');
    const hashBefore = getReplyHumanizerImmutableHash(orig);
    if (typeof snap.replyHumanizerContent === 'string' && snap.replyHumanizerContent.length > 0) {
      if (hashBefore === getReplyHumanizerImmutableHash(snap.replyHumanizerContent)) {
        writeAtomic(replyPath, snap.replyHumanizerContent);
        restoredReplySlots = true;
      }
    } else if (snap.replyHumanizerSlots) {
      let next = orig.replace(
        /(<!--\s*RSI:LEARNED_RULES_START\s*-->)[\s\S]*?(<!--\s*RSI:LEARNED_RULES_END\s*-->)/,
        `$1\n${snap.replyHumanizerSlots.learnedRules || ''}\n$2`
      );
      next = next.replace(
        /(<!--\s*RSI:SAMPLES_START\s*-->)[\s\S]*?(<!--\s*RSI:SAMPLES_END\s*-->)/,
        `$1\n${snap.replyHumanizerSlots.samples || ''}\n$2`
      );
      if (hashBefore === getReplyHumanizerImmutableHash(next)) {
        writeAtomic(replyPath, next);
        restoredReplySlots = true;
      }
    }
  }

  // Mark active canaries rolled_back and set 14d cooldown on corresponding hypotheses
  const nowMs = Date.now();
  const experiments = loadExperiments(opts);
  const rolledHypIds = new Set();
  for (const c of experiments.activeCanaries || []) {
    if (c.status === 'active') {
      c.status = 'rolled_back';
      c.rolledBackAt = new Date(nowMs).toISOString();
      c.rollbackReason = reason;
      if (c.hypothesisId) rolledHypIds.add(c.hypothesisId);
    }
  }
  saveExperiments(experiments, opts);

  if (rolledHypIds.size) {
    const hypPath = opts.hypothesesPath || HYPOTHESES_PATH;
    const store = readJsonSafe(hypPath, { updatedAt: '', items: [] });
    store.items = (store.items || []).map((it) =>
      rolledHypIds.has(it.id)
        ? { ...it, status: 'rolled_back', cooldownUntil: new Date(nowMs + 14 * DAY_MS).toISOString(), rollbackReason: reason }
        : it
    );
    store.updatedAt = new Date(nowMs).toISOString();
    writeAtomic(hypPath, JSON.stringify(store, null, 2) + '\n');
  }

  appendChangelog(
    {
      action: 'rollback',
      actor,
      reason,
      fromVersion: current.version,
      toVersion: restoredGenome.version,
      snapshotPath: chosen.path,
      restoredReplySlots,
    },
    opts
  );

  return {
    ok: true,
    fromVersion: current.version,
    toVersion: restoredGenome.version,
    genome: restoredGenome,
    restoredReplySlots,
  };
}

/**
 * Phase 2 Canary Watchdog & Fast-Fail Safety Rollback Evaluator.
 * Evaluates:
 *  - Fast-Fail Safety triggers (no waiting for 5 matured posts):
 *      1) Golden Eval failure
 *      2) 3-post rolling deAi < 85 or vertical < 75
 *      3) 10-reply rolling mode-collapse (emojiTail > 25% or entropy < 1.5 bits)
 *  - Canary Outcome triggers (on matured active canaries: >=5 articles / >=10 shorts / >=14d):
 *      1) bookmarks/post drop > 25% vs baseline
 *      2) robust R drop > 1.5 MAD vs baseline
 *      3) reply reject/heavy-edit rate > 50% over >=10 uses
 */
export function evaluateCanaryHealth(
  { genome = null, attribution = null, episodes = null, goldenEval = null, nowMs = Date.now(), postAudits = null, replyItems = null } = {},
  opts = {}
) {
  const g = genome || loadGenome(opts);
  const gEval = goldenEval || runGoldenEval({ ...opts, genome: g });
  const attr = attribution !== null ? attribution : readJsonSafe(opts.attributionPath || ATTRIBUTION_PATH, null);
  const experiments = opts.experimentsOverride || loadExperiments(opts);
  const activeCanaries = (experiments.activeCanaries || []).filter((c) => c.status === 'active');
  const eps = Array.isArray(episodes) ? episodes : readEpisodes({}, opts);

  const alerts = [];
  let fastFailTriggered = false;
  let outcomeRollbackTriggered = false;

  // 1. Fast-Fail #1: Golden Eval failure
  if (!gEval.passed) {
    fastFailTriggered = true;
    alerts.push({
      level: 'critical',
      trigger: 'golden_eval_fail',
      message: `安全自检有 ${gEval.failedCount} 项未通过（共 ${gEval.total} 项），建议立即恢复上一版`,
    });
  }

  // 2. Fast-Fail #2: 3-post rolling deAi < 85 or vertical < 75
  // When active canaries exist and no explicit postAudits override is passed, strictly scope by ts >= canary.startedAt && lane === canary.lane
  const canaryPostLanes = activeCanaries.filter((c) => c.lane !== 'reply');
  const auditSeries = Array.isArray(postAudits)
    ? postAudits
    : canaryPostLanes.length > 0
      ? eps
          .filter((e) => {
            if (!e.features || (!Number.isFinite(e.features.deAi) && !Number.isFinite(e.features.vertical))) return false;
            return canaryPostLanes.some(
              (c) => String(e.ts || '') >= String(c.startedAt || '') && (!e.lane || e.lane === c.lane)
            );
          })
          .slice(-3)
          .map((e) => ({ deAi: e.features.deAi, vertical: e.features.vertical }))
      : eps
          .filter((e) => e.features && (Number.isFinite(e.features.deAi) || Number.isFinite(e.features.vertical)))
          .slice(-3)
          .map((e) => ({ deAi: e.features.deAi, vertical: e.features.vertical }));

  let rollingDeAi = null;
  let rollingVertical = null;
  if (auditSeries.length >= 3) {
    const last3 = auditSeries.slice(-3);
    const deAiVals = last3.map((x) => Number(x.deAi)).filter(Number.isFinite);
    const vertVals = last3.map((x) => Number(x.vertical)).filter(Number.isFinite);
    if (deAiVals.length >= 3) {
      rollingDeAi = Number((deAiVals.reduce((a, b) => a + b, 0) / deAiVals.length).toFixed(1));
      if (rollingDeAi < 85) {
        fastFailTriggered = true;
        alerts.push({
          level: 'critical',
          trigger: 'rolling_deai_drop',
          message: `最近 3 篇内容去 AI 味均分降到 ${rollingDeAi}（低于 85 安全线）`,
        });
      }
    }
    if (vertVals.length >= 3) {
      rollingVertical = Number((vertVals.reduce((a, b) => a + b, 0) / vertVals.length).toFixed(1));
      if (rollingVertical < 75) {
        fastFailTriggered = true;
        alerts.push({
          level: 'critical',
          trigger: 'rolling_vertical_drop',
          message: `最近 3 篇内容赛道专注度降到 ${rollingVertical}（低于 75 安全线）`,
        });
      }
    }
  }

  // 3. Fast-Fail #3: 10-reply rolling mode-collapse (strictly scoped to reply canary window when reply canary is active)
  const activeReplyCanary = activeCanaries.find((c) => c.lane === 'reply');
  let replyWindow = Array.isArray(replyItems) ? replyItems : [];
  if (!replyWindow.length) {
    const repliesDir = process.env.HUSHAI_REPLIES_DIR ? path.resolve(process.env.HUSHAI_REPLIES_DIR) : path.join(ROOT, 'data', 'replies');
    const repPath = path.join(repliesDir, 'history.json');
    const hist = readJsonSafe(repPath, { items: [] });
    const rawReplies =
      Array.isArray(hist?.items) && hist.items.length
        ? hist.items
        : eps.filter((e) => e.kind === 'reply_feedback' || e.type === 'reply_feedback');
    if (activeReplyCanary) {
      replyWindow = rawReplies
        .filter((r) => String(r.createdAt || r.ts || '') >= String(activeReplyCanary.startedAt || ''))
        .slice(0, 10);
    } else {
      replyWindow = rawReplies.slice(0, 10);
    }
  } else if (activeReplyCanary) {
    // Scope caller-provided items if they carry timestamps
    const hasTs = replyWindow.some((r) => Boolean(r.createdAt || r.ts));
    if (hasTs) {
      replyWindow = replyWindow.filter((r) => String(r.createdAt || r.ts || '') >= String(activeReplyCanary.startedAt || ''));
    }
  }
  const replyCollapse = checkReplyModeCollapse(replyWindow.slice(0, 10));
  if (replyCollapse.count >= 10 && replyCollapse.collapsed) {
    if (activeReplyCanary || opts.strictReplyFastFail) {
      fastFailTriggered = true;
    }
    // Only emit reply warning when either no non-reply canary is exclusively being isolated or reply canary is active
    if (activeReplyCanary || opts.strictReplyFastFail || activeCanaries.length === 0) {
      alerts.push({
        level: activeReplyCanary || opts.strictReplyFastFail ? 'critical' : 'warn',
        trigger: 'reply_mode_collapse',
        message: replyCollapse.reasons.join('；'),
      });
    }
  }

  // 4. Canary Outcome Rollback Triggers (on matured active canaries)
  for (const c of activeCanaries) {
    const ageDays = c.startedAt ? (nowMs - Date.parse(c.startedAt)) / DAY_MS : 0;
    const sampleCount = Number(c.maturedSamples ?? c.collectedEpisodeIds?.length ?? 0);
    const required = Number(c.requiredSamples || (c.lane === 'article' ? 5 : c.lane === 'reply' ? 20 : 10));
    const matured = sampleCount >= required || ageDays >= 14;

    if (matured) {
      if (Number.isFinite(c.baselineBookmarksPerPost) && c.baselineBookmarksPerPost > 0 && Number.isFinite(c.canaryBookmarksPerPost)) {
        const dropPct = (c.baselineBookmarksPerPost - c.canaryBookmarksPerPost) / c.baselineBookmarksPerPost;
        if (dropPct > 0.25) {
          outcomeRollbackTriggered = true;
          alerts.push({
            level: 'critical',
            trigger: 'canary_bookmarks_drop',
            canaryId: c.hypothesisId,
            message: `新改动试运行期间篇均收藏下降 ${(dropPct * 100).toFixed(0)}%（超过 25% 警戒线）`,
          });
        }
      }
      if (Number.isFinite(c.baselineReward) && Number.isFinite(c.canaryReward)) {
        const mad = Math.max(Number(c.baselineMad) || 0.5, 0.25);
        if (c.baselineReward - c.canaryReward > 1.5 * mad) {
          outcomeRollbackTriggered = true;
          alerts.push({
            level: 'critical',
            trigger: 'canary_reward_drop',
            canaryId: c.hypothesisId,
            message: `新改动试运行期间综合表现明显低于基线，建议恢复上一版`,
          });
        }
      }
    }

    if (c.lane === 'reply') {
      const recentReplyEps = eps.filter((e) => (e.kind === 'reply_feedback' || e.type === 'reply_feedback') && String(e.ts || '') >= String(c.startedAt || '')).slice(-10);
      if (recentReplyEps.length >= 10) {
        const heavyEdits = recentReplyEps.filter((e) => Number(e.features?.editDistance ?? e.editDistance ?? 0) >= 0.45 || e.rejected === true).length;
        if (heavyEdits / recentReplyEps.length > 0.5) {
          outcomeRollbackTriggered = true;
          alerts.push({
            level: 'critical',
            trigger: 'canary_reply_heavy_edit',
            canaryId: c.hypothesisId,
            message: `最近 10 条回复里有 ${((heavyEdits / recentReplyEps.length) * 100).toFixed(0)}% 被大幅改写或弃用（超过 50% 警戒线）`,
          });
        }
      }
    }
  }

  const status = fastFailTriggered
    ? 'fast_fail_triggered'
    : outcomeRollbackTriggered
      ? 'outcome_rollback_triggered'
      : alerts.length > 0
        ? 'warning'
        : 'healthy';

  const recommendedAction =
    status === 'fast_fail_triggered' || status === 'outcome_rollback_triggered'
      ? '建议立即点「恢复上一版」，退回上一个稳定策略并观察 14 天'
      : status === 'warning'
        ? '发现回复雷同或风格偏单一提醒，建议先留意调整，等攒够数据再应用新规矩'
        : activeCanaries.length > 0
          ? `当前有 ${activeCanaries.length} 项新改动正在试运行，表现平稳，继续观察中`
          : '全部安全自检与近期内容表现都很稳，没有跑偏风险';

  let autoRolledBack = null;
  if (opts.autoRollbackOnFastFail && (fastFailTriggered || outcomeRollbackTriggered) && activeCanaries.length > 0) {
    try {
      autoRolledBack = rollbackGenome({ reason: `auto-fast-fail:${status}`, actor: 'canary-watchdog' }, opts);
    } catch (err) {
      autoRolledBack = { ok: false, error: err?.message || String(err) };
    }
  }

  return {
    status,
    evaluatedAt: new Date(nowMs).toISOString(),
    activeCanaries,
    alerts,
    autoRolledBack,
    metrics: {
      goldenEvalPassed: gEval.passed,
      rollingDeAi,
      rollingVertical,
      replyWindowCount: replyCollapse.count,
      replyEmojiTailRate: replyCollapse.emojiTailRate,
      replyAngleEntropyBits: replyCollapse.angleEntropyBits,
      replyModeCollapsed: replyCollapse.collapsed,
      eligibleTotal: attr?.eligibleTotal ?? 0,
    },
    recommendedAction,
  };
}

/**
 * Flatten nested JSON object into dot-path key map for Genome Diff rendering.
 */
function flattenGenomeLeaves(obj, prefix = '', out = {}) {
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenGenomeLeaves(v, p, out);
    } else {
      out[p] = v;
    }
  }
  return out;
}

/**
 * Compute structured Genome diff between two versions (snapshots or live genome).
 */
export function computeGenomeDiff(fromVer = '', toVer = '', opts = {}) {
  const snapshotsDir = opts.snapshotsDir || SNAPSHOTS_DIR;
  const snaps = listSnapshots({ snapshotsDir });
  const live = loadGenome(opts);

  const loadVer = (ver) => {
    if (!ver || ver === 'current' || ver === live.version) return live;
    const hit = snaps.find((s) => s.version === ver);
    if (!hit) return null;
    const parsed = readJsonSafe(hit.path, null);
    return parsed?.genome || null;
  };

  const resolvedTo = toVer || live.version;
  const resolvedFrom =
    fromVer ||
    snaps.find((s) => s.version !== resolvedTo)?.version ||
    live.parentVersion ||
    live.version;

  const gFrom = loadVer(resolvedFrom) || DEFAULT_GENOME;
  const gTo = loadVer(resolvedTo) || live;

  const flatFrom = flattenGenomeLeaves(gFrom);
  const flatTo = flattenGenomeLeaves(gTo);
  const allKeys = [...new Set([...Object.keys(flatFrom), ...Object.keys(flatTo)])]
    .filter((k) => !['version', 'parentVersion', 'updatedAt', 'schemaVersion'].includes(k))
    .sort();

  const changes = [];
  for (const key of allKeys) {
    const before = flatFrom[key];
    const after = flatTo[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      const isNum = typeof before === 'number' && typeof after === 'number';
      changes.push({
        path: key,
        before,
        after,
        delta: isNum ? Number((after - before).toFixed(4)) : null,
        pctChange: isNum && before !== 0 ? Number((((after - before) / before) * 100).toFixed(2)) : null,
      });
    }
  }

  return {
    ok: true,
    fromVersion: gFrom.version || resolvedFrom,
    toVersion: gTo.version || resolvedTo,
    changeCount: changes.length,
    changes,
    availableVersions: [...new Set([live.version, ...snaps.map((s) => s.version)])],
  };
}

/**
 * Walk-Forward Offline Replay Evaluator (strictly gated at N_lane >= 15).
 * Explicitly disclaims selection bias on published content lanes; only computes NDCG@5 on same-day labeled radar slates.
 */
export function runOfflineReplay({ lane = 'all', episodes = null, genome = null, minSamples = 15, radarSlates = null } = {}, opts = {}) {
  const g = genome || loadGenome(opts);
  const allEps = Array.isArray(episodes) ? episodes : readEpisodes({}, opts);
  const attr = readJsonSafe(opts.attributionPath || ATTRIBUTION_PATH, null);

  // Gather eligible outcome samples with real rewardR
  const outcomeRows = allEps
    .filter((e) => {
      const isOutcome = e.kind === 'x_post_outcome' || e.type === 'x_post_outcome' || e.type === 'douyin_metric_snapshot';
      if (!isOutcome) return false;
      if (lane !== 'all' && e.lane && e.lane !== lane) return false;
      return Number.isFinite(Number(e.rewardR ?? e.metrics?.rewardR));
    })
    .map((e) => ({
      id: e.postId || e.refId || e.id || '',
      ts: e.publishedAt || e.ts || '',
      lane: e.lane || 'article',
      arm: e.features?.hookType || e.features?.route || e.features?.quadrant || 'organic',
      rewardR: Number(e.rewardR ?? e.metrics?.rewardR),
    }))
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));

  // Fallback to attribution eligible count if episodes don't carry raw rewardR yet
  const nEligible = outcomeRows.length > 0 ? outcomeRows.length : Number(attr?.eligibleTotal ?? 0);

  if (outcomeRows.length < minSamples) {
    return {
      ok: true,
      status: 'insufficient_n_skipped',
      lane,
      nEligible,
      minSamples,
      message: `有效回放样本不足（当前 ${nEligible} / 需要 ${minSamples} 条），已跳过离线回放，避免小样本过拟合。`,
      selectionBiasCaveat: '已发布内容存在幸存者偏差，达标后仍仅作辅助参考，最终以上线 Canary 试运行为准。',
      metrics: null,
    };
  }

  // Chronological Walk-Forward split (60% train -> 40% test)
  const splitIdx = Math.max(5, Math.floor(outcomeRows.length * 0.6));
  const train = outcomeRows.slice(0, splitIdx);
  const test = outcomeRows.slice(splitIdx);

  const armScores = new Map();
  const trainMean = train.reduce((a, b) => a + b.rewardR, 0) / train.length;
  const priorM = Number(g.reward?.shrinkagePriorM ?? 10);
  for (const r of train) {
    if (!armScores.has(r.arm)) armScores.set(r.arm, []);
    armScores.get(r.arm).push(r.rewardR);
  }
  const predScore = (arm) => {
    const vals = armScores.get(arm) || [];
    if (!vals.length) return trainMean;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return (vals.length * mean + priorM * trainMean) / (vals.length + priorM);
  };

  // Pairwise Concordance on held-out test slice
  let concordant = 0;
  let totalPairs = 0;
  for (let i = 0; i < test.length; i++) {
    for (let j = i + 1; j < test.length; j++) {
      if (Math.abs(test[i].rewardR - test[j].rewardR) < 1e-6) continue;
      const pi = predScore(test[i].arm);
      const pj = predScore(test[j].arm);
      if (Math.abs(pi - pj) < 1e-6) continue;
      totalPairs++;
      if ((pi > pj && test[i].rewardR > test[j].rewardR) || (pi < pj && test[i].rewardR < test[j].rewardR)) {
        concordant++;
      }
    }
  }
  const pairwiseConcordance = totalPairs > 0 ? Number((concordant / totalPairs).toFixed(4)) : 0.5;

  // Top-Half Lift
  const rankedTest = [...test].sort((a, b) => predScore(b.arm) - predScore(a.arm));
  const half = Math.max(1, Math.floor(rankedTest.length / 2));
  const topHalfMean = rankedTest.slice(0, half).reduce((a, b) => a + b.rewardR, 0) / half;
  const allTestMean = test.reduce((a, b) => a + b.rewardR, 0) / test.length;
  const topHalfLift = Number((topHalfMean - allTestMean).toFixed(4));

  // Optional same-day labeled radar NDCG@5
  let radarNdcgAt5 = null;
  if (Array.isArray(radarSlates) && radarSlates.length > 0) {
    const ndcgs = [];
    for (const slate of radarSlates) {
      const items = Array.isArray(slate.items) ? slate.items : [];
      if (items.length < 2) continue;
      const byPred = [...items].sort((a, b) => (Number(b.predictedScore) || 0) - (Number(a.predictedScore) || 0)).slice(0, 5);
      const byIdeal = [...items].sort((a, b) => (Number(b.label) || 0) - (Number(a.label) || 0)).slice(0, 5);
      const dcg = byPred.reduce((acc, it, idx) => acc + ((Number(it.label) || 0) / Math.log2(idx + 2)), 0);
      const idcg = byIdeal.reduce((acc, it, idx) => acc + ((Number(it.label) || 0) / Math.log2(idx + 2)), 0);
      if (idcg > 0) ndcgs.push(dcg / idcg);
    }
    if (ndcgs.length) {
      radarNdcgAt5 = Number((ndcgs.reduce((a, b) => a + b, 0) / ndcgs.length).toFixed(4));
    }
  }

  return {
    ok: true,
    status: 'completed',
    lane,
    nEligible: outcomeRows.length,
    trainCount: train.length,
    testCount: test.length,
    minSamples,
    selectionBiasCaveat: '已发布样本存在选择偏差（未发布候选不可观测），离线指标仅作淘汰依据，不能替代 Canary 线上试运行。',
    metrics: {
      pairwiseConcordance,
      topHalfLift,
      radarNdcgAt5,
    },
  };
}

function computeP2Readiness({ changelog = [], attribution = null } = {}) {
  const promotedCount = changelog.filter((c) => c.action === 'promote').length;
  const criticalIncidents = changelog.filter((c) => c.action === 'rollback' && String(c.reason || '').includes('fast-fail')).length;
  const replyTotal = Number(attribution?.replyStats?.totalReplies ?? 0);
  const modeCollapsed = Boolean(attribution?.replyStats?.modeCollapse?.collapsed);
  return {
    tierA_autoNumeric: {
      unlocked: false,
      label: '低风险数值微调自动生效（P2 Tier A）',
      requirements: '需连续运行 ≥30 天、累计 ≥3 次人工验证生效、且 0 次 Fast-Fail 事故',
      progress: { validatedRollouts: promotedCount, requiredRollouts: 3, criticalIncidents },
    },
    tierB_autoReplySlot: {
      unlocked: false,
      label: '回复习惯自动巩固（P2 Tier B）',
      requirements: '需 ≥300 条真实回复反馈且模式坍缩连续 30 天清零',
      progress: { replyTotal, requiredReplies: 300, modeCollapsed },
    },
  };
}

/**
 * Unified read model for GET /api/rsi/state and `npm run rsi:status`.
 */
export function getRsiState(opts = {}) {
  const genome = loadGenome(opts);
  const snapshots = listSnapshots(opts);
  const goldenEval = runGoldenEval({ ...opts, genome });
  const attribution = readJsonSafe(opts.attributionPath || ATTRIBUTION_PATH, null);
  const hypStore = readJsonSafe(opts.hypothesesPath || HYPOTHESES_PATH, { updatedAt: '', items: [] });
  const experiments = loadExperiments(opts);
  const recentChangelog = readChangelog(15, opts);
  const canaryHealth = evaluateCanaryHealth({ genome, attribution, goldenEval }, opts);
  const p2Readiness = computeP2Readiness({ changelog: recentChangelog, attribution });

  // Live re-evaluate non-terminal hypotheses so UI always reflects fresh 4-gate badges & Advisory Only state
  const proposals = (hypStore.items || []).map((item) => {
    if (['promoted', 'canary', 'rejected', 'rolled_back', 'deferred'].includes(item.status)) {
      return item;
    }
    return evaluateProposal(item, { ...opts, genome, experiments, goldenEval });
  });

  return {
    ok: true,
    genome,
    genomeExistsOnDisk: fs.existsSync(opts.genomePath || GENOME_PATH),
    snapshots: snapshots.map(({ version, createdAt }) => ({ version, createdAt })),
    goldenEval: {
      passed: goldenEval.passed,
      total: goldenEval.total,
      failedCount: goldenEval.failedCount,
      goldenHash: goldenEval.goldenHash,
    },
    attribution,
    hypotheses: proposals,
    activeCanaries: (experiments.activeCanaries || []).filter((c) => c.status === 'active'),
    canaryHealth,
    p2Readiness,
    lastPromotedByLane: experiments.lastPromotedByLane || {},
    recentChangelog,
    modeCollapse: attribution?.replyStats?.modeCollapse || null,
    lockActive: isRsiLocked(opts),
  };
}
