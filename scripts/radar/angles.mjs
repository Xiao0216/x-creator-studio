import { xWeightedLength, extractUrls } from '../lib/x_text.mjs';

const plans = {
  现象复刻: [
    '挑最难的一帧复刻，逐步记录素材、用时和峰值内存',
    '只复刻其中一帧，普通电脑先卡在哪一步？',
    '原作细节 → 同机重建过程 → 叠图找差异',
  ],
  新模型首测: [
    '用同一份中文材料对跑新旧模型，比较漏答、延迟和费用',
    '同一段中文，换模型能少改几遍？先看最容易漏掉的那句。',
    '圈出原文难点 → 两版同时生成 → 标出漏答和耗时',
  ],
  仓库中文首测: [
    '从空目录跑通最小示例，列出安装依赖、首个报错和可复用命令',
    '从空目录到第一次跑通，中文用户最容易卡在哪条命令？',
    '展示目标效果 → 录屏安装 → 对照首次运行结果',
  ],
  论文实测: [
    '挑论文中差距最大的一项指标，用公开样本复核基线与实验条件',
    '换一组公开样本，论文里最亮眼的数字还能保住多少？',
    '框选论文指标 → 切换测试样本 → 并排展示基线',
  ],
  跨平台信息差: [
    '对照原始发布记录与中文报道，查清开放范围、版本和使用门槛',
    '先看原始发布记录，哪些功能现在就能用？',
    '定格标题 → 放大原文限制 → 展示实际入口',
  ],
  传言证伪: [
    '把争议拆成可验证的问题，逐条对照原文、时间和反例',
    '这句话有原始出处吗？先从最早能找到的记录查起。',
    '亮出争议说法 → 回溯原文 → 对照已知与待核实项',
  ],
  增长复盘: [
    '拆出传播节点，用自己的后台数据比较曝光、收藏和转粉',
    '同样的曝光，换个开头会影响收藏吗？我想拿后台数据对照一次。',
    '展示两种开头 → 对齐统计时段 → 比较收藏率',
  ],
};

export function makeAngles(topic) {
  const { title, members, scores, reason, f, category } = topic;
  const kind = scores.guard
    ? '现象复刻'
    : /传言|辟谣|网传|质疑|rumou?r|\bfake\b/i.test(title)
      ? '传言证伪'
      : members.some((m) => m.repo)
        ? '仓库中文首测'
        : members.some((m) => m.sourceId === 'hf-papers')
          ? '论文实测'
          : category === 'growth'
            ? '增长复盘'
            : /模型|发布|上线|\bmodel\b/i.test(title) || members.some((m) => m.hfId)
              ? '新模型首测'
              : '跨平台信息差';
  const [detail, hook, scenes] = plans[kind];
  const subject =
    title
      .replace(/(?:https?:\/\/|www\.)[^\s，。！？]+/gi, '')
      .replace(/\b[\w-]+\.(?:com|cn|org|net|io|ai|dev|app|co|me|gg|news|today|fun)(?:\/\S*)?/gi, '')
      .trim() || '这条线索';
  const focus = [...subject].slice(0, 85).join('');
  const entityList = Array.isArray(topic.entities) ? topic.entities.filter(Boolean) : [];
  const lowerTitle = title.toLowerCase();
  const titleHasEntity = entityList.some((e) => lowerTitle.includes(e.toLowerCase()));
  const primaryEntity = entityList.find((e) => !lowerTitle.includes(e.toLowerCase())) || entityList[0] || '';
  const signal =
    topic.metricLabel && /stars|votes|阅读|回复|points/.test(topic.metricLabel) ? '（' + topic.metricLabel + '）' : '';
  const article =
    '「' +
    title +
    '」' +
    signal +
    (primaryEntity && !titleHasEntity ? '围绕 ' + primaryEntity + '，' : '') +
    detail;
  let short = '「' + focus + '」' + hook;
  if (extractUrls(short).length || xWeightedLength(short) > 280) short = hook;
  const evidence = [
    topic.source,
    topic.metricLabel !== topic.source && topic.metricLabel,
    f >= 2 && f + ' 源共振',
    scores.rankGain >= 5 && '上升 ' + scores.rankGain + ' 位',
    reason,
  ];
  return {
    archetype: kind,
    angles: { article, short, douyin: focus + '｜' + scenes },
    angleSuggestion: article,
    whyNow: evidence.filter(Boolean).join(' · '),
  };
}
