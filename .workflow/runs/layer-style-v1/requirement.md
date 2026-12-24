# Requirement — Layer Style Management Refactor V1

layer-style-v1 · R1 · Full · 跨包契约验证、渲染与并发风险。根目录 D:/Code/Project/create-gis-app-v2/create-gis-app，main，HEAD 14fd1925d90ea452c0c4f90a4281b6e53312af36。起点见 execution.jsonl seq 1，仅用户 MD 未跟踪，暂存和未暂存修改均空。

## 1. 用户原始请求与范围

请使用项目中的 `frontend-dev-workflow-v2.2` Skill，执行：

`Layer Style Management Refactor V1`

设计文档：doc/`layer-style-management-refactor-v1.md`

执行要求：

1. 严格遵循 Skill 的完整执行规范。
2. 将当前 MD 作为本次重构的主要设计依据，不重新进行无意义的需求分析。
3. 首先检查 Git 工作区、HEAD、项目规范和 Skill 初始化要求。
4. 对照当前实际代码审查设计文档，发现不一致时先记录并按变更控制规则处理。
5. 将任务拆分为具有明确依赖关系的独立任务。
6. 自动推进任务，不需要每完成一个任务都等待人工确认。
7. 每个任务必须有明确的验收标准和实际测试证据。
8. 控制上下文、工具输出和重复验证，避免 v2.2 之前出现的长上下文成本问题。
9. 不擅自扩大 V1 范围，不修改无关模块，不破坏现有公共 API。
10. 保留用户已有代码修改，不擅自 reset、commit 或 push。
11. 完成后进行集成验证、独立 Review 和交付归档。

最终交付：

- 完整的任务执行记录。
- 修改文件清单。
- 测试结果及证据。
- Review 报告。
- 未解决问题及后续建议。

## 2. 调研与 3. 合理性

APPROVED。设计 §2 与 HEAD 一致。core/src/layers/layer-update-plan.ts 按 patch.style 传递替换，adapter-ol/src/layers/geojson/vector-styling.ts 已解析分类及透明度。tools/install-ol-tools.ts updated 仅用返回值判空，覆盖为 toolStyles，标签仅查 visible。仅改编辑器无法修复，直接复用 Vector 和过滤谓词即可。tool-targets.ts 现有创建身份、tool-result-index.ts 同 ID 规则、measurement-display.ts 草图和角弧可保留。无需新公共接口。

## 4. 可观察验收（设计 §9–10 为详细输入和预期）

|需求|AC|操作与判据|证据方法|
|---|---|---|---|
|FR-001|AC-001|自动和混合层改样式，主体同层、装饰不重复，编辑/取消/投影不退化|T01–07，实际 Feature 优先级、浏览器|
|FR-002|AC-002|切色、并发和回滚，唯未定制自动实例跟随，首次写入有序|T08/09/17，版本和颜色|
|FR-003|AC-003|交叉过滤、显隐、删除、回滚，标签和选中同步、解绑无残留|T10–12/14，Overlay 和事件计数|
|FR-004|AC-004|弹窗保存、取消、冲突及两模式重建，显式样式可恢复，临时组排除|T13/15，UI 与场景|
|NFR-001|AC-005|同一浏览器 1 万业务线加测量改色，无数据写入、索引重扫或重建|T16，预热后中位数/P95 与计数|
|NFR-002|AC-006|无公开契约、依赖、无关变更，保留用户 MD，说明迁移|Diff、全量检查、独立审查与归档|

## 5. 边界

遵循 §1、§11、§12。零 opacity 隐藏标签按 T11。过滤泄漏须先复现。无 V2、高亮改造、UI 扩展、配置迁移或依赖变更。

## 6. 工具和基线

Node v24.21.0、pnpm 12.14.0、workspace packages/examples、Vitest jsdom 源码映射、OL ^10.11。依赖已存在。logs/baseline.log 原三套 38 通过 3 跳过。根 pnpm check 分项按 package.json。项目画像历史 lint 仅作线索，现状另测。eslint.quality.config.js 20/4/100/5，新增采用 Skill 10/3/50/4。无项目覆盖配置。

## 7. G1

G1.01–07 满足，按原 MD §10 顺序推进。