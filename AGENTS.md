# X 90天手搓公开实验 · 日更流水线操作手册（AGENTS.md）

本项目是 `@Jinshen0716`（Hush-Ai）的 X 长文日更生产系统，严守 X 平台规则（**禁止爬虫模拟登录、禁止自动互动/刷量**）。

## 永久核心铁律（双门禁 · 任何人工写作与定时任务严禁违背）

1. **成品结果铁律（Result-First Gate）**
   - 任何工具/项目「实测」，**必须亲手产出普通人肉眼可见、可播放或可体验的真实成品结果**（例如：做视频工具必须真跑出可播放成片 `.mp4` 与实拍关键帧；做网站/接单工具必须真做出成品页或真实样单；有账号/投放数据时必须晒真实涨粉/播放/变现数据；未投放前严禁造假成绩，如实交付亲手跑通的真实样片/成品并预告后续跟踪）。
   - **绝对禁止**只跑个本地启动耗时、列个接口参数、画个理论表格就叫「实测」！拿不出真实成品结果的选题一律不准过关。
   - **严禁降级伪造与付费 API 盲区**：绝对禁止拿「静态图放大缩小（Ken Burns）」冒充 AI 动态视频或 AI 漫剧！凡是需要本机未配置的付费 API Key / 外部登录态才能跑出真成品的选题（如付费视频生成模型），无人值守或无 Key 时一律直接跳过，**只选本机 0 付费 Key 即可 100% 真实跑出拿得出手硬成品的项目**。
2. **说人话铁律（Zero-Jargon Plain Chinese Gate）**
   - X 中文区面向的是想搞钱、想抄作业的普通创作者与一人公司老板，不是源码评审会。
   - **正文与引流短推严禁堆砌程序员黑话**：禁止在正文与所有短推里显摆 `vite build 耗时`、`毫秒冷启动`、`commit hash`、`stdio 握手`、`MCP 协议细节`、`BYOK`/`RPM`/`Ref2V`/`DAG`/`JSON` 等未翻译缩写与底层术语（一律改用普通人秒懂的大白话，如「画面接口费用」「按量充值」「角色锁功能」）。
   - **开头 3 行铁律**：每篇文章开头 3 行内必须说清 3 件事——**① 我用它真做出了什么成品、② 这成品能帮普通人省多少钱/赚多少钱、③ 普通人几步能照抄**。技术命令只放在文末独立代码块，正文全用大白话。
3. **免登录读取 X 帖子 / X Article / 串文规范（FxTwitter v2 只读通道）**
   - 遇到 X 帖子、X Article 或串文（Thread）链接时，**优先调用 `scripts/lib/fxtwitter.mjs`**（或直接用自定义 UA `HushAI-Studio/2.0` 请求 `https://api.fxtwitter.com/2/status/<ID>`、`.../2/thread/<ID>`、`.../2/profile/<handle>` 等公开只读接口），**不启动浏览器、不模拟登录、严禁使用 `Mozilla/5.0` UA**（会被上游拦截）。
   - 该通道仅限零登录公开只读获取正文、长文与公开互动数据，严禁用于任何自动互动或登录态抓取。
4. **电脑与浏览器自动化四层分工规则 & 多账号隔离底线（借鉴 ego lite 实践）**
   - **第 1 层（命令行 / 本地脚本 / 官方 CLI / 公开只读接口优先）**：凡是 `npm run fetch-topics`、`npm run topic-briefing`、`npm run sync-x-live`、`scripts/lib/fxtwitter.mjs` 等命令行能搞定的，**严禁打开浏览器或桌面界面**。
   - **第 2 层（公开网页与登录态后台分离）**：查公开网页或调试 `http://127.0.0.1:4310` 用 Agent 内置浏览器即可；凡涉及**登录态网页后台操作**（X 长文存草稿箱、B 站/抖音/小红书/公众号存草稿、Flow/Gemini 网页端），优先调用 **`ego-browser` 在独立后台 Space 执行**（不抢鼠标与前台窗口；通过独立 Profile 把「自动化干活号」与「网银/密码管理器等私密号」物理隔离；在 Codex 中显式使用 `$ego-browser` 避免误触桌面点击）。
   - **第 3 层（本地桌面客户端兜底）**：仅当任务涉及浏览器以外的桌面客户端或系统操作时，再调用后台桌面驱动 `cua-driver`。
   - **第 4 层（视觉点击最后手段）**：仅当桌面驱动读不到自绘界面时，才允许退回视觉截图坐标点击。
   - **不可逆操作永久刹车线**：凡涉及点击「发布」、外发消息/评论、修改权限、删除文件、转账付款等不可逆动作，**一律只存草稿箱并暂停等待人工确认**；人工确认点发布后，只需说「发布了」或执行 `npm run post-publish`，自动拉回新 X 链接回填 `meta.json` 并输出 1 楼自评与一鱼多吃短帖。

