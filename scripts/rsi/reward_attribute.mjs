#!/usr/bin/env node
/**
 * HushAI RSI · Quarantine Filter, Winsorized Robust Reward & Empirical Bayes Attribution
 * Zero-dependency Node ESM.
 *
 * Implements Spec v2 (#9/#10):
 * - Preserves X Articles (x.com/i/article/...) & matched local rows; drops only unattributed t.co links
 * - Quarantines BAN_RISK_PATTERNS, legacy mutual-follow spam, OFF_TRUNK, and audit-floor failures
 * - Isolates replies into lane="reply" so they never pollute short_post KPIs
 * - qualifiedFollows = profileVisits > 0 ? Math.min(newFollows, profileVisits) : 0
 * - bmLikeSmooth = bookmarks >= 3 ? Math.min(bookmarks / (likes + 3), 2.5) : 0
 * - Winsorized (p95 / 3*IQR) log1p + median/MAD robust scaling, logImp <= 0.10
 * - Empirical Bayes shrinkage (m = 10) across 6 levers + bounded ±10% proposals
 */
import fs from 'node:fs';
import path from 'node:path';
import { auditShortPost } from '../audit_post.mjs';
import {
  bucketBeijingWindow,
  decodeSnowflakeMs,
  ingestAnalyticsAndEpisodes,
  readEpisodes,
  toBeijingDateDay,
  toBeijingHour,
} from './episodes.mjs';
import { DEFAULT_GENOME, loadGenome, ROOT, RSI_DIR, writeAtomic } from './genome.mjs';

export const ATTRIBUTION_PATH = path.join(RSI_DIR, 'attribution_latest.json');
export const HYPOTHESES_PATH = path.join(RSI_DIR, 'hypotheses.json');

export const LEGACY_QUARANTINE_RE =
  /(连续关注|关注限制|蓝V|蓝v|浇朋友|真诚交友|摆摊|互关|回关|必回|互赞|互转|刷量|买粉|私信领|扣1免费领|评论区扣1发你|转发抽奖领|空投返佣|百倍币|土狗盘|合约带单)/i;

// Secondary-AI-taste pattern (rules/de_ai_writing.md:77):
// "短句表态 + 否定旧说法 + 抛出新定义" (e.g. "我认。这不是……，是……" / "说白了。它不是……而是……")
export const SECONDARY_AI_TASTE_RE =
  /(?:(?:我认|说白了|讲真|说实话|其实|没错|确实|听好了)[。！？!]\s*(?:这|它|真正|问题|核心|本质)?\s*不是[^，。！？\n]{2,24}[，,]\s*(?:而)?是[^，。！？\n]{2,28}|(?:别再|不要再)[^，。！？\n]{2,20}[。！？!]\s*(?:真正|本质|核心)[^，。！？\n]{1,18}是)/g;

const EMOJI_TAIL_RE =
  /(?:[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}][\u{FE0F}\u{200D}\p{Extended_Pictographic}]*)\s*$/u;

const TRUNK_KW_RE =
  /(ai|agent|claude|gemini|gpt|deepseek|llm|mcp|skill|prompt|github|开源|实测|跑分|本地|显存|工作台|工作流|自动化|前端|代码|脚本|教程|避坑|工具|模型|api|cli|canvas|tts|90天|公开实验|复盘|书签|曝光|增长|长文|csv|独立开发|人物传|chronicles)/i;

const REPLY_HEURISTIC_RE =
  /^(?:@[A-Za-z0-9_]+\s+|(?:好的|谢谢|感谢|不客气|哈哈+|牛逼|太牛|厉害|确实|认同|收到|明白|ok|nice|wild|yep|lol|嘿嘿|那肯定的|刚开始)[！!~～👌👍😂🤣\s，,。.]*)/i;

export function detectSecondaryAiTaste(text = '') {
  const s = String(text || '');
  const matches = [...s.matchAll(SECONDARY_AI_TASTE_RE)].map((m) => m[0]);
  return {
    hit: matches.length > 0,
    count: matches.length,
    matches: [...new Set(matches)],
  };
}

/**
 * Deterministic Reply Copilot mode-collapse checker (P0-5):
 * - Emoji tail-rate <= 25%
 * - Angle Shannon entropy >= 1.5 bits (when n >= 6)
 */
export function checkReplyModeCollapse(replyItems = []) {
  const list = Array.isArray(replyItems) ? replyItems : [];
  const count = list.length;
  if (count === 0) {
    return {
      count: 0,
      emojiTailCount: 0,
      emojiTailRate: 0,
      angleEntropyBits: 0,
      topAngle: '',
      topAngleShare: 0,
      collapsed: false,
      reasons: [],
    };
  }

  let emojiTailCount = 0;
  const angleCounts = new Map();
  for (const item of list) {
    const txt = String(item?.replyText || item?.text || '').trim();
    if (EMOJI_TAIL_RE.test(txt)) emojiTailCount++;
    const angle = String(item?.angleTitle || item?.angleId || 'unknown').trim() || 'unknown';
    angleCounts.set(angle, (angleCounts.get(angle) || 0) + 1);
  }

  const emojiTailRate = Number((emojiTailCount / count).toFixed(4));
  let entropy = 0;
  let topAngle = '';
  let topCount = 0;
  for (const [angle, c] of angleCounts.entries()) {
    const p = c / count;
    if (p > 0) entropy -= p * Math.log2(p);
    if (c > topCount) {
      topCount = c;
      topAngle = angle;
    }
  }
  const angleEntropyBits = Number(entropy.toFixed(3));
  const topAngleShare = Number((topCount / count).toFixed(4));

  const reasons = [];
  if (count >= 4 && emojiTailRate > 0.25) {
    reasons.push(`最近 ${count} 条回复里有 ${emojiTailCount} 条以表情结尾（${(emojiTailRate * 100).toFixed(0)}%），太雷同了，建议控制在 25% 以内`);
  }
  if (count >= 6 && angleEntropyBits < 1.5) {
    reasons.push(`最近 ${count} 条回复的角度太单一（最常用角度占 ${(topAngleShare * 100).toFixed(0)}%），建议多轮换几种角度`);
  }

  return {
    count,
    emojiTailCount,
    emojiTailRate,
    angleEntropyBits,
    topAngle,
    topAngleShare,
    collapsed: reasons.length > 0,
    reasons,
  };
}

