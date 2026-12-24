#!/usr/bin/env node
/**
 * HushAI RSI · Unified CLI & Proposal-Only Outer-Loop Cycle Runner
 * Zero-dependency Node ESM.
 *
 * Subcommands:
 *   status | ingest | propose | eval | promote <id> | rollback [ver] | cycle [--lane <lane>] [--force]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingestAnalyticsAndEpisodes, readEpisodes, withRsiLock } from './episodes.mjs';
import {
  computeGenomeDiff,
  evaluateCanaryHealth,
  evaluateProposal,
  EXPERIMENTS_PATH,
  getRsiState,
  promoteProposal,
  rollbackGenome,
  runGoldenEval,
  runOfflineReplay,
} from './eval_gate.mjs';
import { GENOME_PATH, loadGenome, ROOT, saveGenome, writeAtomic } from './genome.mjs';
import { auditLongArticle, captureEditDiffPreference } from './inner_loop.mjs';
import { distillProposals } from './propose.mjs';
import { HYPOTHESES_PATH, runAttributionAndPropose } from './reward_attribute.mjs';

function getBeijingDateStr(nowMs = Date.now()) {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * Proposal-only RSI outer cycle under global single-flight lock.
 * Strictly NEVER auto-promotes any proposal.
 * Enforces <= 1 outer cycle/day unless force=true.
 */
