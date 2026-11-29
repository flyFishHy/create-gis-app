# create-gis-app 第二轮架构审查与收尾重构方案

> 审查基准：main / `e945687e3fec79cb1147ed8a124d8c19626f1328`（大颗粒度重构）  
> 范围：core、ui-vue，以及与 adapter-ol 的契约衔接  
> 用途：作为 Codex 分批实施的设计与验收依据  
> 性质：基于 GitHub 关键源码与测试源码的静态审查，未执行构建、测试或性能基准；本文中的新增接口为建议设计，不是已经存在的 API。  
> 原设计文档：`packages/core/doc/create-gis-app-P0-layer-refactoring.md`、`packages/ui-vue/doc/create-gis-app-ui-vue-refactoring.md`。本方案只处理剩余问题，不重新实施已完成的重构。

## 当前收尾验收记录

验收日期为 2026-11-28，基线为 `605378ee1639fd2e473f365f494f474212e68b53` 及当次工作区改动。第 1–24 节保留原审查基线和设计建议。

| 范围 | 当前结果与兼容决策 |
| --- | --- |
| C-01 图层操作 | `LayerInstanceImpl` 持有单层状态与更新队列，已移除逐方法转发的 `LayerOperations`。分组显隐和 zIndex 由纯计划计算，引擎副作用继续通过共用执行器补偿。原图层实例入口可继续使用。 |
| C-02 图层能力 | 能力契约独立于 Handle 组合。现代分组能力优先，空组会被类型拒绝或在运行时视为缺失。旧式平铺方法保留原句柄的 `this`，也允许旧插件只实现部分方法。 |
| C-03 与 U-02 排序路径 | `layers.move()` 支持同级和空组移动，Runtime 将组内后代投影为连续绘制顺序。Vue 拖拽和键盘排序已接入。旧 `setOrder()` 继续允许扁平交错顺序，初始 zIndex 和已有 zIndex 更新语义按原契约处理。 |
| C-04 组透明度 | `layers.getOpacity()` 区分统一值、混合值和不可用。分组写入需所有叶子具备同步透明度能力。失败逆序补偿，成功后提交版本。已提交后的快照异常另报 `app:error`，重试仍失败时省略本次更新事件。旧插件的单图层选项更新与自定义 OL `prepareUpdate` 继续可用。 |
| C-05 与 V-01 适配器验收 | 内置 OL 图层保留类型化配置与工厂预检。Heatmap 测试覆盖专属参数、写入补偿和资源清理。此前已用临时浏览器验收页确认 WebGL 实际渲染、半径更新和显隐，当前保留自动化用例。 |

现有生命周期回归还覆盖分支首次快照失败、挂载时父组显隐变化和销毁期间排序。Core 插件模板通过基于包声明的独立类型检查。本次相关源码通过额外质量检查。全仓 `lint:quality` 仍有 72 个错误及 46 条警告，错误集中在 `packages/ol-extensions/src/sector`，可单独验收。

本次 `pnpm check` 通过，51 个测试文件共 243 个用例全部通过，Core、OpenLayers 适配器、Vue UI、扩展包及示例均成功构建。C-01 至 C-04 按上表列出的兼容范围通过验收。

U-01 TimePicker 状态解耦暂缓。图例 Reset、完整 Runtime 导出、Timeline 和快照性能优化按后续需求排期。C-06 保持现有 `APP_INVALID_STATE` 与 `reason: 'busy'` 契约，ResourceScope 工厂与更多类型化快照字段仍可按消费者需求推进。

## 1. 总体结论

当前架构方向正确。LayerTree、暂存创建、Group 非引擎节点、Vue UI 生命周期拆分、面板配置驱动及布局路由已取得实质进展。下一轮应该做契约收尾和可复现缺陷修复，而不是再次全仓大规模搬迁文件。

重点解决三件事：

1. Core 图层领域的状态、拓扑、事务和能力职责真正分离，避免 LayerInstance 与 LayerOperations 的重复代理。
2. Group 排序、显隐及批量更新由 Runtime 统一定义；能力契约与旧 Handle 的兼容层分离。
3. UI 消费 Runtime 的只读投影，通过公开 API 表达操作意图；时间选择与播放功能不侵入 UI 基础设施。

完成后使用 Heatmap 与 Timeline/轨迹 Demo 验证扩展性，再按实测决定性能优化。不要将文件数量、类数量、代码行数或设计模式数量作为验收指标。

## 2. 前一轮设计落实情况

### 2.1 Core

- 已完成：独立 LayerTree；Group 不再伪造 MapLayerHandle；新增 getTree/getChildren/getLeaves；LayerInstance 参数对象；图层暂存、ID 预留、attach 后完整发布；ownVisible、parentId、childIds、zIndex 进入正式类型。
- 部分完成：LayerService 拆分为 creation/tree/operations；引擎失败补偿与版本检查；Capability 新旧接口兼容；defineLayerType 专属配置标准化。
- 尚需收尾：LayerOperations 集中了旧 Instance 的大部分职责；Capability 使用 Pick 从胖接口逆向定义；Group 排序语义未收敛；metadata 通用属性尚未类型化；ResourceScope 公开工厂及 busy 错误契约未落实。
- 暂不要求：AppState 按领域增量刷新、完整 Runtime 配置导出、全局时间服务。

### 2.2 ui-vue

- 已完成：VueUIAdapter 生命周期瘦身；createUIContext；PanelHost/PanelRegion 消除具体面板 ID 分支；keepMounted；layout-regions 路由；工作区保存模块与防抖；部分 Feature Composable。
- 部分完成：Feature 目录；内置功能注册；TimePicker 状态拆出；LayerManager Snapshot 消费；图例编辑会话。
- 尚需收尾：TimePicker 特殊状态仍穿过装配入口；Group 透明度及排序仍由 UI 协调；图例重置基准不稳定；工作区保存范围仍有限；TimePicker 只做了实现拆分，未改变复杂的产品配置模型。
- 尚未实施：Timeline MVP。本轮以真实扩展验证为后续阶段，不将完整时空平台列为重构前置条件。

