#!/usr/bin/env node
/**
 * Unified X -> 1080p Code Animation -> -16 LUFS Master -> Douyin (HushAI) Bridge CLI & Module.
 *
 * Hard Constraints enforced here:
 *  - Always prepends /opt/homebrew/bin to PATH (Node >= 22 + /opt/homebrew/bin/ffmpeg)
 *  - Strict serial lock: NEVER runs two dashi-animationstyle render.mjs processes concurrently
 *  - NEVER modifies /Users/ze/Desktop/抖音自媒体/tools/social-auto-upload/uploader/douyin_uploader/main.py
 *  - Real Douyin upload REQUIRES explicit `--confirm` (or `confirmed: true`) and schedule >= 2h ahead
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appendEpisode } from './rsi/episodes.mjs';
import { fetchStatusV2, parseXUrl } from './lib/fxtwitter.mjs';
import { loadGenome, writeAtomic } from './rsi/genome.mjs';
import { checkDouyinCompliance } from './rsi/inner_loop.mjs';
import { computeDouyinReward } from './rsi/reward_attribute.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

export const PATHS = {
  node22: fs.existsSync('/opt/homebrew/bin/node')
    ? '/opt/homebrew/bin/node'
    : '/Users/ze/.nvm/versions/node/v22.16.0/bin/node',
  ffmpeg: '/opt/homebrew/bin/ffmpeg',
  chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  skillDir: '/Users/ze/.gemini/config/skills/dashi-animationstyle',
  douyinRoot: '/Users/ze/Desktop/抖音自媒体',
  animRoot: '/Users/ze/Desktop/抖音自媒体/动画作品',
  archivePending: '/Users/ze/Desktop/抖音自媒体/成片归档/待发布',
  archivePublished: '/Users/ze/Desktop/抖音自媒体/成片归档/已发布_HushAI',
  sauBridge: '/Users/ze/Desktop/抖音自媒体/tools/publish_douyin_sau.py',
  cookieFile: '/Users/ze/Desktop/抖音自媒体/tools/social-auto-upload/cookies/douyin_HushAI.json',
  audioMasterPy: path.join(REPO_ROOT, 'scripts', 'douyin_audio_master.py'),
  videoPrepPy: path.join(REPO_ROOT, 'scripts', 'video_prep_tools.py'),
  openverseSfxPy: path.join(REPO_ROOT, 'scripts', 'openverse_sfx.py'),
  renderLock: path.join(REPO_ROOT, 'data', '.douyin_render.lock'),
};

function envWithNode22() {
  return {
    ...process.env,
    PATH: `/opt/homebrew/bin:/Users/ze/.nvm/versions/node/v22.16.0/bin:${process.env.PATH || ''}`,
  };
}

function runCmd(bin, args, opts = {}) {
  const res = spawnSync(bin, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env || envWithNode22(),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: opts.timeout || 600_000,
  });
  return {
    ok: res.status === 0,
    code: res.status ?? -1,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    combined: `${res.stdout || ''}\n${res.stderr || ''}`.trim(),
  };
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export function defaultNextMorningSchedule() {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd} 07:00`;
}

export function validateScheduleAhead(scheduleStr, minHours = 2) {
  if (!scheduleStr) return { ok: true, reason: 'immediate' };
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(scheduleStr.trim());
  if (!m) return { ok: false, reason: '排期格式必须为 "YYYY-MM-DD HH:MM"' };
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0);
  const diffHours = (target.getTime() - Date.now()) / 3600_000;
  if (Number.isNaN(diffHours) || diffHours < minHours) {
    return { ok: false, reason: `抖音定时发布要求距当前至少 ${minHours} 小时（当前差 ${diffHours.toFixed(1)}h）` };
  }
  return { ok: true, diffHours: Number(diffHours.toFixed(1)) };
}

export function scanEpisodes() {
  const published = [];
  const pending = [];
  const workspace = [];
  let maxEp = 0;

  const extractEp = (name) => {
    const m = /EP(\d+)/i.exec(name);
    if (m) maxEp = Math.max(maxEp, Number(m[1]));
    return m ? `EP${m[1].padStart(2, '0')}` : null;
  };

  if (fs.existsSync(PATHS.archivePublished)) {
    for (const name of fs.readdirSync(PATHS.archivePublished).sort()) {
      const full = path.join(PATHS.archivePublished, name);
      if (!fs.statSync(full).isDirectory()) continue;
      const pubFile = path.join(full, 'publish.json');
      const meta = fs.existsSync(pubFile) ? JSON.parse(fs.readFileSync(pubFile, 'utf8')) : {};
      published.push({ name, dir: full, episode: meta.episode || extractEp(name), title: meta.title || name, scheduleTime: meta.schedule_time || '' });
    }
  }
  if (fs.existsSync(PATHS.archivePending)) {
    for (const name of fs.readdirSync(PATHS.archivePending).sort()) {
      const full = path.join(PATHS.archivePending, name);
      if (!fs.statSync(full).isDirectory()) continue;
      const pubFile = path.join(full, 'publish.json');
      const meta = fs.existsSync(pubFile) ? JSON.parse(fs.readFileSync(pubFile, 'utf8')) : {};
      pending.push({
        name,
        dir: full,
        episode: meta.episode || extractEp(name),
        title: meta.title || name,
        tags: meta.tags || [],
        scheduleTime: meta.schedule_time || defaultNextMorningSchedule(),
        coverVertical: meta.cover_vertical ? path.join(full, meta.cover_vertical) : '',
        coverHorizontal: meta.cover_horizontal ? path.join(full, meta.cover_horizontal) : '',
        videoFile: meta.video_file ? path.join(full, meta.video_file) : '',
        pinnedComment: meta.pinned_comment || '',
      });
    }
  }
  if (fs.existsSync(PATHS.animRoot)) {
    for (const name of fs.readdirSync(PATHS.animRoot).sort()) {
      const full = path.join(PATHS.animRoot, name);
      if (!fs.statSync(full).isDirectory()) continue;
      const ep = extractEp(name);
      const hasTimeline = fs.existsSync(path.join(full, 'timeline.js'));
      const hasHtml = fs.existsSync(path.join(full, 'index.html'));
      const hasVo = fs.existsSync(path.join(full, '口播.wav'));
      const qaPath = path.join(full, 'qa_gate_report.json');
      const qa = fs.existsSync(qaPath) ? JSON.parse(fs.readFileSync(qaPath, 'utf8')) : null;
      const hasMaster = fs.existsSync(path.join(full, `${name}_含配乐音效.mp4`));
      workspace.push({ name, dir: full, episode: ep, hasVo, hasTimeline, hasHtml, hasMaster, qa });
    }
  }

  const nextEpisode = `EP${String(maxEp + 1).padStart(2, '0')}`;
  return { nextEpisode, maxEp, published, pending, workspace };
}

export function findAnimProject(episodeOrDir) {
  if (!episodeOrDir) throw new Error('请指定 --episode（如 EP08）或工程目录路径');
  if (fs.existsSync(episodeOrDir) && fs.statSync(episodeOrDir).isDirectory()) {
    return path.resolve(episodeOrDir);
  }
  const q = episodeOrDir.toLowerCase();
  if (fs.existsSync(PATHS.animRoot)) {
    const dirs = fs.readdirSync(PATHS.animRoot).filter((n) => {
      const p = path.join(PATHS.animRoot, n);
      return fs.statSync(p).isDirectory() && n.toLowerCase().includes(q);
    });
    if (dirs.length === 1) return path.join(PATHS.animRoot, dirs[0]);
    if (dirs.length > 1) {
      const exact = dirs.find((n) => n.toLowerCase().startsWith(`${q}_`));
      if (exact) return path.join(PATHS.animRoot, exact);
      throw new Error(`匹配到多个动画目录: ${dirs.join(', ')}`);
    }
  }
  throw new Error(`未找到动画工程目录 (${episodeOrDir})，请先运行 npm run dy:init`);
}

export function checkDouyinStatus(opts = {}) {
  const nodeVer = runCmd(PATHS.node22, ['-v']);
  const ffVer = runCmd(PATHS.ffmpeg, ['-version']);
  const scans = scanEpisodes();
  let cookieStatus = 'unknown';
  let cookieDetail = '';
  if (!fs.existsSync(PATHS.cookieFile)) {
    cookieStatus = 'missing';
    cookieDetail = `未找到 Cookie 文件: ${PATHS.cookieFile}`;
  } else if (opts.liveCookie !== false) {
    const chk = runCmd('python3', [PATHS.sauBridge, 'check', '--account', 'HushAI'], { timeout: 60_000 });
    const lines = chk.combined.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const last = lines[lines.length - 1] || '';
    cookieStatus = chk.ok && /\bvalid\b/i.test(last) ? 'valid' : 'invalid';
    cookieDetail = chk.combined;
  } else {
    const stat = fs.statSync(PATHS.cookieFile);
    cookieStatus = 'cached';
    cookieDetail = `Cookie 文件存在（更新于 ${stat.mtime.toISOString()}），点击实时验活确认`;
  }

  return {
    ok: nodeVer.ok && ffVer.ok && fs.existsSync(PATHS.chrome) && fs.existsSync(PATHS.skillDir),
    runtimes: {
      node22: { path: PATHS.node22, version: nodeVer.stdout, ok: nodeVer.ok },
      ffmpeg: { path: PATHS.ffmpeg, version: (ffVer.stdout.split('\n')[0] || '').slice(0, 48), ok: ffVer.ok },
      chrome: { path: PATHS.chrome, ok: fs.existsSync(PATHS.chrome) },
      skillDir: { path: PATHS.skillDir, ok: fs.existsSync(PATHS.skillDir) },
      sauBridge: { path: PATHS.sauBridge, ok: fs.existsSync(PATHS.sauBridge) },
    },
    cookie: {
      account: 'HushAI',
      status: cookieStatus,
      detail: cookieDetail,
      file: PATHS.cookieFile,
    },
    nextEpisode: scans.nextEpisode,
    defaultSchedule: defaultNextMorningSchedule(),
    pendingCount: scans.pending.length,
    publishedCount: scans.published.length,
    pending: scans.pending,
    published: scans.published.slice(-8).reverse(),
    workspace: scans.workspace.slice(-8).reverse(),
  };
}

async function fetchXPostPublic(url) {
  const parsed = parseXUrl(url);
  if (!parsed) return null;
  const res = await fetchStatusV2(parsed.statusId);
  if (!res.ok || !res.status) return null;
  const st = res.status;
  return {
    url,
    author: st.author?.screenName || parsed.handle || '',
    authorName: st.author?.name || parsed.handle || '',
    text: st.text || '',
    isArticle: !!st.isArticle,
    articleTitle: st.articleTitle || '',
    articleText: st.articleText || '',
    likes: st.likes || 0,
    bookmarks: st.bookmarks || 0,
    views: st.views || 0,
  };
}

function slugSafe(str) {
  return String(str || '新作品')
    .replace(/[\\/:*?"<>|\s]+/g, '')
    .slice(0, 14) || '新作品';
}

function buildStarterPosterHtml(title, subtitle, episode) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1080px; height: 1920px; background: #F4F1EA; color: #161412;
    font-family: "Lantinghei SC", "Hiragino Sans GB", "PingFang SC", sans-serif;
    display: flex; flex-direction: column; justify-content: space-between; padding: 88px 76px;
    background-image: radial-gradient(#d8d2c5 1.6px, transparent 1.6px);
    background-size: 32px 32px;
  }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .pill { background: #161412; color: #FFD24D; font-size: 34px; font-weight: 800; padding: 14px 34px; border-radius: 999px; letter-spacing: 2px; }
  .ep { font-size: 36px; font-weight: 800; color: #2F6BFF; }
  .hero { margin-top: 60px; }
  .kicker { display: inline-block; background: #FFD24D; color: #161412; font-size: 38px; font-weight: 900; padding: 14px 28px; border-radius: 14px; margin-bottom: 42px; }
  h1 { font-size: 112px; line-height: 1.16; font-weight: 900; letter-spacing: -2px; margin-bottom: 44px; }
  .sub { font-size: 46px; line-height: 1.48; color: #4A443B; font-weight: 600; }
  .card {
    margin-top: 72px; background: #FFFDF8; border: 4px solid #161412; border-radius: 28px;
    padding: 46px 48px; box-shadow: 16px 16px 0 #161412;
  }
  .row { display: flex; align-items: center; gap: 22px; margin-bottom: 24px; font-size: 38px; font-weight: 700; }
  .row:last-child { margin-bottom: 0; }
  .dot { width: 24px; height: 24px; border-radius: 50%; flex: none; }
  .foot { display: flex; justify-content: space-between; align-items: center; border-top: 3px solid #D8D2C5; padding-top: 34px; font-size: 34px; font-weight: 700; color: #5F574A; }
  .brand { color: #161412; font-weight: 900; }
</style>
</head>
<body>
  <div class="top">
    <div class="pill">HushAI · 代码画动画</div>
    <div class="ep">${episode}</div>
  </div>
  <div class="hero">
    <div class="kicker">60 秒瑞士信息图拆解</div>
    <h1>${title}</h1>
    <div class="sub">${subtitle}</div>
    <div class="card">
      <div class="row"><span class="dot" style="background:#FFD24D"></span>核心方法与真实踩坑拆解</div>
      <div class="row"><span class="dot" style="background:#2F6BFF"></span>1080p 纯代码 Canvas 动效直出</div>
      <div class="row"><span class="dot" style="background:#1F9D57"></span>-16 LUFS 配乐卡点母带精修</div>
    </div>
  </div>
  <div class="foot">
    <span class="brand">HushAI (@Jinshen0716)</span>
    <span>评论区扣数字领模板</span>
  </div>
</body>
</html>
`;
}

export async function initDouyinProject({ fromPost, url, title, episode, style = '扁平流程图' }) {
  const scans = scanEpisodes();
  const ep = (episode || scans.nextEpisode).toUpperCase();
  let sourceMeta = { kind: 'manual', title: title || '新爆款拆解', text: '', sourceUrl: url || '', postId: fromPost || '' };

  if (fromPost) {
    const postDir = path.join(REPO_ROOT, 'posts', fromPost);
    const metaPath = path.join(postDir, 'meta.json');
    if (!fs.existsSync(metaPath)) throw new Error(`未找到 X 作品目录: ${postDir}`);
    const pm = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const mdPath = path.join(postDir, '06_final_article.md');
    const body = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
    sourceMeta = {
      kind: 'x-post',
      postId: fromPost,
      title: title || pm.shortTitle || pm.articleTitle,
      articleTitle: pm.articleTitle,
      sourceUrl: pm.xUrl || pm.sourceUrl || '',
      text: body.slice(0, 6000),
    };
  } else if (url) {
    const fetched = await fetchXPostPublic(url);
    sourceMeta = {
      kind: 'x-url',
      title: title || (fetched?.text || 'X爆款拆解').split('\n')[0].slice(0, 14),
      sourceUrl: url,
      author: fetched?.author || '',
      text: fetched?.text || '',
      stats: fetched ? { likes: fetched.likes, bookmarks: fetched.bookmarks, views: fetched.views } : null,
    };
  }

  const shortName = slugSafe(sourceMeta.title);
  const folderName = `${ep}_${shortName}`;
  const projDir = path.join(PATHS.animRoot, folderName);
  fs.mkdirSync(projDir, { recursive: true });

  // Copy style template & shared motion kit without touching $SKILL
  const styleTpl = path.join(PATHS.skillDir, 'styles', style, '模板.html');
  const motionJs = path.join(PATHS.skillDir, 'pipeline', '动效部件.js');
  if (fs.existsSync(styleTpl) && !fs.existsSync(path.join(projDir, 'index.html'))) {
    fs.copyFileSync(styleTpl, path.join(projDir, 'index.html'));
  }
  if (fs.existsSync(motionJs)) {
    fs.copyFileSync(motionJs, path.join(projDir, '动效部件.js'));
  }

  const workJson = {
    style,
    audio: '口播.wav',
    script: '稿子.txt',
    subtitles: '字幕.json',
    storyboard: '分镜.json',
    output: `${folderName}.mp4`,
    episode: ep,
    linkedXPostId: fromPost || '',
    sourceUrl: sourceMeta.sourceUrl || '',
  };
  fs.writeFileSync(path.join(projDir, '作品.json'), JSON.stringify(workJson, null, 2), 'utf8');
  fs.writeFileSync(path.join(projDir, 'source_x.json'), JSON.stringify(sourceMeta, null, 2), 'utf8');

  if (!fs.existsSync(path.join(projDir, '稿子.txt'))) {
    fs.writeFileSync(
      path.join(projDir, '稿子.txt'),
      `# 请按 Step 1 规范替换为 20-24 行中文短句口播（每行 <=15 字，无句末标点）\n`,
      'utf8',
    );
  }
  if (!fs.existsSync(path.join(projDir, '分镜.json'))) {
    const starterSb = {
      duration: 65.0,
      fps: 30,
      size: [1920, 1080],
      标题: (sourceMeta.title || shortName).slice(0, 16),
      语义色板: {
        bg: '#F4F1EA',
        gold: '#FFD24D',
        blue: '#2F6BFF',
        green: '#1F9D57',
        red: '#E5484D',
        purple: '#7A5AF8',
      },
      高亮: [],
      字幕强调: [],
      marks: [],
      shots: [],
    };
    fs.writeFileSync(path.join(projDir, '分镜.json'), JSON.stringify(starterSb, null, 2), 'utf8');
  }
  if (!fs.existsSync(path.join(projDir, 'poster_9x16.html'))) {
    fs.writeFileSync(
      path.join(projDir, 'poster_9x16.html'),
      buildStarterPosterHtml(
        (sourceMeta.title || shortName).slice(0, 14),
        '从 X 爆款实测提炼的 1 分钟代码信息图动画',
        ep,
      ),
      'utf8',
    );
  }

  // Link back into posts/<fromPost>/meta.json if initialized from an X post
  if (fromPost) {
    const metaPath = path.join(REPO_ROOT, 'posts', fromPost, 'meta.json');
    if (fs.existsSync(metaPath)) {
      const pm = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      pm.douyinVideo = {
        episode: ep,
        style,
        projectDir: projDir,
        stage: 'initialized',
        voiceMode: 'pending',
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(metaPath, JSON.stringify(pm, null, 2), 'utf8');
    }
  }

  return { ok: true, episode: ep, folderName, projDir, style, sourceMeta };
}

export function runTtsAndTimeline(episodeOrDir, opts = {}) {
  const projDir = findAnimProject(episodeOrDir);
  const voice = opts.voice || 'zh-CN-YunxiNeural';
  const rate = opts.rate || '+8%';
  const r1 = runCmd('python3', [PATHS.audioMasterPy, 'tts', projDir, '--voice', voice, '--rate', rate]);
  if (!r1.ok) throw new Error(`TTS 合成失败:\n${r1.combined}`);
  const tlScript = path.join(PATHS.skillDir, 'pipeline', '生成timeline.mjs');
  const r2 = runCmd(PATHS.node22, [tlScript, projDir]);
  if (!r2.ok) throw new Error(`生成 timeline.js 失败:\n${r2.combined}`);
  return { ok: true, projDir, ttsLog: r1.stdout, timelineLog: r2.stdout };
}

export function runSwapVoAndTimeline(episodeOrDir, audioFile, cutsFile = null) {
  const projDir = findAnimProject(episodeOrDir);
  const args = [PATHS.audioMasterPy, 'swap-vo', projDir, '--audio', audioFile];
  if (cutsFile) args.push('--cuts', cutsFile);
  const r1 = runCmd('python3', args);
  if (!r1.ok) throw new Error(`真人口播替换失败:\n${r1.combined}`);
  const tlScript = path.join(PATHS.skillDir, 'pipeline', '生成timeline.mjs');
  const r2 = runCmd(PATHS.node22, [tlScript, projDir]);
  if (!r2.ok) throw new Error(`重建 timeline.js 失败:\n${r2.combined}`);
  return { ok: true, projDir, swapLog: r1.stdout, timelineLog: r2.stdout };
}

function acquireRenderLock(label) {
  fs.mkdirSync(path.dirname(PATHS.renderLock), { recursive: true });
  if (fs.existsSync(PATHS.renderLock)) {
    const info = fs.readFileSync(PATHS.renderLock, 'utf8').trim();
    throw new Error(`已有渲染任务正在执行（严禁并行启动 render.mjs）：${info}`);
  }
  fs.writeFileSync(PATHS.renderLock, `${label} | pid=${process.pid} | ${new Date().toISOString()}`, 'utf8');
}

function releaseRenderLock() {
  if (fs.existsSync(PATHS.renderLock)) fs.unlinkSync(PATHS.renderLock);
}

function parseRichnessOutput(text) {
  const avgNoFirst = /去掉第\s*1\s*对[^0-9]*([0-9.]+)/.exec(text) || /相邻格平均[^0-9]*([0-9.]+)/.exec(text);
  const staticPairs = /几乎没变\s+(\d+)\s*\/\s*\d+/.exec(text) || /几乎没变[^0-9]*([0-9]+)/.exec(text);
  const maxStill = /最长静止[^0-9]*([0-9.]+)/.exec(text);
  const verdictPass = /判定[：:]\s*过/.test(text);
  const avgVal = avgNoFirst ? Number(avgNoFirst[1]) : null;
  const staticVal = staticPairs ? Number(staticPairs[1]) : null;
  const stillVal = maxStill ? Number(maxStill[1]) : null;
  const hardPass =
    verdictPass &&
    (avgVal === null || avgVal >= 10.0) &&
    (staticVal === null || staticVal === 0) &&
    (stillVal === null || stillVal < 2.0);
  return { hardPass, verdictPass, avgDropFirst: avgVal, almostStaticPairs: staticVal, maxStaticSec: stillVal, raw: text };
}

export function runTripleGate(episodeOrDir, opts = {}) {
  const projDir = findAnimProject(episodeOrDir);
  const htmlPath = path.join(projDir, 'index.html');
  const renderScript = path.join(PATHS.skillDir, 'pipeline', 'render.mjs');
  const richScript = path.join(PATHS.skillDir, 'pipeline', '丰富度检查.mjs');
  if (!fs.existsSync(htmlPath)) throw new Error(`缺少 index.html: ${htmlPath}`);

  // Gate 4 (Fast pre-check): Douyin 4-Rule Compliance Redlines (AGENTS.md)
  const scriptTxt = fs.existsSync(path.join(projDir, '稿子.txt'))
    ? fs.readFileSync(path.join(projDir, '稿子.txt'), 'utf8')
    : '';
  const sbJson = fs.existsSync(path.join(projDir, '分镜.json'))
    ? JSON.parse(fs.readFileSync(path.join(projDir, '分镜.json'), 'utf8'))
    : {};
  const workJson = fs.existsSync(path.join(projDir, '作品.json'))
    ? JSON.parse(fs.readFileSync(path.join(projDir, '作品.json'), 'utf8'))
    : {};
  const compliance = checkDouyinCompliance({
    title: String(sbJson['标题'] || workJson.title || ''),
    text: scriptTxt,
    hasAiVoiceOrVisual: opts.hasAiVoiceOrVisual !== undefined ? Boolean(opts.hasAiVoiceOrVisual) : workJson.voiceMode !== 'human',
    hasAiLabel: opts.hasAiLabel !== undefined ? Boolean(opts.hasAiLabel) : workJson.ai_generated_declaration !== false,
    isCommercial: Boolean(opts.isCommercial ?? workJson.isCommercial),
    ttsEngine: String(opts.ttsEngine || workJson.ttsEngine || ''),
  });

  acquireRenderLock(`gate:${path.basename(projDir)}`);
  try {
    // Gate 1: Determinism
    const g1 = runCmd(PATHS.node22, [renderScript, htmlPath, '--check-determinism', 'auto']);
    const g1Pass = g1.ok && !/✗/.test(g1.combined);

    // Gate 2: Scan + Marks visual check sheets
    const g2 = runCmd(PATHS.node22, [renderScript, htmlPath, '--scan', '--check-marks']);

    // Gate 3: Fast --preview render + richness threshold check
    const previewMp4 = path.join(projDir, `${path.basename(projDir)}_preview.mp4`);
    const g3r = runCmd(PATHS.node22, [renderScript, htmlPath, '--preview', '-o', previewMp4]);
    let rich = { hardPass: false, raw: g3r.combined };
    if (g3r.ok && fs.existsSync(previewMp4)) {
      const g3c = runCmd(PATHS.node22, [richScript, previewMp4]);
      rich = parseRichnessOutput(g3c.combined);
    }

    const report = {
      checkedAt: new Date().toISOString(),
      projDir,
      gate1Determinism: { pass: g1Pass, output: g1.combined },
      gate2ScanMarks: { pass: g2.ok, checkDir: path.join(projDir, '检查'), output: g2.combined },
      gate3Richness: rich,
      gate4DouyinCompliance: compliance,
      allPassed: g1Pass && g2.ok && rich.hardPass && compliance.passed,
    };
    fs.writeFileSync(path.join(projDir, 'qa_gate_report.json'), JSON.stringify(report, null, 2), 'utf8');
    return report;
  } finally {
    releaseRenderLock();
  }
}

/**
 * Ingest Douyin Creator Center video metrics into data/douyin/metrics.json & RSI episodes.jsonl.
 * Zero scraping — strictly manual / API-submitted metrics from Creator Center.
 */
