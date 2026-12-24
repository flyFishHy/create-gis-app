# T-002 · B 结果主体与自动默认色 · 第 1 轮 · R1/D1/P1
T01–09/17 主体服从图层，测量保留装饰且正确解绑，默认色具备并发和回滚保护。见 tasks.json AC-001,AC-002 / D-001,D-002 / TA-002。起点事件 7。
## 实现与 Diff Preview
M packages/adapter-ol/src/layers/common/layer-binding.ts +1 -0

M packages/adapter-ol/src/layers/geojson/geojson-layer.ts +8 -1

M packages/adapter-ol/src/layers/geojson/vector-styling.ts +6 -0

M packages/adapter-ol/src/tools/install-ol-tools.ts +31 -18

M packages/adapter-ol/src/tools/measurement-display.ts +9 -13

M packages/adapter-ol/src/tools/tool-result-index.ts +14 -13

M packages/adapter-ol/src/tools/tool-targets.ts +11 -1

M packages/adapter-ol/test/integration.test.ts +22 -8

A packages/adapter-ol/src/tools/tool-default-style.ts +96 -0

A packages/adapter-ol/src/tools/tool-result-style.ts +66 -0

M packages/adapter-ol/test/tools/tool-result-style.test.ts +97 -1

A packages/adapter-ol/test/tools/tool-result-theme.test.ts +70 -0
实现默认色队列及测量样式，保留原交互。
无 API、依赖或用户文件修改。快照见 results/T-002/attempt-001.json。
## 验收、验证和自审
FAIL，详见上列 attempt 的 checks、acceptance 与 review。 对照 logs/complexity-before.log，logs/b-strict.log 显示 followToolColor 61 行、测量回调复杂度 12、综合符号用例 13。

# T-002 · B 结果主体与自动默认色 · 第 2 轮 · R1/D1/P1
T01–09/17 主体服从图层，测量保留装饰且正确解绑，默认色具备并发和回滚保护。见 tasks.json AC-001,AC-002 / D-001,D-002 / TA-002。起点事件 7。
## 实现与 Diff Preview
M packages/adapter-ol/src/layers/common/layer-binding.ts +1 -0

M packages/adapter-ol/src/layers/geojson/geojson-layer.ts +8 -1

M packages/adapter-ol/src/layers/geojson/vector-styling.ts +6 -0

M packages/adapter-ol/src/tools/install-ol-tools.ts +31 -18

M packages/adapter-ol/src/tools/measurement-display.ts +9 -13

M packages/adapter-ol/src/tools/tool-result-index.ts +14 -13

M packages/adapter-ol/src/tools/tool-targets.ts +11 -1

M packages/adapter-ol/test/integration.test.ts +22 -8

A packages/adapter-ol/src/tools/tool-default-style.ts +103 -0

A packages/adapter-ol/src/tools/tool-result-style.ts +77 -0

M packages/adapter-ol/test/tools/tool-result-style.test.ts +100 -1

A packages/adapter-ol/test/tools/tool-result-theme.test.ts +70 -0
保留草图和编辑路径。样式按当前图层单次求值，默认色由创建身份认领，编辑写入后退出。过滤复现在 C 处理。见 body.png。
无 API、依赖或用户文件修改。快照见 results/T-002/attempt-002.json。
## 验收、验证和自审
PASS，详见上列 attempt 的 checks、acceptance 与 review。 G4.01–08 证据就绪，下一步按 DAG。