## 3. 优先级及实施约束

- P0：确定的契约矛盾、可能破坏数据一致性的缺陷、阻塞扩展的基础设计。应在新增复杂图层前处理。
- P1：可维护性和体验问题；有明确消费者时处理，不阻塞功能开发。
- P2：性能、完整场景导出、目录清理等需要需求或数据证明的优化。
- 保留现有公共 API，新增 API 必须有具体使用场景；旧接口标记 deprecated 前先迁移内部消费者。
- Core 不依赖 Vue、OpenLayers 或具体地图引擎。ui-vue 不直接依赖 adapter-ol。
- 不新增 IoC、全局 CommandBus、CapabilityRegistry、全局 ClockManager 或深层继承。
- 每个 PR 先补能失败的回归测试，再改实现；独立通过仓库现有检查脚本。不要修改测试来掩盖原有行为退化。
- 所有下面的行号对应审查提交，重构后以符号定位为准。

## 4. C-01：LayerInstance 与 LayerOperations 职责重复（P0 收尾）

### 4.1 源码依据

- `packages/core/src/layers/layer-instance.ts`：约 112 行，构造 LayerOperations，绝大多数 getter 和方法为一对一委托。
- `packages/core/src/layers/layer-operations.ts`：约 468 行，拥有 currentStatus、currentVisible、inheritedVisible、currentTitle、currentVersion、currentLegend、currentStyle、currentZIndex、updates、disposal 等所有状态，同时承担跨图层显隐、排序、能力读取、更新、销毁及兼容 metadata。
- `packages/core/src/layers/layer-service.ts`：仍承担排序、位置查询、选择校验、事件与状态批处理。
- `packages/core/src/layers/layer-creation.ts`：已独立创建事务，保留。

问题不是文件过长，而是状态所有者与行为对象分离没有带来独立职责；LayerInstance 只是另一层代理。Group 的递归操作依然由单图层操作对象负责，形成 children()/leaves() 回调之间的相互依赖。

### 4.2 目标职责

```text
LayerService           公开门面、操作协调、事件发布
LayerTree              节点身份、父子关系、遍历、拓扑修改
LayerInstanceImpl      单图层状态、生命周期、版本、单图层更新队列
LayerCreation          配置准备、ID 预留、暂存、attach、发布、资源回滚
layer-visibility.ts    纯显隐投影和变更计划
layer-order.ts         纯排序校验、兄弟顺序、叶子渲染投影
layer-engine-effects.ts 引擎副作用执行及反向补偿
layer-capabilities.ts  能力获取及旧接口适配
```

不要求新增 LayerStateManager、LayerMutationManager 等类。单图层状态继续只有一个所有者；可以将 LayerOperations 中的单图层行为合回 LayerInstanceImpl，或保留一个真正独立且有价值的内部执行器，但不能维持完整的镜像转发接口。

### 4.3 推荐实施步骤

1. 为当前显隐、排序、版本检查、legacy update、dispose 的组合行为建立特征测试。
2. 从 LayerOperations 提取 `prepareVisibility` 与 `prepareOrder` 的纯计算。输入为只读节点状态，输出为显式变更计划，不直接修改引擎或发事件。
3. 在 LayerService 的操作协调路径执行计划：验证受影响节点、执行引擎副作用、成功后提交领域状态、最终通知观察者。
4. 合并 Instance 与 Operations 中剩余的重复状态/转发逻辑。公共 `LayerInstance` 签名保持不变。
5. `LayerInstance.setVisibility()` 等旧入口必须委托同一个 Runtime 协调路径，不能留下两套写入算法。暂存阶段需要独立内部入口，不向外发布事件。
6. 避免把 LayerCreation 的多个回调机械替换为另一个大对象；仅缩减实际重复的端口。

建议内部计划形态（示意，不要求照抄）：

```ts
interface VisibilityChange {
  readonly id: string
  readonly before: boolean
  readonly after: boolean
  readonly inheritedAfter: boolean
}
function projectVisibility(tree: ReadonlyLayerTree, id: string, ownVisible: boolean): readonly VisibilityChange[]
```

执行顺序：prepare -> validate -> engine effects -> commit -> notify。不要在纯函数中读取 Vue Ref 或执行 Handle 方法。

### 4.4 验收

- 父 Group 隐藏后修改子节点 ownVisible；重新显示父 Group 时子节点恢复正确意图。
- 嵌套 Group 的有效显隐与版本、事件在提交后一致。
- 第 N 个 Handle setter 抛错，之前已经尝试的副作用逆序补偿，领域状态不提前提交；补偿失败可观察且报告 cleanupErrors。
- update 与 dispose 交错时不能操作已销毁的 Handle。
- 无重复的状态副本、写入入口或纯转发类；不以减少行数作为唯一目标。

## 5. C-02：真正的 Capability Composition（P0）

### 5.1 当前问题

`packages/core/src/types/layer-handle.ts` 仍包含 identify/getFields/getStyle/getTimeFilter/setTimeFilter 等大量可选方法，同时增加 `capabilities?: Partial<LayerCapabilities>`。Capability 又通过 `Pick<MapLayerHandle, ...>` 定义，继承了原方法的可选性；甚至空对象也可能通过类型检查。`layer-capabilities.ts` 的 `handle?.capabilities?.[key] ?? handle` 在缺少能力时直接返回整个 Handle，不能准确表达不支持。

