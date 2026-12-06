# Design — 规则网格聚合（模拟）

requirementRevision 1 / designRevision 2。

初版提出 Registry/Strategy，设计自审发现无多实现需求（DR-001 P2），修订 1→2：使用 `aggregatePoints` 与 `summarizeGrid` 两个纯函数。无需新模块层、依赖或配置。输入有限坐标，cellSize 必须有限且 >0；网格索引 Math.floor，负坐标正确；无资源生命周期、UI 或网络。摘要只遍历已有网格，测试独立预期。

| AC | D | 响应及验证 |
|---|---|---|
| AC-001 | D-001 | 网格计算，独立边界用例 |
| AC-002 | D-002 | 摘要函数，已知计数和空输入 |
| AC-003 | D-003 | 不新增依赖，Diff 检查 |

G2（模拟）自审：初版 revise，DR-001 已修正，第二轮 pass；Standard 不要求独立审查。

设计 revision 2 只简化内部方案，未改变需求或验收；G1 revision 1 的需求证据仍适用（模拟）。