## 每日标准流水线（7 步闭环）

1. **数据复盘（有新 CSV 时）**
   - 将 X Premium 后台官方导出的 CSV 放入 `data/analytics/`。
   - 运行：`npm run analyze-csv`
   - 产出：`data/analytics/latest_report.md` 与 `data/analytics/latest_report.json`（自动关联 `posts/*/meta.json` 做归因）。

2. **热点选题抓取与筛选（永久铁律：X 搞钱 / 跑通变现优先）**
   - 运行：`npm run fetch-topics`
   - 自动抓取 AI、开源、泛科技与独立创作者变现方向的一手公开信源，结合账号权重打分输出 `data/topics/latest.json` 与 `data/topics/latest.md`（Top 候选 + `@xiping_ai` 12 站快捷入口）。
   - **选题硬标准（含成品结果门禁）**：优先挑选**「能赚钱 / 降本套利 / 一人公司可抄作业跑通变现」**的 AI 开源项目与工作流（如 AI 漫剧/出海短剧批量生产、AI 电商 UGC 接单、信息差工具站变现、1/10 成本平替高价 SaaS 等），每一篇必须本机真实跑通、**亲手产出普通人肉眼可见/可播放/可体验的真实成品结果**，并算清「真实单次成本、返工损耗、竞品定价与回本/盈利路径」（**拿不出真实成品结果的选题一律不准过关**；严禁只测本地启动耗时/列接口参数/画理论表格的伪实测，严禁纯极客跑分自嗨，亦严禁虚假暴富截图与灰产红线）。
   - **人工拍板点 1**：向用户呈现 Top 3 搞钱变现向候选选题与算账角度，用户选定 1 个后再初始化当日目录。

3. **初始化当日文件夹**
   - 运行：`npm run new-post -- --title "短选题名" --day 3 --category "ai-lab" --source "https://..."`
   - 自动创建 `posts/YYYY-MM-DD_短选题名/` 标准结构并更新 `posts/index.json`。

4. **真实动手实测与成品交付（严格遵守 `成品结果铁律` + `说人话铁律` + `rules/article_blueprint.md`）**
   - 在当日 `02_lab/` 目录实际搭建并运行测试，留存真实脚本、命令输出与踩坑日志，**并必须亲手产出普通人肉眼可见、可播放或可体验的真实成品**（如可播放 `.mp4` 成片与关键帧拼图、成品页截图、真实样单或真实投放数据；严禁只测启动耗时、列接口参数或画理论表格冒充实测）。
   - 关键成品与实操步骤截真实图存入 `03_assets/01_xxx.png ...`（严格遵守 Evidence Gate，严禁编造数据与假涨粉截图）。
   - 写出初稿 `04_draft_raw.md`：**开头 3 行内必须说清做出了什么成品、能帮普通人省/赚多少钱、普通人几步能照抄**；正文全程说人话（严禁堆砌 `vite build 耗时`/`毫秒冷启动`/`commit hash`/`stdio 握手`/`MCP 协议细节`/`BYOK`/`RPM`/`Ref2V`/`DAG`/`JSON` 等黑话），技术命令统一沉底至文末独立代码块。

5. **去 AI 味 + 说人话复检 + 对齐个人口吻（遵循 `rules/de_ai_writing.md` + `rules/VOICE_PROFILE.md` + `scripts/deai_rsi.mjs`）**
   - 先做四维 AI 味扫描并写入 `05_deai_report.md`。
   - 再结合 `@Jinshen0716` 个人口吻档案改写定稿到 `06_final_article.md`（严禁改坏文末代码块命令、实测指标与成品事实）。
   - **说人话黑话复检 + 二代隐蔽口癖与标点复检**：确认 `06_final_article.md`（非代码块正文）与 `meta.json` 全部短推 **0 程序员黑话 / 0 未翻译底层缩写**，且开头 3 行讲清成品/省赚账/抄作业步数；同时参照 `scripts/deai_rsi.mjs` 的一代/二代正则与高频口癖观察表（清除 `——`、正文/列表多余 `；`、`不过/而且/其实/反而`、`确实香/确实/顺手/拉满/纯纯/这波` 等隐蔽 AI 口癖）复检至 0 命中，并跑 `node scripts/audit_post.mjs` 确认去 AI 味 100/100。
   - 若正文含 Markdown 表格（表格内容必须全大白话），运行 `npm run render-tables -- posts/YYYY-MM-DD_短选题名` 自动转高清 PNG 卡片图。