`adapter-ol/src/layers/common/create-layer-handle.ts` 已经支持 options.capabilities、prepareUpdate、validateOptions，这是正确基础，但还同时暴露 `commitUpdate` 和 `update: commitUpdate`。

### 5.2 目标契约

先定义独立能力接口，再组合 Handle。示例：

```ts
interface AttributeCapability {
  getFields(): readonly LayerField[]
  getFieldValues(field: string): readonly LegendValue[]
}
interface TemporalCapability {
  getTimeDimensions(): readonly LayerTimeDimension[]
  getTimeFilter(): LayerTimeFilter | undefined
  setTimeFilter(filter: LayerTimeFilter | undefined): void
}
interface LocationCapability {
  getDataLocation(): MapLocation | undefined
}
interface StylingCapability {
  getStyle(): LayerStyle | undefined
}
interface LayerCapabilities {
  attributes?: AttributeCapability
  temporal?: TemporalCapability
  location?: LocationCapability
  styling?: StylingCapability
  feature?: FeatureCapability
  legend?: LegendCapability
}
interface MapLayerHandle {
  readonly capabilities?: Readonly<LayerCapabilities>
  setVisible(visible: boolean): void
  setZIndex(zIndex: number): void
  commitUpdate?(patch: EngineLayerPatch): undefined
  dispose(): void | Promise<void>
  getMetadata?(): Readonly<Record<string, unknown>>
}
```

Feature、Legend 可进一步区分只读解析和可写过滤能力，因为静态瓦片图例不一定支持过滤；不要为了强制所有方法存在而给不支持的图层添加空实现。只有完整支持某个契约才声明该能力。具体细分以现有消费者为准。

### 5.3 兼容策略

- 迁移期间保留 `LegacyLayerHandle` 的旧可选方法，或在公共 Handle 上明确标记兼容字段；内部统一通过 `resolveLayerCapability(handle,key)` 获取规范化能力。
- 新接口优先；旧接口仅在对应必需方法存在时适配，缺失返回 undefined，不返回整个 Handle。
- 旧方法必须以原 Handle 为 this 调用，不能简单解构丢失绑定。
- 不将原生 Handle 暴露到业务层。公开访问可先使用现有 Instance 方法，并新增 `supportsCapability(key)` 或可序列化能力描述；如需 getCapability，返回受 Runtime 生命周期/版本/事务保护的 facade，而非 adapter 原始对象。
- 新写能力统一通过 Runtime mutation 路径；不能绕过 busy 检查、版本管理、选择失效和状态更新。
- 首先迁移 OL 的 GeoJSON、XYZ、WMS、WMTS 及现有第三方 Handle 测试；再根据实际兼容要求决定删除旧方法的时间。不要一次性断开旧 Adapter。

### 5.4 验收

- 类型测试：不完整 TemporalCapability 不可声明为完整时间能力；纯静态图例不被错误标记为可过滤。
- 运行测试：无 attributes 的瓦片层不会被 UI 当成属性图层；无 temporal 时操作明确报不支持。
- 第三方 legacy Handle 仍可运行；this 绑定正确；现代能力优先。
- 新增 Heatmap 时不修改 GISAppImpl、LayerTree、LayerInstance、LayerService 的图层类型分支（若新增真正通用领域能力则另行评审）。

## 6. C-03：Group 排序及渲染顺序的唯一规则（P0）

### 6.1 源码问题

排序分散于 `LayerTree.snapshot()`（按最大子节点 zIndex 计算 Group 排序）、`LayerOperations.prepareOrder()`（Group 区间分数投影）、`LayerService.setOrder()`（扁平 ID 顺序、归一化 zIndex）、`ui-vue/features/layer-manager/layer-tree.ts`（UI 树展开）。

`setOrder(ids)` 只校验所有注册 ID 恰好出现一次，不校验 Group 子孙是否形成连续渲染区间。调用者可以传入 A1、B1、A2、B2 这种跨组穿插的叶子顺序；树展示却仍按 Group 聚合。这是契约不一致，不只是代码风格。

### 6.2 拍板语义（建议）

- Group 为连续渲染区间；兄弟节点有明确顺序，Group 内子树整体移动。
- 初始配置允许已有 zIndex 和 Group 基准区间语义，明确冲突配置的处理方式：推荐规范化或结构化拒绝，不应默默出现穿插。若历史业务依赖穿插，先记录兼容模式并迁移，不在本 PR 静默改变行为。
- 显式排序后所有叶子图层 zIndex 归一为 0..N-1，Group zIndex 为派生展示值，不直接写引擎。
- 渲染顺序由 Core 统一投影；UI 可以倒序展示，但不得重新定义渲染规则。
- 现阶段只支持同级移动，不提前实现跨父级拖放、自动重建树。

### 6.3 API 与算法

```ts
// 建议 API，明确 before/after 是运行时从底到顶顺序
app.layers.move(id, { targetId, position: 'before' })
```

1. 校验源目标存在、同一父级、均 active，检查涉及叶子的 busy 状态。
2. 在纯计划中计算新的兄弟顺序和 DFS 叶子顺序；不得修改当前树。
3. 应用 adapter.setLayerOrder 和叶子 setZIndex。保存真实旧渲染顺序与 zIndex，用于失败补偿（不能盲用 Map 插入顺序代替旧顺序）。
4. 成功后提交拓扑顺序及派生字段；按明确规则维护受影响节点版本，发布一次排序事件/快照。
5. 兼容 setOrder：定义接受的 Group 节点位置及叶子顺序；校验子树连续性，合法输入转换为同一排序计划。禁止 UI 自己展开树来构造领域操作。
6. `update({zIndex})` 与显式排序采用同一规则，避免出现两条不一致的写路径。

### 6.4 验收

