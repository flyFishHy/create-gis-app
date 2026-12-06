# 需求评估 · revision 1

用户要求执行 doc/create-gis-app-code-review-refactor-2026-12-05.md。当前 main / 6111079fed7d53ef8ca2419e2f99532279c5b504 与设计相符。开始时唯一未跟踪文件为该设计文档。001-ol-extensions-plugins 已交付；本次新建独立 run。仓库根目录没有适用的 AGENTS.md 或 .workflow/config.json。环境为 Windows、Node 24.21.0、pnpm 12.14.0。

规模 Large。涉及现有 Core 生命周期、DataSet 提交契约、Adapter 与插件的创建入口、UI 样式能力和工作区导出。采用现有包边界，通过真实回归验证逐阶段收敛。Phase 0–3 纳入实施计划，Phase 4 的五项依报告所列触发条件另评估。最终以逐项验收为准。

| AC | 需求 | 当前证据 |
| --- | --- | --- |
| AC-C01 | 创建取消、迟到 Handle、关闭期间资源与 Group/ID 交接 | gis-app.ts 共享 operationQueue；layer-creation.ts 仅给 Factory 两个参数；Sector 有定时器但无 Runtime 取消 |
| AC-C03 | 引擎与领域状态提交后，诊断并恢复异常投影，保留写入根因 | layer-instance.ts 在引擎提交后发起 transact；app-state.ts 的 batch 在 finally 中 refresh；快照读取插件 metadata/legend |
| AC-C02 | GeoJSON 更新单次解析，DataSet、地图、选择、时间和版本同步或补偿 | data-set.ts 先 setReady 后通知；vector-data-sync.ts 的 validator 和 subscriber 都 readFeatures |
| AC-C06、AC-U01 | 用样式字段和符号能力支持旧插件与未知图层类型 | UI 的 layer-symbol.ts 直接判断 sector-webgl；现有 styling capability 没有属性清单 |
| AC-C04 | 在不改变图例行为的前提下分离纯更新计划和 Instance 状态 | LayerInstance 同时处理 legend 方案、变更和提交 |
| AC-U02 | 一个编辑草稿及现有会话入口，覆盖保存、取消、切换与版本冲突 | LayerStyleEditorDialog 维护多类交互状态；复用现有会话和 LegendEditor |
| AC-A02 | 混合字段类型推断与记录次序无关，保留原始观测 | vector-properties.ts 按扫描覆盖字段类型 |
| AC-U04 | 大量候选可搜索、分组、分页并保留原始身份 | FeaturePicker 当前全量渲染并逐项查层 |
| AC-C05、AC-U05 | 导出可重建的已提交声明配置，旧 workspace 兼容，运行时场景显式启用 | workspace-config.ts 从 app.config 构建初始配置投影，限定初始实例身份 |
| AC-U03 | Reset 回到当次实例创建时已生效的外观 | 当前以 UI 观察时机缓存 WeakMap |
| AC-A03 | 共享匹配案例覆盖类型、缺失、边界、频点归一化与原生语义 | thematic / vector-styling / Sector 各有匹配路径 |
| AC-D01 | 各阶段更新文档、示例及可追溯证据 | 根 README 和部分参考文档落后于仓库实际能力 |

功能验收细项沿用原设计各节的 AC 编号。质量采用仓库既有检查和工作流的新增代码严格阈值，保留依赖方向、历史配置和旧插件兼容性。生产验收包含两个示例、草稿交互、历史导入及真实拾取，并在相关性能任务用相同条件采样。Phase 0 检查实际门禁、确认跳过原因，并以故障注入验证 P0。

AC-BASE 属于 Phase 0 的取证验收，和业务验收编号分开。
