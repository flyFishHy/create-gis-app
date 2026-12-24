# T-001 · A 复现及基线 · 第 1 轮 · R1/D1/P1
T01/02/04/10 原实现复现主体样式与过滤缺陷，采集 T16 预热基线。见 tasks.json AC-001,AC-003,AC-005 / D-001,D-003,D-005 / TA-001。起点事件 5。
## 实现与 Diff Preview
A packages/adapter-ol/test/tools/tool-result-fixture.ts +95 -0

A packages/adapter-ol/test/tools/tool-result-style.test.ts +22 -0

A packages/adapter-ol/test/tools/tool-result-visibility.test.ts +14 -0
A 仅刻画基线。浏览器脚本 .txt 直接执行失败（logs/before.log），改为 stdin 执行原脚本，控制台有未定位 404，无 pageerror。
无 API、依赖或用户文件修改。快照见 results/T-001/attempt-001.json。
## 验收、验证和自审
PASS，详见上列 attempt 的 checks、acceptance 与 review。 G4.01–08 证据就绪，下一步按 DAG。