- 两个 Group 各两叶子，穿插输入得到明确错误或文档规定的兼容结果。
- 嵌套组整体移动、同级叶子移动、单节点/空组（若允许）正确。
- 任意 setter 抛错后，地图顺序、zIndex、树顺序、版本和事件保持约定的一致性。
- Agent 直接调用 Core 与 UI 拖动结果一致。

## 7. C-04：Group 批量透明度及通用写入协议（P0）

### 7.1 当前问题

`ui-vue/src/features/layer-manager/use-layer-opacity.ts` 使用 Promise.allSettled 对所有叶子分别执行 update。若第三个叶子失败，前两个可能已经提交。UI 只报告错误，没有一致性保证。Agent 或其他 UI 也需要复制这段逻辑。

`LayerOperations.applyUpdate` 对现代 commitUpdate、旧 async update、Group 无 Handle 的 common update 采用不同路径。现代单 Handle 的 commitUpdate 有自己的回滚保证，但这不自动构成跨 Handle 事务。不能声称 Promise.allSettled 具有原子性。

### 7.2 建议设计

优先实现具体需求 `setOpacity(id, opacity)`（支持叶子与 Group），而不是立即建立万能 updateGroup 批量事务框架。若未来有第二个稳定的批量属性需求再提取通用原语。

```ts
interface GroupOpacityResult {
  readonly updatedIds: readonly string[]
}
// 建议，实际名称可按现有 API 风格调整
setOpacity(id: string, opacity: number): Promise<GroupOpacityResult>
```

对所有目标预校验生命周期、能力、数值范围与写冲突；捕获目标身份和旧值。现代同步可补偿适配器可实现整组提交，但必须保证版本与通知在所有引擎操作成功后统一提交。若旧异步适配器无法保证回滚，明确拒绝原子操作，或提供显式 best-effort 模式及逐目标结果，禁止默认静默部分成功。

UI 的 useLayerOpacity 仅保留滑动草稿、合并最新意图、错误提示和取消本地监听；不再拥有 Group 事务规则。对同一个叶子同时来自父组与子层的写入，需要在 Runtime 统一串行或拒绝冲突，不能只按 UI 对象建立队列。

### 7.3 验收

- 第 N 个叶子失败，现代路径下已修改叶子恢复且无成功通知；补偿失败显式上报。
- 异步 legacy 与同步组操作冲突时返回约定错误；不发生悄悄覆盖。
- 快速滑动透明度时最终值为最后一次有效意图；卸载 UI 不影响已经接受的 Runtime 操作的正确完成。
- 普通单图层 update 保持兼容；Group 不新增虚拟 Handle。

## 8. C-05：LayerConfig 类型化及 Adapter 扩展（P1，Heatmap 前完成必要部分）

`core/src/layers/define-layer-type.ts` 已通过 normalize + 泛型工厂实现具体配置类型收窄，Core 仍使用开放 `type:string`、`source:JsonValue`、`options:Record<string,JsonValue>`。后者是插件化、JSON 配置和 Agent 输入的必要边界，不应替换成 Core 内硬编码的所有 OL 类型联合。

建议由 adapter-ol 输出实际支持的配置类型；例如 HeatmapConfig 的 source、options 使用确定的类型，业务可用 `satisfies HeatmapLayerConfig` 在编译期校验。Runtime 仍然通过注册定义 normalize 对未知 JSON 做运行时验证。注意 TypeScript 类型并不能替代 JSON Schema/运行时校验。

```ts
const definition = defineLayerType<HeatmapLayerConfig>({
  normalize: normalizeHeatmapConfig,
  create: createHeatmapLayer,
})
```

适配器专属参数（radius、blur 等）不得强塞进 Core 的通用 LayerStyle；由具体图层的 validateOptions、prepareUpdate 与初始配置共享校验。对未知字段报结构化错误，避免默默忽略。`options` 更新的合并/替换规则需要文档明确。

验证：无效配置在引擎对象分配前失败；合法配置有 IDE 提示；新增图层无需 Core 类型分支；初始与更新使用一致的参数语义。

## 9. C-06：ResourceScope、busy 错误与兼容字段（P1 小修）

### ResourceScope

`core/src/index.ts` 仍直接导出 ResourceScopeImpl。新增 `createResourceScope(): ResourceScope`，保留旧类导出并标记 deprecated；迁移 adapter-ol 内部消费者。资源清理顺序保持逆序、幂等、错误聚合；不要重新建设资源管理框架。

### Busy

`layer-operations.ts` 的 assertIdle 使用 APP_INVALID_STATE + detail.reason='busy'。与此前确认的 LAYER_BUSY 不同。建议新增 LAYER_BUSY 并更新 GISRuntimeErrorCode 和测试；若已有外部消费者依赖旧 code，先文档化迁移或保留 reason 作为兼容识别。只有确实冲突的操作拒绝；排队操作和正在执行的 legacy 操作语义必须明确。

### Metadata

兼容 `childIds`、`zIndex` 至少一个主版本（具体移除版本需发布策略确认）。当前叶子 metadata.zIndex 仍可能来自引擎，Group 来自 Core；统一派生规则，避免与正式 zIndex 不一致。内部不再读取兼容字段，若初始 adapter 默认 zIndex 仍需读取，使用明确的初始状态契约，不能用 metadata 作为长期领域存储。

## 10. C-07：通用图层状态及 Snapshot（P1）

`LayerStateSnapshot` 已包含 ownVisible、parentId、childIds、zIndex，但 UI 仍读取 metadata.opacity、metadata.geometryType。将稳定跨引擎字段提升到正式只读投影，能力声明也可通过可序列化 key 列表提供；不要将整个原生对象塞入 Snapshot。

