# 更新日志 (Changelog)

本项目记录 **X Creator Studio（`@Jinshen0716` · 90 天手搓公开实验工作台）** 的主要功能演进与工程修复。

---

## [v2.5.1] - 2026-12-25

### 新增功能（`ego-browser` 后台草稿自动化工作流 · X Article + 抖音双端）
- **新增 `scripts/ego_workflow.mjs`（CLI：`npm run ego:status` / `ego:draft` / `ego:douyin-draft` / `ego:sync`）**
  - **四层分工与安全护栏**：明确只读拉取（FxTwitter v2）、本地生产（脚本流水线）、后台浏览器半自动（`ego-browser` 独立后台 Space 仅执行「存草稿」）与人工终审发布，严格禁止自动点击发布/发帖/点赞/评论。
  - **X Article 后台存草稿指令生成（`buildEgoDraftPrompt`）**：自动读取目标文章目录的封面图、内文配图与分段富文本，生成可直接交给 `ego-browser` 执行的后台存草稿指令（含 100 字标题校验与草稿自动保存确认）；发布后支持 `npm run ego:sync` 一键免登录同步线上指标并自动回填 `meta.json`。
  - **抖音创作者中心后台存草稿 + 4 条合规净化（`sanitizeForDouyin` & `buildDouyinEgoDraftPrompt`）**：
    - 自动剥离 `@Jinshen0716`、`@handle`、`𝕏`、`发推`/`推文`/`Day N/90` 等跨平台站外标识；清洗抖音敏感词与极限词（如 `赌约→挑战`、`印钞机→单人产品帝国`、`全网最→超实用` 等），严格限制标题 ≤30 字。
    - 同时支持 **待发视频归档模式（`--episode EP09`）**（自动绑定成片 `.mp4`、9:16 竖封面、16:9 横封面、`publish.json` 简介与话题标签）和 **X 帖子同步模式（`--post posts/<id>`）**（自动优先匹配 `*_douyin.mp4` 并对潜在站外水印给出提醒）。
    - 强制要求勾选 **「内容由 AI 生成」** 作品声明，并严格止步于 **「存草稿 / 保存草稿」**。
- **工作台前后端集成（`workbench/server.mjs`、`workbench/app.js`）**
  - 新增 `GET /api/ego/status`、`POST /api/ego/draft-prompt`、`POST /api/ego/douyin-draft-prompt` 接口。
  - 发布页 X Article 区新增 `ego-browser` 环境状态指示、一键复制后台存草稿指令与发布后自动同步回填按钮；抖音管线区新增「🤖 复制抖音 ego 后台存草稿指令」及各待发归档的一键存草稿指令按钮。
- **文档与测试**
  - 更新 `AGENTS.md` 四层自动化规范与步骤 7 / 8.5。
  - 新增 `tests/ego_workflow.test.mjs`（4 项单元测试，涵盖 X 草稿指令、抖音 4 条合规净化、EP09 归档解析与环境检测），全套 `npm test` **104/104 通过**。

---

## [v2.5.0] - 2026-12-24

### 新增功能（Topic Radar v4.0 + FxTwitter API v2 全量免登录升级）
- **Horizon 模式每日 AI 选题简报（`scripts/radar/briefing.mjs` · `npm run topic-briefing`）**
  - 新增三阶段选题深挖管线：① 自动并发拉取 **Hacker News Top 评论**、**GitHub 仓库星标与 README 摘要** 及 **X v2 完整正文与互动指标**（内置 `.cache/radar_enrich/` 6 小时缓存）；② 调用本机常驻 AI（`agy_warm.mjs`）按「**成品结果铁律 + 说人话省赚角度**」进行 0–10 分编辑部打分与分层（`必跟 / 值得写 / 素材 / 过滤劝退`），严格约束无真实评论时不编造网友讨论；③ 自动输出每日结构化简报至 `data/topics/briefings/YYYY-MM-DD.md` 与 `data/topics/briefing_latest.json`（AI 不可用时自动无缝降级为规则兜底引擎）。
  - 工作台后端新增 `GET /api/topics/briefing`、`POST /api/topics/briefing/generate`，前端「**找选题**」页顶部新增可折叠 **「🌅 AI 选题简报」** 面板与一键重新生成、定位详情按钮。
