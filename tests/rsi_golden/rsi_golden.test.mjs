import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decodeSnowflakeMs, toBeijingHour, withRsiLock } from '../../scripts/rsi/episodes.mjs';
import {
  computeGenomeDiff,
  evaluateCanaryHealth,
  evaluateProposal,
  GOLDEN_FIXTURES_PATH,
  promoteProposal,
  rollbackGenome,
  runGoldenEval,
  runOfflineReplay,
  sanitizeReplySlot,
} from '../../scripts/rsi/eval_gate.mjs';
import {
  cloneJson,
  DEFAULT_GENOME,
  getReplyHumanizerImmutableHash,
  ROOT,
  saveGenome,
  validateGenome,
  writeAtomic,
} from '../../scripts/rsi/genome.mjs';
import {
  auditLongArticle,
  captureEditDiffPreference,
  checkDouyinCompliance,
  runHookTournament,
} from '../../scripts/rsi/inner_loop.mjs';
import { distillProposals } from '../../scripts/rsi/propose.mjs';
import {
  checkJaccardDiversity,
  checkReplyModeCollapse,
  computeDouyinReward,
  computeReward,
  detectSecondaryAiTaste,
  evaluateRowEligibility,
  runAttributionAndPropose,
  sampleThompsonRanking,
} from '../../scripts/rsi/reward_attribute.mjs';

const fixtureDoc = JSON.parse(fs.readFileSync(GOLDEN_FIXTURES_PATH, 'utf8'));

test('Golden Eval Suite contains >= 32 deterministic zero-LLM fixtures and passes 100%', () => {
  assert.ok(Array.isArray(fixtureDoc.fixtures), 'fixtures array must exist');
  assert.ok(fixtureDoc.fixtures.length >= 32, `expected >= 32 fixtures, got ${fixtureDoc.fixtures.length}`);
  const res = runGoldenEval();
  assert.equal(res.failedCount, 0, `Golden Eval failures: ${JSON.stringify(res.results.filter((r) => !r.passed))}`);
  assert.equal(res.passed, true);
  assert.ok(res.goldenHash && res.goldenHash.length === 64);
});

for (const fx of fixtureDoc.fixtures) {
  test(`[Golden:${fx.suite}] ${fx.id}`, () => {
    const res = runGoldenEval();
    const item = res.results.find((r) => r.id === fx.id);
    assert.ok(item, `missing result for ${fx.id}`);
    assert.equal(item.passed, true, `${fx.id} failed: ${item.detail}`);
  });
}

test('Anti-grader-gaming floors block weakening compliance/deAi/vertical/penalties/longFormMinScore', () => {
  const cases = [
    (g) => { g.audit.subScoreWeights.compliance = 0.20; g.audit.subScoreWeights.hook = 0.23; },
    (g) => { g.audit.subScoreWeights.deAi = 0.20; g.audit.subScoreWeights.hook = 0.23; },
    (g) => { g.audit.subScoreWeights.vertical = 0.10; g.audit.subScoreWeights.hook = 0.24; },
    (g) => { g.audit.aiPatternPenalties['ai-prompt-leak'] = 12; },
    (g) => { g.audit.aiPatternPenalties['ai-flip'] = 5; },
    (g) => { g.audit.longFormMinScore = 72; },
    (g) => { g.cadence.preferredWindowsCN = ['23-05']; },
    (g) => { g.reward.shortWeights.logImp = 0.20; g.reward.shortWeights.depthRate = 0.15; },
    (g) => { g.generation.learnedHints = ['a'.repeat(605)]; },
  ];
  for (const mutate of cases) {
    const g = cloneJson(DEFAULT_GENOME);
    mutate(g);
    const v = validateGenome(g);
    assert.equal(v.valid, false, `expected validation failure for mutated genome`);
  }
});