```ts
interface LayerPresentationState {
  readonly opacity: number | null
  readonly geometryType: string | null
  readonly capabilities: readonly LayerCapabilityKey[]
}
```

以上只是建议新增字段；几何类型如果存在混合几何，应明确表示而非编造单一类型。Group opacity 是统一值、混合值或不支持，不能用同一个 null 混淆全部状态；可由专门投影表达。

初始迁移保留 metadata 兼容，Core 的领域投影从明确的 Handle 状态契约生成，UI 不再使用具体引擎字段推断能力。Snapshot 保持不可变、JSON 安全、无 Vue Ref。

注意版本与通知：`LayerOperations.setLegendFilter/setTimeFilter` 修改版本并 changed，但目前 Snapshot 未显式暴露 filter 值；如果 Agent/UI 需要稳定读取这些值，可按真实消费者添加，避免整个时序帧序列进入快照。

## 11. U-01：TimePicker 状态与 UI 装配解耦（P0 小范围）

### 当前调用链

`vue-ui.ts` -> `installBuiltinFeatures()` -> `installTimePicker()` 返回 `getTimeSelection` -> `registerUIState(..., getTimeSelection, resources)` -> `extensions['vue-ui'].timeSelection`。

虽然时间状态已移出 Adapter，但 UI 基础设施仍知道具体业务字段。未来 Timeline/Trajectory 如果照此扩展，装配层和状态贡献者仍会膨胀。

### 修改方案

- `registerUIState` 只负责 panels/theme/locale/layout；不导入 TimeSelection 类型。
- TimePicker Feature 自己拥有已提交 selection，按需通过已有 `runtime.registerStateSlice` 注册独立低频状态，例如 `ui-time-picker`，订阅/注销归属 ResourceScope。
- 不创建新的全局 UIStateManager；组件草稿留在本地，已提交状态留在 Feature。
- 旧 `extensions['vue-ui'].timeSelection` 若已公开，保留一个明确的过渡适配入口；不要让通用装配层逐一感知各 Feature 的字段。兼容迁移可先保持原字段并标记迁移期限，不需要为兼容再建复杂 Registry。
- 外部业务通过受控组件 props/emits 或明确的 Feature API 接收选择结果，不默认绑定所有图层。

验收：两个 GISApp 状态隔离；隐藏/remount 后已提交值保留；销毁后无监听；新增普通 Timeline 扩展不修改 registerUIState、VueUIAdapter 或 Root；TimePicker 未应用草稿不进入全局快照。

## 12. U-02：LayerManager 数据投影与拖动职责（P1）

`LayerManagerPanel.vue` 仍使用 `snapshot + revision + app.layers.getTree()` 混合刷新；`layer-tree.ts` 将 Runtime 树转换为带实时 LayerInstance 的 UI 节点，并自己实现兄弟移动和根排序。

建议在 C-03/C-07 完成后，使用单一只读投影构建 UI tree。Runtime 负责领域排序；UI 只做显示顺序倒转、搜索过滤、展开/折叠、拖动命中。

```ts
const layers = useAppState(s => s.layers)
const rows = computed(() => buildLayerRows(layers.value))
// 用户动作：app.layers.move(id, intent)
```

如果仅由 parentId/childIds 重建树无法保持 Core 定义的兄弟顺序，应由 Core 提供有序 tree snapshot；不要创造第二套排序规则。`revision` 只保留确有必要的本地刷新意图，不作为领域数据变更的常规触发器。

将鼠标/Pointer 拖动监听和清理提取到 `use-layer-drag.ts`，操作中保存目标身份或版本，防止删除重建同 ID 后误操作；原生 HTML drag 与 pointer fallback 避免重复提交。UI 中的搜索、草稿、展开状态继续保持本地。

验收：Agent 修改图层显隐、排序、标题后 UI 自动刷新；无手动 revision 才能看到状态的缺陷；拖动取消/卸载后没有残留事件；同 ID 复用不会误修改新实例。

## 13. U-03：Legend reset 的领域语义（P1）

`features/legend/LegendPanel.vue` 的 originals WeakMap 记录首次观察到的样式，代码注释已明确不是创建时样式。面板隐藏重建、Agent 先修改、图层初始不可见时，重置基准会变。

首先确认产品语义：本文建议 Reset 恢复图层创建时经过标准化的样式和图例，而不是首次打开面板时的值。

- Runtime 记录不可变初始 style/legend 配置；当前已提交值由 Runtime/Adapter 统一契约维护；UI 仅保存编辑草稿。
- 增加 `resetStyle()` 或 `app.layers.resetStyle(id, expectedVersion?)`，使用正常更新队列及版本检查，不绕过事务。
- 必须定义如何显式清除样式：当前 `LayerUpdate.style?: LayerStyle` 的 undefined 通常表示不更新，不能用 undefined 伪装恢复默认。可支持 style:null 或明确 reset 操作，并由 Adapter 解释默认样式；保持旧 API 含义。
- 如果图例/样式来源包含动态字段推导，基准保存标准化的声明式配置，而非第一次渲染得到的引擎对象。
- 完成后移除 UI originals WeakMap。

验收：初始蓝色 -> Agent 红色 -> 打开面板 -> 绿色 -> reset 回蓝色；关闭/重开面板结果不变；初始无显式样式、无图例也可正确恢复；冲突版本拒绝并提示。

## 14. U-04：Workspace Preferences 与 Runtime Export 分离（P1/P2）

`workspace-config.ts` 仍从 app.config/base.layers 遍历，只保存初始配置中存活的图层；通过 WeakSet 防止同 ID 复用误保存。此限制已经在代码注释中明确，不应直接称为 Bug。`workspacePreferences` 只提取 theme/locale/layout，没有保存面板显隐、折叠、尺寸和顺序。

### 近期：明确现有保存范围

