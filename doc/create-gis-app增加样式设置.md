# create-gis-app 图层样式设置功能调整

## 1. 任务目标

基于当前 create-gis-app main 分支，在 LayerManager 中增加图层样式设置入口。

在图层管理的样式设置中组织基础样式、专题渲染及该图层的图例配置。

本次以复用现有组件和 Runtime 能力为主，不重新设计整个样式系统。

## 2. 实施前阅读源码

重点检查以下文件：

### Core

- `packages/core/src/types/layer.ts`
- `packages/core/src/types/legend.ts`
- `packages/core/src/types/layer-handle.ts`
- `packages/core/src/layers/layer-operations.ts`

### Adapter-OL

- `packages/adapter-ol/src/layers/geojson/vector-styling.ts`
- `packages/adapter-ol/src/layers/geojson/vector-properties.ts`
- `packages/adapter-ol/src/layers/common/layer-legend.ts`

### UI-Vue

- `features/layer-manager/LayerManagerPanel.vue`
- `features/layer-manager/LayerChildren.vue`
- `features/legend/LayerEditor.vue`
- `features/legend/LegendPanel.vue`
- `features/legend/use-layer-edit-session.ts`
- `features/legend/layer-symbol.ts`
- `components/LegendEditor.vue`
- `components/LegendStyleDialog.vue`
- `components/LegendColor.vue`
- `components/legend-editor-types.ts`

优先复用已有组件、表单控件、主题变量、国际化和编辑会话机制。

## 3. LayerManager 样式设置入口

在图层名称右侧、拖拽图标左侧增加 palette 单色 SVG 图标。

根图层行顺序：

显隐图标 → 图层名称 → 样式设置 → 拖拽 → 定位 → 展开。

子图层同样支持样式设置入口，但不额外增加当前不存在的拖拽或定位能力。

具体要求：

- Tooltip 为「样式设置」。
- 图标尺寸约 15～16px，与其他操作图标保持一致。
- 点击不触发图层展开、显隐或拖拽。
- 支持样式编辑的图层才显示入口。
- 图层是否可见不影响样式编辑。
- GROUP 不显示样式入口。
- XYZ、WMS、WMTS 等不支持该编辑能力的图层不显示入口。
- 不通过是否存在 legend 或是否具有属性字段判断能否编辑样式。
- 不要仅通过 type === 'geojson' 写死判断，为未来自定义 Sector 等图层预留扩展条件。

优先基于现有 styling capability 判断。若 LayerInstance 当前无法可靠表达样式编辑支持情况，只增加必要的只读能力查询，不暴露内部 MapLayerHandle，不引入新的 Capability Registry。

## 4. 样式设置弹窗

采用统一的 LayerEditor Dialog。

- 建议宽度 440～480px。
- 最大高度不超过可用视口。
- 内容区域可滚动。
- Header 和 Footer 固定。
- 使用当前主题 token，支持亮色和暗色主题。
- 支持中英文国际化。
- 不被 LayerManager 滚动区域裁剪。
- 不影响地图容器尺寸。
- 同一 GIS Runtime 同时只打开一个样式编辑器。

Header 显示：

- 样式设置标题。
- 当前图层名称。
- 关闭按钮。

内容区分为两个 Tab：

1. 基础样式。
2. 专题渲染。

默认进入基础样式。

Footer：

- 恢复打开时的草稿。
- 取消。
- 保存。

第一版不提供实时地图预览，采用本地符号预览，点击保存后才真正更新地图。

## 5. 基础样式 Tab

顶部展示当前样式的符号预览。

预览根据实际几何类型显示：

- Point：圆形点符号。
- LineString：折线符号。
- Polygon：填充面符号。

预览同步响应当前草稿变化。

### Point / MultiPoint

支持：

- 填充颜色 fillColor。
- 填充透明度 fillOpacity。
- 边框颜色 strokeColor。
- 边框宽度 strokeWidth。
- 点半径 pointRadius。

### LineString / MultiLineString

支持：

- 线条颜色 strokeColor。
- 线宽 strokeWidth。
- 线型 lineDash：solid、dashed、dotted。
- 端点样式 lineCap：round、butt、square。

### Polygon / MultiPolygon

支持：

- 填充颜色 fillColor。
- 填充透明度 fillOpacity。
- 边框颜色 strokeColor。
- 边框宽度 strokeWidth。
- 边框线型 lineDash。

### 混合或未知几何类型

不得默认假设为 Polygon。

根据现有元信息能否可靠识别几何类型，展示通用受支持的字段，或明确提示暂不支持特定符号预览。

本次不新增复杂符号类型。

颜色控件优先复用 LegendColor；数值输入、Slider、Select 等优先复用现有控件。

fillOpacity 在 UI 中显示为 0～100%，保存时转换为 0～1。

strokeWidth、pointRadius 使用 px，校验规则与当前 Core 和 Adapter 保持一致。当前实现要求这两个值为正数，不擅自支持 0。

注意区分颜色自身 Alpha、fillOpacity 和图层整体 opacity，不重复叠加或覆盖现有透明度语义。

## 6. 专题渲染 Tab

复用现有 LegendEditor 中的规则编辑能力。

支持三种渲染方式：

- 单一符号。
- 枚举分类 category。
- 区间分级 interval。

单一符号是 UI 层的渲染模式，不新增 uniform 类型到 Core LegendDefinition。

### 单一符号

所有要素使用基础样式。

切换为单一符号时，清除原有字段分类规则。允许保留或创建一个使用基础样式的单符号图例，也允许不显示图例。

纯基础样式修改不应该强制创建图例。

### 枚举分类

支持：

- 渲染字段选择。
- 自动生成枚举规则。
- 手动添加和删除规则。
- 枚举值多选。
- 图例名称设置。
- 规则颜色设置。
- 避免同一枚举值被多个规则重复使用。

