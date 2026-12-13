# X 90天手搓公开实验 · 日更流水线操作手册（AGENTS.md）

本项目是 `@Jinshen0716`（Hush-Ai）的 X 长文日更生产系统，严守 X 平台规则（**禁止爬虫模拟登录、禁止自动互动/刷量**）。

## 每日标准流水线（7 步闭环）

1. **数据复盘（有新 CSV 时）**
   - 将 X Premium 后台官方导出的 CSV 放入 `data/analytics/`。
   - 运行：`npm run analyze-csv`
   - 产出：`data/analytics/latest_report.md` 与 `data/analytics/latest_report.json`（自动关联 `posts/*/meta.json` 做归因）。

2. **热点选题抓取与筛选**
   - 运行：`npm run fetch-topics`
   - 自动抓取 AI、开源、泛科技与独立创作者增长方向的一手公开信源，结合账号权重打分输出 `data/topics/latest.json` 与 `data/topics/latest.md`（Top 候选 + `@xiping_ai` 12 站快捷入口）。
   - **人工拍板点 1**：向用户呈现 Top 3 候选选题与差异化角度，用户选定 1 个后再初始化当日目录。

3. **初始化当日文件夹**
   - 运行：`npm run new-post -- --title "短选题名" --day 3 --category "ai-lab" --source "https://..."`
   - 自动创建 `posts/YYYY-MM-DD_短选题名/` 标准结构并更新 `posts/index.json`。

4. **真实动手实测与截图教程（遵循 `rules/article_blueprint.md`）**
   - 在当日 `02_lab/` 目录实际搭建并运行测试，留存真实脚本、命令输出与踩坑日志。
   - 关键步骤截真实图存入 `03_assets/01_xxx.png ...`（严格遵守 Evidence Gate，严禁编造数据）。
   - 写出初稿 `04_draft_raw.md`。

5. **去 AI 味 + 对齐个人口吻（遵循 `rules/de_ai_writing.md` + `rules/VOICE_PROFILE.md`）**
   - 先做四维 AI 味扫描并写入 `05_deai_report.md`。
   - 再结合 `@Jinshen0716` 个人口吻档案改写定稿到 `06_final_article.md`（严禁改坏命令、代码、实测指标与步骤）。
   - 若正文含 Markdown 表格，运行 `npm run render-tables -- posts/YYYY-MM-DD_短选题名` 自动转高清 PNG 卡片图。

6. **封面图生成（直接用当前账号，无需额外 API Key）**
   - **母版锁定**：始终以 `assets/cover_master.jpg`（2000×800，5:2）为参考图。
   - **推荐混合模式（零错字 + 进度条像素级精准）**：
     1. 调用内置 `image-generator` subagent（使用当前账号），基于 `assets/cover_master.jpg` 生成**无文字版** 5:2 底图（保持右侧蓝黑发少年 + AirPods + 白猫 IP 一致，按当天选题微调背景色调/桌面道具），保存为 `03_assets/00_cover_bg.png`。
     2. 运行 `npm run render-cover -- --post posts/YYYY-MM-DD_短选题名` 自动叠加品牌栏、精确比例的 `Day N/90` 进度条、书法大标题与中英副标题，输出最终 `03_assets/00_cover.png`（2000×800）。
   - **全图直出模式（可选）**：直接让 `image-generator` 参照 `assets/cover_master.jpg` 生成完整带字封面，人工核对无错字后保存为 `03_assets/00_cover.png`。

7. **一键生成发布台 & 富文本复制发布**
   - 运行：`npm run build-bundle -- posts/YYYY-MM-DD_短选题名`（生成独立 `07_publish_ready.html`）
   - 或启动本地总工作台：`npm run workbench`（浏览 http://127.0.0.1:4310 ）
   - **人工拍板点 2**：用户检查成品，点击「一键复制引流主推」「一键复制标题」「一键复制 X 长文富文本正文」，按位拖入配图完成发布，并把 X 帖子链接回填 `meta.json`。