export function ingestDouyinMetrics(payload = {}, opts = {}) {
  const episode = String(payload.episode || payload.id || '').trim().toUpperCase();
  if (!episode) {
    const err = new Error('请提供 episode（如 EP09）');
    err.statusCode = 400;
    throw err;
  }
  const genome = loadGenome(opts);
  const record = {
    episode,
    route: String(payload.route || 'A').trim().toUpperCase(),
    title: String(payload.title || '').trim(),
    views: Math.max(0, Number(payload.views ?? payload.plays) || 0),
    completionRate: Math.max(0, Math.min(1, Number(payload.completionRate ?? payload.completion) || 0)),
    retention5s: Math.max(0, Math.min(1, Number(payload.retention5s ?? payload.retention3s) || 0)),
    likes: Math.max(0, Number(payload.likes) || 0),
    comments: Math.max(0, Number(payload.comments) || 0),
    favorites: Math.max(0, Number(payload.favorites ?? payload.bookmarks) || 0),
    shares: Math.max(0, Number(payload.shares) || 0),
    newFollows: Math.max(0, Number(payload.newFollows ?? payload.follows) || 0),
    ageHours: Number.isFinite(Number(payload.ageHours)) ? Number(payload.ageHours) : 48,
    compliancePassed: payload.compliancePassed !== false,
    genomeVersion: genome.version,
    recordedAt: new Date().toISOString(),
  };

  const reward = computeDouyinReward(record, genome, { ignoreMaturation: Boolean(opts.ignoreMaturation) });
  const enriched = { ...record, rewardR: reward.rewardR, eligible: reward.eligible, excludeReason: reward.excludeReason };

  const metricsPath = opts.metricsPath || path.join(REPO_ROOT, 'data', 'douyin', 'metrics.json');
  let store = { updatedAt: '', items: [] };
  if (fs.existsSync(metricsPath)) {
    try {
      store = JSON.parse(fs.readFileSync(metricsPath, 'utf8'));
    } catch {}
  }
  const items = Array.isArray(store.items) ? store.items.filter((x) => x.episode !== episode) : [];
  items.unshift(enriched);
  store = { updatedAt: new Date().toISOString(), items: items.slice(0, 200) };
  writeAtomic(metricsPath, JSON.stringify(store, null, 2) + '\n');

  appendEpisode(
    {
      kind: 'douyin_metric_snapshot',
      type: 'douyin_metric_snapshot',
      lane: 'douyin',
      refId: episode,
      episode,
      route: record.route,
      genomeVersion: genome.version,
      rewardR: reward.rewardR,
      eligible: reward.eligible,
      metrics: record,
      features: { route: record.route, views: record.views },
    },
    opts
  );

  return { ok: true, record: enriched, reward, metricsPath };
}