6. **封面图与全套配图统一规范（永久生效 · 1:1 母版对齐 + 全图 `Hush-Ai` 署名 + 官方 IP 资产库 `assets/ip_hushai/`）**
   - **官方品牌与 IP 资产库锁定**：全平台统一展示品牌名为 **`Hush-Ai`**（工作台本地应用名为 **`HushAI Studio`**；`HushAI` / `HUSHAI` 仅作为历史兼容别名与封面底部全大写元信息栏保留），官方蓝眼奶油白猫搭档名为 **`小亿`**（`XiaoYi`）；完整视觉规范、21 组透明精灵、双版 SVG Logo/图标与社媒套件统一归档于 `assets/ip_hushai/`（详见 `assets/ip_hushai/BRAND_BIBLE.md`，并可在 `HushAI Studio` 侧边栏「`IP 资产库`」直接调用）。
   - **母版锁定**：始终以 `assets/cover_master.jpg`（2000×800，5:2，含 `Hush-Ai` 与 `小亿`）为视觉与排版母版；已内置本地开源毛笔字体 `assets/fonts/MaShanZheng-Regular.ttf`（中文粗毛笔大标题）与 `assets/fonts/CaveatBrush-Regular.ttf`（`Day N/90` 笔刷体）。
   - **封面文案 5 层结构铁律**（严格 1:1 复刻母版节奏）：
     1. 顶部品牌栏：`𝕏 · 90天手搓公开实验` + **`Hush-Ai`** 作者胶囊；
     2. 进度行：超大毛笔 `Day N/90` + 发光圆点精确比例进度条 + `0N / 90`；
     3. 书法大标题（`cover.mainTitle`）：**必须为 4–6 个纯中文有力短词**（如 `深挖核弹能力` / `网页直出视频`，**禁止塞进细长英文单词破坏书法块面感**）；经 Gemini 网页版改字时，**必须显式要求主标题与上方 `Day N/90` 及母版原大字保持完全同一支干笔毛笔、同款手写行草飞白与微斜手写律动，严禁生成呆板规整的电脑印刷字体**；
     4. 紧贴大标题下方的缩进英文小标（`cover.subEn`）：**3–4 个全大写英文短词**（如 `HYPERFRAMES DEEP DIVE`）；
     5. 底部双行单排：`cover.subZh` **严格单行不换行**（≤24 字，如 `别只听吹捧了 · 真做出成片，算清成本与接单账`） + `cover.footerEn` 强制含作者署名 **`HUSHAI | LOCAL WORKBENCH BENCHMARK | DAY N OF 90`**（全大写元信息栏保留 `HUSHAI` 别名，底部作者展示署名统一为 **`Hush-Ai @Jinshen0716`**）。
   - **全图 `Hush-Ai` 作者署名铁律**：不仅封面图，**每一期所有产出配图（Markdown 卡片表 `render-tables`、终端实测图、代码渲染视频 HUD 及抽帧图）都必须带有清晰统一的 `Hush-Ai` 作者标识**（优先直接复用 `assets/ip_hushai/social_kit/watermark_x.png` / `watermark_douyin.png`）。
   - **唯一生图通道铁律（永久生效 · 禁用内置 `image-generator`）**：
     - **严禁调用内置 `image-generator` subagent**（质感一般）。凡是需要 AI 生图/改图（封面图、插画底图、人物传视觉图、配图等），**统一使用 Gemini 网页版（`https://gemini.google.com/app`）通过本机 Chrome 常驻桥接服务（`127.0.0.1:4319`）生成与下载**！
     - **常驻 Chrome 桥接保活（`com.hushai.chrome-bridge`）**：已配置 macOS LaunchAgent（`~/Library/LaunchAgents/com.hushai.chrome-bridge.plist`）开机自动常驻 `127.0.0.1:4319`；每次运行 `scripts/gemini_web_image.mjs` 时若检测到 `4319` 未运行会自动尝试拉起，只需 Chrome 保持开启并点过一次 `Allow` 即可全程 0 弹窗复用。
     - **日更封面一键直出命令（5:2 无损裁切 `2000×800`）**：
       `PATH="/opt/homebrew/bin:$PATH" node scripts/gemini_web_image.mjs -i assets/cover_master.jpg --prompt-file posts/<post>/03_assets/cover_gemini_prompt.txt --out posts/<post>/03_assets/00_cover_gemini_raw.png --finalize-post posts/<post>`
     - **Google 登录限制 / 无人值守降级处理（严禁绕过安全校验）**：由于 Google 登录会拦截 T3 内置自动化预览浏览器（报 `This browser or app may not be secure`），**不强行绕过登录检测**；若无人值守定时任务时段本机 Chrome 未开启或桥接未完成授权超时，先用 `npm run render-cover -- --post posts/<post>` 渲染零错字兜底 `2000×800` 封面保证发布包可用，同时给出「母图路径 + `cover_gemini_prompt.txt`」，供用户确认或触发桥接后一键重出。
   - **首选直出模式（母图上传至 Gemini 网页版 `gemini.google.com/app` 原地改字 · 质感 1:1 锁定）**：
     1. 始终将最新官方母版 `assets/cover_master.jpg`（含 `𝕏 · 90天手搓公开实验`、手写毛笔大字与 `Hush-Ai @Jinshen0716` 底部署名）上传至 **Gemini 网页版 (`https://gemini.google.com/app`)**，仅指定当期需要替换的文案（`Day N/90` 或 `No.001`、进度条、4–6 字纯中文毛笔主标题、英文小标、底部中文单行副标题、底部英文元信息，以及人物传所需的右侧人物插画/档案融合），完整锁死原版干笔毛笔质感与蓝调手绘视觉基因。
     2. 下载 Gemini 网页版高清成图后，若为带上下纯色边的 `1:1` 或非标准比例，用脚本精确裁切/去边并无损缩放为 **`2000×800`** 存入目标 `00_cover.png`，必须 `read_file` 逐字肉眼验收确认 0 错字、0 乱笔画。
   - **《X 的人物传》封面专用规范（锁定 `assets/bio_cover_master.jpg` 双图母版 + 头像风格化预处理）**：
     1. **官方 5:2 栏目母版已锁定**：`assets/bio_cover_master.jpg`（2000×857，Gemini 网页版直出 Editorial Magazine 钴蓝水粉干笔 + 暖奶油拼贴 + 虚线时间轴 + 邮戳母版）；
     2. 先运行 `npm run bio:stylize-avatar -- chronicles/<handle>`，将目标博主原始头像统一预处理为与母版 1:1 匹配的深普鲁士海军蓝剪影 + 钴蓝干笔 + 暖奶油高光水粉头像（`assets/avatar_styled.png`）；
     3. 再运行 `npm run bio:prompt -- chronicles/<handle>`，生成【双图锁母版】一键 Prompt，将 **Image 1 (`assets/bio_cover_master.jpg`) + Image 2 (`assets/avatar_styled.png`)** 一起上传至 **Gemini 网页版 (`https://gemini.google.com/app`)** 仅替换期号副标与右侧人物肖像；
     4. 下载 Gemini 网页版成图后运行 `npm run bio:finalize-cover -- chronicles/<handle> <成图路径>`，自动无损输出精确 **`2000×800`**（`00_cover.png`）与 **`1200×630`**（`og_card.png`），最后必须 `read_file` 逐字肉眼验收。
   - **备用混合模式（仅当生僻字出现笔画错误时兜底）**：
     1. 在 **Gemini 网页版 (`https://gemini.google.com/app`)** 生成无文字版高清底图保存为 `00_cover_bg.png`，再运行 `npm run render-cover` / `npm run bio:render-cover` 代码叠字输出 `00_cover.png`。

