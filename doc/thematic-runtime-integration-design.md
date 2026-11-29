# @gis-kit/thematic 与 Runtime 图例编辑集成设计

> 状态：已实现。适用于 Runtime 的 GeoJSON 图层，以及使用 `LegendEditor` 的两个内置编辑入口。

## 1. 现状与目标

[Thematic SDK](./geojson-style-kit-design.md) 已提供纯值图例生成、精确频数和分位数分类。[Runtime](./runtime-api.md#layer-style-and-classification) 已使用 `LayerLegend` 同时驱动图例展示、OpenLayers 着色和规则过滤。[Vue UI](./vue-ui-api.md#inline-legend-cards) 先前使用 `getFieldValues(field)` 返回的唯一值自动生成规则，生成结果先进入草稿。

本次接入让内置编辑器依据当前图层的完整观测生成规则。生成后的配置继续沿用现有 `LayerLegend`、规则过滤和版本检查。Core 提供可选的字段观测能力，Adapter-OL 从当前矢量源读取，Vue UI 调用 SDK 并转换结果。SDK 始终为独立的纯数据包。

## 2. 读取当前图层的观测

在 `LayerCapabilities.attributes` 增加可选读取能力，签名如下。`LayerInstance` 始终暴露方法，能力缺失时返回 `undefined`。在现有能力解析逻辑中注册新方法，使只提供新读取能力的 attributes 分组仍可解析，并保持旧适配器的兼容。

```ts
export type FieldObservation =
  | LegendValue
  | null
  | undefined
  | { readonly kind: 'invalid' };

interface AttributesMethods {
  getFieldObservations?(field: string): readonly FieldObservation[] | undefined;
}
```

| 返回 | 语义 |
| --- | --- |
| `undefined` | 图层不具备观测读取能力，或当前实例尚未就绪、已经失效。 |
| `[]` | 读取成功，当前源没有 Feature。 |
| 非空数组 | 每个源 Feature 对应一个元素，保留重复观测。 |

- 使用 Adapter-OL 当前已加载的 `VectorSource`，与渲染规则读取同一顶层字段。视口、图层显隐、时间过滤和图例过滤都不改变此观测域。通过此入口更换阈值后，后续时间过滤不会重新定标。
- 原样保留有限标量、显式 `null` 和缺字段的 `undefined`。非有限数值、对象、数组和几何等通过共享的冻结 `{ kind: 'invalid' }` 标记传递。SDK 将这个非标量归为非法，Adapter-OL 的现有规则也不会匹配这些原值。
- 从 `VectorSource.getFeatures()` 读取全部已加载 Feature，包括无 geometry 的要素。除了当前遍历所需的临时引用，只保留一列观测并返回冻结快照。读取不向 UI 传递 Feature、geometry、OL 对象或完整 properties。快照仅在本次生成中使用，不加入 AppState 或配置。
- `getFieldValues` 为编辑器候选菜单提供去重值。成功生成类别后，候选菜单随生成结果刷新。频数和分位数需要完整观测。例如 `[1, 1, 1, 10]` 的中位数是 `1`，去重后则是 `5.5`。新能力返回空快照时按无数据处理。

## 3. SDK 规则转换

在 Vue UI 内实现一个纯转换函数，共用于两个运行时入口。使用 `generateLegendFromValues`，显式传入当前字段和 Runtime 兼容选项。

```ts
const data = {
  emptyStringAsNull: false,
  parseNumericStrings: false,
  invalidValues: [],
};
```

此配置保留字符串和数值的类型差异，并让 `''` 继续成为可匹配的类别。`null` 和缺字段由 `noData` 处理，非法值和有效但不匹配的值继续使用基础样式。若未来增加数字字符串解析或哨兵值配置，需同时定义地图匹配语义。直接转换含有这些配置的计算结果会造成计数和着色不一致，转换函数应拒绝这种输入。

| SDK 输出 | Runtime 草稿字段 |
| --- | --- |
| `type: 'enum'` | `type: 'category'`，每项转换为 `{ id, values: [value], label, color }`，并显式关闭 `useLayerStyle`。空字符串的默认显示标签沿用编辑器的 `""`。 |
| `type: 'range'` | `type: 'interval'`，按 SDK 顺序复制 `min`、`max`、`includeMax`、`label`、`color`。保留合法空区间和精确断点。 |
| `noData` | 自动生成沿用当前草稿已有的 `noData`。SDK 的统计计数不进入对应的 `LegendItem`。 |
| 推荐、计数、分类元数据 | 可用于编辑器本次提示。进入 Runtime 的是现有规则定义。 |

生成成功时保留草稿的方案 ID、标题、目标字段、已有 `noData` 和基础样式，只替换对应类型的规则。清除非当前类型的规则，避免把 `ranges` 留在类别图例中。方案的激活与默认状态沿用父编辑器的保存规则。

复用规则 ID 的条件是字段、类型和匹配条件都相同。从图例卡片携带草稿进入样式设置时，以已保存规则为复用基线，避免临时草稿把旧过滤 ID 带到不同的规则上。类别按严格类型的单值匹配，区间按精确的 `min`、`max` 与 `includeMax` 匹配。调色、改标签和重排不会换掉同一规则的 ID。拆分类别组或改变边界时使用新 ID，避免存量规则过滤意外指向另一组 Feature。预留已有 ID 和 `noData.id` 后由编辑器分配新 ID。若活动规则 ID 消失，沿用 Runtime 当前的清除行为。

## 4. LegendEditor 的生成与保存

`LegendEditor` 增加可选的 `getFieldObservations` 回调，与 `getFieldValues` 并存。图例卡片的快速编辑通过“样式设置”进入共用图层样式对话框。图层面板也可直接打开该对话框。对话框中的 `rulesOnly` 编辑器通过公共 LayerInstance API 获取观测。

1. 点击生成时读取当前字段的快照。类别模式显式传 `role: 'category'`，类别上限保持 12。允许数字 `1` 与字符串 `"1"` 形成两个类别，按频数及稳定顺序排列。生成可选分类色板或蓝色渐变。
2. 区间模式显式传 `role: 'numeric'`，默认等间隔请求 5 级并保留合法的空区间。对话框也可选择分位数分级，由 SDK 保留重复值的权重。色板和分级方法只影响本次生成，保存仍写入实际规则。
3. 无有效数据、类别超限、区间数据含混合有效类型、常量回退到枚举或快照读取报错时，给出本地化提示，并保留现有草稿。已选择区间类型时，提示常量可改用类别，由用户主动改变类型。生成只在结果与当前类型兼容时替换规则。
4. 独立使用 `LegendEditor` 的旧调用方以及仅提供旧属性读取能力的适配器继续使用原 `getFieldValues` 生成路径。仅提供唯一值时选择分位数会提示需要完整观测。带观测能力的空数组、校验错误或生成失败均在新路径内处理。
5. 图例卡片快速编辑仍通过 `useLayerEditSession.submit` 提交 `legend` 和可选 `style`。从两个入口打开共用图层样式对话框后，生成规则经 `readChanges` 收集，再一次提交 `legends`、`activeLegendId`、`defaultLegendId` 和可选 `style`。保存沿用 `expectedVersion` 和实例身份检查。取消、外部版本变化和同 ID 图层替换都遵循现有编辑会话行为。

生成对点击当时的完整源快照负责。现有受管数据集更新会发布图层版本，仍走既有冲突流程。通过原生 OL API 改变数据时，下一次生成读取更新后的源，之前生成的阈值保持原值。此轮采用按需同步读取和计算。性能验收需单列观测快照开销与整次点击耗时，包含 1 万、10 万、50 万个要素，避免把 SDK 基准直接当作 UI 响应时间。

## 5. timeSeries 与固定色标的边界

内置图例生成仍绑定一个顶层字段。`LayerLegend.field` 由 Runtime 用于读取单个 Feature 的一个值，`DataExtractResult.source` 只是数据源名称，无法直接绑定嵌套路径。首轮不扩展 Runtime 的字段表达式。

应用可用 `extractDataRecords` 分别取得单指标的跨时间观测与单时刻观测。用跨时间观测生成固定断点，然后将所选时刻每个 Feature 的观测投影到自有顶层字段，按该字段应用规则。若应用需要每个时刻自行定标，则使用该时刻的观测生成新规则。应用应使用可追溯的来源关联，避免把 SDK 输入中的 `featureIndex` 当作随数据更新保持稳定的 Runtime ID。要在地图中使用空字符串、数字字符串或哨兵值归一化策略，投影与生成应采用同一语义。

## 6. 实施与验收

1. Core 增加 `FieldObservation` 与可选观测能力，Adapter-OL 为 GeoJSON 图层实现读取。测试重复值、缺失值、非法值、空源、当前源更新、过滤无关性和释放后的行为。
2. UI-Vue 增加 SDK 的 workspace 依赖和适用的 TypeScript 项目引用，复用根 Vitest 的包入口解析约定。实现纯转换函数，并从两个编辑入口共用的对话框传入观测回调。SDK 代码由现有 UI 构建打包，公共 `LegendEditor` 回调类型来自 Core。
3. 验证同一份数据的 Runtime 图例能正确分类 `1`、`'1'`、`''`、缺字段、空值和非法值。验证内部断点、最后一个闭合端点、区间外值和空区间。保存后使用同一批观测对照 SDK 匹配结果、真实地图规则颜色和按规则 ID 过滤。
4. 覆盖生成仅改草稿、失败保留草稿、取消、行 ID 复用、活动过滤清除、外部版本冲突和同 ID 图层替换。分别验证图例面板和样式对话框保存路径，以及独立组件用旧回调的行为。
5. 更新 Runtime API、Vue UI API 及相应设计文档。`LayerLegend` 本身沿用现有结构，验证配置导出和导入的规则等价性。运行 `pnpm check` 和 GeoJSON 集成性能场景。

## 7. 集成性能实测

本机 Windows、Node.js 24.21.0、Vitest/jsdom 环境下各测量一次。每个要素有一个不同的数值，点击“生成规则”执行完整观测读取、等间隔分类和草稿渲染。以下时间从点击开始计算，字段菜单初始化、数据构造、真实浏览器绘制另计。

| 已加载要素 | 读取观测 | 点击到草稿渲染 |
| --- | ---: | ---: |
| 1 万 | 1.9 ms | 26.3 ms |
| 10 万 | 25.2 ms | 133.3 ms |
| 50 万 | 80.1 ms | 511.9 ms |

在仓库根目录用 PowerShell 复测。

```powershell
$env:GIS_THEMATIC_PERF = '1'
pnpm exec vitest run packages/adapter-ol/test/thematic-editor.test.ts --disableConsoleIntercept
```