复用现有 getFields() 和 getFieldValues()。

### 区间分级

支持：

- 数值字段选择。
- 自动生成区间规则。
- 手动编辑区间上下界。
- 区间颜色。
- 图例名称。
- 添加和删除区间。
- includeMax 控制上边界是否包含。

默认沿用左闭右开区间，避免重叠规则。

保留当前自动生成规则算法，不在本次新增 geojson-style-kit 或复杂统计分类算法。

允许已有 category 和 interval 类型相互切换，并正确处理草稿规则。

### 未匹配值和 NoData

未匹配规则的要素使用基础样式。

保留已有 noData 配置，不将未匹配值和缺失值混为同一概念。

### 样式覆盖规则

- 点和面：专题颜色覆盖 fillColor。
- 线：专题颜色覆盖 strokeColor。
- 其他基础样式仍然生效。

必须与当前 Adapter-OL 的 vector-styling 实现一致。

continuous 和 image 图例继续保留现有展示能力。本次不扩展其渲染编辑能力，不允许在不支持的图层上创建无法实际应用的专题规则。

## 7. 图例编辑入口的范围

图层管理中的图例配置和专题渲染功能放在「样式设置」弹窗中。
弹窗的「还原草稿」恢复本次会话的初始值。

LegendPanel 沿用现有的图例显示、筛选、创建、原位编辑和重置流程。

## 8. 样式更新机制

继续使用现有 LayerInstance.update()。

不允许 UI 直接调用 OL VectorLayer.setStyle()。

复用 use-layer-edit-session.ts：

1. 打开时读取 layer.style、layer.legend 和 layer.version。
2. 创建独立草稿。
3. 基础样式和专题渲染共享同一个编辑会话。
4. Tab 切换不丢失草稿。
5. 点击保存前完成所有校验。
6. 一次性提交实际修改的 style 和 legend。
7. 等待 Runtime 更新成功。
8. 更新成功后关闭弹窗。
9. 更新失败时保留草稿并展示错误。

提交示意：

```ts
await layer.update({
  expectedVersion: baseVersion,
  style: styleDraft,
  legend: legendDraft,
})
```

注意：

- 仅在 legend 被实际修改时传入 legend。
- legend: null 表示明确删除图例。
- 仅修改 style 时，不覆盖或删除原图例。
- style 更新需要携带完整的当前样式草稿，不能假设当前 Adapter 会将局部 patch 与历史样式自动合并。
- 保存失败不得更新其他 UI 状态。
- 地图、图层管理和图例面板通过 Runtime Snapshot 同步。
- 不新增 Pinia 样式 Store。
- 不维护第二份全局样式数据。

保留现有 expectedVersion 冲突检测。

如果编辑期间图层被外部更新，提示重新加载；如果图层被删除或相同 ID 的实例被替换，禁止将旧草稿应用到新实例。

## 9. 组件调整建议

优先调整现有 LayerEditor，使其成为通用样式编辑入口。

建议组件职责：

```text
LayerManagerPanel
  ├── LayerChildren
  └── LayerEditorDialog
       ├── 基础样式表单
       ├── 专题渲染规则表单
       └── useLayerEditSession
```

将 LegendStyleDialog 中已有的基础样式表单能力复用或提取到基础样式区域。

不要保留“样式弹窗 → 更多设置 → 高级样式弹窗”的嵌套弹窗交互。

LegendEditor 已有的独立公开 API 应尽量保持兼容。必要时提取内部规则表单，由新的 LayerEditor 和旧的独立 LegendEditor 共同使用。

不创建新的 StyleService、StyleManager、LegendService。

不改变 Core 已有 LayerStyle / LegendDefinition 数据结构，除非实际发现不可绕过的契约问题。

## 10. UI 设计约束

- 简洁、紧凑、专业 GIS 工具风格。
- 每个区域使用轻量分隔线，不堆叠多层卡片和边框。
- 控件高度与现有 UI-Vue 保持一致。
- 颜色选择提供色块、已有颜色编辑控件。
- 不使用大面积渐变和装饰性阴影。
- 预览区域建议 90～120px 高。
- 规则很多时只滚动内容区域。
- 保证 Docked 和 Overlay 布局下显示一致。
- 弹窗打开期间避免地图快捷键被误触发。

## 11. 验收要求

至少补充以下单元测试和组件集成测试：

- 根图层可以打开样式设置。
- Group 内子图层可以独立打开样式设置。
- GROUP 和不支持样式的瓦片图层没有样式入口。
- 隐藏图层仍然可以编辑样式。
- 无图例的矢量图层可以单独修改基础样式。
- 点、线、面显示不同样式字段。
- Tab 切换保留草稿。
- 修改基础样式不删除原有专题规则。
- category 和 interval 可以正常创建和修改。
- 取消编辑不修改 Runtime。
- 保存只调用一次 layer.update()。
- 保存成功后地图与 LegendPanel 正确刷新。
- 保存失败保留草稿。
- expectedVersion 冲突正确处理。
- 删除图层或重用图层 ID 后，旧编辑器不能提交。
- 不影响图层拖拽、透明度、显隐、定位功能。
- 支持亮色和暗色主题。

完成后执行仓库现有 lint、format:check、typecheck、test、build 检查。

## 12. 本次不实施

- 复杂样式表达式。
- 图标图片符号系统。
- Label 样式体系。
- 比例尺分级样式。
- 自定义 Shader 编辑器。
- Sector 专属半径、角度、多圈配置 UI。
- 实时地图预览与取消回滚机制。
- 全局样式管理器。
- 独立样式子包。

本次目标是完成现有图层基础样式和专题渲染的一体化编辑，保持现有架构稳定，不进行无关重构。
