# Requirement — 规则网格聚合（模拟）

Run: example-grid-aggregation；revision 1；Standard。假设用户授权在 src/grid*.ts 和对应 tests 实现，禁止新增依赖。

目标：按固定原点、正网格宽度对二维有限坐标计数，并生成摘要。非目标：UI、Worker、CRS 转换、大规模优化。模拟调研：已有 package.json 脚本，无同等聚合能力；不引入外部库。必要性明确，最小方案为两个纯函数；低风险假设输入已规范化，非法 cellSize 抛错。

| 需求 | AC | 验收 |
|---|---|---|
| FR-001 网格计数 | AC-001 | 点 (0,0),(0.5,0.5),(-0.1,0) 在 cellSize=1 时分别归入 (0,0) 两点和 (-1,0) 一点；空输入为空，非正 cellSize 抛错 |
| FR-002 摘要 | AC-002 | 上述网格总点数 3、非空网格数 2；空网格均为 0 |
| NFR-001 不引入额外依赖 | AC-003 | package.json 与锁文件不变，核心无新增依赖 |

质量基线：模拟 lint/typecheck/test/build 可用且基线通过；实际运行必须重新采集。G1（模拟）通过：覆盖、范围、可行性、证据及假设已说明。
