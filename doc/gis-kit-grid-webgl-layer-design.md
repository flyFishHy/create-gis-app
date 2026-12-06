# GIS Kit — GridWebGLLayer 详细设计与实施计划

> 阶段三（第一项高级图层）：基于已实现的 `@gis-kit/spatial-analysis` 规则网格聚合 SDK，构建可独立使用的 OpenLayers WebGL2 网格图层，并提供正式 Runtime Plugin。
>
> 文档版本：1.0 · 2026-12-06 · 供 Codex 实施。本文是设计与验收契约，不代表代码已实施或性能已实测。
>
> 仓库：[`flyFishHy/create-gis-app`](https://github.com/flyFishHy/create-gis-app)；源码基线：[`882f0820e0625b89de9d348f8718d0f42ba765c6`](https://github.com/flyFishHy/create-gis-app/commit/882f0820e0625b89de9d348f8718d0f42ba765c6)，2026-12-06 19:29:41（北京时间），提交说明「空间分析初始化」。实施前核对本地 HEAD、工作区、已更新契约，禁止覆盖用户或其他 Agent 的修改。

## 0. 执行摘要与范围

### 0.1 目标

输入离散地理点（URL/GeoJSON/XY/列式 XY），复用已有 SDK 聚合为规则方格；也允许直接输入 SDK 生成的 `GridResult`。将非空网格以 WebGL2 实例化四边形渲染在 OpenLayers 地图上。提供统一基础样式、多个聚合指标切换、枚举和区间专题图例、图例筛选、拾取、高亮、属性查看、定位与资源释放。通过 `ol-extensions-plugins` 注册 `grid-webgl`，在现有 Runtime/UI 中使用。

本阶段交付原生图层、独立示例、Runtime 插件与现有 basic-vue 验证；先独立图层、后插件。没有必要新增一个 grid 专属 workspace 子包。最终业务只配 JSON 和官方 Plugin，不手写 LayerHandle。

### 0.2 必须复用的能力

| 能力 | 所有者 | 要求 |
|---|---|---|
| 投影、固定网格原点、分桶、指标聚合 | spatial-analysis | 使用已实现的公开 API，不复制算法 |
| 结果查询、格界、成员索引 | spatial-analysis | `locateGridCell`、`findGridCell`、`getGridCellBounds`、`readGridCell`、`getGridCellMembers` |
| 数据异步计算、超时、取消 | spatial-analysis/worker | `createGridWorkerClient()`，不自写第二套聚合 Worker |
| 统计、自动分级、调色板 | thematic | 复用现有 LegendEditor 或 `generateLegendFromValues` |
| WebGL 图层生命周期、精度、分批上传 | ol-extensions | 参考 Sector 实现；不让 Grid 继承 Sector |
| LayerType、资源作用域、事务、状态 | gis-core | 复用现有公开契约 |
| OL LayerHandle、显隐、排序、透明度 | adapter-ol | 复用 `createOLLayerHandle` |
| 样式、图例、属性、选择器 | ui-vue | 使用 Capability，不新增 grid 类型特判 |

### 0.3 非目标

- 不重新实现规则网格聚合、空间索引库、专题统计或数据加载框架。
- 不建设 GridManager、WebGLLayerBase、通用 WorkerPool、第二套图层注册器、第二套地图渲染引擎。
- 不做六边形、H3、IDW、等值线、密度核估计、时序、3D 柱状、跨日界线拼接、重复世界、LOD 多层级聚合、视口自动重分桶。
- 不把网格渲染成几十万 OL Feature/Polygon，不使用每格 DOM，不默认生产 GeoJSON 面集合。
- 不改 Sector 渲染算法；不重构 Core/Adapter/UI。若发现共享契约真实缺陷，提交最小复现与影响分析，按变更控制决定是否修复。
- Runtime V1 不支持原地修改 source/grid/metrics/extent，不新增 `LayerUpdate` 字段；原生 API 支持重新聚合，Runtime 可通过 remove/add 重建。不要暴露可绕开 Runtime 事务的原生实例控制器。
- 不对地表距离、射频信号的物理平均、面积加权做未经业务确认的变换。RSRP 均值是 SDK 的算术平均，不是线性功率平均；业务需要时由输入或后续分析层提供合适指标。

## 1. 最新源码审查与约束

以下源码链接固定到基线，实施时使用真实最新代码校验名称与签名，而不是把本文示意代码当成已存在 API。

| 已有源码 | 确认事实 |
|---|---|
| [spatial-analysis README](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/README.md) / [types.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/src/types.ts) | `GridResult` 是稀疏列式结构，`ix/iy` 为 Float64 safe integer，结果按 `(iy,ix)` 升序。`pointCounts` 是 Uint32Array；指标值 Float64，质量计数 Uint32。默认点/格上限各 100 万，指标最多 16，列式工作内存限额 256 MiB。不是整体进程内存上限。 |
| [result-reader.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/src/grid/result-reader.ts) | `findGridCell` 二分查找；`readGridCell` 按需返回对象，ID 为 `${ix}:${iy}`；成员返回 CSR subarray；指标观测为普通数组。 |
| [grid-spec.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/src/grid/grid-spec.ts) | 格号采用 floor 并纠正 Float64 边界误差；半开区间；格界分别计算左右端点，不能简单用低精度中心加减半径替代。 |
| [worker/types.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/src/worker/types.ts) / [client.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/spatial-analysis/src/worker/client.ts) | 每任务启动 Worker；URL 内部 fetch/parse，内联 clone，packed 可显式转移；cancel/timeout/dispose 真实 terminate。客户端任务最新优先；不会返回原始属性对象。 |
| [SectorWebGLLayer.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/ol-extensions/src/sector/SectorWebGLLayer.ts) / [renderer.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/ol-extensions/src/sector/renderer.ts) / [ol-frame.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/ol-extensions/src/sector/ol-frame.ts) | 自定义 `Layer` render 回调、独立 canvas、WebGL2 instancing、分块、staged geometry/colors、frame transform、context lost/restored 与 dispose 已验证。原生 Grid 可以采用相同 OL 集成模式，但几何、拾取和 Worker 机制不同。 |
| [plugins.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/ol-extensions-plugins/src/plugins.ts) / [sector-runtime.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/ol-extensions-plugins/src/sector/sector-runtime.ts) | 默认插件集合目前只注册 Sector；有独立 Sector 插件、创建 AbortSignal、资源作用域、样式异步回滚模式。 |
| [create-layer-handle.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/adapter-ol/src/layers/common/create-layer-handle.ts) | 默认 options 仅接受 opacity；`applyStyleAsync` 返回 commit/rollback；`configExport.projectOptions` 合并已提交 opacity。 |
| [core Layer types](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/core/src/types/layer.ts) / [Legend types](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/core/src/types/legend.ts) | `LayerStyleDescriptor.symbol` 已有 fill；可声明可编辑属性；专题 category/interval、includeMax、可选 noData。Core 单独管理默认图例/激活方案。 |
| [feature-hit-bridge.ts](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/packages/adapter-ol/src/interactions/feature-hit-bridge.ts) | Runtime 汇总原生 Feature 与自定义 identify；有 `gisLayerId` 的自定义 OL 图层可参与，不需要 Grid 自己注册重复的 map click。 |
| [Phase 2 交付](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/.workflow/runs/004-spatial-analysis/delivery.md) / [集成报告](https://github.com/flyFishHy/create-gis-app/blob/882f0820e0625b89de9d348f8718d0f42ba765c6/.workflow/runs/004-spatial-analysis/integration.md) | 46 项新包测试通过，记录全仓 417 通过/3 跳过，Node 26 组与 Chrome 27 组基准；生产 Worker 已验证。交付仍为 **partial**，全仓组合检查被现有 Skill 两个 lint 错误、七个格式告警阻塞，正式 SA-10 未解锁。不得宣称上一阶段全部门禁通过。 |

结论：Grid 聚合已经是可复用的完整算法能力；GridWebGLLayer 应围绕“结果 → 渲染 + 样式 + 交互”设计，不能变成第二个空间分析 SDK。上一阶段的全仓门禁是本阶段启动时需要验证的外部基线问题，不擅自修改只读 Skill 或替换门禁。

## 2. 架构与依赖

```mermaid
flowchart TD
  A[原始点数据] --> B[spatial-analysis/worker]
  B --> C[GridResult 列式结果]
  D[业务预计算 GridResult] --> C
  C --> E[GridWebGLLayer]
  E --> F[CPU 布局 / 颜色 / 绘制状态]
  F --> G[WebGL2 批次与拾取]
  H[Thematic SDK / LegendEditor] --> I[Runtime 图例方案]
  I --> J[Grid Runtime Plugin]
  J --> E
  J --> K[GIS Core + OL Adapter]
  K --> L[现有 Vue UI]
```

依赖方向（箭头表示依赖）：

```
ol-extensions         -> ol, spatial-analysis（根入口和 /worker）
ol-extensions-plugins -> gis-core, adapter-ol, ol-extensions
                       -> spatial-analysis（仅在直接使用其公开类型或校验时声明直接依赖）
spatial-analysis      -> 无 OL、Core、UI、Thematic 依赖
ui-vue                -> 保持原依赖
```

原生网格样式类型不引用 Core 的 LayerLegend；插件转换。Thematic 的生成规则通过 UI/示例消费，不要求原生图层依赖 Thematic。所有 SDK 查询从公开入口导入，不引用 `src/grid/*` 内部模块。新增 `ol-extensions` 到 `spatial-analysis` 的 workspace dependency 和 TS project reference；若插件直接导入 SDK 类型，插件也显式声明依赖/reference。更新锁文件的 workspace links，禁止无关依赖升级。

### 2.1 目标目录（按实际职责精简）

```
packages/ol-extensions/src/
  index.ts                       # 新增 GridWebGLLayer 与 Grid 原生类型
  sector/                        # 不动现有算法
  grid/
    GridWebGLLayer.ts             # OL 门面、公开 API、changed/unrender/dispose
    types.ts                     # 原生契约
    config.ts                    # 样式/结果轻量验证和规范化
    grid-data.ts                 # GridResult 接收、版本、字段/属性/按需查询
    grid-update.ts               # 取消、阶段提交、临时所有权（必要时独立）
    layout.ts                    # 行号排序、空间分块、几何 buffer
    palette.ts                   # 分类规则编译、颜色与规则索引
    ol-frame.ts                  # OL 帧读取及变换；不复制 Sector 整套 renderer
    renderer.ts                  # canvas、渲染、clip、context lifecycle
    batch.ts                     # GPU program/VAO/VBO staging、释放
    shaders.ts                   # instanced quad GLSL
    picking.ts                   # 帧逆变换、格号查询、命中谓词

packages/ol-extensions-plugins/src/
  index.ts
  plugins.ts                     # 默认集合 + 单独 Grid Plugin
  grid/
    grid-config.ts               # JSON LayerConfig -> 原生/SDK 配置
    grid-runtime.ts              # 创建、Handle、Capability、资源及选择
    grid-style.ts                # Core legend/style -> 原生 palette
    grid-style-update.ts          # 已应用样式的 commit/rollback

packages/ol-extensions/test/grid/  # 单元、精度、布局、生命周期、绘制契约
packages/ol-extensions-plugins/test/  # Grid 注册、配置、事务、交互、导出
examples/grid-webgl/              # 独立 OL 演示及真实 GPU 基准
examples/basic-vue/              # 增加一份可切换的 Grid Runtime 示例，不破坏默认页面
```

若少量 OL frame / 上传调度辅助函数真的完全同语义，可抽取无状态 helper；先让 Grid 独立通过测试。禁止为了复用几行代码重写 Sector 或设计通用继承体系。所有新代码遵守现行 Skill 与 lint，函数按行为拆分而不是为目录数量拆分。

## 3. 原生 API 与数据契约

### 3.1 建议公开 API（目标签名）

```ts
import type { GridResult, GridAggregateOptions, GridCell, GridCellIndex, GridStats } from '@gis-kit/spatial-analysis';
import type { GridWorkerInput, GridWorkerRunOptions } from '@gis-kit/spatial-analysis/worker';
import type OlMap from 'ol/Map.js';
import type { Pixel } from 'ol/pixel.js';

export interface GridLayerOptions {
  readonly visible?: boolean;
  readonly opacity?: number;
  readonly zIndex?: number;
  readonly style?: GridStyle;
  // 只控制绘制，不进入空间分析配置
  readonly render?: GridRenderOptions;
}

export interface GridRenderOptions {
  readonly maxPixelRatio?: number;  // 默认跟随 OL frame.pixelRatio（不设上限）
}

export interface GridStyle {
  readonly fillColor?: string;
  readonly fillOpacity?: number;
  readonly strokeColor?: string;
  readonly strokeOpacity?: number;
  readonly strokeWidth?: number;  // CSS px，允许 0；Runtime UI 继续使用既有验证规则
  readonly legend?: GridLegend | null;
}

export type GridLegend = {
  readonly field: string;          // pointCount 或 GridMetric.id
  readonly noData?: { readonly color?: string };
} & (
  | { readonly type: 'category'; readonly items: readonly GridCategoryRule[] }
  | { readonly type: 'interval'; readonly ranges: readonly GridIntervalRule[] }
);

export interface GridCategoryRule {
  readonly id: string;
  readonly values: readonly number[];
  readonly color?: string;
}
export interface GridIntervalRule {
  readonly id: string;
  readonly min: number;
  readonly max: number;
  readonly includeMax?: boolean;
  readonly color: string;
}

export interface GridPickHit {
  readonly row: number;             // 仅对当前 resultVersion 有效
  readonly cell: GridCell;
  readonly featureKey: string;       // `${resultVersion}/${cell.id}`，仅为不透明键
  readonly properties: Readonly<Record<string, number | string | null>>;
}
export interface GridPickResult {
  readonly version: number;         // 当前已提交渲染版本
  readonly hits: readonly GridPickHit[]; // V1 0 或 1
}
```

`GridWebGLLayer` 的公共方法（非完整类实现；实际 import/export 按仓库格式）：

| 方法 | 语义 |
|---|---|
| `new GridWebGLLayer(options?: GridLayerOptions)` | 创建空层；不发起网络请求、不自动聚合、不要求已挂载地图 |
| `setData(input: GridWorkerInput, options: GridAggregateOptions, run?: GridWorkerRunOptions): Promise<void>` | 使用 SDK Worker 聚合，随后准备/提交渲染数据；Promise 在 CPU+GPU 可用版本提交后完成，不等待浏览器真正绘制 |
| `setResult(result: GridResult, signal?: AbortSignal): Promise<void>` | 直接消费已聚合结果，不调用 Worker、不再次聚合 |
| `setStyle(patch: Partial<GridStyle>, signal?: AbortSignal): Promise<void>` | 更新样式；`legend:null` 清除专题；省略字段保留；显式 undefined（仅允许可选基础样式项）恢复默认 |
| `setLegendFilter(ruleId: string \| undefined): void` | 单一规则筛选；undefined 清除；同步 uniform/状态更新，不重聚合 |
| `getLegendFilter(): string \| undefined` | 当前筛选规则 |
| `getBaseStyle(): Readonly<Omit<GridStyle,'legend'>>` | 已提交且带默认值的基础样式 |
| `getDataStats(): Readonly<GridStats> \| undefined` | 已提交聚合统计；无结果为 undefined，空结果为 cellCount=0 |
| `getGridBounds(): GridResult['bounds'] \| undefined` | 完整非空格范围；有空结果为 null |
| `getMetricFields(): readonly string[]` | pointCount + 全部输出 metric ID，稳定顺序 |
| `getFieldValues(field: string): readonly number[]` | 有效值去重；按需计算，未知字段返回 [] |
| `getFieldObservations(field: string): readonly (number \| null)[] \| undefined` | 每格一条，pointCount/metric 分别处理，NaN -> null；未知字段/尚无数据为 undefined |
| `getCell(index: GridCellIndex): GridCell \| undefined` | `findGridCell` + `readGridCell` |
| `getCellMembers(index: GridCellIndex): Uint32Array \| undefined` | 未启用 CSR、无格返回 undefined；返回副本或明确 readonly view（推荐副本，仅单次显式查询） |
| `pick(map: OlMap, pixel: Pixel): GridPickResult` | 只查询当前已绘制快照；V1 不设 hitTolerance |
| `setHighlight(index: GridCellIndex \| null): void` | 只画单格高亮，清除无效/不可见格 |
| `cancelPending(): void` | 取消正在执行的加载/准备任务，不删除已提交快照 |
| `dispose()` | 继承 OL Disposable，清理所有资源，幂等 |

原生 API 不直接暴露可写的 GPU buffers 或 `GridResult` 内部引用。`setResult` 默认借用结果缓冲区，调用方承诺之后不修改、不 transfer/detach，直到图层替换或销毁；TS readonly 不等于 TypedArray 真不可变。无需无条件复制几百 MB。若调用方不能保证所有权，调用方自行复制。内部不得修改 SDK 结果的数组、排序或成员视图。Worker 结果由图层独占持有；`transferInput:true` 时遵守 SDK 原有输入分离语义，不自动重试或假装取消可以恢复输入。

### 3.2 使用示例：原生地图与预聚合结果

```ts
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import OSM from 'ol/source/OSM.js';
import { fromLonLat } from 'ol/proj.js';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';

const grid = new GridWebGLLayer({
  style: { fillColor: '#2563eb', fillOpacity: 0.75, strokeOpacity: 0 },
});
const map = new Map({
  target: 'map',
  layers: [new TileLayer({ source: new OSM() }), grid],
  view: new View({ center: fromLonLat([108.94, 34.27]), zoom: 13, projection: 'EPSG:3857' }),
});
await grid.setData(
  { kind: 'geojson-url', url: './data/measurements.geojson' },
  {
    grid: { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] },
    metrics: [
      { id: 'meanRsrp', field: 'rsrp', operation: 'avg' },
      { id: 'meanSinr', field: 'sinr', operation: 'avg' },
      { id: 'totalTraffic', field: 'traffic', operation: 'sum' },
    ],
    membership: 'none',
  },
);
await grid.setStyle({
  legend: {
    type: 'interval', field: 'meanRsrp',
    ranges: [
      { id: 'weak', min: -140, max: -105, color: '#dc2626' },
      { id: 'medium', min: -105, max: -90, color: '#f59e0b' },
      { id: 'good', min: -90, max: -40, includeMax: true, color: '#16a34a' },
    ],
    noData: { color: '#9ca3af' },
  },
});
const key = map.on('singleclick', ({ pixel }) => {
  const hit = grid.pick(map, pixel).hits[0];
  grid.setHighlight(hit ? { ix: hit.cell.ix, iy: hit.cell.iy } : null);
  if (hit) console.log(hit.cell, hit.properties);
});
// 示例卸载时 unByKey(key)，map.removeLayer(grid)，grid.dispose()，map.setTarget(undefined)/dispose。
```

若业务已经有 `const result = aggregateGrid(input, options)`，使用 `await grid.setResult(result)`，无需通过 GeoJSON Polygon 中转，也不需要再次聚合。调用方自行保留 result 时遵循只读借用契约。

### 3.3 坐标系、精度和 extent

- V1 原生层与插件统一限制 EPSG:3857 地图及网格（即使 SDK 已支持自定义平面 CRS）。其他 CRS 的 `GridResult` 应在准备前明确拒绝，不暗中变换网格角点或把度当米。
- 输入 `geojson` 按 RFC 7946 经纬度，SDK 内部转 3857；`xy` / `packed-xy` 必须已是 EPSG:3857；URL 走 SDK 规则。原生可接收四种输入，Runtime JSON 只接 URL / Inline GeoJSON。
- `options.extent` 属于分析范围，坐标为 EPSG:3857、半开；它过滤原始点，不裁掉最终格的一部分。OL Layer extent（渲染裁剪）不是同一概念；不要把 `source.extent` 混入分析范围。本期 JSON 不声明额外 source.extent，定位使用实际 result.bounds。
- 网格固定在 CRS、origin、cellSize 对应的世界坐标系，移动/缩放/旋转不重聚合；同一个格号字符串仅在同一 grid spec 下具有空间身份。重复世界不渲染；示例底图/视图限制正常世界范围。EPSG:3857 投影米不是精确地面米；格宽地面近似为 cellSize×cos(latitude)。
- 空结果合法，清空旧几何、旧属性、选择与图例筛选（若新字段仍存在可保留样式）；定位 undefined。格界由 SDK public helper 或经过逐项对照测试的等价端点公式获得。禁止 `Math.trunc`、位运算、Int32 格号截断和 `ix*stride+iy` 不安全整数键。
- 对渲染增加明确的精度边界：3857 有限世界附近的格界，Float32 high/low 拆分后必须能表示且误差相对格宽足够小。建议以每轴重构误差 <= 1e-4×实际边长为准备期目标，并用实际 GPU 高缩放截图检验；不支持的极端格宽/坐标返回 `GRID_RENDER_PRECISION`，绝不静默合并/丢格。不要把这一渲染限制加到 SDK 核心。

### 3.4 外部 GridResult 校验

由 SDK 返回的结果信任其聚合语义，仍校验渲染必要结构；公开 setResult 需拒绝错误输入，不通过调用 aggregateGrid 重建结果。

- 检查 grid.crs、正有限 cellSize、origin、stats 安全整数、C 上限；`ix/iy/pointCounts` 类型及长度相同，C=0 时 bounds=null，C>0 时 bounds 有限且包住所有完整格。
- 检查格号 safe integer、严格 `(iy,ix)` 升序、无重复、每格 pointCount>0；累加 pointCounts 等于 acceptedCount；inputCount 守恒；计算边界有限、严格递增。
- 指标 ID 非空、唯一、非保留 `pointCount`、`__proto__`、`constructor`、`prototype`；最多 16，operations/列类型与长度正确；有限数值或 NaN，count 永远非负整数且等于 validCount；valid+missing+invalid=pointCount。相同字段共享 buffer 合法，不复制。
- CSR 可选：offset 长度 C+1、首 0、尾 acceptedCount、相邻差等于 pointCount、索引均在 inputCount 内；外部结果严格校验成员唯一性（使用受预算限制的位图/字节数组），不重排。空 CSR 也符合规则。
- 分批验证/打包，长循环支持 signal，避免一次性生成所有 GridCell 对象。任何超预算、无效数据、取消都不改变旧快照。

## 4. 数据加载、提交与资源所有权

### 4.1 两条数据入口与一个提交路径

```
setData -> SDK Worker.aggregate -> transferred GridResult -> prepare
setResult -----------------------------------------------> prepare
prepare -> 验证 -> 空间布局 -> 颜色 -> GPU staging -> commit
```

`GridResult` 的产生时不需要 OL Map 或 render frame。GridLayer 创建后立即持有自己的 renderer 与 SDK worker client（Worker 实例由 client 在 aggregate 时才创建）。即使尚未 addLayer/mount，也要能完成 setData，以符合 Core 当前等待工厂完成的模式。若实现延迟 GPU context，必须明确定义 Promise 与失败语义并重新审查；建议沿用 Sector 在 renderer 初始化时创建独立 canvas/context 的做法。

不将源 GeoJSON、SDK GridResult 和全量 cell objects 同时永久保留。不从 Worker 取回原始 feature attributes；成员索引是源行号，不是属性对象。URL 不额外 fetch 一遍来展示原始属性。原生需要重新聚合时由调用者显式提供 input/options。自动恢复上下文只重建渲染资源，不重新下载数据。

### 4.2 状态模型

```ts
// 内部概念模型；不是 Runtime 新状态机
interface CommittedGrid {
  resultVersion: number;   // 仅结果替换递增，featureKey 的组成部分
  renderVersion: number;   // 样式/结果/筛选有效变更时递增
  result: GridResult;
  layout: GridLayout;
  palette: GridPaletteBuffers;
  style: NormalizedGridStyle;
  filter: string | undefined;
  // GPU batch 由 renderer 独占，CPU snapshot 可用于恢复
}
```

一个图层仅有一个未提交异步操作槽，包含 token、AbortController、请求类型、临时数据和 staged GPU owner。

| 当前操作 | 新操作 | 行为 |
|---|---|---|
| 空闲 | setData/setResult | 开始新数据任务 |
| 数据准备中 | setData/setResult | 新数据任务替代旧任务，旧 Promise 拒绝 ABORTED，旧 Worker 真实取消 |
| 数据准备中 | setStyle / setLegendFilter | 拒绝 `GRID_BUSY`，避免新样式绑定错误数据；UI/业务等加载完成再提交 |
| 样式准备中 | setStyle | 原生允许最新样式任务替代旧任务；新 patch 基于最后已提交样式（不继承未提交 patch）；Runtime 已串行管理 |
| 样式准备中 | setData/setResult/setLegendFilter | 拒绝 `GRID_BUSY`，不破坏已应用但尚在 Runtime 补偿边界内的样式 |
| 任意 | cancelPending/dispose/contextlost | 取消临时任务、释放 staged GPU；dispose 进一步释放 committed |

`setHighlight` 是独立瞬态操作，基于已提交结果；数据成功替换时清除，不用旧行号恢复。所有提交前检查 token、signal、context generation、disposed；任务的 finally 只能清理自己的 pending；迟到 Worker/上传结果不能污染新任务。失败不得把旧图层清空。新数据与旧 legend 字段不兼容时拒绝新数据，调用方可先清除专题再换源；不静默把专题变成另一个字段。

状态为 empty/ready 与 pending/error 信息可用内部诊断，不新增 Core LayerStatus。Runtime 创建期间仍等待首个结果；本阶段不引入后台图层发布。错误保留 cause 和 stage（input/aggregate/layout/palette/upload/context/disposed），不得泄露 URL 凭据。复用 SDK `SpatialAnalysisError` 代码（ABORTED/TIMEOUT 等），新增渲染错误可使用独立 `GridRenderError`，不要伪造 SDK 错误类型。

### 4.3 原子提交和取消

1. 校验输入/配置；创建内部 controller，桥接外部 signal，保证清理 listener。聚合时仅取消本任务 SDK client；检查 pre-abort。
2. `await client.aggregate(input, options, { ...run, signal: ownSignal })`，直接消费 result；SDK `timeoutMs` 覆盖聚合任务，原生 staging 也可取消但不冒称同一 SDK 超时覆盖 GPU。Runtime 创建超时可另设整条链路的 deadline（默认 120 秒，配置验证，结束 clear timer），到期 abort+dispose。
3. 按时间片验证、布局、颜色，建议每 4–8ms 或有限行数检查时钟/取消并 yield macrotask；不能用连续 `await Promise.resolve()` 假装释放绘制机会。禁止单次大排序/数组复制被隐藏于 yield 之前；对排序和分组单独测长任务。准备过程不得修改旧快照。
4. stage 新 VAO/VBO/program 或颜色 buffers；上传分段，使用可取消的 task yield，不依赖必须挂载地图才能执行的 RAF；隐藏标签页/测试环境仍可正常完成。所有 partial allocation 均由 staging owner 托管。
5. 在同步、无 await 的 commit 小段切换 renderer batch、CPU result/palette、版本及 highlight；检查 GL 错误与 context 状态在切换前完成。成功后释放旧资源、调用 `changed()`；失败则保留旧版本。GPU 资源删除异常报告清理错误，不把已成功提交说成未提交；同步监听异常不能破坏所有权。
6. `disposeInternal()` 先禁止新任务，再取消、dispose SDK client、解除信号/事件、释放 staged 与 committed GPU/CPU、清除 cache/帧引用，最后 super。context lost 时不再使用无效 GL handles，restore 重新上传 committed CPU layout/palette、保持版本语义并触发 changed；restore 失败报告并允许显式重试/重建，不空转。

## 5. WebGL2 渲染技术方案

### 5.1 方案选择

规则网格没有扇区弧边，不需要 Sector 的 SDF 圆弧或角度计算。使用 `TRIANGLE_STRIP` 四个共享顶点 + 每格一个实例。每格是实际格界，无单独 Feature、无 index triangulation、无全量纹理栅格化。空间分析的稀疏结果只绘制非空格；空白处保持底图。

可比较 OL WebGLVectorLayer 多边形作为小样本正确性或性能对照，但生产路径不将 GridResult 转成大量 OL Geometry。选择独立 WebGL2 canvas 是沿用已经验证的 Sector 集成方式，而不是调用 OL 内部不稳定的 shader 编译 API。OL 版本基线 ~10.11.0。

### 5.2 几何与 GPU buffer

推荐首版布局（先保证高缩放精度与格界一致，压缩格式等实测）：

| Buffer | 每实例内容 | 大小 |
|---|---|---:|
| geometry | `[minXHi,minYHi,maxXHi,maxYHi,minXLo,minYLo,maxXLo,maxYLo]` Float32 | 32 B |
| palette | RGBA8（4B，normalized）+ ruleIndex Uint32（4B，整数 attribute） | 8 B |
| CPU row map | instance→GridResult row，必要时 row→chunk，Uint32 | 4–8 B |
| shared quad | `(0,0),(1,0),(0,1),(1,1)` Float32 | 每批共享 32 B（尽量全 renderer 共用） |

50 万格 geometry 约 16 MB、palette 约 4 MB，静态 GPU 实例数据约 20 MB（十进制），CPU 映射约 2–4 MB；这些不包含 GridResult、质量计数、CSR、临时排序、GL 驱动内存、canvas 和 staging 双缓冲。以 3 个不同字段指标为例：result 基础列 20 B/格 + 每指标 values 8 B + 每不同字段质量计数 12 B，约 40 MB（共享字段减少），CSR 另加 `4×(C+1+A)`。必须测量真实 unique backing buffers，不能重复统计共享 buffer，也不能用这些估算替代 RSS 或浏览器内存。

格界高低位拆分：

```ts
function split(value: number): readonly [number, number] {
  const high = Math.fround(value);
  return [high, Math.fround(value - high)];
}
```

在 CPU Float64 计算每个实际格界（分别取 origin+ix*size、origin+(ix+1)*size）。相邻格共享同一端点公式，避免中心+半径独立舍入产生缝隙。传递 view anchor 的 hi/lo；shader 必须先减 anchor 的 high，再加 low 差；不得先把世界坐标 hi+lo 合并成一个大 Float32。`a_corner` 0/1 分别选择 min/max，保持共享边界的浮点路径一致。

### 5.3 顶点变换与 DPR

示意 GLSL（完整 shader 需单测/浏览器验证，不直接复制 Sector）：

```glsl
#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec2 a_corner;
layout(location=1) in vec4 a_boundsHi;
layout(location=2) in vec4 a_boundsLo;
layout(location=3) in vec4 a_color;
layout(location=4) in uint a_rule;
uniform vec2 u_anchorHi;
uniform vec2 u_anchorLo;
uniform vec2 u_anchorPixel;
uniform mat2 u_worldToPixel;
uniform vec2 u_viewport;
out vec2 v_local;
out vec2 v_offset;
flat out vec4 v_color;
flat out uint v_rule;
void main() {
  vec2 hi = mix(a_boundsHi.xy, a_boundsHi.zw, a_corner);
  vec2 lo = mix(a_boundsLo.xy, a_boundsLo.zw, a_corner);
  v_offset = (hi - u_anchorHi) + (lo - u_anchorLo);
  vec2 pixel = u_anchorPixel + u_worldToPixel * v_offset;
  gl_Position = vec4(2.0 * pixel.x / u_viewport.x - 1.0,
                     1.0 - 2.0 * pixel.y / u_viewport.y, 0.0, 1.0);
  v_local = a_corner;
  v_color = a_color;
  v_rule = a_rule;
}
```

CPU 读取 `FrameState.coordinateToPixelTransform=[a,b,c,d,e,f]`，线性矩阵列主序 `[a,b,c,d]`；anchor 选当前 view center 或视口中心的逆变换坐标，`anchorPixel` 用 Float64 完整仿射计算（优先稳定视口中心求逆）。CSS pixel 坐标统一，NDC Y 反转一次；DPR 只作用于 canvas backing size 与 gl.viewport，不重复乘 transform。clip bounds 相对 anchor 转入 shader，片元裁剪与 CPU pick 使用一致边界；旋转不能只用 resolution 和 center 近似。

Canvas 每帧按需要 resize，CSS width/height=map size；实际 DPR `min(frame.pixelRatio, maxPixelRatio)`（未设上限跟随 OL）。若设备 canvas 限制超出可支持范围，明确报告或按公开配置降低 DPR，不能静默拉伸。`maxPixelRatio` 仅原生可选，不先建设全局 DPR 服务。使用透明 canvas、premultipliedAlpha=true、`gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)`、透明清屏；layer opacity 由 OL layer state 设 canvas CSS opacity，一次且仅一次，fill/stroke opacity 在 shader 内使用。保留 OL Group 有效 opacity、visible、min/max resolution、extent、zIndex。

### 5.4 颜色、描边、筛选

默认建议 `fillColor:'#2563eb', fillOpacity:0.8, strokeColor:'#334155', strokeOpacity:0, strokeWidth:1`。原生 strokeWidth=0 合法，Runtime UI 若目前只接受正宽度则用 strokeOpacity=0 隐藏，不改全局校验。

- 填充完整 quad，邻接格共享精确边界，V1 无网格 gap、圆角或外描边。透明格不绘制填充。
- 描边仅向格内部扩展，不让相邻格透明度叠加；以 CSS px 表示每格内部笔画宽度，共享边视觉宽度为两侧之和。若希望全局单线边界可后续扩展。片元以插值局部坐标/`fwidth` 或同等 CSS 像素距离实现内描边；DPR/旋转正确，禁用 GL lineWidth 依赖。小格投影宽/高 <= `max(3,2*strokeWidth+1)` CSS px 时自动抑制描边，避免远视角整格被描边覆盖；保持填充，不自动隐藏数据。CPU 拾取使用相同抑制条件。边界抗锯齿不应造成连续格缝隙；先实现内部 stroke AA，填充边采用正常 raster coverage。
- filter uniform 使用 uint，0 表示全部；普通规则分配 1..R，未匹配/无数据使用区别于普通规则的保留值（未匹配=0，noData=R+1）。`gl.vertexAttribIPointer` 用于整数 rule attribute，不能转 float 再比较。fragment 在非对应规则时 discard；若需更早剔除可测量后优化。图例点击只改变 uniform/已提交 filter，不遍历全格、不上传 VBO、不重跑 Worker。筛选状态不是持久配置。
- 原始数据的 missing/invalid 质量统计仍保留。网格指标值 NaN（即无有效值）在专题中视为 noData；count=0 是有效值，不能误当 noData。无数据色未配置以及未匹配值使用基础填充色。无色普通类别规则仍有匹配身份，可参与筛选，渲染使用基础色。noData 不可通过现有 legendFilter UI 筛选；不新增默认/未匹配图例项。现有 `visible` 图例属性仅展示兼容，不将其偷偷变为过滤机制，核对现有 GeoJSON 语义。
- 输出 premultiplied RGBA，先将 fillAlpha 与 strokeAlpha 按覆盖关系合成，layer opacity 留 CSS。完全透明的格不能被 pick；仅描边可见时只命中描边区域。筛选隐藏的格不拾取、不高亮。

## 6. 分块、视口裁剪及性能策略

### 6.1 为什么不能直接画 50 万个独立对象

输入点数 N 与非空格数 C 不同。50 万点可能聚为 500 格，也可能产生 50 万格。渲染成本以 C、可见 C、draw call、fragment coverage、DPR 为主，不以原始 N 直接估计。性能报告必须同时给出 N/C/visibleInstances。

### 6.2 V1 分块算法

使用空间排序后的静态批次，建议默认 tileSide=128 格、maxChunkInstances=8192（内部常量，先测量再改，非业务参数）。

1. 遍历 SDK 有序 rows，计算 tileX=floor(ix/128)、tileY=floor(iy/128)，使用安全的 pair key（嵌套 Map 或无碰撞字符串），不对格号做位运算。
2. 使用紧凑 typed row order（例如 `Uint32Array`）以及 tile 计数/offset，避免为每格建立 JS object。根据 tile 的 `(tileY,tileX)` 排序，tile 内保持 SDK row 顺序。禁止改变原始 GridResult 排序。稠密/高基数场景分别测量排序、临时内存，必要时使用更紧凑的排序方法（不能声称 O(N) 整体，SDK 结果整理和布局排序可能为 O(C log C)）。
3. 按空间顺序把连续 tile 的 rows 合并进不超过 8192 的 chunk；大 tile 拆分，小 tile 跨 tile 合并以控制 draw call。使用绝对 high/low 坐标，因此不要求所有 chunk 在狭小局部原点内。chunk 记录真实格界并集（不是 tile 理论 bbox）、实例数量及 CPU row mapping。可先使用贪心容量分块（填满再开新块），最多 ceil(C/8192) 个正常 chunk；必要时为局部裁剪质量用小批次换取更多 draw calls，并用基准证明。勿在极稀疏数据中每个 tile 都创建独立 VAO。
4. 每帧先以 map extent 和 layer clip 做 AABB 剔除；绘制可见 chunk，保留 visibleChunks 标记和当前 renderVersion 的帧。旋转时 AABB 是保守范围，允许额外顶点，不能裁掉视口内格。若 500k 下 chunk 扫描成为瓶颈，再比较轻量 chunk-level spatial index；不需要每格 Flatbush。
5. pan/zoom/rotate/DPR/visibility/filter/opacity 均不重聚合、不重建 geometry buffer。视口只变化 uniform 和可见 chunks。样式只重算颜色及 ruleIndex（必要时），绝不重建格界和 row mapping。高亮最多一个小 quad，单独 draw call/小 buffer。

可见性性能极限：稀疏广域合并后的 chunk bbox 可能很大，zoom 高时会提交很多视口外顶点。先测 `submittedInstances/visibleCells` 及 GPU/CPU 时间，若明显过高才考虑二维层次索引、局部 chunk 容量自适应等。不要在 V1 直接引入四叉树。禁止为保证少 draw call 而在每帧重建可见实例 VBO。

### 6.3 更新成本矩阵

| 操作 | Worker 聚合 | CPU layout | 几何 VBO | Palette VBO | Uniform/状态 |
|---|:---:|:---:|:---:|:---:|:---:|
| 首次 setData / grid size 变更（原生重新 setData） | 是 | 是 | 是 | 是 | 是 |
| setResult | 否 | 是 | 是 | 是 | 是 |
| 字段/规则/颜色变化 | 否 | 否 | 否 | 是 | 是 |
| fillColor 变化且有未匹配/无色规则 | 否 | 否 | 否 | 可重算 | 是 |
| fillOpacity/stroke/opacity | 否 | 否 | 否 | 否 | 是 |
| 筛选/清除筛选 | 否 | 否 | 否 | 否 | 是 |
| pan/zoom/rotate/resize | 否 | 否 | 否 | 否 | 是 |
| 拾取/高亮 | 否 | 否 | 否 | 否 | 小高亮 buffer |
| context restore | 否 | 否 | 重传 | 重传 | 是 |

如果 palette 编译/准备在 50 万格上阻塞明显，先做时间片遍历；条件优化：只针对选中的 metric Float64 列创建临时输入并在颜色 Worker 计算（不要 transfer 图层当前持有的 result，避免共享字段计数 detach）；Worker 版本与同步共用纯匹配函数，测量复制、取消和输出收益后再决定。首版不新增渲染 WorkerPool，不默认使用 OffscreenCanvas。

## 7. 样式、专题图例与指标切换

### 7.1 指标契约

`GridResult.pointCounts` 在渲染层公开为保留字段 `pointCount`，其余字段一律使用 SDK `GridMetric.id`（不是原始 `field`）。例如原数据字段 rsrp 聚合为 meanRsrp、maxRsrp 两列，图例字段应是 `meanRsrp`/`maxRsrp`。不隐式增加原始字段或根据名字判断单位。

```
原始记录 rsrp -90 / -80 / null
        ↓ 空间分析
一格 pointCount=3, meanRsrp=-85, maxRsrp=-80
        ↓ 每格一个观测值
Thematic 分类 / Grid 颜色 / Properties
```

同一个格只参与一次图例统计，不按照 pointCount 加权，也不按可见范围采样。图例生成基于当前整个已提交分析结果（分析 extent 已生效），不随 viewport、图例筛选、透明度改变。count=0 有效；avg/sum/min/max 无有效值为 NaN，读取为 null。

`getFieldObservations('pointCount')` 从 pointCounts 转普通 number[]；其他指标复用 `getGridMetricObservations(result, metricId)`。`getFieldValues` 对有限值去重，不把去重值用于 quantile。只缓存最近请求的一个字段/必要的当前结果 version，避免 16×50 万个 JS 数组永久留存；数据替换和销毁时失效。字段列表、字段值/观测不属于高频 metadata。`getFieldValues` 的高基数候选与 UI 消费成本必须测量；不得为优化静默截断公开 API 结果。若现有 UI 在 50 万高基数候选时卡顿，先记录独立问题，按既有 Thematic 性能收尾方案判断最小修复，不扩张本轮 UI。

### 7.2 规则编译与匹配

`palette.ts` 内部将已经校验的规则编译为只读匹配计划：

- `category`: Map<number, {ruleIndex, rgba}>，支持一个分类多个数值、有限负数和 0；不做字符串转数字；重复值/重复普通规则 ID 拒绝。`-0` 与 0 按 JS 数值相等语义。Core 兼容 legacy `value` 的正规化在插件边界完成。
- `interval`: 对规则按 min 排序，校验有限、min<max、互不重叠（相邻相等且前段 includeMax=true 是重叠，拒绝）；通过二分或对少量规则线性扫描找到唯一匹配，规则 index 不随排序意外变化（建立 rule ID 到 index 映射）。区间 `[min,max)`；只有 `includeMax:true` 包含右端点。
- noData：NaN 匹配独立身份；无 noData 颜色时回退基础色。0 不会被 `if(!value)` 误判。
- unmatched：正常值无规则，使用基础色，ruleIndex=0；不派生一个图例项。缺省 rule color 也可用基础色但保留规则身份。
- CSS color 由 `ol/color.js` 解析、校验有限值、复制后转 RGBA8，不保留共享可写颜色数组。色值 alpha、fillOpacity、strokeOpacity、图层 opacity 分别有清晰职责；避免 double alpha。
- 仅有单符号图例时原生 legend=null，使用 base style；Core 负责默认图例和专题图例互斥激活，原生不维护 legends[] 或 activeLegendId。

建议复用现有 `packages/geojson-style-kit/test/matching-cases.ts` 跨包语义用例，增加 Grid 专属数值样本。无需强制将 Sector/GeoJSON 匹配器迁移至新实现；Thematic 负责统计/生成，Grid 负责每格高性能查色。若希望共享 `compileLegendMatcher`，必须另有基准/跨包证据，本期不扩大依赖。

### 7.3 生成图例示例（独立示例使用真实 SDK）

```ts
import { generateLegendFromValues } from '@gis-kit/thematic';

const observations = grid.getFieldObservations('meanRsrp');
if (observations !== undefined) {
  const generated = generateLegendFromValues(observations, {
    field: 'meanRsrp', role: 'numeric',
    classification: { method: 'equal-interval', classCount: 5 },
    data: { parseNumericStrings: false, emptyStringAsNull: false, invalidValues: [] },
    colors: ['#dc2626', '#f97316', '#eab308', '#84cc16', '#15803d'],
    noData: { color: '#9ca3af', label: '无数据' },
  });
  if (generated.status === 'generated') {
    const { legend } = generated;
    const shared = { field: 'meanRsrp', ...(legend.noData ? { noData: { color: legend.noData.color } } : {}) };
    await grid.setStyle({ legend: legend.type === 'range'
      ? { ...shared, type: 'interval', ranges: legend.items.map((item, index) => ({
          id: `range-${index}`, min: item.min, max: item.max, includeMax: item.includeMax, color: item.color,
        })) }
      : { ...shared, type: 'category', items: legend.items.map((item, index) => {
          if (typeof item.value !== 'number' || !Number.isFinite(item.value)) {
            throw new Error('Expected a finite numeric grid category');
          }
          return { id: `category-${index}`, values: [item.value], color: item.color };
        }) }
    });
  }
}
```

上例只对已知数值列生成图例，并通过类型守卫明确只接受有限 number；不进行隐式数值转换。常量可能返回 enum，空或高基数 category 可能 skipped，UI 不应自动套用不正确的规则。独立示例可以直接生成，但 Runtime 使用现有 LegendEditor 生成草稿、用户保存、`layer.update(expectedVersion)` 提交的现有链路。不要在 Grid Worker 自动生成并修改 Runtime 图例。

### 7.4 筛选与更新语义

`setLegendFilter` 只接受当前普通规则 ID 或 undefined。未知 ID 抛出错误并保持旧状态；noData 不参与筛选；未匹配值在“全部”时正常显示。换字段/类型或换实际规则集合导致当前 rule ID 不存在时清除；同一字段/类型且 ID 仍有效时可保留筛选（与现有 GeoJSON 兼容）。若切换到不同 Core scheme 且恰好复用 ID，插件需传递 scheme identity 或明确清除；不把旧 scheme 的筛选错误套到新 scheme。原生不需要存全部方案，仅内部记录当前 effective legend 的 identity（可选内部 key，公开原生 API 默认按 field/type+rule ID 语义）。筛选不是数据过滤，不改变 stats/成员/observations。

颜色变化需要完整 palette staging，不能逐块原地修改已提交 GPU 造成半屏新色半屏旧色。透明度/描边参数只更新 uniform，不重新计算分类。样式转换和匹配使用 Float64 原值；不要把原始指标转 Float32 后再判断临界值。颜色/规则的 staged buffer 可交错打包；旧 batch 的 VAO 引用在新绑定成功前保留。对于仅 label/title 改变且视觉规则不变，尽量按规范化 palette 内容比较，不启动重着色。

## 8. 拾取、高亮、属性与数据查询

### 8.1 不需要每格空间索引

规则网格和 Sector 不同：同一图层内网格互不重叠，坐标确定格号，SDK 结果已按 `(iy,ix)` 排序。直接调用 `locateGridCell(grid, coordinate)` 得到整数格号，再 `findGridCell(result, cell)` 二分查找，复杂度 O(log C)，不建 50 万 Polygon、不建每格 Flatbush、不用 GPU picking/FBO/readPixels，也不需要 50 万字符串 Map。

拾取伪代码：

```
1. 有有效 committed snapshot 和 drawn frame 吗？map target/mapId/attached state 匹配？
2. 当前层 effective visibility/opacity/inView 正常？WebGL context 有效？
3. 当前帧 renderVersion 与 committed 一致？尺寸、中心、分辨率、rotation 与 map 当前 view 对齐？
4. 像素在 CSS viewport 内？使用已绘制 affine inverse 取得 Float64 world x/y。
5. clip / grid bounds 检查；调用 SDK locateGridCell -> findGridCell。
6. row 属于已绘制 chunk？筛选条件成立？fill 或实际 stroke 在该位置可见？
7. readGridCell(result,row)，只为命中格构造返回对象；否则 hits=[]。
```

逆变换按 Sector `picking.ts` 公式，det=ad-bc；det 非有限或 0 时返回空。不得把 devicePixelRatio 乘进 CSS 事件 pixel。首版精确点命中，不做邻格 tolerance 搜索；共享格边按 SDK 半开区间决定数学归属，即左/下包含、右/上进入下一格，空格/格界外返回空。GPU 边界亚像素 coverage 与数学边界极少数差异允许记录，不能造成明显错格。若一个像素覆盖多个极小网格，V1 不返回所有覆盖格，只取该 CSS 坐标对应的网格；需要更细数据时放大地图。多图层重叠由 Runtime FeaturePicker 处理。

帧记录只在 render 完成后发布，数据/样式/筛选提交、unrender、resize/context loss、dispose 失效；不要用上一次画面的变换去拾取新结果。地图平移中收到过时帧就返回空（等待下一帧后可点击）。比较 view state 时使用稳定数值或合理精度，不用引用相等作为唯一依据；真实浏览器需验证动画后没有永久不可拾取。

### 8.2 ID 和 featureKey

- `cell.id` 沿用 SDK `${ix}:${iy}`，只在同一格网规格内具有空间意义。
- `resultVersion` 在每次 setData/setResult 成功提交时递增，即使输入结果恰好相同；`renderVersion` 还随样式/筛选变化。行号仅是本次结果的偏移，不能持久化为业务 ID。
- Runtime 返回 `id=cell.id`、`featureKey` 为包含 resultVersion 和格号的不透明键，`geometryType:'Polygon'`，title 可为 `网格 ${cell.id}`。按精确可解析格式验证 safe integer、版本一致、重新定位仍有该格；不能只 `Number(string)` 而接受非规范输入。样式更新不改变 resultVersion，合法选择可保留。
- 数据重建后清空旧选择/高亮，禁止因为相同 id 在另一 grid size 下错误恢复；Runtime V1 通过 remove/add 切换数据，自然使用新的 layer instance。`canSelectFeature` 检查匹配 layer、当前 resultVersion、格存在、筛选和可见样式；对 programmatic selection 无 featureKey 的情况明确只按当前 `id` 解析并验证，不复用旧 properties；若不能安全刷新旧引用，拒绝缺少 featureKey 的选择并在 README 说明构造方式。Core 已有选择再验证机制，优先使用，不新增全局 SelectionManager。

### 8.3 属性与成员

原生 `GridPickHit.cell` 含格号、bounds、pointCount、全部 metrics 及每指标质量计数。Runtime `properties` 只提供扁平 `pointCount` 与各 metric.id 的 `number|null`，以便现有 Properties 面板直接显示，避免与可能叫 `ix`/`bounds` 的合法指标 ID 冲突。格号在候选 title/id，边界和质量计数仍可由原生 API 获取；未来需要详情时单独设计扩展属性 UI。不默认将 raw member IDs/CSR 或几百条原始记录塞入 Snapshot/选择对象。

`getCellMembers` 仅在 aggregation `membership:'indices'` 开启后可用。索引是原始输入行号，源数据由调用方保管；URL Worker 只返回聚合结果，原始属性不可直接查询。示例需清楚区分“格子里的点数量”和“可查看源记录的数量”，不承诺未实现的下钻功能。

### 8.4 高亮

renderer 保留单个 highlight quad，使用固定醒目描边（建议 #fbbf24、2 CSS px），不改变基础颜色，不更新整层 VBO；无独立 OL VectorLayer，避免重复拾取。高亮同样遵循 extent clip 与图层 opacity，不绘制已经筛掉或完全透明的格。`setHighlight(null)` 清除；新结果提交、无效选择、图层销毁清理。

`Grid Runtime Plugin` 订阅现有 `app.interactions.onSelect`，仅响应本 layerId 且 source 缺省或为 layer 的选择；其他选择清除本层高亮。避免循环触发 selection/changed。应用只注册一次 map click：Runtime 内通过 Capability `identify` 使用现有 `feature-hit-bridge`，原生示例才自行注册单击监听。

## 9. Runtime Plugin 设计

### 9.1 安装 API 与兼容性

继续使用现有 `@gis-kit/ol-extensions-plugins`，新增 `createGridWebGLPlugin(options?: GridPluginOptions)` 与 `GridLayerConfig`/`GridSourceConfig` 导出。

```ts
export interface GridPluginOptions {
  readonly loadTimeoutMs?: number; // 默认 120000，正整数，<= 2^31-1
}
// 现有 OLExtensionsPluginOptions 增加：
export interface OLExtensionsPluginOptions {
  readonly sector?: false | SectorPluginOptions;
  readonly grid?: false | GridPluginOptions;
}
```

`createOLExtensionsPlugin()` 默认注册 Sector 和 Grid（不创建图层或 Worker），支持 `{grid:false}` 或 `{sector:false}`。独立 Grid 插件名 `grid-webgl-runtime`，依赖 `['openlayers-adapter']`，注册类型 `grid-webgl`。保持 Sector 插件名、依赖及行为不变；重复注册相同类型沿用 Core 当前重复错误/回滚逻辑，不静默覆盖。不要要求两种安装方式同时安装同一类型。

```ts
app.use(createOLAdapter())
   .use(createOLExtensionsPlugin())
   .use(createVueUI());
await app.init(appConfig);
// 也可以只 use(createGridWebGLPlugin())
```

### 9.2 appConfig.json 推荐形态（完整图层片段）

```json
{
  "id": "rsrp-grid",
  "type": "grid-webgl",
  "title": "RSRP 网格统计",
  "visible": true,
  "zIndex": 35,
  "source": {
    "type": "url",
    "url": "./data/measurements.geojson"
  },
  "options": {
    "opacity": 0.9,
    "grid": {
      "crs": "EPSG:3857",
      "cellSize": 100,
      "origin": [0, 0]
    },
    "metrics": [
      { "id": "meanRsrp", "field": "rsrp", "operation": "avg" },
      { "id": "maxRsrp", "field": "rsrp", "operation": "max" },
      { "id": "meanSinr", "field": "sinr", "operation": "avg" },
      { "id": "totalTraffic", "field": "traffic", "operation": "sum" }
    ],
    "membership": "none",
    "invalidPointPolicy": "skip"
  },
  "style": {
    "fillColor": "#2563eb",
    "fillOpacity": 0.8,
    "strokeColor": "#334155",
    "strokeOpacity": 0,
    "strokeWidth": 1
  },
  "legends": [
    {
      "id": "rsrp",
      "title": "平均 RSRP (dBm)",
      "type": "interval",
      "field": "meanRsrp",
      "ranges": [
        { "id": "weak", "min": -140, "max": -105, "label": "较弱", "color": "#dc2626" },
        { "id": "mid", "min": -105, "max": -90, "label": "一般", "color": "#f59e0b" },
        { "id": "good", "min": -90, "max": -40, "includeMax": true, "label": "较好", "color": "#16a34a" }
      ],
      "noData": { "id": "missing", "label": "无数据", "color": "#9ca3af" }
    },
    {
      "id": "density",
      "title": "采样点数",
      "type": "interval",
      "field": "pointCount",
      "ranges": [
        { "id": "low", "min": 1, "max": 10, "color": "#dbeafe" },
        { "id": "high", "min": 10, "max": 1000001, "color": "#1d4ed8" }
      ]
    }
  ],
  "activeLegendId": "rsrp",
  "defaultLegendId": null
}
```

颜色和阈值仅为示例，不代表通信行业统一标准。超出阈值范围的有限值按基础样式呈现。切换 `activeLegendId:'density'` 只重着色，不改变聚合结果；未来新增 metric 才需要重新聚合。JSON 允许旧式单 `legend` 作为 Core 已有输入形态，但不可与 `legends/activeLegendId/defaultLegendId` 混用。

### 9.3 严格配置校验

原生 SDK 的 `GridAggregateOptions` 是聚合语义权威。Runtime JSON 不接 `GridResult`（TypedArray 不是 JSON）、packed buffer、函数、Worker、原始 OL 对象。source 只接受 `{type:'url',url}` 或 `{type:'inline',data:<FeatureCollection>}`；inline 不要丢弃原 GeoJSON 的非空 crs 声明后再验证。URL 按 SDK HTTP(S) 规则与 document.baseURI 解析；配置预检不要联网。运行时 CORS、404、无效 JSON 交给 SDK/工厂失败传播。

options 白名单：`opacity, grid, metrics, extent, invalidPointPolicy, membership, limits`；grid 必填，crs 必须 EPSG:3857，cellSize 正有限，origin 默认 [0,0]；extent 为 3857 半开范围；limits 只支持 SDK 公共 `maxPoints/maxCells`。严格检查 JSON 类型、未知字段、指标 ID、重复/保留名、operation、输入根类型；不复制实际聚合、浮点投影或列内存预算算法。SDK 仍在 aggregate 阶段权威验证，不从私有 `compileGridPlan` 导入；若需要共享纯配置校验入口，作为最小 SDK public API 增量单独审查，默认不做。style 仅支持五个 fill/stroke 属性，未知 lineDash、pointRadius、lineCap 拒绝并指出路径；不声称 UI 支持这些未实现属性。legend field 必须为 pointCount/已配置 metric ID，数值分类严格、区间严格、CSS 色合法；continuous/image 不支持，默认单符号按 Core 规范通过。对于非激活方案，按 Core 实际 normalize 可见范围检查；至少在激活该方案时必须完整校验并原子拒绝，不能仅校验首次激活后忽略后续变更。

错误使用 `GISRuntimeError` 现有 CONFIG_INVALID / layer:normalize 及 path 语义（参考 Sector）；不在 error 中输出全量数据、凭据 URL、堆数组。创建中投影不同则拒绝，防止地图渲染时才抛出错误。独立原生遇到错误 frame projection 清空/停止绘制并去重报告（不能每帧抛异常刷屏）。

### 9.4 创建工厂与资源归属

```
registerLayerType('grid-webgl', definition, pluginScope)
  normalize(config) -> JSON 校验
  create(context, config, creation?)
    -> useOLMap(app)，检查 3857
    -> new GridWebGLLayer(style)
    -> creation.resources.add(idempotentDispose)（兼容旧工厂缺省 creation 时用 pluginScope）
    -> await layer.setData(mappedInput, aggregateOptions, {signal, timeoutMs})
    -> 建立 selection 订阅、capabilities
    -> createOLLayerHandle(context, layer, {...config, options:{opacity}}, { ... })
    -> 成功返 Handle，解除临时资源托管，交由 Core
```

Core 负责 attach/remove/map ordering；插件不自行 `map.addLayer` 或 `map.removeLayer`。创建失败/取消在返回 Handle 前释放 Grid client、canvas、renderer、订阅。使用创建 context signal 驱动实际 Worker terminate 与 staging cancel；兼容旧工厂时确保临时资源可清理。创建 deadline 必须覆盖 Worker+GPU preparation，用单 controller 和 finally 清理，不重复嵌套多个失控 Promise.race。资源转交及幂等 `dispose` 参考 Sector 已验证模式；错误聚合保留 cleanup cause。

过滤传给 `createOLLayerHandle` 的初始 options 仅 opacity，避免 OL 通用校验拒绝 grid/metrics。Core 保存原完整 normalized config，后续 `configExport.projectOptions` 只合并 opacity，保证场景导出保留 grid/metrics。禁止允许 `layer.update({options:{grid:...}})` 表面成功但不重新聚合；明确拒绝并保持版本/画面不变。图层 source/grid 的修改在 V1 通过新的 LayerConfig 重建；不自动重建整棵应用。

### 9.5 Capability 映射（直接复用现有类型）

| capability | 实现 |
|---|---|
| `styling.getStyle` | 已提交基础样式（Runtime adapter 缓存 commit 后值） |
| `styling.editable` | true |
| `styling.getStyleDescriptor` | `{symbol:'fill', editableProperties:['fillColor','fillOpacity','strokeColor','strokeOpacity','strokeWidth']}` |
| `styling.thematic` | `['category','interval']` |
| `attributes.getFields` | `pointCount` + 所有指标 ID，type:number；固定字段描述 |
| `attributes.getFieldValues` | 有限去重值，不作统计观测替代 |
| `attributes.getFieldObservations` | 每格一个值，NaN -> null，原始输入质量计数不混入 |
| `feature.identify` | `layer.pick(map,pixel)`，signal/projection 校验，返回最多一个 hit |
| `feature.canSelectFeature` | 结果版本、合法格号、当前筛选/可见样式 |
| `legend.resolveLegend` | 单符号 color 随基础 fillColor，专题规则原样呈现 |
| `legend.supportsLegendFilter` / `getLegendFilter` / `setLegendFilter` | 当前有普通数值规则时启用；同步 uniform 过滤 |
| `location.getDataLocation` | 实际 result.bounds + projection:'EPSG:3857'，空为 undefined |
| `opacity` | createOLLayerHandle 自动提供 |
| `temporal` | 不提供 |

`getMetadata` 可补 `styleGeometry:'area'` 兼容旧 UI，仅追加小型 stats（cellCount/acceptedCount 等按需），不能返回 columns、完整字段数组或每次遍历 C。利用现有 `LayerStyleDescriptor.symbol='fill'`，不在 `ui-vue` 新增 `if(layer.type === 'grid-webgl')`。UI 不需要新的 GridSwatch、属性面板或 LegendPanel。

### 9.6 样式事务、补偿及重入

按照 `sector-style-update.ts` + `create-layer-handle.ts` 现有契约实现 `applyStyleAsync(patch, signal)`：

1. 保存 adapter 当前已提交 base/style inputs、palette、有效 scheme identity、filter；根据 patch 生成 next。Core style 是完整 style 语义，不是原生 merge patch；缺省项需要恢复默认。`legend===undefined` 保留，`null` 清除。比较规范化后的视觉规则，若仅 UI title/label 变化，不重新算色。
2. `await layer.setStyle(delta, signal)`，成功得到下一样式；原生已经原子切换 GPU/CPU palette。同步公共 OL 写入由 Handle 完成。
3. 返回 `{commit(){...}, async rollback(){...}}`。commit 只发布 adapter 新缓存；rollback 恢复旧完整原生 style/legend/filter（原来筛选有效才恢复），再由 Handle 维护其他公共属性补偿。失败不得偷偷改 Core 状态。不要在 applyStyleAsync 中调用 `layer.update` 或更新 Runtime legend，避免递归。
4. 严格测试异步 style 成功但公共 opacity/zIndex/title 写入抛错、取消发生于 await 边界、图层 remove/dispose、版本冲突、filter 清除后 rollback、context loss。若现有公共 Handle 在取消窗口没有执行 rollback（例如 apply 已完成后 `signal.throwIfAborted`），首先区分即将销毁的层与仍存活层；必要的最小共享修复需故障注入证明并审批，不另造 Handle 事务层。
5. Core 正在异步更新时已有忙状态检查，插件不得通过外部原生操作绕开。Grid 原生 API 对 style/data/filter 并发的规则见 4.2；插件不把实例返回业务任意修改。选择和 UI 通知在 Runtime 成功提交后走现有服务。临时 GPU 回滚阶段可见画面要尽量短；强保证是失败后恢复已提交逻辑和画面，若 GL context 丢失无法恢复则必须报告并由 restore 处理，不假报成功。

### 9.7 配置导出、Workspace 与限制

复用 `app.exportScene()` / `layers.exportConfig()`：默认 `dataPolicy:'reference'` 保留声明源和原 options（包括完整 grid/metrics/extent/membership），动态样式、激活图例、opacity、visible、zIndex 使用已提交值。相对 URL 按 Core `baseUrl` 现有规则解析。原生结果、CSR、GPU 资源、筛选/highlight 不入 JSON。`inline-live` 对 Grid 不提供（SDK Worker 没有原始源内容；即便 source 原来 inline，也不谎称支持当前 live 数据）；遵守 Core `inline-source-unavailable` 明确诊断。无需修改 workspace-persistence 或 scene-export。

验收 round trip：导出包含 Grid 和 Sector 的应用，重新创建/挂载，确认 grid size/origin/metrics、实际格数、颜色、图例、显隐/透明度和排序一致，URL 可移植；失败导入保留旧工作区。无需序列化 50 万格的派生结果。运行时场景新增层在 `runtime-scene` 模式下由现有配置导出捕获；默认 initial-config-only 保持原语义。

## 10. Demo 与业务验收场景

### 10.1 独立 `examples/grid-webgl`

使用当前 repo `examples/sector-webgl` 作为工程模板，而不是复制扇区实现。提供 `index.html`、`benchmark.html`、Vite 配置、TypeScript、package.json、README、固定种子 fixture 生成脚本与浏览器 runner。使用 OL 10.11.0、`@gis-kit/ol-extensions`、`@gis-kit/spatial-analysis`、`@gis-kit/thematic` workspace 依赖（实际直接引用才声明）。不要新增 UI 框架或外部 API Key。

演示页面目标：

- 底图 OSM 可选；无网络也能用本地透明背景和 fixture 验证（生产基准关闭网络底图）。
- 支持 URL 本地 fixture、预聚合结果两条路径，选择 1 万/10 万/50 万数据规模、网格边长 25/50/100/200 投影米（重聚合显式按钮，不随 zoom 自动变）。
- 指标：pointCount、meanRsrp、meanSinr、totalTraffic 等；支持等距/分位数生成图例、手动固定区间、单色、noData、筛选。切换指标只改 palette，不调用聚合 Worker。
- 填充颜色/透明度、描边开关/颜色/宽度、图层 opacity；DPR 1/2 或自然 DPR 选项；地图 pan/zoom/rotate。
- 单击显示当前格的 id、完整范围、pointCount、指标值、valid/missing/invalid 质量计数；可选成员索引示例展示行号（不是原始属性）。支持清除高亮。
- 性能状态显示输入 N、格数 C、Worker fetch/parse/compute、布局/颜色/上传/首次 draw、当前 draw calls、submitted instances、CPU frame time；不将 RAF 帧率当成精确 GPU 时间。
- 加载中可取消，失败保留旧图层，提供重新执行。真实释放 WebGL context、Worker、事件和资源。

### 10.2 Runtime 示例

在 basic-vue 增加一份小型 Grid appConfig 或显式查询参数/入口选择，不默认把 50 万数据加载进现有示例，不让旧 Sector demo 因默认集合注册 Grid 而回归。通过 `createOLExtensionsPlugin()` 创建 Grid，验证原有 LayerManager、LegendPanel（编辑和筛选）、样式设置、定位、Properties、FeaturePicker（Grid 与 Sector/GeoJSON 重叠）、工作区导入导出及刷新。无需新增业务级 GridPlugin 手写代码。

### 10.3 视觉验收（生产浏览器）

| 场景 | 期望 |
|---|---|
| 小样本 2×2 四格不同颜色、缺一个格 | 位置正确、空格透底、无格缝、色值正确 |
| 负坐标与跨原点 | 左右/上下关系正确，不截断负格号 |
| 西安/高纬度及 3857 大坐标，小格高 zoom | 与 SDK 格界/OL 参考 polygon 对齐，无明显抖动/错位 |
| 旋转 0/30/90/135°、DPR1/2、resize | 画面与拾取对齐，描边以 CSS px 为准 |
| 连续相邻透明格 | 无重叠暗线，无重复 alpha；小格描边自动抑制 |
| 只描边、透明、clip、Group opacity/visibility | 画面和命中符合契约 |
| 图例筛选、切换字段、清空、重置 | 颜色正确、stats 不变，失效选择清除 |
| context lost/restore（WEBGL_lose_context 可用时） | 恢复当前 committed 画面，无二次网络下载 |

使用本地 fixture 和可靠像素采样（允许抗锯齿/颜色容差），不要只看页面截图就判定算法正确。必要时用少量 SDK `getGridCellBounds` 生成 OL Polygon 参考层，仅用于测试对齐，不进入产品渲染路径。

## 11. 性能方案和基准测试

### 11.1 口径

现有 `spatial-analysis` 性能基准已验证聚合；本轮不能把聚合速度当作 WebGL 渲染速度。分别记录 N（原始点）、A（接受点）、C（非空格）、visible C、submittedInstances、drawCalls、每个 buffer 字节、数据分布、metric 数量、DPR、viewport、zoom、GPU/浏览器版本及 driver renderer（如浏览器允许）。对已有 SDK 用相同 fixture/配置做单独聚合基线，不在新图层中重复优化算法。

| 阶段 | 测量 |
|---|---|
| 聚合 | SDK timings.totalMs/postMessageMs/fetchAndParseMs/computeMs；URL/clone/transfer 区分 |
| CPU 准备 | result 验证、layout 排序/分桶、geometry pack、palette 编译/着色，时间片总耗时和最大单片 |
| GPU 准备 | VBO/VAO/program staging CPU 时间、分片上传、buffer bytes；驱动异步耗时单列 |
| 首屏 | 请求至 commit、commit 至首个成功绘制、用户端到端时间 |
| 稳态 | 连续 pan/zoom/rotate 记录 RAF interval P50/P95/P99、CPU render P95、drawCalls、submittedInstances |
| GPU | 若 `EXT_disjoint_timer_query_webgl2` 可用，异步轮询结果，丢弃 disjoint；不可用明确 N/A，不用 gl.finish 每帧污染数据 |
| 交互 | field switch、filter、highlight、pick 的 CPU、时间至可见变化；无重聚合/无几何上传的计数证据 |
| 内存/资源 | unique CPU/GPU buffer bytes、可用进程 RSS/heap（标注口径）、staging 峰值、重复创建/销毁活动对象数 |

增加只读 benchmark probe（沿用 sector example probe 方式或测试注入），不是永久高频 Runtime metadata。不要 monkey patch 浏览器全局影响生产；测试 instrumentation 与正常 API 分离。记录每个 draw call 与 upload 的实际调用次数，不能根据理论估计冒充实测。

### 11.2 必测数据集

使用固定种子，优先复用 spatial-analysis/test fixture 生成逻辑或通过稳定公开测试 fixture（避免跨包生产依赖 test 私有文件）；不提交几十 MB 生成数据，脚本动态生成、本地服务，gitignore。每种规模至少三种分布：

| 数据分布 | N=1万 | N=10万 | N=50万 | 目的 |
|---|---|---|---|---|
| uniform（城市均匀分布） | 必测 | 必测 | 必测 | 常规分桶/渲染 |
| clustered（热点密集） | 必测 | 必测 | 必测 | 大 N 小 C，证明 GPU 与原始点数量解耦 |
| unique（每点一格） | 必测 | 必测 | 必测 | 最大实例数量、颜色/排序/内存 |
| wide-sparse（广域稀疏） | 可选 | 必测 | 必测 | 防止 chunk 爆炸、过多视口外提交 |

fixture 选取 3 个指标（不同字段或明确共享字段），包含 0、负数、null、非法字符串、边界点。unique 必须通过实际 C==N 校验，不能假设生成器没有浮点跨格。wide-sparse 记录 bbox 与真实密度，确保 pan/zoom 访问不同区域。验证 100 万为 SDK 默认上限的可选压力测试，不是本期硬门槛。

基准分两层：

- **渲染隔离**：通过真实 SDK 预聚合后 `setResult`，只测 layout/renderer，不把网络/Worker 算法时间混进去；记录预聚合时间但不重复计入 render budget。比较同步 precomputed 与 `setData` 的最终画面和指标等价。
- **端到端**：实际生产构建从本地 1/10/50 万 URL 输入执行 SDK Worker + Grid layer。对 50 万 unique 额外测试 clone/packed transfer；不要复用已 detached buffer。真实取消和后续新任务恢复必须通过。
- **渲染矩阵**：默认固定 viewport 1280×720 CSS px、DPR1/2，至少全域、城区、近景三类 zoom/覆盖；每个主要场景 warm-up ≥30 帧，稳态采样 ≥120 帧，重复 ≥3 次；初始化/颜色更新每个重点组合 warm-up 1 次、测量 ≥5 次，记录每个样本和统计方法。避免用平均 FPS 掩盖长尾。软件 GPU/虚拟机必须注明，与真实 GPU 不混算。
- 关闭开发工具高频日志、网络底图、其他后台负载，使用相同生产构建与硬件进行 A/B。运行在 GPU 不可用环境时，不伪造 GPU 结果：正确性/构建可验证，真实 GPU 门禁保留 blocked/partial。

### 11.3 建议工程预算（不是实测）

以下为本次设计的首轮目标，固定同一测试环境判断；平台差异不能静默豁免。若未达标先定位实际瓶颈，按任务范围优化；仍未达则记录预算差距及申请变更，不把报告改成“通过”。

| 指标 | 建议目标 |
|---|---|
| geometry/palette GPU 实例字节 | 不超过约 40 B/格（未含共享 quad 和驱动） |
| 50 万 unique 全域 draw call | 首版容量 8192 时 <=62 个基础批次，另 +1 高亮；若主动为裁剪拆分，需实测解释 |
| 50 万格 geometry/颜色准备及上传至 commit | P50 <=1500ms（不含聚合/网络），P95 <=2500ms |
| 50 万格字段/颜色切换 | P50 <=700ms，P95 <=1200ms；不调用 aggregate、不重建 geometry |
| 筛选、统一透明度或描边参数 CPU 操作 | P95 <=2ms；不重新聚合/上传实例 buffers |
| 单格 pick CPU | P95 <=1ms（不含外层 Runtime/DOM），查询复杂度 O(log C) |
| 主线程准备长任务 | 目标无单次 >50ms 的应用自有循环；分片建议 4–8ms，排序/GL 驱动长任务单列 |
| 50 万格稳态 pan/zoom（DPR1） | RAF P95 <=20ms、CPU render P95 <=4ms，视角/可见格数必须记录 |
| 50 万格稳态 pan/zoom（DPR2） | RAF P95 <=33ms 为参考，若极端 GPU fill-rate 压力可在示例显式比较 maxPixelRatio=1，不静默降低质量 |
| 取消聚合/准备 | 正确终止 Worker/临时资源，目标 UI 可观察拒绝 <=100ms（不含无法抢占的当前 JS/GL 调用） |
| 重复创建/删除 ≥20 轮 | 活动 Worker、VAO/VBO、监听、timer 回归基线；不要求 GC 后 RSS 精确相同 |

50 万点不等于 50 万格，必须标明上述以 C=50 万的最坏实例规模为主。FPS 与具体屏幕覆盖、硬件、DPR 有关；不向用户承诺跨设备固定 60FPS。通过正确性测试再做性能，不能用隐藏/漏绘格、降低默认 DPR、丢指标或近似边界来刷预算。

### 11.4 输出格式

生成 JSONL 原始数据和 Markdown 报告（随 workflow evidence 存放），至少包含 `commit, scenario, seed, inputCount, cellCount, metrics, membership, backend, browser, gpu, dpr, width, height, zoom, iterations, timings, visibleChunks, drawCalls, submittedInstances, bytes, status, checksum`。CPU/GPU 时间不可混用；无可测 API 用 null + reason。使用点数守恒/固定 checksum、抽样格与参考颜色校验，避免无效快路径。

性能结果要区分预聚合渲染、URL 端到端、颜色更新、filter、视口切换；保留失败样本、测试环境和实际命令，不只输出一个“耗时 100ms”。

## 12. 测试计划（必须可复现）

| ID | 类型 | 关键用例 |
|---|---|---|
| TC-01 | 单元 | 原生样式/颜色、默认恢复、非法字段、数值分类、区间 includeMax、相邻重叠、noData/0/未匹配/无色规则 |
| TC-02 | 单元 | GridResult 类型/长度/排序/重复/计数/NaN/bounds/CSR 校验，外部错误数据保持旧快照，SDK result 原数组未修改 |
| TC-03 | 单元 | 高低位分解、负格号、tile 分块、每格恰好一实例、真实 bbox、行号映射，500k unique/稀疏 chunk 数；Float64 精度对照 |
| TC-04 | 单元 | CSS pixel↔world 逆变换、旋转、边界、clip、空格、过滤、透明及仅描边；`locateGridCell`/`findGridCell` 真实调用 |
| TC-05 | 单元/故障注入 | 结果加载 A/B latest wins、AbortSignal、超时、Worker 失败、setResult 不启动 Worker、取消后的下一任务成功；transfer detach 语义 |
| TC-06 | 单元/故障注入 | 上传途中取消、stage 失败、旧 GPU/CPU 状态保留、样式仅改 palette、uniform-only 不上传、pending cleanup 幂等 |
| TC-07 | 浏览器 | 真 WebGL2 四格颜色、透明合成、空格、高缩放、旋转/DPR、相邻边无缝、地图 resize、layer extent、Group opacity/可见性 |
| TC-08 | 浏览器 | 真 Worker 生产 URL/inline/packed 输入、取消时 Worker 真实结束、失败后可继续；生产 dist 相对 base 路径 Worker chunk 加载 |
| TC-09 | 浏览器 | context loss/restore、重复 add/remove/dispose、stale frame 不可拾取、单格 highlight、资源数量回归 |
| TC-10 | 插件 | 默认/独立/opt-out 注册，依赖排序、重复注册错误，合法/非法 JSON、路径诊断、source 预检不联网、非 3857 拒绝 |
| TC-11 | 插件 | 创建 signal 取消，失败释放临时资源，Handle 成功转移，初始化失败不留 layer/worker；Sector 既有测试不回归 |
| TC-12 | 插件 | 现有 `LayerUpdate` 事务：base/legend 变化、默认图例同步、旧 style/filter rollback、错误 option/version conflict、初始 Reset |
| TC-13 | 插件 | `getFields/getFieldValues/getFieldObservations`（每格一观测），定位空/非空格，Selection featureKey 防陈旧，跨层 FeaturePicker |
| TC-14 | 集成 | reference export/import/scene round-trip，完整 grid options，透明度变更保留 options，inline-live 明确失败，运行时模式和旧工作区兼容 |
| TC-15 | 性能 | §11 的 1/10/50 万矩阵、原始 JSONL、对照样本、资源检测及性能报告 |

测试必须使用真实 SDK fixture/oracle 的正确输出作为基础，不能全部 mock aggregation。Node/jsdom 可 mock WebGL 调用验证资源与数据流，但不能据此认定 shader 正确或 GPU 性能达标。真实 browser production preview 至少覆盖 TC-07/08/09/跨层 UI。增加跨包匹配用例时遵循已有测试规范；禁止删除失败测试或提高 timeout 来掩盖死锁。

## 13. 工程集成与质量要求

基线工作区使用 pnpm 12.14.0、TS NodeNext、Vite 8、OL 10.11，具体运行版本读取实际 package.json。复用 `pnpm-workspace.yaml` 的 packages/*、examples/*，不用手工添加 package glob。已有 root tsconfig 引用 spatial-analysis；补 ol-extensions 的直接 project reference，插件/示例按真实依赖声明。根 Vitest 已有 spatial-analysis 别名，使用公开入口；如果 `/worker` subpath 的测试 alias 匹配顺序有问题，最小修正并验证真实 dist，不能只让 alias 测试通过。

需要验证：

- `ol-extensions` dist/index.js 与 .d.ts 正确导出新类和类型，SDK `/worker` 的静态 `new Worker(new URL(...,import.meta.url),{type:'module'})` 在最终 Vite build 中产生真实可加载 chunk；不要引用 dev-only `src/` 或绝对本机路径。
- 新示例遵守工作区拓扑构建，Vite build/preview 后真实浏览器验证（含非根 base）；无需新增 webpack 配置或重写全仓 bundler。
- 不增加无关依赖；优先原生 TypedArray/Map、GL API、已有 OL。新依赖需论证收益与体积，审批后再引入。
- ESLint 现有仓库质量配置复杂度20、深度4、函数有效行100、参数5；`.workflow/project-profile.md` 及当前 workflow 对新增代码更严格（10/3/50/4）。实施时核对最新规则，遵守更严格要求；不改基线、不放宽规则、不将大量代码标记 eslint-disable、不使用 any 掩盖类型。
- 当前 Phase 2 partial 的 lint/format blocker 不能被本轮自动忽略；启动时重跑实际基线、区分新增与历史失败。不要修改只读 Skill。若根组合检查被原有错误阻断，仍单独执行 lint 受影响范围、quality、format、typecheck/test/build，并保留真实结果；最终按现有门禁规则标记 partial/blocked，除非用户授权且规则允许明确处理。

建议命令（以实际 package scripts 为准）：

```bash
git status --short
git rev-parse HEAD
git diff --check
pnpm --filter @gis-kit/spatial-analysis build
pnpm --filter @gis-kit/ol-extensions build
pnpm exec vitest run packages/ol-extensions/test packages/ol-extensions-plugins/test
pnpm --filter @gis-kit/example-grid-webgl... build
# 新示例需提供 verify / benchmark scripts，真实生产预览而非仅 dev
pnpm --filter @gis-kit/example-grid-webgl verify
pnpm --filter @gis-kit/example-grid-webgl benchmark
pnpm check
# 若组合 check 被已知基线阻断，按 workflow 要求单独保留真实各项结果
pnpm lint:quality:check
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

Node/Chromium 运行脚本按平台支持 Windows（用户主环境），可沿用 `examples/spatial-analysis/test/browser-runner.mjs` 的 CHROME_PATH/--chrome 机制，不假定 Linux 命令可用。测试服务仅本地回环，运行结束退出所有子进程，不需要线上部署。生成 fixture 存临时目录、禁止提交大文件。工作流不擅自提交、推送、发布 npm。

## 14. Codex 任务计划与依赖

使用仓库现有 `.agents/skills/frontend-dev-workflow-v2.2/SKILL.md` 或项目最新生效版本。新图层跨包、公共契约和复杂性能，建议 Full。按工作流先确认需求/设计/计划、适用独立审查及必要 G3 集中批准（已明确批准当前版本范围可复用，不重复）；之后已批准任务自主推进，不因普通任务成功停下来询问。不要将本 MD 当成绕开门禁的许可。

### GW-00 · 基线与边界核验（P0）

- 读取本 MD、当前 git HEAD/status、相关公开 SDK types、Sector renderer/Handle/Plugin，以及当前 workflow 配置。确认 spatial-analysis 已实际落地、是否有更新提交、上一阶段 partial 的根因是否仍存在。
- 执行受影响的既有 SDK/OL/Runtime 测试与必要根门禁基线；记录命令、退出码、指纹与环境。不得修改已有用户文件。创建本次独立 `.workflow/runs/<id>-grid-webgl-layer/`（实际 ID 按仓库协议确定，不覆盖旧 run）。
- 需求 AC、设计、计划和任务映射进入现有 Workflow；不要复制全部源码/历史日志到 state.json。
- 验收：确认公共 API、依赖方向、输入范围、验收预算、非目标和基线阻塞，G1–G3 依协议执行。依赖：无。

### GW-01 · 原生类型、工程与纯数据读取（P0）

- 增加 workspace dependency/reference，导出 GridLayerOptions/GridStyle/GridLegend/GridPick 等目标类型；不要新增 package。
- 实现 GridResult 只读消费、结构校验、字段查询、stats/bounds/成员方法、错误契约，使用真实 SDK 生成 fixtures。
- 验收：TC-01/02 的适用部分、真实 dist 声明消费，空/非法结果拒绝；无 OL Feature 对象中转。依赖 GW-00。

### GW-02 · 精度、分块、配色与拾取纯逻辑（P0）

- 实现 Float64 格界→high/low、row layout、真实 extent、chunk 合并、颜色/规则编译、frame inverse 和二分拾取。
- 验收 TC-01/03/04；10/100/500k 样本的 chunk 数、CPU buffer 字节和 checksum；无全量多边形/每格索引。依赖 GW-01。

### GW-03 · 原生 WebGL2 Renderer（P0）

- 实现 canvas、共享 quad、instancing、VAO/VBO staging、GL errors、uniform、clip、DPR、stroke、premultiplied alpha、filter/highlight、context lost/restore 和 cleanup。
- 建立最小真实 browser harness（可使用计划中的独立示例入口），验证四格颜色、旋转、精度与透明合成。
- 验收 TC-06/07/09 的 renderer 部分；map 移动和 uniform change 不上传 geometry/palette；无 shader 编译错误。依赖 GW-02。

### GW-04 · GridWebGLLayer 公共门面与异步生命周期（P0）

- 串起 setData 真实 SDK worker、setResult、任务替代/取消、stage/commit、样式更新、cache、pick/highlight、dispose，维护 resultVersion/renderVersion。
- 验收 TC-05/06/08/09；Worker 网络取消、超时、失败保留旧图、新数据替换、上下文恢复不二次下载、挂载前成功初始化。依赖 GW-03。

### GW-05 · 独立演示与 Thematic 指标切换（P1）

- 完成 examples/grid-webgl 页面、固定 fixture、README、自动分类示例、诊断与取消、真实生产 verify。实现原生使用方式，不引入 Runtime。
- 验收：1/10/50 万可用；统计语义、palette/geometry 分离、可视/拾取正确；`setResult` 不重复聚合。依赖 GW-04。

### GW-06 · 原生性能基准和有限优化（P0）

- 运行 §11 完整矩阵的原生部分，定位准备/渲染瓶颈，必要时局部优化布局或 palette（不改 SDK 算法、不强行新增 WorkerPool）。
- 保留基线和优化后同环境原始结果，检查 buffer/worker 资源与真实 GPU 证据。
- 验收 TC-15 原生部分；预算达标或按 workflow 明确未达/变更；不能跳过 50 万 unique。依赖 GW-05。

### GW-07 · 官方 Runtime Plugin（P0）

- 实现 Grid JSON config、style conversion、LayerTypeDefinition、资源转移、Capability、selection、commit/rollback、独立与默认插件入口。
- 验收 TC-10/11/12/13；现有 Sector Plugin 默认/独立注册不回归；Core 不需新公共类型/服务；不允许原地修改 aggregation options 假成功。依赖 GW-04、GW-06（原生契约先稳定）。

### GW-08 · Runtime UI 与 Workspace 集成（P0）

- basic-vue 增加可选 Grid 示例，验证现有图层/样式/多方案图例/Reset/筛选/属性/多层拾取/定位/导出恢复。测量 50 万观测的图例生成与 scene 交互（发现 UI 瓶颈先报告，最小修复按审批）。
- 验收 TC-13/14，Grid + Sector + GeoJSON 共存，旧工作区不受影响，Runtime 不出现格级 Feature 对象或字段数组入 Snapshot。依赖 GW-07。

### GW-09 · 全仓验证、文档及独立最终审查（P0）

- 更新 root README、ol-extensions README、plugins README、示例说明及实际 Runtime API 文档，明确原生/Runtime 边界、投影米、成员/inline-live 限制。
- `pnpm check`、生产构建、独立浏览器与 basic-vue、回归、质量检查，补失败路径、精度和资源独立审查。复用有效证据，不机械重复高成本全量测试，但最终 fingerprint 必须匹配。
- 独立审查必须实际检查 diff/契约/性能证据；若审查发现阻断问题，有限修复与受影响证据重验；外部基线失败如实标记。依赖 GW-06/08。

### GW-10 · 交付（P0）

- 按 workflow 记录实际变更文件、API、AC/TC 矩阵、性能 JSONL/报告、生产截图/证据、失败历史、未完成事项与下一步建议。
- 确认适用 G1–G7，不能把“代码已写完”当成 completed。禁止擅自提交/推送，结束后不自动进入 MVT/LOD/时空/AI 阶段。依赖 GW-09。

任务依赖汇总：

```
GW-00 -> GW-01 -> GW-02 -> GW-03 -> GW-04 -> GW-05 -> GW-06
                                           \            |
                                            +----------> GW-07 -> GW-08
GW-06 + GW-08 -> GW-09 -> GW-10
```

## 15. 验收标准（AC）与完成定义

| AC | 必须交付 | 验证 |
|---|---|---|
| AC-01 | 新原生 `GridWebGLLayer` 可独立使用，直接接收 GridResult 或 SDK Worker 输入 | GW-01/04/05，TC-02/05/08 |
| AC-02 | 坐标格界、半开边界、颜色与地图变换正确 | GW-02/03，TC-01/03/04/07 |
| AC-03 | 50 万非空格支持实例化、静态几何、视口裁剪、颜色独立更新 | GW-03/06，TC-03/06/15 |
| AC-04 | 数据/样式/筛选事务、取消、Worker/GPU 生命周期可靠 | GW-04/07，TC-05/06/08/09/11/12 |
| AC-05 | 多指标、category/interval、noData、单符号/基础样式、筛选正确 | GW-02/05/07，TC-01/12/13 |
| AC-06 | 单格拾取、高亮、属性、成员查询、选择身份正确 | GW-02/04/08，TC-04/09/13 |
| AC-07 | 正式官方 Plugin、无 Core/UI 特判、现有图层协作 | GW-07/08，TC-10/11/12/13 |
| AC-08 | reference scene/workspace 完整往返、inline-live 明确边界 | GW-08，TC-14 |
| AC-09 | 1/10/50 万多分布性能实测、生产 GPU/Worker 与真实资源数据 | GW-06/09，TC-15 |
| AC-10 | 质量门禁、文档、独立审查与交付证据 | GW-09/10 |

完成后的产品使用方式：普通 OL 项目只 import GridWebGLLayer；已有分析服务只调用 setResult；完整 GIS Kit 应用只在 appConfig 写 `grid-webgl` 并安装官方扩展 Plugin。三种路径共用同一底层空间算法与同一渲染层，无重复框架。

## 16. 风险、决策与后续演进

| 风险 | 应对 | 本期判断 |
|---|---|---|
| 50 万格准备/排序阻塞主线程 | 分片、紧凑 typed arrays、独立测排序与上传 | 必测，条件优化 |
| 巨型稀疏结果 chunk bbox 宽、裁剪不佳 | 真实 bbox、空间排序/合并，测 submitted/visible ratio | 不提前做四叉树 |
| 3857 高缩放精度、相邻格缝隙 | 实际格界 high/low、CPU/GPU 对照、拒绝不可表示格 | P0 正确性 |
| 颜色规则与 Thematic/Core 语义不一致 | 复用现有跨包语义测试，Float64 匹配 | P0 正确性 |
| Worker 传输内存及借用结果被外部修改 | URL Worker、只读契约、显式 transfer，不隐式复制 | 文档+测试 |
| context lost / 上传失败造成旧数据消失 | CPU committed snapshot、原子 staging、取消/恢复 | P0 正确性 |
| Core 无 source/grid 动态更新契约 | 原生支持重新聚合，Runtime V1 remove/add | 不扩大 Core |
| 多格尺度、远视角像素混叠 | 不自动重聚合，描边抑制，后续真实需求做 LOD | 暂缓 |
| Phase 2 根质量门禁仍未通过 | 核验、真实记录、分项测试，按规则 partial/blocked | 不擅改 Skill |

推荐后续依序考虑：基于本轮性能证据优化稀疏裁剪或颜色准备 → 网格多层级聚合 LOD（必须统一原点、指标可合并语义与缓存策略）→ 按用户需求支持分析 extent/动态 source 的 Runtime 更新 → H3/S2 或其他不规则网格（其拾取算法不能强行复用规则格二分）→ 时间切片、动态 KPI。不要把这些全部塞入首版 GridWebGLLayer。

## 17. 给 Codex 的执行指令（可直接复制）

```text
使用仓库当前有效的 frontend-dev-workflow-v2.2 Skill，执行 doc/gis-kit-grid-webgl-layer-design.md。

基于实际已实现的 @gis-kit/spatial-analysis 公开接口，新增 @gis-kit/ol-extensions 的 GridWebGLLayer，
并在 @gis-kit/ol-extensions-plugins 中新增官方 grid-webgl Runtime Plugin。
按 GW-00 至 GW-10 任务依赖，先完成纯原生图层和真实性能验收，再集成 Runtime 与 UI。

必须复用 aggregateGrid / createGridWorkerClient / GridResult / locateGridCell / findGridCell 等现有能力，
不重新实现空间分析，不将网格转成大量 OL Feature/Polygon，不建立第二套 Worker 聚合。
几何、颜色和过滤独立；地图移动、切换图例/指标、筛选不得重新聚合，颜色更新不得重建几何。
保证结果/样式原子提交、取消、错误补偿、context loss 恢复、资源释放、拾取与高亮一致性。

完成 1 万、10 万、50 万数据的多分布测试，尤其 50 万点一格一实例的 unique 场景；
分别测聚合、准备、上传、首屏、稳态 CPU/GPU、主线程长任务、颜色更新、内存和 draw calls。
使用真实生产构建与浏览器，性能目标不等于已测结果，不得伪造或跳过必要验收。

先核对最新 HEAD、工作区和上一阶段 partial 门禁。遵守现行 Skill 的风险分级、必要独立审查和批准。
已批准范围内自主执行，不每个任务询问继续；重大变化按变更控制。保持现有 Core/Adapter/UI/Sector 架构，
不修改只读 Skill，不放宽质量门禁，不擅自提交、推送或发布，不自动进入下一阶段。
保留真实证据、失败与阻塞，完成后输出交付报告及性能原始数据，并停止。
```

---

**设计结论**：空间分析 SDK 负责计算每格有什么，GridWebGLLayer 负责高效地把已有结果画出来。专题 SDK 负责如何生成分类，Runtime Plugin 负责统一管理和用户交互。保持这四个边界，比再构建一个“万能网格框架”更重要。
