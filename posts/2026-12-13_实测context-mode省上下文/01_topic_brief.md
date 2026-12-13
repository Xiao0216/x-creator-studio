# 选题简报：实测 context-mode 省掉 99% 上下文（Day 3/90）

- **日期**：2026-12-13
- **分类**：`ai-lab`
- **来源链接**：https://github.com/mksglu/context-mode （GitHub Trending #1 推荐，38,618 Stars / 1.1M npm downloads）
- **差异化切入点**：
  - 别人怎么写：直接翻译 README 里的官方跑分图，吹「省 99% 上下文神器」，不提 Node 24 硬门槛，也没真连 MCP 跑过。
  - 我怎么写：在自己 Mac 上直连 `context-mode@2.2.18` MCP Server（Node v24.24.0），把 Node 20/22/23 真实翻车现场、4 大场景真实压缩率、官方 `ctx_stats` 报告、甚至 `ctx_stats` 自己的统计盲区全部摊开，并给全主流 Agent 安装命令与可复现验证脚本。

## 实测证据清单（Evidence Gate 已全部通过）
- [x] `02_lab/01_npm_install_node20.log` — Node v20.11.1 装包仅 warn 不报错的原始日志
- [x] `02_lab/02_node_version_pitfall.log` — Node 20 `SyntaxError: styleText` + Node 23 `doctor` 硬拦截原始日志
- [x] `02_lab/03_doctor_node24.log` — Node v24.24.0 跑通 `--help` 与 `doctor` 日志
- [x] `02_lab/bench_mcp.mjs` + `02_lab/bench_results.json` + `02_lab/04_mcp_bench.log` — 4 大真实场景 MCP stdio 实测脚本与完整结果
- [x] `03_assets/00_cover.png`（2000×800）、`01_node_pitfall.png`、`02_architecture_flow.png`、`03_bench_terminal.png`、`04_ctx_stats_report.png`