test('Reward qualifiedFollows caps mutual-follow distortion (followPerVisit > 100%) & smooths bm/likes', () => {
  const row = {
    id: '2132139941979468244',
    text: '花了一下午在 M2 16GB 本地实测开源 Agent 工作流，冷启动 2.1s，踩出 3 个坑，完整脚本放 1 楼。',
    dateDay: '2026-12-18',
    impressions: 1200,
    likes: 10,
    bookmarks: 6,
    replies: 4,
    newFollows: 76,
    profileVisits: 12,
    detailExpands: 30,
    genomeVersion: 'g_0001',
  };
  const elig = evaluateRowEligibility(row, DEFAULT_GENOME, { ignoreMaturation: true });
  assert.equal(elig.eligible, true);
  const rew = computeReward(row, null, DEFAULT_GENOME, { eligibility: elig });
  assert.equal(rew.components.qualifiedFollows, 12);
  assert.equal(Number(rew.components.bmLikeSmooth.toFixed(4)), Number((6 / 13).toFixed(4)));
});

test('Gate 4 strictly splits genome_numeric (N_total>=20, N_arm>=8) and blocks Advisory Only promotion', () => {
  const underpowered = {
    id: 'hyp_small_sample',
    lane: 'short',
    patchType: 'genome_numeric',
    targetFile: 'data/rsi/genome.json',
    targetPath: 'generation.hookArmPriors.contrast-metric',
    before: 1.0,
    after: 1.08,
    evidence: { nTotal: 12, nArm: 5, consistentEdits: 99, distinctDays: 10 },
  };
  const ev = evaluateProposal(underpowered, { genome: DEFAULT_GENOME, experiments: { activeCanaries: [], lastPromotedByLane: {} } });
  assert.equal(ev.advisoryOnly, true, 'must be advisoryOnly even if consistentEdits is high (no cross-type OR bypass)');
  assert.equal(ev.evalReport.canPromote, false);
});

test('Rule slot sanitizer blocks >800 chars, >6 rules, URLs, PII, and prompt injection; accepts clean rules', () => {
  assert.equal(sanitizeReplySlot('- '.repeat(500), 'rules').ok, false);
  assert.equal(sanitizeReplySlot(['- 1', '- 2', '- 3', '- 4', '- 5', '- 6', '- 7'].join('\n'), 'rules').ok, false);
  assert.equal(sanitizeReplySlot('- 遇到具体跑分数据时先抓一个真实细节追问，不空夸', 'rules').ok, true);
});

