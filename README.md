<p align="center">
  <img src="assets/icon.svg" width="64" height="64" alt="X Creator Studio">
</p>

<h1 align="center">𝕏 Creator Studio · 90天手搓公开实验工作台</h1>

<p align="center">
  <strong>零依赖、100% 合规的本地 X（Twitter）长文日更与增长工作室</strong><br/>
  热点选题雷达 · 真机实测归档 · 四维去 AI 味 · 5:2 封面与表格转图 · X 长文富文本一键复制 · CSV 数据复盘 · 定制版每日互动圈
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?logo=node.js&logoColor=white" alt="Node.js 20+">
  <img src="https://img.shields.io/badge/Dependencies-0-10b981" alt="Zero Dependencies">
  <img src="https://img.shields.io/badge/X%20Compliance-Zero%20Scraping%20%2F%20Zero%20Login-f59e0b" alt="100% Compliant">
</p>

---

## 界面实拍

### Obsidian-Glass 本地总工作台（`http://127.0.0.1:4310`）
![X Creator Studio Workbench Live Preview](assets/workbench_v2_preview.png)

### 定制版「互动拉升器」导出成品（2000×2000 HD PNG）
<p align="center">
  <img src="assets/circle_demo.jpg" width="620" alt="Custom Interaction Circle 2000x2000 Export">
</p>

---

## 为什么做这个工具？

做 X（Twitter）长文日更时，创作者每天会被 7 件重复又割裂的杂活耗光精力：
1. 到处刷热点站找选题，却不知道哪个能真正落地实测；
2. 实测完产物乱七八糟，截图、日志、草稿和定稿散落各处；
3. AI 辅助写稿容易带满屏公版「AI 味」，改多了又掉进「二次 AI 味」；
4. X Article 编辑器（Draft.js）**直接粘 Markdown 不生效**、不支持表格、插图顺序全靠手翻；
5. 每次做 5:2 封面图，纯生图容易汉字错字、人物漂移、`Day N/90` 进度条不准；
6. 想做数据复盘，又不敢碰 Cookie 爬虫和自动脚本（极易限流/封号）；
7. 想要高互动率的「每日互动圈」图，第三方站样式千篇一律且没法追踪每日新面孔与排名变化。

**X Creator Studio** 用 **零第三方 npm 依赖（纯 Node.js 20+ 原生 API + 本地 Chrome Headless + 原生 HTML5 Canvas）** 把这 7 个环节打通成一套 **100% 本地运行、零封号风险** 的日更操作系统。

> 📖 **完整功能与架构深度报告**：请阅读 [docs/FEATURE_REPORT.md](docs/FEATURE_REPORT.md) ｜ 📝 **最新版本变更**：查看 [CHANGELOG.md](CHANGELOG.md)（当前 `v2.5.0`）

---

## 核心功能闭环

```mermaid
flowchart LR
    A["1. CSV 数据复盘<br/>(analyze-csv)"] --> B["2. 7路热点选题雷达<br/>(fetch-topics)"]
    B --> C["3. 每日标准归档<br/>(new-post)"]
    C --> D["4. 本地实测 + 证据库<br/>(02_lab & 03_assets)"]
    D --> E["5. 去 AI 味 + 个人口吻<br/>(de-ai + VOICE_PROFILE)"]
    E --> F["6. 封面叠字 & 表格转图<br/>(render-cover / tables)"]
    F --> G["7. X 长文富文本一键发布<br/>(Workbench / 07_bundle)"]
    G --> H["8. 每日互动圈拉升器<br/>(fetch-circle + 2000px PNG)"]
    H --> A
```

| 工作区 / 模块 | 核心能力 |
| --- | --- |
| **📝 长文发布台（Publish Studio）** | `ClipboardItem` 写入 `text/html` 富文本，粘进 X Article 直接保留 H1/H2、加粗、列表、引用、代码块与超链接；支持按插图位**分段复制**、3 版外层引流钩子（含 X 官方加权字数统计）、1 楼自评、次日切片短推、发布链接回填与一键打开 Finder 配图目录 |
| **🎯 定制版互动拉升器（Interaction Circle）** | 跨日自动刷新快照 `data/circle/YYYY-MM-DD.json`；本地头像代理缓存彻底避免 Canvas 跨域污染；**3 套主题**（`Cobalt Studio` / `Deep Space` / `Editorial Light`）；一键导出 **2000×2000 超清 PNG**；内置今日飙升榜、点击置顶、3 版互动文案生成、支持批量粘贴 `@handle` / NekoCircle 名单导入 |
| **📡 热点选题雷达 v4.0 + AI 选题简报** | 聚合 27 路公开一手源（含 X 对标爆款监控 `x-watchlist` 与 `x-trends`、GitHub Trending、HN/Show HN、HuggingFace、AIHOT 等），内置 **Horizon 模式 AI 选题编辑部**（`npm run topic-briefing`）：自动深挖 HN 网友评论、GitHub README 与 X 原文互动，按「可见成品 + 省赚落点」做 0–10 分筛选与每日简报归档 |
| **📊 账号数据复盘（离线 CSV + X 实时同步）** | 支持 **100% 离线解析** X Premium 官方 CSV，并新增免登录 **FxTwitter v2 实时指标同步**（`npm run sync-x-live`），一键拉取主页 X Article 与推文实时浏览/点赞/收藏/收藏点赞比并安全回填 `xUrl`（与 CSV 严格隔离不重复统计） |
| **🎨 封面与表格渲染器** | 基于母版或 AI 无字底图，通过本机 Chrome Headless 输出零错字、进度条像素级精准的 **2000×800（5:2）封面图**；自动将正文 Markdown 表格转成高清暗色 PNG 卡片图 |
| **🛡️ 质量与风格双轨规则库** | 集成开源 `de-ai-writing` 四维检测细则 + 可定制个人口吻档案 `VOICE_PROFILE.md` + 实测证据门禁 `article_blueprint.md` |