- 保留 captureWorkspaceConfig 兼容语义，文档说明不是完整运行场景导出。
- 如果需要保存面板偏好，按 PanelConfig 白名单提取 id/visible/collapsed/position/order/width/height，恢复时交由 Registry 校验；未知插件面板使用合理降级，不序列化 Vue Component、回调、Symbol。
- 250ms 防抖已经存在，但当前主要防抖 localStorage 写入；序列化 capture 仍可能发生在每次相关状态变化上。按性能测试决定是否将昂贵捕获推迟到 flush。
- 隐私：配置可能包含带鉴权的 source URL，避免自动持久化凭据，明确存储边界；持久化失败不影响地图操作。

### 后续：有 Agent 保存场景需求时

由 Core 提供显式 `exportConfig()`，以当前领域配置、拓扑及 Adapter 可导出描述为准，处理动态图层、当前 source/options、样式、ownVisible、排序和 map view。不能序列化的运行资源需报告省略原因；不导出引擎对象、临时工具结果、凭据或海量帧数据，除非另有明确契约。UI 负责文件下载、导入、浏览器存储，不重建 Core 的领域模型。

验收：旧 workspace 文件可读；偏好保存范围有测试；若实现完整导出，则动态子层/空组策略/删除/同 ID 复用/恢复往返均有测试。

## 15. U-05：Feature 组织与面板扩展（P1，按需）

现有 adapter/builtin-features.ts 仍集中注册多数面板，但它是合理的 composition root，集中装配本身不是缺陷。只有复杂 Feature 需要自己的 install 函数及资源作用域；简单组件继续直接注册。不要每个面板都增加 Manager 或 install.ts。

按实际修改渐进归拢：

```text
ui-vue/src/
  adapter/              # 已存在，保留
  workspace/            # 已存在，保留
  layouts/              # 路由及具体布局
  panels/               # 通用 registry/host/shell/region（可逐步归拢）
  features/
    layer-manager/      # 已存在
    legend/             # 逐步归拢 LegendEditor/LegendSwatch 等领域组件
    toolbar/
    properties/
    time-picker/        # 将 components/time-picker 归拢于此
    timeline/           # 实际开发时创建
  components/           # GisSelect/GisSwitch/Tooltip/ScrollArea 等通用 UI
  services/             # theme/locale/toolbar/feature renderer
  styles/               # token、布局和通用规则；复杂 Feature 可独立样式
  index.ts              # 保持现有稳定公开导出
```

PanelHost 的 header 配置与 keepMounted 已落实，不必重新设计。需要测试隐藏与折叠的区别、Docked/Overlay 切换时 slot relocation 可能导致组件重建；keepMounted 只承诺 Host 存在期间的隐藏策略，不自动承诺跨布局保活。长生命周期 Clock 应独立于组件，即使重建也不重置业务播放状态。

扩展插件安装失败：现有 ResourceScope 能清理已登记资源，但 extension.install(context) 若在返回 cleanup 前抛出，外部副作用可能无法回收。仅在确有此类扩展时引入可选 ResourceScope 参数（沿用 Core 现有机制），要求资源取得后立即登记。增加失败注入测试，不设计第二套插件运行时。

## 16. U-06：TimePicker 减法（P1，非重构前置）

当前主组件缩小，新增 time-draft.ts/use-time-picker-dialog.ts，但 single/range/custom-range、时区、快捷项及限制的组合仍在。代码拆分不等于产品复杂度下降。

- 保留现有时间正确性：Unix 毫秒、IANA 时区、半开区间、DST 周期边界。
- 默认界面尽量简单，仅显示业务需要的粒度和模式。高级配置按需启用。
- 后续若有产品需求，再考虑把 custom-range 归入 range + datetime 粒度；需先明确 datetime 单选含义、旧值迁移、日历对齐规则，不能直接删除模式。
- 已有 Element Plus 尽量承担日历交互，不重写组件库能力；指定时区与 DST 处理仍需独立纯函数和测试。
- 不把 TimePicker 当作播放器，不自动修改所有图层，也不因选择时间而启动时钟。
- 当前 TimeController.vue 实为离散/连续数值 Slider，可新增 TimeSlider 导出并保留旧名兼容。真正的播放 Clock 不依赖 Vue。

### 时间边界

现有 Core LayerTimeFilter 为闭区间 [start,end]，TimePicker 为 [start,endExclusive)。短期若时间值确认为整数毫秒，可通过 end=endExclusive-1 转换，先校验非空区间；对亚毫秒或浮点时间不能照搬。长期统一语义需要显式迁移，不能改变旧 API 的结束边界含义。

## 17. S-01：AppState 高频性能（P2，先测量）

`core/src/state/app-state.ts` 的 refresh 仍读取所有领域、所有 extension，并转换 JSON、比较签名；batch 主要合并通知，内部 refresh 仍可能执行全量读取。对频繁地图移动、组操作以及未来轨迹播放有潜在成本，目前没有实际性能数据，不能断言已存在卡顿。

建议先建立可复现 benchmark：固定浏览器、机器及数据，分别测试 10/100/1000 图层的 view changes、批量显隐、UI 状态更新；记录 snapshot 构建次数、耗时分位数、分支引用复用、订阅次数、主线程帧耗时。

若测量证明有必要，再按 map/layers/data/interactions/extensions 分域 invalidation；保持不可变快照与同步读取语义，明确 batch 内 snapshot 是否可见未提交修改，不应简单取消所有 refresh 导致旧值读取。

时空播放采用同一 Clock 的高频帧订阅和低频状态订阅：高频供 Canvas 指针与地图渲染；低频供 Vue 控件和 Agent 快照。严禁每一帧 JSON.stringify 全局 Snapshot 或 localStorage 保存。无需新增全局调度平台。