- **公共免登录 FxTwitter API v2 客户端（`scripts/lib/fxtwitter.mjs`）**
  - 统一使用自定义 `User-Agent: HushAI-Studio/2.0`（彻底杜绝浏览器 UA 拦截），支持单帖（`/2/status/{id}`）、完整万字 X Article 与引用长文提取、整条串文展开（`/2/thread/{id}`）、用户主页文章/推文分页拉取（`/2/profile/{handle}/articles|statuses`）及实时热搜（`/2/trends`）。
  - 内置 8s 超时、120ms 礼貌节流、内存+磁盘缓存（`.cache/fxtwitter_v2/`）及上游异常静默降级。
  - 同步升级 `scripts/audit_post.mjs`（`inspectReferenceUrl`）、`scripts/douyin_bridge.mjs` 与 `scripts/radar/engine.mjs`（手动投喂 X 链接优先走 v2 解析）及 `AGENTS.md` 只读合规规范。
- **自己主页 X 实时指标同步 + 自动回填 `xUrl`（`scripts/sync_x_live.mjs` · `npm run sync-x-live`）**
  - 无需每天手动导出 CSV，一键免登录拉取主页全部 X Article 与近期推文的实时 `views / likes / bookmarks / bookmarkLikeRatio`，安全回填未填的 `xUrl` / `xPostId`，并写入独立快照 `data/analytics/live_x_metrics.json`（与官方 CSV 复盘严格隔离，绝不重复计数）。
  - 同步升级 `scripts/sync_profile.mjs` 使用 `fetchProfileV2`；工作台新增 `GET /api/analytics/live`、`POST /api/analytics/sync-x-live` 及「数据复盘 → **同步 X 实时数据 (免登录)**」实时文章指标卡片。
- **选题雷达新增 X 实时对标监控（27 路信源）**
  - `scripts/radar/config.mjs` & `scripts/radar/sources.mjs` 新增 `x-watchlist`（自动追踪同行与高信号 AI/创作者对标账号 72h 内高播/高藏/长文爆款）与 `x-trends`（X 实时热搜）。
- **互动圈升级「同行最新动态」（`scripts/fetch_circle.mjs`）**
  - 改走 FxTwitter v2 直接发现真实回复/引用互动，并为 Top 活跃同行挂载最新原创帖 `latestPost`；工作台「**互动**」页同行卡片直接展示最新动态摘要与一键「**去写增量评论 ↗**」。

### 工程修复与测试
- **工作台端口冲突优雅处理（`workbench/server.mjs`）**：新增 `server.on('error')` 检测，当 `4310` 已被后台常驻工作台占用时，直接提示已运行地址并正常退出（`exit 0`），不再抛出未捕获 `EADDRINUSE` 崩溃堆栈。
- **自动化单元测试扩充至 100 项全绿**：新增 `tests/fxtwitter.test.mjs`（9 项离线单测）与 `tests/radar/briefing.test.mjs`（3 项离线单测），全套 `npm test` **100/100 通过**。
- **完善 `.gitignore`**：隔离 `.cache/`、`.popost/`、`__pycache__/`、大体积 3D/视频沙盒及动态简报/实时同步快照，保持开源仓库干净轻量。

---

## [v2.1.0 - v2.4.0] - 2026-12-15 ~ 2026-12-23

### 核心能力扩展
- **Topic Radar v3.0 实时多源选题引擎（`scripts/radar/`）**：扩展至 25+ 路中英文一手公开信源，支持跨源事件聚类、时间衰减、热度归一化、MMR 多样性重排、静音/屏蔽撤销与 SSE 实时推送。
- **自进化（RSI）与去 AI 味进化引擎（`scripts/rsi/`、`scripts/deai_rsi.mjs`、`scripts/reply_copilot.mjs`、`scripts/reply_rsi.mjs`）**：支持长文双门禁体检、K=3 钩子锦标赛、跨模型去 AI 味口癖检测、回复搭子生成与 Frozen Holdout Arena 回归测试。
- **多工作区与多模态交付扩展**：新增人物传记工作区（`scripts/bio_*.mjs`、`workbench/chronicles.js`）、IP 资产库面板（`workbench/ip_brand.js`）、神经内容流水线（`scripts/neural_pipeline.mjs`、`workbench/neural.js`）、Chrome 常驻桥接生图（`scripts/chrome_bridge_daemon.mjs`、`scripts/gemini_web_image.mjs`）与抖音视频流水线桥接（`scripts/douyin_bridge.mjs`）。
- **内容双铁律体系沉淀**：在 `rules/article_blueprint.md` 与 `rules/x_growth_playbook.md` 固化「成品结果铁律（Result-First Gate）」与「说人话铁律（Zero-Jargon Gate）」。

---

## [v2.0.0] - 2026-12-14

- 首次开源 **X Creator Studio v2.0**：零依赖 Obsidian-Glass 本地总工作台、7 路选题雷达、短帖发前体检、5:2 封面叠字与表格转 PNG、X Article 富文本分段复制发布台、离线 CSV 复盘与 2000×2000 定制版每日互动圈。
