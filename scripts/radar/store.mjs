import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const STATE_DEFAULTS = { starred: [], hidden: [], mutedSources: [], mutedKeywords: [], autoRefresh: true };

export function createStore(dir) {
  const file = (name) => path.join(dir, name);
  function read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file(name), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  }
  function write(name, value) {
    const target = file(name),
      temp = target + '.' + randomUUID() + '.tmp';
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.writeFileSync(temp, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode: 0o600 });
      fs.renameSync(temp, target);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  // Only hold this lock during synchronous commits. Network I/O never blocks manual edits.
  async function commit(fn) {
    fs.mkdirSync(dir, { recursive: true });
    const lock = file('.commit.lock');
    for (let i = 0; ; i++) {
      try {
        fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
        break;
      } catch (err) {
        if (err.code !== 'EEXIST' || i > 200) throw err;
        try {
          const pid = Number(fs.readFileSync(lock, 'utf8'));
          if (pid > 0) process.kill(pid, 0);
          else if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.unlinkSync(lock);
        } catch (e) {
          if (e.code === 'ESRCH') fs.rmSync(lock, { force: true });
        }
        await delay(10);
      }
    }
    try {
      return fn();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }
  return { read, write, commit, file };
}

export function readPosts(dir) {
  if (!fs.existsSync(dir)) return [];
  const posts = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      posts.push(JSON.parse(fs.readFileSync(path.join(dir, entry.name, 'meta.json'), 'utf8')));
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('忽略无效作品元数据', entry.name);
    }
  }
  return posts;
}

export function markdown(payload) {
  return [
    '# Topic Radar v3 · ' + payload.fetchedAt,
    '',
    '## 信源健康',
    ...payload.sourceStatus.map(
      (s) => '- ' + (s.ok ? '✓ ' : '⚠ ') + s.name + ' · ' + s.count + ' 条 · ' + s.latencyMs + 'ms ' + (s.error || ''),
    ),
    '',
    '## Top 10',
    ...payload.topRecommended.map((t, i) =>
      [
        '### ' + (i + 1) + '. [' + t.scores.total + '] ' + t.title,
        t.whyNow,
        t.url,
        t.attribution && 'via AIHOT ' + t.attribution.url,
        t.angleSuggestion,
        '\n',
      ]
        .filter(Boolean)
        .join('\n\n'),
    ),
    '## @xiping_ai 推荐入口',
    ...payload.xipingSites.map((s) => '- ' + s.name + ' ' + s.url),
    '',
  ].join('\n');
}
