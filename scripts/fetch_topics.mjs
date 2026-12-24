#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTopicRadar } from './radar/engine.mjs';

export * from './radar/engine.mjs';
export * from './radar/config.mjs';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { sourceStatus, topRecommended, allTopics, fetchedAt } = await runTopicRadar({ force: true });
    console.log(
      'Topic Radar v3 · ' +
        fetchedAt +
        ' · ' +
        allTopics.length +
        ' 条选题 · ' +
        sourceStatus.filter((s) => s.ok).length +
        '/' +
        sourceStatus.length +
        ' 路正常',
    );
    for (const s of sourceStatus)
      console.log(s.ok ? '✓' : '✗', s.id, s.count + ' 条', s.latencyMs + 'ms', s.error || '');
    console.log('\nTop 10 · 发布时间 / 首见时间（UTC）');
    for (const [i, t] of topRecommended.entries()) {
      const parts = ['H', 'F', 'P', 'Rn', 'V', 'N'].map((k) => k + '=' + t.scores[k].toFixed(2)).join(' ');
      console.log(i + 1 + '.', t.scores.total, t.source, t.title);
      console.log('   ', t.publishedAt || '首见 ' + t.firstSeenAt, parts, t.badges.join(' '));
    }
    console.log('详见 data/topics/latest.md');
  } catch (error) {
    console.error('选题抓取失败', error);
    process.exitCode = 1;
  }
}