7. **一键生成发布台 & 富文本复制发布 + 自引用泵血飞轮**
   - 运行：`npm run build-bundle -- posts/YYYY-MM-DD_短选题名`（生成独立 `07_publish_ready.html`）
   - 或启动本地总工作台：`npm run workbench`（浏览 http://127.0.0.1:4310 ）
   - **发前红线 & 节奏检查（遵循 `rules/x_growth_playbook.md`）**：
     - 严守 **10 条运营红线**（不刷量互关、主推不带外链、无 AI 残留套话、不用「你觉得呢」空洞钓评论、0–5000 粉死守 AI 搞钱实测主线、**严禁无真实成品的伪实测、严禁正文与短推堆砌程序员黑话**）；
     - 两条帖子间隔 **≥ 2–3 小时**（防作者多样性衰减），优先在北京时间 **10:00–12:00 / 18:00–21:00** 发布，**23:00 后禁发长文**；
     - 发后守好 **黄金 1 小时回评**，后续 7–14 天在工作台用 **「母体长文 · 自引用泵血飞轮」** 持续以 4 种模式为母体长文二次导流。
   - **人工拍板点 2（支持 ego-browser 后台存草稿 + 发布后一键自动回填）**：
     - 传统手工：用户检查成品，点击「一键复制引流主推」「一键复制标题」「一键复制 X 长文富文本正文」，按位拖入配图完成发布；
     - 提效半自动：运行 `npm run ego:draft-prompt -- posts/YYYY-MM-DD_短选题名`（或在工作台发布页点「复制 ego-browser 后台存草稿指令」），交给 `ego-browser` 在独立后台 Space 自动填入标题、正文、封面与配图并停在「草稿 · 已保存」；人工检查无误后手动点发布，随后点「我已发布 · 自动回填链接」或运行 `npm run post-publish` 自动拉回 X 帖子链接回填 `meta.json` 并解锁次日切片与泵血飞轮。