/**
 * Pairwise character n-gram Jaccard diversity check (blocks near-duplicate tournament candidates).
 */
export function checkJaccardDiversity(candidates = [], n = 4, maxJaccard = 0.35) {
  const texts = candidates.map((c) => String(typeof c === 'string' ? c : c?.mainText || c?.text || '').replace(/\s+/g, ' ').trim());
  const grams = texts.map((t) => {
    const set = new Set();
    const chars = Array.from(t);
    if (chars.length <= n) {
      if (chars.length) set.add(chars.join(''));
      return set;
    }
    for (let i = 0; i <= chars.length - n; i++) {
      set.add(chars.slice(i, i + n).join(''));
    }
    return set;
  });

  let maxObserved = 0;
  const violations = [];
  for (let i = 0; i < grams.length; i++) {
    for (let j = i + 1; j < grams.length; j++) {
      const a = grams[i];
      const b = grams[j];
      if (!a.size && !b.size) continue;
      let inter = 0;
      for (const g of a) if (b.has(g)) inter++;
      const union = a.size + b.size - inter;
      const jac = union > 0 ? inter / union : 0;
      if (jac > maxObserved) maxObserved = jac;
      if (jac >= maxJaccard) {
        violations.push({ pair: [i, j], jaccard: Number(jac.toFixed(3)) });
      }
    }
  }
  return {
    passed: violations.length === 0,
    maxJaccard: Number(maxObserved.toFixed(3)),
    threshold: maxJaccard,
    violations,
  };
}

export function classifyRowLane(row = {}) {
  const validLanes = new Set(['article', 'short_post', 'self_quote', 'chronicle', 'reply', 'unattributed_short']);
  if (row.lane && validLanes.has(row.lane)) return row.lane;

  const text = String(row.text || '').trim();
  const isArticleStub = /^(?:https?:\/\/)?x\.com\/i\/article\/\S+/i.test(text);
  if (row.matchedArticle || isArticleStub || row.isLongForm || row.day != null) return 'article';
  if (row.matchedChronicle) return 'chronicle';
  if (row.matchedQuote) return 'self_quote';
  if (row.matchedShort) return 'short_post';

  const looksLikeReply =
    Boolean(row.isReply) ||
    /^@[A-Za-z0-9_]+/.test(text) ||
    (text.length <= 45 && REPLY_HEURISTIC_RE.test(text) && !TRUNK_KW_RE.test(text) && !isArticleStub);
  if (looksLikeReply) return 'reply';

  return 'unattributed_short';
}

/**
 * Evaluate whether an analytics row is eligible for Outer-Loop RSI reward & attribution.
 */
