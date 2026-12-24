# T-003 · C 标签与过滤 · 第 1 轮 · R1/D1/P1
T10–12/14 按当前目标同步标签与过滤，清理和回滚有效。见 tasks.json AC-003 / D-003 / TA-003。起点事件 11。
## 实现与 Diff Preview
M packages/adapter-ol/src/layers/common/layer-binding.ts +3 -0

M packages/adapter-ol/src/layers/geojson/geojson-layer.ts +2 -0

M packages/adapter-ol/src/layers/geojson/vector-styling.ts +28 -0

M packages/adapter-ol/src/tools/install-ol-tools.ts +33 -23

A packages/adapter-ol/src/tools/tool-result-visibility.ts +96 -0

M packages/adapter-ol/test/tools/tool-result-visibility.test.ts +127 -2
见 logs/c-red.log 旧实现 5 失败，含选中已清但 Modify 仍活动。用相同谓词结束会话并检查提交对象，监听换源时解绑；只遍历本目标的测量集合。见 filter.png。
无 API、依赖或用户文件修改。快照见 results/T-003/attempt-001.json。
## 验收、验证和自审
PASS，详见上列 attempt 的 checks、acceptance 与 review。 G4.01–08 证据就绪，下一步按 DAG。

