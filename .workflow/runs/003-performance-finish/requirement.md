# Phase 1 性能收尾需求

来源为 doc/create-gis-app-phase1-performance-finish.md §0–8，批准来源为用户本轮明确要求执行。HEAD 0a685c27b73e545c5d476aa7ab695c740eeeb823，main。现有改动全列 baseline-status.txt；不覆盖。Windows 10.0.19045 / Xeon E3-1231 v3 / 7.9 GiB / Node 24.21.0 / pnpm 12.14.0。

初始 Standard，确认 Core/UI 跨包关闭处理后升为 Full。实际入口为 workspace-persistence.ts、LegendEditor.vue/thematic-legend-rules.ts、AppStateImpl.refresh/createSnapshotReader。现有 Workspace 为每次相关通知捕获和序列化，专题生成同步，真实 OL view 已做 RAF 合并。继续采用现有测试和真实生产夹具。

| AC | 范围 | 验收 |
| --- | --- | --- |
| AC-001 | 入口与基线 | HEAD 与实际检查，保留用户变更 |
| AC-002 | B01–B03 | 同环境生产浏览器与隔离基准，记录原始样本和限制 |
| AC-003 | W01–W11 | 两种模式保存、重入、quota、关闭和 busy |
| AC-004 | PERF-01 | 同窗口 100 次通知，仅一次捕获与最终序列化，存档正确 |
| AC-005 | PERF-02 实验 | 同参数真实 Worker 对照、冷/热测量与一致性 |
| AC-006 | PERF-02 决策 | 达标才接入，否则保留稳定同步入口与复现实验 |
| AC-007 | PERF-03 | 10/100/500 层，构造真实投影、批处理、真实 OL 运行测量 |
| AC-008 | 集成 | 现有 pnpm check 与受影响质量门禁、测试、生产页面 |
| AC-009 | 独立复审与交付 | 缺陷收敛，三个决策可追溯 |

基线 pnpm check 退出 1，现有 skill tooling/eslint/rules.cjs 的 require/module 触发 no-undef。用户选择保留现状并记录全仓阻断。基线定向 Vitest 5 个文件 37 项全部通过，其他检查独立执行。范围按任务书，Core Snapshot 仅测量，禁止提交及放宽检查。
