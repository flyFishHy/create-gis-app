# 集成验证与最终审查

## 验证轮次

基准为 main / 6111079fed7d53ef8ca2419e2f99532279c5b504。需求、设计、计划均为 revision 1。
Windows 和 Chromium IAB。最终文件指纹随最近通过的检查点记录在 state.json。

| 检查 | 实际验证 | 结果和限制 |
| --- | --- | --- |
| Phase 1 全仓 | pnpm check | 339 通过，3 跳过。 |
| Phase 2 全仓 | pnpm check | 344 通过，3 跳过。首轮测试 TypeScript 诊断已修正后完整重跑。 |
| Phase 3 导出与重置 | Core、Adapter、Sector、Vue UI 定向测试与生产构建 | 树与样式往返、失败的选项写入、Group 透明度、同 ID 替换、隐藏图层重置及失败重置。导出样本通过 JSON Schema 和图层预检。 |
| Phase 3 共用专题 | thematic、Adapter、原生 Sector 和 Sector Runtime | 134 通过、3 跳过。首次用例发现重复 noData ID 在渲染路径仍被误筛中，统一判定后通过。 |
| 两个生产示例 | IAB Basic Vue、独立 Sector | Basic Vue 样式保存/取消/重置、六个重叠候选中的 Sector 选择、区间筛选与清除；独立示例 14 条工参/12 个扇形，选中 central-n3。 |
| 场景互操作 | IAB 本地导出、导入及刷新 | 场景包含 business 组、sample 和 sector。刷新后组保持关闭，下载 JSON 中 Sector URL 按原网页基准解析，几何半径 75、透明度 0.65。旧配置的 Sector 显示 3500 MHz，未知类型文件导入失败时保持现有工作区。 |
| 候选性能 | 同一 IAB、同一个预编译测量夹具 | 1 万条旧版挂载 1 万行，展开至绘制 1398.5 ms。新版挂载 15 行，25.3 ms；全量搜索约 16.3 ms，选中末尾候选 9999。单次采样。 |
| 字段与数据性能 | 主题测试、真实 GeoJSON 写入预览 | 1/10/50 万记录皆采样。50 万生成约 1393 ms，10 万真实事务约 1012 ms；堆采样 38.2–217.5 MB，采样范围不是峰值。 |
| 最终全仓 | git diff --check、pnpm check | 两项均退出 0。63 个测试文件，359 个通过，3 个按默认配置跳过的性能用例，全部生产构建通过。 |

## 需求覆盖

| AC | 任务 | 证据 |
| --- | --- | --- |
| AC-BASE | T00-01～03 | baseline.md；三个 P0 故障注入。 |
| AC-C01、AC-C03、AC-C02 | T01-01～03 | 创建取消、提交后异常恢复、单次解析和原生源失败补偿，各任务 attempt-001.json。 |
| AC-C06、AC-U01、AC-C04、AC-U02 | T02-01～03 | 能力、图例计划、编辑器草稿；实测 Sector 样式保存和草稿取消。 |
| AC-A02、AC-U04 | T02-04～05 | 混合字段、缓存失效、全量候选，每任务包含性能和行为证据。 |
| AC-C05、AC-U03、AC-U05 | T03-01～03 | 配置往返、实例级 Reset、场景和旧档预览、配额保留。 |
| AC-A03 | T03-04 | 严格分类、缺失、边界、颜色、选择与 Sector recolor。 |
| AC-D01 | T01-04、T02-06、T03-05 | API 文档、设计、README、两个示例和最终检查。 |


## G5

最终构建复测了实际候选选择、成功导入后再次刷新、错误配置保留当前场景。100,000 要素补测在隔离 Vitest fork 中观察到一次解析、1,575.2 ms，进程最高 RSS 543,048 KiB，写入前已有最高 RSS 158,500 KiB。进程 RSS 包含 Node、jsdom 和 OL，和浏览器堆采样不是同一口径。

## G6

独立审查覆盖实际 Diff、原报告和批准范围。发现六项真实边界并完成修复、定向验证和最终全仓验证。复审直接执行了候选 ready 后变更与挂载失败、跨组并列图层顺序、常见 URL 凭据拒绝、事件重入的 revision、提交最终化失败回滚、等待非合作工厂等探针。未发现剩余 P0/P1。

前两次验证结果见 results/T03-05/attempt-001.json、attempt-002.json。修复及重验见 results/T03-05/review-fixes.md、attempt-003.json。