export function runSerialRenderMasterAndArchive(episodeOrDir, opts = {}) {
  const projDir = findAnimProject(episodeOrDir);
  const folderName = path.basename(projDir);
  const htmlPath = path.join(projDir, 'index.html');
  const renderScript = path.join(PATHS.skillDir, 'pipeline', 'render.mjs');
  const richScript = path.join(PATHS.skillDir, 'pipeline', '丰富度检查.mjs');
  const workJson = fs.existsSync(path.join(projDir, '作品.json'))
    ? JSON.parse(fs.readFileSync(path.join(projDir, '作品.json'), 'utf8'))
    : {};
  const sb = fs.existsSync(path.join(projDir, '分镜.json'))
    ? JSON.parse(fs.readFileSync(path.join(projDir, '分镜.json'), 'utf8'))
    : {};

  const ep = (opts.episode || workJson.episode || (/EP\d+/i.exec(folderName)?.[0] || 'EPXX')).toUpperCase();
  const shortTitle = folderName.replace(/^EP\d+[_-]?/i, '') || sb['标题'] || '作品';

  acquireRenderLock(`render-master:${folderName}`);
  try {
    // 1. STRICT SERIAL render: subtitled first, then --no-subtitle (30m timeout; use q95 JPEG capture on >90s episodes for 2.5x speed)
    const capArgs = Number(sb.duration || 0) > 90 ? ['--format', 'jpeg', '--quality', '95'] : [];
    const rSub = runCmd(PATHS.node22, [renderScript, htmlPath, ...capArgs], { timeout: 1_800_000 });
    if (!rSub.ok) throw new Error(`带字幕版渲染失败:\n${rSub.combined}`);

    const rNoSub = runCmd(PATHS.node22, [renderScript, htmlPath, '--no-subtitle', ...capArgs], { timeout: 1_800_000 });
    if (!rNoSub.ok) throw new Error(`无字幕版渲染失败:\n${rNoSub.combined}`);

    // 2. Final richness verification on subtitled master
    const subMp4 = path.join(projDir, `${folderName}.mp4`);
    const richRes = runCmd(PATHS.node22, [richScript, subMp4]);
    const finalRich = parseRichnessOutput(richRes.combined);

    // 3. -16 LUFS BGM (browser-fetched real BGM + sidechain ducking) + Openverse SFX mastering
    const masArgs = [PATHS.audioMasterPy, 'master', projDir];
    if (opts.bgm) masArgs.push('--bgm', opts.bgm);
    if (opts.sfxDir) masArgs.push('--sfx-dir', opts.sfxDir);
    if (opts.allowSynthFallback) masArgs.push('--allow-synth-fallback');
    const masRes = runCmd('python3', masArgs);
    if (!masRes.ok) throw new Error(`-16 LUFS 母带混音失败:\n${masRes.combined}`);

    // 4. Dual covers: 16:9 still + 9:16 Chrome headless poster
    const stillSec = String(opts.stillSec || Math.max(1.0, Number((sb.duration || 60) - 2.0)).toFixed(2));
    const cover16Dir = path.join(projDir, '_cover16');
    fs.mkdirSync(cover16Dir, { recursive: true });
    runCmd(PATHS.node22, [renderScript, htmlPath, '--no-subtitle', '--stills', stillSec, '--outdir', cover16Dir, '--prefix', 'cover16']);
    const c16Files = fs.readdirSync(cover16Dir).filter((f) => f.endsWith('.png') && !f.includes('480')).sort();
    const cover16Src = c16Files.length ? path.join(cover16Dir, c16Files[0]) : null;

    const cover9Dst = path.join(projDir, `封面_${shortTitle}_9x16.png`);
    const posterHtml = path.join(projDir, 'poster_9x16.html');
    if (fs.existsSync(posterHtml)) {
      runCmd(PATHS.chrome, [
        '--headless=new',
        '--disable-gpu',
        '--window-size=1080,1920',
        '--force-device-scale-factor=1',
        `--screenshot=${cover9Dst}`,
        `file://${posterHtml}`,
      ]);
    }

    // 5. Archive to 成片归档/待发布/YYYY-MM-DD_EPXX-名称-成片/
    const datePrefix = todayStr();
    const archiveFolderName = `${datePrefix}_${ep}-${shortTitle}-成片`;
    const archiveDir = path.join(PATHS.archivePending, archiveFolderName);
    fs.mkdirSync(archiveDir, { recursive: true });

    const masteredSub = path.join(projDir, `${folderName}_含配乐音效.mp4`);
    const masteredNoSub = path.join(projDir, `${folderName}_无字幕_含配乐音效.mp4`);
    const finalVideoName = `${archiveFolderName}.mp4`;
    fs.copyFileSync(fs.existsSync(masteredSub) ? masteredSub : subMp4, path.join(archiveDir, finalVideoName));
    if (fs.existsSync(masteredNoSub)) {
      fs.copyFileSync(masteredNoSub, path.join(archiveDir, `${archiveFolderName}_无字幕.mp4`));
    }
    if (fs.existsSync(path.join(projDir, '字幕.srt'))) {
      fs.copyFileSync(path.join(projDir, '字幕.srt'), path.join(archiveDir, `${archiveFolderName}.srt`));
    }

    let coverHName = '';
    if (cover16Src && fs.existsSync(cover16Src)) {
      coverHName = `${datePrefix}_${ep}-${shortTitle}-封面_横屏16x9.png`;
      fs.copyFileSync(cover16Src, path.join(archiveDir, coverHName));
    }
    let coverVName = '';
    if (fs.existsSync(cover9Dst)) {
      coverVName = `${datePrefix}_${ep}-${shortTitle}-封面_竖屏9x16.png`;
      fs.copyFileSync(cover9Dst, path.join(archiveDir, coverVName));
    }

    const rawTitle = (opts.title || sb['标题'] || shortTitle).trim().slice(0, 30);
    const publishMeta = {
      episode: ep,
      title: rawTitle,
      description: (opts.description || `1 分钟纯代码 1080p 瑞士信息图动画，拆解 ${rawTitle}。`).trim(),
      tags: opts.tags || ['AIAgent', 'AI工作流', '代码画动画', '效率工具', 'VibeCoding', 'HushAI'],
      video_file: finalVideoName,
      cover_vertical: coverVName,
      cover_horizontal: coverHName,
      ai_generated_declaration: false,
      pinned_comment:
        opts.pinnedComment ||
        '这期拆解的 5 个核心模块里，你想先拿哪一个的现成模板？评论区打数字 1-5，呼声最高的下期直接拆开逐行带配！',
      schedule_time: opts.schedule || defaultNextMorningSchedule(),
      douyin_account: 'HushAI',
    };
    fs.writeFileSync(path.join(archiveDir, 'publish.json'), JSON.stringify(publishMeta, null, 2), 'utf8');

    // Sync linked X post meta.json if linked
    if (workJson.linkedXPostId) {
      const mp = path.join(REPO_ROOT, 'posts', workJson.linkedXPostId, 'meta.json');
      if (fs.existsSync(mp)) {
        const pm = JSON.parse(fs.readFileSync(mp, 'utf8'));
        pm.douyinVideo = {
          ...(pm.douyinVideo || {}),
          episode: ep,
          projectDir: projDir,
          archiveDir,
          stage: 'archived_pending',
          finalRichness: finalRich,
          scheduleTime: publishMeta.schedule_time,
          updatedAt: new Date().toISOString(),
        };
        fs.writeFileSync(mp, JSON.stringify(pm, null, 2), 'utf8');
      }
    }

    return { ok: true, episode: ep, projDir, archiveDir, publishMeta, finalRich };
  } finally {
    releaseRenderLock();
  }
}