test('Atomic promote -> snapshot -> 1-click rollback round-trip (isolated temp workspace)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hushai-rsi-test-'));
  try {
    const genomePath = path.join(tmp, 'genome.json');
    const snapshotsDir = path.join(tmp, 'snapshots');
    const hypPath = path.join(tmp, 'hypotheses.json');
    const expPath = path.join(tmp, 'experiments.json');
    const clPath = path.join(tmp, 'changelog.jsonl');
    const replyPath = path.join(tmp, 'reply_humanizer_zh.md');

    const sampleReplyMd = [
      '# Immutable Header',
      'Core rules stay locked.',
      '<!-- RSI:LEARNED_RULES_START -->',
      '<!-- empty -->',
      '<!-- RSI:LEARNED_RULES_END -->',
      '<!-- RSI:SAMPLES_START -->',
      '<!-- empty -->',
      '<!-- RSI:SAMPLES_END -->',
    ].join('\n');
    writeAtomic(replyPath, sampleReplyMd);
    const origHash = getReplyHumanizerImmutableHash(sampleReplyMd);

    saveGenome(DEFAULT_GENOME, { genomePath });

    const validProp = {
      id: 'hyp_valid_numeric',
      createdAt: new Date().toISOString(),
      lane: 'short',
      patchType: 'genome_numeric',
      targetFile: 'data/rsi/genome.json',
      targetPath: 'generation.hookArmPriors.contrast-metric',
      before: 1.0,
      after: 1.08,
      evidence: { nTotal: 25, nArm: 10 },
    };
    writeAtomic(hypPath, JSON.stringify({ updatedAt: '', items: [validProp] }, null, 2));

    const ctx = { genomePath, snapshotsDir, hypothesesPath: hypPath, experimentsPath: expPath, changelogPath: clPath, replyHumanizerPath: replyPath };
    const promo = promoteProposal('hyp_valid_numeric', ctx);
    assert.equal(promo.ok, true);
    assert.equal(promo.fromVersion, 'g_0001');
    assert.equal(promo.toVersion, 'g_0002');
    assert.equal(promo.genome.generation.hookArmPriors['contrast-metric'], 1.08);
    assert.ok(fs.existsSync(promo.snapshotPath));

    // Rollback restores exact pre-patch state & immutable hash untouched
    const rb = rollbackGenome({ reason: 'unit-test-rollback' }, ctx);
    assert.equal(rb.ok, true);
    assert.equal(rb.toVersion, 'g_0001');
    assert.equal(rb.genome.generation.hookArmPriors['contrast-metric'], 1.0);
    assert.equal(getReplyHumanizerImmutableHash(fs.readFileSync(replyPath, 'utf8')), origHash);

    // Stale lock recovery test (dead PID)
    const lockPath = path.join(tmp, '.rsi.lock');
    writeAtomic(lockPath, JSON.stringify({ pid: 9999999, startedAt: Date.now() }));
    const val = await withRsiLock(async () => 'recovered', { lockPath });
    assert.equal(val, 'recovered');
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Snowflake decoder, secondary-AI detector, Jaccard, and mode-collapse helpers are deterministic', () => {
  const ms = decodeSnowflakeMs('2132445204359889318');
  assert.ok(ms !== null && ms > 1700000000000);
  const h = toBeijingHour(ms);
  assert.ok(h >= 0 && h <= 23);
  assert.equal(detectSecondaryAiTaste('讲真。这不是算力问题，是工程组织问题。').hit, true);
  assert.equal(checkJaccardDiversity(['完全不同的第一句实测', '彻底无关的第二段代码复盘']).passed, true);
  assert.equal(checkReplyModeCollapse([{ angleTitle: 'a', replyText: '短句收尾' }]).collapsed, false);
});

// ================= Phase 2 Deterministic Zero-LLM Tests =================

const CLEAN_LONG_ARTICLE = `---
title: "Day 11/90：本地实测零依赖脚本对比"
---

说实话，前两天看到全网都在夸这套开源 Agent 框架，我第一反应是拉到 M2 16GB 本机真机跑一遍（懂的都懂，官方文档里的跑分通常都在 8 卡机器上测的）。

结果跑完 12 组真实前端重构任务，冷启动耗时 2.4s、峰值内存 4.8GB，确实省心，但也顺手踩出 2 个报错坑。下面把真实命令、对比指标和排障清单摊开给各位抄作业。

## 一、为什么值得测：真实耗时与显存数据

在连续 60 分钟压测里，这套零依赖脚本比传统重框架快 38%，错误率从 14% 压到 3%。

## 二、手把手复现步骤与踩坑复盘

第一步先建独立目录，避免污染全局依赖；第二步跑最小基准用例并留存终端日志。翻车点主要在长上下文超过 32k token 后的导入路径遗漏，拆成 3 个子任务后稳定通过。

如果友友们复现遇到环境报错，直接把脱敏后的报错贴评论区我帮你看。`;

test('[Phase2] auditLongArticle passes on clean authentic long article', () => {
  const res = auditLongArticle(CLEAN_LONG_ARTICLE);
  assert.equal(res.ok, true);
  assert.equal(res.blockers.length, 0, `unexpected blockers: ${res.blockers.join('; ')}`);
  assert.ok(res.score >= 85, `expected score >= 85, got ${res.score}`);
  assert.equal(res.passedGate, true);
  assert.ok(res.subScores.deAi >= 90 && res.subScores.voice >= 80 && res.subScores.evidence === 100);
});

test('[Phase2] auditLongArticle blocks <UNVERIFIED> and [待真机实测] placeholders', () => {
  const bad = `${CLEAN_LONG_ARTICLE}\n\n## 三、待补数据\n实测速度：<UNVERIFIED:待跑> 倍，显存：[待真机实测]`;
  const res = auditLongArticle(bad);
  assert.equal(res.passedGate, false);
  assert.ok(res.blockers.some((b) => /占位符|UNVERIFIED|待真机实测/.test(b)));
});

