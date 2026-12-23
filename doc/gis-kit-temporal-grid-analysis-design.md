# GIS Kit 时空网格分析 SDK 与动态 Grid MVP — 详细设计及 Codex 实施方案

- 目标项目：`flyFishHy/create-gis-app`（后续 GIS Kit）
- 设计版本：V1.0 / Phase 4A–4B（首版）
- 源码基线：[`187c7806d36ecf6ac15933a52156622f8a2a8733`](https://github.com/flyFishHy/create-gis-app/commit/187c7806d36ecf6ac15933a52156622f8a2a8733)，main，2026-12-11 22:58 CST（北京时间），提交说明 `grid demo集成`。
- 状态：待实施设计，非已完成代码。2026-12-12 核验 GitHub HEAD 与下述关键源码；未在本会话运行仓库测试。实施时以实际工作区和 Skill 为准。
- 目标包：`@gis-kit/spatial-analysis`、现有 `examples/grid-webgl`。不新增 workspace 子包、不新增渲染图层类型。
- 执行方式：使用仓库 `.agents/skills/frontend-dev-workflow-v2.2/SKILL.md`（Skill 名 `frontend-dev-workflow-v2-2`）。建议 Full，因新增公开 API、长生命周期 Worker 和资源契约；最终按 Skill 风险定级。

## 0. 执行摘要（必须先读）

本期建设的不是专业时间轴，而是可复用的时空数据查询基础设施：一次加载数据、一次建立时间索引、根据任意时间范围查询原始记录、复用现有多指标网格聚合算法、输出兼容 `GridResult`、通过现有 `GridWebGLLayer.setResult()` 动态渲染。

**固定选型：时间索引 + 按需聚合。** 不预先计算所有时间桶，不修改 Shader，不引入新 WorkerPool，不修改 Core 的同步 Temporal Capability，不实现复杂 Canvas Timeline。本期验收包括独立浏览器动态网格 Demo，正式 basic-vue 全局 TimePicker/Runtime 联动另期实施。

关键设计：

1. 时间索引采用排序 `Float64Array` 时间戳 + `Uint32Array` 原始行号；查询两次 lowerBound，左闭右开。
2. 时间字段解析独立于空间坐标验证，非法时间与非法点统计分开；不改变旧静态聚合语义。
3. 查询用索引选中记录，按原始输入行号排序，通过 indexed reader 复用 `scanPoints` 的空间扫描核心、`Accumulator`、`finalizeGrid`。不构造过滤后的大批 GeoJSON Feature，不重复全量校验 Packed 输入。
4. `GridResult.stats.inputCount` 为本次命中 K，CSR 成员行号仍是 [0,K)；需要原始数据追溯时通过外层 `sourceRowIndices` 映射。不得直接写全局原始行号到 CSR。
5. 静态 Worker 原样保留；新增长生命周期 Temporal Worker，每个 dataset 一个 Worker、一份数据、一个执行中任务和一个待处理任务；latest-wins，不伪造硬取消。超时、崩溃、销毁终止 Worker；错误后显式重新打开数据集。
6. 首版默认不缓存 SDK 查询结果、不预取；独立 Demo 可使用有限主线程 LRU（默认关闭，测量后启用）。不会把已转移的 Buffer 留在 Worker 当缓存。
7. 时间切换的 UI 请求和画面提交分离，复用 AbortSignal、Grid 现有 stage/commit；新请求不得被旧结果覆盖，失败保留上次成功画面并标识真实时间。

## 1. 现状核验与直接复用依据

所有下列路径以仓库根为基准，源码链接固定于本次基线。实现前检查 HEAD、相关文件及测试，发现差异时更新设计记录，不盲目覆盖现有代码。

| 模块/源码 | 已实现事实 | 本期处理 |
|---|---|---|
| [grid/aggregate.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/aggregate.ts) | `compileGridPlan`→`scanPoints`→`finalizeGrid` | 保留公开入口，抽取可复用内部 reader 扫描入口 |
| [grid/scan.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/scan.ts) | 遍历 reader、extent、locateAxis、invalidPointPolicy | 仅抽取扫描函数，不重复算法 |
| [grid/input-reader.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/input-reader.ts) | GeoJSON/XY/PackedXY；严格数值、CRS、Packed mask 校验 | 一次构建 reader；新增独立时间字段 reader |
| [grid/metric-plan.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/metric-plan.ts) | 指标去重、同字段共享累加器、最多 16 指标 | 原样复用 |
| [grid/accumulator.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/accumulator.ts) | 稀疏格号 Map、TypedArray、补偿求和、256 MiB 工作列预算 | 原样复用，不自行实现 avg/sum |
| [grid/finalize.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/grid/finalize.ts) | 按 iy/ix 排序、NaN、有效/缺失/非法数、CSR | 原样复用 |
| [types.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/types.ts) | GridInput/GridResult/GridStats 已稳定 | 旧类型不改；新增时空包装类型 |
| [worker/client.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/worker/client.ts) | 单次任务 Worker；settle 后 terminate；最新任务取消前一任务 | 不改其生命周期，另建 session client |
| [worker/transfer.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/worker/transfer.ts) | 去重 ArrayBuffer、Packed 完整视图校验、结果 transfer | 复用并增加查询映射 transfer |
| [worker/protocol.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/spatial-analysis/src/worker/protocol.ts) | 结果 shape、错误 DTO、requestId 校验 | 最小抽取共用验证器，不改变旧协议 |
| [GridWebGLLayer.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/GridWebGLLayer.ts) | `setResult(result, signal?)`、`setStyle`、拾取、成员查询 | 直接调用，不新增 TemporalGridWebGLLayer |
| [grid-state.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-state.ts) | setResult 依次验证、布局、Palette、GPU staging、提交；递增 resultVersion | 每次切片 V1 走现有更新路径 |
| [grid-result.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-result.ts) | 校验 CSR indices < stats.inputCount，唯一性、offsets 等 | 不放宽验证以适应时空结果 |
| [grid-edges.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/ol-extensions/src/grid/grid-edges.ts) | 单 Pass 半宽描边 present/sameRule mask | 结果变化时原有路径自然重算，不能绕过 |
| [generate-drive-test.mjs](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/examples/basic-vue/scripts/generate-drive-test.mjs) | 5052 条模拟路测，包含 `measuredAt` ISO 字符串及 KPI、tripId | 复用实际字段构造时序 Demo，不改变现有 fixture |
| [grid-demo-config.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/examples/basic-vue/src/grid-demo-config.ts) | 100 投影米网格，RSRP/SINR/downlink/pointCount 图例 | 复用固定分级口径作为示例 |
| [layer-handle.ts](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/packages/core/src/types/layer-handle.ts) | TemporalMethods.setTimeFilter 同步 void | 本期不接入；后期兼容 async |
| [timepicker.md](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/doc/timepicker.md) | TimeSelection 采用 endExclusive、独立 UI | 本期独立 Demo 先验证，后期复用 |

现有 Grid 的正确性和性能基线来自 [.workflow/runs/006-grid-webgl-stroke/delivery.md](https://github.com/flyFishHy/create-gis-app/blob/187c7806d36ecf6ac15933a52156622f8a2a8733/.workflow/runs/006-grid-webgl-stroke/delivery.md)：467 passed、3 skipped，历史格式门禁未闭环；50 万独立格 62 次基础 draw call、44 B/格 GPU 实例数据、部分 GPU P95/换色相对预算未达标。不能把这些数据视为本期新实测，也不能假设当前 pnpm check 已通过。旧 run 005 尚有遗留记录；不擅自修改旧证据。

## 2. 需求、范围及验收 ID

### 2.1 场景

- 用户输入带时间的离散采样点，选择任意时间范围（小时、一天或精确区间），输出这个范围内的规则网格统计。
- 使用同一数据集连续查询多个时段；无需重新下载、解析、构建索引。可按步长播放，每次显示对应时间窗。
- 结果继续支持 count/sum/avg/min/max、多个指标、缺失值、网格成员追溯及现有 Grid 样式、图例、拾取。
- 时间切换可能改变非空格集合；无采样格不显示，不沿用上一帧数值。空结果是正常成功结果，不是错误。

### 2.2 范围矩阵

| 编号 | 优先级 | 验收要求 |
|---|---|---|
| AC-01 | P0 | 时间格式、范围、时区、重复时间、负时间、非法时间策略明确且可验证 |
| AC-02 | P0 | O(N log N) 建索引，O(log V) 区间定位；窄范围不扫描原始 N 行 |
| AC-03 | P0 | 查询结果与同一时间范围过滤后调用静态 aggregateGrid 等价（原始行顺序） |
| AC-04 | P0 | GridResult 契约不变；CSR、统计计数、原始行映射正确，现有 Grid 校验通过 |
| AC-05 | P0 | Worker 一次加载、连续查询、Transferable、终止和重开语义明确 |
| AC-06 | P0 | 快速切换 latest-wins、队列有界、超时/错误/取消/销毁无悬挂 Promise |
| AC-07 | P0 | 生产构建中真实 Worker + 动态 Grid Demo，固定图例、空窗、拾取及描边正确 |
| AC-08 | P0 | 实际完成 1 万/10 万/50 万多时间分布基准，并分离索引、聚合、渲染成本 |
| AC-09 | P1 | 有限缓存实验（可选，默认关闭；只有实测价值才启用），无缓存也必须完成验收 |
| AC-10 | P0 | 文档、类型、既有测试、质量门禁、独立审查及交付记录 |

### 2.3 明确排除项

不实现时间桶预聚合、任意范围桶合并、时空立方体、滑动窗口增量统计、轨迹算法、在线流式增量写入、空间+时间复合索引、跨 Worker pool、SAB、IndexedDB/OPFS、服务器 API、全局 TimeController、Canvas Timeline、正式 Runtime Plugin 时序联动、动态 GPU 固定布局、对比地图、单格历史趋势 API、修改 Sector、泛化 Core 数据源机制。以上列为后续候选，不创建空壳接口或目录以占位。

## 3. 架构与依赖

```mermaid
flowchart TD
  A[GeoJSON / XY / PackedXY] --> B[一次校验与时间索引]
  B --> C[lowerBound 定位时间窗口]
  C --> D[选中原始行号并按原序排列]
  D --> E[Indexed InputReader]
  E --> F[现有 scanReader + Accumulator + finalizeGrid]
  F --> G[TemporalGridQueryResult]
  G --> H[GridResult]
  H --> I[现有 GridWebGLLayer.setResult]
  G --> J[可选源行映射与诊断]
```

纯 TS root export（无 DOM）提供时间索引和同步 dataset；浏览器 `/worker` export 提供异步 dataset，不让纯核心依赖 Worker、AbortSignal、performance 或 DOM 类型。Demo 依赖两者及 ol-extensions。Worker、Demo 均消费同一纯 TS 算法。Runtime 与 UI 不进入此次依赖图。

## 4. 公共 API 与数据契约（设计，尚未实现）

### 4.1 TypeScript 类型

```ts
export interface TimeRange {
  readonly start: number;
  readonly endExclusive: number;
}
export interface GridTimeSpec {
  readonly field: string;
  readonly format: 'iso8601' | 'epoch-ms' | 'epoch-s';
  readonly invalidTimePolicy?: 'skip' | 'error'; // 默认 skip
}
export interface TemporalGridOptions extends GridAggregateOptions {
  readonly time: GridTimeSpec;
}
export interface TemporalDatasetStats {
  readonly sourceCount: number;
  readonly validTimeCount: number;
  readonly missingTimeCount: number;
  readonly invalidTimeCount: number;
  readonly indexBytes: number;
  readonly timeExtent: TimeRange | null;
}
export interface TemporalGridQueryResult {
  readonly range: TimeRange;
  readonly result: GridResult;
  // 只有 options.membership === 'indices' 时存在；长度 = result.stats.inputCount
  readonly sourceRowIndices?: Uint32Array;
}
export interface TemporalGridDataset {
  getStats(): TemporalDatasetStats;
  query(range: TimeRange): TemporalGridQueryResult;
  dispose(): void;
}
export function createTemporalGridDataset(
  input: GridInput,
  options: TemporalGridOptions
): TemporalGridDataset;
```

固定 options 在构建时归一化并脱离调用者的可变配置（复用 compileGridPlan，单独复制 time）。同一实例不能修改 grid、metrics、extent、membership、time 字段或 source；需要变更则创建新 dataset。避免缓存键复杂化和隐性数据竞争。`sourceCount` 是原输入行数，`validTimeCount` 包含时间有效但坐标非法的记录。`sourceCount = validTimeCount + missingTimeCount + invalidTimeCount`。

纯 TS 同步 API 是 Node、单测及少量数据使用入口；调用方借出 GridInput 对象及其 Buffer，承诺在 dispose 前不修改、不 detach。不是冻结全部输入对象，不做无条件深拷贝；文档公开此约束。每次 query 返回独立结果数组，调用方不得修改正在被 Grid 图层消费的结果。同步 query 不可重入，正常 JS 同步语义即可，不引入锁。dispose 幂等并清理持有 source/reader/index 的引用（不能只设 disposed 而闭包仍持有大数据）；dispose 后 query/getStats 抛 DISPOSED。统计元信息返回不可变小对象。

### 4.2 浏览器 API

```ts
// @gis-kit/spatial-analysis/worker
export interface TemporalWorkerOpenOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly transferInput?: boolean; // 仅 packed-xy；默认 false
}
export interface TemporalWorkerQueryOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}
export interface TemporalWorkerOpenTimings {
  readonly totalMs: number;
  readonly postMessageMs: number;
  readonly fetchAndParseMs?: number;
  readonly indexMs: number; // 含源校验、时间解析及索引建立
}
export interface TemporalWorkerQueryTimings {
  readonly totalMs: number; // enqueue 到实际返回
  readonly queueMs: number;
  readonly locateMs: number;
  readonly orderMs: number;
  readonly aggregateMs: number; // reader scan + finalize
}
export interface TemporalWorkerQueryResponse extends TemporalGridQueryResult {
  readonly timings: TemporalWorkerQueryTimings;
}
export interface TemporalGridWorkerDataset {
  getStats(): TemporalDatasetStats;
  readonly openTimings: TemporalWorkerOpenTimings;
  query(range: TimeRange, run?: TemporalWorkerQueryOptions): Promise<TemporalWorkerQueryResponse>;
  cancel(): void;
  dispose(): void;
}
export function createTemporalGridWorkerDataset(
  input: GridWorkerInput,
  options: TemporalGridOptions,
  run?: TemporalWorkerOpenOptions
): Promise<TemporalGridWorkerDataset>;
```

Worker 类型复用现有 `GridWorkerInput`：GeoJSON inline / GeoJSON URL / XY / PackedXY。URL 使用 Worker fetch；inline structured clone；Packed 默认 clone，可显式 transferInput。`transferInput:true` 后源 Buffer 在 postMessage 成功时被 detach，即使后续 open 失败也不保证返还。若需重开须重新获取数据或由调用方保留副本。不得默认同步 fallback 到主线程。Worker 不可用明确抛 `WORKER_UNAVAILABLE`。

查询异步返回外层 range/result/可选 mapping/timings；不能把 timings 混入 GridResult，也不向静态 Worker DTO 增加必填字段。API 允许多个 dataset 独立存在，首版不自动池化，调用者需 dispose。

### 4.3 使用示例

```ts
import { createTemporalGridWorkerDataset } from '@gis-kit/spatial-analysis/worker';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';

const dataset = await createTemporalGridWorkerDataset(
  { kind: 'geojson-url', url: './data/denver-drive-test.geojson' },
  {
    time: { field: 'measuredAt', format: 'iso8601' },
    grid: { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] },
    metrics: [
      { id: 'meanRsrp', field: 'rsrpDbm', operation: 'avg' },
      { id: 'minRsrp', field: 'rsrpDbm', operation: 'min' },
      { id: 'meanSinr', field: 'sinrDb', operation: 'avg' },
      { id: 'meanDownlinkMbps', field: 'downlinkMbps', operation: 'avg' },
    ],
    membership: 'indices',
  }
);
const layer = new GridWebGLLayer({ style: { fillColor: '#0e7490' } });
// map.addLayer(layer); // 由宿主创建 EPSG:3857 地图并负责卸载
try {
  const slice = await dataset.query({
    start: Date.parse('2026-11-18T15:00:00Z'),
    endExclusive: Date.parse('2026-11-18T16:00:00Z'),
  });
  await layer.setResult(slice.result);
  // 实际应用在卸载、数据集切换时 dispose，不是每次 query 都 dispose。
} finally {
  dataset.dispose();
  layer.dispose(); // 如已 attach，先 map.removeLayer(layer)
}
```

### 4.4 输出实例与成员索引

原数据 6 行，时间范围命中原始行 1、4、5，行 4 坐标非法；聚合得到一格，包含本次查询输入的第 0、2 行。

```ts
// 示意，其他 GridResult 列省略
const sourceRowIndices = Uint32Array.of(1, 4, 5);
const stats = { inputCount: 3, acceptedCount: 2, invalidPointCount: 1,
  outsideExtentCount: 0, cellCount: 1 };
const membership = { offsets: Uint32Array.of(0, 2), indices: Uint32Array.of(0, 2) };
// 映射到原始记录：1, 5
const original = Array.from(membership.indices, i => sourceRowIndices[i]);
```

所有 GridResult 既有不变量保持不变，包括 `accepted + invalidPoint + outside = inputCount`、按 iy/ix 排序、bounds 空格时 null、各指标列与 cellCount 等长。原始数据行号只存在查询外层映射，绝不改变 `getGridCellMembers` 的既有语义。`sourceRowIndices` 包含命中的非法点/范围外点，保证 query-local ordinal 一致；membership=none 时不返回映射（内部仍用选中行号完成聚合）。空窗 membership=indices 时映射为空、offsets=[0]、indices=[]。

## 5. 时间语义与校验

### 5.1 统一毫秒与左闭右开

时间戳使用安全整数 Unix 毫秒，范围限定在 JS Date 可表示区间 [-8640000000000000, 8640000000000000]。查询 start/endExclusive 同为安全整数，start 在该区间，endExclusive 允许上界 +1 以包含最大可表示时间；`start < endExclusive`。区间外的合法请求返回空结果，不自动裁剪、不自动反向交换、不允许 NaN/Infinity/小数。`timeExtent` 为 `[minTimestamp, maxTimestamp+1)`，全无有效时间为 null。重复时间全部计入；相邻窗 `[a,b)` 与 `[b,c)` 不重复。

### 5.2 时间字段解析规则

| 格式 | 接受 | 拒绝 |
|---|---|---|
| iso8601 | `2026-11-18T15:00:00Z`、`.1/.12/.123` 毫秒分数、`+08:00` 等明确偏移 | 无时区的本地日期时间、日期字符串、无效日期、24:00、闰秒 :60、超过三位小数、数字字符串时间戳 |
| epoch-ms | 有限安全整数 number，Date 区间内 | 字符串、小数、NaN、Infinity、越界 |
| epoch-s | 有限安全整数秒 number，乘 1000 后仍安全且 Date 区间内 | 小数秒、字符串、乘法越界 |

ISO 首版只支持明确的 RFC3339 风格日期时间子集：四位年份 0000–9999、T、大写 Z 或 `±HH:MM`、秒必填、偏移小时 00–23 分钟 00–59；不隐式 Date.parse 任意字符串。先正则捕获字段，再校验 Gregorian 闰年与月日、时分秒、偏移及毫秒，最后转 UTC；避免 JS Date 自动把 2 月 30 日滚入 3 月以及 Date.UTC(0..99) 的年份偏移，使用 `setUTCFullYear` 或等价安全计算。空字符串是非法值；undefined/null 是缺失。`format` 无自动推断，`field` 为非空直接属性名（与现有 GridMetric.field 一致，不解析路径），仅 own property。PackedXY 仅 epoch-ms/epoch-s，validity 0→missing、2→invalid、1→按数值规则；无 mask 的 NaN 按既有 Packed 语义视为缺失。Packed 时间字段不存在时显式 INVALID_OPTIONS，避免错误拼写产生静默全空；对象数据允许部分或全部缺失，报告数量并由业务提示。

时间解析不依赖机器 locale/timezone；业务时区只用于生成查询边界和显示。Demo 默认 UTC 显示并允许固定 IANA 时区展示（用 Intl.DateTimeFormat），首版按固定 1h 毫秒步长，不把固定 24h 当所有自然日。DST、自然周/月的日历区间构造留给已实现的 TimePicker 或后期集成。测试同一 instant 的 Z、+08:00、-05:00 相等；DST 重复本地时间不同 offset 应是不同 instant。

### 5.3 非法值策略、统计与错误

- `invalidTimePolicy: skip`：缺失、非法时间均不进入索引，分别计数；不计入任何 GridResult 的 invalidPointCount。所有时间缺失时 open 成功，extent=null，Demo 显示无有效时间数据并禁用播放。
- `invalidTimePolicy: error`：首次缺失/非法时间立即失败，`SpatialAnalysisError('INVALID_TIME', ..., { inputIndex: originalRow, field })`。采用新错误码 INVALID_TIME（更新现有类型、DTO code whitelist；旧 Worker 行为不变）。
- 非法查询范围、非法 time format/field、Packed 时间列不存在使用 INVALID_OPTIONS；非法输入使用 INVALID_INPUT。错误附 path/field，勿打印整条记录或 URL 中秘密参数。
- 空洞、非对象记录计 missing time；有合法 time 但 geometry 非法的行仍进入索引；具体 `invalidPointPolicy` 只在命中时间窗口后沿用现有 scan 行为。若选择 error，只对命中记录报错，不提前将其他时段坐标错误变为 open 失败（源结构/CRS/Packed 整体校验仍在 open）。
- Query 失败不破坏已建立的时间索引；普通 INVALID_POINT/GRID_PRECISION/LIMIT_EXCEEDED/NUMERIC_OVERFLOW 可查询其他范围；Worker 崩溃、协议错误、硬超时则整个 session 失效。

## 6. 时间索引算法与内存

### 6.1 数据结构

```ts
interface TimeIndex {
  readonly timestamps: Float64Array; // 按 timestamp 递增
  readonly rowIndices: Uint32Array; // 对应原始行号，同时间按原行号升序
}
```

N 为原始记录数，V 为有效时间数，K 为本次命中记录数，C 为非空网格数，F 为不同统计字段数。时间索引稳定大小 12V B，500000 条全有效记录约 6 MB（5.72 MiB）。这不包含原始对象、临时索引、Map、聚合工作列、输出、GPU。沿用 maxPoints 默认 1,000,000，maxCells、16 指标与 256 MiB 聚合列预算；不将预算宣传成整个进程内存上限。新索引/临时列独立预算建议 64 MiB，计算每个阶段实际需要的 TypedArray 分配，安全整数乘法校验，超过 LIMIT_EXCEEDED；不默默截断数据。用户自定义 maxPoints 若超过该预算仍应拒绝。

### 6.2 一次建索引（伪代码）

```ts
// 先 validate/compile，reader 构建一次。这里时间读取独立于 reader.read 的几何检查。
const sourceTimes = new Float64Array(N);
const order = new Uint32Array(N);
let valid = 0;
for (let row = 0; row < N; row++) {
  const parsed = parseTime(readTimeValue(row), spec);
  if (parsed.kind !== 'valid') { recordOrThrow(parsed, row); continue; }
  sourceTimes[row] = parsed.value;
  order[valid++] = row;
}
const sorted = order.subarray(0, valid);
sorted.sort((a, b) => sourceTimes[a] - sourceTimes[b] || a - b);
const timestamps = Float64Array.from(sorted, row => sourceTimes[row]);
const rowIndices = Uint32Array.from(sorted);
// 不 retain sourceTimes/order，避免 subarray 使 N 大小的 backing buffer 常驻。
```

伪代码表达算法，不要求整段作为生产函数；拆分 parse/build/shape validation，满足仓库复杂度规范。工作数组 12N B，输出 12V B，显式峰值估计 12N+12V；sort 引擎私有内存无法精确计量，单列 N/A。若 V=0 正常返回 0 长度数组。构建前用保守 24N 预算检查。时间 reader 必须复用现有输入结构校验，不能以 `createInputReader.read(row)` 的 false 推断时间缺失；GeoJSON/XY own properties、Packed mask 的校验规则按第 5 节。

### 6.3 时间范围查询

```ts
function lowerBound(values: Float64Array, target: number): number {
  let lo = 0, hi = values.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const begin = lowerBound(index.timestamps, range.start);
const end = lowerBound(index.timestamps, range.endExclusive);
const selected = index.rowIndices.slice(begin, end);
selected.sort(); // TypedArray 数值升序，原始输入顺序
```

`selected` 必须复制，不能原地排序索引 subarray；否则时间→原行号对应关系损坏。原始输入顺序是刻意选择：复用静态算法补偿求和，保持数值累加顺序、错误首行、CSR 顺序和参考实现一致。排序可先测量是否已经升序再跳过，不能牺牲正确性。查询复杂度：O(log V + K log K + K×F + C log C)（另有输出列生成成本 O(C×指标数)），不虚称整体 O(log N+K)。对 1h/24h 的均匀分布 K≈20833，窄窗大幅减少扫描；对于全天 K=N 的请求，不保证比静态聚合更快。选中行号 4K B，必要时随结果转移。索引查询应只触及选中 K 行，不再校验全部 Packed mask、不重解析全部 GeoJSON、不重建时间索引。

## 7. 与现有聚合引擎集成

### 7.1 最小改动 scan.ts

当前 `scanPoints(input, plan)` 在函数内部创建 reader。提议提取 `scanReader(reader: InputReader, plan: GridPlan)`，将旧函数委托给它；保留原来 extent 半开、locateAxis 精度修正、invalidPointPolicy、Accumulator 以及 finalize。仅在内部新增入口，不对外导出，避免引入泛型框架。

```ts
// 原有路径保持兼容
export function scanPoints(input: GridInput, plan: GridPlan) {
  return scanReader(createInputReader(input, plan.grid.crs, plan.maxPoints), plan);
}
// scanReader 内部为现有循环（原样移动），返回 accumulator 和 outsideExtentCount。
```

### 7.2 Indexed InputReader

```ts
function indexedReader(source: InputReader, rows: Uint32Array): InputReader {
  return {
    length: rows.length,
    x: 0, y: 0,
    read(local) {
      const ok = source.read(rows[local]);
      if (ok) { this.x = source.x; this.y = source.y; }
      return ok;
    },
    value(field) { return source.value(field); },
  };
}
```

`source` 在 open 时创建一次，后续同步查询复用；`rows` 的顺序是原始行升序。scanReader 的 `index` 是 query-local，Accumulator 用 K 分配 memberRows，不会错误按 N 分配。禁止调用底层 `source.value()` 在失败 read 后取上条记录值。若 scanReader 抛 `SpatialAnalysisError` 且有 inputIndex（例如 INVALID_POINT/GRID_PRECISION），query 边界将 inputIndex 映射为原始行号、保留 code/message/其他 details；若无 inputIndex（如 cellId 级溢出）不凭空构造。

```ts
const reader = indexedReader(sourceReader, selected);
const { accumulator, outsideExtentCount } = scanReader(reader, plan);
const result = finalizeGrid(accumulator, outsideExtentCount);
return { range, result, ...(plan.members ? { sourceRowIndices: selected } : {}) };
```

### 7.3 时间字段读取与输入校验

在 `input-reader.ts` 或内部 `temporal/time-source.ts` 抽取最小 helper：对象 rows 的读取使用现有结构校验、Packed 值访问复用 `packedValue`/validity 语义（可局部导出内部 helper，不能暴露至 root public API）。`createInputReader` 已经验证 source length、CRS 及 Packed mask。时间索引不要再次全量 validatePacked；可以通过一次 prepared input 构建坐标 reader 及时间值 reader，共享已验证的输入结构与 field Map。具体内部签名可按真实代码调整，但必须用读次数/校验次数测试证明 query 不重复全量工作。

GeoJSON 每次被选中时坐标投影仍沿用现有 mercator；不提前强制转换成 PackedXY，也不缓存所有投影坐标。若基准显示重复投影为热点，记录独立后续优化（一次投影 + 列式存储），本期不引入双存储。

### 7.4 正确性参考算法（只用于测试/基准）

遍历原始输入，使用独立参考解析器或预知 timestamp fixture 选出命中数据，保留输入顺序；GeoJSON 构造小测试 FeatureCollection，XY 复制命中行数组，Packed 按命中行复制测试列。调用原有 aggregateGrid，比对 stats、ix/iy、bounds、pointCounts、metrics 元数据与 values（NaN 等价）、valid/missing/invalid counts、membership、sourceRowIndices。参考不能使用被测 lowerBound 或 indexedReader，否则共同错误无法检出。由于聚合顺序相同，正常可逐值相同；浮点比较容忍度仅允许说明实际差异，不能默认宽松掩盖错误。含大/小正负数和溢出场景、空/全窗口、重复时间、多指标共享字段。用确定种子做小规模 property/random case（建议 ≥200 组）。

## 8. 长生命周期 Worker 详细设计

### 8.1 与旧 Worker 的关系

静态 createGridWorkerClient 维持每个请求一次 Worker 并在 settle terminate 的行为。Temporal client 独立创建 module Worker (`new Worker(new URL('./temporal-grid.worker.js', import.meta.url), { type:'module' })`)，一次 open，后续仅查询范围。`fetch` URL 解析/校验、错误 DTO、GridResult shape、transfer helpers 允许最小抽取共用；不改旧 Worker 的消息类型/生命周期，不建设 Worker 基类。Worker 文件内以同步算法运行一次 query，不能假设 `postMessage(cancel)` 会打断同步循环。

### 8.2 消息协议（类型示意）

```ts
type Request =
  | { type: 'open'; requestId: number; input: GridWorkerInput; options: TemporalGridOptions }
  | { type: 'query'; requestId: number; range: TimeRange };
type Response =
  | { type: 'opened'; requestId: number; stats: TemporalDatasetStats;
      indexMs: number; fetchAndParseMs?: number }
  | { type: 'result'; requestId: number; value: TemporalGridQueryResult;
      locateMs: number; orderMs: number; aggregateMs: number }
  | { type: 'error'; requestId: number; error: SpatialErrorDTO };
```

协议消息不携带 signal、函数、Worker 对象；requestId 在 session 单调增加，安全整数。open 只允许一次；未 open 查询、重复 open、未知消息视为协议错误；client 对意外消息 fail session。Worker 内 `dataset` 仅在 open 成功后赋值，await URL fetch 期间不接受 query。客户端不允许 open promise 完成前发 query。close 直接 terminate，不依赖 Worker 处理 dispose 消息。每次 query 产生新结果，用 `resultBuffers` 获取去重 transfer 列表（指标共享 counts Buffer 不重复转移），额外加入 sourceRowIndices.buffer（存在时，需普通 ArrayBuffer 完整视图）。不得转移 index、source、reader 或任何常驻列，转移后不再访问 result。Worker 内无结果缓存。

复用既有 HTTP/HTTPS 无内嵌 credentials URL 校验，解析相对 URL 为宿主页面绝对 URL 后传入 Worker（否则相对于 Worker 资产路径）。原有 fetch 行为/CORS 不变；不记录 URL 查询参数。服务端 JSON 体积不由 maxPoints 控制（response.json 之前无法仅靠记录数限制）；作为既有已知限制记录，不虚称防 OOM。V1 不接受无限流或服务端流式解析。

主线程 shape 校验：opened 的 stats 非负安全整数、总数恒等、indexBytes=12*validTimeCount、extent 与有效数一致；result 的 GridResult 复用旧 shape 校验，range 必须等于正在运行请求，映射仅 membership=indices 存在且长度 K、K≤validTimeCount。需要检查映射原始行号范围和严格递增，可在 worker 输出测试/断言验证，生产客户端避免为每个结果重复 O(K) 主线程扫描，最终 renderer 仍执行现有完整 GridResult 校验。任何非预期 requestId/类型/形状、messageerror/error 都视为 session 失败；用户主动取消后到来的匹配 active 结果只丢弃不提交，不当成未知消息。不要添加一种接受任意 payload 的类型断言绕过验证。

### 8.3 Client 状态和资源所有权

```text
opening --opened--> ready --dispatch--> running --response--> ready
   |                   |                  |
   +-------------------+------------------+--> failed (fatal/timeout)
   +-------------------+------------------+--> disposed (explicit)
```

内部仅 `active` 和 `pendingLatest` 两个槽位。active 的 transport 生命周期与 public Promise 生命周期必须区分：用户已取消并 reject 不等于 Worker 已计算完毕。保留 active requestId、worker watchdog 到实际响应或 fatal timeout；否则会积压隐藏任务或永远等不到下一个请求。一个请求 Promise 最多 settle 一次。

| 事件 | 行为 |
|---|---|
| ready.query(A) | 验证参数和 signal；发送 A，创建 hard deadline |
| running A，query(B) | B 成为 pendingLatest；A 的用户 Promise 立即 ABORTED（superseded）；A 仍在计算 |
| 再 query(C) | reject B ABORTED 并移除 timer/listener；只保留 C |
| A 真实返回 | 丢弃已取消 A 的 result/error；释放 active transport watchdog；如 C 有效立即发送 C |
| pending signal abort | reject pending，移除并释放；active 不变 |
| active signal abort | reject active 用户 Promise，计算仍运行；等 response 或 hard timeout |
| cancel() | 拒绝 active 用户 Promise 及 pending；不会谎称 CPU 已停，session 保持可用 |
| 活跃任务普通业务 error | 仅该任务失败（若已取消则丢弃），继续 pending |
| active timeout 或 Worker 崩溃/协议错误 | terminate Worker，active/pending 未 settle 的 Promise reject，状态 failed；不自动重下载 |
| dispose() | terminate，拒绝所有未 settle Promise DISPOSED，移除 handler/timer/listener、清除引用，幂等 |
| query after failed/disposed | 明确 WORKER_FAILED/DISPOSED，要求重新 open |

先校验新查询，再 supersede 旧查询；无效新查询不能取消正确的旧查询。open signal abort 在 Worker 创建前直接拒绝，在运行中 terminate 并拒绝 ABORTED。建议默认 open timeout 120000 ms、query timeout 30000 ms，均为正有限、≤2^31-1 ms；复用现有 run 校验原则。query timeout 从 enqueue 开始计算总 deadline（含队列）。pending 自身超时只 reject pending，不终止正在执行的不同请求；dispatch 时按剩余时间设置 active watchdog，过期不发送。active 用户取消/被 supersede 不能提前移除 transport watchdog，直到 Worker response 才清理。同步 Worker 不提供即时 CPU abort；如果需要硬取消整个 session，dispose + 重新 open，告知可能需要重载。禁止为每个拖拽事件向 Worker postMessage；只发送 ready 或 active 完成后的最新 pending。实际消息队列有界。

`getStats` 与 openTimings 仅保留小对象，failed 后 getStats 可继续读取最后 metadata（文档说明），disposed 后 getStats 抛 DISPOSED；query failed 返回明确错误。禁止依赖垃圾回收终止 Worker。主线程打开多个数据集时每个调用者负责释放。测试使用 fake Worker 驱动所有顺序，并用真实 Chrome 验证同步计算不能被 cancel 消息即时中断、旧请求不提交、销毁确实 terminate。

## 9. 动态 Grid 独立 Demo 设计

### 9.1 位置和业务界面

扩展现有 `examples/grid-webgl`，增加独立 `temporal.html`（或按现有 Vite 多入口约定选择等价独立入口），保留原有静态入口和测试。复用 OpenLayers Map、GridWebGLLayer、fixture/生产测试工具；必要时仅修改示例 Vite 多入口、示例 package scripts。使用已有 Denver 路测字段，默认小型模拟数据（复制生成器数据或共享 fixture 模块，避免跨 example dist 不可达 URL）。生成多天测试数据放独立生成脚本或运行时 fixture，不提交 50 万条巨大 JSON 文件，不修改现有 5052 点静态 fixture 的验收。页面不依赖 Runtime，使用 DOM/Vue 皆可，优先沿用当前原生 Grid 示例 DOM 风格。

控件：数据规模/分布、打开数据集、时间范围/步长（默认小时 UTC）、当前请求窗口/已提交窗口、前进/后退/播放/暂停、指标切换、图例、状态及诊断、网格属性。初始以 timeExtent 起点对齐小时边界，结束按 extent 裁剪；最后一窗可短于步长，严格半开。全部时间无效时明确空态，禁用播放；查询时间超范围合法空窗。时间窗切换不自动 fit，保持中心缩放；首次非空结果可 fit，提供手动 fit。显示 UTC 或指定时区，含日期和偏移，避免跨日歧义。

### 9.2 画面提交与竞态

UI 状态区分 desiredRange（最新选择）、committedRange（当前画面）、loading/error/playing；只有 `setResult` 成功提交才更新 committedRange、计数、原始行映射、属性面板。新请求先 abort 上一次 UI controller（包括进行中的 setResult），递增 token，再查询 dataset。Worker 返回后检查 token/signal，调用 `layer.setResult(result, signal)`；完成后检查当前 token 再更新 UI。必须处理提交边界：若 layer 已完成提交但新请求恰好到达，不能把画面仍标为旧 range。以图层提交成功的实际顺序维护 committed snapshot，清理旧结果以免新请求覆盖；在现有 Grid stage/commit 返回语义内串行渲染提交或在同一 continuation 同步记录。实施时检查 grid-state/grid-update 的实际 commit 事件，使用真实浏览器竞态测试；必要时 demo 侧限定单提交槽位，不能改 Grid 核心来掩盖问题。

```ts
// 简化流程示意；完整实现要含 session generation、销毁及提交边界处理。
async function showRange(range: TimeRange) {
  const id = ++sequence;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  setDesired(range);
  try {
    const response = await dataset.query(range, { signal: controller.signal });
    if (id !== sequence || controller.signal.aborted) return;
    await layer.setResult(response.result, controller.signal);
    // 成功后同步记录实际已提交结果和对应 range/map，不能在这里再次 await。
    publishCommitted(response);
  } catch (error) {
    if (id === sequence && !controller.signal.aborted) reportError(error);
  } finally {
    if (id === sequence) finishLoading();
  }
}
```

实际提交回调应绑定 session generation，旧 dataset 切换后不能修改新 dataset 的 UI；销毁后不再调用 DOM/map。若 `setResult` 在失败前未提交（现有 staging 回滚），保留旧画面、旧 committedRange 及旧 sourceRowIndices，错误提示“未切换至目标时间”。空结果必须真实清除旧网格，不能因为 `cellCount===0` 跳过 setResult。任何拾取及 `getCellMembers()` 都只使用当前已提交映射；切片变更清空旧选中项/高亮及属性。现有 resultVersion/featureKey 失效机制应通过回归测试。用户可主动重新点击同一格；跨切片自动维持选择不在本期。

播放策略：仅一个 setTimeout/异步循环，由上次完整查询+渲染成功后安排下一帧，目标间隔初始 1000 ms；慢帧不堆积，默认不跳帧、不追赶墙钟。暂停取消未来 tick，已经发出的当前查询可按 UI 约定完成；手动 seek 停止播放并取消旧请求。结束默认停止，循环可选；错误暂停，保留画面。切换数据集/关闭页面/移除图层时取消 timer、abort query/commit、dispose dataset，卸载 map/layer。若样式更新与数据更新冲突，复用已有 Grid queue 语义；Demo 可在数据提交时禁用样式控件、合并最后一次指标选择，不新增全局队列。固定图例分级跨时间窗一致，不每帧重新计算分位数；无有效指标值沿用现有 noData 规则，采样缺失格与无指标格区分。

### 9.3 缓存策略（可选独立实验）

默认不缓存，先量化重复查询的收益。若实际回放场景需要，Demo 主线程增加简单 LRU：每个 session 的 options 固定，key = `start:endExclusive`；session 改变全部清空，不需要 grid hash。缓存 result + mapping，最大 5 条且 64 MiB（建议初值）；按 ArrayBuffer 身份去重计算 byteLength，包含 CSR/mapping，超过预算的单结果不缓存。缓存中数据保持只读借用，不能 transfer 回 Worker，也不能修改正在被 layer 消费的 Buffer；淘汰只是移除引用，当前画面仍持有其结果。LRU 限额只描述缓存持有的结果，非整个进程/当前渲染/worker 内存。不要同时 Worker 缓存和主线程缓存；不做预取，不做无界 Promise Map。若未采用需记录基准、决策及不实现理由，不影响 AC-07。

## 10. 目录与变更边界

```text
packages/spatial-analysis/
  src/
    index.ts                         # 新增公开导出
    errors.ts                        # INVALID_TIME
    grid/
      scan.ts                        # 内部 scanReader
      input-reader.ts                # 最小共享输入读取 helper
      accumulator.ts                 # 保留
      finalize.ts                    # 保留
    temporal/
      types.ts                       # 新类型
      timestamp.ts                   # 解析/时间范围校验
      time-source.ts                 # 时间字段读取（按需与 input-reader 协作）
      time-index.ts                  # 索引和 lowerBound
      indexed-reader.ts              # 适配已有 InputReader
      temporal-grid-dataset.ts       # 同步生命周期和查询
    worker/
      index.ts                       # 增加导出
      protocol.ts                    # 共用 shape/error helper 的最小变更
      transfer.ts                    # 复用已有 helper
      temporal-types.ts
      temporal-protocol.ts
      temporal-client.ts
      temporal-grid.worker.ts
      # 若 client 复杂度需要，仅提取 active/pending 生命周期小模块
  test/
    timestamp.test.ts
    time-index.test.ts
    temporal-grid.test.ts
    temporal-worker.test.ts
    temporal-performance.mjs         # Node 基准，显式运行
  tsconfig.core.json                 # 纳入 src/temporal/**/*.ts
  README.md
examples/grid-webgl/
  temporal.html
  src/temporal-demo.ts
  src/temporal-fixture.ts
  src/temporal-playback.ts            # 仅必要的 demo 控制器
  test/temporal-browser.mjs
  test/temporal-benchmark.ts
  # 复用已有 chromium.mjs、browser runner/benchmark 工具，按需扩展入口
```

目录为建议职责边界，不机械要求一个函数一个文件。`packages/spatial-analysis/package.json` 已有 root + `/worker` exports，不新增 subpath 即可完成；`tsconfig.core.json` 当前只包含 grid/types/index/errors，显式追加 temporal 纯 TS 检查，DOM-free。普通 tsconfig 已含 DOM、全 src，用 `.js` ESM 导入约定与 dist Worker URL。vitest alias 已存在 root/worker，若不新增入口无需修改；示例构建需真实消费 dist，而非仅 dev alias。现有 pnpm workspace 自动纳入示例，无新 workspace 包；除示例脚本/类型或实际必要的配置外，不改依赖/锁文件。不改 Core、adapter-ol、ui-vue、ol-extensions、ol-extensions-plugins 生产代码；如实际兼容性 Bug 必须修改，按 Skill 重大变更规则记录证据及重新批准。新增测试可验证现有 Grid 接收时空结果。

## 11. 测试设计与验收矩阵

### 11.1 纯算法单元测试（Node 环境）

| ID | 测试 | 预期 |
|---|---|---|
| T01 | ISO Z、正负 offset、分数毫秒、闰年、年份 0000/0099 | 对同一 instant 得到相同整数毫秒；合法边界正确 |
| T02 | 2 月 30 日、非闰年 2/29、24:00、无 offset、数字字符串、闰秒 | 按 invalidTimePolicy 拒绝或计数，不自动纠正 |
| T03 | epoch-ms/s、负时间、Date 上下界、乘法溢出、NaN/Infinity、-0 | 明确接受/拒绝；时间范围 max+1 不丢最后一条 |
| T04 | null/undefined、空字符串、对象、Packed mask 0/1/2、无 mask NaN、缺少列 | missing/invalid 区分；Packed 缺列 INVALID_OPTIONS |
| T05 | 随机顺序、重复时间、全部同一时刻、全空、无效时间混合 | 索引严格按 (timestamp,row) 排序；统计恒等；12V 字节 |
| T06 | lowerBound 空/首尾/区间外/相邻区间/重复边界 | 不重复、不漏记、不扫描 N 行 |
| T07 | 200+ 固定 seed 随机窗口、GeoJSON/XY/Packed | 与独立参考 filter+aggregateGrid 逐列比对，包含 NaN |
| T08 | valid time + invalid coordinate；invalid time + valid coordinate | 时间与空间统计独立；error inputIndex 为原始行号 |
| T09 | extent 半开边界、负格号、大坐标、小格、CRS 不匹配 | 与旧静态算法语义一致 |
| T10 | count/sum/avg/min/max、同字段多操作、缺失非法值、补偿求和、溢出 | 完整复用原聚合结果及错误码 |
| T11 | CSR membership none/indices、K≪N、含非法点和范围外点、空窗 | query-local indices < K；原始映射准确、严格递增 |
| T12 | 连续查询 A/B/A、修改返回的未使用 result | A/B 不共享可变输出列；内部时间索引/源不被污染 |
| T13 | dispose 两次、dispose 后 query/getStats | 幂等、DISPOSED；不保留大型输入引用（用受控引用/代码审查证明） |
| T14 | maxPoints/maxCells/指标数量/索引字节预算 | 在分配前适当失败，LIMIT_EXCEEDED，无静默截断 |
| T15 | 在窄窗查询中注入 reader 读次数及输入校验计数 | 读取 K 行，一次建源 reader；不重复遍历 N 条 Packed mask |
| T16 | 旧 aggregateGrid 全套测试 | 行为/公开类型/输出不变 |

具体断言应采用实际仓库现有 Vitest 风格；不要只验证 cellCount。需要保留独立静态参考路径，避免复用被测时间索引作为 oracle。T07 至少包含负值、零、空数据、不同 grid origin、范围过滤及随机时间重复。

### 11.2 Worker 协议及竞态单元测试

使用现有 Grid Worker 测试模式扩展受控 FakeWorker；定时器可用 Vitest fake timers，必须在 teardown 恢复，不依赖真实 sleep。每个失败分支断言 Promise settle 一次、timer/listener 移除、实际 terminate 次数。

| ID | 场景 | 必须验证 |
|---|---|---|
| W01 | open → A → B → C 顺序查询 | Worker 构造一次、open 一次、query 三次；原始数据只 post 一次 |
| W02 | A 执行中，B/C/D 快速到达 | A/B/C 用户 Promise ABORTED；只有 A、D 被 post；D 等 A transport settle |
| W03 | A 已 supersede 后迟到成功/业务错误 | 丢弃 A，不回滚 UI、不误判协议、不阻塞 D |
| W04 | 新请求参数错误/已 aborted signal | 不 supersede 合法 A |
| W05 | pending abort / timeout | 只移除 pending；A 仍正常完成 |
| W06 | active abort / cancel | 立即用户 reject；transport 仍有 watchdog；后续合法查询可继续 |
| W07 | active timeout（包括已取消的 active） | 终止 Worker；pending reject；session failed，禁止自动重开 |
| W08 | open timeout/abort、fetch/parse error、transfer 检查失败 | 无 Worker 泄漏；Promise reject；错误码保留 |
| W09 | error/messageerror、错误 ID、错误 range、畸形 result/mapping/metadata | fail session，所有请求 settle，无悬挂 |
| W10 | 普通聚合错误后查询下一窗 | session 可复用，保留索引；无自动重建 |
| W11 | dispose during open/running/pending/after failure（open 通过 signal 取消） | 真实 terminate，监听/定时器清理；幂等 |
| W12 | Packed clone/transfer；共享 counts Buffer 去重 | transfer list 正确；结果 transfer 不 detach 索引、原数据 |
| W13 | 既有一次性 Grid Worker 测试 | 每次 terminate、旧协议和 API 均不变 |

注意：浏览器同步任务运行中无法从同一个 Worker 的消息循环即时收到 cancel。W02/W06 只能证明 latest-wins 和 bounded backlog，不可用“取消 Promise 成功”冒充 Worker CPU 已停止。W07 必须实际模拟 Worker 永远不返回的情况，证明 stale transport watchdog 不会被提前取消。

### 11.3 真实浏览器与生产构建验收

复用现有 `examples/grid-webgl/test/chromium.mjs`（实际以其当前接口为准），通过生产 dist HTTP 服务测试，不用 jsdom 模拟 WebGL。建议截图仅辅助，数值/像素/事件才是验收证据。

- B01：打开真实 URL，计数网络请求；查询多个不同时间窗，Worker 创建次数和源下载次数均为一次。相对 URL、非根部署路径、CORS/404/坏 JSON。
- B02：Inline、Packed clone、Packed transfer 各自运行；transfer 后源 Buffer detach、查询结果正常；新查询不重复传输原始数据。
- B03：两个时间窗设计为不同格集合和不同指标值（含共享格、仅 A 格、仅 B 格）；对照 GridResult 检查实际填充颜色、属性、采样数、拾取、旧高亮清除。固定图例分级，不能每窗重新生成。
- B04：无采样空窗实际清画面，CSR 空值、诊断、属性面板均正确；随后查询有效窗正常恢复。
- B05：图例过滤、跨 Chunk 邻接、2×2/L/T 稀疏网格、半透明描边；时间窗导致邻居消失时暴露边保持全宽。DPR 1/2，旋转 0/45/90°，通过实际像素剖面验证与已有 stroke 测试等价；不修改 Shader。
- B06：拖动 100 次，控制请求延迟，验证最多一个 active + 一个 pending，最终画面和时间标签为最后一次成功提交；测试 query 返回后渲染 staging 中取消、commit 边界、旧数据集迟到、错误保留旧画面。
- B07：播放、暂停、前进/后退、结束、空窗、慢帧；不堆积 timer，不因页面隐藏/恢复引发大量 catch-up；退出后无新任务。
- B08：注入 GPU 上传失败和 WebGL context lost/restored，保留已提交结果及时间标签的一致性，按当前图层恢复语义重新绘制；不得绕过旧错误路径。
- B09：至少 20 轮 open/query/dispose 与数据集切换，记录 Worker 创建/终止、VBO/VAO/活动 timer/监听器的可测计数。原有 Grid 资源归零标准不变；浏览器 RSS/驱动私有内存不可测则标 N/A，不承诺 GC 时点。
- B10：旧 grid-webgl 和 basic-vue 静态示例生产回归；确认原 `GridWorkerClient` 的一次性行为、UI 图例/拾取/Workspace 未受影响。现有 basic-vue 不要求新增时空联动。

## 12. 性能测试与数据生成

### 12.1 目的与对照

验证时间索引在窄窗场景减少原始记录扫描的价值，明确聚合和 Grid 渲染谁是瓶颈。至少两个独立对照：

1. Node 纯算法 A/B：A = 每次全量过滤后静态 aggregateGrid，B = 建索引一次后按需 query。A 保留原输入顺序，使用一致时间解析和 options；不要把构造测试 fixture 或随机数据的时间算入单次查询。另记录首轮 open 成本，区分冷/热查询。
2. 浏览器端到端：Worker open（含 URL/parse/clone/transfer）→ query → Grid setResult → 实际下一次画面可见。统计主线程长任务、传输、渲染阶段、资源。A/B 同机同 fixture 同样的时间窗、网格、指标、membership、图例、视口、DPR；不能将不同 K 或 C 的结果直接比作算法增益。

### 12.2 数据矩阵（固定种子，不能只测均匀数据）

时间跨度默认 24 小时（固定 UTC），另增加 7 天和 30 天的中等样本/稀疏时间测试。时间与空间分布独立配置：

| 数据规模 N | 时间分布 | 空间分布 | 查询窗口 |
|---:|---|---|---|
| 10,000 | uniform / skewed | uniform / clustered / unique | 15min / 1h / 6h / 全部 / 空 |
| 100,000 | uniform / skewed | uniform / clustered / unique | 同上 |
| 500,000 | uniform / skewed | uniform / clustered / unique | 同上 |
| 500,000 专项 | all-same / sparse-days | unique / wide-sparse | 单窗包含全部、空窗、跨日 |

核心 Node 矩阵为 3×2×3，每组 5 窗，共 90 个配置；至少一轮 warm-up + 五轮测量。浏览器最低矩阵覆盖 3 规模×两种时间分布×两种空间分布（clustered/unique）、15min/1h/全窗/空窗、DPR 1；50 万的 1h 和全窗补 DPR 2 + 启用 stroke，验证固定图例和频繁切片。可按当前基准 runner 的参数分批执行，记录未测组合与原因；不要省略任何规模。运行时间过长可缩减非必要扩展矩阵但不改核心验收。每个用例校验 accepted count、cellCount、指标 checksum、membership 等价，性能数据必须关联正确性。

时间 uniform 使用固定 seed 在一天内生成；skewed 可设 80% 记录集中在 1 小时，覆盖命中 K≈N 的极端；all-same 测重复边界；sparse-days 测大段无数据。加入可复现的无效时间、缺失指标及不合法点（错误策略使用独立 correctness fixture）。空间使用现有 fixture 分布思想，unique 指全数据非空格数接近 N，但时间窗仅含其中 K；不能把“50 万原始点”描述成“每帧 50 万格”。每轮记录 N、V、K、C、F、指标数和实际 bytes。

输入模式：URL、inline、packed-clone、packed-transfer。1 万和 50 万至少各跑四种模式，其他以 URL/Packed 为主。大 URL fixture 由测试服务按 seed 生成或临时文件，避免提交大 JSON；记录 fetch/parse，测试服务不得每查询重新生成原始数据。使用现有 `generate-drive-test.mjs` 的字段和业务规律，但独立 fixture 才能覆盖 24h 连续窗口，不假装现有 5052 条记录覆盖整天。

### 12.3 指标采集

| 指标 | 口径 |
|---|---|
| source validation/time parse/index build | 单独计时（open indexMs 可包含三者），记 cold open |
| index bytes / peak typed working bytes | 12V B 实测稳定列；显式数组 peak 按阶段列举；引擎 sort scratch N/A |
| locateMs / orderMs | 两次 lowerBound；复制并按原行排序；不能把排序混入二分定位 |
| aggregateMs | scanReader + finalizeGrid；另记录 K/C/F |
| Worker query totalMs / queueMs | enqueue→response、等待 transport；取消任务另记，不混入成功 P95 |
| result transfer | 结果 Buffer 去重字节数，post/receive 时间仅在可测时报告；不伪造单向传输精确耗时 |
| Grid validation/layout/palette/upload | 复用 getDiagnostics().load；记录 32 B geometry +12 B palette，实际 active/staging bytes |
| first visible / e2e | 到实际提交、绘制及后续 RAF/像素确认；明确是首绘/呈现代理而非 GPU 完成时间 |
| Long Task / RAF gap | PerformanceObserver（支持时）≥50ms 长任务，记录 count/max/sum；RAF P50/P95 |
| GPU timer | 沿用 EXT_disjoint_timer_query_webgl2，缺失或 disjoint 标 N/A，不能用 CPU renderMs 代替 GPU |
| source requests / Worker creations | 连续 20 次 query 仍为 open 时一次；生命周期资源计数 |
| cache | 若实验启用，报告命中率、总字节、淘汰次数及端到端收益 |

固定测试环境（CPU/GPU、OS、Node/Chrome/ANGLE、分辨率、DPR、pnpm、Git SHA、构建方式、seed），记录原始 JSONL/CSV、P50/P95/max、样本量、计时方法；小样本 P95 按最近秩计算且标出样本数量。建议浏览器每组热身一次、五轮查询，播放 20 窗；稳态帧按现有 runner 30 warm-up +120 measured frames（重点场景）。避免使用 `console.log` 打印每条采样/每帧数据，原始数据保存为附件，报告摘要与证据路径。

### 12.4 验收预算（建议值，不是当前实测）

| 项目 | 初始目标 | 判定 |
|---|---:|---|
| 50 万 V 索引稳定字节 | 6,000,000 B | 硬约束，12V B |
| 窄窗读取 K 次 | 不全量扫描 N | 硬约束 |
| 50 万时间索引 build P50（不含 URL 下载/parse） | ≤500ms | 建议，视机器和 ISO 解析成本 |
| 二分定位 P95 | ≤1ms | 建议，单次分辨率不足时批量计时 |
| K≤10 万，常规 3~4 指标聚合 P50 | ≤300ms | 建议，记录 C、排序和输出成本 |
| 50 万 uniform、1h 查询 | 相较全量扫描参考有可测优势 | 建议，分别展示冷/热；全窗不要求更快 |
| 50 万 uniform、1h 动态更新 e2e P95 | ≤500ms | 建议，结合实际非空格数 |
| 播放时重复下载/parse/index | 0 次 | 硬约束（同 session） |
| 快速拖动任务积压 | ≤1 active + ≤1 pending | 硬约束 |
| 渲染错误/旧结果覆盖/不一致时间 | 0 | 硬约束 |
| dispose 未 settle Promise/未释放 Worker | 0 | 硬约束 |
| 空间静态功能回归 | 0 | 硬约束 |

所有硬约束必须通过。建议预算不达标时如实记录、定位热点、做一次有依据的局部优化及复测；不为追指标擅自重写聚合、改变边界语义、降低数据规模、调整测试设备或删减失败样本。若性能差距仅出现在极端全窗，保留并说明；如果普通 1h 业务场景持续卡顿，输出 `follow-up-needed`，提出投影缓存/预聚合/动态 Geometry 复用等独立方案，不在本期扩范围。不要假设旧 GTX 960 测试等于新实测环境。

## 13. 实施任务清单（Codex 执行）

按依赖拓扑执行，不在同一任务同时改算法、Worker 和 UI。任务 ID 作为计划输入，按实际 Skill 模板生成 `tasks.json`，包含 AC/D/TA/TC 对应、allowedPaths、风险、检查命令、证据。当前设计文档不冒充已通过 G1/G2/G3，也不伪造审批。用户明确授权实施后按 Skill 处理审批及变更；已批准范围内自主连续执行。

| ID | 依赖 | 优先级 | 工作内容 | 验收 / 证据 |
|---|---|---|---|---|
| TG-00 | 无 | P0 | 核验 HEAD、git status、Skill、现有源契约/门禁、执行相关静态测试；建立 baseline | 基线 SHA、失败原始日志、受影响文件、计划；AC-10 |
| TG-01 | TG-00 | P0 | 新类型、错误码、严格 timestamp/time range 及 time-source 设计和测试 | T01–04、T08；AC-01 |
| TG-02 | TG-01 | P0 | 构建 TimeIndex、lowerBound、容量预算、原序行映射 | T05–06、T14；AC-02 |
| TG-03 | TG-02 | P0 | scanReader 最小抽取、indexed reader、同步 temporal dataset、CSR 映射 | T07–16、旧静态测试；AC-03/04 |
| TG-04 | TG-03 | P0 | Node 性能基准、独立参考 filter+aggregateGrid，1/10/50 万真实测试 | 正确性 checksum、原始数据及索引/查询报告；AC-08 |
| TG-05 | TG-03 | P0 | Temporal Worker 协议、open/query、transfer、URL、shape 验证 | W01/08/09/10/12/13；AC-05 |
| TG-06 | TG-05 | P0 | session 生命周期、active/pending、latest-wins、deadline、失败及销毁 | W02–07/11；AC-06 |
| TG-07 | TG-04,TG-06 | P0 | 独立 temporal Grid Demo，播放/seek、固定图例、提交时间及映射 | B01–07；AC-07 |
| TG-08 | TG-07 | P1 | 真浏览器性能矩阵、描边/资源回归；可选 LRU 实验 | B08–10、矩阵 JSONL、预算；AC-08/09 |
| TG-09 | TG-08 | P0 | 文档、生产构建、全仓质量门禁、独立审查、修复本期缺陷 | 受影响测试、pnpm check、G5/G6 证据；AC-10 |
| TG-10 | TG-09 | P0 | 最终交付，明确 completed/partial 与后续问题，停止本期 | delivery.md、证据索引、残留风险；AC-10 |

### 13.1 每任务详细执行说明

**TG-00 — 基线**：读取仓库指令与 Skill 必需的 CONSTITUTION/workflow 配置/core workflow、按需 project-profile/阶段标准。核对最新 HEAD 是否仍为本设计 SHA；若已变化，针对本设计引用符号重新核对，不把旧文件不存在当 bug。记录用户未提交更改，不覆盖、不清理、不 stash。检查当前 `pnpm check` 状态（历史 005 JSON 格式问题不能默认已解决），保存真实退出码。先跑现有 spatial-analysis 与 Grid 定向测试，作为回归基线；准备测试 fixture 的正确性期望。禁止无关全仓格式化。

**TG-01 — 时间契约**：先写合法/非法时间和范围测试；实现纯 TS timestamp 解析、时间字段读取及明确 INVALID_TIME；更新 root types/export 和 core tsconfig；验证 `epoch-s` 溢出、年份/时区、缺失/非法策略。禁止依赖 DOM/日期库或使用宽松隐式 Date.parse。允许修改 `src/temporal`、`errors.ts`、`index.ts`、输入 reader 内部 helper、Worker 错误白名单、对应测试和类型配置。

**TG-02 — 索引**：建立排序索引、精确内存预算、lowerBound、选中原始行排序；测试重复时刻、乱序、空、越界、K 次访问、固定种子 oracle。只修改 temporal 及测试。避免 Map<string,Array<row>> 按毫秒建桶、避免复制 GeoJSON 全量。

**TG-03 — 聚合**：先加旧路径基线；抽取 scanReader（无行为变更），一次建输入 reader；复用 compileGridPlan、Accumulator、finalizeGrid。实现同步 dataset 和 dispose、错误行号映射、stats/CSR 合同。跑全 spatial-analysis 测试及已有 Grid 结果校验相关测试。禁止修改 accumulator 的数学逻辑、GridResult 公开字段、Renderer 校验条件。发现原有 bug 单列，不静默修改。

**TG-04 — Node 基准**：建立 deterministic fixture、独立全扫描参考、校验 checksum；运行第 12 节核心矩阵，保存机器信息和原始 JSONL、汇总；明确排序/聚合瓶颈。允许对 temporal 索引局部优化，例如已升序时跳过 sort，但需保留正确性测试并提供前后数据。不要用伪造 benchmark 或只跑小数据代替 50 万。

**TG-05 — Worker 协议**：实现新 module worker、单次 open、连续查询、结果 transfer。复用既有 URL 校验和 result shape helper，仅最小抽取；先验证静态 Worker 旧测试。新增协议的 response shape、错误 DTO、range/mapping 对照。同步核心不得引用 DOM。

**TG-06 — 生命周期**：实现 active/pending 槽位、abort、timeout、失败/销毁，fake worker 覆盖竞态。重点检查 canceled active 的 hard watchdog、pending 超时和实际发送数。既有 static client 不动。禁止创建 WorkerPool、promise 无限队列；不提供虚假的强取消。

**TG-07 — Demo**：使用真实时间字段和固定图例，将查询 result 直接 `setResult`，处理 session/request token、desired/committed、空结果、选择清理、播放慢帧及错误。新增示例入口/测试脚本，生产 build 使用 dist Worker URL。现有 static 示例功能不变；不改 Core/UI/Renderer。先用 5052 点验证，再用 1/10/50 万动态 fixture。

**TG-08 — 性能/回归**：运行真实 Chrome 生产浏览器测试和性能矩阵，验证 GPU/CPU/Worker 资源、描边、取消、跨 Chunk、Context 恢复；对比查询 vs 渲染开销。可选 LRU 只在重复查询收益明显且预算内采用；未采用说明证据。不得通过关闭 stroke、缩短时间范围或改图例改变比较条件。

**TG-09 — 集成与终审**：补 README API/限制/示例/性能记录；检查 ESM 入口、生成 d.ts、Node 无 DOM、生产 bundle Worker 加载、旧例子。执行完整门禁、独立 review，按实际问题修复并重跑受影响证据；质量脚本现有约束不得降低。历史问题与本期问题分开记录，若需修复历史文件按用户授权/Skill 控制范围。

**TG-10 — 交付**：汇总所有验收 ID、任务、门禁和证据。只有硬验收及适用 Skill 门禁真实通过才标 completed；历史门禁仍阻塞则按 Skill 标 partial 并指出可复现失败，不能仅凭定向测试称全仓完成。提供新 API 示例、文件清单、测试数量、真实 benchmark、内存口径、限制与后续建议，停止本期。

### 13.2 命令建议（按实际 scripts 校正）

现有包/根命令已核验；新脚本名为建议，需先实现后执行。Windows PowerShell 和 CI 均不依赖 bash 专属语法。

```sh
# 根目录：基线、定向测试
pnpm exec vitest run packages/spatial-analysis/test
pnpm exec vitest run packages/ol-extensions/test
pnpm --filter @gis-kit/spatial-analysis typecheck
pnpm --filter @gis-kit/spatial-analysis build

# 新增基准脚本（实施后）
node packages/spatial-analysis/test/temporal-performance.mjs

# 已有示例生产构建与检查
pnpm --filter @gis-kit/example-grid-webgl... build
pnpm --filter @gis-kit/example-grid-webgl verify
# 新增浏览器时空验收与基准脚本（实施后）
node examples/grid-webgl/test/temporal-browser.mjs
# 新增 benchmark runner 如使用独立脚本，其实际命令写入 README

pnpm --filter @gis-kit/example-basic-vue... build
node examples/basic-vue/test/grid-browser.mjs
pnpm check
```

`pnpm check` 若在历史 lint/format 阻塞，继续分别运行 `pnpm lint`、`pnpm lint:quality:check`、`pnpm format:check`、`pnpm typecheck`、`pnpm test`、`pnpm build`，真实标记各自状态。不得将已知失败忽略为 PASS。不要每个小任务反复运行全部 1/10/50 万矩阵及全仓构建；按任务增量测试和一次最终全量门禁，变更影响到对应证据才复跑。

## 14. 风险、明确取舍与后续演进

| 风险 | V1 决策 | 后续条件 |
|---|---|---|
| 时间格式不规范或业务时区不明 | 严格显式格式、UTC 毫秒、非法计数 | 自然周期由现有 TimePicker 处理 |
| 聚合输出的 CSR 原行号越界 | 保持 query-local，外层映射 | 后续可增加原记录查询服务，不破坏 GridResult |
| 全窗排序和聚合成本大 | 保留原序、测量全窗 | 若真实需求高频全窗，预聚合或投影缓存 |
| Worker 同步计算无法即时取消 | latest-wins、bounded queue、hard timeout | 若实际长任务严重影响 seek 延迟，分片 cooperative cancel 或专门计算 Worker |
| 大 inline GeoJSON clone 阻塞 | 推荐 URL / Packed transfer；明确所有权 | 后续列式预处理或流式加载 |
| 大源数据及多 session 内存 | 单 session 一份源，maxPoints/工作列预算、显式 dispose | 按真实内存数据再做缓存、分块加载 |
| 频繁 setResult 重新布局/上传 | V1 复用现有 staging，正确性优先 | 相同空间拓扑稳定且渲染为瓶颈，再设计 updateMetrics |
| 时间窗内格集合变化影响描边 | 每次完整 GridResult 重新生成 Palette/edge flags | 未来固定几何方案必须有 visibility 与邻接更新策略 |
| 预聚合 avg 误用 | 本期不预聚合 | 未来保留 sum/validCount 等中间统计量，部分桶回查原始数据 |
| 与 Core 时间能力不兼容 | 本期独立 demo | 另期定义 async Temporal Capability、区间转换、取消与 scene persistence |

### 14.1 下期候选 A：Runtime 接入（不在当前任务）

现有 `LayerTimeFilter` 为包含 end 的毫秒区间；TimePicker 的 `endExclusive` 为半开。若后期接入旧接口，仅对整数毫秒采用 `endInclusive = endExclusive - 1` 显式转换并校验范围，不改变旧 GeoJSON 行为。Grid 时间查询异步，不能从 `setTimeFilter(): void` 启动后台计算然后提前报告成功。应设计 async 方法或现有 update transaction 扩展，保持同步 adapter 兼容，明确定义 desired/committed time、取消、选中要素失效、图例过滤、Scene Export 与保存失败语义。基于当前 Core 真正消费者设计，避免先建通用 TimeManager。

### 14.2 下期候选 B：固定时间桶与指标更新

若重复查询固定窗口为热点，可设计时间桶 `(bucketId, ix, iy)` 的统计中间状态。多桶 avg 需要总和/有效计数（不能 avg 的平均），min/max、缺失/非法计数各自合并；任意范围首尾部分桶需原始数据精确补算。不要默认生成 N×时间桶 的稠密矩阵。若 GPU 布局成为瓶颈，先检测相同 GridSpec 与相同格号列后复用 layout；不同格集合要处理不存在/无数据、拾取版本、边界 flags，不能直接覆写颜色。另期设计、测试和审批。

### 14.3 下期候选 C：单格趋势与时段对比

可以在现有 dataset 基础上增加指定格号的 series、固定图例的对比、差值分析。对比两个时间窗使用相同 grid spec、metric、统计口径；缺失格不能默认零，指标差值要有单位/定义。现有平均 RSRP 示例采用 dBm 算术平均，若业务需要线性功率平均，作为单独指标定义而非悄悄改变 avg 语义。后续再考虑多轨道 Timeline、轨迹播放、数据时空索引。

## 15. 交付物及执行约束

最终 run 建议 `.workflow/runs/<实际编号>-temporal-grid-analysis/`；按 Skill 路径与模板记录，不自行发明并行 state/tracking 格式。交付内容：

- 新 root/worker API 和类型声明；旧静态 API 兼容。
- 纯 TS timestamp/index/query 与现有算法复用；时空结果及原行映射契约。
- 长生命周期 Worker 的完整协议、测试及资源生命周期。
- 可运行独立生产动态 Grid 示例及使用文档。
- 单测/浏览器/性能报告和原始证据，含失败与未达预算项。
- 本期改动清单、回归测试数量、全仓门禁、独立终审、遗留问题和后续建议。

遵守仓库现行代码质量规则（函数长度、嵌套、圈复杂度、文件限制等），以实际 lint 规则为准；不引入无意义的拆文件或抽象绕过限制。不要修改或禁用 lint/quality/format 规则，不删除现有测试，不伪造证据，不擅自 commit/push，不改工作区其他用户文件。保持任务级上下文：只读当前任务相关规则、代码、最近证据；原始日志保存文件而非反复把数千行结果塞进模型上下文。已通过且未受影响的验证不机械重复；独立审查和最终门禁必须保留。报告必须区分建议预算、实际结果和不可测指标。

## 16. 可直接交给 Codex 的启动指令

> 使用当前仓库中的 frontend-dev-workflow-v2.2 Skill，按照 `doc/gis-kit-temporal-grid-analysis-design.md` 实施 Temporal Grid Analysis V1（Phase 4A–4B）。
>
> 先核对 Git HEAD、工作区、实际源码及既有质量门禁，按 Skill 建立 run、需求/设计/计划与审批。严格执行 TG-00 至 TG-10 依赖顺序。已批准范围内自主推进，不逐任务等待确认；重大变更按 Skill 审批。
>
> 复用现有 spatial-analysis 的 scan/Accumulator/finalize 和 GridResult，新增纯 TS 时间索引及长生命周期 Worker，保证任意半开时间查询、原序统计、query-local CSR 与原始行号映射正确；不要改变旧聚合及静态 Worker 的公开契约。
>
> 使用现有 GridWebGLLayer.setResult 建立独立动态 Grid Demo；支持时间切换、播放、取消、固定图例、空窗、拾取和边界一致性。真实验证一次加载、latest-wins、bounded queue、timeout、dispose。不要开发新图层、复杂 Timeline、Runtime 全局时间系统、时间桶预聚合或动态 GPU 布局重构。
>
> 必须实际完成 1 万/10 万/50 万时空数据测试、Node A/B 及真实生产 Chrome WebGL 验证，保留原始性能数据和资源计数。不要降低质量门禁、忽略历史失败或进行无关重构，不擅自 commit/push。完成后生成完整交付报告、真实预算达成情况及剩余问题，停止本阶段，不自动进入下一期。

---

**最终设计边界：以时空数据索引与查询作为核心，以现有 GridWebGLLayer 验证动态渲染闭环。先做正确、可测、可复用的 V1；后续由业务和实测决定是否引入预聚合、TimeController、Timeline 或动态 GPU 更新。**
