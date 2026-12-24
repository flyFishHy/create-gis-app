# T-005 · 项目质量规则修复与回归 · 第 1 轮 · R1/D1/P2
logs/check.log 中 pnpm check 在质量基线退出 1，需修正新增 curly、id-length 与两个函数超长，原检查未覆盖余下分项。。见 tasks.json AC-001,AC-002,AC-003,AC-004,AC-005,AC-006 / D-001,D-002,D-003,D-004,D-005,D-006 / TA-005。起点事件 18。
## 实现与 Diff Preview
M packages/adapter-ol/src/layers/geojson/geojson-layer.ts +18 -9

M packages/adapter-ol/src/layers/geojson/vector-styling.ts +30 -15

M packages/adapter-ol/src/tools/install-ol-tools.ts +14 -5

M packages/adapter-ol/src/tools/measurement-display.ts +8 -3

M packages/adapter-ol/src/tools/tool-result-index.ts +3 -1

M packages/adapter-ol/src/tools/tool-targets.ts +6 -2

M packages/adapter-ol/src/tools/tool-default-style.ts +54 -19

M packages/adapter-ol/src/tools/tool-result-style.ts +41 -15

M packages/adapter-ol/src/tools/tool-result-visibility.ts +25 -9
保留配置，抽出加载与过滤符号逻辑。
无 API、依赖或用户文件修改。快照见 results/T-005/attempt-001.json。
## 验收、验证和自审
FAIL，详见上列 attempt 的 checks、acceptance 与 review。 CODE-001 followToolColor 为 55 行，超过 50 行

# T-005 · 项目质量规则修复与回归 · 第 2 轮 · R1/D1/P2
logs/check.log 中 pnpm check 在质量基线退出 1，需修正新增 curly、id-length 与两个函数超长，原检查未覆盖余下分项。。见 tasks.json AC-001,AC-002,AC-003,AC-004,AC-005,AC-006 / D-001,D-002,D-003,D-004,D-005,D-006 / TA-005。起点事件 18。
## 实现与 Diff Preview
M packages/adapter-ol/src/layers/geojson/geojson-layer.ts +18 -9

M packages/adapter-ol/src/layers/geojson/vector-styling.ts +30 -15

M packages/adapter-ol/src/tools/install-ol-tools.ts +14 -5

M packages/adapter-ol/src/tools/measurement-display.ts +8 -3

M packages/adapter-ol/src/tools/tool-result-index.ts +3 -1

M packages/adapter-ol/src/tools/tool-targets.ts +6 -2

M packages/adapter-ol/src/tools/tool-default-style.ts +54 -21

M packages/adapter-ol/src/tools/tool-result-style.ts +41 -15

M packages/adapter-ol/src/tools/tool-result-visibility.ts +25 -9
第二轮复用读取函数，检查时仍有 53 行。补录的快照为恢复时核对值，包含新增独立审计文档。
无 API、依赖或用户文件修改。快照见 results/T-005/attempt-002.json。
## 验收、验证和自审
FAIL，详见上列 attempt 的 checks、acceptance 与 review。 CODE-001 followToolColor 53 行，限制 50，见 logs/fix2-strict.log

