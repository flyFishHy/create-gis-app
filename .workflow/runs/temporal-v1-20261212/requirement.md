# Temporal Grid V1 · temporal-v1-20261212 · R1 Full

用户原文
使用当前仓库中的 frontend-dev-workflow-v2.2 Skill，完整实施 doc/gis-kit-temporal-grid-analysis-design.md。
基于当前已经实现的 @gis-kit/spatial-analysis 和 GridWebGLLayer，建设 Temporal Grid Analysis V1。
严格按照 TG-00 至 TG-10 的任务依赖执行，先保证时间索引、范围查询及聚合正确性，再实现长生命周期 Worker 和动态 Grid 示例。
必须复用现有 InputReader、Accumulator、finalizeGrid 和 GridResult 契约，不重复实现空间聚合算法。
必须实际执行 1 万、10 万、50 万数据的 Node 性能对比及真实生产浏览器测试。
重点验证时间边界、原始行号映射、Worker 资源释放、latest-wins、空时间窗、图例、拾取和公共边描边正确性。
本期不修改 Core 公共架构，不新增 TemporalGridWebGLLayer，不开发复杂 Timeline，不提前实施时间桶预聚合和动态 GPU Buffer 重构。
已批准范围内连续自主执行，遵循现有质量门禁及代码规范，不进行无关重构，不擅自提交 Git。
完成后输出完整交付报告、真实性能数据、剩余问题及下一阶段建议，停止本期任务。

根 create-gis-app main 与设计 SHA 一致，见事件 1。APPROVED。packages/spatial-analysis/src/grid/scan.ts 每次创建 reader、Accumulator，aggregate.ts 调用 finalizeGrid。examples/grid-webgl/src/demo.ts 已能 setResult。静态全量过滤会重复校验并分配，索引与常驻 worker 可降低窄窗成本，代价是常驻内存及取消竞态。保持旧 API，范围及排除见原文 §2。FR-01…07 与 NFR-08…10 同号对应 §2 AC，操作和预期逐项采用 §11–12。预算作建议，默认无缓存。根 Node 24.21.0 pnpm 12.14.0，ESLint 及质量脚本、tsc、Vitest、Vite，pnpm check 历史状态需 TG-00 实测，不能假定通过。G1.01–07 符合。