export function runDouyinPublish({ episode, schedule, dryRun = true, confirm = false, headless = false }) {
  if (!episode) throw new Error('请指定 --episode（如 EP08）');

  // Step 1: Verify Cookie validity first
  const chk = runCmd('python3', [PATHS.sauBridge, 'check', '--account', 'HushAI'], { timeout: 60_000 });
  if (!chk.ok || !/\bvalid\b/i.test(chk.combined)) {
    return {
      ok: false,
      step: 'cookie_check',
      error: '抖音 HushAI Cookie 已失效，请先人工扫码登录：python3 /Users/ze/Desktop/抖音自媒体/tools/publish_douyin_sau.py login --account HushAI',
      detail: chk.combined,
    };
  }

  // Step 2: Validate schedule >= 2h ahead
  if (schedule) {
    const sv = validateScheduleAhead(schedule, 2);
    if (!sv.ok) return { ok: false, step: 'schedule_check', error: sv.reason };
  }

  // Step 3: Dry-run OR Confirmed real upload
  const doReal = !dryRun && confirm === true;
  const args = [PATHS.sauBridge, 'upload', '--episode', episode];
  if (schedule) args.push('--schedule', schedule);
  if (headless) args.push('--headless');
  if (doReal) {
    args.push('--archive-on-success');
  } else {
    args.push('--dry-run');
  }

  const up = runCmd('python3', args, { timeout: 300_000 });
  return {
    ok: up.ok,
    mode: doReal ? 'published' : 'dry-run',
    episode,
    schedule: schedule || '(publish.json 默认排期)',
    output: up.combined,
  };
}

