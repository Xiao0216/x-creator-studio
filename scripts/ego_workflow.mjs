#!/usr/bin/env node
/**
 * ego-browser 后台存草稿 + 发布后自动收尾闭环工具（零依赖）
 *
 * 严格遵循 AGENTS.md 四层分工与安全底线：
 *  - 只生成「后台独立 Space 存草稿箱」指令，严禁自动点击发布；
 *  - 用户手动点发布后，运行 post-publish 自动免登录拉回新 X 链接回填 meta.json & index.json，
 *    并吐出 1 楼自评与次日一鱼多吃短帖，彻底省去手动复制链接。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractTables, parseFrontmatter } from './lib/markdown.mjs';
import { syncLiveXMetrics } from './sync_x_live.mjs';
import { loadGrowthState, saveGrowthState } from './growth_state.mjs';
import { checkDouyinStatus } from './douyin_bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function commandExists(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function checkEgoEnvironment() {
  const home = os.homedir();
  const appCandidates = [
    '/Applications/ego lite.app',
    '/Applications/Ego Lite.app',
    '/Applications/Ego.app',
    '/Applications/ego.app',
    path.join(home, 'Applications', 'ego lite.app'),
    path.join(home, 'Applications', 'Ego Lite.app'),
  ];
  let appPath = appCandidates.find((p) => fs.existsSync(p)) || '';
  if (!appPath && fs.existsSync('/Applications')) {
    try {
      const hit = fs.readdirSync('/Applications').find((n) => /^ego(\s*lite)?\.app$/i.test(n));
      if (hit) appPath = path.join('/Applications', hit);
    } catch {}
  }

  const skillCandidates = [
    path.join(home, '.agents', 'skills', 'ego-browser'),
    path.join(home, '.claude', 'skills', 'ego-browser'),
    path.join(home, '.codex', 'skills', 'ego-browser'),
    path.join(home, '.config', 'agents', 'skills', 'ego-browser'),
    path.join(ROOT, '.agents', 'skills', 'ego-browser'),
  ];
  const skillPath = skillCandidates.find((p) => fs.existsSync(p)) || '';
  const hasCuaDriver = commandExists('cua-driver');

  return {
    egoAppInstalled: Boolean(appPath),
    egoAppPath: appPath,
    egoSkillInstalled: Boolean(skillPath),
    egoSkillPath: skillPath,
    cuaDriverInstalled: hasCuaDriver,
    readyForBackgroundDraft: Boolean(appPath && skillPath),
    installSteps: [
      '1. 下载安装 ego lite 客户端：https://lite.ego.app/download（并建独立自动化 Profile 导入所需登录态）',
      '2. 一键安装 Agent Skill：npx skills add citrolabs/ego-lite',
      '3. （可选桌面客户端兜底）安装 cua-driver：/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"',
    ],
  };
}

function resolvePostDir(postArg) {
  if (!postArg) throw new Error('请指定文章目录或文章 ID（例如 posts/2026-12-23_实测Cinetic手搓产品发布片）');
  const direct = path.resolve(ROOT, postArg);
  if (fs.existsSync(path.join(direct, 'meta.json'))) return direct;
  const underPosts = path.join(ROOT, 'posts', path.basename(postArg));
  if (fs.existsSync(path.join(underPosts, 'meta.json'))) return underPosts;
  throw new Error(`找不到文章目录或 meta.json: ${postArg}`);
}

export function buildEgoDraftPrompt(postArg, { profileName = '', agent = 'auto' } = {}) {
  const postDir = resolvePostDir(postArg);
  const meta = JSON.parse(fs.readFileSync(path.join(postDir, 'meta.json'), 'utf8'));
  const mdPath = path.join(postDir, '06_final_article.md');
  const rawMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf8') : '';
  const { body } = parseFrontmatter(rawMd);
  const assetsDir = path.join(postDir, '03_assets');

  // Collect cover + ordered images/tables in exact article sequence
  const coverPath = path.join(assetsDir, '00_cover.png');
  const hasCover = fs.existsSync(coverPath);
  const orderedAssets = [];
  const seen = new Set();

  const imgRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
  let m;
  while ((m = imgRe.exec(body)) !== null) {
    const rel = m[2].trim();
    const abs = path.resolve(postDir, rel);
    if (!seen.has(abs) && fs.existsSync(abs)) {
      seen.add(abs);
      orderedAssets.push({ kind: 'image', alt: m[1].trim() || path.basename(abs), path: abs });
    }
  }
  const tables = extractTables(body);
  for (const tbl of tables) {
    const abs = path.join(assetsDir, tbl.filename);
    if (!seen.has(abs) && fs.existsSync(abs)) {
      seen.add(abs);
      orderedAssets.push({ kind: 'table', alt: `表格卡片 ${tbl.filename}`, path: abs });
    }
  }

  const skillCall = agent === 'codex' ? '$ego-browser' : 'ego-browser（如在 Codex 中运行请显式调用 $ego-browser）';
  const profileLine = profileName
    ? `使用名为【${profileName}】的独立自动化 Profile 新建一个后台 Space（不要动我当前正在浏览的窗口）。`
    : '先查看本机可用的 Profile 列表；优先使用专用的自动化 Profile 新建一个全新独立后台 Space（不要动我当前正在浏览的前台窗口，严禁碰网银/私密 Profile）。';

  const assetLines = orderedAssets.length
    ? orderedAssets.map((a, i) => `   ${i + 1}. [${a.kind === 'table' ? '表格图' : '正文配图'}] ${a.alt} -> ${a.path}`).join('\n')
    : '   （正文无额外插图）';

  const articleTitle = meta.articleTitle || meta.shortTitle || path.basename(postDir);
  const xArticlePrompt = [
    `请使用 ${skillCall} 执行本次 X 长文后台存草稿任务：`,
    `1. ${profileLine}`,
    `2. 打开 https://x.com/compose/articles ，点击「撰写 / Write」新建一篇空白长文草稿。`,
    `3. 将下面标题填入标题栏：`,
    `   ${articleTitle}`,
    hasCover ? `4. 上传 5:2 封面图并点击应用：\n   ${coverPath}` : `4. （当前无 00_cover.png 封面，跳过封面上传）`,
    `5. 读取本地定稿正文文件并按段落与小标题格式填入正文区（不要带开头重复的 H1 标题与 Markdown 图片占位源码）：`,
    `   ${mdPath}`,
    `6. 按正文对应位置依次上传以下配图与表格 PNG 卡片：`,
    assetLines,
    `7. 等待页面顶部出现「草稿 · 已保存 / Draft saved」后，截取草稿箱状态图向我汇报。`,
    `【严禁越界红线】全程仅在独立后台 Space 执行，绝不抢占我当前鼠标和窗口；严禁点击「发布 / Publish」按钮，只保存到草稿箱即可！`,
  ].join('\n');

  const teaser = Array.isArray(meta.teasers) && meta.teasers[0] ? meta.teasers[0] : '';
  const videoPath = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir)
        .filter((f) => f.endsWith('.mp4'))
        .map((f) => path.join(assetsDir, f))[0] || ''
    : '';

  const xTeaserDraftPrompt = teaser
    ? [
        `请使用 ${skillCall} 在同一后台独立 Space 中打开 https://x.com/compose/post ：`,
        `1. 填入以下无外链引流主推文案：`,
        `---`,
        teaser,
        `---`,
        videoPath ? `2. 附上实测成品视频：${videoPath}` : hasCover ? `2. 可选附上封面或首屏成品图：${orderedAssets[0]?.path || coverPath}` : `2. 确认无多余外链。`,
        `3. 关闭弹窗并选择「保存草稿 / Save draft」，严禁点击「发帖 / Post」！保存完成后截图汇报。`,
      ].join('\n')
    : '';

  return {
    postId: meta.id || path.basename(postDir),
    day: meta.day,
    articleTitle,
    mdPath,
    coverPath: hasCover ? coverPath : '',
    orderedAssets,
    videoPath,
    xArticlePrompt,
    xTeaserDraftPrompt,
    firstReply: meta.firstReply || meta.selfReply || '',
    nextDayClip: meta.nextDayClip || '',
    env: checkEgoEnvironment(),
  };
}

export function sanitizeForDouyin(input = '', { maxLen = 0 } = {}) {
  let text = String(input || '');
  const replacements = [];
  const rules = [
    [/Hush-?Ai\s*@Jinshen0716/gi, 'Hush-Ai', '移除站外引流 ID @Jinshen0716'],
    [/@Jinshen0716/gi, 'Hush-Ai', '移除站外引流 ID @Jinshen0716'],
    [/@([A-Za-z0-9_]{2,30})/g, '$1', '去除 @ 站外账号前缀'],
    [/𝕏\s*·?\s*90天手搓公开实验/g, 'Hush-Ai 90天公开实测', '替换海外平台符号 𝕏'],
    [/𝕏/g, '海外平台', '替换海外平台符号 𝕏'],
    [/X\s*顶流|X顶流/g, '海外极客', '清洗海外平台与极限词'],
    [/发推|短推|长推|推文/g, '发动态', '替换海外平台术语'],
    [/《X\s*的人物传》/g, '《极客人物传》', '替换为抖音合规栏目名'],
    [/Day\s*\d+\s*\/\s*90[：:\s]*/gi, '', '精简标题去掉连载前缀'],
    [/赌约/g, '挑战', '清洗抖音敏感词「赌约」'],
    [/印钞机/g, '单人产品帝国', '清洗抖音敏感词「印钞机」'],
    [/全网唯一/g, '少见实测', '清洗极限词「全网唯一」'],
    [/全网最/g, '超实用', '清洗极限词「全网最」'],
    [/业内第一|全网第一/g, '一线实测', '清洗极限词「第一」'],
  ];

  for (const [re, to, reason] of rules) {
    if (re.test(text)) {
      text = text.replace(re, to);
      replacements.push(reason);
    }
  }
  text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = maxLen > 0 && [...text].length > maxLen;
  if (truncated) {
    text = [...text].slice(0, maxLen).join('').replace(/[，。、；：:\s]+$/, '');
  }
  return {
    cleaned: text,
    replacements: [...new Set(replacements)],
    truncated,
  };
}

