# create-gis-app 当前代码审查与分阶段重构设计

> 审查日期：2026-12-05（北京时间）  
> 基准仓库：[flyFishHy/create-gis-app](https://github.com/flyFishHy/create-gis-app)  
> 基准提交：[`6111079fed7d53ef8ca2419e2f99532279c5b504`](https://github.com/flyFishHy/create-gis-app/commit/6111079fed7d53ef8ca2419e2f99532279c5b504)，2026-12-05 08:02:54（北京时间）  
> 文档状态：设计建议，待实施；适用于 Codex / 开发 Agent 分任务实施和验收。  
> 审查性质：基于该提交的关键源码、目录、已有测试和交付记录进行静态审查；未独立执行仓库构建、测试或浏览器验证。异常路径推导不等同于已复现缺陷。所有新增接口均为目标设计，不是当前已存在的 API。

## 目录

- [1. 总体结论与架构边界](#1-总体结论与架构边界)
- [2. 问题清单与优先级](#2-问题清单与优先级)
- [3. Core：生命周期与状态一致性](#3-core生命周期与状态一致性)
- [4. Core：图层领域与配置契约](#4-core图层领域与配置契约)
- [5. Adapter-OL：适配器与数据契约](#5-adapter-ol适配器与数据契约)
- [6. UI-Vue：能力驱动和交互收敛](#6-ui-vue能力驱动和交互收敛)
- [7. OL-Extensions 与官方扩展插件](#7-ol-extensions-与官方扩展插件)
- [8. 状态快照性能及文档治理](#8-状态快照性能及文档治理)
- [9. 目标依赖关系与目录](#9-目标依赖关系与目录)
- [10. 分阶段实施计划](#10-分阶段实施计划)
- [11. 测试与验收矩阵](#11-测试与验收矩阵)
- [12. 兼容性、非目标与风险](#12-兼容性非目标与风险)
- [13. Agent 执行约束与交付](#13-agent-执行约束与交付)
- [附录：源码索引](#附录源码索引)

---

## 1. 总体结论与架构边界

### 1.1 当前状态

项目已经完成了从配置驱动 GIS Runtime 到官方高级图层扩展的第一轮闭环。最新 workspace 有七个子包：

| 目录 | npm 包名 | 当前职责 |
| --- | --- | --- |
| `packages/core` | `@gis-kit/gis-core` | 应用生命周期、插件、数据、图层树、地图、交互、状态 |
| `packages/adapter-ol` | `@gis-kit/adapter-ol` | OpenLayers 适配、XYZ/WMS/WMTS/GeoJSON、绘制测量及拾取 |
| `packages/ui-vue` | `@gis-kit/ui-vue` | 通用 GIS UI、布局、图层管理、样式和图例编辑、工作区 |
| `packages/ol-vue` | `@gis-kit/ol-vue` | OL 专属 Vue 扩展 |
| `packages/ol-extensions` | `@gis-kit/ol-extensions` | 原生 SectorWebGLLayer、Worker、GPU 渲染和空间拾取 |
| `packages/ol-extensions-plugins` | `@gis-kit/ol-extensions-plugins` | 官方扩展的 Runtime 接入 |
| `packages/geojson-style-kit` | `@gis-kit/thematic` | 纯 TS 数据提取、统计、分类、分级和匹配 |

`ol-extensions-plugins` 已经实现默认集合和独立插件入口，具备 URL / Inline 数据、字段映射、几何参数、样式异步更新、频点图例生成、拾取、高亮和迁移。无需重复实施此前的插件设计。

已有交付证据见 `.workflow/runs/001-ol-extensions-plugins/delivery.md` 和 `integration.md`：仓库记录 `pnpm check` 通过，331 项测试通过、3 项跳过；两个生产示例经过浏览器验证。50 万条数据 A/B 初始化中位数为旧入口 4242 ms、新入口 4216 ms（各三轮）。该记录不能证明所有异常路径正确，也不能作为生产环境 FPS 或内存上限承诺。

### 1.2 本轮重构目标

不是重新设计整个框架，而是修补随着高级图层、多方案图例和自动专题制图加入而暴露的契约缺口：

1. **可靠性**：创建、取消、销毁、数据更新、状态提交的结果可预测，失败不产生隐蔽的不一致。
2. **扩展性**：新增高级图层不需要在通用 UI 中增加具体 `LayerType` 的分支；复用已有 Capability、LayerTypeDefinition 和 Handle。
3. **配置闭环**：运行时配置可以显式导出和重新创建，支持未来 `gis-exec`，而非只保存初始化配置的子集。
4. **维护成本**：将复杂的图例计划、编辑草稿、匹配语义收敛至明确的状态所有者或纯函数模块。
5. **性能**：只对确认存在的重复计算、DOM 膨胀和可测量瓶颈实施优化。

### 1.3 必须保持的架构原则

- Core 不依赖 OpenLayers、Vue、具体图层实现或浏览器 Worker 协议。
- `ol-extensions` 保持可独立使用，不依赖 Core、Adapter 或 UI。
- `ol-extensions-plugins` 是桥接层，不承担第二套图层管理或状态服务。
- UI 读取 Runtime 的只读状态，使用公开 API 提交操作意图。
- Runtime 的逻辑 Group 与地图引擎原生图层对象保持分离。
- 基础 Style 是唯一的未匹配渲染兜底；Legend 只保留分类规则和可选 `noData`。单符号默认图例表示基础样式，不是独立的 unmatched 样式。
- 不把原始大 GeoJSON、GPU buffer、OL Feature 放入高频状态快照。
- 不新增全局 IOC、CommandBus、LayerRegistry、TransactionManager 或无真实消费者的抽象基类。

## 2. 问题清单与优先级

### 2.1 优先级与证据等级

- **P0**：可能造成生命周期无法结束、引擎与领域数据不一致、错误提交结果等可靠性风险。先写可失败的回归测试验证，再修复；没有复现证据时不得宣称线上 Bug。
- **P1**：有明确源码依据的职责耦合、契约缺口或业务扩展障碍。按依赖顺序实施。
- **P2**：需要性能数据、第二个消费者或新增业务场景才能证明收益，暂不强制开发。
- 证据等级：**事实**＝源码直接可见；**风险**＝根据调用链推导的异常行为，待复现；**演进**＝当前受限但契约可能是刻意设计，需产品决策。

### 2.2 全量清单

| ID | 优先级 | 证据 | 问题 | 首选修改位置 | 建议阶段 |
| --- | --- | --- | --- | --- | --- |
| C01 | P0 | 事实/风险 | 创建缺取消契约，dispose 排队及 settle 等待未完成任务 | Core lifecycle / creation | 1 |
| C02 | P0 | 事实/风险 | GeoJSON 二次解析，DataSet 提交早于引擎同步 | Core DataSet、OL vector-data-sync | 1 |
| C03 | P0 | 风险 | 已提交后快照投影异常可能导致调用方收到失败 | Core state / layer mutation | 1 |
| C04 | P1 | 事实 | LayerInstance 同时管理图例计划、更新队列及领域状态 | Core layers | 2 |
| C05 | P1 | 演进 | 配置、更新、快照之间缺完整实时配置投影 | Core config / layers | 3 |
| C06 | P1 | 事实 | Styling Capability 无法描述具体可编辑属性 | Core types / capabilities | 2 |
| A01 | P1 | 演进 | 通用 Handle 异步更新只允许 Style/Legend | Adapter common | 4，按需 |
| A02 | P1 | 事实 | GeoJSON 字段类型随最后一条有效记录变化 | Adapter vector-properties | 2 |
| A03 | P1 | 事实/演进 | Thematic、GeoJSON、Sector 各自维护匹配逻辑 | Thematic / adapters / extensions | 3 |
| U01 | P1 | 事实 | UI 直接判断 `sector-webgl`，依赖特殊 metadata | UI / Capability | 2 |
| U02 | P1 | 事实 | 样式对话框同时持有多种业务状态与编辑流程 | UI layer-style | 2 |
| U03 | P1 | 事实 | Reset 基准取决于面板首次观察时机 | Core / UI | 3 |
| U04 | P1 | 事实 | 拾取弹窗渲染全部候选，重复查找图层 | UI FeaturePicker | 2，可独立 |
| U05 | P1 | 演进 | Workspace 仅保存初始实例的有限配置 | UI / Core export | 3 |
| E01 | P1 | 风险 | Worker 重建后旧 layout/source 不可用 | Sector worker lifecycle | 4，按需 |
| E02 | P2 | 事实/演进 | SectorWebGLLayer 协调职责增长 | Sector runtime | 4，随 E01 |
| S01 | P2 | 事实 | 高频状态刷新全量读取和序列化 | Core AppState | 4，实测后 |
| D01 | P2 | 事实 | README、API 文档落后于实现 | 文档、示例 | 贯穿各阶段 |

P0 是风险排查优先级，不代表三项都必须进行重型改造。建议先分别建立复现测试；若现有契约明确允许该行为且无业务风险，则记录原因并缩小或取消重构任务。

---

## 3. Core：生命周期与状态一致性

### C01 · 图层创建任务缺少取消和统一资源所有权（P0）

#### 3.1.1 源码证据

| 文件                                                   | 当前实现                                               |
| ---------------------------------------------------- | -------------------------------------------------- |
| `core/src/runtime/gis-app.ts:144-224`                | init 串行安装插件、加载 data、创建地图、等待初始图层                    |
| `core/src/runtime/gis-app.ts:270-318`                | dispose 通过同一个 operationQueue 排队                    |
| `core/src/runtime/gis-app.ts` 的 `enqueue`            | 上一个生命周期操作结束后才执行下一个                                 |
| `core/src/types/layer.ts` 的 `LayerTypeDefinition`    | create 仅接收 AppContext、LayerConfig                  |
| `core/src/layers/layer-creation.ts:293-362`          | 等待工厂返回 Handle，再构造 Instance、暂存、attach               |
| `core/src/layers/layer-service.ts:180-215`           | tasks 跟踪 add，settle 等待 additions 和 updates         |
| `core/src/runtime/cleanup-coordinator.ts:12-30`      | abortPending data 后等待 data、layers settle，再释放 scope |
| `ol-extensions-plugins/src/sector/sector-runtime.ts` | Sector 独立实现 Promise.race 加载超时，失败 dispose           |

当前 create 阶段无统一 AbortSignal。已就绪图层的异步 update 有取消信号，不等于创建过程也支持取消。现有 MapService 已有 adapter 延迟释放机制，不能在改造中破坏它。

#### 3.1.2 触发场景与影响

- `init()` 等待慢请求或不结束的第三方 Factory，调用 `dispose()` 时销毁排在初始化后，无法及时发出创建取消信号。
- 动态 add 尚未发布到 LayerTree，`remove(id)` 无法像已发布实例一样定位它；若父 Group 在创建过程中被删除，需要明确新子节点不能迟到发布。
- cleanup 先等待所有任务 settle，再释放相应 scope；若任务本身依赖 scope 释放才能结束，存在等待环风险。
- Sector 的 120 秒超时只覆盖其初次数据加载，不是整个 Runtime 的统一取消保证。

这些是具体可构造的异常路径；需要 deferred Promise / fake Worker 测试验证，不应直接把所有慢加载视为 Bug。

#### 3.1.3 修改方案：先取消，再考虑非阻塞加载

保留现有暂存树、ID 预留、统一 attach、完整发布及创建失败补偿。第一版只增强取消与资源交接，不改变 app.init 默认等待初始图层的语义。

建议扩展现有 Factory 签名（示意）：

```ts
export interface LayerCreationContext {
  readonly signal: AbortSignal;
  readonly resources: ResourceScope;
}

export interface LayerTypeDefinition {
  normalize?(config: LayerConfig): LayerConfig;
  create(
    context: AppContext,
    config: LayerConfig,
    creation: LayerCreationContext,
  ): MapLayerHandle | Promise<MapLayerHandle>;
}
```

已有二参数函数通常可作为三参数签名的实现，但直接调用 Factory 的测试、泛型 `defineLayerType`、已发布声明兼容性仍需逐项验证。避免把必需参数改成可选后让新插件无意忽略取消。若必须保留直接调用兼容性，可先在内部新增兼容包装，待消费者迁移后收敛。

建议内部每次 addition 具有独立 controller 和 scope，记录 reservedIds、parent identity、任务 Promise 和 generation。只作为现有 LayerCreation / LayerService 的任务记录，不构建新的全局 Manager。

```text
App init / Layer add
  -> reserve IDs + 创建 operation scope
  -> 调用 factory(context, config, creation)
  -> signal 检查 / 父组身份检查
  -> Handle 返回，所有权转移
  -> stage -> attach -> publish
  -> 释放临时登记（不是销毁已移交的 Handle）

Cancel
  -> abort 当前创建信号
  -> 请求 cooperative factory 停止
  -> 禁止迟到 attach/publish
  -> 清理未移交资源 / 已暂存 Handle
  -> 释放 ID 预留
```

资源所有权规则：

| 阶段 | 所有者 | 失败时 |
| --- | --- | --- |
| Factory 构造期间 | Factory/创建 scope | 终止 Worker、请求、订阅等未移交资源 |
| 返回 Handle 后、发布前 | LayerCreation 暂存节点 | removeLayer（若尝试挂载）及 handle.dispose |
| 发布成功后 | LayerInstance/LayerService | 正常 remove/clear/dispose |
| 取消后迟到返回 | 仍由 creation 接管并清理 | 不发布、不覆盖同 ID 新实例 |

`ResourceScope.add()` 返回的是解除登记函数，不是资源的立即销毁函数。移交时只解除登记；取消时只由当前所有者释放，避免重复 dispose。对于无法移交的临时资源，按实际契约独立清理。所有清理应幂等，保留根因和 cleanupErrors。

应用关闭应在 `dispose()` 接到请求时立即发出取消意图，不能等到 operationQueue 执行到 dispose 才发信号。建议内部 `shutdownRequested` / app-lifetime controller 与公开 AppStatus 分开，明确关闭请求后禁止新的可变操作。初始化失败/取消后的 cleanup 与排队 dispose 必须可重入且不重复释放。

对已发布图层的更新，先请求 abort，再等待 settle，再释放引擎资源；不要只等待更新结束。对 DataService 已有的 abortPending 继续复用。保持 layer 释放先于 map destroy、adapter 释放的实际依赖关系。

**非合作 Factory 限制**：AbortSignal 不能强制终止任意 Promise 或第三方 JS。V1 对官方 Factory 保障取消；对忽略信号的旧插件定义清楚行为（等待或受控脱离），不可假装已经释放其资源。若引入超时脱离，必须接管迟到 Handle、禁止发布、保证其不访问已销毁的 map，并报告超时；没有可靠资源隔离之前，不承诺任意插件限时关闭。

#### 3.1.4 影响与验收

- Core：`LayerTypeDefinition`、`defineLayerType`、`layer-creation.ts`、`layer-service.ts`、`gis-app.ts`、`cleanup-coordinator.ts`。
- Adapter：GeoJSON/WMTS 等异步数据工厂把 signal 传入现有 data.load（确认各调用点）；同步 XYZ/WMS 无需伪造异步。
- Sector plugin：初始加载监听 signal，取消时终止未移交图层。原生 `setData` 当前不接收 signal，不应假装取消已传到底层；可由创建期 owner.dispose 终止 Worker，或新增原生可选 signal 并测试。现有可配置 120 秒超时保留兼容，是否迁入 Core 另行决定。
- AC-C01-1：init 期间 dispose 后，官方 pending factory 收到 abort，禁止 `app:ready` 迟到发布，资源最终清理且 promise 有明确结果。
- AC-C01-2：动态 add 与 remove/父组删除交错，无幽灵图层、无预留 ID 泄漏。
- AC-C01-3：取消与 Factory 返回、attach、GPU staging 的边界可复现；Handle 每个所有者仅释放一次。
- AC-C01-4：旧二参数 Factory、同步工厂、正常 Group 创建和已有异步 style 更新行为不回归。
- AC-C01-5：重复 dispose、异常清理、非合作 Factory 的契约有测试和文档，不存在未处理 rejection。

### C02 · DataSet 更新不是完整的引擎写入事务（P0）

#### 3.2.1 源码证据

`core/src/data/data-set.ts`：

```ts
// 当前顺序（节选）
for (const validator of [...this.validators]) validator(data);
this.setReady(data);
for (const listener of [...this.listeners]) {
  try { listener(data); } catch (cause) { this.report?.(cause); }
}
```

`adapter-ol/src/layers/geojson/vector-data-sync.ts`：validator 中 `format.readFeatures(data)`；subscriber 中再次 `format.readFeatures(data)`，随后 `clear()`、`addFeatures()`、清理 selection、恢复 time filter。

因此重复解析是已确认事实。DataSet 提交后 subscriber 失败可能造成引擎和业务数据不一致，是待复现风险。`setReady()` 自身触发 state refresh，也可能在通知引擎订阅者之前发布快照。

#### 3.2.2 典型失败场景

- validator 全部成功，第二次解析或 VectorSource.addFeatures 抛错；DataSet 已经是新数据。
- clear 后写入失败，地图数据被部分清空。
- 数据变更导致时间字段消失，time filter 的后续同步失败，旧 selection 及图层 metadata 残留。
- 多个消费者共享同一 DataSet，一个成功、另一个失败，不能仅回滚最后一个。
- 更新期间同步事件监听器发生重入，又调用同一 DataSet.update。

#### 3.2.3 修改方案

保留 `DataSet.update(data): void` 的同步 API 和普通 observer 语义。先为关键引擎同步引入轻量的同步参与者（名称仅示意）：

```ts
interface PreparedDataChange {
  apply(): void;
  rollback(): void;
  dispose?(): void;
}
interface DataChangeParticipant<T> {
  prepare(next: T): PreparedDataChange;
}
```

`registerUpdateParticipant(participant): Unsubscribe` 可以是内部或明确公开的适配器 API；不把任意 subscribe 强制改成事务参与者。现有 `validate` 保留纯校验语义。

```text
检查 DataSet 可写及重入
  -> validate 全部旧式纯校验
  -> prepare 全部关键消费者（GeoJSON 只解析一次）
  -> apply 全部 prepared effects
  -> 如果失败，按逆序 rollback 已尝试 effects
  -> 成功才提交 DataSet.currentData 和图层派生状态
  -> 统一发布 Runtime snapshot
  -> notify 普通订阅者（错误只报告，不回滚）
  -> release 临时 prepared 资源
```

设计细节：

1. GeoJSON 参与者 prepare 保存解析后的新 Features 及必要旧状态，不能每次 apply 再 readFeatures。
2. apply 失败的当前 effect 也可能已经部分写入，必须纳入补偿，不只回滚前面成功的 effect。
3. V1 可以继续使用同一个 VectorSource，避免破坏搜索、绘制工具和已有订阅绑定。若考虑切换整个 source，必须同时迁移所有持有旧 source 的消费者，不宜在本轮无证据替换。
4. 旧 Features、time filter、selection 清理顺序需要明确定义。不可逆的通知推迟到事务成功后，尽可能将 selection 失效和 Layer version 变更放进 commit/notify。Runtime snapshot 不发布中间状态；原生 OL 监听器可能仍收到中间事件，不能承诺跨引擎绝对原子。
5. 同一 DataSet 更新期间拒绝重入；对其他相关 Layer/Group 修改明确 busy 行为，避免与已有异步 style commit 交叉覆盖。
6. 普通 listener 异常和投影异常遵循 C03，不能让已提交的数据更新表现为失败回滚。
7. 回滚失败报告 AggregateError/GISRuntimeError，保留原始 cause 和所有 cleanupErrors；不要宣称已恢复一致。必要时标记受影响图层不可继续编辑，具体恢复策略经测试决定。
8. 不为此引入异步全局事务框架；未来 Worker 数据更新可使用独立 async API，不要让同步 update 隐式变成异步。

#### 3.2.4 验收

- AC-C02-1：通过 spy 验证一次 GeoJSON 更新只进行一次 readFeatures；合法数据更新成功。
- AC-C02-2：解析失败时 DataSet、VectorSource、selection、time filter、version 保持旧状态。
- AC-C02-3：模拟 clear 后 addFeatures 失败、多消费者第 N 个失败，逆序补偿，无部分新数据对外提交。
- AC-C02-4：普通 observer 抛错只产生诊断，不回滚成功数据；重入被明确拒绝。
- AC-C02-5：原有 DataSet.validate、subscribe、绘制/测量回写、动态字段/时间数据及资源注销行为不回归。
- AC-C02-6：10 万级样本记录解析次数、耗时及峰值内存，避免为了回滚长期持有双份原始数据。

### C03 · 引擎提交与快照投影异常语义不统一（P0）

#### 3.3.1 源码证据及风险

`core/src/layers/layer-instance.ts:439-510`：先执行 `commitUpdate` / `commitUpdateAsync`，之后更新领域状态及版本，在 `options.transact` 内通知。`core/src/state/app-state.ts` 的 `batch()` 在 finally 调用 refresh；`read-snapshot.ts` 读取所有图层的 style、legend、metadata，其中包括插件方法和图例再次规范化。

如果某个 `getMetadata`、`resolveLegend`、JSON 投影在提交之后抛错，调用方可能收到 rejected Promise，但 GPU/OL 状态和 LayerInstance.version 已经改变。现有 group opacity 路径有 recoverProjection 处理，可以复用其语义，不应另建事务框架。

#### 3.3.2 目标语义

| 阶段 | 是否已提交 | 异常处理 |
| --- | --- | --- |
| validate / plan | 否 | 拒绝，保持旧状态 |
| apply engine effects | 否 | 补偿已尝试写入，保留原因 |
| domain commit | 成功后是 | 保证简单、同步、无不受控回调；版本只提交一次 |
| state projection | 是 | 报告投影失败，尝试恢复投影，不谎称写入失败 |
| observer notification | 是 | 隔离监听器异常，不改变提交结果 |

先增加故障注入测试确定当前错误路径。推荐复用现有 `batchMutation` 的恢复机制，在统一操作入口明确“已提交”标志，而不是简单 catch 所有错误并返回成功。快照恢复策略：一次受控重试；持续失败时保留最后有效快照/标记诊断，并在后续成功刷新时恢复。不可向观察者发布假的新快照，也不能无限递归重试。事件发布与 snapshot revision 必须匹配；若无法发布对应投影，明确延迟或省略事件并报告，不隐瞒问题。

对 `AppState.batch` 还需测试 operation 本身抛错、finally refresh 也抛错时的根因保留。状态提交后错误与补偿失败区分，不用同一错误码泛化所有失败。

#### 3.3.3 验收

- AC-C03-1：Handle 写入失败，领域状态及 version 不变化。
- AC-C03-2：提交后 `getMetadata` / `resolveLegend` 一次性抛错，重试恢复，update 仍体现已提交结果。
- AC-C03-3：持续投影失败能报告诊断，保持最后有效投影，不产生虚假的成功事件；后续健康刷新恢复。
- AC-C03-4：订阅者抛错或重入不会掩盖原始写入结果；事件和版本顺序明确。
- AC-C03-5：图层新增、删除、组操作、同步/异步 style 更新和 C02 数据事务采用一致的提交后语义。

---

## 4. Core：图层领域与配置契约

### C04 · LayerInstance 图例计划和更新逻辑膨胀（P1）

#### 4.1.1 证据与判断

`core/src/layers/layer-instance.ts` 约 660 行，`planLegends` 同时处理多方案更新、legacy 单 `legend`、ID 冲突、默认图例与激活关系；`applyUpdate` 同时计算引擎 patch、执行异步更新、提交领域状态和发事件。行数不是缺陷，但这些逻辑可以独立测试，现有方法耦合了多个变化原因。

保留 Instance 为唯一状态所有者。不要恢复已经移除的 LayerOperations 镜像转发类。

#### 4.1.2 修改方案

优先抽取纯函数模块：

```ts
interface LegendState {
  readonly legends: readonly LayerLegendEntry[];
  readonly activeLegendId: string | null;
  readonly defaultLegendId: string | null;
}

// 示意；复用现有 normalize/validate 工具。
function planLegendState(
  current: LegendState,
  patch: Pick<LayerUpdate, 'legend' | 'legends' | 'activeLegendId' | 'defaultLegendId'>,
  layerId: string,
): LegendState;
```

`layer-legend-state.ts` 负责初始化/更新的图例计划和生效图例选择；`layer-update-plan.ts` 负责纯计算 engine patch、下一状态和变更类别。核心执行逻辑继续留在 Instance，复用 C03 的事务边界。`layer-update-queue.ts` 仅在队列管理确有独立复杂度后抽取，不为行数强行拆分。

需要保持的语义：

- 当前 `legendConfig` 生效顺序为 `activeLegendId ?? defaultLegendId`，不是所有方案同时渲染。
- 不能同时传 legacy `legend` 和多方案字段。
- legacy `legend: null` 删除当前图例，可能回到已有默认图例；如果产品要求删除后无生效图例，需要显式更新相应指针，不应暗中改动原有 fallback 契约。
- 保留 inactive 方案；不自动激活其他专题方案；默认单符号图例仍跟随基础 Style。
- `expectedVersion` 在更新队列内校验，不能提早到入队时检查后就不再检查。
- 不悄悄改变空 patch 是否递增版本、事件分类或错误路径；先用特征测试固定契约，有理由改变时单独记录。
- 不把未匹配值变成持久化 default 图例项。

#### 4.1.3 验收

- AC-C04-1：legacy / multi schemes、ID 碰撞、删除当前、切换默认、无图例、取消及 inactive 方案保持等测试覆盖。
- AC-C04-2：同一版本、同一输入产生确定性计划，不操作引擎、不访问 Vue、不直接发布事件。
- AC-C04-3：队列、回滚、group 可见性/zIndex、Snapshot 和导出行为不因抽取变化。

### C05 · 缺少 Runtime 的可重建配置投影（P1）

#### 4.2.1 当前契约

`core/src/types/layer.ts` 与 `types/state.ts`：

| 字段 | LayerConfig | LayerUpdate | LayerStateSnapshot |
| --- | --- | --- | --- |
| id/type | 有 | 无 | 有 |
| title/visible/zIndex | 有 | 有 | 有 |
| source | 有 | 无 | 无 |
| options | 有 | 有 | 仅 metadata 的有限值 |
| style | 有 | 有 | 有 |
| legends 和激活指针 | 有 | 有 | 有 |
| children | 有 | 通过 LayerService 操作 | parentId/childIds |

当前没有承诺将 `app.layers.add()` 后的实时配置完整导出；UI 的 workspace-config 是有限范围持久化。此为演进需求，不是要求 Snapshot 变成原始 Config。

#### 4.2.2 目标：Config / State / Handle / Data 分离

```text
LayerConfig / Config export  -> 可重建的声明式配置
LayerInstance               -> 已提交的领域状态、版本、配置引用
MapLayerHandle              -> 引擎实际对象
AppStateSnapshot            -> 高频、轻量、只读 UI 投影
DataSet                     -> 当前业务数据与独立生命周期
```

建议先做独立的 LayerConfig 导出，再做应用场景导出。目标接口示意：

```ts
interface ExportLayerConfigOptions {
  readonly dataPolicy?: 'reference' | 'inline';
}
interface LayerInstance {
  exportConfig(options?: ExportLayerConfigOptions): Readonly<LayerConfig>;
}
// 由 Core 组织当前树、已提交配置和可选 UI 配置。
// 具体 App API 名称由现有公开风格确定。
```

设计约束：

1. Instance 保存已规范化创建配置的不可变引用，以及已成功提交的 source/options 变化；不要为大 Inline 数据额外复制多份。
2. `options` 更新究竟是 merge 还是 replacement 按各现有 Handle 契约确定。只记录实际成功写入的字段，不能把失败或被忽略的值导出为有效配置。
3. Adapter 可提供可选的导出修饰/投影能力，用于导出引擎有效配置；不要将全部引擎内部状态序列化。
4. 以当前 LayerTree 重新生成 children 和排序，保留 `ownVisible` 而不是继承后的 visible。已删除图层不导出，动态增加和同 ID 替换实例按当前对象身份导出。
5. style 使用哪一种（用户明确配置或有效默认值）要定义为导出模式；保存后重新创建应得到等价渲染，不承诺字节级相同。
6. URL source 导出地址及允许的配置；当前源数据在内存被编辑时，必须区分“导出引用并重拉源”和“导出当前数据快照”。V1 不默认把大数据下载到 main thread；对 Sector Worker 无法导出完整记录的情况明确不支持或返回诊断。
7. 已配置 data、动态 DataSet、运行时过滤、地图当前视角、UI 偏好、插件配置的导出范围分别定义。工具临时图层、内部图层和不可重建运行对象不得无条件导出。
8. 不保存函数、Token/敏感请求头、临时对象 URL 或 OL 对象；相对 URL 的解析基准需记录/约定，不能让导出悄悄指向错误路径。
9. 导出不触发隐式更新、不绕过 `expectedVersion`。对正在更新的图层选择显式 busy 或一致的已提交快照，不能混合新旧事务。
10. 维持 Core JSON 校验与 Schema，插件特有约束通过既有注册机制校验；导出文件不包含动态安装代码，重建前仍由 host 注册所需插件。

第一版建议只导出已提交的可重建业务图层配置、树、视角及明确的数据策略。动态替换 source、几何参数不是本轮前置条件，可以单独立项。U05 在此基础上实施。

#### 4.2.3 验收

- AC-C05-1：初始/动态图层、Group、拖拽排序、显隐、透明度、样式和多方案图例可往返重建。
- AC-C05-2：同 ID 替换只导出新实例；移除图层和空组遵循已有配置校验（不得产生无法导入的空 Group）。
- AC-C05-3：Sector URL/Inline、字段映射和几何配置导出保留；失败的 patch 不进入配置。
- AC-C05-4：可明确区分引用和当前数据快照，遇到不支持的导出能力返回可理解的错误/诊断，不静默丢失数据。
- AC-C05-5：导出不会把原始 GeoJSON 塞进 AppState，不增加地图高频刷新成本；往返前后配置通过 Schema 和插件预检。

### C06 · Styling Capability 描述不完整（P1）

#### 4.3.1 源码证据

`core/src/types/layer-handle.ts` 的 Styling capability 包含 `getStyle`、`editable`、`thematic`。Sector plugin 声明 `thematic: ['category']`，同时通过 metadata 写 `styleGeometry: 'sector'`。UI 的 `layer-symbol.ts` 直接判断 `type === 'sector-webgl'`；完整样式编辑器再按 geometry / sector 判断字段显示。

这不是 Core 分层失败，而是能力描述缺一块。与 U01 必须联合交付。

#### 4.3.2 目标契约

在现有 Styling capability 增加可选、只读、引擎无关描述。最小方案：

```ts
export type LayerStyleSymbol = 'circle' | 'line' | 'fill' | 'sector';
export interface LayerStyleDescriptor {
  readonly symbol: LayerStyleSymbol;
  readonly editableProperties: readonly (keyof LayerStyle)[];
  // 首版可选；仅在现有 UI 真需要时加入限制描述。
  readonly limits?: Readonly<Partial<Record<keyof LayerStyle, {
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
  }>>>;
}
```

`getStyleDescriptor?()` 是否动态计算由 Adapter 决定；对于混合 geometry、空 source 的 GeoJSON，定义保守的通用显示或按当前有效数据重算。保留 `thematic` 作为既有唯一规则类型来源，避免 descriptor 和 capability 各保存一份 `thematicTypes` 产生冲突。若需按字段限制，先扩展现有字段描述/单独查询，暂不引入复杂 schema 组件。

示例矩阵（具体范围必须与现有样式校验一致）：

| 图层 | symbol | editableProperties |
| --- | --- | --- |
| GeoJSON Point | circle | fillColor/fillOpacity/strokeColor/strokeOpacity/strokeWidth/pointRadius |
| GeoJSON Line | line | strokeColor/strokeOpacity/strokeWidth/lineDash/lineCap |
| GeoJSON Polygon | fill | fillColor/fillOpacity/strokeColor/strokeOpacity/strokeWidth/lineDash/lineCap |
| Sector | sector | fillColor/fillOpacity/strokeColor/strokeOpacity/strokeWidth |
| XYZ/WMS/WMTS | 无样式编辑描述 | 不开放 vector style |

注意：这里是 UI 可编辑属性而非全部引擎内部样式能力。既有 `LayerStyle` 中 strokeWidth 等限制由 Core 和适配器最终校验；不要仅因 descriptor 存在便允许无效值。通用 UI 允许实现 sector 符号，但不依赖图层 type 或 OL 类名。

通过 `LayerInstance` 公共方法或轻量 Snapshot 描述暴露给 UI。优先复用现有 Capability getter；若描述放入 Snapshot，需处理数据源 geometry 改变的失效通知，不重复调用大量引擎 getter。旧插件未提供描述时使用现有 geometry/通用 fallback，逐步迁移，不能直接使旧插件无法编辑。

#### 4.3.3 验收

- AC-C06-1：旧插件无需修改即可使用既有能力；新 descriptor 不引入引擎依赖。
- AC-C06-2：Sector 编辑只显示支持字段，UI 不再根据 `sector-webgl` type 硬编码。
- AC-C06-3：构造一个未知 type 的 mock layer，descriptor 为 sector/line/fill，通用编辑器正常工作。
- AC-C06-4：点/线/面/混合 geometry、空数据、数据更新和动态替换实例的描述正确。
- AC-C06-5：支持字段的实际保存成功，越界或不支持参数由 Adapter 拒绝；不增加无效动态几何修改能力。

---
## 5. Adapter-OL：适配器与数据契约

### A01 · 异步 Handle 扩展契约仅覆盖 Style/Legend（P1，按需实施）

#### 5.1.1 现状

`adapter-ol/src/layers/common/create-layer-handle.ts:100-220` 中 `prepareUpdate(patch)` 接收完整 EngineLayerPatch，而 `applyStyleAsync` 只接收 `Pick<EngineLayerPatch, 'style' | 'legend'>`。Sector plugin 的 `sector-style-update.ts` 通过其提供的 `commit/rollback` 维护本地 palette、inputs、baseStyle，复用公共 OL 属性写入和补偿。这一机制已工作，不应直接删除。

当 Grid/Trajectory 等图层需要异步处理图层 options 或数据时，当前接口可能出现 `applyGeometryAsync` 等一系列专属回调，造成通用 Handle 与具体图层耦合。当前 Sector 动态几何并未接入 Runtime，此问题属于扩展契约缺口，而非既有功能失败。

#### 5.1.2 目标设计

仅在第二个异步消费者出现，或明确需要动态修改 Sector 参数时，扩展为完整的异步更新入口：

```ts
interface AppliedLayerUpdate {
  commit(): void;
  rollback(): Promise<void>;
}
interface OLLayerHandleOptions {
  // 保留旧同步 prepareUpdate。
  // 新能力与旧 applyStyleAsync 互斥，兼容期通过内部适配实现。
  applyUpdateAsync?: (
    patch: EngineLayerPatch,
    signal: AbortSignal,
  ) => Promise<AppliedLayerUpdate | undefined>;
}
```

该接口是迁移方向，不应直接照抄为最终实现。需明确扩展专属 options 与 OL 通用 options 的归属，防止同一属性被两次提交。扩展先校验整个 patch，异步准备/应用，公共 OL 写入成功后提交本地状态；失败逆序补偿。通用 setter 的回滚失败也应保留根因。`commit()` 应为不执行重型、可失败副作用的状态转移；若可能抛错，必须纳入明确的补偿契约。

取消语义：若只是因图层销毁导致 abort，旧实现可以选择直接释放资源，不再重建旧 GPU 状态；若未来支持普通用户取消而图层仍存活，则必须恢复旧提交状态。不能将两类取消混为一谈。

避免将 `source`、`geometry`、`filter` 等所有专属能力塞入 Core 的 LayerUpdate。动态数据接口需要独立产品设计和 C05 持久化语义，不属于机械扩大 patch。

#### 5.1.3 迁移与验收

- 保留 `applyStyleAsync` 兼容入口；双入口同时提供时明确拒绝，不允许重复执行。
- `prepareUpdate` 同步消费者（XYZ/WMS/GeoJSON）和透明度能力不回归。
- AC-A01-1：扩展异步操作成功且公共属性写入失败时，所有已尝试操作补偿；失败的事务不更新版本。
- AC-A01-2：abort 在 prepare/apply/common setters/commit 之间各窗口的行为明确，销毁不产生迟到写入。
- AC-A01-3：新增一个带异步 options 的测试图层，无需修改 Core 或新增专用 callback；测试验证旧入口等价。
- 如没有真实消费者，将 A01 保留为设计记录，不提交无意义的兼容层。

### A02 · GeoJSON 字段类型推断依赖记录遍历顺序（P1）

#### 5.2.1 证据与影响

`adapter-ol/src/layers/geojson/vector-properties.ts` 的 `getFields()` 遍历 feature properties，对 string/number/boolean 执行 `fields.set(name, typeof value)`。同字段出现混合类型时，后一个值覆盖前一个，且数值字段判断未在该方法中筛除非有限数值。`getFieldValues()` 则单独筛选有限数和有效标量。

例如 RSRP 的值为 `[-95, -100, '-85']`，当前字段可能被描述为 string；反转数据顺序可能变成 number。这会影响字段下拉、区间图例可用性和生成算法选择。不能直接将混合类型强制转换成数字，因为已有 Thematic 和 GeoJSON 渲染将数字 `1` 与字符串 `'1'` 区分。

#### 5.2.2 修改方案

建立轻量的顺序无关类型分布统计，优先复用 `@gis-kit/thematic` 已有字段分析语义。在确定其 API 适用性后再选择直接复用或提取纯函数；不要把每次字段列表读取升级为完整分位数计算。

建议目标描述包含：有效 primitive 类型集合、数值/字符串/布尔数量、缺失/非法数量（确有消费者时才完整统计）。Core 当前 `LayerField.type` 仅有三种值，不能直接返回未经类型定义的 `mixed`。兼容方案：保留现有 type，新增可选 `valueTypes` 或分类支持描述，针对 mixed 明确禁止自动假定区间字段；若确需扩大 union，同步审查 UI、Schema、外部消费者和测试。

```ts
// 目标示意；不是要求为每个字段保存原始值列表。
interface LayerFieldTypeSummary {
  readonly types: readonly ('number' | 'string' | 'boolean')[];
  readonly missingCount: number;
  readonly invalidCount: number;
}
```

性能约束：发现字段类型可用 bitmask / 计数一次扫描完成；不缓存 N×F 原始观测矩阵。仅对用户选择的字段按需读取 `getFieldObservations()`，保留重复值权重。字段缓存沿用 source 变更失效机制，评估 source change 是否包含不影响属性的高频事件。空字段和缺失字段不要与数值 0 混淆，几何对象不参与专题字段列表。

#### 5.2.3 验收

- AC-A02-1：同一组记录顺序正反、随机打乱后字段类型描述一致。
- AC-A02-2：数字、字符串、布尔混合及空值、非有限数值、对象的分类行为明确。
- AC-A02-3：重复值统计仍保留权重，分类区分 `1` 和 `'1'`；不会因类型推断自动改变数据值。
- AC-A02-4：GeoJSON 更新后字段缓存失效，新字段、消失字段和时间维度正确刷新。
- AC-A02-5：以 1 万/10 万/50 万条样本测量首次字段读取和选择字段观测耗时，避免无界缓存。

### A03 · 专题匹配逻辑分散、边界语义存在分歧（P1）

#### 5.3.1 当前实现

| 模块 | 证据 | 现有行为 |
| --- | --- | --- |
| `@gis-kit/thematic` | `geojson-style-kit/src/index.ts` 导出 `matchLegendValue` | 独立数据分析与专题匹配 |
| `adapter-ol` | `vector-styling.ts` 的 `createLegendRules` | category Map，interval find，支持 includeMax，null/undefined 使用 noData |
| `ol-extensions` | `sector/data/prepare.ts` | 频点归一化匹配，range 左闭右开，同一渲染实例可能代表多个记录 |
| `ol-extensions-plugins` | `sector-style.ts` | 仅支持正数频点 category，转换 Core 图例至 Sector palette |

差异不能一律认定为 Bug。例如 Sector 的频点必须能作为有效几何输入，`readSectorRecords()` 会跳过无效频点记录；因此当前频点 noData 未必有可绘制对象。Sector 原生 range 的上界语义不一致，也不表示当前仅支持 category 的 Runtime 接入已经出现区间渲染错误。

另一个需要独立核对的现有契约：GeoJSON `ruleFor()` 可返回 noData，但 `rules()` 与 `Legend.vue` 的过滤 UI 主要面向普通分类规则。首版不擅自把 noData 改为可点击过滤；如需支持，必须明确规则 ID 唯一性和过滤交互。`visible` 字段当前展示与渲染语义也需先通过现有契约测试固定，不顺手改成另一套显隐系统。

#### 5.3.2 统一语义优先，代码复用其次

先建立跨包一致性测试集，再决定是否抽取 `compileLegendMatcher()`。不同包可以通过公共纯算法或共享测试样本统一行为，不能为了复用代码让独立 OL 扩展依赖 Runtime。

| 输入 | 通用专题建议语义 |
| --- | --- |
| null / undefined | noData；无配置则基础样式 |
| 合法标量且命中枚举 | matched，类型严格一致 |
| 合法数值且命中区间 | matched，遵循 includeMax |
| 合法但未命中 | unmatched，基础样式 |
| 非法数值 / 不支持的对象 | invalid，基础样式，除非明确契约另有定义 |

```ts
// 可选后续 API，先核对 thematic 当前类型，避免另建相似 Legend 模型。
const matcher = compileLegendMatcher(normalizedLegend);
const result = matcher.match(observation);
```

- 编译时构建类别 Map；区间规模通常较小，线性查找足够，只有真实基准证明必要时再引入二分搜索。
- 返回匹配状态及必要规则身份，不为每个 feature 在热路径构造大型对象；高性能 Sector Worker 可使用专用低分配表示。
- 归一化属于输入边界，普通 GeoJSON 不自动数值化字符串；Sector 对频点的 numericFrequency 语义在适配/数据准备阶段显式处理。
- 同频点实例由多个记录合并时如何选代表记录、按其他指标使用何种聚合（first/max/avg 等），属于 Sector 业务决策，不能由通用 matcher 擅自决定。
- 如果 `@gis-kit/thematic` 提供匹配器，应保持纯 TS、无 Core 依赖；adapter 可使用它，原生 extensions 如需依赖也仅依赖纯算法包。不得引入依赖环。若引入整个 SDK 影响独立包体积，优先独立纯函数或共享测试而非强行依赖。
- Core 负责 LayerLegend 配置校验及方案管理，不承担每个像素/实例的匹配。
- UI 自动生成图例依然只修改草稿；取消、失败不写地图。

#### 5.3.3 验收

- AC-A03-1：共享案例覆盖数字/字符串/布尔、空字符串、null、undefined、非有限值、区间外值、分段断点、最后闭合端点。
- AC-A03-2：同一规则和同一规范化输入，SDK 结果、GeoJSON 颜色和过滤规则一致。
- AC-A03-3：Sector 频点数值归一化与频点观测、生成、recolor 一致；无效几何频点不伪造 noData 实例。
- AC-A03-4：unmatched 继续用基础 Style，无 `default` / `unmatchedStyle` 配置或独立图例项。
- AC-A03-5：保持实际代表记录、拾取顺序、Worker 消息及颜色缓存性能；若扩展 interval，需先明确上下界和重叠语义再宣称支持。

---

## 6. UI-Vue：能力驱动和交互收敛

### U01 · 通用 UI 直接识别 Sector 图层（P1）

#### 6.1.1 证据

`ui-vue/src/features/legend/layer-symbol.ts` 中 `if (type === 'sector-webgl') return 'sector'`；`LayerStyleEditorDialog.vue` 读取 `layer.getMetadata().styleGeometry` 并以 point/line/sector 判定字段显示。新增图层时需同时修改插件与通用 UI，这是现有扩展边界的实际耦合。

#### 6.1.2 方案（联合 C06）

- 插件和 Adapter 负责声明 StyleDescriptor；UI 根据 `symbol` 选择已有 LegendSwatch，根据 editableProperties 组织通用表单控件。
- 用字段能力取代 `!point && !sector` 之类的显示判断。可以按 symbol 决定通用预览布局，但不能通过 type 判断哪个字段有效。
- `styleGeometry`、`geometryType` 暂保留作为兼容元数据；对旧插件使用通用几何 fallback，不再加入新的具体类型字符串分支。
- 未知类型支持已有通用字段时，不需要修改 UI；完全新型的渲染参数或预览形态仍可能需要新 UI 扩展，这是合理边界，不承诺所有图层都零 UI 开发。
- 不增加 JSON Schema 表单引擎、远程组件加载或复杂编辑器注册表。`LegendSwatch` 现有 legend/preview 模式继续使用，图例项采用规范化符号，基础样式预览保持真实。

AC-U01：使用一个未在 UI 中声明过的 mock layer type（支持 sector 符号和基础字段），完整验证展示、编辑、保存、取消；对 `ui-vue/src` 检查不新增具体扩展 type 分支。既有 Sector / GeoJSON / 静态底图的图例呈现不回归。

### U02 · LayerStyleEditorDialog 承担过多编辑领域职责（P1）

#### 6.2.1 当前问题

`ui-vue/src/features/layer-manager/LayerStyleEditorDialog.vue` 同时维护基础样式 draft/original、legend schemes、active/default 指针、规则子编辑器引用、恢复基线、样式校验、tab、保存和冲突处理。`features/legend/use-layer-edit-session.ts` 已提供版本校验和保存，另有 `legendBaselines` WeakMap。已有 `LegendEditor` 可复用，不能再建第二套分类规则表单。

该组件的复杂度主要来自多种相互作用的编辑状态，不单纯是 template 太长。盲目拆组件可能出现多个 draft 和 watch 双向同步，反而造成隐性回归。

#### 6.2.2 建议结构

```text
features/layer-style/
├── LayerStyleEditorDialog.vue  # dialog、tab、布局、统一提交入口
├── BaseStyleEditor.vue         # 受控表单，依据 descriptor
├── StylePreview.vue            # 复用 LegendSwatch
├── LegendSchemeEditor.vue      # 方案列表和选中方案编辑
├── use-layer-style-draft.ts    # 单一编辑草稿所有者
├── legend-scheme-plan.ts       # 纯函数增删切换、校验
├── style-validation.ts         # UI 预校验，最终以 Runtime 为准
└── use-layer-edit-session.ts   # 迁移或复用现有实现，避免第二份
```

目录为目标参考；可先在现有 features 中抽取纯函数和 BaseStyleEditor，再视调用关系迁移。保持公开导出与路由不变，避免同时移动大量无关文件。

草稿示意：

```ts
interface LayerStyleDraft {
  readonly baseVersion: number;
  readonly style: LayerStyle;
  readonly legends: readonly LayerLegendEntry[];
  readonly activeLegendId: string | null;
  readonly defaultLegendId: string | null;
}
```

- 原始快照不可变；所有子组件只读 props，发出明确操作意图，父 composable 统一更新草稿。
- 快捷编辑进入完整样式设置：传递当前草稿和基准版本；完整设置保存只提交一次 `layer.update`，取消恢复进入前的快捷草稿，不自动保存。
- 切换 tab/方案时保留合法草稿；规则输入未通过校验时禁止最终提交，不丢弃其他方案。
- 更新期间显示 saving，外部版本冲突提示用户重新加载或取消；同 ID 替换的实例不可提交旧草稿。
- 不主动把 activeLegendId/defaultLegendId 合并成新模型；当前 Core 支持 fallback，UI 必须保持既有契约，若产品另定交互先单独确认。
- LegendPanel 快捷编辑移除新增 noData 入口，完整设置仍支持；未匹配值不展示独立图例。删除草稿态紧凑；保存后不再存在生效图例的卡片消失；仅整个面板为空时出现简洁全局空状态。若删除专题后仍有已配置默认图例，按现有生效指针规则展示，不凭空新增或自动激活其他专题。
- Reset 的基准所有权交由 U03 处理，不在每个子组件分别记录。

#### 6.2.3 验收

- AC-U02-1：快捷编辑、完整设置、保存、取消、外部版本冲突、切换实例、异步保存失败均保留现有可观察行为。
- AC-U02-2：新增/删除默认及专题方案，普通规则清空、仅 noData、无图例等边界均有测试。
- AC-U02-3：只修改未激活方案不触发不必要的 GPU recolor；保存失败保留草稿，成功只提交一次。
- AC-U02-4：新增控件只需要能力描述和通用字段映射；组件之间不存在重复的独立图例状态源和循环导入。
- AC-U02-5：编辑会话销毁后异步返回不污染新会话；键盘操作、焦点和现有主题/i18n 不回归。

### U03 · Legend Reset 的恢复基准不稳定（P1）

#### 6.3.1 现状

`LegendPanel.vue` 在首次观察到可见图层时将 style、legends、active/default ID 存入 `legendBaselines` WeakMap；`LayerStyleEditorDialog.vue` 也读取此映射。源码注释明确这是在 Core 未提供创建时样式之前的临时方案。

若图层在不可见或面板尚未挂载时先被外部 API 修改，第一次观察的结果不一定等于创建状态。Reset 由 UI 挂载顺序决定，且图例面板与样式设置可能共享不稳定基线。

#### 6.3.2 方案

先明确产品语义：

| 操作 | 推荐基准 |
| --- | --- |
| 编辑取消 | 本次会话打开前的已提交状态 |
| 图层样式/图例重置 | 本次 Runtime 实例创建时的有效外观 |
| 恢复整个应用出厂配置 | Host 提供的原始应用配置，独立操作 |

第二项是本次建议；如果用户要求从导入工作区后的状态重置至项目出厂模板，需要额外的 host baseline，不混在图层 Reset 中。Runtime 创建时以已规范化配置加有效默认样式记录一个轻量不可变 baseline，图例和样式作为同一事务恢复，保留其他属性（显隐、排序、数据等）。不要缓存完整原始 GeoJSON。

目标 API 可为 `getInitialAppearance()` 返回只读 style/legends/指针，UI 仍使用带 expectedVersion 的 `layer.update()`；不必同时新增多个 reset 方法。C05 的创建配置保存可复用，但二者不能混淆实时 export 和初始 baseline。

AC-U03：先修改再打开面板、初始隐藏后显示、导入工作区、同 ID 重建、动态添加图层、Reset 失败等测试；恢复时不复活已删除实例或其他图层，不修改不属于 appearance 的数据。

### U04 · FeaturePicker 大量候选 DOM 与重复查询（P1，可独立实施）

#### 6.4.1 证据

`ui-vue/src/components/FeaturePicker.vue` 直接遍历 `pick.candidates`，每条执行 `layers.find(...)` 读取图层名称，使用 index 作为 key。候选数 N、图层数 M 时，名称查找最坏 O(N×M)，同时创建 N 条 DOM。用户此前遇到千级候选重叠场景，属于实际需求。Core `feature-pick-coordinator.ts` 已有合并候选、取消、异步超时和锚定机制，本轮不重写它。

#### 6.4.2 修改方案

```text
FeaturePickState（完整、原顺序候选）
  -> 构建 layerId -> title 的 Map
  -> 按图层聚合并保留首次出现的层顺序和层内原顺序
  -> 全量候选搜索（标题、ID、图层名）
  -> 每页或虚拟窗口仅渲染可见候选
  -> 选择时传回原 FeatureReference
```

推荐首版分页，默认每页 10–20 条为设计建议，实际 UI 根据空间调整。比虚拟滚动更易维护键盘焦点、分组头和可访问性。单个候选仍由现有 Core 直接选择，不额外弹窗。小量候选无需强行增加搜索操作；大量候选显示搜索和结果数，固定最大高度，复用 ScrollArea。避免候选对象序列化作为 key，使用稳定 typed identity（layerId + featureKey 或 typed id），无稳定 ID 时使用本次拾取会话内唯一序号，不能将数字 1 和字符串 '1' 混淆。

保持原始候选完整性，不硬截断前 100 条，不按 ID 字符串猜测小区/站点业务分组；查询跨全部候选，不仅当前页。若按层分组改变原全局顺序，明确界面仅分组展示，不改变 Core topmost 选择语义。

拾取状态失效：新 pick 重置查询/页码；原候选不可选择时遵循现有 Core canSelectFeature 校验；图层删除、隐藏、换源后禁止陈旧选择。保留 anchored popup 的定位、native overlay、Escape、焦点回到地图、移动/缩放期间的既有取消语义。

#### 6.4.3 验收

- AC-U04-1：0/1/2/1000/10000 候选，行为正确；大量候选 DOM 数受分页窗口限制，不按全量渲染。
- AC-U04-2：多图层重名、同 ID 不同类型、搜索无结果、分页回退、原候选选择全部正确。
- AC-U04-3：图层名称查找由一次 Map 构建提供；记录实际分组/搜索耗时与交互长任务。
- AC-U04-4：原生 overlay、非锚定 fallback、异步部分失败、快速连续点击、关闭和键盘交互不回归。

### U05 · Workspace 仅持久化初始配置的有限子集（P1）

#### 6.5.1 现状及性质

`ui-vue/src/workspace-config.ts` 以 `app.config.layers` 为基准进行 capture，并通过 `WeakSet<LayerInstance>` 限定初始对象身份，排除同 ID 替换后的实例。合并当前 ownVisible、zIndex、style、legends、opacity 等，保存 UI theme/locale/layout。该范围是已存在的设计，不能当成未经确认的丢数据 Bug。

动态创建图层、移动至不同父组、修改专属 options、数据源更新等不一定能完整持久化。未来 gis-exec 需要场景往返时，这一范围不足。

#### 6.5.2 方案（依赖 C05）

- Core 提供可重建配置导出，UI 只负责 workspace UI 偏好、保存触发、防抖、存储和恢复提示。
- 保留现有 `captureWorkspaceConfig` API，兼容期按明确 mode 区分 `initial-config-only` 与 `runtime-scene`；是否默认切换由产品和兼容策略决定。
- 旧工作区继续按现有迁移处理，Sector 的旧 source/geometry/frequency migration 保持 examples 层的业务归属，不搬入 Core。
- 视角、时间过滤、临时工具对象是否持久化单独说明，不暗中扩大保存范围。
- localStorage 适合小 JSON 配置，不适合 50 万条 Inline GeoJSON；对容量超限、无法序列化、导出不支持的数据返回提示，保留旧工作区，不静默清空。需要大数据场景持久化时另行设计 IndexedDB/OPFS 等方案。
- 导入时先 Schema 校验及所需插件检查；现有 app 仍可使用时不要因为新配置失败就先销毁旧 app，替换策略需兼顾内存成本。旧示例初始化失败回退策略可保留。

AC-U05：初始工作区兼容、动态业务图层往返、同 ID 替换、组重排、Sector 特有 options、版本冲突、超配额及损坏 JSON；刷新后视觉与配置一致，失败不悄悄覆盖有效存档。

---

## 7. OL-Extensions 与官方扩展插件

### E01 · Sector Worker 故障后丢失已提交布局上下文（P1，先复现）

#### 7.1.1 源码证据

`ol-extensions/src/sector/SectorWebGLLayer.ts:244-257` 的 onError 终止 Worker 并清空引用，pending 请求失败；下次 getWorker 创建新实例。`sector/data/sector.worker.ts` 在 Worker 内部持有 committed DatasetLayout，recolor 要求 `committed.id === request.base`，prepare 也依赖已有 source；缺失会报 `Sector color base is unavailable.` / `Sector data source is unavailable.`。

因此 Worker 非正常退出后，主线程的旧 GPU snapshot 可能仍有效，但新 Worker 并无旧 layout/source。依赖旧 source 的 style、filter、geometry 更新可能持续失败，直到显式 setData。该异常链路需要模拟 Worker crash 验证。

#### 7.1.2 推荐恢复策略

第一版优先做到明确的故障可观察和可恢复，而非强行实现全自动重建。维护小型 Worker 会话状态（不是独立全局状态机）：ready / failed / recovering / disposed。区分 Worker transport 崩溃、单个请求校验失败、WebGL context lost 和普通用户取消；只有确实丢失 Worker 状态时才重建。

```text
Worker crash
  -> 使 worker generation 失效，拒绝 pending
  -> 保留最后 committed CPU/GPU snapshot（若 GPU 仍有效）
  -> 标记 Worker layout 不可继续使用
  -> 下次依赖数据的操作或显式 reload 触发恢复
  -> 用已提交数据来源及几何重建 Worker layout
  -> staging 成功后切换，执行待处理更新或按契约要求重试
  -> 失败保留旧可用画面、报告错误，禁止无限自动重试
```

数据恢复策略：URL 可保存已提交 URL 配置并明确是否允许重新请求（接口返回新数据时不是严格恢复旧快照）；Inline 可由调用方提供重新加载数据，或使用现有可安全保留的记录表示重建，不能假定 snapshot.records 足以无损恢复原始几何，也不无条件额外缓存完整 GeoJSON。若无法恢复，明确提示需要 setData，而非每次 recolor 重复报同一个底层错误。初次加载失败与已有图层恢复失败分别处理。

恢复期间对新 style/data/filter 操作明确排队或 latest-wins（保留当前原生最新意图机制）；通过 requestId + worker generation 防止旧响应写入新会话。禁止同一故障重复创建多个恢复 Worker。dispose 立即废弃 generation，清理所有 pending、监听和 staging GPU 资源。

恢复应与现有 GPU staging 事务保持一致。尤其检查 replace/worker commit 消息失败的边界：不要在失败路径将已激活的 GPU 状态误当成旧状态；先写故障注入测试再选择补偿或重新同步方案。

#### 7.1.3 验收

- AC-E01-1：已完成 setData 后模拟 Worker error，旧画面和选择在可用情况下保持，pending Promise 有明确失败结果。
- AC-E01-2：后续 recolor/geometry/filter 不向空 layout 盲目发请求，能够受控恢复或返回明确的 reload-required 错误。
- AC-E01-3：恢复过程中连续操作、取消、销毁、旧 Worker 迟到消息、重复失败均无泄漏和未处理 rejection。
- AC-E01-4：URL 重新请求发生数据变化时更新选择和字段观测，不能把新数据伪装为旧快照恢复；Inline 无恢复来源时提供明确行为。
- AC-E01-5：不增加稳定运行时的全量 buffer 拷贝或每帧 Worker 请求；通过生产浏览器验证。

### E02 · SectorWebGLLayer 内部协调职责逐渐增加（P2）

当前约 479 行，兼有 public API、committed/desired、Worker 编排、GPU staging 提交、snapshot、索引、属性、拾取/高亮及销毁。Renderer、batch、prepare、picking 已分开，现状并不需要整体重写。

仅在 E01 或动态几何/数据接入确需拆分时，抽取以下独立职责：

```text
sector/
├── SectorWebGLLayer.ts          # OL public Layer API、渲染生命周期
├── runtime/
│   ├── sector-worker-client.ts  # Worker 会话、消息 ID、错误/取消、释放
│   └── sector-update-controller.ts # 调度与提交协调，是否需要以实际代码为准
├── renderer.ts                 # 保持 GPU 渲染职责
├── batch.ts
├── picking.ts
├── config.ts
├── geometry.ts
└── data/                       # Worker、prepare、snapshot、values
```

Worker client 不持有 OL Map，不管理 GPU 对象。唯一 committed/desired 所有者不变；UpdateController 若成为镜像转发或第二个 snapshot 所有者，应撤销该抽象。Renderer 不自行发起数据请求，picking 读取最后已提交的 snapshot。对外 API 和现有 Worker 协议优先保持稳定。

AC-E02：等价数据生成实例数、chunk、绘制顺序、拾取结果和颜色；不增加每帧 buffer 上传、结构化克隆次数或中间数据拷贝；所有原生测试和生产 demo 通过。没有 E01/业务需求时仅保留本节，不以行数为理由实施。

### 7.3 新子包 ol-extensions-plugins：保留结构，定向改善

`plugins.ts`、`sector-config.ts`、`sector-runtime.ts`、`sector-style.ts`、`sector-style-update.ts` 的分工已较明确。集合 Plugin 和独立 Plugin 复用内部注册，依赖 `openlayers-adapter`，examples 只负责安装和迁移，设计符合当前目标。

| 观察 | 修改归属 | 处理建议 |
| --- | --- | --- |
| `loadSectorData()` 自行实现超时 | C01 | 官方创建信号统一后迁移取消，不随意删除超时 |
| `getMetadata().styleGeometry` | C06/U01 | 类型化 style descriptor，兼容 metadata |
| `createCapabilities()` 只提供 frequency | A02/A03 / 新需求 | 任意指标专题另立项，不在本轮扩展范围 |
| `owner.bind()` 独立订阅选择 | 后续第二个高级图层 | 现有方式合理；有重复消费者再提炼高亮公共能力 |
| Handle 仅接收 opacity options | A01/C05 | 保持配置与运行时更新边界，不把 fields/geometry 偷传给通用 Handle |
| location 依赖可选 source.extent | 后续需求 | 可以研究原生已提交范围能力，不在本轮伪造定位数据 |

当前 `feature.identify` 返回 recordId 和属性，但未声明 `canSelectFeature`。若后续支持换源/过滤，需补充选择有效性契约，不能仅以 `getRecord` 存在就等同可见可拾取（记录可能因过滤或 maxRings 未绘制）。这是未来功能的验收要求，不另设本轮 P0。

不创建 ExtensionPluginBase、ExtensionManager 或独立 CapabilityRegistry。不让 `adapter-ol` 反向依赖 `ol-extensions-plugins`，不自动安装所有扩展到 Core。

---

## 8. 状态快照性能及文档治理

### S01 · AppState 全量读取和序列化（P2，基准驱动）

#### 8.1.1 证据

`core/src/state/app-state.ts` 的 `refresh()` 读取 `base = this.read()`、遍历 contributors、调用 `stateValue()` 与 `JSON.stringify()` 比较每个 branch 签名。`read-snapshot.ts` 遍历全部 layer，读取有效 style/legend/metadata；`map-service.ts` 的 onViewChange 会触发 refresh。

现有代码已经保留未变化 branch 的不可变引用，能够减少 Vue 消费端更新。问题是即使只有 map 改变，仍进行全量读取和序列化；不能据此直接断言这是实际帧率瓶颈。GeoJSON metadata 有缓存，也不能简单认为每帧都扫描全量 feature。

#### 8.1.2 优化顺序

1. 建立基准：地图连续平移/缩放，10/100/500 图层，分别控制图例规则规模；测量 refresh 次数、各 domain 读取耗时、序列化耗时、堆内存、UI 更新次数和长任务。
2. 先解决重复投影的低风险优化（例如稳定已提交 legend 的规范化缓存），确保失效条件覆盖 style/legend/capability 变化。
3. 若证据充分，再增加领域 dirty 标记：

```ts
// 内部目标示意，不要求改动公开 AppState API。
state.invalidate('map');
state.invalidate('layers');
state.invalidate('data');
state.invalidate('interactions');
```

4. 每个领域唯一状态来源保持不变；维护显式依赖，例如数据改变可能影响 layer metadata、选择有效性；视图投影改变可能影响引擎定位和状态，不能盲目只标记 map。
5. 保留兼容 `refresh()` 作为全量路径；未迁移的第三方 contributor 保守刷新。仅当所有路径的 dirty 传播有覆盖时再扩大优化。
6. 不默认为了节流而把所有状态通知推到下一帧；事务提交、版本冲突和立即 snapshot() 读取必须保持契约。若引入 frame coalescing，只用于已定义的高频视图事件并验证最终状态。

AC-S01：同一操作序列优化前后快照内容、revision、事件和引用复用符合现有语义；只改变 map 时可验证无不必要的 layer 读取；记录同环境 A/B 性能收益。未测到收益不合入复杂缓存系统。

### D01 · 文档与实际实现不同步（P2，可随阶段随手修复）

当前根 README 仍主要列四个 workspace 包，描述 Adapter 只支持 XYZ/GeoJSON，并以单 `layers[].legend` 作为说明；实际 Adapter 已注册 xyz/wms/wmts/geojson，已增加 Sector 官方插件、多方案图例和 `@gis-kit/thematic`。这是直接可见的文档落后。

修改方案：

- README 列出七个子包、依赖关系、适用场景、正确安装方式和 examples。
- 统一实际 npm 名称：`packages/core` 对应 `@gis-kit/gis-core`；`packages/geojson-style-kit` 对应 `@gis-kit/thematic`。仓库当前仍叫 create-gis-app，不在本轮强制更名。
- 更新 Runtime API、Vue UI API、配置 Schema、兼容策略和插件接入文档，区分现有与 proposed API。
- 记录图例 defaultLegendId 与 noData 的不同语义、支持的字段、数据来源和异步取消能力。
- 根 README 的快速示例可验证，保持原生 Sector 独立示例和 Runtime basic-vue 示例；检查 pnpm 脚本和 Prettier/ESLint 实际配置，不依靠过时文字。
- 历史设计文档不需要逐字重写，标注审查基线/已被替代的章节/当前实现链接；避免 Agent 将已完成旧任务重复执行。

AC-D01：示例导入和类型检查通过，配置示例通过实际 schema；新增/迁移 API 的文档在相应实现提交一起更新。

---
## 9. 目标依赖关系与目录

### 9.1 依赖方向（箭头指向被依赖者）

```mermaid
graph TD
  App[业务应用] --> Core[gis-core]
  App --> Adapter[adapter-ol]
  App --> UI[ui-vue]
  App --> Plugins[ol-extensions-plugins]
  Adapter --> Core
  UI --> Core
  UI --> Thematic[thematic]
  Plugins --> Core
  Plugins --> Adapter
  Plugins --> Ext[ol-extensions]
  Adapter --> OL[OpenLayers]
  Ext --> OL
```

A03 若需要引入纯专题匹配依赖，可在实际测试和依赖分析后增加 Adapter/Extensions 到 Thematic 的单向边；本图不宣称这些新增依赖已经存在。`ol-vue` 继续作为可选 OL 专属 UI 扩展，遵循已有依赖方向，不纳入本次大规模调整。

### 9.2 目标文件变化（增量参考，不是强制目录树）

```text
packages/
├── core/src/
│   ├── runtime/
│   │   ├── gis-app.ts                [修改 C01]
│   │   └── cleanup-coordinator.ts     [修改 C01]
│   ├── layers/
│   │   ├── layer-creation.ts         [修改 C01/C05]
│   │   ├── layer-service.ts          [修改 C01/C03/C05]
│   │   ├── layer-instance.ts         [修改 C03/C04/C05/C06]
│   │   ├── layer-legend-state.ts      [建议新增 C04]
│   │   ├── layer-update-plan.ts       [建议新增 C04]
│   │   └── layer-config-export.ts     [按需新增 C05]
│   ├── data/data-set.ts              [修改 C02]
│   ├── types/{layer,layer-handle,data}.ts
│   └── state/{app-state,read-snapshot}.ts
├── adapter-ol/src/layers/
│   ├── common/create-layer-handle.ts  [A01，按需]
│   └── geojson/
│       ├── geojson-layer.ts           [C01/C06]
│       ├── vector-data-sync.ts        [C02]
│       ├── vector-properties.ts       [A02/C06]
│       └── vector-styling.ts          [A03/C06]
├── geojson-style-kit/src/             [A02/A03，复用或局部增强]
├── ui-vue/src/
│   ├── features/layer-style/          [U02，按实际结构逐步提取]
│   ├── features/legend/               [U01/U02/U03]
│   ├── components/FeaturePicker.vue   [U04]
│   └── workspace-config.ts           [U05]
├── ol-extensions/src/sector/
│   ├── SectorWebGLLayer.ts            [E01/E02，按需]
│   ├── data/                          [A03/E01，按需]
│   └── runtime/                       [E02，按需]
└── ol-extensions-plugins/src/sector/  [C01/C06 适配迁移]
```

不要求为每个问题单独创建文件或类型。`ol-extensions-plugins`、现有 LayerTree、Group、Plugin、ResourceScope 和 OLMapAdapter 继续复用。

## 10. 分阶段实施计划

### 10.1 依赖关系

```mermaid
graph LR
  B[基线与回归证据] --> C01[C01 创建取消]
  B --> C03[C03 提交后错误]
  C03 --> C02[C02 数据事务]
  C03 --> C04[C04 更新计划]
  B --> C06[C06 样式描述]
  C06 --> U01[U01 UI 解耦]
  U01 --> U02[U02 编辑器拆分]
  B --> A02[A02 字段类型]
  B --> U04[U04 拾取优化]
  C01 --> C05[C05 配置导出]
  C04 --> C05
  C05 --> U03[U03 重置基准]
  C05 --> U05[U05 工作区]
  A02 --> A03[A03 匹配语义]
  C01 --> E01[E01 Worker 恢复]
  E01 --> E02[E02 按需拆分]
  B --> S01[S01 基准优化]
```

A01 由实际第二消费者或动态更新需求触发。D01 按各阶段实施内容更新。上图表示推荐交付依赖，不要求所有独立任务严格串行，也不授权多个 Agent 并发修改同一领域状态文件。

### Phase 0：建立基线（必做，禁止直接重写）

| Task | 交付 | 验收 |
| --- | --- | --- |
| T00-01 | 记录实际 HEAD、branch、git status、工作区改动、现有 workflow run | 不覆盖用户已有修改；当前源码与本设计差异逐项记录 |
| T00-02 | 执行现有 lint/typecheck/test/build；列出已知跳过及失败 | 记录实际命令、退出码、环境、结果，不将基线失败归咎于新实现 |
| T00-03 | 为 P0 添加最小失败复现或特征测试 | 区分已复现和未复现；对不成立的风险缩小或撤销任务 |

### Phase 1：可靠性与事务收敛（优先 P0）

| Task | 对应问题 | 修改范围 | 完成条件 |
| --- | --- | --- | --- |
| T01-01 | C01 | creation context、关闭取消、官方 Factory | AC-C01；保持现有 blocking init，资源归属明确 |
| T01-02 | C03 | 统一 commit 与 snapshot/observer 错误语义 | AC-C03；先覆盖普通 layer update 与已有 group 操作 |
| T01-03 | C02 | DataSet 同步关键参与者、GeoJSON 单次解析 | AC-C02；复用 T01-02 的提交后语义 |
| T01-04 | D01 | 生命周期、数据更新、取消文档 | API 与测试一致 |

阶段门禁：所有新增异常回归通过；既有 Group、更新队列、资源释放、Sector 和 GeoJSON 不回归。此阶段不实施非阻塞图层加载，也不扩大为多图层通用事务平台。

### Phase 2：扩展性与现有 UI 收敛（建议在 GridWebGLLayer 前完成）

| Task | 对应问题 | 修改范围 | 完成条件 |
| --- | --- | --- | --- |
| T02-01 | C06 + U01 | StyleDescriptor、Adapter/Plugin 迁移、通用 UI | 未知 LayerType 可以使用既有通用样式字段和符号 |
| T02-02 | C04 | 纯 legend state、update plan | 无重复状态所有者；现有图例语义保持 |
| T02-03 | U02 | 单草稿所有者、Dialog 组件拆分 | 保存/取消/切换/冲突完整通过 |
| T02-04 | A02 | 顺序无关字段类型描述 | 混合类型及原始观测测试通过 |
| T02-05 | U04 | FeaturePicker Map 索引、分组、搜索、分页 | 千级候选 UI 性能有实际证据 |
| T02-06 | D01 | 能力描述、编辑交互和扩展示例文档 | 官方示例和 mock 未知 type 验证 |

若用户准备立刻开发第二种高级图层，优先 T02-01，其他 P1 可根据依赖独立排期。不要将所有 P1 设成新增图层的强制前置门禁。

### Phase 3：配置闭环与专题规则统一（为 GIS Agent 准备）

| Task | 对应问题 | 修改范围 | 完成条件 |
| --- | --- | --- | --- |
| T03-01 | C05 | 当前树和已提交配置导出 | 业务图层往返重建，数据策略明确 |
| T03-02 | U03 | 创建时有效 appearance baseline | 重置不受 UI 挂载时机影响 |
| T03-03 | U05 | Workspace 复用 Core export | 历史兼容及动态场景按定义往返 |
| T03-04 | A03 | 跨包匹配契约及共享实现（如必要） | 同一规范化输入匹配一致，无独立 unmatched 样式 |
| T03-05 | D01 | 配置、持久化、专题 API 文档 | 说明限制与非目标 |

阶段门禁：使用 basic-vue 完成添加图层、修改样式、导出、重新创建、图例/属性/拾取的端到端演示。明确哪些运行态不能导出，不以导出所有 JS 对象作为验收目标。

### Phase 4：按需演进（不是当前必做范围）

| Task | 对应问题 | 启动条件 |
| --- | --- | --- |
| T04-01 | A01 | 新增真实异步 options/数据消费者 |
| T04-02 | E01 | Worker crash 可复现，或业务需要长会话可靠恢复 |
| T04-03 | E02 | E01/动态操作导致 Worker 协调实际复杂度增长 |
| T04-04 | S01 | 性能采样证明全量投影是显著开销 |
| T04-05 | C01 后续 | 有明确慢加载/失败隔离产品需求，设计非阻塞加载、retry、loading/error 状态 |

非阻塞加载不是简单移除 await。需要另行定义 pending 节点身份、Group 发布原子性、zIndex、取消、重试、UI loading/error、数据失败隔离及版本契约。

### 10.2 建议实际执行次序

先 T00；确认 P0 复现后按 T01 处理。若需要快速产生用户可见价值，可将 U04 和 C06/U01 作为低耦合任务独立推进。下一种高级图层可以作为 Capability 设计的真实验收消费者。Phase 3 不是所有业务功能的前置条件，Phase 4 更不应该阻塞基础能力建设。

## 11. 测试与验收矩阵

### 11.1 现有测试文件优先复用

| 范围 | 现有入口（相对 `packages/`） | 新增覆盖 |
| --- | --- | --- |
| App 生命周期 | `core/test/gis-app.test.ts`, `resource-scope.test.ts`, `ownership.test.ts` | init/dispose、abort、late handle、非合作工厂 |
| 图层创建和更新 | `core/test/layer-service.test.ts`, `layer-updates.test.ts`, `runtime-regressions.test.ts` | pending add/remove、attach race、提交后投影异常 |
| Group | `core/test/layer-move.test.ts`, `layer-opacity.test.ts` | 原有补偿语义与新事务一致性 |
| Data | `core/test/data-interaction-events.test.ts` | participant、多消费者、重入、observer 错误 |
| State | `core/test/app-state.test.ts` | 投影恢复、引用保持、事件和 revision |
| Legend | `core/test/layer-legends.test.ts`, `legend-rules.test.ts` | legacy、多方案及默认回退、noData/unmatched |
| Capabilities | `core/test/layer-capabilities.test.ts`, `runtime-boundaries.test.ts` | style descriptor、兼容旧插件、无引擎依赖 |
| 配置 | `core/test/config-schema.test.ts` | export roundtrip、插件预检、数据策略 |
| Adapter | `adapter-ol/test/integration.test.ts`, `thematic-editor.test.ts` | 单次解析、字段混合类型、真实匹配语义 |
| Thematic | `geojson-style-kit/test/thematic.test.ts`, `data-extract.test.ts` | 共享匹配案例、归一化边界 |
| UI | `ui-vue/test/layer-style-editor.test.ts`, `legend-editor.test.ts`, `runtime-legend.test.ts` | 单草稿、未知 type、Reset、删除/空状态 |
| UI 拾取 | `ui-vue/test/panel-ui.test.ts` 及相关拾取用例 | 千级列表、搜索分页、焦点、选择失效 |
| Workspace | `ui-vue/test/workspace-config.test.ts`, `ol-vue/test/workspace-workflow.test.ts` | 导出范围、同 ID 替换、动态图层、历史恢复 |
| Sector | `ol-extensions/test/{updates,prepare,picking,batch}.test.ts` | Worker generation、恢复、数据与颜色提交一致性 |
| Sector Plugin | `ol-extensions-plugins/test/runtime.test.ts`, `ol-vue/test/sector-editing.test.ts` | 创建取消、descriptor、图例保存、工作区 |

新文件按领域独立新增，不能通过删掉旧断言或将失败用例标记 skip 来通过验收。原有 3 项跳过需要记录原因，但本轮不自动要求补齐无关测试。

### 11.2 关键端到端测试

1. **生命周期**：慢 URL / Worker 正在加载 → dispose → 取消、释放、无 ready 迟到；正常重建后可使用。
2. **数据事务**：有效 GeoJSON → 合法更新 → 模拟 adapter 写入失败 → 旧数据/地图/selection/version 仍一致；恢复后再次更新成功。
3. **样式**：Sector 与普通矢量图层各完成一次基础样式、专题图例、取消及失败回滚；未知 type 按 descriptor 正确展示。
4. **拾取**：普通 feature 和 Sector 重叠，1000+ 候选可搜索和分页，选择保持 ID 类型，隐藏/删除后不保留无效选中对象。
5. **配置**：动态创建 Group/业务图层、调整排序/透明度、编辑多方案、导出后重新初始化；比较声明式配置和可观察渲染状态。
6. **原生扩展**：独立 SectorWebGL 生产示例不依赖 Core/Adapter/UI，Worker 路径和资源销毁正常。

### 11.3 工程检查命令

基准以仓库实际 package.json 为准：

```bash
pnpm lint
pnpm lint:quality:check
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm check
git diff --check
```

现有质量规则包含 complexity 20、max-depth 4、max-lines-per-function 100（忽略空行/注释）、max-params 5 等警告阈值，以及质量 baseline 检查。新增问题不得直接通过更新 baseline、增加无必要 eslint-disable 或降低规则来掩盖。不要将这些数字作为机械切分组件的唯一理由。

### 11.4 性能基准及报告格式

性能任务比较相同数据、投影、浏览器、设备、DPR、窗口、缩放范围和构建模式；至少记录多轮中位数及波动，样本足够时再报告 P95。推荐按需测量：

| 测量项 | 数据规模 | 关键指标 |
| --- | --- | --- |
| GeoJSON 数据更新 | 1 万 / 10 万 / 50 万（设备可承受范围） | readFeatures 次数、耗时、峰值内存、长任务 |
| FeaturePicker | 100 / 1000 / 10000 候选 | DOM 节点、搜索耗时、点击响应 |
| Snapshot | 10 / 100 / 500 图层及不同规则数 | refresh 次数、分支读取/序列化时间、UI 更新 |
| Sector | 1,464 / 10 万 / 50 万 | 初始化、重着色、Worker 次数、销毁后资源、拾取 |

不得将旧交付的 3 轮 A/B 直接转换为新重构性能结论。无法运行真实 WebGL/浏览器时，明确标注未测项和补测命令，不能用 mock 测试宣称完成生产渲染验证。

## 12. 兼容性、非目标与风险

### 12.1 兼容性策略

| 领域 | 策略 |
| --- | --- |
| GISPlugin | 维持 `install(app, options, resources)`、依赖排序及注册 API |
| LayerFactory | 三参数创建上下文需检查旧二参数实现、直接调用与泛型声明兼容 |
| Handle | 保留同步 commitUpdate、旧 update、现有 applyStyleAsync，按需迁移 |
| LayerUpdate | 保留 expectedVersion、legacy legend 和多方案语义；无隐式 source 更新 |
| DataSet | 保留同步 update、纯 validate、提交后普通 subscribe 语义 |
| Legend | 单符号、默认回退、noData、分类规则保持；未匹配仍用基础 Style |
| UI | 保留现有公开组件、布局、主题、i18n、快捷编辑和完整编辑入口 |
| Workspace | 历史格式可读，扩展保存范围用显式策略；失败保留旧存档 |
| Worker | 保留原生独立 API、已有高性能消息及提交路径 |
| Schema | JSON 配置变更同步 Schema/类型/实际预检测试 |

### 12.2 明确不在本轮实施

- 将 Core、Adapter 和 UI 推倒重写，重新设计全局状态框架。
- 新地图引擎、Three.js 融合、完整 3D Tiles、MVT 或 GridWebGLLayer 功能开发。
- 完整 GIS Agent / gis-exec 实现、通用低代码编辑器。
- 实现专业 Timeline、所有图层通用数据动态更新、全场景异步加载状态机。
- Sector 任意指标聚合渲染、稀疏四叉树、Fan 几何等性能功能（需要专门需求/基准）。
- 强行将 Sector Worker URL 加载切换为主线程 DataService。
- 无证据的跨仓库目录改名、包名迁移或升级依赖。

### 12.3 风险及止损

| 风险 | 缓解 |
| --- | --- |
| 异步取消引入重复清理/迟到挂载 | 单一 owner、generation、失败注入及资源计数 |
| 事务回滚持有大量原始数据 | 临时保存必要引用，完成后释放，内存基准 |
| 状态投影恢复隐藏真实错误 | 明确区分 commit 与 projection，诊断可观察 |
| UI descriptor 被过度抽象 | 首版只解决现有字段和符号，不做全通用表单 |
| 图例纯函数抽取改变 legacy 语义 | 先特征测试，再移动逻辑，保留默认回退 |
| export 导入失败、泄漏凭证或占满存储 | 显式数据策略、Schema 预检、敏感字段限制、配额处理 |
| Worker 恢复重新请求返回变化的数据 | 区分旧快照恢复与重新加载；选择和统计随已提交数据更新 |
| 多任务同时修改共享 Core 文件 | 先定义任务依赖，串行合并同一领域，阶段验收 |

如果某个方案需要突破现有公共契约、引入新全局机制或大规模破坏性迁移，停止该任务的扩大实施，记录最小可行方案和替代方案，按仓库现有开发流程处理重大决策；其他独立任务仍可继续。不得用未验证的架构推测代替实际缺陷复现。

## 13. Agent 执行约束与交付

### 13.1 开发流程

1. 读取仓库实际开发 workflow、AGENTS.md、README、质量规则和本设计；记录当前 commit 与工作区状态。若已存在对应 run，续接真实状态，不覆盖或伪造记录。
2. 每项任务开始前定位实际符号/调用链、检查已完成的实现，补复现或特征测试，评估必要性；不重复实现已解决事项。
3. 按现有 workflow 的需求、设计、计划、执行、集成审查和交付机制记录。使用本设计的 C01 等 ID 对应实际 task 和验收条目；不另造第二套 workflow 规范，不擅自绕过既有审批门。
4. 控制修改范围：先解决可观察行为，再抽取纯函数；不在可靠性任务中顺便引入新图层、新 UI 功能或统一所有代码风格。
5. 每个任务结束运行相关测试；阶段结束执行全仓 check 和实际浏览器验证（环境允许时）。错误如实记录，不虚构命令执行结果。
6. 审查发现本设计与实际 HEAD 已不同，优先保留用户新实现和正确契约，记录差异、更新任务计划；不盲目照抄目标代码片段。

### 13.2 每项任务必须有的交付信息

```md
## Task: Txx-xx / 问题 ID
- 基准 commit / 变更文件及关键符号：
- 复现证据（事实、风险、契约限制）：
- 实际修改方案及与设计差异：
- 兼容性与资源所有权影响：
- 新增/修改测试及实际结果：
- 未验证事项、性能数据及剩余风险：
- 验收条目完成情况：
```

### 13.3 最终 Definition of Done

- 已选择实施的 P0/P1 项均有对应源码修复和回归证据；未实施项有原因而不是标记完成。
- 所有已有核心行为和兼容入口通过测试，不用跳过测试掩盖失败。
- 无新增 Core 对 OL/Vue 的依赖，无扩展包反向依赖，无重复状态所有者。
- Sector 原生示例和 Runtime 示例均能构建；生产 WebGL 验证如实记录。
- 公共 API、配置、示例、README 和已有 workflow 记录与实际实现一致。
- 保留未重构模块的明确边界和后续需求，不把 Phase 4 未启动任务列为本轮阻塞项。

## 附录：源码索引

以下链接固定到审查基准，避免后续 main 变化使证据失效。行号以该提交为准，实施时以符号搜索和当前源码为准。

| 对应问题 | 源文件 |
| --- | --- |
| C01 | [`packages/core/src/runtime/gis-app.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/runtime/gis-app.ts#L144-L224) |
| C01 | [`packages/core/src/runtime/cleanup-coordinator.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/runtime/cleanup-coordinator.ts) |
| C01 | [`packages/core/src/layers/layer-creation.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/layers/layer-creation.ts#L293-L362) |
| C01/C03 | [`packages/core/src/layers/layer-service.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/layers/layer-service.ts) |
| C02 | [`packages/core/src/data/data-set.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/data/data-set.ts) |
| C02 | [`packages/adapter-ol/src/layers/geojson/vector-data-sync.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/adapter-ol/src/layers/geojson/vector-data-sync.ts) |
| C03/S01 | [`packages/core/src/state/app-state.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/state/app-state.ts) |
| C03/S01 | [`packages/core/src/state/read-snapshot.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/state/read-snapshot.ts) |
| C04 | [`packages/core/src/layers/layer-instance.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/layers/layer-instance.ts#L439-L573) |
| C05/C06 | [`packages/core/src/types/layer.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/types/layer.ts) |
| C05 | [`packages/core/src/types/state.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/types/state.ts) |
| C06 | [`packages/core/src/types/layer-handle.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/types/layer-handle.ts) |
| A01 | [`packages/adapter-ol/src/layers/common/create-layer-handle.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/adapter-ol/src/layers/common/create-layer-handle.ts) |
| A02 | [`packages/adapter-ol/src/layers/geojson/vector-properties.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/adapter-ol/src/layers/geojson/vector-properties.ts) |
| A03 | [`packages/adapter-ol/src/layers/geojson/vector-styling.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/adapter-ol/src/layers/geojson/vector-styling.ts) |
| A03 | [`packages/geojson-style-kit/src/index.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/geojson-style-kit/src/index.ts) |
| A03/E01 | [`packages/ol-extensions/src/sector/data/prepare.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions/src/sector/data/prepare.ts) |
| U01 | [`packages/ui-vue/src/features/legend/layer-symbol.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/features/legend/layer-symbol.ts) |
| U02 | [`packages/ui-vue/src/features/layer-manager/LayerStyleEditorDialog.vue`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/features/layer-manager/LayerStyleEditorDialog.vue) |
| U02/U03 | [`packages/ui-vue/src/features/legend/use-layer-edit-session.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/features/legend/use-layer-edit-session.ts) |
| U03 | [`packages/ui-vue/src/features/legend/LegendPanel.vue`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/features/legend/LegendPanel.vue) |
| U04 | [`packages/ui-vue/src/components/FeaturePicker.vue`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/components/FeaturePicker.vue) |
| U04 | [`packages/core/src/interactions/feature-pick-coordinator.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/core/src/interactions/feature-pick-coordinator.ts) |
| U05 | [`packages/ui-vue/src/workspace-config.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ui-vue/src/workspace-config.ts) |
| E01/E02 | [`packages/ol-extensions/src/sector/SectorWebGLLayer.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions/src/sector/SectorWebGLLayer.ts) |
| E01 | [`packages/ol-extensions/src/sector/data/sector.worker.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions/src/sector/data/sector.worker.ts) |
| C01/C06 | [`packages/ol-extensions-plugins/src/sector/sector-runtime.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions-plugins/src/sector/sector-runtime.ts) |
| A01/A03 | [`packages/ol-extensions-plugins/src/sector/sector-style-update.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions-plugins/src/sector/sector-style-update.ts) |
| A03 | [`packages/ol-extensions-plugins/src/sector/sector-style.ts`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/packages/ol-extensions-plugins/src/sector/sector-style.ts) |
| D01 | [`README.md`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/README.md) |
| 基线 | [`package.json`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/package.json) |
| 基线 | [`eslint.quality.config.js`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/eslint.quality.config.js) |
| 已有交付 | [`.workflow/runs/001-ol-extensions-plugins/delivery.md`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/.workflow/runs/001-ol-extensions-plugins/delivery.md) |
| 已有性能记录 | [`.workflow/runs/001-ol-extensions-plugins/integration.md`](https://github.com/flyFishHy/create-gis-app/blob/6111079fed7d53ef8ca2419e2f99532279c5b504/.workflow/runs/001-ol-extensions-plugins/integration.md) |

---

**建议执行结论：** 先验证并修复 P0，再收敛 Capability 驱动 UI，随后实现配置闭环。不要把全部 18 项当成一次必须完成的大重构。以真实业务能力和验收证据决定后续投入。