## 18. V-01：真实扩展验证 —— HeatmapLayer

目标：验证 Capability、专属配置、更新策略和 UI 消费能否承载新图层，而不是单纯增加 Demo。

- adapter-ol 实现具体类型配置、normalize、创建工厂、prepareUpdate、validateOptions。
- 根据真实实现声明 attributes/location 等能力，不强行声明不支持的图例、拾取或时间能力。
- 复用 createLayerHandle；radius、blur 等专属字段不能被只允许 opacity 的默认校验误拒绝。
- 使用现有注册机制；若为新 UI 控件通过 Feature/扩展注册实现。
- 测试合法/非法参数、动态更新、回滚、显隐、排序、Group、资源释放及无相关能力时 UI 正确降级。
- 不应为了 Heatmap 在 GISAppImpl、LayerTree、LayerService、PanelHost 中增加 type==='heatmap' 判断；确实新增跨引擎能力时单独评审契约。

## 19. V-02：Timeline/轨迹 MVP（功能验收，不是本轮全部实现）

仅在基础契约收尾后实现一个真实轨迹回放 Demo，再用一个离散栅格时序场景验证差异。不要求现在创建 temporal npm 子包；纯 TS Clock 可在实际复用出现时提取。

```text
Clock                  # 独立 TS，时间推进、play/pause/seek/speed/dispose
Timeline.vue           # Canvas 刻度、指针、缩放、平移，受控输入和 seek
PlaybackControls.vue   # 播放按钮、速度、时间文本
TimelinePlayer.vue     # 组合 Timeline 与控制器
TimelinePanel          # 接入 Runtime/Feature，可选注册到 bottom
PathSampler            # 根据时刻插值轨迹位置，非 Vue
Adapter renderer       # 地图中的轨迹渲染，不由 Timeline 控制
```

首版 Canvas 仅实现主次刻度、像素时间映射、HiDPI/Resize、点击拖动 seek、锚点缩放和平移、播放/暂停/倍速及资源清理。多轨道、虚拟化、事件聚合、OffscreenCanvas 等暂缓。

Clock 使用真实经过时间推进，提供可注入调度器便于测试；明确起止范围、结束/循环行为、速度单位。区分连续轨迹的模拟时间倍率与离散数据的帧停留时长，离散异步请求要有取消、过期结果忽略和加载策略，不共用含义不明的 speed。

```ts
app.use(createVueUI({ extensions: [createTimelineUI({ clock })] }))
```

示意 API：扩展应利用现有 VueUIPlugin/PanelService；不修改 VueUIAdapter、GISUIRoot、PanelHost、PanelRegistry 的业务判断。不要求全局 app.time，不让组件隐藏决定 Clock 的生命周期。分别管理数据范围、查询范围、播放范围和可视范围，避免混为一个 range。

验收：假时钟测试 seek/play/pause/end/dispose；变帧率推进正确；UI 卸载再挂载不重复计时；高频帧不刷新全局 AppState；真实地图联动；Docked/Overlay 正常展示。

## 20. 分批实施计划（建议独立提交，不再一次性大重构）

### PR-0：建立回归基线

- 对审查提交运行 `pnpm check`，核对根 package.json 中的 test/build/lint/typecheck 脚本，记录实际结果。
- 增加 Group 穿插排序、透明度部分失败、Capability 空对象、图例 reset 基准的失败测试；区分确定缺陷和待确认产品语义。
- 保留现有测试，记录公共导出、第三方 Handle、配置 JSON 兼容性。
- 退出条件：已知行为和失败用例可复现；不修改业务功能。

### PR-1：Capability 契约与兼容适配（C-02、C-05 必要部分）

- 独立能力类型、规范化兼容解析器、真实 supports 判断；迁移现有 OL Handle 与 Core 消费者。
- 不新增公开原始 Handle 访问；保留 legacy 测试。
- 退出条件：现代/旧 Handle 行为一致，无能力可正确降级，现有图层工厂无需硬编码 Core。

### PR-2：领域操作与排序收敛（C-01、C-03、C-06）

- 先提取纯显隐/顺序计划，再调整协调职责和单图层状态所有者。
- 确认 Group 连续区间契约、setOrder 兼容策略、move 方向语义；合并重复代理路径。
- 同批或小独立提交补 ResourceScope 工厂、busy 错误和 metadata 派生规则。
- 退出条件：失败补偿、版本/生命周期、树顺序/渲染顺序回归通过。

### PR-3：Group 透明度与 UI 边界（C-04、C-07、U-02）

- Core 提供单一透明度更新语义，明确原子/兼容降级策略。
- 增加确有消费者的类型化快照字段；LayerManager 使用有序只读投影，删除 UI 领域排序与批量更新逻辑。
- 退出条件：Group 第 N 个叶子失败回归、快速滑动、同 ID 复用和多消费者测试通过。

### PR-4：UI 装配收尾（U-01，按需 U-03/U-05）

- TimePicker 已提交状态独立贡献；公共 UI 装配不再依赖业务状态。
- 如果已确认 reset 产品语义，补齐 Runtime 初始样式契约并迁移 LegendPanel。
- 仅在上述功能修改时归拢相关文件；不做全仓移动，不改视觉主题或功能配置。
- 退出条件：UI 插件、布局切换、面板隐藏、两实例隔离及卸载清理回归通过。

### PR-5：Heatmap 扩展验证（V-01）

- 新增具体图层配置、工厂与更新策略、Demo、测试和 API 文档。
- 如果必须修改 Core 基础设施，先记录原因：通用缺失能力还是抽象失败。不能为了达到“零修改”指标而隐藏必要的通用契约。
- 退出条件：新图层可运行，验证本轮架构是否真正降低扩展成本。

