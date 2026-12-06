# GridWebGLLayer 需求

用户提供 frontend-dev-workflow-v2.2 与 doc/gis-kit-grid-webgl-layer-design.md，按开展阶段三的准备处理。Full 依据为跨包接口、GL 资源与复杂性能矩阵。原文 §§0、12、14、15 定义完整交付、非目标、TC 与 AC；规划与只读核验先行，业务编码须经 G3 集中批准。

FR-001 原生同步结果/Worker 输入、真实格界和渲染（AC-01–04）。FR-002 指标、分类、筛选与拾取（AC-05/06）。FR-003 Runtime Plugin 与 Workspace 往返（AC-07/08）。NFR-001 同环境 1/10/50 万真实性能与资源验证、全仓门禁（AC-09/10）。

必要性：聚合 SDK 负责结果；图层直接消费列式数据，免去每格 OL Feature/Polygon 的分配。原生边界沿用 Sector 的 OpenLayers render 集成与资源经验，Runtime 复用适配器和 Capability。

现状：HEAD 882f082；工作区 Phase 2 门禁修复与记录已使 G1–G7 全部通过。Phase 3 文档中引用旧提交的 partial 为历史快照。当前 lint、格式及关联测试复测通过，17 文件、164 通过、3 可选跳过。命令、退出状态与已有改动分别在 baseline.log 和 execution.jsonl。