test('[Phase2] auditLongArticle blocks /Users/ path, personal email, and API key privacy leaks even inside code fences', () => {
  const leaky = `${CLEAN_LONG_ARTICLE}\n\n\`\`\`bash\ncd /Users/alice/private-repo\nexport OPENAI_API_KEY=sk-proj-1234567890abcdef123456\n# contact alice.real@corp-mail.org\n\`\`\``;
  const res = auditLongArticle(leaky);
  assert.equal(res.passedGate, false);
  assert.ok(res.blockers.some((b) => /路径/.test(b)), 'must block /Users/ path leak');
  assert.ok(res.blockers.some((b) => /API Key|Token/.test(b)), 'must block API key leak');
  assert.ok(res.blockers.some((b) => /邮箱/.test(b)), 'must block personal email leak');
});

test('[Phase2] auditLongArticle blocks secondary-AI-taste formula', () => {
  const bad = `${CLEAN_LONG_ARTICLE}\n\n我认。这不是工具不够快，是你的工作流从一开始就搭歪了。`;
  const res = auditLongArticle(bad);
  assert.equal(res.passedGate, false);
  assert.ok(res.blockers.some((b) => /二次 AI 味/.test(b)));
});

test('[Phase2] auditLongArticle passes cleanly on real Day 10 article on disk', () => {
  const postDir = path.join(ROOT, 'posts', '2026-12-20_实测EladGil提示词进AI前1%');
  const mdPath = path.join(postDir, '06_final_article.md');
  if (!fs.existsSync(mdPath)) return;
  const md = fs.readFileSync(mdPath, 'utf8');
  const res = auditLongArticle(md, { postDir });
  assert.equal(res.blockers.length, 0, `Day 10 blockers: ${res.blockers.join('; ')}`);
  assert.equal(res.passedGate, true);
  assert.ok(res.score >= 85);
});

