# 𝕏 Creator Studio · 完整功能与技术架构深度报告（v2.0）

> 项目仓库：[Xiao0216/x-creator-studio](https://github.com/Xiao0216/x-creator-studio)  
> 发起人：[Hush-Ai (@Jinshen0716)](https://x.com/Jinshen0716) · X 90天手搓公开实验  
> 报告生成日期：2026-12-14  
> 技术栈：Node.js 20+ 原生 ESM（**零第三方 npm 依赖**）· 本地 HTTP 服务 · 原生 HTML5 Canvas · Chrome Headless 渲染器

---

## 目录

1. [项目背景与核心设计哲学](#一项目背景与核心设计哲学)
2. [系统总体架构与数据流闭环](#二系统总体架构与数据流闭环)
3. [四大前端工作区深度功能拆解](#三四大前端工作区深度功能拆解)
   - [3.1 定制版互动拉升器（Interaction Circle）](#31-定制版互动拉升器interaction-circle)
   - [3.2 X 长文一键发布台（Publish Studio）](#32-x-长文一键发布台publish-studio)
   - [3.3 实时热点选题雷达（Topic Radar）](#33-实时热点选题雷达topic-radar)
   - [3.4 账号数据复盘与策略看板（Analytics）](#34-账号数据复盘与策略看板analytics)
4. [CLI 命令行工具链与视觉渲染引擎](#四cli-命令行工具链与视觉渲染引擎)
5. [后端 HTTP API 接口完整规范](#五后端-http-api-接口完整规范)
6. [内容质量防线：Evidence Gate + 双轨去 AI 味](#六内容质量防线evidence-gate--双轨去-ai-味)
7. [真实端到端实战复盘（Day 3 案例）](#七真实端到端实战复盘day-3-案例)
8. [安全合规边界与演进路线图](#八安全合规边界与演进路线图)

---

## 一、项目背景与核心设计哲学

**𝕏 Creator Studio** 诞生于「X 90 天手搓公开实验」，目标是为中文 X（Twitter）长文创作者和独立开发者打造一套**真正能每天稳定跑完、不封号、不卡壳、高审美的本地内容生产与增长工作台**。

整个系统的设计遵循 5 条硬核工程原则：

1. **零外部 npm 依赖（Zero-Dependency Core）**  
   所有后端脚本、Markdown 富文本解析器、CSV RFC-4180 解析器、HTTP 服务、前端工作台和 Canvas 绘图引擎，全部采用 Node.js 20+ 原生模块（`node:http`、`node:fs`、`node:path`、`node:child_process`、原生 `fetch`）与原生 Web API 实现。`git clone` 下来直接 `npm run workbench` 即可启动，彻底告别依赖地狱与安全供应链风险。
2. **100% 遵守 X 平台规则（Zero Ban Risk）**  
   坚决不碰主号 Cookie 爬虫、无头浏览器模拟登录后台、自动点赞/评论/关注脚本。账号数据全部通过 **X Premium 官方导出 CSV 离线解析**；互动圈数据基于公开信息与用户自主导入；头像通过本地代理缓存拉取。
3. **文件系统即状态机（Filesystem as State Machine）**  
   每一天的内容严格归档在 `posts/YYYY-MM-DD_短选题名/` 标准目录下，由 `meta.json` 承载结构化元数据、`posts/index.json` 维护 90 天总台账。任意工具（CLI、Web 工作台、AI Agent）都能无耦合协同读写，天然兼容 Git 版本管理。
4. **AI 创意 + 代码精准控制（Hybrid Precision）**  
   对需要创意的环节（底图氛围、初稿实测、互动文案）发挥 AI 优势；对绝不允许出错的环节（封面中文字形、`Day N/90` 进度条比例、Markdown 表格排版、X Article 富文本 HTML、2000×2000 互动圈坐标与导出）全部交给确定性代码渲染。
5. **只保留 2 个人工拍板点（Human-in-the-Loop）**  
   创作者每天只介入两处高价值决策：**① 从选题雷达 Top 3 拍板 1 个方向**；**② 终审成品并一键复制发布到 X**，中间繁琐的建目录、转表格图、叠封面字、拼富文本、算互动圈全部自动化完成。

---

## 二、系统总体架构与数据流闭环

```mermaid
flowchart TB
    subgraph UI["Obsidian-Glass 本地 Web 工作台 (http://127.0.0.1:4310)"]
        T1["🎯 互动拉升器<br/>circle_canvas.js"]
        T2["📝 长文发布台<br/>富文本/分段一键复制"]
        T3["📡 热点选题雷达<br/>7路信源+人工投喂"]
        T4["📊 CSV 数据复盘<br/>拖拽上传+策略归因"]
    end

    subgraph SRV["本地 Node HTTP 服务 (workbench/server.mjs)"]
        API1["/api/circle/* & /api/avatar"]
        API2["/api/posts/* & /api/render-assets"]
        API3["/api/topics/*"]
        API4["/api/analytics/*"]
    end

    subgraph CLI["CLI 核心引擎与渲染器 (scripts/)"]
        S1["fetch_circle.mjs<br/>时间衰减打分+每日Diff"]
        S2["fetch_topics.mjs<br/>7路并发抓取+人设评分"]
        S3["new_post.mjs & build_bundle.mjs<br/>脚手架+离线发布包"]
        S4["render_cover.mjs & render_tables.mjs<br/>Chrome Headless 高清PNG"]
        S5["analyze_csv.mjs<br/>RFC4180解析+书签率归因"]
        LIB["lib/markdown.mjs<br/>Draft.js兼容HTML转换"]
    end

    subgraph FS["本地持久化存储 (100% 离线私有)"]
        D1["data/circle/<br/>YYYY-MM-DD.json + avatars/ + exports/"]
        D2["posts/YYYY-MM-DD_短选题名/<br/>meta.json + 01~07全产物"]
        D3["data/topics/ & data/analytics/"]
        D4["rules/<br/>VOICE_PROFILE + de_ai + blueprint"]
    end

    UI <--> SRV
    SRV <--> CLI
    CLI <--> FS
```

### 标准化每日文件夹结构（`posts/YYYY-MM-DD_短选题名/`）

| 文件 / 目录 | 作用 | 上下游联动 |
| --- | --- | --- |
| `meta.json` | 唯一事实源：Day 编号、分类、钩子类型、封面文案、3 版引流推文、自评、切片短推、发布后 X 链接 | 联动封面渲染、发布台、CSV 归因与互动圈 |
| `01_topic_brief.md` | 选题来源、竞品盲区、差异化切入点与 Evidence Gate 检查清单 | 由 `new-post` 初始化 |
| `02_lab/` | 本地实测沙盒：测试脚本、原始终端日志、JSON 跑分数据 | Evidence Gate 强制证据源 |
| `03_assets/` | 视觉产物库：`00_cover.png`（2000×800）、`01_xxx.png...`、`table_01.png` | 工作台直接预览 & Finder 一键打开 |
| `04_draft_raw.md` | 基于 `02_lab/` 产出的原始初稿 | 去 AI 味扫描输入 |
| `05_deai_report.md` | 四维 AI 味诊断报告（原文摘录 + 病灶类型 + 改写方向 + 事实红线复核） | 质量追溯凭证 |
| `06_final_article.md` | 去 AI 味 + 对齐 `VOICE_PROFILE.md` 的最终定稿 | `build-bundle` 与工作台实时解析源 |
| `07_publish_ready.html` | **独立离线发布页**：无需启动服务，双击浏览器即可完成全部富文本一键复制 | 随时备用交付件 |

---

## 三、四大前端工作区深度功能拆解

前端采用 **Obsidian-Glass 工作室视觉体系**（由 Nano Banana 3 生成概念视觉稿，由 Claude Opus 5.5 与 Gemini 联合重构实现）：
- 基底色 `#07090F` 火山黑曜石画布 + 顶部钴蓝环境光晕 + `1px solid rgba(255,255,255,0.08)` 磨砂玻璃边框；
- **224px 左侧固定导航栏**（`长文发布台` / `热点选题雷达` / `账号数据复盘` / `互动拉升器`），窄屏自动折叠为单列/图标栏；
- **顶部悬浮命令栏**：展示真实头像、`@handle`、`Day N / 90` 实时进度条胶囊、`刷新今日互动圈` 按钮，以及**任意页面随时触发的全局「一键复制 X 长文」主 CTA**；
- 严格采用 `minmax(0, 1fr)` 与 `min-width: 0` 网格保护，彻底杜绝长代码段/宽表格撑爆页面的问题；通过 `localStorage` 自动记忆上次打开的工作区。

---

### 3.1 定制版互动拉升器（Interaction Circle）

面向 X 账号冷启动与日常活跃度拉升的核心差异化功能，**既提供超越通用工具的定制视觉，又解决每日追踪与文案闭环问题**。

#### 1. 每日自动更新与时间衰减打分引擎（`scripts/fetch_circle.mjs`）
- **跨日自动触发**：`GET /api/circle` 自动校验 `data/circle/latest.json` 日期，进入新的一天自动生成 `data/circle/YYYY-MM-DD.json` 快照，也可随时点击右上角「刷新今日互动圈」或运行 `npm run fetch-circle`。
- **多源融合（零登录合规）**：
  - 自动读取公开时间线提及、引用作者与 `posts/*/meta.json` 关联来源；
  - 支持在右侧工作区一键展开 **「导入/增补互动名单」**，直接粘贴 `@handle` 列表、X 通知页复制文本或 NekoCircle 导出名单（支持「合并加权」与「覆盖替换」两种模式），同时内置 `circle.catsuki.cc` 快捷入口。
- **亲密度与时间衰减公式**：
  $$\text{Score} = \left(8\cdot\text{Replies} + 7\cdot\text{Quotes} + 5\cdot\text{Mentions} + 1.5\cdot\text{Likes}\right) \times M_{\text{reciprocal}} \times e^{-0.033 \cdot \Delta d} + B_{\text{pin}}$$
  其中双向互动加权 $M_{\text{reciprocal}} = 1.35$，时间衰减半衰期约 21 天，手动置顶额外加权 $B_{\text{pin}} = 120$。
- **每日快照 Diff 引擎**：自动对比上一份历史快照，算出每位互动者的 **`rankDelta`（今日上升/下降名次）**、**`isNew`（今日新入榜面孔）** 与 **`streakDays`（连续上榜天数）**，实时驱动「今日飙升榜」。

#### 2. 高 DPI 互动圈 Canvas 引擎（`workbench/circle_canvas.js`）
- **3 套高颜值主题实时切换**：
  1. **`Cobalt Studio`（钴蓝轨道风）**：深蓝黑曜石径向光晕 + **金色内圈 Top 7 轨道** + 发光钴蓝外圈双轨道与星座连线，视觉风格与 5:2 封面 IP 一脉相承；
  2. **`Deep Space`（深空满屏星云风）**：基于确定性种子的星空背景（重绘不闪烁）+ NekoCircle 风格紧密同心圆排布，适合 50–300+ 人高密度展示；
  3. **`Editorial Light`（杂志极简浅色风）**：高级浅灰白海报底色 + 琥珀金/深海蓝轨道，适合清爽信息图风格。
- **零跨域污染的 2000×2000 超清 PNG 导出**：
  - 所有头像统一经本地后端 `/api/avatar?handle=...` 代理拉取并落盘缓存至 `data/circle/avatars/`（3 天有效期，内置美观渐变首字母 SVG 兜底），附带 `Access-Control-Allow-Origin: *` 与 `crossOrigin="anonymous"`，彻底解决浏览器 Canvas `Tainted canvas` 无法导出的老大难问题；
  - 导出时在离屏 `2000×2000` 画布自动烘焙品牌顶栏（`𝕏 · 90天手搓公开实验 · Day N/90` + 进度条）与底栏元数据（`@Jinshen0716 · YYYY-MM-DD · 内圈 Top 7 · 全圈 N 位`），一键触发**浏览器下载 + 后端归档至 `data/circle/exports/`**。
- **深度画布交互**：鼠标悬停任意头像弹出高清信息卡（显示排名、分数、涨跌、来源标签）；点击锁定节点可一键置顶内圈（`POST /api/circle/pin`）或直达对方 X 主页；`Shift + 点击` 快速切换置顶。

#### 3. 互动拉升文案生成器（带 X 官方加权字数统计）
- 自动提取当日内圈 Top 3 / Top 7 与飙升最快账号，生成 **3 套即发即用的高互动引流推文**（`数据复盘` / `内圈点名` / `90天实验`）；
- 内置 **X 官方加权字符计数器**（CJK 中日韩字符与 Emoji 计 2 权重，URL 统一计 23 权重，超过 280 自动标红提醒），一键复制发推。

---

### 3.2 X 长文一键发布台（Publish Studio）

直击 X Article 编辑器（Draft.js 底层）排版最痛的 4 个问题：

1. **真·富文本一键复制（Markdown → Draft.js 兼容 HTML）**
   - 自研零依赖转换器 `scripts/lib/markdown.mjs`，将 Markdown 精准转换为 X Article 原生识别的干净 HTML 标签（`#`/`##` → `<h1>`、`###` → `<h2>`、`<p>`、`<strong>`、`<em>`、`<ul>`/`<ol>`、`<a href>`、`<blockquote>`、`<pre><code>`）；
   - 复制时同时写入 `ClipboardItem({ 'text/html', 'text/plain' })`，并内置 `contentEditable` 选区 `execCommand('copy')` 兜底，确保无论在 `http://127.0.0.1` 还是直接双击 `file://` 打开 `07_publish_ready.html` 都能完美保留格式粘贴。
2. **按配图位自动分段复制模式**
   - X Article 无法随剪贴板一起粘贴本地图片。工具自动识别正文中的所有图片与表格位，支持一键切换「整篇预览 ↔ 按配图分段复制」，每段底部高亮提示 `👇 粘贴后拖入配图：01_xxx.png`，实现「粘一段、拖一张、30 秒排版完长文」。
3. **全套分发物料一站齐备**
   - **3 版外层引流主推钩子**（解决裸发文章链接冷启动点击率低的问题）；
   - **封面缩略图与配图就绪清单**（`✅ / ⏳` 实时检测 `03_assets/` 目录状态，支持一键调用 Finder 打开配图目录、一键重新渲染封面与表格图）；
   - **评论区 1 楼自评 + 次日切片二次引流短推**；
   - **发布后回填 X 链接**：填入刚发布的推文 URL，自动提取 `xPostId`、标记状态为 `published`、同步 `posts/index.json`，直接打通后续 CSV 数据归因。

---

### 3.3 实时热点选题雷达（Topic Radar）

- **7 路高信噪比公开一手源并发抓取**（`Promise.allSettled` 容错隔离，单路超时不影响全局）：
  1. **GitHub Trending（Daily）**：解析仓库名、简介、编程语言、今日新增 Star 数；
  2. **Hacker News Top & Show HN**：官方 Firebase JSON API，自动识别 `Show HN` 独立实测项目；
  3. **Hugging Face Daily Papers**：官方每日高赞论文 API；
  4. **V2EX Hot**：中文开发者实时热议；
  5. **Product Hunt Feed**：独立产品发布与增长趋势；
  6. **Simon Willison Blog Atom**：一线 AI 工程深度动态；
  7. **TechCrunch AI RSS**：海外 AI 行业一手资讯。
- **内容净化 + 三维人设打分模型（满分 100）**：
  - 内置 NSFW/垃圾词过滤规则；
  - 按 **可本地手搓实测度（40 分） + 热度指数（35 分，对数平滑） + 人设赛道契合度（25 分，覆盖 AI 实测 / 泛科技 / 独立增长）** 自动排序，并为每条选题生成定制化「差异化切入角度建议」。
- **半自动 X 生态补充通道**：右侧内置 `@xiping_ai` 推荐的 12 大热点站（AIHOT、今日热榜、NewsNow、BlueV、SoPilot、XHunt、推楼1号网、X榜单、xfeed、Google Trends、TikTok Creative Center、GitHub Trending）快捷入口 + **人工灵感投喂箱**（贴入任意链接即时加权入库），选中任意选题一键点击「选定并建目录」直接生成今日标准文件夹。

---

### 3.4 账号数据复盘与策略看板（Analytics）

- **100% 合规零风控**：支持直接将 X Premium 后台导出的官方 CSV 拖拽到工作台上传区，自动保存至 `data/analytics/` 并触发全量分析。
- **健壮的 RFC-4180 CSV 解析与去重**：支持中英文表头自适应映射、多行带引号推文文本、UTF-8 BOM 清理，以及跨时间段多次导出时的按 Post ID 去重（自动保留最新高曝光快照）。
- **直击 X 长文算法的 KPI 体系**：
  - 除总曝光、篇均曝光、平均互动率、新增关注外，重点突出 **千次曝光书签率（`Bookmarks / Impressions × 1000‰`）** 与 **千次曝光转粉率**；
  - 自动关联本地 `posts/*/meta.json`，输出 **赛道归因表现表** 与 **北京时间发布时段（早/午/晚间黄金/深夜）条形图**；
  - **自动诊断引擎**：自动识别「裸发文章链接无引流短推」「书签率低于 5‰」「表现最强赛道」「最佳发布时段」，生成可直接指导下一期选题和钩子调整的策略建议。

---

## 四、CLI 命令行工具链与视觉渲染引擎

| 命令 | 脚本路径 | 核心职责与底层机制 |
| --- | --- | --- |
| `npm run workbench` | `workbench/server.mjs` | 启动本地总工作台（默认 `127.0.0.1:4310`，支持 `PORT` 环境变量覆盖） |
| `npm run fetch-topics` | `scripts/fetch_topics.mjs` | 抓取 7 路公开信源，产出 `data/topics/latest.json` 与 `latest.md` |
| `npm run fetch-circle` | `scripts/fetch_circle.mjs` | 更新每日互动圈快照 `data/circle/YYYY-MM-DD.json` 并预热本地头像缓存 |
| `npm run new-post -- ...` | `scripts/new_post.mjs` | 创建 `posts/YYYY-MM-DD_短选题名/` 全套骨架并递增 `Day N/90` 更新 `posts/index.json` |
| `npm run render-cover -- --post ...` | `scripts/render_cover.mjs` | 调用本机 Chrome Headless 渲染精确 **2000×800（5:2）封面 PNG**：优先叠加在当日 AI 无字底图 `03_assets/00_cover_bg.png` 上；若无底图则自动回退母版 `assets/cover_master.jpg` 并用无缝钴蓝网格遮罩重绘左侧文字区，保证汉字零错字、进度条像素级精准 |
| `npm run render-tables -- ...` | `scripts/render_tables.mjs` | 自动扫描 `06_final_article.md` 中的所有 Markdown 表格，通过 Chrome Headless 以 2x DPI 渲染为高清暗色卡片图 `03_assets/table_01.png ...`，彻底解决 X Article 不支持表格的痛点 |
| `npm run build-bundle -- ...` | `scripts/build_bundle.mjs` | 编译生成自包含离线单文件 `07_publish_ready.html`，不依赖服务即可双击使用 |
| `npm run analyze-csv` | `scripts/analyze_csv.mjs` | 离线解析 `data/analytics/*.csv`，输出 `latest_report.json` 与 `latest_report.md` |

---

## 五、后端 HTTP API 接口完整规范

由 `workbench/server.mjs` 提供（纯原生 `node:http`，零框架开销）：

| Method & Endpoint | 功能说明 |
| --- | --- |
| `GET /` | 动态读取并返回工作台主页 `workbench/index.html` |
| `GET /static/*` | 静态托管 `workbench/` 下的 `styles.css`、`app.js`、`circle_canvas.js`（带路径穿越安全校验） |
| `GET /assets/*` & `GET /post-asset/:postId/*` | 安全托管项目公共素材与每日 `03_assets/` 配图 |
| `GET /api/avatar?handle=...` | **CORS 安全本地缓存头像代理**（自动抓取缓存至 `data/circle/avatars/`，失败返回定制渐变首字母 SVG） |
| `GET /api/posts` / `GET /api/posts/:id` | 获取 90 天帖子列表与单篇富文本转换结果、分段切片、配图清单 |
| `POST /api/posts` / `PATCH /api/posts/:id` | 创建每日目录 / 更新元数据（如回填 X 发布链接自动标记 `published`） |
| `POST /api/render-assets` | 一键串联执行 `renderCover` + `renderTablesForPost` + `buildPublishBundle` |
| `POST /api/open-assets` | 调用 macOS `open` 在 Finder 中直接打开当日 `03_assets/` 目录 |
| `GET /api/topics` / `POST /api/topics/refresh` / `POST /api/topics/manual` | 读取最新选题、实时全网抓包、人工灵感投喂入库 |
| `GET /api/analytics` / `POST /api/analytics/upload` | 获取 CSV 复盘报告 / 接收前端拖拽上传的官方 CSV 并实时重算 |
| `GET /api/circle` | 获取当日互动圈快照（若跨日尚未生成则自动刷新） |
| `POST /api/circle/refresh` | 强制重新拉取公开互动并重算当日快照 |
| `POST /api/circle/import` | 批量粘贴导入 `@handle` 列表（支持合并/替换与权重设置） |
| `POST /api/circle/pin` | 切换指定账号在内圈的置顶状态 |
| `POST /api/circle/save-png` | 将前端导出的 `2000×2000` Base64 PNG 归档保存至 `data/circle/exports/` |

---

## 六、内容质量防线：Evidence Gate + 双轨去 AI 味

这套工作台不只做「工具自动化」，更把高转化长文的**内容方法论**固化成了可执行的规则文件（`rules/`）：

1. **Evidence Gate 实测铁律（`rules/article_blueprint.md`）**  
   对标高转化硬核长文骨架：开头先给立场与收获清单 → 一图讲清底层机制 → 真实踩坑实录 → 从零复制粘贴级步骤 → 真实跑分对比表 → 坦诚交代局限性。正文引用的每一个字节、耗时、版本号和报错，必须能在 `02_lab/` 里找到原始日志或脚本出处。
2. **四维去 AI 味扫描（`rules/de_ai_writing.md`）**  
   完整集成开源 `makarkee/de-ai-writing`，覆盖四大维度：
   - 一、结构与逻辑腔（占位符逻辑句、翻案腔与虚空立靶、预告式开头、过度工整排比）；
   - 二、句法与翻译腔（超 15 字长定语、「当……时」「对于……来说」、书面冗余介动词）；
   - 三、措辞与用力过猛（重动词配抽象宾语、单字质感评价、用「本质上/归根结底」硬拔高）；
   - 四、语气与完美人设（光滑情绪跳步、导师爹味、完美端水与客服话术）。
3. **防「二次 AI 味」个人表达档案（`rules/VOICE_PROFILE.md`）**  
   将创作者真实的语言指纹（坦诚交底、克制使用括号内心 OS、真实翻车自嘲 + 工程务实底色）写成约束档案，并在改写红线中强制锁定：**严禁为了润色而改坏任何命令、参数、代码或实测指标**。

---

## 七、真实端到端实战复盘（Day 3 案例）

仓库内保留了完整的 Day 3 端到端实战样本目录：[posts/2026-12-13_实测context-mode省上下文/](/posts/2026-12-13_实测context-mode省上下文/)：

- **选题发现**：由 `npm run fetch-topics` 从 GitHub Trending 实时抓取并给出 **100 分最高推荐**（`mksglu/context-mode`）；
- **真机实测与踩坑**：在 `02_lab/` 实测暴露出 Node v20 `SyntaxError: styleText` 与 Node v23 `doctor` 硬拦截两大真实暗坑，升级 Node v24.24.0 后通过自写 MCP 客户端 `bench_mcp.mjs` 直连跑完 4 组公开数据集（1.04MB JSON → 209B 省 99.98%，216KB 日志 → 238B 省 99.89%，`ctx_stats` 实测拦截 96.6%）；
- **全套视觉交付**：生成 1 张 2000×800 5:2 封面图 + 4 张真实终端与架构对比图 + 1 张自动渲染的对比表高清卡片图；
- **去 AI 味与打包**：输出四维诊断报告 `05_deai_report.md` → 定稿 `06_final_article.md` → 独立离线发布页 `07_publish_ready.html`，全程在工作台一键复制即可发布。

---

## 八、安全合规边界与演进路线图

### 安全与开源卫生清单
- ✅ 仓库零硬编码密钥、零 Cookie、零私密 CSV（`.gitignore` 自动隔离个人分析 CSV、临时头像缓存、`02_lab/node_modules` 与沙盒目录）；
- ✅ 服务端所有静态文件与资源路由均做 `path.resolve` 前缀越权防护，防止目录穿越；
- ✅ 遵循 MIT 开源协议，支持任意创作者直接替换 `rules/VOICE_PROFILE.md`、`assets/cover_master.jpg` 与账号配置快速复刻。

### 后续迭代路线图（Roadmap）
- **v2.1（配置外置化）**：新增 `studio.config.json` 与工作台「设置」弹窗，让其他克隆仓库的创作者在界面里一键填写自己的 X Handle、系列名称、总天数和封面母版，无需改代码。
- **v2.2（多日数据趋势图）**：在 Analytics 面板与互动圈面板增加 7 天/30 天互动量、书签率与内圈变动折线趋势图。
- **v2.3（定时自动巡检）**：内置可选 macOS `launchd` / Cron 安装脚本，每天早上 8:30 自动静默跑完 `fetch-topics` + `fetch-circle`，创作者打开工作台直接拍板开干。
- **v3.0（多平台适配）**：在「长文发布台」一键复制区扩展「公众号富文本」「小红书图文卡片」「即刻短贴」多端格式导出。
