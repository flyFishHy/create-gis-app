# Phase 0 · 实际基线和 P0 复现

运行日期北京时间 2026-12-05。工作目录为仓库根。源代码 HEAD 6111079fed7d53ef8ca2419e2f99532279c5b504，分支 main。设计文件为起始唯一未跟踪文件。001-ol-extensions-plugins 已交付，与本次重构独立。

| 检查 | 结果 |
| --- | --- |
| pnpm check | 退出 0。Lint、现有质量基线、格式、类型、61 个测试文件和全仓构建通过。331 项通过、3 项跳过。 |
| pnpm lint:quality:check（由 check 调用） | 退出 0。历史基线 266 errors、69 warnings。该门禁只拒绝新增违规。 |
| 跳过项 | packages/adapter-ol/test/thematic-editor.test.ts:246 中 1 万、10 万、50 万条性能样本，默认须 GIS_THEMATIC_PERF=1 才启用。 |
| GIS_THEMATIC_PERF=1 pnpm exec vitest run packages/adapter-ol/test/thematic-editor.test.ts | PowerShell 用进程环境变量启用。退出 0，4 项通过，23.97 秒为测试文件总时间，未取得单项阶段耗时。 |
| git diff --check | 退出 0。 |
| P0 最小故障注入 | 下表三项均复现。Vitest 退出 0 表示当前缺陷被准确刻画。 |

复现命令从仓库根运行

`pnpm exec vitest run --config .workflow/runs/002-code-review-refactor/dist/vitest.baseline.config.ts baseline-probes --reporter=verbose`

隔离 fixture 使用现有源码和别名，不修改产品文件。第一次未传过滤器的调用触发重复全量用例，主动停止；上述带过滤器调用只运行一个文件，三个用例均通过。fixture SHA-256 为 5F5DB31E5F92B64F722E465A067CAD002A54E5D9CBD92B486D0201590AD21955。

| 问题 | 注入 | 当前观察 | 实施回归期望 |
| --- | --- | --- | --- |
| C01 | 初始 Factory 等一个 deferred Promise，期间调用 dispose，随后放行 | 当前 app:ready 一次、attach 一次，随后 dispose Handle 一次 | 取消后不发布 ready 或挂载；按资源所有权处置返回值 |
| C02 | 实际 OL GeoJSON 源，VectorSource.addFeatures 第一次抛错 | readFeatures 两次，DataSet.update 返回成功且 DataSet 已保存新对象，地图 VectorSource 为空 | 解析一次，失败对调用方可观察，旧源内容与业务状态完整恢复 |
| C03 | commitUpdate 确实提交引擎 title；随后一次性 getMetadata 抛错 | update 拒绝，LayerInstance title/version 和引擎已改变，缓存快照仍是旧 title | 更新体现已提交结果，试一次恢复投影并保留诊断 |

基线未使用前一轮浏览器或 A/B 作为本轮实测。实际浏览器和专项多轮性能验收放到对应代码任务。旧的 project-profile 基线 lint 错误属于上一 run；当前基线以本文件的实际命令结果为准。