---

## 1 分钟快速启动

**环境要求**：Node.js `>= 20.0.0`（零 `npm install` 依赖！如需封面/表格 PNG 渲染需本机安装 Google Chrome）。

```bash
# 1. 克隆仓库
git clone https://github.com/Xiao0216/x-creator-studio.git
cd x-creator-studio

# 2. 启动本地总工作台（浏览器访问 http://127.0.0.1:4310）
npm run workbench
```

### 常用 CLI 命令

```bash
# 抓取最新 27 路热点选题并打分
npm run fetch-topics

# 生成 Horizon 模式每日 AI 选题简报（深挖 HN 评论 / GitHub / X 互动 + 0-10 分筛选）
npm run topic-briefing

# 免登录同步自己主页 X Article / 推文实时浏览、点赞与收藏，并安全回填 xUrl
npm run sync-x-live

# 初始化当日标准化目录 posts/YYYY-MM-DD_短选题名/
npm run new-post -- --title "短选题名" --category "ai-lab" --source "https://..."

# 生成 2000x800 (5:2) 封面图（自动叠加精确进度条与书法大标题）
npm run render-cover -- --post posts/YYYY-MM-DD_短选题名

# 将正文 Markdown 表格批量渲染为高清暗色 PNG 卡片图
npm run render-tables -- posts/YYYY-MM-DD_短选题名

# 打包独立可双击打开的富文本发布页 (07_publish_ready.html)
npm run build-bundle -- posts/YYYY-MM-DD_短选题名

# 解析 data/analytics/ 下官方 X Analytics CSV 生成复盘报告
npm run analyze-csv

# 手动刷新今日互动圈快照与本地头像缓存（工作台跨日也会自动触发）
npm run fetch-circle
```

---

## 仓库目录结构

```text
x-creator-studio/
├── AGENTS.md                 # AI Agent 日更协作标准作业手册（7 步闭环）
├── docs/
│   └── FEATURE_REPORT.md     # 完整功能与技术架构深度报告
├── assets/                   # 5:2 封面母版、UI 设计稿与效果预览图
├── rules/
│   ├── VOICE_PROFILE.md      # 个人表达风格与口癖档案（防二次 AI 味）
│   ├── de_ai_writing.md      # 四维去 AI 味检测规则（致谢 makarkee/de-ai-writing）
│   └── article_blueprint.md  # 长文爆款骨架与 Evidence Gate 实测铁律
├── scripts/
│   ├── lib/markdown.mjs      # 零依赖 Markdown → X Article 富文本转换与分段器
│   ├── fetch_topics.mjs      # 7 路热点选题抓取与人设打分引擎
│   ├── fetch_circle.mjs      # 每日互动圈快照、时间衰减打分与头像缓存引擎
│   ├── new_post.mjs          # 每日标准文件夹脚手架与 posts/index.json 台账维护
│   ├── analyze_csv.mjs       # X Analytics 官方 CSV 合规解析与归因分析器
│   ├── render_cover.mjs      # 2000×800 封面文字与精确进度条渲染器
│   ├── render_tables.mjs     # Markdown 表格转高清暗色 PNG 卡片渲染器
│   └── build_bundle.mjs      # 独立离线 07_publish_ready.html 发布包生成器
├── workbench/
│   ├── server.mjs            # 本地 HTTP 工作台服务与 CORS 安全头像代理
│   ├── index.html            # Obsidian-Glass 四大工作区语义骨架
│   ├── styles.css            # 视觉系统与安全网格响应式布局
│   ├── app.js                # 四大工作区交互与富文本剪贴板引擎
│   └── circle_canvas.js      # 高 DPI 互动圈 Canvas 渲染与 2000×2000 导出引擎
├── data/
│   ├── analytics/            # 放置官方导出的 X Analytics CSV（含 sample_template.csv）
│   ├── topics/               # 热点雷达缓存与人工灵感收集箱
│   └── circle/               # 互动圈关系库、每日快照、头像缓存与 PNG 导出
└── posts/
    ├── index.json            # 90 天系列总台账
    └── 2026-12-13_实测context-mode省上下文/  # 完整端到端实战案例（Day 3/90）
```

---

## 合规与隐私声明

- **严守 X 平台规则**：本项目**不包含**任何 Cookie 爬虫、模拟登录、自动点赞/转发/关注/回复脚本。
- **100% 本地优先**：所有文章草稿、实验日志、CSV 复盘数据、互动圈配置与头像缓存均保存在你自己的电脑磁盘，零遥测、零云端上传。

---

## 致谢与灵感来源

- 去 AI 味规则集致谢 [@waterkk0720](https://x.com/waterkk0720) 开源项目 [makarkee/de-ai-writing](https://github.com/makarkee/de-ai-writing)
- 热点导航生态致谢 [@xiping_ai](https://x.com/xiping_ai)
- 实测长文结构参考 [@waveking1314](https://x.com/waveking1314)
- 互动圈视觉灵感参考 [NekoCircle](https://circle.catsuki.cc)

---

## License

[MIT](LICENSE) © 2026 [Hush-Ai (@Jinshen0716)](https://x.com/Jinshen0716)
