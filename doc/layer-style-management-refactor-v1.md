# Layer Style Management Refactor V1 —— 图层样式所有权与工具结果渲染收敛

**项目**　[flyFishHy/create-gis-app](https://github.com/flyFishHy/create-gis-app)  
**分析基线**　[main · 14fd1925](https://github.com/flyFishHy/create-gis-app/tree/14fd1925d90ea452c0c4f90a4281b6e53312af36) · 2026-12-24  
**文档性质**　供 Codex 和开发人员执行的技术设计。已核对源码和现有断言，尚未运行复现、性能测试或提交实现。  
**建议存放**　`doc/layer-style-management-refactor-v1.md`

## 1. 先用一个场景定义完成条件

用户完成两条距离测量，打开「图层管理 → 测量结果 → 距离测量 → 样式设置」，将描边改成红色、5 px、虚线，点击保存。两条已有测量线都应更新。第三次测距完成后，新线也应使用同一套样式。测距值、分段标签、删除按钮和拾取功能仍然有效。关闭这一图层，三条线和对应的全部标签一起消失。

再把绘制线、测距结果和普通业务线写入同一个显式目标图层。三类线都按该图层的基础样式和当前专题规则渲染。测距线额外显示节点与读数。切换专题、按规则过滤、按时间过滤、清空过滤时，几何、辅助符号与标签保持一致。更换看板主题不会改写用户已经保存的颜色。

**V1 以这两个场景为交付标准。** 主要改动位于 `packages/adapter-ol`。保留现有 `LayerService`、图层样式弹窗、专题图例模型、工具数据格式以及默认工具组的临时属性。首轮不增加新的全局设置面板或公共样式服务。

### 1.1 本轮范围及优先级

| 编号 | 问题与证据状态 | 处理决定 | 验收位置 |
| --- | --- | --- | --- |
| 01 · P0 | 结果 Feature 丢弃图层已解析样式，源码确认 | 已提交几何使用目标图层的实际返回值 | T01–T05 |
| 02 · P0 能力缺口 | Vector、Grid、Sector 高亮参数分散，源码确认 | 保持选中效果，单列 V2 图层级高亮契约 | T14、§11 |
| 03 · P0 | 草图、编辑和结果共用 `toolStyles`，源码确认 | 分开入口，复用几何与纯函数 | T02、T06、T07 |
| 04 · P0 | CSS Token 会修改已提交工具几何，且旧测试明确要求默认值跟随 | 区分自动目标与显式目标，保护用户设置 | T08、T09 |
| 05 · P1 | 标签只检查可见属性，过滤后残留属于待复现风险 | 先补失败测试，再统一可见性判定和释放 | T10–T12 |
| 06 · P1 | 能力描述主要覆盖基础和专题 | 保持现有描述，记录混合几何与高亮扩展边界 | T04、§11 |
| 07 · P1 | 配置值、解析值、导出值的用途不同 | 固定当前替换语义，测试真实导出结果 | T03、T13 |
| 08 · P1 | Core 与独立 Grid 对零线宽约束不同 | V1 继续用透明度关闭描边，另开兼容性决策 | §11 |
| 09 · P2 | 编辑器与适配器重复定义部分默认值 | 先保证现有编辑器拿到真实样式，延后通用控件重构 | T15 |
| 10 · P1 | 临时工具组不导出，导出模式存在差异 | 保留临时语义，覆盖显式目标的保存和恢复 | T13 |

优先级表示问题影响，实施顺序按依赖确定。先修复已经能够编辑却没有正确生效的结果样式。高亮属于独立渲染通道，等结果样式稳定后再改 Core、两个 WebGL 渲染器和 UI。不要把十项问题塞进同一份提交。

## 2. 当前渲染链与根因

### 2.1 从保存样式追到最终像素

| 环节 | 基线代码 | 当前行为 |
| --- | --- | --- |
| 编辑和保存 | [LayerStyleEditorDialog.vue](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/features/layer-manager/LayerStyleEditorDialog.vue)、[use-layer-style-draft.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/features/layer-manager/use-layer-style-draft.ts) | 草稿从 `layer.style` 读取，已修改的基础样式按完整对象提交，专题独立保存 |
| Core 更新 | [layer-update-plan.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/layers/layer-update-plan.ts)、[layer-instance.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/layers/layer-instance.ts) | 归一化新样式、计算有效图例、调用渲染句柄，成功后提交版本与状态 |
| OL 图层 | [vector-styling.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/geojson/vector-styling.ts) | 根据时间、图例过滤和分类规则返回一个 OL Style 或空结果。线使用规则描边色，点与面使用规则填充色 |
| 结果索引 | [tool-result-index.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-result-index.ts) | 从已绑定目标的 source 识别字符串 ID、已知工具和匹配几何，按结果 ID 建索引 |
| Feature 覆盖 | [install-ol-tools.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/install-ol-tools.ts#L139-L157) | 回调读取目标图层 StyleFunction，只用它判断是否应绘制。可见时改为返回 `toolStyles.get(...)` |
| 工具视觉 | [measurement-display.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/measurement-display.ts#L56-L145) | 共享描边、填充、顶点符号和角度弧线，并从地图 DOM 读取主题色 |
| 标签 | [install-ol-tools.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/install-ol-tools.ts#L219-L243)、[measurement-display.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/measurement-display.ts) | 数据或可见性变化触发同步，标签由独立 DOM Overlay 和 postrender 监听器管理 |

故障集中在结果 Feature 的最后一次样式选择。即使图层预览、图例、Core 和 OL 图层函数都拿到了新样式，结果 Feature 也可能继续画旧的工具颜色。只测试 `layer.style` 或 `layer.getStyleFunction()` 会漏掉该故障。

### 2.2 目标图层有两种来源

[tool-targets.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-targets.ts) 会在已有目标和自动建层之间选择。显式目标要求可写、ready、内联 GeoJSON，并校验当前 source 和 DataSet 身份。自动建层走串行创建路径，首次写入可直接包含首个 Feature。

| 工具 | 可指定目标 | 自动创建的叶子图层 |
| --- | --- | --- |
| 绘制点 | `tools.draw.targets.point` | `ol-tools:draw-point` |
| 绘制线 | `tools.draw.targets.line` | `ol-tools:draw-line` |
| 绘制面 | `tools.draw.targets.polygon` | `ol-tools:draw-polygon` |
| 距离 | `tools.measure.targets.distance` | `ol-tools:measure-distance` |
| 面积 | `tools.measure.targets.area` | `ol-tools:measure-area` |
| 角度 | 基线没有 angle 目标配置 | `ol-tools:measure-angle` |

自动目标位于 `ol-tools:draw` 或 `ol-tools:measure` 下，组带有 `transient: true`。显式目标可以包含普通业务要素，也可以被多个工具共享。不能按标题、ID 前缀或第一个 Feature 决定整层属于工具。保留现有 `created` 中的实例身份判断、分组顺序、首次 seeded 写入和同名冲突语义。

### 2.3 最短复现

1. 使用现有 example 或 Vitest 的真实 OL fixture，完成一次绘制线和一次测距。
2. 分别读取 Core 的 `layer.style`、目标 VectorLayer 的样式输出、目标 Feature 按 OL 优先级实际使用的样式。
3. 用图层样式弹窗修改为红色 5 px 虚线，关闭选择高亮后再比对。选中覆盖层可能遮挡基础样式。
4. 在同一目标新增一条结果，再编辑旧结果的几何。再次读取当前 source 中的新 Feature，不能沿用旧对象引用。
5. 显式目标打开时间和图例过滤，记录几何与标签数量。过滤问题以复现结果为准。

以下测试助手用于观察真实的优先级，单个 Style 与数组统一成只读序列。Feature 已提供样式函数且函数返回空时，保留空结果。

```ts
function actualStyles(layer: VectorLayer<VectorSource>, feature: Feature, resolution: number) {
  const resolve = feature.getStyleFunction() ?? layer.getStyleFunction()
  const value = resolve?.(feature, resolution)
  return value == null ? [] : Array.isArray(value) ? value : [value]
}
```

测试中按 GeometryFunction、Stroke、Image 的用途查找主几何和辅助符号。颜色通过 OL 的 `asArray` 归一化后断言，避免把等价的 CSS 字符串和 RGBA 数组误判为不同颜色。

## 3. 样式所有权与状态边界

| 对象 | 视觉来源 | 生命周期与更新 |
| --- | --- | --- |
| 普通业务要素 | 现有 Vector 解析结果 | 沿用其过滤、专题、缓存和回滚 |
| 完成的绘制点、线、面 | 目标图层实际返回的样式 | 纯绘制结果不再附加常驻顶点，绘制点只画一个点 |
| 测量线、面、角度折线 | 目标图层实际返回的样式 | 与同层普通 Feature 采用同一规则 |
| 测量顶点和角度弧线 | 基于已解析主样式生成辅助符号 | 随几何、分类色、描边、分辨率刷新 |
| 绘制中草图 | 工具内部 Sketch 样式 | V1 延用既有草图视觉，完成即切换为目标层样式 |
| 编辑节点、虚拟顶点 | Modify 的 Overlay | 仅编辑期间存在，取消时恢复几何 |
| 测量文本与删除按钮 | 现有 DOM Overlay | V1 保持外观，跟随目标与要素有效可见性 |
| 选中高亮 | 现有 selection 或 WebGL 高亮通道 | 不写入基础样式，不随本次重构改变选中行为 |

**明确的体验变化**　当前 `createToolStyles` 对已完成的绘制线和面也会画节点。V1 建议完成后只显示业务几何，进入编辑时重新显示控制点。距离、面积、角度保留测量节点。显式目标的几何即使未声明 `style`，也沿用该目标原生默认值，可能和历史统一蓝色不同。

### 3.1 保持既有更新语义

- `LayerConfig.style` 和 Core 的 `currentStyle` 表达显式配置。图层 `style` getter 优先读取适配器已解析的基础样式。单个 Feature 的最终专题颜色只能通过图层样式函数获得。
- 省略 `patch.style` 时保留原值。提供 `patch.style` 时，Core 归一化该对象，Vector 从默认值加新对象重新生成样式。当前接口没有字段级隐式深合并，V1 不改变这一约定。
- 修改指定属性时，编辑器或应用层应保留其他属性。示例使用已解析样式创建一份新的完整对象。若业务要求只导出显式字段，需要另外定义配置读取接口。

```ts
const layer = app.layers.get('routes')
if (!layer) throw new Error('Layer routes is unavailable')
await layer.update({
  expectedVersion: layer.version,
  style: {
    ...layer.style,
    strokeColor: '#ef4444',
    strokeWidth: 5,
    lineDash: 'dashed',
  },
})
```

专题命中时，线颜色仍取规则色，宽度和虚线来自基础样式。关闭专题后恢复基础色。沿用已有 noData、未命中和过滤规则。颜色内置 alpha 与独立 opacity 已在 Vector 解析器相乘，组合阶段不得再次乘一遍。

### 3.2 渲染时的决策

```mermaid
flowchart TD
    A["已提交 Feature"] --> B{"需要测量装饰？"}
    B -->|否| C["直接由目标图层绘制"]
    B -->|是| D["读取目标图层当前样式函数"]
    D --> E{"返回可绘制样式？"}
    E -->|否| F["隐藏主体和全部辅助符号"]
    E -->|是| G["保留原始主样式序列"]
    G --> H["追加顶点或角度弧线"]
    I["可见性或过滤变化"] --> J["检查同一图层的可见性与过滤谓词"]
    J --> K{"结果仍有效？"}
    K -->|否| L["移除标签并解绑监听"]
    K -->|是| M["复用或创建测量标签"]
```

DOM 操作仅在状态同步路径发生。禁止从 StyleFunction 内创建、删除或移动标签，避免每帧重复操作 DOM。


## 4. 目标图层的默认样式与主题兼容

### 4.1 显式目标始终尊重图层

`tools.draw.targets` 或 `tools.measure.targets` 指向既有业务层时，禁止工具激活、首个结果写入、切换主题、导入结果时自动更新目标 `style`。即使同一层所有要素都是工具产生的也遵守该规则。工具不能改变同层普通要素的颜色、图例、标题、顺序或可见性。

### 4.2 自动创建的结果层设置真实初始样式

在 `tool-targets.ts` 的 `configFor` 构造叶子配置时写入 `style`，与首次数据一起提交。添加一个按需读取当前工具色的内部依赖，沿用现有 `watchToolColor` 的有效颜色或 `#3b82f6`。颜色读取必须在首个 drawend 与批量导入两条路径都可用。避免先建普通 GeoJSON 再补一次 update 导致默认色闪变和额外版本变化。

| 几何 | 自动目标初始化 | 说明 |
| --- | --- | --- |
| 点 | fillColor 与 strokeColor 使用当前工具色，pointRadius 4，strokeWidth 2 | 延续原点符号，不另加顶点 |
| 线、距离、角度 | strokeColor 使用当前工具色，strokeWidth 2，lineDash solid | 测量节点另行装饰 |
| 面、面积 | strokeColor 使用当前工具色，strokeWidth 2，fillColor 使用对应的不透明 RGB，fillOpacity 0.16 | 避免颜色 alpha 与 0.16 重复叠乘 |

通过已有 OL 颜色解析工具转换色值，复制颜色数组，不修改颜色解析器可能复用的缓存。保留原有描边 alpha。旧面色由 RGB 加固定 0.16 生成，填充回退遵循该语义。

### 4.3 CSS Token 跟随规则

已有 [integration.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/test/integration.test.ts#L1004-L1074) 验证了未自定义的测量角结果随 CSS Token、地图 target 替换与缩放变化。简单地把颜色在建层时写死会破坏这一行为。

**V1 建议按整层记录默认样式是否仍受工具管理。** 自动目标在用户首次成功提交基础样式之前，继续跟随 `--gis-map-measurement-color`。用户一旦提交基础样式，整层退出跟随，包括只调整线宽的情况。这个取舍与现有「完整样式对象替换」语义一致。取消编辑、失败的提交、修改标题、调透明度选项、切换专题和过滤都不应退出跟随。删除后重新自动创建的实例回到默认跟随状态。

| 操作 | 尚未自定义的自动层 | 已自定义的自动层 | 显式目标 |
| --- | --- | --- | --- |
| CSS 色变化 | 同步默认基础样式 | 保持 | 保持 |
| 追加结果、修改几何 | 保持跟随 | 保持自定义 | 保持业务样式 |
| 仅切换专题 | 保留跟随，专题照常覆盖 | 保持 | 保持 |
| 用户成功保存基础样式 | 退出跟随 | 保持 | 保持 |
| 关闭或切换工具 | 已完成结果继续正常显示 | 同左 | 同左 |

#### 建议的内部实现

1. 使用现有 `created` 身份判断。在 `toolTargets` 暴露内部 `owns(target)`，同时比较当前 Runtime 实例和可写目标身份。按实例存储跟随状态，销毁或解绑即清除。
2. 在 `createVectorStyling` 内维护私有 `styleWriteEpoch`。仅成功应用带 `patch.style` 的更新才推进一次，`rollback()` 恢复旧值。通过 `WritableVectorTarget` 内部只读函数读取。避免用 `layer.version` 单独判断是否改过样式，版本也会受标题、数据、过滤等变更影响。初始 epoch 为 0，首次 attach 发现已有外部样式写入时不进入跟随。
3. 每个未自定义的自动目标保留上一次工具负责的 epoch。Token 改变时先核对实例、epoch 和最近期望颜色。相同颜色不写入。通过现有 `layer.update({ expectedVersion, style })` 提交完整带新颜色的默认样式，避免直接操作 OL 图层造成 UI 和 Snapshot 不一致。
4. 同一目标只允许一个主题更新进行中。快速切换只保留最后的颜色。提交成功后只认领发起前 epoch 加一。如果当前 epoch 已经超过预期，说明有其他写入，立即退出跟随。发起前发现 epoch 不符也退出。异步回调再次确认目标实例，不能向同 ID 新层写入。
5. 版本冲突时重新读取状态。若 epoch 未变且目标仍存在，可按最新版本重试一次，之后等待下一次有效变化。若已有用户样式提交则放弃主题写入。其他失败沿用错误上报，严禁无限重试或吞掉异常。工具颜色变化不允许写回 UI Theme。
6. 首次异步建层期间若主题变化，attach 后对齐最新颜色。Token 变化只触发有限次数的图层样式更新，不调用 `DataSet.update` 或 `results.sync`。跟随更新异步化后，已有测试对颜色变化用 `vi.waitFor` 等待实际条件，保留全部颜色、几何、定位断言。

这是本设计唯一需要追踪“谁在更新默认样式”的局部机制。若实现验证发现主题写入导致打开中的样式弹窗出现版本冲突，保留已有冲突保护和重新加载入口，不能静默覆盖草稿。将此并发场景列为 T09 的独立测试。不要为此引入全局事件总线、公共 epoch 字段或工作空间新配置项。

## 5. 工具结果的渲染实现

### 5.1 按结果种类决定是否安装 Feature 样式

| 工具 | 完成后的 Feature 样式 | 辅助内容 |
| --- | --- | --- |
| draw-point / draw-line / draw-polygon | 对工具新建要素不安装 Feature 样式，交给图层 | 仅编辑期间显示控制点 |
| measure-distance | 组合函数 | 距离节点和既有标签 |
| measure-area | 组合函数 | 轮廓节点和既有面积标签 |
| measure-angle | 组合函数 | 3 个点、角弧与角度标签 |

建议将 `createToolStyles` 中用于 Draw 和 Modify 的逻辑保留为独立入口。复用现有 `angleArc` 的计算，包括 `18 × resolution` 与两侧线段长度约束。提取 `tool-result-style.ts` 处理提交后的几何装饰。先在同一模块内拆分纯函数，文件过大再移动。无需新建 npm 包。

### 5.2 实际组合函数

以下是算法草稿，`createDecorations` 为本轮新增的内部函数，具体类型以仓库安装的 OL 声明为准。

```ts
function createMeasurementResultStyle(
  target: WritableVectorTarget,
  toolId: ToolId,
): StyleFunction {
  return (feature, resolution) => {
    const resolve = target.layer.getStyleFunction()
    const value = resolve?.(feature, resolution)
    if (value == null) return undefined

    const primary = Array.isArray(value) ? value : [value]
    if (primary.length === 0) return undefined

    const extra = createDecorations(primary, feature, resolution, toolId)
    return extra.length === 0 ? value : [...primary, ...extra]
  }
}
```

实现约束如下。

- 每次执行从目标图层读取当前 StyleFunction。更新基础样式、开启时间过滤或更换专题时图层可能替换函数，安装时缓存会读到旧值。
- 每次最多求值一次。不能从组合函数中调用该 Feature 自己的 StyleFunction。保留传入的 feature 和 resolution，不把结果对象错误地当成每次渲染的 Feature。
- 返回空时不补默认色、节点或弧线。不得将空数组转回默认 Style。禁止使用 `push` 修改原始 Style 数组。
- 保留原始 Style 实例，不改变 Stroke、Fill、Image、GeometryFunction、zIndex 或缓存。只创建自己拥有的装饰。无可解析主描边时保留主几何，跳过依赖它的辅助符号，避免被设为透明的线重新出现。
- V1 内置 Vector 主体通常只有一个 Style。对多 Style 返回值保留全部顺序，按既定策略从末尾寻找有有效 Stroke 的主体，避免取到外描边。透明度为 0 的选中描边不向前寻找其他颜色替代。
- 测量节点从已解析描边复制颜色和 alpha，半径 4 px，边宽 2 px。折线使用全部坐标，面使用各环去掉闭合重复点后的坐标。沿用原辅助符号层次，角弧在节点之下。角弧沿用解析后的描边颜色、宽度与线型。
- 角弧依赖当前几何及分辨率。零长度边、不到三个有效点等退化情况不抛异常，不绘制无效弧，沿用现有工具校验。缩放后弧线与标签使用同一个几何计算函数。
- 使用按主 Style 实例缓存的装饰模板时，保证模板不闭包捕获特定 Feature 或 target 的 geometry。可复用顶点的 GeometryFunction。弧线可按 Feature、几何对象、geometry revision、resolution 和主 Style 身份缓存最近一次结果，禁止全局无界 Map。主样式变化要自然失效。

### 5.3 结果索引与样式卸载

当前 `createToolResultIndex.sync` 通过 `old?.feature !== feature` 判断对象是否变化。[vector-data-sync.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/geojson/vector-data-sync.ts) 会在 DataSet 更新时重新解析全部 Feature，并支持回滚。处理以下场景。

1. 新对象按工具类型安装或跳过组合函数。同对象重复同步且工具类型未变时不反复 `setStyle`。同 ID 的距离与角度都是 LineString，工具类型变化必须重新判定。
2. 可将索引回调调整为 `updated(entry, previous?)` 和 `removed(entry)`，拿到旧对象以释放绑定。当 ID 相同且对象或工具类型改变，先解绑旧对象，再给新对象安装。核对所有内部调用点。
3. 每个工具拥有的绑定记录安装前的 Feature 样式和本次安装的函数。清理时只在当前样式仍是该函数的条件下恢复，避免清除第三方后续写入。普通业务 Feature 不安装也不清理任何样式。
4. 使用原有工具标识、结果 ID、几何匹配和 target 校验。标签额外要求合法测量工具、有效单位及有限值。保留跨目标重复 ID 的既有处理规则，测试导入重复 ID 失败后原结果仍可渲染。
5. 删除、清空、移除目标、导入回滚、销毁均必须走释放路径。`results.clear()` 当前只是清空 Map，需要在清理前遍历已拥有的绑定，或使 clear 调用同一卸载函数。清理失败不阻止其余资源释放。
6. 源数据替换期间沿用 `isReplacingVectorData` 保护。由已提交的数据订阅同步索引，避免在 source 的瞬时 clear 事件中删除标签、提交空状态或清除其他要素样式。


## 6. 测量标签与过滤保持一致

### 6.1 复用既有过滤谓词

[geojson-layer.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/geojson/geojson-layer.ts) 已把 `vector.matchesFeature` 传给搜索，同时向工具提供 [WritableVectorTarget](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/common/layer-binding.ts)。将这一谓词也传到可写目标，避免复制一套时间解析和专题规则。它属于 adapter 内部能力，无需修改公共 LayerInstance。

建议为内置 GeoJSON 的可写目标补充以下内部接口。同步修改所有构造点与测试 fixture，避免在生产代码中用可选链默默跳过过滤。

```ts
interface ResultPresentation {
  matchesFeature(feature: Feature): boolean
  getStyleWriteEpoch(): number
  onFilterChange(listener: () => void): () => void
}
```

`matchesFeature` 包含时间和图例过滤。逻辑可见条件还要检查该目标仍绑定当前数据源、Feature 仍在源中、图层有效可见且结果有效。父组显隐由现有 OL 图层有效可见性传播。保留显式隐藏子层后再展开父组的行为。

- 仅为测量工具创建结果标签，单位严格匹配距离 m、面积 m²、角度 °。数值须有限，不能用真假值排除合法的 0°。
- 草图标签使用原来的独立键，按工具会话管理。目标刷新不得删除另一个会话的草图标签。
- 图例过滤未启用时，未命中规则仍可使用现有基础样式。不能简单用「没有命中规则」推断要素不可见。
- V1 定义的隐藏条件包含图层与父组显隐、时间过滤、图例过滤和结果删除。仅调整填充或描边 alpha 不代表隐藏标签。整层 opacity 为 0 时建议隐藏结果标签，恢复到正数后重新显示。该条属于新增行为，单独覆盖测试。

### 6.2 订阅与更新顺序

Core 的 `setLegendFilter` 和 `setTimeFilter` 会推进版本，但基线 [layer-instance.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/layers/layer-instance.ts) 使用无参数 `changed()`，不能假设每次都有带图层 ID 的 update 事件。仅靠 `app.layers.subscribe` 处理过滤存在漏刷风险。

| 触发条件 | 建议实现 | 禁止的副作用 |
| --- | --- | --- |
| DataSet 提交 | 延用 data.subscribe → results.sync，更新绑定、几何和标签内容 | 在更新参与者 apply 阶段发布临时结果 |
| 叶子或父组显隐 | 保留 OL change:visible 的同步处理，只刷新目标标签 | 推迟到下一帧导致原同步测试失败 |
| opacity 跨过 0 | 监听 change:opacity，按是否跨零决定刷新 | 拖动透明度时每帧重建标签 |
| 时间过滤增加、修改、清空 | 在 setTimePredicate 后通知目标检查匹配状态 | 只比较是否存在谓词，漏掉同一函数引用下范围变化 |
| 图例过滤改变 | 在 setLegendFilter 更新后通知 | 在标签侧重复计算数值分段 |
| 活动专题变更、规则内容变化、过滤被清除 | 在 Vector 的 prepareUpdate.apply 与 rollback 后安排本目标复核 | 只比较图例 ID，漏掉同 ID 规则修改 |
| 单纯基础样式保存 | OL 重新绘制并读取新主样式 | 重新写 GeoJSON、重建结果索引、重复发送结果变化事件 |
| 删除、清空、换源、解绑、销毁 | 删除 Overlay、解绑监听和样式，失效待执行任务 | 已释放目标在异步回调中重新创建标签 |

实现 `onFilterChange` 时按目标合并同一轮过滤通知。可以使用一个挂起标记加 `queueMicrotask`，回调读取当前最终谓词，先核对仍为同一目标且未销毁。apply 后发生 rollback 时以最终状态为准。数据处于替换中时跳过中间状态，在完成或回滚后安排一次对账。不得在过滤回调中递归写入过滤器。显隐变化保留同步调用，复用现有测试中立即读取 Overlay 数量的约定。

### 6.3 只更新受影响的结果

- 在现有结果索引旁维护按目标查找的结果集合，或在每个 attached 条目维护测量结果 ID 集合。登记、替换、删除、清空必须成对处理。过滤变化遍历该目标的测量结果，不重新扫描整个业务数据源。
- 仅可见性改变时，已显示且仍匹配的标签无需重新布局。可见变隐藏时执行现有 `removeMeasurementLabels`，同时解除旧 postrender 回调。隐藏变可见时用最新几何和数值重建标签。
- 数据更新必须刷新现有文字、锚点和测量值。面积继续使用内部点，测距保留起点、中间累计和总计，测角继续处理缩放与避让。只存在一个结果不代表只有一个 Overlay。
- 选中状态的有效性沿用 Core 的选择协调机制。测试中断言被过滤要素不能残留高亮或继续操作。若实测有缺口，优先复用 `canSelectFeature` 和现有选择清理流程，避免 DOM 标签代码主动管理全局选中状态。

## 7. 文件级修改清单

路径均相对于仓库根目录。按职责分批提交，下面的新增模块名为建议，保持仓库既有命名习惯即可。

| 文件 | 修改内容 | 回归重点 |
| --- | --- | --- |
| [tools/tool-targets.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-targets.ts) | 自动叶子配置带初始样式，提供实例级 ownership 判断 | 显式目标不被重写，角度创建和并发首次写入不变 |
| [layers/common/layer-binding.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/common/layer-binding.ts) | 在内部 WritableVectorTarget 提供过滤谓词、样式写入计数和订阅 | 排查所有构造处和 mock |
| [layers/geojson/vector-styling.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/geojson/vector-styling.ts) | 复用 matchesFeature，提供过滤通知，基础样式写入计数随事务回滚 | 不改变普通 Feature 规则、缓存、noData 和主题分类 |
| [layers/geojson/geojson-layer.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/geojson/geojson-layer.ts) | 仅对可写内联目标接入上述内部方法 | URL 图层与只读目标维持现状 |
| [tools/install-ol-tools.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/install-ol-tools.ts) | 编排会话、绑定和标签刷新，撤销覆盖主体的旧回调 | 不在这个长文件内继续堆放样式细节 |
| [tools/measurement-display.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/measurement-display.ts) | 复用角弧、节点与标签计算，区分临时样式与结果装饰 | 几何退化、投影、标签位置和清理 |
| [tools/tool-result-index.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-result-index.ts) | 传递旧条目、提供按目标访问或维护索引，统一释放 | 同 ID 换对象、同对象换工具、导入回滚 |
| `packages/adapter-ol/src/tools/tool-result-style.ts`（新增） | 组合主样式、顶点和角弧，管理受控 Feature 样式的恢复 | 数组不可变、空结果、单次求值 |
| `packages/adapter-ol/src/tools/tool-default-style.ts`（建议新增） | 自动目标初始样式与 Token 跟随队列 | 用户修改优先、异步冲突、同 ID 层替换 |
| [tools/tool-interaction-session.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-interaction-session.ts) | 优先只调整外部传入的样式函数，保留原会话机制 | 编辑中取消、撤销、重复切换、释放 |

以下模块先作为依赖和回归边界检查。没有失败用例时保持生产代码原样。

- [tool-data.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-data.ts) 与 [tool-measurement.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/tools/tool-measurement.ts) 继续负责写入、校验和计量。不得向业务 GeoJSON properties 注入样式、缓存或 UI 偏好。
- [selection-highlight.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/interactions/selection-highlight.ts) 暂时保留独立覆盖层和工具高亮。验证取消选中后恢复正确的主样式。
- Core 的图层更新队列、样式归一化和工作空间序列化应能承载现有基础样式。插件与 Grid、Sector 的 Shader 均不属于 V1 修改面。
- `LayerStyleEditorDialog.vue` 保留当前保存、取消、冲突与重新加载。若新增测试证明编辑器回显确有错误，针对具体缺口修复，并记录触发条件。

## 8. 导出、恢复与向后兼容

### 8.1 区分三个操作

| 路径 | 预期结果 |
| --- | --- |
| `useOLTools(app).exportResults()` | 返回工具结果 ID、几何、投影和指标等数据，不携带图层样式。导入时使用目的图层的样式 |
| `captureWorkspaceConfig` 的 initial-config-only | 保存符合原始配置和实例身份条件的图层当前样式。不能据此承诺新增结果数据已经内联 |
| runtime-scene / `app.exportScene` | 使用现有持久化场景导出。需要当前几何时显式测试 `dataPolicy: 'inline-live'`，临时组和子层继续排除 |

[read-snapshot.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/state/read-snapshot.ts) 从 `layer.style` 读取运行时基础样式。[workspace-config.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/workspace-config.ts) 在两种模式下使用不同捕获路径。[workspace-persistence.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/workspace/workspace-persistence.ts) 排除临时分支并复用已有 250 ms 防抖。测试用关键字段和重建后实际渲染验证，不要求配置对象与已解析对象逐字节相同。

### 8.2 用户可见的迁移影响

- 原有 JSON 无需增加任何字段。显式目标历史上由工具统一配色的结果，升级后会跟随目标层。需要延续旧色的业务应在专用目标图层上显式配置旧色，不应强行修改混合业务层。
- 自动结果层建层时使用当前工具色。用户首次成功修改基础样式后，后续主题变化不再覆盖该层。删除重建会重新初始化。未提供跨会话保存临时绘制偏好的能力。
- 默认临时结果重载后消失符合原设计。要求跨会话保留样式与结果时，配置可写的持久化目标，并选用保存当前数据的导出方式。角度工具在当前版本无显式目标配置，V1 不扩展其路由。
- 保持结果 ID、指标计算、图层组排序、工具互斥、撤销、Snap 和投影检查。配置中不增加 `interactionStyles`、`highlightStyle` 或 `labelStyle`。


## 9. 可执行测试方案

### 9.1 最小混合数据

下面是测试用的应用配置片段。地图使用 EPSG:3857，inline GeoJSON 坐标按经纬度提供。两条线使用不同日期和分类。测量值 111.2 用于测试已有结果的标签展示，真实新增和编辑仍调用工具计算函数。通过一个目标承接测距和绘制线，验证工具不会改动普通业务要素。

```json
{
  "map": { "projection": "EPSG:3857", "center": [0, 0], "zoom": 15 },
  "tools": {
    "draw": { "targets": { "line": "routes" } },
    "measure": { "targets": { "distance": "routes" } }
  },
  "layers": [
    {
      "id": "routes",
      "type": "geojson",
      "title": "线路与测距",
      "style": {
        "strokeColor": "#ef4444",
        "strokeWidth": 5,
        "lineDash": "dashed"
      },
      "source": {
        "type": "inline",
        "data": {
          "type": "FeatureCollection",
          "features": [
            {
              "type": "Feature",
              "id": "route-a",
              "properties": { "kind": "A", "observed_at": "2026-12-01T00:00:00Z" },
              "geometry": { "type": "LineString", "coordinates": [[0, 0], [0.001, 0]] }
            },
            {
              "type": "Feature",
              "id": "measure-b",
              "properties": {
                "gisToolId": "measure-distance",
                "kind": "B",
                "observed_at": "2026-12-02T00:00:00Z",
                "value": 111.2,
                "unit": "m"
              },
              "geometry": { "type": "LineString", "coordinates": [[0, 0.001], [0.001, 0.001]] }
            }
          ]
        }
      }
    }
  ]
}
```

复用 [integration.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/test/integration.test.ts) 的挂载、取图层和销毁方式，必须启用 OL 工具并绑定地图 DOM。先确认 `useOLTools(app).get('measure-b')` 存在。若初始化时工具注册顺序导致未绑定，应补齐已就绪显式目标的 attach，保留幂等检查。禁止用测试直接调用内部回调绕开加载过程。

按以下顺序操作。

1. 初始两条线均为 5 px 红色虚线，B 额外显示端点与两枚标签。A 没有工具绑定。按实际 Feature 样式断言，不仅检查图层输出。
2. 沿用 [thematic-editor.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/test/thematic-editor.test.ts) 的合法分类配置，为 kind=A、B 设置不同颜色。断言 B 主线和节点跟随 B 的颜色，线宽不变。
3. 调用 `layer.setLegendFilter(aRuleId)`。B 无主样式、无辅助符号、无结果标签。清除后标签数量恢复且没有重复。保持同一个专题 ID 修改规则内容再验证一次。
4. 使用 `Date.parse('2026-12-01T00:00:00Z')` 作为 start 和 end 进行时间过滤。B 隐藏，切换到第二天后 B 重新出现。组合两个互斥过滤器，逐一清除，只有两个都允许 B 时才恢复标签。
5. 关闭专题和过滤，使用 `useOLTools(app).importResults` 追加同层绘制线。传入与地图一致的投影及其投影坐标。新结果不能自动继承样例的日期和 kind 字段。再次检查三条线的基础样式及普通要素属性。
6. 通过数据更新替换同 ID 的 B，断言新对象使用新几何，旧引用释放。最后销毁 app，检查地图中工具 Overlay 和监听器清空。

### 9.2 回归矩阵

| ID | 场景 | 验收断言 |
| --- | --- | --- |
| T01 | 自动绘制点、线、面保存样式 | 点大小与颜色、线宽与线型、面填充与透明度正确，结果无重复主体和常驻绘制节点 |
| T02 | 三种测量修改样式 | 主几何采用图层样式。距离和面积节点保留，角弧存在，数值及单位不受颜色变化影响 |
| T03 | 原有结果、新增结果、同 ID 编辑 | 更新前后的结果一致生效，取消编辑恢复几何，样式变更不改变数据 |
| T04 | 显式目标含普通 Feature 和多个工具 | 普通要素没有新增 Feature 样式，数据与图层配置不被工具改写，空层和混合几何不崩溃 |
| T05 | 专题命中、未命中、noData、空数组、多 Style | 复用现有规则，颜色和透明度没有二次加工，返回数组和原 Style 未被修改，每次主样式求值一次 |
| T06 | 三点测角缩放、面含内环 | 角弧与标签方向一致，无重复闭环点和多余线，分辨率变化后几何正确 |
| T07 | Draw、Modify、撤销、取消、Snap 和投影变更 | 临时控制点仅在会话内出现，完成、切换或错误后监听器释放，非法几何仍拒绝 |
| T08 | 自动层默认 CSS、替换地图 target、两个 app | 未自定义目标颜色跟随，手动设置后保持，两个 app 间不串色 |
| T09 | 快速切换主题与用户提交并发 | 用户已提交值不会被过期主题请求覆盖，失败回滚不错误脱离跟随，冲突可重新加载，旧实例回调不能改新层 |
| T10 | 图例与时间过滤交叉 | 几何、节点、弧线、结果标签及选择可用性一致，恢复后每个标签仅出现一次 |
| T11 | 父组和子层显隐、透明度跨零 | 保持原同步显隐断言，父组恢复时尊重子层显隐，零透明度不残留标签 |
| T12 | 删除、重复导入、批量回滚、换源、dispose | 无重复绑定、失效回调、悬空 Overlay 或遗留 postrender 监听 |
| T13 | 两种 Workspace 模式与结果导入导出 | 临时子树不入场景，显式层保留样式，inline-live 恢复结果，工具数据导入遵循目的层样式 |
| T14 | 选中结果时保存、过滤、取消选中 | 原有高亮功能保留，取消后出现最新主体样式，过滤后无悬空选中 |
| T15 | 样式编辑器保存、取消、并发冲突 | 草稿不提前污染地图，保存后真实渲染改变，失败时基础样式、过滤及标签一起恢复 |
| T16 | 同层 1 万条业务记录加少量测量记录 | 单纯改色没有 DataSet 写入、全量结果索引同步或主体 Feature 重建。记录渲染耗时与标签数 |
| T17 | 自动层首次建层与导入并发 | 原分组、首次 seeded 数据、zIndex 和唯一 ID 保持，首条结果不会重复创建或丢失 |

### 9.3 测试落点与故障注入

- 新建 `packages/adapter-ol/test/tools/tool-result-style.test.ts`。覆盖单个 Style、冻结数组、空结果、顶点、角弧与原样式恢复。对主样式函数做调用计数，确保测量组合没有递归。
- 新建 `packages/adapter-ol/test/tools/tool-result-visibility.test.ts`。使用真实 GeoJSON 和 OL Map 测试过滤、解绑、复用和回滚。用 `vi.spyOn` 统计 addOverlay、removeOverlay、DataSet 更新与样式求值次数，按结果标识筛选，避免把 Popup 或草图计入。
- 扩展现有 [integration.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/test/integration.test.ts) 与 [tool-safety.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/test/tools/tool-safety.test.ts)。保留原有角弧颜色、节点、面积和标签行为。将依赖固定数组下标的检查改为按符号用途查找。测试必须在真正提交后取当前 Feature。
- 用一次性失败的后续 OL setter 模拟基础样式已经 apply、共同属性写入失败的路径。验证 [create-layer-handle.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/layers/common/create-layer-handle.ts) 的逆序回滚，检查样式、epoch、过滤和标签恢复。另测 `expectedVersion` 冲突在进入引擎前被拒绝。
- UI 回归复用 [layer-style-editor.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/test/layer-style-editor.test.ts)、[ol-tools-ui.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/test/ol-tools-ui.test.ts)、[workspace-config.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/test/workspace-config.test.ts) 和 [workspace-workflow.test.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ol-vue/test/workspace-workflow.test.ts)。优先增加一个从弹窗保存到结果 Feature 样式断言的跨模块用例。
- 性能对照使用同一浏览器、数据、视图和 DPR，在修改前后各预热后重复操作。报告样式保存至下一次地图渲染的中位数和 P95、Overlay 数量与 DataSet 写入次数。禁止把 OL 正常重新绘制可见要素等同于重新解析数据。未取得基线前不承诺固定毫秒阈值。

## 10. Codex 实施顺序与命令

### 批次 A · 复现并锁定契约

- [ ] 核对执行分支与分析基线的差异，优先读已变更函数。保留现有用户改动。记录 Node、pnpm、基线测试及未通过项。
- [ ] 增加 T01、T02、T04 和 T10 的最小复现。在原实现上记录具体失败断言。若过滤风险无法复现，保留通过的回归测试，避免引入冗余订阅。
- [ ] 记录原角度测量 CSS 跟随、父子层同步显隐和面积节点用例，作为兼容性基线。

### 批次 B · 主体渲染与默认样式

- [ ] 接入自动建层初始样式，显式目标保持原值。拆分草图、编辑和结果样式入口，补齐 T01–T07。
- [ ] 实现 §4 默认色跟随与冲突保护，覆盖 T08、T09、T17。按实例释放资源。
- [ ] 验证同 ID 新 Feature、重复同步、释放、数据回滚。不要让中间提交在默认自动目标上永久丢失原有样式。

### 批次 C · 标签可见性

- [ ] 对已复现的问题接入共享过滤谓词与目标级通知，保留同步显隐。
- [ ] 完成 T10–T12、T14。检查数据替换、导入和观察者失败路径。多次过滤恢复后监听器及 Overlay 数量应稳定。

### 批次 D · 回归、文档和交付

- [ ] 跑 T13、T15、T16、全量测试、类型检查、构建和浏览器验收。记录基线与本次新增失败的区别。
- [ ] 更新现有工具使用说明，写明完成后样式来源、默认色退出条件、临时层生命周期和导出差异。
- [ ] 交付修改文件列表、失败用例修复前后对照、兼容性变化、性能记录、未执行项与原因。分批保留可单独回退的变更。

### 建议执行命令

仓库 [package.json](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/package.json) 声明 pnpm 12.14.0、Node ≥ 20.19.0。实际使用满足当前工具链要求的 Node 版本。根 [vitest.config.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/vitest.config.ts) 将 workspace 包映射到源码并使用 jsdom。

```bash
git status --short
git rev-parse HEAD
node --version
pnpm --version
pnpm install --frozen-lockfile

# 修改前先跑现有相关用例
pnpm exec vitest run packages/adapter-ol/test/integration.test.ts packages/adapter-ol/test/tools/tool-safety.test.ts packages/adapter-ol/test/thematic-editor.test.ts

# 新增测试后按目录执行
pnpm exec vitest run packages/adapter-ol/test/tools packages/adapter-ol/test/integration.test.ts
pnpm exec vitest run packages/ui-vue/test/layer-style-editor.test.ts packages/ui-vue/test/ol-tools-ui.test.ts packages/ui-vue/test/workspace-config.test.ts packages/ol-vue/test/workspace-workflow.test.ts
pnpm exec vitest run packages/core/test/layer-updates.test.ts packages/core/test/layer-update-plan.test.ts packages/core/test/app-state.test.ts

# 仓库全量检查
git diff --check
pnpm check

# 单独终端启动浏览器验收
pnpm --filter @gis-kit/example-basic-vue dev
```

`pnpm check` 按顺序运行 lint、质量基线、格式、类型、测试和构建。若某一步提前退出，单独执行尚未运行的 `pnpm typecheck`、`pnpm test`、`pnpm build` 等项目并报告结果。不要用全仓格式化掩盖无关历史差异。检查新建文件是否纳入提交范围。

### 浏览器验收

1. 先在示例中绘制点、线、面并进行三类测量。通过真实图层样式入口逐一保存，截取未选中状态的修改前后效果。测试浅色和深色主题。
2. 将自动测量层调整为红色 5 px，切换主题、调整地图缩放、再次测量、编辑旧几何。检查节点、标签、总计和删除按钮。
3. 加载 §9.1 夹具，切换专题和时间过滤，分别验证仅业务线可见、仅测距可见、全部隐藏和全部恢复。按需使用本地测试入口，不把测试夹具硬编码进默认示例。
4. 连续执行 20 次过滤与恢复、10 次显隐和一次挂载切换，记录标签及事件监听数量。卸载后清空工具资源，重新挂载无重复结果。
5. 对显式层执行保存、导出、重新初始化并比对实际样式。验证临时组按策略排除。jsdom 无法替代实际地图像素、标签布局和鼠标交互验收。

## 11. 后续样式问题的修改边界

### 11.1 V2 图层级高亮

在 [LayerConfig / LayerUpdate / LayerAppearance](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/types/layer.ts) 增加可选的 `highlightStyle`，沿用 [LayerCapabilities.styling](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/types/layer-handle.ts) 提供各渲染器支持的高亮属性。首批只承诺已实现的能力。普通图层通过现有 Overlay 绘制，Grid 和 Sector 沿用各自独立高亮通道。

| 位置 | 后续改法 | 必须验证 |
| --- | --- | --- |
| Core | 初始化缺省使用适配器默认值，update 省略不变，非空对象整体替换，null 清除自定义值。补配置校验、Schema、更新计划、回滚、Snapshot、两条导出路径 | 清除后不从初始配置意外恢复旧覆盖值 |
| [Vector selection](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/adapter-ol/src/interactions/selection-highlight.ts) | 按当前选中 layerId 和支持能力解析，已选中时修改样式立即刷新 | 不重新触发 select，不污染 Feature 主样式 |
| [Grid shader](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ol-extensions/src/grid/grid-program.ts) | 将高亮颜色与宽度常量改为独立 Uniform。明确维持现有内描边，检查高 DPR、小格及旋转 | 不改变相邻普通网格的居中描边、覆盖归属与裁剪 |
| [Sector renderer](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ol-extensions/src/sector/renderer.ts) | 让高亮 pass 读取颜色和线宽，同时更新视口裁剪 padding | 粗线边界不被截断，高亮修改不重建业务实例或主题色缓冲 |
| OL 插件 | 让高亮样式更新走提交和失败恢复路径，检查当前 applyStyleAsync 只接收 style、legend 的限制 | 修改高亮与样式、专题同时提交时保持原子性 |
| UI | 现有样式对话框增加按能力显示的高亮页，草稿独立、共用一次保存，提供恢复默认 | 缺少高亮能力不展示，无须新增全局看板入口 |

### 11.2 后续标签、校验与 UI

- 测量标签配置按目标层能力开放。一个显式目标可能同时包含普通要素、绘制结果与测量结果，标签样式只作用于已识别测量结果。等实际需求明确后再决定是否推广到通用要素标注。
- 统一公共样式字段的含义。当前 [Core 校验](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/core/src/config/layer-config.ts) 要求正线宽，[Grid 独立 SDK](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ol-extensions/src/grid/grid-style.ts) 允许零。公共配置暂以 `strokeOpacity: 0` 表达关闭描边。若未来允许零，需验证 OL Canvas 和 WebGL 均能真正关闭描边，并同步类型约束、Schema、UI 与测试。
- UI 优先使用适配器已解析的样式及描述。集中检查 [BaseStyleEditor.vue](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/features/layer-manager/BaseStyleEditor.vue) 与 [layer-symbol.ts](https://github.com/flyFishHy/create-gis-app/blob/14fd1925d90ea452c0c4f90a4281b6e53312af36/packages/ui-vue/src/features/legend/layer-symbol.ts) 默认值回退。混合几何当前可能回退到面描述，不宜据此禁用实际支持的点或线渲染能力。
- 只有出现跨会话复用临时工具默认样式的明确需求时，才追加工具偏好配置。不得通过去掉 transient 顺带保存用户的全部测量数据。

## 12. 合并与回退条件

**合并前必须能证明** 已完成要素服从目标图层、测量辅助信息完整、过滤状态同步、主题不覆盖自定义样式、显式目标可以按指定导出策略恢复。测试失败时准确区分旧问题和本轮回归，每项未验证的浏览器行为单独列出。

若上线后出现异常，先按目标类型和触发事件定位。标签异常优先回退批次 C，默认色同步异常优先检查批次 B 中的跟随队列。若必须整体回退主体渲染，连同自动建层默认值和样式绑定释放逻辑一起回退，避免两套机制同时生效。V1 沿用现有配置格式，无需迁移历史工作空间。已导出的显式样式仍属于合法 LayerStyle。

**交付判断**　同一个目标层上的普通线、绘制线与测距线应得到同一套业务渲染规则。用户通过一次样式保存就能改变它们的主体外观，测量专属的节点、角度弧线和标签继续正常工作。