8. **X 爆款一鱼多吃 → 双模型协作飞书剪辑流 → 抖音（Hush-Ai）定时发布（遵循 `rules/douyin_video_pipeline.md` v2.0）**
   - **双模型分工**：主力为 **Gemini 4 Neon High**（编导、飞书同步、浏览器配乐、剪气口/LUT 调色、本地分镜与母带渲染）；副手为 **Claude Opus 5.5 High**（经 T3 `delegate_task` 走 `antigravity / claude-opus-5-5`，负责 Gate A 去 AI 味审校、Gate B 开头 15–30s 样片评审、Gate C 全片门禁复核、Gate D 飞书全局意见验收，强制 `PASS/FAIL + 时间码清单`）。
   - **硬约束**：渲染引擎调用必须前置 `PATH="/opt/homebrew/bin:$PATH"`（Node ≥ 22 + `/opt/homebrew/bin/ffmpeg`）；**严禁并行启动两个渲染进程**；**严禁覆盖** `/Users/ze/Desktop/抖音自媒体/tools/social-auto-upload/uploader/douyin_uploader/main.py`；默认禁用代码合成电子 BGM（必须浏览器选曲或显式注册真实 BGM）。
   - **统一 CLI 命令链（v2.0）**：
     1. 建档与飞书协作（口播单主源 SSOT）：`npm run dy:init -- --from-post <postId> --episode EP10` → Opus Gate A 审校 → `npm run dy:feishu-init -- --episode EP10 --route A`（生成可编辑飞书文档：看板 + 可改口播提词稿 + 本地分镜表 + 三态审片意见）→ 用户改完后 `npm run dy:feishu-pull -- --episode EP10` 双向同步本地与分镜镜像；
     2. 真人口播预处理 + 浏览器选曲 + Openverse 音效：`npm run dy:color-lut`（参考图生成固定 `.cube` LUT 防漂移）→ `npm run dy:rough-cut`（60fps 剪气口粗剪）→ T3 `preview_*` 浏览器选曲后 `npm run dy:bgm-register` 校验入库 → `npm run dy:sfx` 拉取 Openverse CC0/CC-BY 真实音效；
     3. 本地分镜（路线 A 真人口播×零字幕实测分屏 / 路线 B 瑞士或黑底信息图+REAL小窗 / 路线 C onetake·hyperframes·huashu·lemo 多引擎）先做开头 15–30s 过 Opus Gate B，再扩全片过 `npm run dy:gate`；
     4. 串行渲染 + 侧链闪避 `-16 LUFS / -1.0 dBTP` 母带 + 双封面归档：`npm run dy:render-master -- --episode EP10` → Opus Gate C 复核；飞书审片迭代用 `dy:feishu-pull --if-changed` + `dy:feishu-ack`（可选导出 5 轨剪映草稿加玩梗）；
     5. 抖音预检与人工拍板定时：`npm run dy:status` → `npm run dy:publish -- --episode EP10 --dry-run` → **人工确认标题（≤30字）、双封面与排期（默认次日 `07:00`，距今 ≥2h）后**执行 `npm run dy:publish -- --episode EP10 --schedule "YYYY-MM-DD 07:00" --confirm`；也可运行 `npm run ego:douyin-draft -- --episode EP10`（或 `--post posts/<id>`）生成已过 4 条合规清洗与强制勾选「内容由 AI 生成」的 **`ego-browser` 抖音创作者中心后台存草稿指令**（严禁点发布）。
   - **一稿双版铁律（永久生效 · X 版 + 抖音合规版）**：
     - 凡为 **`Hush-Ai`**（及白猫搭档 **`小亿`**，官方 IP 资产见 `assets/ip_hushai/`）制作的宣传片、专栏特效短片或一鱼多吃短视频，**必须由同一套参数化源码（`--platform x|douyin`）同时交付双版本**：**X 版**（`*_x.mp4` / 默认 `*.mp4`，完整保留 `𝕏` 符号、`Hush-Ai @Jinshen0716`、原味 X 术语）与 **抖音合规版**（`*_douyin.mp4`，过下方 4 条合规清洗）；
     - **抖音合规清洗清单（发前必验）**：
       1. **零站外引流与海外平台标识**：画面/角标/尾签/道具/微缩封面彻底移除 `@Jinshen0716` 等站外引流 ID 与所有 `@` 符号前缀（人物名写纯净 `shadcn` / `levelsio`），清除 `𝕏` Logo、`X顶流`、`发推` 等字样，统一替换为 **`Hush-Ai`** / `H`-Wave 徽标（`assets/ip_hushai/logos/hushai_mark.svg`，无 X 交叉）、`海外极客`、`发动态`、`《极客人物传》`（历史兼容别名 `HushAI` / `HUSHAI` 仅用于封面全大写元信息栏或本地工作台 `HushAI Studio` 应用名）；
       2. **清洗抖音机审高危敏感词与极限词**：`赌约` → `挑战`，`印钞机` → `一人百款产品` / `单人产品帝国`，避开 `顶流`、`全网最`、`第一` 等绝对化宣传词；
       3. **AI 声明勾选**：含 AI 配音或 AI 辅助视觉的成片在抖音发布页必须勾选 **「内容由 AI 生成」** 标识；
       4. **版权与商用卫生**：`k2-fsa/OmniVoice` 权重为 **CC-BY-NC**，仅限 `Hush-Ai` 个人非商单自媒体宣发；涉及接商单/挂车/商业投放的抖音成片，必须切换可商用音色或真人口播实录，配乐/音效保留 CC0/授权凭证。
   - **抖音双封面居中裁切安全框铁律（竖屏 `9:16 → 3:4` + 横屏 `16:9 → 4:3` · 真机验证永久生效）**：
     - **9:16 竖封面（`1080×1920`）→ 主页网格居中裁切 `3:4`（`1080×1440`，`y = 240..1680`）**：
       - 上下 `240px`（`y = 0..240` 与 `y = 1680..1920`）仅允许铺纯装饰背景（光束/海浪/渐变，严禁放任何胶囊、标题、人脸、展示卡片）；
       - 所有关键视觉元素严格收在 **`x = 52..1028, y = 276..1580`** 内（距 `y=240` 顶留 `36px` 呼吸边，左下 `320×120` 避让 `▷` 播放量角标）；
       - **签发前必验**：渲染并肉眼核验模拟 **`3:4`（`y = 240..1680`）主页网格裁切预览图**（含左下 `▷` 占位），0 裁切、0 撞播放量方可放行。
     - **16:9 横封面（`1920×1080`）→ 抖音横封面居中裁切 `4:3`（`1440×1080`，`x = 240..1680`）**：
       - 左右 `240px`（`x = 0..240` 与 `x = 1680..1920`）仅允许铺纯装饰背景（严禁放任何胶囊、文字、人物、展示卡片）；
       - 所有关键视觉元素严格收在 **`x = 276..1644, y = 44..1036`** 内（左右距 `4:3` 裁切线各留 `36px` 呼吸边）；
       - **签发前必验**：渲染并肉眼核验模拟 **`4:3`（`x = 240..1680`）横封面裁切预览图**，0 裁字、0 切图方可放行。
   - **工作台挂载**：在 `HushAI Studio`（`http://127.0.0.1:4310`）的选题卡片、短推页与作品详情页均已挂载抖音一鱼多吃面板（联动 `meta.json.douyinVideo`），侧边栏独立模块「`IP 资产库`」直接挂载 `assets/ip_hushai/`（含 `Hush-Ai` 与 `小亿` 全套双版资产及自动化合规复检）。
