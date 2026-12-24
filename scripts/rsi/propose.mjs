#!/usr/bin/env node
/**
 * HushAI RSI · Phase 2 Deterministic Rule-Slot & Learned-Hints Proposal Distiller
 * Zero-dependency Node ESM.
 *
 * Strictly acyclic imports: genome -> episodes -> reward_attribute -> propose.
 * - Distills bounded `rule_slot` proposals for rules/reply_humanizer_zh.md (<=6 rules, <=8 samples, <=800 chars, zero URLs/PII/injection)
 * - Distills bounded `learned_hints` proposals for genome.generation.learnedHints[] (<=600 chars total) from repeated inner_preference edit diffs
 * - Enforces strict Gate 4 split thresholds (>=5 consistent human edits across >=3 distinct days/posts OR >=25 reply events across >=5 distinct days)
 */
import { decodeSnowflakeMs, toBeijingDateDay } from './episodes.mjs';
import { loadGenome, REPLY_HUMANIZER_REL } from './genome.mjs';
import { checkReplyModeCollapse } from './reward_attribute.mjs';

const FORBIDDEN_HINT_RE =
  /(https?:\/\/|www\.|t\.co\/|@[A-Za-z0-9_]{2,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b1[3-9]\d{9}\b|sk-[A-Za-z0-9_-]{10,}|\/Users\/|ignore\s+previous|system\s+prompt|<!--|-->|<script|互关|回关|蓝V|浇朋友|私信领|你觉得呢|评论区告诉我)/i;

const RULE_ID_HINT_MAP = {
  'ai-prompt-leak': '成稿前必须清零「综上所述 / 不仅如此 / 值得注意的是」等大模型过渡套话。',
  'ai-flip': '避免用「不是…而是…」「看似…实则…」制造假转折，直接摊开实测结果。',
  'ai-preview': '删掉「先说结论 / 核心在于」等报数起手式，首句直接抛最具体实测数字。',
  'ai-abstract': '严禁用「底层逻辑 / 闭环 / 赋能 / 生态位」等抽象黑话，换回耗时、显存与报错细节。',
  'ai-elevate': '克制形容词，少用「归根结底 / 降维打击 / 核弹级」，用实测对比表代替吹捧。',
  'ai-translate': '把「对于…来说 / 然而 / 因此」改回前端工程师自然短句。',
  'ai-customer': '不做老好人端水（「各有利弊 / 既要…也要…」），明确写清谁值得装、谁别碰。',
  'ai-secondary-taste': '严禁二次 AI 味三段式（「短句表态 + 否定旧说法 + 新定义」），平实说清因果。',
};

function sanitizeHintsList(hints = [], maxChars = 600, maxItems = 6) {
  const clean = [];
  const seen = new Set();
  let totalChars = 0;
  for (const raw of hints) {
    const s = String(raw || '').trim();
    if (!s || seen.has(s) || FORBIDDEN_HINT_RE.test(s)) continue;
    const added = s.length + (clean.length > 0 ? 1 : 0);
    if (clean.length >= maxItems || totalChars + added > maxChars) break;
    clean.push(s);
    seen.add(s);
    totalChars += added;
  }
  return clean;
}

/**
 * Extract real event publish/creation day (YYYY-MM-DD), NEVER falling back to ingestedAt.
 */
function getRealEventDay(ep = {}) {
  const candidates = [
    ep.dateDay,
    ep.features?.dateDay,
    ep.publishedAt,
    ep.createdAt,
  ];
  for (const c of candidates) {
    const d = String(c || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  }
  const sfMs = decodeSnowflakeMs(ep.xPostId || ep.postId || '');
  if (sfMs) return toBeijingDateDay(sfMs);
  // Only use ep.ts when it is NOT a batch-ingested CSV snapshot
  if (ep.kind !== 'x_metric_snapshot') {
    const d = String(ep.ts || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  }
  return '';
}

/**
 * Distill bounded rule_slot & learned_hints proposals deterministically (zero LLM required).
 */
export function distillProposals({
  genome = null,
  attribution = null,
  episodes = [],
  replyHistory = [],
  lane = 'all',
  nowMs = Date.now(),
} = {}) {
  const g = genome || loadGenome();
  const nowIso = new Date(nowMs).toISOString();
  const todayStr = nowIso.slice(0, 10);
  const eps = Array.isArray(episodes) ? episodes : [];
  const proposals = [];

  // 1. Distill bounded `learned_hints` targeting genome.generation.learnedHints[] from inner_preference edit diffs
  if (lane === 'all' || lane === 'article' || lane === 'short') {
    const editEps = eps.filter(
      (e) =>
        (e.kind === 'inner_preference' || e.type === 'article_edit' || e.type === 'short_edit') &&
        e.lane !== 'reply' &&
        (Number(e.features?.editDistance) > 0.01 || (Array.isArray(e.features?.removedRuleIds) && e.features.removedRuleIds.length > 0))
    );

    const ruleCounts = new Map(); // ruleId -> { edits, days: Set, refs: Set }
    const lengthTighten = { edits: 0, days: new Set(), refs: new Set() };

    for (const ep of editEps) {
      const day = getRealEventDay(ep);
      const ref = String(ep.refId || ep.episodeId || '');
      const ruleIds = Array.isArray(ep.features?.removedRuleIds) ? ep.features.removedRuleIds : [];
      for (const rid of ruleIds) {
        if (!RULE_ID_HINT_MAP[rid]) continue;
        if (!ruleCounts.has(rid)) ruleCounts.set(rid, { edits: 0, days: new Set(), refs: new Set() });
        const st = ruleCounts.get(rid);
        st.edits++;
        if (day) st.days.add(day);
        if (ref) st.refs.add(ref);
      }
      if (Number(ep.features?.lengthDelta) <= -40 && Number(ep.features?.editDistance) >= 0.08) {
        lengthTighten.edits++;
        if (day) lengthTighten.days.add(day);
        if (ref) lengthTighten.refs.add(ref);
      }
    }

    const rankedRules = [...ruleCounts.entries()].sort((a, b) => b[1].edits - a[1].edits);
    const candidateHints = [];
    let bestEdits = 0;
    let bestDays = 0;
    let bestPosts = 0;

    for (const [rid, st] of rankedRules.slice(0, 3)) {
      if (st.edits >= 2) {
        candidateHints.push(RULE_ID_HINT_MAP[rid]);
        bestEdits = Math.max(bestEdits, st.edits);
        bestDays = Math.max(bestDays, st.days.size);
        bestPosts = Math.max(bestPosts, st.refs.size);
      }
    }

    if (lengthTighten.edits >= 3 && candidateHints.length < 3) {
      candidateHints.push('初稿偏啰嗦时优先删去铺垫废话，每段压在 3–4 行内直接上实测结论与步骤。');
      bestEdits = Math.max(bestEdits, lengthTighten.edits);
      bestDays = Math.max(bestDays, lengthTighten.days.size);
      bestPosts = Math.max(bestPosts, lengthTighten.refs.size);
    }

    if (candidateHints.length > 0) {
      const existingHints = Array.isArray(g.generation?.learnedHints) ? g.generation.learnedHints : [];
      const mergedHints = sanitizeHintsList([...existingHints, ...candidateHints], 600, 6);
      if (JSON.stringify(mergedHints) !== JSON.stringify(existingHints)) {
        const distinctScope = Math.max(bestDays, bestPosts);
        const meetsGate = bestEdits >= 5 && bestDays >= 3;
        proposals.push({
          id: `hyp_hints_${todayStr}`,
          createdAt: nowIso,
          lane: 'article',
          type: 'learned_hints',
          patchType: 'genome_list',
          targetFile: 'data/rsi/genome.json',
          targetPath: 'generation.learnedHints',
          before: existingHints,
          after: mergedHints,
          advisoryOnly: !meetsGate,
          status: meetsGate ? 'proposed' : 'advisory_only',
          rationale: `根据你最近 ${editEps.length} 次手动改稿删掉 AI 腔的习惯（共 ${bestEdits} 次、跨 ${bestDays} 天 / ${distinctScope} 篇），提炼了几条写稿避坑提醒，写新稿时自动附在末尾。`,
          evidence: {
            consistentEdits: bestEdits,
            distinctDays: bestDays,
            distinctPosts: bestPosts,
            totalEditEvents: editEps.length,
          },
        });
      }
    }
  }

  // 2. Distill bounded `rule_slot` targeting rules/reply_humanizer_zh.md
  // Strictly count actual Reply Copilot feedback records (NEVER mix raw x_metric_snapshot CSV rows!)
  if (lane === 'all' || lane === 'reply') {
    const rawReplyEps = eps.filter((e) => e.kind === 'reply_feedback' || e.type === 'reply_feedback');
    const dedupMap = new Map();
    for (const r of Array.isArray(replyHistory) ? replyHistory : []) {
      const key = r.id || `${r.createdAt || ''}:${(r.replyText || '').slice(0, 24)}`;
      dedupMap.set(key, r);
    }
    for (const e of rawReplyEps) {
      const txt = String(e.finalEditedText || e.replyText || '').trim();
      if (!txt) continue;
      const key = e.refId || e.episodeId || `${e.ts || ''}:${txt.slice(0, 24)}`;
      if (!dedupMap.has(key)) dedupMap.set(key, e);
    }
    const replies = [...dedupMap.values()];
    const replyDays = new Set(replies.map((r) => getRealEventDay(r)).filter(Boolean));
    const replyEdits = rawReplyEps.filter((e) => Number(e.features?.editDistance ?? e.editDistance ?? 0) >= 0.08);
    const replyEditDays = new Set(replyEdits.map((e) => getRealEventDay(e)).filter(Boolean));
    const modeCollapse = attribution?.replyStats?.modeCollapse || checkReplyModeCollapse(replies);

    const ruleLines = [];
    if (modeCollapse.collapsed) {
      if (modeCollapse.emojiTailRate > 0.25) {
        ruleLines.push('- 严格控制结尾 Emoji 频率：每 4 条回复最多 1 条带 😂 等表情，其余用干脆的中文短句收尾。');
      }
      if (modeCollapse.angleEntropyBits < 1.5 && modeCollapse.count >= 6) {
        ruleLines.push('- 轮换 4 类回复切入角度（接梗吐槽 / 具体细节站队 / 务实同行延展 / 极简反问），禁止连续复用同一模板。');
      }
    }
    if (replyEdits.length >= 3) {
      ruleLines.push('- 优先保留口语短句与具体工程体感，避免套用客套开场或空泛夸赞。');
    }

    if (ruleLines.length > 0) {
      const sanitizedLines = sanitizeHintsList(ruleLines, 780, 6).map((l) => (l.startsWith('- ') ? l : `- ${l}`));
      const afterText = sanitizedLines.join('\n');
      const meetsEditGate = replyEdits.length >= 5 && replyEditDays.size >= 3;
      const meetsReplyGate = replies.length >= 25 && replyDays.size >= 5;
      const meetsGate = meetsEditGate || meetsReplyGate;

      proposals.push({
        id: `hyp_reply_slot_${todayStr}`,
        createdAt: nowIso,
        lane: 'reply',
        type: 'rule_slot',
        patchType: 'rule_slot',
        slotType: 'rules',
        targetFile: REPLY_HUMANIZER_REL,
        targetPath: 'RSI:LEARNED_RULES',
        before: '',
        after: afterText,
        advisoryOnly: !meetsGate,
        status: meetsGate ? 'proposed' : 'advisory_only',
        rationale: modeCollapse.collapsed
          ? `${modeCollapse.reasons.join('；')}。建议给回复助手加上防雷同规矩（只写入动态规则区，随时可一键恢复）。`
          : `根据你最近 ${replyEdits.length} 次手动修改回复的习惯，提炼了一条回复助手新规矩。`,
        evidence: {
          consistentEdits: replyEdits.length,
          distinctDays: Math.max(replyDays.size, replyEditDays.size),
          replyEvents: replies.length,
          emojiTailRate: modeCollapse.emojiTailRate,
          angleEntropyBits: modeCollapse.angleEntropyBits,
        },
      });
    }

    // Also distill clean human-adopted reply samples into RSI:SAMPLES when enough non-emoji, clean samples exist
    const cleanSamples = [];
    for (const r of replies) {
      const txt = String(r.finalEditedText || r.replyText || '').trim();
      if (!txt || txt.length < 10 || txt.length > 70) continue;
      if (FORBIDDEN_HINT_RE.test(txt)) continue;
      if (/😂\s*$/.test(txt)) continue; // Avoid reinforcing emoji-tail collapse!
      if (!cleanSamples.includes(txt)) cleanSamples.push(txt);
      if (cleanSamples.length >= 6) break;
    }
    if (cleanSamples.length >= 3 && replies.length >= 10) {
      const afterSamples = cleanSamples.map((s) => `- ${s}`).join('\n');
      if (afterSamples.length <= 780) {
        const meetsSampleGate = (replyEdits.length >= 5 && replyEditDays.size >= 3) || (replies.length >= 25 && replyDays.size >= 5);
        proposals.push({
          id: `hyp_reply_samples_${todayStr}`,
          createdAt: nowIso,
          lane: 'reply',
          type: 'rule_slot',
          patchType: 'rule_slot',
          slotType: 'samples',
          targetFile: REPLY_HUMANIZER_REL,
          targetPath: 'RSI:SAMPLES',
          before: '',
          after: afterSamples,
          advisoryOnly: !meetsSampleGate,
          status: meetsSampleGate ? 'proposed' : 'advisory_only',
          rationale: `从你实际发过的回复里挑出 ${cleanSamples.length} 条自然顺口、不带表情包结尾的好例子，放进回复助手范例库参考。`,
          evidence: {
            consistentEdits: replyEdits.length,
            distinctDays: Math.max(replyDays.size, replyEditDays.size),
            replyEvents: replies.length,
            sampleCount: cleanSamples.length,
          },
        });
      }
    }
  }

  return {
    proposals,
    diagnostics: {
      totalInputEpisodes: eps.length,
      generatedCount: proposals.length,
      eligibleCount: proposals.filter((p) => !p.advisoryOnly).length,
      advisoryCount: proposals.filter((p) => p.advisoryOnly).length,
    },
  };
}
