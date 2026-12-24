#!/usr/bin/env node
/**
 * 「X 的人物传」单主源 Evidence Gate 强校验器 (零依赖)
 * 用法: node scripts/bio_validate.mjs chronicles/shadcn
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProseHiddenTics } from './deai_rsi.mjs';
import { auditLongArticle } from './rsi/inner_loop.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/**
 * Single source of truth for 「X 的人物传」 Evidence Gate validation
 * (shared by CLI `npm run bio:validate` and `scripts/bio_engine.mjs`).
 */
export function validateChronicleData(data, dir = '', { withProse = true } = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];

  const pushCheck = (id, label, ok, detail = '', isWarn = false) => {
    checks.push({ id, label, ok, detail, level: ok ? 'pass' : isWarn ? 'warn' : 'fail' });
    if (!ok) {
      if (isWarn) warnings.push(detail || label);
      else errors.push(detail || label);
    }
  };

  const raw = JSON.stringify(data || {});
  const hasPlaceholder = /<UNVERIFIED|<VERIFY/i.test(raw);
  pushCheck(
    'placeholder',
    '零未核验占位符',
    !hasPlaceholder,
    hasPlaceholder ? '存在 <UNVERIFIED / <VERIFY 占位符，Evidence Gate 禁止放行' : '无占位符'
  );

  const handle = data?.meta?.handle || '';
  const handleOk = Boolean(handle && /^[a-zA-Z0-9_]+$/.test(handle));
  pushCheck(
    'handle',
    '标准 Handle 与路由',
    handleOk && data?.meta?.route === `/c/${handle}`,
    handleOk ? `/c/${handle}` : 'handle 或 route 不规范'
  );

  const issueOk = /^No\.\d{3}$/.test(data?.meta?.issueNo || '');
  pushCheck('issueNo', '期号规范 (No.001)', issueOk, data?.meta?.issueNo || '缺少 No.XXX');

  const joinedOk = /^\d{4}-\d{2}$/.test(data?.identity?.joinedX?.yearMonth || '');
  pushCheck('joinedX', '入驻 X 时间 (YYYY-MM)', joinedOk, data?.identity?.joinedX?.yearMonth || '缺少入驻年月');

  const avatarRel = data?.identity?.avatar || './assets/avatar.jpg';
  const avatarExists = dir ? fs.existsSync(path.resolve(dir, avatarRel)) : false;
  pushCheck('avatar', '本地固化头像', avatarExists, avatarExists ? avatarRel : '缺少本地头像（禁止外链防失效）');

  const tl = Array.isArray(data?.timeline) ? data.timeline : [];
  const tlUrlsOk = tl.length >= 3 && tl.every((n) => /^https:\/\//.test(n?.evidenceUrl || ''));
  pushCheck('timeline', '时间线 ≥3 节点且均带一手链接', tlUrlsOk, `当前 ${tl.length} 个节点`);

  const vp = Array.isArray(data?.viralPosts) ? data.viralPosts : [];
  const handleRe = handleOk ? new RegExp(`^https://x\\.com/${handle}/status/\\d+$`, 'i') : /^$/;
  const vpOk =
    vp.length >= 3 &&
    vp.every((p) => handleRe.test(p?.url || '') && Boolean(p?.excerptOriginal) && Boolean(p?.formulaZh));
  pushCheck('viralPosts', '核验爆帖 ≥3 条（含原链与公式）', vpOk, `当前 ${vp.length} 条爆帖`);

  const cover = data?.cover || {};
  const mainChars = Array.from(cover.mainTitle || '');
  const mainOk = mainChars.length >= 4 && mainChars.length <= 6 && /^[\u4e00-\u9fa5]+$/.test(cover.mainTitle || '');
  pushCheck('coverTitle', '封面书法主标 (4–6 纯汉字)', mainOk, `"${cover.mainTitle || ''}" (${mainChars.length}字)`);

  const subChars = Array.from(cover.subZh || '');
  const subOk = subChars.length > 0 && subChars.length <= 24;
  pushCheck('coverSub', '封面中文单行副标 (≤24字)', subOk, `${subChars.length} / 24 字`);

  const authorOk = /hushai/i.test(cover.author || '') && /hushai/i.test(cover.footerEn || '');
  pushCheck('coverAuthor', '全图 HushAI 作者署名', authorOk, authorOk ? '已包含 HushAI' : 'author / footerEn 缺少 HushAI');

  const stealsCount = (data?.hushaiLens?.threeStealsZh || []).length;
  pushCheck('steals', 'HushAI 明日可抄 3 招', stealsCount === 3, `当前 ${stealsCount} 条`, true);

  // Optional betCriteria / betOutcome objective verification schema check
  const bc = data?.meta?.betCriteria;
  if (bc !== undefined) {
    const bcOk =
      Boolean(bc && typeof bc === 'object') &&
      typeof bc.metric === 'string' &&
      bc.metric.length > 0 &&
      Number.isFinite(Number(bc.threshold));
    pushCheck('betCriteria', '客观对赌验收标准 (betCriteria)', bcOk, bcOk ? `${bc.metric} >= ${bc.threshold}` : 'betCriteria 需含 metric 与数值 threshold');
  }
  const bo = data?.meta?.betOutcome;
  if (bo !== undefined) {
    const boOk = Boolean(bo && typeof bo === 'object') && ['hit', 'miss', 'pending'].includes(bo.status);
    pushCheck('betOutcome', '对赌结果回填 (betOutcome)', boOk, boOk ? `${bo.status} (csv=${Boolean(bo.verifiedByCsv)})` : 'betOutcome.status 必须是 hit/miss/pending');
  }

  // Optional prose De-AI & Evidence Gate on article_final.md
  let proseAudit = null;
  let hiddenTics = null;
  if (withProse && dir) {
    const articlePath = path.join(dir, 'article_final.md');
    if (fs.existsSync(articlePath)) {
      const md = fs.readFileSync(articlePath, 'utf8');
      proseAudit = auditLongArticle(md, { mode: 'chronicle', assetsDir: 'assets', postDir: dir });
      hiddenTics = scanProseHiddenTics(md);
      const hardBlockers = (proseAudit.blockers || []).filter((b) => !/缺少 5:2 封面图/.test(b));
      pushCheck(
        'proseGate',
        '长文去 AI 味与隐私/证据门禁',
        hardBlockers.length === 0,
        hardBlockers.length === 0
          ? `总分 ${proseAudit.score}/100 (deAi=${proseAudit.subScores.deAi}, hiddenTicsScore=${hiddenTics.score})`
          : hardBlockers.join('；')
      );
      if (!hiddenTics.clean || hiddenTics.repeatedWatchlist.length > 0) {
        const ticSummary = [
          ...hiddenTics.firstGen,
          ...hiddenTics.secondGen,
          ...hiddenTics.repeatedWatchlist.map((w) => `${w.phrase}×${w.count}`),
        ].slice(0, 6);
        pushCheck(
          'proseHiddenTics',
          '二代隐蔽口癖复检',
          false,
          `长文检测到可优化口癖/套话：${ticSummary.join('、')}`,
          true
        );
      }
    }
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    checks,
    proseAudit: proseAudit ? { score: proseAudit.score, grade: proseAudit.grade, subScores: proseAudit.subScores, blockers: proseAudit.blockers } : null,
    hiddenTics,
  };
}