### PR-6：Timeline MVP（V-02）

- 实现轻量 Clock + 独立 Canvas Timeline + 组合播放器，先完成单条轨迹 Demo。
- 后续用离散时序场景验证数据加载与时间推进语义。
- 退出条件：独立组件测试、真实地图联动、两种布局、资源释放和高频状态隔离。

### 暂缓项

U-04 完整场景导出、U-06 TimePicker 产品模式迁移、S-01 增量快照、全量 Feature 目录/样式/国际化迁移、ol-vue 去留。仅在实际需求或性能数据支持时另立任务；不要阻塞 PR-5/6。

## 21. 验收与测试矩阵

### Core 必测

- 创建：完整树发布；attach 中途失败；暂存资源释放；并发重复 ID；父组删除与同 ID 重建。
- 显隐：嵌套 Group；父隐藏期间子 ownVisible 修改；引擎 setter 失败；版本和事件一致性。
- 排序：兄弟节点移动；跨组穿插拒绝或明确兼容；初始 zIndex；归一化；回滚至真实旧顺序。
- 批量透明度：不同能力混合；冲突异步更新；部分失败和补偿失败；Group 删除期间操作。
- 更新：expectedVersion；参数快照；legacy 与 commitUpdate；dispose 中在途任务；非法配置无副作用。
- Capability：旧接口 this 绑定、现代优先、不支持时行为、空对象类型约束。
- 资源：幂等、逆序、清理异常聚合、多实例隔离。

### ui-vue 必测

- 外部扩展注册面板，不修改基础组件；Header、折叠、隐藏、keepMounted 及布局切换。
- Agent/Core 操作即时反映到 UI，不依赖手动刷新。
- UI 操作仅调用公开 Runtime API；错误展示及草稿状态正确。
- 两实例 TimePicker 状态隔离、关闭重开、remount、dispose 清理。
- 图例恢复默认样式及无显式样式的情况（若本批实现）。
- 工作区偏好保存范围、无效配置回退、存储异常、无重复保存。

### 验证记录要求

每批输出：实际修改文件、接口增删及兼容影响、测试名称及结果、未完成事项、下一步依赖。运行 `pnpm check` 及仓库实际存在的相关测试/构建命令；命令名称以 package.json 为准，不虚构通过结果。若不能运行，明确阻塞原因。

## 22. 开工前确认的产品/契约决策

建议默认采用以下选择；与历史调用者冲突时先提供兼容迁移，不暗改语义。

1. Group 为连续渲染区间；不支持跨组叶子穿插作为默认行为。
2. Group 批量透明度现代适配器采用可补偿整组提交；旧适配器不具备保证时明确拒绝或显式 best-effort。
3. 图例 Reset 恢复创建时声明式样式，而非面板首次观察值。
4. TimePicker 状态独立于 UI 装配，旧快照字段有明确兼容期。
5. Workspace Preferences 不等于完整 Runtime Export，后者暂缓。
6. Clock 不内置全局 app.time，先通过独立实例和现有插件机制验证。

## 23. 可直接交给 Codex 的实施指令

```text
请基于当前 create-gis-app main 分支执行第二轮架构收尾。
先读取 .agents/skills/gis-runtime/SKILL.md、Core P0 文档、ui-vue 重构文档及本文，
核对最新提交与本文审查基准的差异；如果问题已修复，不重复实施。
本轮不是全仓重写，不追求类、目录或设计模式数量。

先实施 PR-0 和 PR-1，建立失败回归与 Capability 独立契约。
之后依次实施 PR-2、PR-3、PR-4；每个 PR 独立测试和提交。
禁止跨批次无关重构，禁止修改公开 API 语义而不提供兼容方案。
保持 Core 引擎/框架无关、UI 只消费公开契约、Group 不创建虚拟 Handle、
单一状态所有者、单一领域写入路径、资源按所有权清理。
跨图层操作先验证、再执行引擎副作用、成功后提交状态并通知；
不能实现原子保证时必须显式描述限制，不以 Promise.allSettled 冒充事务。
不要引入新的全局 Manager、Registry、IoC、CommandBus 或完整时间系统。
每批先提交测试用例，再修改实现，最后执行现有 pnpm check 及相关测试。
报告真实测试输出、兼容影响、残留问题与实际提交范围。
完成核心契约后，以 Heatmap 与 Timeline MVP 验证扩展成本，
未有需求的高级能力暂缓。
```

## 24. 源码索引与审查限制

以下链接固定到审查提交，方便复核；主要问题均来自实际代码而非仅从目录推断。

- [LayerInstance](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/layers/layer-instance.ts)
- [LayerOperations](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/layers/layer-operations.ts)
- [LayerTree](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/layers/layer-tree.ts)
- [LayerCreation](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/layers/layer-creation.ts)
- [LayerService](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/layers/layer-service.ts)
- [MapLayerHandle](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/types/layer-handle.ts)
- [AppState](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/core/src/state/app-state.ts)
- [UI 入口](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/ui-vue/src/vue-ui.ts)
- [Group opacity](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/ui-vue/src/features/layer-manager/use-layer-opacity.ts)
- [LegendPanel](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/ui-vue/src/features/legend/LegendPanel.vue)
- [Workspace config](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/ui-vue/src/workspace-config.ts)
- [OL Handle factory](https://github.com/flyFishHy/create-gis-app/blob/e945687e3fec79cb1147ed8a124d8c19626f1328/packages/adapter-ol/src/layers/common/create-layer-handle.ts)

本文没有实际执行仓库构建、测试、浏览器操作或基准测试，未审查全部文件；性能结论为风险而非实测缺陷。示例代码是契约草案，不保证直接粘贴即可编译。优先级与产品决策属于建议，实施前应核对真实消费者及更新后的 main。
