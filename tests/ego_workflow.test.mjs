import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildEgoDraftPrompt, checkEgoEnvironment } from '../scripts/ego_workflow.mjs';

test('checkEgoEnvironment returns structured status and install steps', () => {
  const env = checkEgoEnvironment();
  assert.equal(typeof env.egoAppInstalled, 'boolean');
  assert.equal(typeof env.egoSkillInstalled, 'boolean');
  assert.equal(typeof env.cuaDriverInstalled, 'boolean');
  assert.ok(Array.isArray(env.installSteps) && env.installSteps.length >= 2);
});

test('buildEgoDraftPrompt extracts cover, ordered images/tables, and strict no-publish safety line', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ego-workflow-test-'));
  try {
    const assetsDir = path.join(tmpDir, '03_assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, '00_cover.png'), 'cover');
    fs.writeFileSync(path.join(assetsDir, '01_demo.png'), 'demo');
    fs.writeFileSync(path.join(assetsDir, 'table_01.png'), 'tbl');
    fs.writeFileSync(
      path.join(tmpDir, 'meta.json'),
      JSON.stringify({
        id: '2026-12-25_demo',
        day: 16,
        articleTitle: 'Day 16/90：实测标题',
        teasers: ['无外链主推测试\n\n正文短段。'],
        firstReply: '1楼开源链接放这里',
        nextDayClip: '次日切片内容',
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, '06_final_article.md'),
      '# Day 16/90：实测标题\n\n第一段正文。\n\n![演示图](03_assets/01_demo.png)\n\n| 方案 | 成本 |\n| --- | --- |\n| 开源 | ¥0 |\n'
    );

    const res = buildEgoDraftPrompt(tmpDir, { profileName: 'AI自动化号', agent: 'codex' });
    assert.equal(res.articleTitle, 'Day 16/90：实测标题');
    assert.ok(res.coverPath.endsWith('00_cover.png'));
    assert.equal(res.orderedAssets.length, 2);
    assert.equal(res.orderedAssets[0].kind, 'image');
    assert.equal(res.orderedAssets[1].kind, 'table');
    assert.match(res.xArticlePrompt, /\$ego-browser/);
    assert.match(res.xArticlePrompt, /AI自动化号/);
    assert.match(res.xArticlePrompt, /严禁点击「发布/);
    assert.match(res.xTeaserDraftPrompt, /保存草稿/);
    assert.match(res.xTeaserDraftPrompt, /严禁点击「发帖/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import { buildDouyinEgoDraftPrompt, sanitizeForDouyin } from '../scripts/ego_workflow.mjs';

test('sanitizeForDouyin strips X handles, symbols, sensitive words and enforces 30-char cap', () => {
  const r = sanitizeForDouyin('Day 17/90：𝕏顶流 @Jinshen0716 印钞机赌约全网最稳发推教程超长标题测试一二三四五六', { maxLen: 30 });
  assert.ok(!r.cleaned.includes('@'));
  assert.ok(!r.cleaned.includes('𝕏'));
  assert.ok(!r.cleaned.includes('印钞机'));
  assert.ok(!r.cleaned.includes('赌约'));
  assert.ok(!r.cleaned.includes('发推'));
  assert.ok([...r.cleaned].length <= 30);
  assert.ok(r.replacements.length >= 4);
});

test('buildDouyinEgoDraftPrompt builds compliant image/video draft prompt with AI disclosure & no-publish line', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ego-dy-test-'));
  try {
    const assetsDir = path.join(tmpDir, '03_assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, '01_demo.png'), 'img1');
    fs.writeFileSync(path.join(assetsDir, '02_cost.png'), 'img2');
    fs.writeFileSync(path.join(assetsDir, 'demo_douyin.mp4'), 'vid');
    fs.writeFileSync(
      path.join(tmpDir, 'meta.json'),
      JSON.stringify({
        id: '2026-12-25_demo',
        day: 17,
        shortTitle: 'Day 17/90：实测 @Jinshen0716 印钞机开源工具',
        teasers: ['发推分享 𝕏 实测干货，全网最省钱。'],
      })
    );

    const res = buildDouyinEgoDraftPrompt({ postId: tmpDir, mode: 'video', profileName: 'AI自动化号' });
    assert.equal(res.mode, 'video');
    assert.ok(res.videoPath.endsWith('demo_douyin.mp4'));
    assert.ok(res.titleLen <= 30);
    assert.ok(!res.title.includes('@'));
    assert.match(res.douyinDraftPrompt, /内容由 AI 生成/);
    assert.match(res.douyinDraftPrompt, /存草稿/);
    assert.match(res.douyinDraftPrompt, /严禁点击「发布」/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