export function validateProfile(dirArg) {
  const dir = path.resolve(ROOT, dirArg || 'chronicles/shadcn');
  const profilePath = path.join(dir, 'profile.json');

  if (!fs.existsSync(profilePath)) {
    console.error(`❌ 未找到 profile.json: ${profilePath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(profilePath, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    console.error(`❌ profile.json 解析失败: ${err.message}`);
    process.exit(1);
  }

  const gate = validateChronicleData(data, dir);
  const handle = data.meta?.handle || path.basename(dir);
  const timeline = data.timeline || [];
  const viralPosts = data.viralPosts || [];
  const cover = data.cover || {};
  const mainTitleChars = Array.from(cover.mainTitle || '');
  const subZhLen = Array.from(cover.subZh || '').length;

  console.log(`\n🔎 「X 的人物传」Evidence Gate 校验报告 · ${data.meta?.issueNo} @${handle}`);
  console.log(`   文件: ${path.relative(ROOT, profilePath)}`);
  console.log(`   时间线节点: ${timeline.length} 条 | 核验爆帖: ${viralPosts.length} 条 | 封面主标: "${cover.mainTitle}" (${mainTitleChars.length}字) | 副标: ${subZhLen}字`);

  if (gate.warnings.length) {
    console.log('\n⚠️ 提醒:');
    gate.warnings.forEach((w) => console.log(`   - ${w}`));
  }

  if (!gate.passed) {
    console.error('\n❌ Evidence Gate 未通过:');
    gate.errors.forEach((e) => console.error(`   - ${e}`));
    process.exit(1);
  }

  console.log('\n✅ Evidence Gate 全部通过！可以安全构建 HTML、封面与发布包。\n');
  return gate;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  validateProfile(process.argv[2]);
}