// ---------------- CLI Entry ----------------
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        out[k] = true;
      } else {
        out[k] = next;
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  (async () => {
    try {
      if (cmd === 'status') {
        const res = checkDouyinStatus({ liveCookie: args['no-live-cookie'] ? false : true });
        console.log(JSON.stringify(res, null, 2));
      } else if (cmd === 'init') {
        const res = await initDouyinProject({
          fromPost: args['from-post'],
          url: args.url,
          title: args.title,
          episode: args.episode,
          style: args.style || '扁平流程图',
        });
        console.log(JSON.stringify(res, null, 2));
      } else if (cmd === 'tts') {
        const res = runTtsAndTimeline(args.episode || args.dir, { voice: args.voice, rate: args.rate });
        console.log(JSON.stringify(res, null, 2));
      } else if (cmd === 'swap-vo') {
        const res = runSwapVoAndTimeline(args.episode || args.dir, args.audio, args.cuts || null);
        console.log(JSON.stringify(res, null, 2));
      } else if (cmd === 'gate') {
        const res = runTripleGate(args.episode || args.dir);
        console.log(JSON.stringify(res, null, 2));
        if (!res.allPassed) process.exit(2);
      } else if (cmd === 'rough-cut') {
        const projDir = findAnimProject(args.episode || args.dir);
        const pyArgs = [PATHS.videoPrepPy, 'rough-cut', projDir, '--video', args.video];
        if (args.cuts) pyArgs.push('--cuts', args.cuts);
        if (args.lut) pyArgs.push('--lut', args.lut);
        if (args['silence-db']) pyArgs.push('--silence-db', String(args['silence-db']));
        if (args['min-silence-ms']) pyArgs.push('--min-silence-ms', String(args['min-silence-ms']));
        if (args.fps) pyArgs.push('--fps', String(args.fps));
        if (args.out) pyArgs.push('--out', args.out);
        const r = runCmd('python3', pyArgs);
        if (!r.ok) throw new Error(`rough-cut 失败:\n${r.combined}`);
        console.log(r.stdout);
      } else if (cmd === 'color-lut') {
        const projDir = findAnimProject(args.episode || args.dir);
        const pyArgs = [PATHS.videoPrepPy, 'color-lut', projDir, '--source', args.source, '--ref', args.ref];
        if (args.name) pyArgs.push('--name', args.name);
        if (args['at-sec']) pyArgs.push('--at-sec', String(args['at-sec']));
        if (args.strength) pyArgs.push('--strength', String(args.strength));
        const r = runCmd('python3', pyArgs);
        if (!r.ok) throw new Error(`color-lut 失败:\n${r.combined}`);
        console.log(r.stdout);
      } else if (cmd === 'bgm-register') {
        const projDir = findAnimProject(args.episode || args.dir);
        const pyArgs = [PATHS.videoPrepPy, 'bgm-register', projDir, '--file', args.file];
        if (args.title) pyArgs.push('--title', args.title);
        if (args.site) pyArgs.push('--site', args.site);
        if (args.url) pyArgs.push('--url', args.url);
        if (args.license) pyArgs.push('--license', args.license);
        if (args['license-screenshot']) pyArgs.push('--license-screenshot', args['license-screenshot']);
        if (args.bpm) pyArgs.push('--bpm', String(args.bpm));
        if (args['in-sec']) pyArgs.push('--in-sec', String(args['in-sec']));
        if (args['out-sec']) pyArgs.push('--out-sec', String(args['out-sec']));
        const r = runCmd('python3', pyArgs);
        if (!r.ok) throw new Error(`bgm-register 失败:\n${r.combined}`);
        console.log(r.stdout);
      } else if (cmd === 'sfx') {
        const subCmd = args.search ? 'search' : 'fetch';
        const pyArgs = [PATHS.openverseSfxPy, subCmd];
        if (subCmd === 'fetch') {
          pyArgs.push(findAnimProject(args.episode || args.dir), '--name', args.name);
        }
        pyArgs.push('--query', args.query || args.search);
        if (args.licenses) pyArgs.push('--licenses', args.licenses);
        if (args['min-sec']) pyArgs.push('--min-sec', String(args['min-sec']));
        if (args['max-sec']) pyArgs.push('--max-sec', String(args['max-sec']));
        if (args.pick) pyArgs.push('--pick', String(args.pick));
        const r = runCmd('python3', pyArgs);
        if (!r.ok) throw new Error(`Openverse SFX 失败:\n${r.combined}`);
        console.log(r.stdout);
      } else if (cmd === 'render-master') {
        const res = runSerialRenderMasterAndArchive(args.episode || args.dir, {
          episode: args.episode,
          title: args.title,
          schedule: args.schedule,
          stillSec: args['still-sec'],
          bgm: args.bgm,
          sfxDir: args['sfx-dir'],
          allowSynthFallback: Boolean(args['allow-synth-fallback']),
        });
        console.log(JSON.stringify(res, null, 2));
      } else if (cmd === 'publish') {
        const res = runDouyinPublish({
          episode: args.episode,
          schedule: args.schedule,
          dryRun: args['dry-run'] ? true : !args.confirm,
          confirm: Boolean(args.confirm),
          headless: Boolean(args.headless),
        });
        console.log(JSON.stringify(res, null, 2));
        if (!res.ok) process.exit(1);
      } else if (cmd === 'metrics-ingest') {
        const res = ingestDouyinMetrics({
          episode: args.episode,
          route: args.route || 'A',
          title: args.title || '',
          views: Number(args.views || 0),
          completionRate: Number(args.completion || args['completion-rate'] || 0),
          retention5s: Number(args.retention5s || args['retention-5s'] || 0),
          likes: Number(args.likes || 0),
          comments: Number(args.comments || 0),
          favorites: Number(args.favorites || 0),
          shares: Number(args.shares || 0),
          newFollows: Number(args.follows || args['new-follows'] || 0),
          ageHours: args['age-hours'] !== undefined ? Number(args['age-hours']) : 48,
        });
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          'Usage: node scripts/douyin_bridge.mjs <status|init|tts|swap-vo|gate|render-master|publish|metrics-ingest> [options]',
        );
      }
    } catch (err) {
      console.error('❌', err?.message || err);
      process.exit(1);
    }
  })();
}