export function buildDouyinEgoDraftPrompt({
  postId = '',
  episode = '',
  mode = 'auto', // auto | video | image
  profileName = '',
  agent = 'auto',
} = {}) {
  const skillCall = agent === 'codex' ? '$ego-browser' : 'ego-browser（如在 Codex 中运行请显式调用 $ego-browser）';
  const profileLine = profileName
    ? `使用名为【${profileName}】的独立自动化 Profile 新建一个后台 Space（不要动我当前正在浏览的前台窗口）。`
    : '先查看本机可用的 Profile 列表；优先使用专用的自动化 Profile 新建一个全新独立后台 Space（不要动我当前正在浏览的前台窗口，严禁碰网银/私密 Profile）。';

  let sourceType = 'post';
  let rawTitle = '';
  let rawDesc = '';
  let tags = [];
  let videoPath = '';
  let coverVertical = '';
  let coverHorizontal = '';
  let imageFiles = [];
  let complianceWarnings = [];
  let resolvedId = episode || postId;

  // Source A: Pending Douyin archive by episode code (e.g. EP09, MV06)
  if (episode) {
    let dyStatus = null;
    try {
      dyStatus = checkDouyinStatus({ liveCookie: false });
    } catch {}
    const hit = (dyStatus?.pending || []).find(
      (p) => String(p.episode || '').toLowerCase() === String(episode).toLowerCase() || p.name === episode
    );
    if (hit) {
      sourceType = 'archive';
      resolvedId = hit.episode || hit.name;
      rawTitle = hit.title || hit.name;
      let pubJsonDesc = '';
      if (hit.dir) {
        try {
          const pj = JSON.parse(fs.readFileSync(path.join(hit.dir, 'publish.json'), 'utf8'));
          if (pj && typeof pj.description === 'string' && pj.description.trim()) {
            pubJsonDesc = pj.description.trim();
          }
        } catch {}
      }
      rawDesc = pubJsonDesc || hit.pinnedComment || hit.title || '';
      tags = Array.isArray(hit.tags) ? hit.tags : [];
      videoPath = hit.videoFile && fs.existsSync(hit.videoFile) ? hit.videoFile : '';
      coverVertical = hit.coverVertical && fs.existsSync(hit.coverVertical) ? hit.coverVertical : '';
      coverHorizontal = hit.coverHorizontal && fs.existsSync(hit.coverHorizontal) ? hit.coverHorizontal : '';
    }
  }

  // Source B: X post folder (fallback or explicit postId)
  if (sourceType === 'post' && postId) {
    const postDir = resolvePostDir(postId);
    const meta = JSON.parse(fs.readFileSync(path.join(postDir, 'meta.json'), 'utf8'));
    const assetsDir = path.join(postDir, '03_assets');
    resolvedId = meta.id || path.basename(postDir);
    rawTitle = meta.shortTitle || meta.articleTitle || resolvedId;
    rawDesc = (Array.isArray(meta.teasers) && meta.teasers[0]) || meta.articleTitle || '';
    tags = ['AI工具实测', '一人公司', '开源免费', '效率神器', '降本增效'];

    if (fs.existsSync(assetsDir)) {
      const files = fs.readdirSync(assetsDir);
      const douyinMp4 = files.find((f) => /_douyin\.mp4$/i.test(f));
      const anyMp4 = files.find((f) => /\.mp4$/i.test(f) && !/_x\.mp4$/i.test(f));
      const xMp4 = files.find((f) => /_x\.mp4$/i.test(f));
      if (douyinMp4) {
        videoPath = path.join(assetsDir, douyinMp4);
      } else if (anyMp4) {
        videoPath = path.join(assetsDir, anyMp4);
        complianceWarnings.push('该 MP4 非专用 *_douyin.mp4 合规版，存草稿后请人工确认画面无 @ 站外引流标识。');
      } else if (xMp4) {
        complianceWarnings.push('当前仅检测到 *_x.mp4（含 X 站外标识），已自动避开视频上传，建议切图文或先渲染抖音合规版。');
      }
      imageFiles = files
        .filter((f) => /^(0[1-9]_|table_).*\.(png|jpg|jpeg|webp)$/i.test(f))
        .sort()
        .slice(0, 6)
        .map((f) => path.join(assetsDir, f));
      if (imageFiles.length) {
        complianceWarnings.push('正文衍生配图若右下角带 @Jinshen0716 水印，上传图文前建议先清掉 @ 站外 ID 以防限流。');
      }
    }
  }

  if (!rawTitle) {
    throw new Error('请提供有效的 --episode（如 EP09）或 --post（文章目录/ID）');
  }

  const effectiveMode =
    mode === 'image' ? 'image' : mode === 'video' ? 'video' : videoPath ? 'video' : imageFiles.length ? 'image' : 'video';

  const titleSan = sanitizeForDouyin(rawTitle, { maxLen: 30 });
  const descSan = sanitizeForDouyin(rawDesc, { maxLen: 260 });
  const cleanTags = tags
    .map((t) => sanitizeForDouyin(String(t || '').replace(/^#/, '')).cleaned.replace(/\s+/g, ''))
    .filter(Boolean)
    .slice(0, 6);
  const tagLine = cleanTags.map((t) => `#${t}`).join(' ');

  const uploadUrl =
    effectiveMode === 'image'
      ? 'https://creator.douyin.com/creator-micro/content/upload?default-tab=3'
      : 'https://creator.douyin.com/creator-micro/content/upload';

  const mediaSteps =
    effectiveMode === 'image'
      ? [
          `2. 打开抖音创作者中心图文上传页：${uploadUrl}（进页后建议先通过 CDP Browser.setPermission 拒绝 geolocation 定位弹窗以防中断；若遇扫码登录弹窗，先 handOff 给我扫码，我扫完回「继续」你再接管）。`,
          `3. 按以下顺序批量上传图文配图（共 ${imageFiles.length} 张）：`,
          ...(imageFiles.length ? imageFiles.map((f, i) => `   ${i + 1}. ${f}`) : ['   （待补充图文素材路径）']),
        ]
      : [
          `2. 打开抖音创作者中心视频上传页：${uploadUrl}（进页后建议先通过 CDP Browser.setPermission 拒绝 geolocation 定位弹窗以防中断；若遇扫码登录弹窗，先 handOff 给我扫码，我扫完回「继续」你再接管）。`,
          videoPath ? `3. 上传成片视频文件（等待转码/上传完成）：\n   ${videoPath}` : '3. （未找到可用视频文件，请先完成渲染归档）',
          coverVertical || coverHorizontal
            ? `4. 上传合规双封面（严格居中不裁字）：\n` +
              (coverVertical ? `   - 竖屏 9:16 封面：${coverVertical}\n` : '') +
              (coverHorizontal ? `   - 横屏 16:9 封面：${coverHorizontal}` : '')
            : '4. 从视频关键帧或本地选择清晰无遮挡封面。',
        ];

  const douyinDraftPrompt = [
    `请使用 ${skillCall} 执行本次抖音创作者中心后台存草稿任务（${resolvedId} · ${effectiveMode === 'image' ? '图文模式' : '视频模式'}）：`,
    `1. ${profileLine}`,
    ...mediaSteps,
    `5. 填入已过抖音 4 条合规清洗的标题（严格 ≤30 字，无 @ 站外引流与极限词）：`,
    `   ${titleSan.cleaned}`,
    `6. 填入作品简介与话题标签：`,
    `   ${descSan.cleaned}`,
    tagLine ? `   ${tagLine}` : '',
    `7. 【强制合规项】在页面下方「自主声明 / 作品声明」中务必勾选「内容由 AI 生成」标识！`,
    `8. 点击页面底部的「存草稿 / 保存草稿」，等待出现「已存草稿」提示后截取草稿箱状态图向我汇报。`,
    `【严禁越界红线】全程仅在独立后台 Space 执行，绝不抢占我当前鼠标和窗口；严禁点击「发布」按钮，一律只存草稿箱等你人工确认排期！`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    id: resolvedId,
    sourceType,
    mode: effectiveMode,
    title: titleSan.cleaned,
    titleLen: [...titleSan.cleaned].length,
    description: descSan.cleaned,
    tags: cleanTags,
    videoPath,
    coverVertical,
    coverHorizontal,
    imageFiles,
    sanitizationLog: [...new Set([...titleSan.replacements, ...descSan.replacements])],
    complianceWarnings,
    douyinDraftPrompt,
    env: checkEgoEnvironment(),
  };
}

export async function runPostPublishCloseout({ handle = 'Jinshen0716', postId = '', force = true } = {}) {
  const syncRes = await syncLiveXMetrics({ handle, backfill: true, force });
  const backfilled = Array.isArray(syncRes.backfilledPosts) ? syncRes.backfilledPosts : [];

  // Identify the target post (explicit postId, or most recently backfilled post)
  let targetPost = null;
  if (postId) {
    try {
      const dir = resolvePostDir(postId);
      targetPost = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    } catch {}
  } else if (backfilled.length > 0) {
    try {
      const dir = resolvePostDir(backfilled[0].postId);
      targetPost = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    } catch {}
  }

  // Trigger golden-hour 60-minute reply reminder in growth state if newly published & not yet logged
  let goldenHourActivated = false;
  if (targetPost?.xPostId && targetPost?.xUrl) {
    try {
      const gs = loadGrowthState();
      if (gs.lastPublished?.xPostId !== targetPost.xPostId) {
        const nowIso = new Date().toISOString();
        const goldenEnd = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        const entry = {
          type: 'article',
          recordId: targetPost.id,
          xPostId: targetPost.xPostId,
          xUrl: targetPost.xUrl,
          title: targetPost.articleTitle || targetPost.shortTitle || targetPost.id,
          day: targetPost.day || 0,
          publishedAt: targetPost.publishedAt || nowIso,
          goldenHourEndAt: goldenEnd,
        };
        gs.lastPublishedAt = entry.publishedAt;
        gs.lastPublishedTitle = entry.title;
        gs.goldenHourEndAt = goldenEnd;
        gs.lastPublished = entry;
        gs.recentPublishes = [entry, ...(gs.recentPublishes || []).filter((x) => x.xPostId !== entry.xPostId)].slice(0, 20);
        saveGrowthState(gs);
        goldenHourActivated = true;
      }
    } catch {}
  }

  return {
    ok: true,
    syncedAt: syncRes.syncedAt,
    summary: syncRes.summary,
    backfilledPosts: backfilled,
    goldenHourActivated,
    targetPost: targetPost
      ? {
          id: targetPost.id,
          day: targetPost.day,
          articleTitle: targetPost.articleTitle,
          xUrl: targetPost.xUrl || '',
          xPostId: targetPost.xPostId || '',
          liveMetrics: targetPost.liveMetrics || null,
          firstReply: targetPost.firstReply || targetPost.selfReply || '',
          nextDayClip: targetPost.nextDayClip || '',
          selfQuotesCount: Array.isArray(targetPost.selfQuotes) ? targetPost.selfQuotes.length : 0,
        }
      : null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd = 'status', ...rest] = process.argv.slice(2);
  if (cmd === 'status') {
    const env = checkEgoEnvironment();
    console.log(JSON.stringify(env, null, 2));
  } else if (cmd === 'draft-prompt') {
    const postArg = rest.find((x) => !x.startsWith('--'));
    const profIdx = rest.indexOf('--profile');
    const profileName = profIdx >= 0 ? rest[profIdx + 1] || '' : '';
    const agentIdx = rest.indexOf('--agent');
    const agent = agentIdx >= 0 ? rest[agentIdx + 1] || 'auto' : 'auto';
    const res = buildEgoDraftPrompt(postArg, { profileName, agent });
    console.log('=== X ARTICLE 后台存草稿指令（直接发给 Agent / $ego-browser）===\n');
    console.log(res.xArticlePrompt);
    if (res.xTeaserDraftPrompt) {
      console.log('\n=== 配套无外链引流短帖存草稿指令 ===\n');
      console.log(res.xTeaserDraftPrompt);
    }
    if (!res.env.readyForBackgroundDraft) {
      console.log('\n⚠️  尚未检测到本机 ego lite 客户端或 ego-browser Skill，先完成 2 步安装：');
      res.env.installSteps.forEach((s) => console.log('  ' + s));
    }
  } else if (cmd === 'douyin-draft') {
    const epIdx = rest.indexOf('--episode');
    const episode = epIdx >= 0 ? rest[epIdx + 1] || '' : '';
    const postIdx = rest.indexOf('--post');
    const postId = postIdx >= 0 ? rest[postIdx + 1] || '' : '';
    const modeIdx = rest.indexOf('--mode');
    const mode = modeIdx >= 0 ? rest[modeIdx + 1] || 'auto' : 'auto';
    const profIdx = rest.indexOf('--profile');
    const profileName = profIdx >= 0 ? rest[profIdx + 1] || '' : '';
    const agentIdx = rest.indexOf('--agent');
    const agent = agentIdx >= 0 ? rest[agentIdx + 1] || 'auto' : 'auto';
    const res = buildDouyinEgoDraftPrompt({ postId, episode, mode, profileName, agent });
    console.log(`=== 抖音后台存草稿指令（${res.id} · ${res.mode} · 标题 ${res.titleLen}/30 字）===\n`);
    console.log(res.douyinDraftPrompt);
    if (res.sanitizationLog.length) {
      console.log('\n🧹 已自动执行的抖音合规清洗：' + res.sanitizationLog.join('；'));
    }
    if (res.complianceWarnings.length) {
      console.log('\n⚠️  人工复核提醒：\n' + res.complianceWarnings.map((w) => '  - ' + w).join('\n'));
    }
  } else if (cmd === 'post-publish') {
    const postIdx = rest.indexOf('--post');
    const postId = postIdx >= 0 ? rest[postIdx + 1] || '' : '';
    const res = await runPostPublishCloseout({ postId });
    console.log(
      `✅ 发布后自动收尾完成：实时拉取 ${res.summary?.articleCount || 0} 篇长文，本次新回填 ${res.backfilledPosts.length} 篇` +
        (res.goldenHourActivated ? '，已自动开启黄金 1 小时回评提醒！' : '。')
    );
    if (res.targetPost?.xUrl) {
      console.log(`🔗 链接: ${res.targetPost.xUrl}`);
      if (res.targetPost.firstReply) console.log(`\n💬 1 楼自评（可直接贴楼下）:\n${res.targetPost.firstReply}`);
      if (res.targetPost.nextDayClip) console.log(`\n🐟 次日一鱼多吃切片:\n${res.targetPost.nextDayClip}`);
    }
  } else {
    console.error('用法: node scripts/ego_workflow.mjs <status | draft-prompt <postDir> | post-publish [--post <id>]>');
    process.exit(1);
  }
}