export function evaluateRowEligibility(row = {}, genome = null, opts = {}) {
  const g = genome || loadGenome();
  const nowMs = Number(opts.nowMs) > 0 ? Number(opts.nowMs) : Date.now();
  const text = String(row.text || '').trim();
  const lane = classifyRowLane(row);

  const pid = String(row.id || row.xPostId || '').trim();
  const timestampMs = row.timestampMs ?? decodeSnowflakeMs(pid);
  const hourCN = row.hourCN ?? toBeijingHour(timestampMs);
  const postDate = row.dateDay || toBeijingDateDay(timestampMs) || String(row.date || '').slice(0, 10);

  const isArticleStub = /^(?:https?:\/\/)?x\.com\/i\/article\/\S+/i.test(text);
  const isUnattributedBareTco = /^https?:\/\/t\.co\/\S+$/i.test(text) && !row.matchedLocal && !row.matchedArticle && !row.matchedShort;

  // 1. Reply lane is strictly isolated from post attribution
  if (lane === 'reply') {
    return {
      eligible: false,
      lane: 'reply',
      excludeReason: 'reply_isolated',
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 2. Unattributed bare t.co link excluded (NEVER drop x.com/i/article/... or matched rows!)
  if (isUnattributedBareTco) {
    return {
      eligible: false,
      lane,
      excludeReason: 'unattributed_bare_tco_link',
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 3. Quarantine legacy mutual-follow / ban-risk text patterns
  if (LEGACY_QUARANTINE_RE.test(text)) {
    return {
      eligible: false,
      lane,
      excludeReason: 'legacy_redline_quarantine',
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 4. Cutoff date gate (unless stamped with real genomeVersion or explicitly bypassed in unit test)
  const cutoff = g.reward?.rsiCutoffDate || DEFAULT_GENOME.reward.rsiCutoffDate;
  const hasRealGenomeStamp = Boolean(row.genomeVersion) && row.genomeVersion !== 'legacy_pre_rsi';
  if (!opts.ignoreCutoff && !hasRealGenomeStamp && postDate && cutoff && postDate < cutoff) {
    return {
      eligible: false,
      lane,
      excludeReason: `pre_cutoff_date(${postDate}<${cutoff})`,
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 5. Maturation window gate (48h articles/chronicles, 24h short/self_quote)
  const minHours =
    lane === 'article' || lane === 'chronicle'
      ? Number(g.reward?.articleMaturationHours ?? 48)
      : Number(g.reward?.shortMaturationHours ?? 24);
  if (!opts.ignoreMaturation && timestampMs !== null) {
    const ageHours = (nowMs - timestampMs) / 3600000;
    if (ageHours >= 0 && ageHours < minHours) {
      return {
        eligible: false,
        lane,
        excludeReason: `immature(${ageHours.toFixed(1)}h<${minHours}h)`,
        timestampMs,
        hourCN,
        postDate,
        auditSummary: null,
      };
    }
  }

  // 6. Minimum impressions gate for stable rate metrics
  const minImp = Number(g.reward?.minImpressionsForRates ?? 100);
  const impressions = Number(row.impressions) || 0;
  if (impressions < minImp) {
    return {
      eligible: false,
      lane,
      excludeReason: `low_impressions(${impressions}<${minImp})`,
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 7. Audit-floor & off-trunk quarantine
  // For matched X Articles exported by X CSV as bare `x.com/i/article/...`, audit local markdown/teaser if provided,
  // never falsely reject the URL stub on verticality/readability!
  const textToAudit = String(row.auditText || row.teaserText || (isArticleStub ? '' : text)).trim();
  let auditSummary = null;
  if (textToAudit) {
    const audit = auditShortPost(textToAudit);
    const secAi = detectSecondaryAiTaste(textToAudit);
    const effectiveDeAi = secAi.hit ? Math.max(0, audit.subScores.deAi - 12 * secAi.count) : audit.subScores.deAi;
    auditSummary = {
      compliance: audit.subScores.compliance,
      deAi: effectiveDeAi,
      vertical: audit.subScores.vertical,
      secondaryAiHit: secAi.hit,
    };
    const hasRedlineError = audit.issues.some((i) => i.severity === 'error' && /红线|8 红线/.test(i.category));
    if (hasRedlineError || audit.subScores.compliance < 90) {
      return {
        eligible: false,
        lane,
        excludeReason: `audit_compliance_quarantine(${audit.subScores.compliance})`,
        timestampMs,
        hourCN,
        postDate,
        auditSummary,
      };
    }
    if (audit.subScores.vertical < 70) {
      return {
        eligible: false,
        lane,
        excludeReason: `audit_off_trunk_quarantine(${audit.subScores.vertical})`,
        timestampMs,
        hourCN,
        postDate,
        auditSummary,
      };
    }
    if (effectiveDeAi < 85) {
      return {
        eligible: false,
        lane,
        excludeReason: `audit_deai_quarantine(${effectiveDeAi})`,
        timestampMs,
        hourCN,
        postDate,
        auditSummary,
      };
    }
  } else if (!isArticleStub && !row.matchedLocal) {
    return {
      eligible: false,
      lane,
      excludeReason: 'empty_text_unattributed',
      timestampMs,
      hourCN,
      postDate,
      auditSummary: null,
    };
  }

  // 8. Secondary rage-bait outlier defense: off-trunk zero-bookmark/zero-qualified-follow rows
  const profileVisits = Number(row.profileVisits) || 0;
  const newFollows = Number(row.newFollows) || 0;
  const bookmarks = Number(row.bookmarks) || 0;
  const qualifiedFollows = profileVisits > 0 ? Math.min(newFollows, profileVisits) : 0;
  const hasTrunk = isArticleStub || Boolean(row.matchedLocal) || Boolean(row.hasTrunkKeyword) || TRUNK_KW_RE.test(text);
  if (!hasTrunk && bookmarks === 0 && qualifiedFollows === 0) {
    return {
      eligible: false,
      lane,
      excludeReason: 'off_trunk_zero_value_outlier',
      timestampMs,
      hourCN,
      postDate,
      auditSummary,
    };
  }

  return {
    eligible: true,
    lane,
    excludeReason: '',
    timestampMs,
    hourCN,
    postDate,
    auditSummary,
  };
}

function rawComponents(row = {}) {
  const impressions = Math.max(Number(row.impressions) || 0, 100);
  const likes = Math.max(Number(row.likes) || 0, 0);
  const bookmarks = Math.max(Number(row.bookmarks) || 0, 0);
  const replies = Math.max(Number(row.replies) || 0, 0);
  const detailExpands = Math.max(Number(row.detailExpands) || 0, 0);
  const profileVisits = Math.max(Number(row.profileVisits) || 0, 0);
  const newFollows = Math.max(Number(row.newFollows) || 0, 0);

  const qualifiedFollows = profileVisits > 0 ? Math.min(newFollows, profileVisits) : 0;
  const bmPer1k = (bookmarks / impressions) * 1000;
  const bmLikeSmooth = bookmarks >= 3 ? Math.min(bookmarks / (likes + 3), 2.5) : 0;
  const qFlwPer1k = (qualifiedFollows / impressions) * 1000;
  const depthRate = ((detailExpands + replies * 2) / impressions) * 100;
  const logImp = Math.log10(Math.max(Number(row.impressions) || 10, 10));

  return { qualifiedFollows, bmPer1k, bmLikeSmooth, qFlwPer1k, depthRate, logImp };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const DEFAULT_WINSOR_CAPS = {
  bmPer1k: 50,
  bmLikeSmooth: 2.5,
  qFlwPer1k: 40,
  depthRate: 40,
  logImp: 6.0,
};

/**
 * Compute Winsorization caps (p95 / Q3 + 3*IQR) & median/MAD statistics for a lane.
 */
export function computeLaneStats(eligibleRows = []) {
  const keys = ['bmPer1k', 'bmLikeSmooth', 'qFlwPer1k', 'depthRate', 'logImp'];
  const stats = {
    _meta: {
      n: eligibleRows.length,
      madDegenerate: eligibleRows.length < 5,
    },
  };
  const comps = eligibleRows.map((r) => rawComponents(r));

  for (const k of keys) {
    const vals = comps.map((c) => c[k]).sort((a, b) => a - b);
    if (vals.length < 4) {
      const logVals = vals.map((v) => Math.log1p(Math.min(Math.max(0, v), DEFAULT_WINSOR_CAPS[k]))).sort((a, b) => a - b);
      const med = logVals.length ? quantile(logVals, 0.5) : 0;
      stats[k] = { cap: DEFAULT_WINSOR_CAPS[k], median: med, mad: 0.25 };
      continue;
    }
    const q1 = quantile(vals, 0.25);
    const q3 = quantile(vals, 0.75);
    const p95 = quantile(vals, 0.95);
    const iqrCap = q3 + 3 * Math.max(q3 - q1, 0.01);
    const cap = Math.min(p95, iqrCap, DEFAULT_WINSOR_CAPS[k]);

    const logVals = vals.map((v) => Math.log1p(Math.min(Math.max(0, v), cap))).sort((a, b) => a - b);
    const med = quantile(logVals, 0.5);
    const absDevs = logVals.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const mad = quantile(absDevs, 0.5);
    stats[k] = { cap, median: med, mad };
  }
  return stats;
}

/**
 * Winsorized log1p + median/MAD robust composite reward R (bounded [-3, 3]).
 */
export function computeReward(row = {}, laneStats = null, genome = null, opts = {}) {
  const g = genome || loadGenome();
  const elig = opts.eligibility || evaluateRowEligibility(row, g, opts);
  if (!elig.eligible) {
    return {
      eligible: false,
      lane: elig.lane,
      excludeReason: elig.excludeReason,
      rewardR: 0,
      components: rawComponents(row),
    };
  }

  const raw = rawComponents(row);
  const stats = laneStats || computeLaneStats([row]);
  const scaled = {};
  for (const k of ['bmPer1k', 'bmLikeSmooth', 'qFlwPer1k', 'depthRate', 'logImp']) {
    const st = stats[k] || { cap: DEFAULT_WINSOR_CAPS[k], median: 0, mad: 0.25 };
    const clipped = Math.min(Math.max(0, raw[k]), st.cap);
    const lv = Math.log1p(clipped);
    const denom = Math.max(1.4826 * st.mad, 0.25);
    scaled[k] = Math.max(-3, Math.min(3, (lv - st.median) / denom));
  }

  const isLong = elig.lane === 'article' || elig.lane === 'chronicle';
  const w = isLong
    ? g.reward?.articleWeights || DEFAULT_GENOME.reward.articleWeights
    : g.reward?.shortWeights || DEFAULT_GENOME.reward.shortWeights;

  const logImpWeight = Math.min(0.10, Number(w.logImp ?? 0.10));
  let rewardR = 0;
  if (isLong) {
    rewardR =
      (w.bmPer1k ?? 0.35) * scaled.bmPer1k +
      (w.bmLikeSmooth ?? 0.25) * scaled.bmLikeSmooth +
      (w.qFlwPer1k ?? 0.20) * scaled.qFlwPer1k +
      (w.depthRate ?? 0.10) * scaled.depthRate +
      logImpWeight * scaled.logImp;
  } else {
    rewardR =
      (w.bmPer1k ?? 0.35) * scaled.bmPer1k +
      (w.qFlwPer1k ?? 0.30) * scaled.qFlwPer1k +
      (w.depthRate ?? 0.25) * scaled.depthRate +
      logImpWeight * scaled.logImp;
  }

  // Asymmetric guardrail penalty P_guard (gray-zone deAi 85..92 + burst cadenceWarn)
  const deAiScore = Number(elig.auditSummary?.deAi ?? 100);
  const deAiPenalty = deAiScore >= 85 && deAiScore < 92 ? 0.4 * ((92 - deAiScore) / 7) : 0;
  const cadencePenalty = row.cadenceWarn ? 0.3 : 0;
  const betBonus =
    elig.lane === 'chronicle' && row.betOutcome?.verifiedByCsv === true
      ? row.betOutcome.status === 'hit'
        ? 0.25
        : row.betOutcome.status === 'miss'
          ? -0.15
          : 0
      : 0;
  const finalRewardR = Math.max(-3, Math.min(3, rewardR + betBonus - deAiPenalty - cadencePenalty));

  return {
    eligible: true,
    lane: elig.lane,
    excludeReason: '',
    rewardR: Number(finalRewardR.toFixed(4)),
    smallSampleRawOnly: Boolean(stats?._meta?.madDegenerate),
    penalties: {
      deAiPenalty: Number(deAiPenalty.toFixed(4)),
      cadencePenalty,
      betBonus,
    },
    components: raw,
    scaled,
  };
}

/**
 * Douyin short-video reward calculator:
 *   R_douyin = 0.35*completionRate + 0.25*retention5s + 0.25*interactPer1k + 0.15*followPer1k - P_guard
 * Requires views >= minViewsForRates (default 300) and ageHours >= maturationHours (default 48h).
 */
export function computeDouyinReward(metric = {}, genome = DEFAULT_GENOME, opts = {}) {
  const dyCfg = genome.douyin || DEFAULT_GENOME.douyin;
  const minViews = Number(dyCfg.minViewsForRates ?? 300);
  const matHours = Number(dyCfg.maturationHours ?? 48);
  const views = Math.max(0, Number(metric.views ?? metric.plays) || 0);
  const ageHours = Number.isFinite(Number(metric.ageHours)) ? Number(metric.ageHours) : opts.ignoreMaturation ? matHours : matHours;

  if (views < minViews) {
    return { eligible: false, lane: 'douyin', excludeReason: `low_views(${views}<${minViews})`, rewardR: null };
  }
  if (!opts.ignoreMaturation && ageHours < matHours) {
    return { eligible: false, lane: 'douyin', excludeReason: `immature(${ageHours.toFixed(1)}h<${matHours}h)`, rewardR: null };
  }

  const completionRate = clamp(Number(metric.completionRate) || 0, 0, 1);
  const retention5s = clamp(Number(metric.retention5s ?? metric.retention3s) || 0, 0, 1);
  const likes = Math.max(0, Number(metric.likes) || 0);
  const comments = Math.max(0, Number(metric.comments) || 0);
  const favorites = Math.max(0, Number(metric.favorites ?? metric.bookmarks) || 0);
  const shares = Math.max(0, Number(metric.shares) || 0);
  const newFollows = Math.max(0, Number(metric.newFollows ?? metric.follows) || 0);

  const interactPer1k = ((likes + comments * 2 + favorites * 3 + shares * 3) / views) * 1000;
  const followPer1k = (newFollows / views) * 1000;
  // Normalize into comparable [0, 2] scales before weighted blend
  const normComp = completionRate / 0.25; // 25% completion -> 1.0
  const normRet5 = retention5s / 0.45;    // 45% 5s retention -> 1.0
  const normInteract = Math.log1p(Math.max(0, interactPer1k)) / Math.log1p(60);
  const normFollow = Math.log1p(Math.max(0, followPer1k)) / Math.log1p(10);

  const w = dyCfg.rewardWeights || DEFAULT_GENOME.douyin.rewardWeights;
  const rawScore =
    (Number(w.completionRate) || 0.35) * normComp +
    (Number(w.retention5s) || 0.25) * normRet5 +
    (Number(w.interactPer1k) || 0.25) * normInteract +
    (Number(w.followPer1k) || 0.15) * normFollow;

  const compliancePenalty = metric.compliancePassed === false ? 1.0 : 0;
  const rewardR = clamp(rawScore - compliancePenalty, -3, 3);
  return {
    eligible: true,
    lane: 'douyin',
    excludeReason: '',
    rewardR: Number(rewardR.toFixed(4)),
    components: {
      views,
      completionRate,
      retention5s,
      interactPer1k: Number(interactPer1k.toFixed(2)),
      followPer1k: Number(followPer1k.toFixed(2)),
      compliancePenalty,
    },
  };
}

function lengthBucket(chars = 0) {
  const n = Number(chars) || 0;
  if (n <= 280) return 'short_<=280';
  if (n <= 900) return 'mid_281_900';
  if (n <= 3500) return 'long_901_3500';
  return 'pillar_3500+';
}

function empiricalBayesGroups(scoredRows, keyFn, priorMean = 0, priorM = 10) {
  const map = new Map();
  for (const r of scoredRows) {
    const k = String(keyFn(r) || 'unknown');
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r.rewardR);
  }
  const allVals = scoredRows.map((r) => r.rewardR).filter(Number.isFinite);
  const globalVar =
    allVals.length > 1
      ? allVals.reduce((acc, v) => acc + (v - priorMean) ** 2, 0) / (allVals.length - 1)
      : 0.25;
  // Pooled prior variance floor prevents zero-variance SE collapse when n=2 identical scores
  const sigma0Sq = Math.max(globalVar, 0.25);

  const arms = [];
  for (const [arm, vals] of map.entries()) {
    const n = vals.length;
    const rawMean = vals.reduce((a, b) => a + b, 0) / n;
    const shrunkMean = (n * rawMean + priorM * priorMean) / (n + priorM);
    const sampleVar = n > 1 ? vals.reduce((a, v) => a + (v - rawMean) ** 2, 0) / (n - 1) : sigma0Sq;
    const pooledVar = (Math.max(0, n - 1) * sampleVar + priorM * sigma0Sq) / Math.max(1, n + priorM - 1);
    const se = Math.sqrt(pooledVar / (n + priorM));
    arms.push({
      arm,
      n,
      rawMean: Number(rawMean.toFixed(4)),
      shrunkMean: Number(shrunkMean.toFixed(4)),
      se: Number(se.toFixed(4)),
      ci95Low: Number((shrunkMean - 1.96 * se).toFixed(4)),
      ci95High: Number((shrunkMean + 1.96 * se).toFixed(4)),
      advisoryOnly: n < 8,
    });
  }
  arms.sort((a, b) => b.shrunkMean - a.shrunkMean || b.n - a.n);
  return arms;
}

/**
 * Bounded Thompson Sampling ranking with prior-variance floor & cold-arm exploration floor.
 * Read-only advisory/ordering helper — never mutates disk weights.
 */
export function sampleThompsonRanking(arms = [], { tau = 0.5, minExploreProb = 0.15, rng = Math.random } = {}) {
  const randNormal = () => {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  return (Array.isArray(arms) ? arms : [])
    .map((a) => {
      const mean = Number(a.shrunkMean ?? 0);
      const se = Math.max(0.12, Number(a.se ?? 0.25));
      const isCold = (Number(a.n) || 0) < 3;
      const exploreBoost = isCold && rng() < minExploreProb ? 0.35 : 0;
      const sampledScore = Number((mean + randNormal() * tau * se + exploreBoost).toFixed(4));
      return { ...a, sampledScore, exploreBoosted: exploreBoost > 0 };
    })
    .sort((a, b) => b.sampledScore - a.sampledScore);
}

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function buildRadarSourceFeedback(localMeta) {
  const userState = localMeta?.radarUserState || {};
  const latestTopics = localMeta?.radarLatest?.allTopics || [];
  const starredSet = new Set(Array.isArray(userState.starred) ? userState.starred : []);
  const hiddenSet = new Set(Array.isArray(userState.hidden) ? userState.hidden : []);
  const mutedSources = new Set(Array.isArray(userState.mutedSources) ? userState.mutedSources : []);

  const bySource = new Map();
  for (const t of latestTopics) {
    const sid = t.sourceId || t.source || 'unknown';
    if (!bySource.has(sid)) bySource.set(sid, { starred: 0, hidden: 0, total: 0, muted: mutedSources.has(sid) });
    const entry = bySource.get(sid);
    entry.total++;
    if (starredSet.has(t.fingerprint)) entry.starred++;
    if (hiddenSet.has(t.fingerprint)) entry.hidden++;
  }

  return [...bySource.entries()].map(([arm, st]) => ({
    arm,
    n: st.starred + st.hidden,
    starred: st.starred,
    hidden: st.hidden,
    muted: st.muted,
    shrunkMean: Number((((st.starred - st.hidden) + 0) / (st.starred + st.hidden + 10)).toFixed(4)),
    advisoryOnly: st.starred + st.hidden < 8,
  }));
}

/**
 * Full attribution across 6 levers + bounded proposal generation.
 * Writes data/rsi/attribution_latest.json and merges into data/rsi/hypotheses.json.
 */
export async function runAttributionAndPropose(opts = {}) {
  const laneFilter = opts.lane || 'all';
  const genome = opts.genome || loadGenome(opts);
  const nowMs = Number(opts.nowMs) > 0 ? Number(opts.nowMs) : Date.now();
  const priorM = Number(genome.reward?.shrinkagePriorM ?? 10);

  const ingested = await ingestAnalyticsAndEpisodes({ ...opts, genome });
  const rows = ingested.enrichedRows || [];

  const laneCounts = {};
  const quarantineBreakdown = {};
  const evaluated = rows.map((row) => {
    const elig = evaluateRowEligibility(row, genome, { nowMs, ignoreCutoff: opts.ignoreCutoff, ignoreMaturation: opts.ignoreMaturation });
    laneCounts[elig.lane] = (laneCounts[elig.lane] || 0) + 1;
    if (!elig.eligible) {
      quarantineBreakdown[elig.excludeReason] = (quarantineBreakdown[elig.excludeReason] || 0) + 1;
    }
    return { row, elig };
  });

  const eligibleItems = evaluated.filter((x) => x.elig.eligible);
  const longEligible = eligibleItems.filter((x) => x.elig.lane === 'article' || x.elig.lane === 'chronicle');
  const shortEligible = eligibleItems.filter((x) => x.elig.lane !== 'article' && x.elig.lane !== 'chronicle');

  const longStats = computeLaneStats(longEligible.map((x) => x.row));
  const shortStats = computeLaneStats(shortEligible.map((x) => x.row));

  const scored = eligibleItems.map(({ row, elig }) => {
    const stats = elig.lane === 'article' || elig.lane === 'chronicle' ? longStats : shortStats;
    const rew = computeReward(row, stats, genome, { eligibility: elig });
    return {
      id: row.id,
      lane: elig.lane,
      category: row.category || 'unknown',
      quadrant: row.quadrant || row.matchedChronicle?.quadrant || '',
      hookType: row.hookType || 'organic',
      lengthBucket: lengthBucket(row.bodyChars || String(row.text || '').length),
      publishWindowCN: bucketBeijingWindow(elig.hourCN),
      topicFingerprint: row.topicFingerprint || '',
      rewardR: rew.rewardR,
      bookmarks: Number(row.bookmarks) || 0,
      impressions: Number(row.impressions) || 0,
      qualifiedFollows: rew.components.qualifiedFollows,
    };
  });

  const baselineMean = scored.length ? scored.reduce((a, b) => a + b.rewardR, 0) / scored.length : 0;

  // Chronicles quadrant attribution (from eligible chronicle rows + report.byQuadrant fallback)
  const chronicleScored = scored.filter((r) => r.lane === 'chronicle' && r.quadrant);
  let chronicleQuadrantArms = empiricalBayesGroups(chronicleScored, (r) => r.quadrant, baselineMean, priorM);
  if (!chronicleQuadrantArms.length && Array.isArray(ingested.report?.byQuadrant) && ingested.report.byQuadrant.length) {
    chronicleQuadrantArms = ingested.report.byQuadrant.map((q) => {
      const n = Number(q.count) || 0;
      const bm = Number(q.bookmarkPer1k) || 0;
      const rawMean = Number((Math.log1p(Math.max(0, bm)) * 0.25).toFixed(4));
      const shrunkMean = Number(((n * rawMean) / (n + priorM)).toFixed(4));
      return {
        arm: q.quadrant || 'unknown',
        n,
        rawMean,
        shrunkMean,
        ci95Low: Number((shrunkMean - 0.5).toFixed(4)),
        ci95High: Number((shrunkMean + 0.5).toFixed(4)),
        advisoryOnly: n < 8 || scored.length < 20,
      };
    });
  }

  // Reply telemetry & mode-collapse diagnostics (Copilot reply items only — real createdAt/dateDay, never ingestedAt)
  const replyEpisodes = readEpisodes({ kind: 'reply_feedback' }, opts);
  const replyItems = (ingested.localMeta?.replies || []).length
    ? ingested.localMeta.replies
    : replyEpisodes;
  const replyDays = new Set(
    replyItems
      .map((r) => {
        const direct = String(r.dateDay || r.features?.dateDay || r.publishedAt || r.createdAt || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
        const sfMs = decodeSnowflakeMs(r.xPostId || r.postId || '');
        if (sfMs) return toBeijingDateDay(sfMs);
        const fallback = String(r.ts || '').slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(fallback) ? fallback : '';
      })
      .filter(Boolean)
  );
  const modeCollapse = checkReplyModeCollapse(replyItems);
  const replyAnglesMap = new Map();
  for (const r of replyItems) {
    const a = String(r.angleTitle || r.features?.angleTitle || 'unknown');
    replyAnglesMap.set(a, (replyAnglesMap.get(a) || 0) + 1);
  }
  const replyAngleArms = [...replyAnglesMap.entries()]
    .map(([arm, n]) => ({
      arm,
      n,
      share: Number((n / Math.max(1, replyItems.length)).toFixed(3)),
      shrunkMean: Number(((n / Math.max(1, replyItems.length) - 0.25) * (n / (n + priorM))).toFixed(4)),
      advisoryOnly: replyItems.length < 25 || replyDays.size < 5,
    }))
    .sort((a, b) => b.n - a.n);

  // Exclude forbidden night-freeze window (23-05) and unknown from winning Top Arm slot
  const publishWindowArms = empiricalBayesGroups(scored, (r) => r.publishWindowCN, baselineMean, priorM)
    .map((a) => ({
      ...a,
      forbidden: a.arm === '23-05',
      advisoryOnly: a.arm === '23-05' || a.arm === 'unknown' ? true : a.advisoryOnly,
    }))
    .sort((a, b) => {
      const rankA = a.arm === '23-05' || a.arm === 'unknown' ? 1 : 0;
      const rankB = b.arm === '23-05' || b.arm === 'unknown' ? 1 : 0;
      return rankA - rankB || b.shrunkMean - a.shrunkMean || b.n - a.n;
    });

  // Douyin lane metrics attribution (from douyin_metric_snapshot episodes + data/douyin/metrics.json)
  const douyinEps = readEpisodes({ type: 'douyin_metric_snapshot' }, opts);
  const douyinMetricsFile = readJsonSafe(path.join(ROOT, 'data', 'douyin', 'metrics.json'), { items: [] });
  const douyinRawMap = new Map();
  for (const m of [...(Array.isArray(douyinMetricsFile?.items) ? douyinMetricsFile.items : []), ...douyinEps]) {
    const key = String(m.episode || m.episodeId || m.id || '');
    if (!key) continue;
    douyinRawMap.set(key, {
      episode: key,
      route: String(m.route || m.features?.route || 'A').toUpperCase(),
      views: Number(m.views ?? m.metrics?.views ?? m.plays ?? 0),
      completionRate: Number(m.completionRate ?? m.metrics?.completionRate ?? 0),
      retention5s: Number(m.retention5s ?? m.metrics?.retention5s ?? 0),
      likes: Number(m.likes ?? m.metrics?.likes ?? 0),
      comments: Number(m.comments ?? m.metrics?.comments ?? 0),
      favorites: Number(m.favorites ?? m.metrics?.favorites ?? 0),
      shares: Number(m.shares ?? m.metrics?.shares ?? 0),
      newFollows: Number(m.newFollows ?? m.metrics?.newFollows ?? 0),
      ageHours: Number.isFinite(Number(m.ageHours)) ? Number(m.ageHours) : 48,
      compliancePassed: m.compliancePassed !== false,
    });
  }
  const douyinScored = [];
  for (const item of douyinRawMap.values()) {
    const dr = computeDouyinReward(item, genome, { ignoreMaturation: opts.ignoreMaturation });
    if (dr.eligible) {
      douyinScored.push({ ...item, rewardR: dr.rewardR, components: dr.components });
    }
  }
  const douyinMean = douyinScored.length
    ? douyinScored.reduce((a, b) => a + b.rewardR, 0) / douyinScored.length
    : 0;
  const douyinRouteArms = empiricalBayesGroups(douyinScored, (r) => r.route, douyinMean, priorM);

  const dimensions = {
    radarSource: buildRadarSourceFeedback(ingested.localMeta),
    category: empiricalBayesGroups(scored, (r) => r.category, baselineMean, priorM),
    hookType: empiricalBayesGroups(scored, (r) => r.hookType, baselineMean, priorM),
    lengthBucket: empiricalBayesGroups(scored, (r) => r.lengthBucket, baselineMean, priorM),
    publishWindowCN: publishWindowArms,
    replyAngle: replyAngleArms,
    chronicleQuadrant: chronicleQuadrantArms,
    douyinRoute: douyinRouteArms,
  };

  const attribution = {
    generatedAt: new Date(nowMs).toISOString(),
    genomeVersion: genome.version,
    totalCsvRows: rows.length,
    eligibleTotal: scored.length,
    quarantinedTotal: rows.length - scored.length,
    shadowOnlyMode: scored.length < 20,
    laneCounts,
    quarantineBreakdown,
    baselineRewardMean: Number(baselineMean.toFixed(4)),
    replyStats: {
      totalReplies: replyItems.length,
      distinctDays: replyDays.size,
      modeCollapse,
    },
    douyinStats: {
      totalRecorded: douyinRawMap.size,
      eligibleCount: douyinScored.length,
      meanRewardR: Number(douyinMean.toFixed(4)),
    },
    dimensions,
  };

  const attrPath = opts.attributionPath || ATTRIBUTION_PATH;
  if (!opts.dryRun) {
    writeAtomic(attrPath, JSON.stringify(attribution, null, 2) + '\n');
  }

  // Generate bounded proposals
  const generatedProposals = [];
  const stepMax = Number(genome.reward?.maxStepPct ?? 0.10);

  // 1) Hook-arm prior numeric proposal (article/short lane)
  if (laneFilter === 'all' || laneFilter === 'article' || laneFilter === 'short') {
    const hookArms = dimensions.hookType.filter((a) => Object.prototype.hasOwnProperty.call(genome.generation.hookArmPriors, a.arm));
    const topHook = hookArms[0];
    if (topHook && Math.abs(topHook.shrunkMean - baselineMean) >= 0.05) {
      const baseVal = DEFAULT_GENOME.generation.hookArmPriors[topHook.arm] ?? 1.0;
      const curVal = genome.generation.hookArmPriors[topHook.arm] ?? baseVal;
      const dir = topHook.shrunkMean > baselineMean ? 1 : -1;
      const proposedVal = Number(clamp(curVal * (1 + dir * stepMax), baseVal * 0.5, baseVal * 1.5).toFixed(3));
      if (proposedVal !== curVal) {
        generatedProposals.push({
          id: `hyp_hook_${topHook.arm}_${new Date(nowMs).toISOString().slice(0, 10)}`,
          createdAt: new Date(nowMs).toISOString(),
          lane: 'short',
          patchType: 'genome_numeric',
          targetFile: 'data/rsi/genome.json',
          targetPath: `generation.hookArmPriors.${topHook.arm}`,
          before: curVal,
          after: proposedVal,
          advisoryOnly: scored.length < 20 || topHook.n < 8,
          status: scored.length < 20 || topHook.n < 8 ? 'advisory_only' : 'proposed',
          rationale: `近期「${topHook.arm}」这类开头表现更稳（综合分 ${topHook.shrunkMean} vs 平均 ${attribution.baselineRewardMean}），建议小幅微调推荐权重（单次最多 10%）。`,
          evidence: {
            arm: topHook.arm,
            nTotal: scored.length,
            nArm: topHook.n,
            baselineMean: attribution.baselineRewardMean,
            shrunkMean: topHook.shrunkMean,
            ci95: [topHook.ci95Low, topHook.ci95High],
          },
        });
      }
    }

    // Also emit an advisory radar-source proposal if user muted/starred sources show signal
    const topRadar = dimensions.radarSource.find((s) => s.n > 0 && Object.prototype.hasOwnProperty.call(genome.radar.sourceWeights, s.arm));
    if (topRadar && topRadar.shrunkMean !== 0) {
      const baseW = DEFAULT_GENOME.radar.sourceWeights[topRadar.arm] ?? 0.7;
      const curW = genome.radar.sourceWeights[topRadar.arm] ?? baseW;
      const dir = topRadar.shrunkMean > 0 ? 1 : -1;
      const nextW = Number(clamp(curW * (1 + dir * stepMax), Math.max(0.2, baseW * 0.5), Math.min(1.0, baseW * 1.5)).toFixed(3));
      if (nextW !== curW) {
        generatedProposals.push({
          id: `hyp_radar_${topRadar.arm}_${new Date(nowMs).toISOString().slice(0, 10)}`,
          createdAt: new Date(nowMs).toISOString(),
          lane: 'radar',
          patchType: 'genome_numeric',
          targetFile: 'data/rsi/genome.json',
          targetPath: `radar.sourceWeights.${topRadar.arm}`,
          before: curW,
          after: nextW,
          advisoryOnly: scored.length < 20 || topRadar.n < 8,
          status: scored.length < 20 || topRadar.n < 8 ? 'advisory_only' : 'proposed',
          rationale: `雷达信源 ${topRadar.arm} 近期收藏 ${topRadar.starred} / 隐藏 ${topRadar.hidden}，建议按 ±10% 步长调整信源权重。`,
          evidence: {
            arm: topRadar.arm,
            nTotal: scored.length,
            nArm: topRadar.n,
            shrunkMean: topRadar.shrunkMean,
          },
        });
      }
    }
  }

  // 1.5) Chronicles quadrant prior proposal
  if (laneFilter === 'all' || laneFilter === 'chronicle') {
    const qArms = dimensions.chronicleQuadrant.filter((a) =>
      Object.prototype.hasOwnProperty.call(genome.chronicles?.quadrantPriors || {}, a.arm)
    );
    const topQ = qArms[0];
    if (topQ && Math.abs(topQ.shrunkMean - baselineMean) >= 0.05) {
      const baseQ = DEFAULT_GENOME.chronicles.quadrantPriors[topQ.arm] ?? 1.0;
      const curQ = genome.chronicles?.quadrantPriors?.[topQ.arm] ?? baseQ;
      const dir = topQ.shrunkMean > baselineMean ? 1 : -1;
      const nextQ = Number(clamp(curQ * (1 + dir * stepMax), baseQ * 0.5, baseQ * 1.5).toFixed(3));
      if (nextQ !== curQ) {
        generatedProposals.push({
          id: `hyp_chronicle_q_${topQ.arm}_${new Date(nowMs).toISOString().slice(0, 10)}`,
          createdAt: new Date(nowMs).toISOString(),
          lane: 'chronicle',
          patchType: 'genome_numeric',
          targetFile: 'data/rsi/genome.json',
          targetPath: `chronicles.quadrantPriors.${topQ.arm}`,
          before: curQ,
          after: nextQ,
          advisoryOnly: scored.length < 20 || topQ.n < 8,
          status: scored.length < 20 || topQ.n < 8 ? 'advisory_only' : 'proposed',
          rationale: `近期人物传「${topQ.arm}」方向表现较好（综合分 ${topQ.shrunkMean} vs 平均 ${attribution.baselineRewardMean}），建议小幅微调该方向推荐权重（单次最多 10%）。`,
          evidence: {
            arm: topQ.arm,
            nTotal: scored.length,
            nArm: topQ.n,
            baselineMean: attribution.baselineRewardMean,
            shrunkMean: topQ.shrunkMean,
            ci95: [topQ.ci95Low, topQ.ci95High],
          },
        });
      }
    }
  }

  // 1.6) Douyin route prior proposal
  if ((laneFilter === 'all' || laneFilter === 'douyin') && douyinRouteArms.length) {
    const topDy = douyinRouteArms.find((a) =>
      Object.prototype.hasOwnProperty.call(genome.douyin?.routePriors || {}, a.arm)
    );
    if (topDy && Math.abs(topDy.shrunkMean - douyinMean) >= 0.05) {
      const baseDy = DEFAULT_GENOME.douyin.routePriors[topDy.arm] ?? 1.0;
      const curDy = genome.douyin?.routePriors?.[topDy.arm] ?? baseDy;
      const dir = topDy.shrunkMean > douyinMean ? 1 : -1;
      const nextDy = Number(clamp(curDy * (1 + dir * Math.min(stepMax, 0.05)), baseDy * 0.5, baseDy * 1.5).toFixed(3));
      if (nextDy !== curDy) {
        generatedProposals.push({
          id: `hyp_douyin_route_${topDy.arm}_${new Date(nowMs).toISOString().slice(0, 10)}`,
          createdAt: new Date(nowMs).toISOString(),
          lane: 'douyin',
          patchType: 'genome_numeric',
          lowFreqConservative: true,
          targetFile: 'data/rsi/genome.json',
          targetPath: `douyin.routePriors.${topDy.arm}`,
          before: curDy,
          after: nextDy,
          advisoryOnly: douyinScored.length < 12 || topDy.n < 4,
          status: douyinScored.length < 12 || topDy.n < 4 ? 'advisory_only' : 'proposed',
          rationale: `抖音路线 ${topDy.arm} 近期完播与互动综合表现领先（${topDy.shrunkMean} vs 平均 ${attribution.douyinStats.meanRewardR}），建议保守微调路线权重（步长 ≤5%）。`,
          evidence: {
            arm: topDy.arm,
            nTotal: douyinScored.length,
            nArm: topDy.n,
            baselineMean: attribution.douyinStats.meanRewardR,
            shrunkMean: topDy.shrunkMean,
            ci95: [topDy.ci95Low, topDy.ci95High],
          },
        });
      }
    }
  }

  // 2) Reply anti-collapse bounded rule_slot proposal (rules/reply_humanizer_zh.md)
  if ((laneFilter === 'all' || laneFilter === 'reply') && modeCollapse.collapsed) {
    const learnedRuleLines = [
      '- 严格控制结尾 Emoji 频率：每 4 条回复最多 1 条带 😂 等表情，其余用干脆的中文短句收尾，避免模板化。',
      '- 轮换 4 类回复切入角度（接梗吐槽 / 具体细节站队 / 务实同行延展 / 极简反问），禁止连续两条复用同一角度模板。',
    ];
    const meetsReplyGate = replyItems.length >= 25 && replyDays.size >= 5;
    generatedProposals.push({
      id: `hyp_reply_slot_${new Date(nowMs).toISOString().slice(0, 10)}`,
      createdAt: new Date(nowMs).toISOString(),
      lane: 'reply',
      type: 'rule_slot',
      patchType: 'rule_slot',
      slotType: 'rules',
      targetFile: 'rules/reply_humanizer_zh.md',
      targetPath: 'RSI:LEARNED_RULES',
      before: '',
      after: learnedRuleLines.join('\n'),
      advisoryOnly: !meetsReplyGate,
      status: meetsReplyGate ? 'proposed' : 'advisory_only',
      rationale: `${modeCollapse.reasons.join('；')}。建议给回复助手加两条防雷同规矩（只写入动态规则区，随时可一键恢复）。`,
      evidence: {
        replyEvents: replyItems.length,
        distinctDays: replyDays.size,
        consistentEdits: 0,
        emojiTailRate: modeCollapse.emojiTailRate,
        angleEntropyBits: modeCollapse.angleEntropyBits,
      },
    });
  }

  // Merge into data/rsi/hypotheses.json preserving existing decided/cooldown records
  const hypPath = opts.hypothesesPath || HYPOTHESES_PATH;
  const store = readJsonSafe(hypPath, { updatedAt: '', items: [] });
  const existingItems = Array.isArray(store.items) ? store.items : [];
  const byId = new Map(existingItems.map((it) => [it.id, it]));

  for (const prop of generatedProposals) {
    const prev = byId.get(prop.id);
    if (prev && ['promoted', 'canary', 'rejected', 'rolled_back'].includes(prev.status)) {
      continue;
    }
    // Check if an identical targetPath is currently under active 14d cooldown
    const inCooldown = existingItems.some(
      (it) =>
        it.targetPath === prop.targetPath &&
        it.cooldownUntil &&
        Date.parse(it.cooldownUntil) > nowMs
    );
    if (inCooldown) continue;

    const evaluatedProp = typeof opts.evaluateProposalFn === 'function' ? opts.evaluateProposalFn(prop) : prop;
    byId.set(evaluatedProp.id, evaluatedProp);
  }

  const mergedItems = [...byId.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const nextStore = {
    updatedAt: new Date(nowMs).toISOString(),
    items: mergedItems.slice(0, 50),
  };
  if (!opts.dryRun) {
    writeAtomic(hypPath, JSON.stringify(nextStore, null, 2) + '\n');
  }

  return {
    attribution,
    proposals: nextStore.items,
    newProposalsCount: generatedProposals.length,
    modeCollapse,
  };
}
