# 实测 3.8 万星插件 Context Mode：怎么把 1.04MB 日志压到 209B，让 Coding Agent 不再半小时变傻（附全平台安装与实测脚本）

## 初稿（去 AI 味前原始实验整理）

最近 GitHub Trending 上有个叫 `context-mode` 的项目非常火，已经冲到了 38,618 Star、110 万次 npm 下载，主打免费、本地运行、零遥测，支持 Claude Code、Codex、Gemini CLI、OpenCode、Copilot CLI、VS Code 等 11 个主流编码 Agent，宣称可以把工具输出塞进上下文的字节数砍掉 99%。

本质上，很多开发者用 AI 写代码觉得“聊半小时就变傻、改一个文件忘掉前面约束”，归根结底不是模型变笨了，而是工具输出的原始日志、接口 JSON、整份文档把 200K 上下文窗口死死占满了。

先说结论：今天是 X 90 天手搓公开实验 Day 3/90，我直接在我自己这台 Mac 上把 `context-mode@2.2.18` 拉下来真机跑了一遍。这篇文章不搬运官方宣传图，每一个数字都来自我本地真实跑出来的日志。

看完这篇你会直接得到：
- 为什么 Coding Agent 上下文一满就变傻的底层原理
- 一个很多人没提但一上手必踩的 Node 版本硬坑
- 4 个真实开发场景的本地实测数据（最高节省 99.98%，耗时 25–68ms）
- Claude Code / Codex / Gemini CLI / OpenCode 的一键安装与核验命令
- 我今天跑实测用的 MCP 基准脚本，以及 `ctx_stats` 的一个真实盲区

### 第一部分：它到底在背后干了什么？

普通用法下，Agent 调一次 `curl` 拉 5000 条 JSON，或者跑一次 `vitest` 吐出几百 KB 日志，这些文本会全部原封不动塞进对话上下文。窗口很快就被噪音填满，一方面烧 Token，另一方面触发 Compact 压缩导致失忆。

`context-mode` 的思路非常直接：在 Agent 和工具之间插一层本地沙盒 + SQLite FTS5 全文搜索引擎（数据存在你本机 `~/.context-mode/projects/<hash>/context.db`，不上传云端）。
1. Hook 自动拦截大输出；
2. 原始结果进本地沙盒和 SQLite FTS5 建索引；
3. Agent 通过 Code Mode（`ctx_execute`）在沙盒里跑一小段脚本过滤数据，或者用 `ctx_search` 查关键词，只把几百字节的精准结果送进上下文窗口。

### 第二部分：上手必踩的第一个大坑（Node 版本硬墙）

我本机默认是 nvm 的 Node v20.11.1。跑 `npm install context-mode` 时只弹了 `EBADENGINE` 警告，居然顺利装完了。结果一跑 `context-mode --version` 直接报错 `SyntaxError: The requested module 'node:util' does not provide an export named 'styleText'`。
切到 Homebrew 的 Node v23.11.0，跑 `--version` 打印出 `2.2.18`，以为成了，结果一跑 `context-mode doctor` 直接被拦截：`Context Mode needs Node 24.15.0 or newer; you have v23.11.0`。
最后用 `nvm install 24` 装上 Node v24.24.0，才顺利拉起 MCP Server 并握手暴露全部 9 个工具（`ctx_execute`、`ctx_batch`、`ctx_index`、`ctx_search`、`ctx_resume`、`ctx_stats`、`ctx_doctor`、`ctx_upgrade`、`ctx_purge`）。

### 第三部分：4 个真实场景本地跑分实测

我在隔离目录里直连 `context-mode server --agent claude-code` 跑了 4 组公开真实数据：
1. 5,000 条 JSON API（`photos_5000.json`，1,039,898 B）→ `ctx_execute` 返回 209 B，节省 99.98%，耗时 68 ms，准确查出最长标题 id=653（86字符）及含 `"est"` 的共 892 条。
2. 2,000 行 Linux 日志（`Linux_2k.log`，216,485 B）→ `ctx_execute` 返回 238 B，节省 99.89%，耗时 48 ms，准确算出 490 次 `authentication failure` 及 Top 3 攻击来源。
3. 直接 `cat Linux_2k.log` 刷屏 216,485 B → `ctx_execute` 25 ms 自动拦截压缩成 1,679 B，节省 99.22%，全量日志自动落入 SQLite FTS5。
4. 完整 `README.md`（55,096 B）→ `ctx_index` 建索引 21 ms（返回 163 B），`ctx_search` 查双关键词 7 ms（返回 7,066 B），总节省 86.88%。

最后调原生 `ctx_stats`：5 次调用总共把 265.6 KB 压成 9.1 KB，拦截 96.6%，估算替 200K 上下文窗口挡掉约 66K tokens（占窗口 33%），磁盘上 `context.db` 只有 1.6 MB。

### 第四部分：手把手安装与验证步骤

覆盖 Node 24 升级、Claude Code、Codex、Gemini CLI、OpenCode、VS Code 安装命令，以及 `/ctx-stats` 查看真实节省报告的方法。

### 第五部分：实测发现的局限与透明提醒

1. `ctx_stats` 面板有个小盲区：Code Mode 自己读 1MB 文件只打印 200B 时，面板只统计 stdout 差值，会把那次记成 0%，但你其实省下了 1MB 文件读取。
2. 它管的是“工具输出”和“长文档检索”，不能替你把写烂的 Prompt 变好；同时官方有独立收费的 Context Mode Gateway 托管服务，个人日常用免费本地插件就完全够用。
