# 网格描边对齐 · Full R1

用户指定 frontend-dev-workflow-v2-2 和 doc/grid-webgl-stroke-alignment.md（SHA256 39DB9DAF85A6B86A10204DF961782221B10805602B2A2B02A30481BDAAD90D20）。按 §9 准备实施，G3 集中批准。业务根为 create-gis-app，main 起点见事件 1。两份用户文档原样保留。

## 目标与现状

Git 对比 187c780 到 a041b47，ol-extensions 与 stroke-pixels.ts 无变更。grid-program.ts 的 sideCoverage 外露全内宽、共享半宽，顶点只到真边，8px 线的两种中心理论差 4px。stroke-pixels.ts 的 measureStrip 窗口固定 ±6 且只校验宽度。grid-edges.ts 只连正交邻格。grid-renderer.ts visibleChunk 按原范围裁掉整块，grid-picking.ts pickRow 拒绝范围外点击，GridWebGLLayer.canSelectCell 再次校验范围。单改半宽会缺外侧片元，单放大则半透明重复混合。扩展现有单遍实现和测试有必要，额外成本是两次线性归并与外缘片元。

## 验收

| 需求 | 验收 | 具体证据 |
|---|---|---|
| FR-001 共线 | AC-001 | §1、8 七格及转置，截图、逐段中线与宽度，新断言先红后绿，全部宽度、角度、DPR、XY 相位 |
| FR-002 唯一归属 | AC-002 | §5、8 对角双掩码，16 组合独立参考、跨块、反序、图例、透明与半透明填充，峰值和逐点校验 |
| FR-003 一致交互 | AC-003 | §6 名义半宽含边界，不拾 AA 尾。空洞、过滤、极值索引、仅外带入屏、clip、LOD、选中与过期版本 |
| FR-004 运行稳定 | AC-004 | §8 精度、独立高亮、切换、取消、上下文恢复、销毁，静态与 Temporal 生产回归 |
| NFR-001 性能兼容 | AC-005 | §9 同机前后比较，阈值超 10% 定位。实例 32+12 B，单遍，无过滤上传。API、几何、Core、聚合、UI 不变 |
| NFR-002 质量 | AC-006 | §9 仓库命令、全量检查、独立复审、报告和失败清单 |

## 基线与限制

Node 24.21.0、pnpm 12.14.0。根 pnpm check 在实现前退出 1。lint 成功，lint:quality:check 输出历史 265 errors / 59 warnings 后继续。format:check 报 .workflow/runs/005-grid-webgl-layer/ 下 correctness-preview、native-verify-after-sort、native-verify-final、runtime-preview-extended、runtime-preview 五个 JSON，后续命令被短路。保留失败，G3 请求仅该基线的增量替代。用例及性能基线在 T-001 取得。仓库质量阈值 20/4/100/5，新增按 Skill 10/3/50/4 与认知复杂度 15。
 
G1.01–07 结论 APPROVED_WITH_ASSUMPTIONS。按文档建议采用名义半宽拾取。实际批准另见计划。