export async function runRsiCycle({ lane = 'all', force = false, skipAnalyze = false } = {}) {
  const result = await withRsiLock(
    async () => {
      const bjToday = getBeijingDateStr();
      const exp = readJsonSafe(EXPERIMENTS_PATH, {
        activeCanaries: [],
        lastPromotedByLane: {},
        cyclesByDate: {},
        history: [],
      });
      const countToday = Number(exp.cyclesByDate?.[bjToday] || 0);
      if (countToday >= 1 && !force) {
        return {
          ok: true,
          throttled: true,
          lane,
          message: `今日 (${bjToday}) 已完成 1 次外循环归因（每日上限 1 次；如需手动复跑请传 --force）`,
        };
      }

      // Bootstrap genome.json on first cycle if absent
      const genome = loadGenome();
      if (!fs.existsSync(GENOME_PATH)) {
        saveGenome(genome);
      }

      const goldenEval = runGoldenEval({ genome });
      const res = await runAttributionAndPropose({
        lane,
        genome,
        skipAnalyze,
        evaluateProposalFn: (prop) => evaluateProposal(prop, { genome, experiments: exp, goldenEval }),
      });

      // Phase 2: Merge deterministic distilled proposals (rule_slot & learned_hints)
      const episodes = readEpisodes({});
      const repliesDir = process.env.HUSHAI_REPLIES_DIR ? path.resolve(process.env.HUSHAI_REPLIES_DIR) : path.join(ROOT, 'data', 'replies');
      const replyHist = readJsonSafe(path.join(repliesDir, 'history.json'), { items: [] });
      const distilled = distillProposals({
        genome,
        attribution: res.attribution,
        episodes,
        replyHistory: Array.isArray(replyHist?.items) ? replyHist.items : [],
        lane,
      });

      const hypStore = readJsonSafe(HYPOTHESES_PATH, { updatedAt: '', items: [] });
      const byId = new Map((hypStore.items || []).map((it) => [it.id, it]));
      const nowMs = Date.now();
      let distilledAdded = 0;
      for (const prop of distilled.proposals) {
        const prev = byId.get(prop.id);
        if (prev && ['promoted', 'canary', 'rejected', 'rolled_back'].includes(prev.status)) continue;
        const inCooldown = (hypStore.items || []).some(
          (it) => it.targetPath === prop.targetPath && it.cooldownUntil && Date.parse(it.cooldownUntil) > nowMs
        );
        if (inCooldown) continue;
        if (!prev) distilledAdded++;
        byId.set(prop.id, evaluateProposal(prop, { genome, experiments: exp, goldenEval }));
      }

      // Re-evaluate all pending proposals in hypotheses.json so gate reports stay fresh
      hypStore.items = [...byId.values()]
        .map((item) => {
          if (['promoted', 'canary', 'rejected', 'rolled_back', 'deferred'].includes(item.status)) {
            return item;
          }
          return evaluateProposal(item, { genome, experiments: exp, goldenEval });
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 50);
      hypStore.updatedAt = new Date().toISOString();
      writeAtomic(HYPOTHESES_PATH, JSON.stringify(hypStore, null, 2) + '\n');

      exp.cyclesByDate = { ...(exp.cyclesByDate || {}), [bjToday]: countToday + 1 };
      exp.lastCycleAt = new Date().toISOString();
      writeAtomic(EXPERIMENTS_PATH, JSON.stringify(exp, null, 2) + '\n');

      return {
        ok: true,
        throttled: false,
        lane,
        goldenEvalPassed: goldenEval.passed,
        eligibleTotal: res.attribution.eligibleTotal,
        quarantinedTotal: res.attribution.quarantinedTotal,
        shadowOnlyMode: res.attribution.shadowOnlyMode,
        newProposalsCount: res.newProposalsCount + distilledAdded,
        totalProposals: hypStore.items.length,
        modeCollapse: res.modeCollapse,
      };
    },
    { label: `rsi:cycle:${lane}` }
  );

  // Compute state strictly after withRsiLock() releases so lockActive accurately reflects false
  return {
    ...result,
    state: getRsiState(),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'status';
  const getArg = (flag, fb = '') => {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fb;
  };
  const lane = getArg('--lane', 'all');
  const force = args.includes('--force');
  const skipAnalyze = args.includes('--skip-analyze');
  const asJson = args.includes('--json');

  try {
    if (cmd === 'status') {
      const st = getRsiState();
      if (asJson) {
        console.log(JSON.stringify(st, null, 2));
      } else {
        const pending = st.hypotheses.filter((h) => !['promoted', 'canary', 'rejected', 'rolled_back', 'deferred'].includes(h.status));
        const advisory = pending.filter((h) => h.advisoryOnly);
        console.log(`HushAI RSI Status · Genome ${st.genome.version} (onDisk=${st.genomeExistsOnDisk})`);
        console.log(`  Golden Eval : ${st.goldenEval.passed ? 'PASS' : 'FAIL'} (${st.goldenEval.total - st.goldenEval.failedCount}/${st.goldenEval.total})`);
        console.log(`  Eligible    : ${st.attribution ? `${st.attribution.eligibleTotal} eligible / ${st.attribution.quarantinedTotal} quarantined (shadowOnly=${st.attribution.shadowOnlyMode})` : 'not ingested yet'}`);
        console.log(`  Proposals   : ${pending.length} pending (${advisory.length} advisory-only) | Active Canaries: ${st.activeCanaries.length} | Snapshots: ${st.snapshots.length}`);
        if (st.modeCollapse?.collapsed) {
          console.log(`  Reply Alert : MODE COLLAPSE — ${st.modeCollapse.reasons.join('；')}`);
        }
      }
      return;
    }

    if (cmd === 'ingest') {
      const out = await withRsiLock(() => ingestAnalyticsAndEpisodes({ skipAnalyze }), { label: 'rsi:ingest' });
      console.log(
        JSON.stringify(
          {
            ok: true,
            totalCsvRows: out.enrichedRows.length,
            ingestedCount: out.ingestedCount,
            totalEpisodes: out.totalEpisodes,
          },
          null,
          2
        )
      );
      return;
    }

    if (cmd === 'propose') {
      const out = await withRsiLock(
        async () => {
          const genome = loadGenome();
          const goldenEval = runGoldenEval({ genome });
          const base = await runAttributionAndPropose({
            lane,
            genome,
            skipAnalyze,
            evaluateProposalFn: (p) => evaluateProposal(p, { genome, goldenEval }),
          });
          const episodes = readEpisodes({});
          const repliesDir = process.env.HUSHAI_REPLIES_DIR ? path.resolve(process.env.HUSHAI_REPLIES_DIR) : path.join(ROOT, 'data', 'replies');
          const replyHist = readJsonSafe(path.join(repliesDir, 'history.json'), { items: [] });
          const distilled = distillProposals({
            genome,
            attribution: base.attribution,
            episodes,
            replyHistory: Array.isArray(replyHist?.items) ? replyHist.items : [],
            lane,
          });
          const hypStore = readJsonSafe(HYPOTHESES_PATH, { updatedAt: '', items: [] });
          const byId = new Map((hypStore.items || []).map((it) => [it.id, it]));
          for (const prop of distilled.proposals) {
            if (byId.has(prop.id) && ['promoted', 'canary', 'rejected', 'rolled_back'].includes(byId.get(prop.id).status)) continue;
            byId.set(prop.id, evaluateProposal(prop, { genome, goldenEval }));
          }
          hypStore.items = [...byId.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 50);
          hypStore.updatedAt = new Date().toISOString();
          writeAtomic(HYPOTHESES_PATH, JSON.stringify(hypStore, null, 2) + '\n');
          return { ...base, proposals: hypStore.items };
        },
        { label: `rsi:propose:${lane}` }
      );
      console.log(
        JSON.stringify(
          {
            ok: true,
            lane,
            eligibleTotal: out.attribution.eligibleTotal,
            shadowOnlyMode: out.attribution.shadowOnlyMode,
            newProposalsCount: out.newProposalsCount,
            proposals: out.proposals.slice(0, 10).map((p) => ({
              id: p.id,
              status: p.status,
              advisoryOnly: p.advisoryOnly,
              targetPath: p.targetPath,
              gates: p.evalReport ? `${p.evalReport.passedGates}/${p.evalReport.totalGates}` : 'n/a',
            })),
          },
          null,
          2
        )
      );
      return;
    }

    if (cmd === 'audit') {
      const targetArg = args[1] && !args[1].startsWith('--') ? args[1] : '';
      if (!targetArg) {
        console.error('Usage: node scripts/rsi/cli.mjs audit <postDirOrMarkdownFile> [--json]');
        process.exitCode = 1;
        return;
      }
      const resolved = path.isAbsolute(targetArg) ? targetArg : path.resolve(ROOT, targetArg);
      if (!fs.existsSync(resolved)) {
        console.error(`未找到目标路径: ${resolved}`);
        process.exitCode = 1;
        return;
      }
      const isDir = fs.statSync(resolved).isDirectory();
      const postDir = isDir ? resolved : path.dirname(resolved);
      const mdPath = isDir ? path.join(resolved, '06_final_article.md') : resolved;
      if (!fs.existsSync(mdPath)) {
        console.error(`未找到正文文件: ${mdPath}`);
        process.exitCode = 1;
        return;
      }
      const meta = readJsonSafe(path.join(postDir, 'meta.json'), {});
      const markdown = fs.readFileSync(mdPath, 'utf8');
      const res = auditLongArticle(markdown, { meta, postDir });
      // Capture raw -> final article edit-diff preference (SHA-256 deduped)
      const rawPath = path.join(postDir, '04_draft_raw.md');
      if (fs.existsSync(rawPath) && path.basename(mdPath) === '06_final_article.md') {
        try {
          const rawText = fs.readFileSync(rawPath, 'utf8');
          if (rawText.trim() && rawText !== markdown) {
            const pairHash = crypto.createHash('sha256').update(`${rawText}\n===\n${markdown}`).digest('hex').slice(0, 16);
            const postId = path.basename(postDir);
            const existing = readEpisodes({ type: 'article_edit', limit: 200 });
            const alreadyLogged = existing.some((ep) => ep.postId === postId && ep.diffHash === pairHash);
            if (!alreadyLogged) {
              captureEditDiffPreference({
                type: 'article_edit',
                lane: 'article',
                postId,
                beforeText: rawText,
                afterText: markdown,
                diffHash: pairHash,
                source: 'rsi_cli_audit',
                meta: { score: res.score, passedGate: res.passedGate },
              });
            }
          }
        } catch {
          // best-effort telemetry
        }
      }
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          `Long-Article Audit · ${res.passedGate ? 'PASS' : 'FAIL'} · Score ${res.score}/100 (Grade ${res.grade}, min=${res.minScore})`
        );
        console.log(
          `  Sub-scores : deAi=${res.subScores.deAi} | voice=${res.subScores.voice} | rhythm=${res.subScores.rhythm} | evidence=${res.subScores.evidence} | compliance=${res.subScores.compliance}`
        );
        console.log(`  Blockers   : ${res.blockers.length ? res.blockers.join('；') : '0 (clean)'}`);
        console.log(`  Issues     : ${res.issues.length} | Suggestions: ${res.suggestions.length}`);
      }
      if (!res.passedGate) process.exitCode = 1;
      return;
    }

    if (cmd === 'canary') {
      const autoRollbackOnFastFail = args.includes('--auto-rollback-on-fast-fail');
      const health = evaluateCanaryHealth({}, { autoRollbackOnFastFail });
      console.log(JSON.stringify(health, null, 2));
      return;
    }

    if (cmd === 'replay') {
      const minSamples = Number(getArg('--min-samples', '15')) || 15;
      const rep = runOfflineReplay({ lane, minSamples });
      console.log(JSON.stringify(rep, null, 2));
      return;
    }

    if (cmd === 'diff') {
      const fromVer = getArg('--from', '');
      const toVer = getArg('--to', '');
      const diff = computeGenomeDiff(fromVer, toVer);
      console.log(JSON.stringify(diff, null, 2));
      return;
    }

    if (cmd === 'eval') {
      const res = runGoldenEval();
      console.log(
        JSON.stringify(
          {
            passed: res.passed,
            total: res.total,
            failedCount: res.failedCount,
            goldenHash: res.goldenHash.slice(0, 16),
            failures: res.results.filter((r) => !r.passed),
          },
          null,
          2
        )
      );
      if (!res.passed) process.exitCode = 1;
      return;
    }

    if (cmd === 'promote') {
      const id = args[1];
      if (!id || id.startsWith('--')) {
        console.error('Usage: node scripts/rsi/cli.mjs promote <hypothesisId>');
        process.exitCode = 1;
        return;
      }
      const res = await withRsiLock(() => promoteProposal(id), { label: `rsi:promote:${id}` });
      console.log(JSON.stringify({ ok: res.ok, fromVersion: res.fromVersion, toVersion: res.toVersion, snapshotPath: res.snapshotPath }, null, 2));
      return;
    }

    if (cmd === 'rollback') {
      const ver = args[1] && !args[1].startsWith('--') ? args[1] : '';
      const res = await withRsiLock(() => rollbackGenome({ targetVersion: ver, reason: 'cli-manual' }), { label: 'rsi:rollback' });
      console.log(JSON.stringify({ ok: res.ok, fromVersion: res.fromVersion, toVersion: res.toVersion, restoredReplySlots: res.restoredReplySlots }, null, 2));
      return;
    }

    if (cmd === 'cycle') {
      const res = await runRsiCycle({ lane, force, skipAnalyze });
      console.log(
        JSON.stringify(
          {
            ok: res.ok,
            throttled: res.throttled,
            message: res.message || undefined,
            lane: res.lane,
            goldenEvalPassed: res.goldenEvalPassed ?? res.state?.goldenEval?.passed,
            eligibleTotal: res.eligibleTotal ?? res.state?.attribution?.eligibleTotal ?? 0,
            quarantinedTotal: res.quarantinedTotal ?? res.state?.attribution?.quarantinedTotal ?? 0,
            shadowOnlyMode: res.shadowOnlyMode ?? res.state?.attribution?.shadowOnlyMode ?? true,
            newProposalsCount: res.newProposalsCount ?? 0,
            totalProposals: res.totalProposals ?? res.state?.hypotheses?.length ?? 0,
            modeCollapse: res.modeCollapse ?? res.state?.modeCollapse ?? null,
          },
          null,
          2
        )
      );
      return;
    }

    console.error(`Unknown RSI subcommand: ${cmd}`);
    console.error('Usage: node scripts/rsi/cli.mjs <status|ingest|propose|eval|promote|rollback|cycle|audit|canary|replay|diff>');
    process.exitCode = 1;
  } catch (err) {
    console.error('RSI Error:', err?.message || String(err));
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