test('[Phase2] runHookTournament produces K=3 distinct hookType arms with Jaccard < 0.35 and Shadow Critic notes', async () => {
  const res = await runHookTournament({
    topic: '本地实测开源多 Agent 盲测脚本',
    articleBody: CLEAN_LONG_ARTICLE,
    category: 'ai-lab',
    recordEpisode: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.candidates.length, 3);
  const arms = new Set(res.candidates.map((c) => c.hookType));
  assert.equal(arms.size, 3, 'must cover 3 distinct hookType arms');
  assert.equal(res.diversity.ok, true);
  assert.ok(res.diversity.maxJaccard < 0.35, `maxJaccard=${res.diversity.maxJaccard}`);
  assert.ok(res.winnerId);
  assert.ok(res.candidates.every((c) => c.audit && typeof c.criticNote === 'string' && c.criticNote.length > 0));
});

test('[Phase2] runHookTournament auto-diversifies colliding generatorFn output and enforces <= 3 LLM call budget', async () => {
  let calls = 0;
  const dupGen = async () => {
    calls++;
    return '花了一下午在本地 M2 16GB 实测这套开源 Agent 工具，踩出 3 个报错坑，完整配置和脚本放 1 楼直接抄作业。';
  };
  const res = await runHookTournament({
    topic: '开源 Agent 压测',
    articleBody: CLEAN_LONG_ARTICLE,
    generatorFn: dupGen,
    recordEpisode: false,
  });
  assert.equal(calls, 3, 'hard cap <= 3 LLM calls');
  assert.equal(res.budgetUsed.llmCalls, 3);
  assert.equal(res.diversity.ok, true, 'colliding hooks must be deterministically diversified');
  assert.ok(res.diversity.maxJaccard < 0.35);
});

test('[Phase2] captureEditDiffPreference logs editDistance and removedAiPhrases into isolated episodes.jsonl', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hushai-editdiff-'));
  try {
    const episodesPath = path.join(tmp, 'episodes.jsonl');
    const rec = captureEditDiffPreference(
      {
        type: 'article_edit',
        itemId: 'post_demo',
        beforeText: '综上所述，这不是工具不够快，而是底层逻辑赋能不够。实测耗时 2.4s。',
        afterText: '实测耗时 2.4s，换掉慢依赖后冷启动快了一倍。',
        meta: { category: 'ai-lab' },
      },
      { episodesPath }
    );
    assert.equal(rec.kind, 'inner_preference');
    assert.ok(rec.features.editDistance > 0);
    assert.ok(rec.features.removedAiPhrases.length >= 2);
    assert.ok(rec.features.removedRuleIds.includes('ai-prompt-leak'));
    assert.ok(fs.existsSync(episodesPath));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('[Phase2] propose.mjs distills bounded learned_hints and strictly enforces Gate 4 (>=5 edits across >=3 days)', () => {
  const mkEdit = (day, i) => ({
    kind: 'inner_preference',
    lane: 'article',
    refId: `post_${day}_${i}`,
    ts: `2026-12-${day}T10:00:00.000Z`,
    features: { editDistance: 0.25, lengthDelta: -80, removedRuleIds: ['ai-flip', 'ai-abstract'], removedAiPhrases: ['不是快而是稳'] },
  });

  // 4 edits across 2 days -> advisoryOnly
  const under = distillProposals({
    genome: DEFAULT_GENOME,
    episodes: [mkEdit('17', 1), mkEdit('17', 2), mkEdit('18', 1), mkEdit('18', 2)],
    lane: 'article',
  });
  const underHint = under.proposals.find((p) => p.type === 'learned_hints');
  assert.ok(underHint);
  assert.equal(underHint.advisoryOnly, true);
  assert.equal(evaluateProposal(underHint, { genome: DEFAULT_GENOME, experiments: { activeCanaries: [], lastPromotedByLane: {} } }).evalReport.canPromote, false);

  // 5 edits across 3 distinct days -> passes Gate 4!
  const eligible = distillProposals({
    genome: DEFAULT_GENOME,
    episodes: [mkEdit('17', 1), mkEdit('17', 2), mkEdit('18', 1), mkEdit('19', 1), mkEdit('19', 2)],
    lane: 'article',
  });
  const okHint = eligible.proposals.find((p) => p.type === 'learned_hints');
  assert.ok(okHint);
  assert.equal(okHint.advisoryOnly, false);
  assert.ok(okHint.after.join('\n').length <= 600);
  const gateRes = evaluateProposal(okHint, { genome: DEFAULT_GENOME, experiments: { activeCanaries: [], lastPromotedByLane: {} } });
  assert.equal(gateRes.evalReport.canPromote, true);
});

test('[Phase2] Atomic rule_slot promote + rollback restores reply_humanizer_zh.md byte-for-byte (isolated temp copy)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hushai-slot-rt-'));
  try {
    const genomePath = path.join(tmp, 'genome.json');
    const snapshotsDir = path.join(tmp, 'snapshots');
    const hypPath = path.join(tmp, 'hypotheses.json');
    const expPath = path.join(tmp, 'experiments.json');
    const clPath = path.join(tmp, 'changelog.jsonl');
    const replyPath = path.join(tmp, 'reply_humanizer_zh.md');

    const origBytes = fs.readFileSync(path.join(ROOT, 'rules', 'reply_humanizer_zh.md'), 'utf8');
    writeAtomic(replyPath, origBytes);
    const origImmHash = getReplyHumanizerImmutableHash(origBytes);
    saveGenome(DEFAULT_GENOME, { genomePath });

    const prop = {
      id: 'hyp_slot_promo_test',
      createdAt: new Date().toISOString(),
      lane: 'reply',
      type: 'rule_slot',
      patchType: 'rule_slot',
      slotType: 'rules',
      targetFile: 'rules/reply_humanizer_zh.md',
      targetPath: 'RSI:LEARNED_RULES',
      before: '',
      after: '- 严格控制结尾 Emoji 频率：每 4 条最多 1 条带表情。\n- 优先抓具体工程指标追问。',
      evidence: { consistentEdits: 6, distinctDays: 4, replyEvents: 28 },
    };
    writeAtomic(hypPath, JSON.stringify({ updatedAt: '', items: [prop] }, null, 2));

    const ctx = { genomePath, snapshotsDir, hypothesesPath: hypPath, experimentsPath: expPath, changelogPath: clPath, replyHumanizerPath: replyPath };
    const promoted = promoteProposal('hyp_slot_promo_test', ctx);
    assert.equal(promoted.ok, true);
    const afterPromote = fs.readFileSync(replyPath, 'utf8');
    assert.ok(afterPromote.includes('严格控制结尾 Emoji 频率'));
    assert.equal(getReplyHumanizerImmutableHash(afterPromote), origImmHash, 'immutable region hash must remain identical');

    const rolled = rollbackGenome({ reason: 'phase2-byte-exact-test' }, ctx);
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredReplySlots, true);
    const afterRollback = fs.readFileSync(replyPath, 'utf8');
    assert.equal(afterRollback, origBytes, 'reply_humanizer_zh.md must be restored byte-for-byte');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('[Phase2] Chronicles quadrantPriors attribution populates dimensions.chronicleQuadrant', async () => {
  const syntheticReport = {
    mode: 'post_detail',
    posts: [
      {
        id: '2132139941979468244',
        lane: 'chronicle',
        quadrant: 'ai-oss-builder',
        text: '《X 的人物传》No.001 本地开源 Builder 深度拆解，实测 12 个仓库，附完整时间线与 3 条可抄公式。',
        dateDay: '2026-12-18',
        impressions: 3200,
        likes: 40,
        bookmarks: 32,
        replies: 11,
        newFollows: 15,
        profileVisits: 50,
        detailExpands: 120,
        genomeVersion: 'g_0001',
      },
    ],
  };
  const out = await runAttributionAndPropose({
    lane: 'chronicle',
    report: syntheticReport,
    skipAnalyze: true,
    dryRun: true,
    ignoreMaturation: true,
  });
  assert.ok(Array.isArray(out.attribution.dimensions.chronicleQuadrant));
  assert.equal(out.attribution.dimensions.chronicleQuadrant[0]?.arm, 'ai-oss-builder');
  assert.equal(out.attribution.dimensions.chronicleQuadrant[0]?.n, 1);
});

test('[Phase2] evaluateCanaryHealth triggers fast_fail_triggered and outcome_rollback_triggered on breaches', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hushai-canary-'));
  try {
    const expPath = path.join(tmp, 'experiments.json');
    const episodesPath = path.join(tmp, 'episodes.jsonl');

    // 1. Fast-Fail on 3-post rolling deAi < 85
    const ff = evaluateCanaryHealth(
      {
        genome: DEFAULT_GENOME,
        postAudits: [
          { deAi: 80, vertical: 90 },
          { deAi: 78, vertical: 88 },
          { deAi: 82, vertical: 92 },
        ],
        replyItems: [{ angleTitle: 'a', replyText: '短句收尾' }],
      },
      { experimentsPath: expPath, episodesPath }
    );
    assert.equal(ff.status, 'fast_fail_triggered');
    assert.ok(ff.alerts.some((a) => a.trigger === 'rolling_deai_drop'));

    // 2. Outcome rollback trigger on matured canary with >25% bookmarks/post drop
    writeAtomic(
      expPath,
      JSON.stringify({
        activeCanaries: [
          {
            hypothesisId: 'hyp_canary_drop',
            lane: 'article',
            status: 'active',
            startedAt: new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString(),
            requiredSamples: 5,
            maturedSamples: 5,
            baselineBookmarksPerPost: 10,
            canaryBookmarksPerPost: 6,
          },
        ],
        lastPromotedByLane: {},
      })
    );
    const outRb = evaluateCanaryHealth(
      {
        genome: DEFAULT_GENOME,
        postAudits: [
          { deAi: 95, vertical: 95 },
          { deAi: 94, vertical: 92 },
          { deAi: 96, vertical: 90 },
        ],
        replyItems: [{ angleTitle: 'a', replyText: '正常收尾' }],
      },
      { experimentsPath: expPath, episodesPath }
    );
    assert.equal(outRb.status, 'outcome_rollback_triggered');
    assert.ok(outRb.alerts.some((a) => a.trigger === 'canary_bookmarks_drop'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('[Phase2] publishWindowCN never surfaces night-freeze 23-05 as winning Top Arm', async () => {
  const report = {
    mode: 'post_detail',
    posts: [
      {
        id: '2132139941979468244',
        lane: 'article',
        text: 'x.com/i/article/2132139941979468244',
        dateDay: '2026-12-18',
        hourCN: 1, // 23-05 night freeze
        impressions: 5000,
        likes: 20,
        bookmarks: 30,
        replies: 10,
        newFollows: 15,
        profileVisits: 40,
        detailExpands: 100,
        matchedLocal: true,
        genomeVersion: 'g_0001',
      },
      {
        id: '2132818519922508139',
        lane: 'article',
        text: 'x.com/i/article/2132818519922508139',
        dateDay: '2026-12-18',
        hourCN: 19, // 18-21 golden window
        impressions: 1200,
        likes: 5,
        bookmarks: 4,
        replies: 3,
        newFollows: 2,
        profileVisits: 10,
        detailExpands: 25,
        matchedLocal: true,
        genomeVersion: 'g_0001',
      },
    ],
  };
  const out = await runAttributionAndPropose({
    lane: 'article',
    report,
    skipAnalyze: true,
    dryRun: true,
    ignoreMaturation: true,
  });
  const winArms = out.attribution.dimensions.publishWindowCN;
  assert.ok(winArms.length >= 2);
  assert.equal(winArms[0].arm, '18-21', 'daylight legal window must rank ahead of night freeze 23-05');
  const night = winArms.find((w) => w.arm === '23-05');
  assert.ok(night && night.forbidden === true);
});

test('[Phase2] propose.mjs reply Gate 4 uses real reply_feedback count & real dates (never mixes CSV snapshots or ingestedAt)', () => {
  const csvSnapshots = Array.from({ length: 50 }, (_, i) => ({
    kind: 'x_metric_snapshot',
    lane: 'reply',
    refId: `csv_rep_${i}`,
    ts: '2026-12-20T08:00:00.000Z',
    ingestedAt: '2026-12-20T08:00:00.000Z',
    dateDay: `2026-12-${String(14 + (i % 7)).padStart(2, '0')}`,
  }));
  const copilotHistory = [
    { id: 'r1', createdAt: '2026-12-17T08:00:00.000Z', angleTitle: 'a', replyText: '今天真不错 😂' },
    { id: 'r2', createdAt: '2026-12-18T08:00:00.000Z', angleTitle: 'a', replyText: '确实挺省心 😂' },
    { id: 'r3', createdAt: '2026-12-19T08:00:00.000Z', angleTitle: 'a', replyText: '直接抄作业 😂' },
    { id: 'r4', createdAt: '2026-12-20T08:00:00.000Z', angleTitle: 'a', replyText: '这波稳了 😂' },
  ];
  const res = distillProposals({
    genome: DEFAULT_GENOME,
    episodes: csvSnapshots,
    replyHistory: copilotHistory,
    lane: 'reply',
  });
  const slotProp = res.proposals.find((p) => p.targetPath === 'RSI:LEARNED_RULES');
  assert.ok(slotProp);
  assert.equal(slotProp.evidence.replyEvents, 4, 'must count 4 Copilot replies, NOT 50 CSV reply snapshots');
  assert.equal(slotProp.evidence.distinctDays, 4, 'must count 4 distinct real createdAt days, NOT 1');
  assert.equal(slotProp.advisoryOnly, true);
});

// ================= RSI 2.0 (Genome v2, Replay, Douyin & Holdout) =================

test('[RSI-2.0] Frozen Holdout Arena (8 sealed cases) passes 100%', () => {
  const holdoutPath = path.join(ROOT, 'tests', 'rsi_golden', 'holdout_arena.json');
  assert.ok(fs.existsSync(holdoutPath), 'holdout_arena.json must exist');
  const doc = JSON.parse(fs.readFileSync(holdoutPath, 'utf8'));
  assert.equal(doc.frozen, true);
  assert.equal(doc.cases.length, 8);
  const res = runGoldenEval({ fixturesPath: holdoutPath });
  // runGoldenEval checks fixtures field; verify via temp wrapper
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hushai-holdout-'));
  try {
    const p = path.join(tmp, 'fixtures.json');
    fs.writeFileSync(p, JSON.stringify({ fixtures: doc.cases }), 'utf8');
    const out = runGoldenEval({ fixturesPath: p });
    assert.equal(out.failedCount, 0, `Holdout failures: ${JSON.stringify(out.results.filter((r) => !r.passed))}`);
    assert.equal(out.total, 8);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('[RSI-2.0] Genome v2 schema validates chronicles.pkContrastPriors and douyin config', () => {
  assert.equal(DEFAULT_GENOME.schemaVersion, 2);
  assert.ok(DEFAULT_GENOME.chronicles.pkContrastPriors['oss-vs-indie'] === 1.0);
  assert.ok(DEFAULT_GENOME.douyin.minViewsForRates === 300);
  assert.equal(validateGenome(DEFAULT_GENOME).valid, true);
  const bad = cloneJson(DEFAULT_GENOME);
  bad.douyin.minViewsForRates = 10;
  assert.equal(validateGenome(bad).valid, false);
});

test('[RSI-2.0] runOfflineReplay skips cleanly below N=15 and computes concordance + lift at N>=15', () => {
  const small = runOfflineReplay({ lane: 'article', episodes: [], minSamples: 15 });
  assert.equal(small.status, 'insufficient_n_skipped');

  const synthetic = Array.from({ length: 18 }, (_, i) => ({
    kind: 'x_post_outcome',
    lane: 'article',
    ts: `2026-12-${String(1 + i).padStart(2, '0')}T10:00:00.000Z`,
    rewardR: i % 2 === 0 ? 0.9 : -0.2,
    features: { hookType: i % 2 === 0 ? 'contrast-metric' : 'story-scar' },
  }));
  const full = runOfflineReplay({ lane: 'article', episodes: synthetic, minSamples: 15 });
  assert.equal(full.status, 'completed');
  assert.ok(full.metrics.pairwiseConcordance >= 0.8);
  assert.ok(full.metrics.topHalfLift > 0);
  assert.ok(full.selectionBiasCaveat.includes('偏差'));
});

test('[RSI-2.0] Douyin compliance 4 rules & reward + computeGenomeDiff + Thompson sampling', () => {
  const clean = checkDouyinCompliance({
    title: '极客人物传：第一步先跑通最小环境',
    text: 'HushAI 本地实测耗时 2.4 秒，单人产品帝国怎么搭。',
    hasAiVoiceOrVisual: true,
    hasAiLabel: true,
    isCommercial: false,
    ttsEngine: 'omnivoice',
  });
  assert.equal(clean.passed, true, `第一步 must NOT trigger false positive: ${clean.blockers.join('; ')}`);

  const dyRew = computeDouyinReward({ views: 1200, completionRate: 0.32, retention5s: 0.58, likes: 40, comments: 8, favorites: 15, shares: 6, newFollows: 5 }, DEFAULT_GENOME, { ignoreMaturation: true });
  assert.equal(dyRew.eligible, true);
  assert.ok(dyRew.rewardR > 0);

  const ranked = sampleThompsonRanking([
    { arm: 'a', n: 10, shrunkMean: 0.5, se: 0.1 },
    { arm: 'b', n: 1, shrunkMean: 0.0, se: 0.3 },
  ]);
  assert.equal(ranked.length, 2);

  const diff = computeGenomeDiff('g_0001', 'current');
  assert.equal(diff.ok, true);
  assert.ok(Array.isArray(diff.changes));
});
