# T-004 · D 编辑、导出与性能回归 · 第 1 轮 · R1/D1/P1
T13/15/16 弹窗影响真实渲染，导出重建符合策略，记录性能及迁移说明。见 tasks.json AC-004,AC-005,AC-006 / D-004,D-005,D-006 / TA-004。起点事件 13。
## 实现与 Diff Preview
M doc/runtime-api.md +23 -0

A packages/ol-vue/test/tool-workspace.test.ts +123 -0
Vue 集成采用 ol-vue 公共依赖，验证两种导出和导入目标。未扩展 UI 或序列化。性能仅作本机记录，不承诺加速。
无 API、依赖或用户文件修改。快照见 results/T-004/attempt-001.json。
## 验收、验证和自审
PASS，详见上列 attempt 的 checks、acceptance 与 review。 G4.01–08 证据就绪，下一步按 DAG。

