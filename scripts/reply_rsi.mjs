#!/usr/bin/env node
/**
 * HushAI Reply Copilot RSI Shim (scripts/reply_rsi.mjs)
 * Fulfills package.json scripts:
 *   npm run reply:rsi      -> node scripts/reply_rsi.mjs evolve
 *   npm run reply:eval     -> node scripts/reply_rsi.mjs eval
 *   npm run reply:rollback -> node scripts/reply_rsi.mjs rollback [ver]
 *
 * Delegates strictly to the unified RSI substrate in scripts/rsi/ with lane="reply".
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRsiCycle } from './rsi/cli.mjs';
import { withRsiLock } from './rsi/episodes.mjs';
import { rollbackGenome, runGoldenEval } from './rsi/eval_gate.mjs';
import { ROOT } from './rsi/genome.mjs';
import { checkReplyModeCollapse } from './rsi/reward_attribute.mjs';

function loadReplyHistory() {
  const dir = process.env.HUSHAI_REPLIES_DIR ? path.resolve(process.env.HUSHAI_REPLIES_DIR) : path.join(ROOT, 'data', 'replies');
  const p = path.join(dir, 'history.json');
  if (!fs.existsSync(p)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(parsed?.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'eval';

  try {
    if (cmd === 'evolve') {
      const force = args.includes('--force') || !args.includes('--respect-daily-cap');
      const res = await runRsiCycle({ lane: 'reply', force, skipAnalyze: true });
      console.log(
        JSON.stringify(
          {
            ok: res.ok,
            lane: 'reply',
            throttled: res.throttled,
            goldenEvalPassed: res.goldenEvalPassed ?? res.state?.goldenEval?.passed,
            newProposalsCount: res.newProposalsCount ?? 0,
            modeCollapse: res.modeCollapse ?? res.state?.modeCollapse ?? null,
          },
          null,
          2
        )
      );
      return;
    }

    if (cmd === 'eval') {
      const golden = runGoldenEval();
      const history = loadReplyHistory();
      const liveCollapse = checkReplyModeCollapse(history);
      console.log(
        JSON.stringify(
          {
            ok: golden.passed,
            goldenEval: {
              passed: golden.passed,
              total: golden.total,
              failedCount: golden.failedCount,
              goldenHash: golden.goldenHash.slice(0, 16),
            },
            liveReplyHistory: liveCollapse,
          },
          null,
          2
        )
      );
      if (!golden.passed) process.exitCode = 1;
      return;
    }

    if (cmd === 'rollback') {
      const targetVersion = args[1] && !args[1].startsWith('--') ? args[1] : '';
      const res = await withRsiLock(
        () => rollbackGenome({ targetVersion, reason: 'reply-cli-rollback' }),
        { label: 'reply:rollback' }
      );
      console.log(
        JSON.stringify(
          {
            ok: res.ok,
            fromVersion: res.fromVersion,
            toVersion: res.toVersion,
            restoredReplySlots: res.restoredReplySlots,
          },
          null,
          2
        )
      );
      return;
    }

    console.error('Usage: node scripts/reply_rsi.mjs <evolve|eval|rollback [version]>');
    process.exitCode = 1;
  } catch (err) {
    console.error('Reply RSI Error:', err?.message || String(err));
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
