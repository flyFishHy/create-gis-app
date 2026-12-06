# GIS Kit · Phase 2 空间分析 SDK 详细设计与 Codex 执行计划

> 版本：1.0 · 2026-12-06  
> 仓库：`flyFishHy/create-gis-app`  
> 源码基线：[`0a685c27b73e545c5d476aa7ab695c740eeeb823`](https://github.com/flyFishHy/create-gis-app/commit/0a685c27b73e545c5d476aa7ab695c740eeeb823)，北京时间 2026-12-06 09:47。  
> 目标子包：`packages/spatial-analysis` / `@gis-kit/spatial-analysis`  
> 文档性质：待实施设计与任务授权范围说明；所有接口均为目标接口，性能数字均为预算或验收目标，不是实测结果。

## 0. Codex 执行入口

按照仓库 `.agents/skills/frontend-dev-workflow-v2.2/SKILL.md` 执行本文件。先读取仓库指令、Skill 启动所需文件、实际 Git HEAD、工作区差异及相关工程配置。此任务涉及新增公开包、Worker 协议和复杂性能验证，建议 Full；最终风险定级、G1–G7、批准及恢复按仓库 Skill 执行。当前文档不是已通过 G3 的凭证。若用户已明确批准对应版本与范围，不重复确认；普通任务成功后连续推进，重大变更遵循变更控制。

- 先建立基线和正确性 oracle，再实现；不得以性能理由改变聚合结果。
- 如果 Phase 1 已经落地，保留其全部成果；若 HEAD 已变化，仅重查本阶段涉及的契约。不得覆盖用户改动，不要求切换回历史提交。
- 独立建立或恢复 `.workflow/runs/<实际编号>-spatial-analysis/`，不要覆盖已有 run。按 Skill 维护需求、设计、计划、任务、真实证据、状态、集成与交付记录。
- 本阶段只完成 SDK、规则网格、多指标、Worker、性能验证、独立消费示例及专题集成验证。不修改 GIS Core 图层契约，不开发 GridWebGLLayer，不注册 Runtime Plugin，不自动进入下一阶段。
- 不引入大型 GIS 库、WorkerPool、IoC、全局 Store，不降低质量门禁，不擅自提交、推送、发布。新依赖确有必要时先说明并按变更控制批准。
- 如浏览器、性能测量或独立审查缺失，记录真实阻塞，继续独立可做任务；不能用 mock 冒充生产 Worker 验证，不伪造耗时或宣称全部完成。

## 1. 当前仓库依据与架构判断

以下为基线实际源码；实施前确认当前 HEAD。链接固定到本次审查提交。

| 现状 | 源码依据 | 对新包的要求 |
| --- | --- | --- |
| Thematic 已独立为纯 TS SDK，实际目录为 `geojson-style-kit` | [index.ts](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/geojson-style-kit/src/index.ts)、[tsconfig](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/geojson-style-kit/tsconfig.json) | 沿用独立 SDK 模式；不在 thematic 内实现空间算法 |
| Thematic `generateLegendFromValues` 接受普通数组并检查 `Array.isArray`；已有缺失值和严格类型语义 | [legend.ts](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/geojson-style-kit/src/legend.ts) | 以网格聚合结果作为观测值，不直接传 TypedArray；不要修改分类器 |
| Sector Worker 已支持 URL 下载、解析、计算及 transferable 响应 | [sector.worker.ts](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ol-extensions/src/sector/data/sector.worker.ts) | 复用技术经验，不复用有扇区业务语义的内部模块 |
| Sector 用固定绘制网格和 Chunk 合并，具有特殊频点及绘制顺序规则 | [prepare.ts](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ol-extensions/src/sector/data/prepare.ts) | 不把渲染分块误当统计网格，不改 Sector 实现 |
| Thematic 已有独立进程 1/10/50 万 benchmark | [performance.mjs](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/geojson-style-kit/test/performance.mjs) | 沿用隔离进程、真实计时和 RSS 报告方式，并加浏览器 Worker 实测 |
| workspace、TS project references、Vitest aliases 已有明确组织方式 | [pnpm-workspace.yaml](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/pnpm-workspace.yaml)、[tsconfig.json](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/tsconfig.json)、[vitest.config.ts](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/vitest.config.ts) | 增加包和必要工程引用，不引入第二套构建体系 |

### 1.1 为什么新建 spatial-analysis，而不是放入 ol-extensions？

规则网格聚合属于空间数据计算，不属于 OpenLayers 渲染能力。它在 Node、浏览器、Worker、未来 GIS Agent 或不同引擎中应能运行。`thematic` 负责属性统计和分级；`spatial-analysis` 负责坐标分桶、空间聚合及结果读取。两个包都独立，使用者负责组合。

```mermaid
flowchart TD
  INPUT[GeoJSON / 平面点数据] --> SA[spatial-analysis 纯 TS 核心]
  W[可选 browser Worker client] --> SA
  SA --> RESULT[稀疏网格结果 / 指标列 / 成员索引]
  RESULT --> THEME[thematic 专题图例]
  RESULT --> DEMO[本阶段独立分析示例]
  RESULT -.后续阶段.-> GRID[ol-extensions GridWebGLLayer]
  GRID -.后续阶段.-> PLUGIN[ol-extensions-plugins]
  PLUGIN -.后续阶段.-> RUNTIME[gis-core + adapter-ol + ui-vue]
```

核心包不依赖 `ol`、Vue、Core、thematic、DOM 或 Node 专属 API；浏览器 Worker 是同一 npm 包的可选子路径，不能污染纯核心入口。Thematic 只在示例/跨包验收处依赖。v0.1 不依赖 Flatbush/RBush：规则网格通过计算行列号即可定位桶，不需要先建树。后续任意范围查询、六边形、抽稀等有需求再复用成熟库。

## 2. 需求、范围与可观察验收

### 2.1 本期交付

| 编号 | 优先级 | 功能 | 验收标准 |
| --- | --- | --- | --- |
| AC-01 | P0 | 规则网格聚合 | 固定原点、正方形稀疏网格、负坐标与边界正确；输入不变、结果可重复 |
| AC-02 | P0 | 多指标聚合 | 一次空间分桶，同一属性的多统计量共享读取及累加；count/sum/avg/min/max 与 oracle 一致 |
| AC-03 | P0 | 缺失/非法数据 | 坐标与指标独立校验；空结果合法；不把缺失当 0；计数守恒 |
| AC-04 | P0 | Worker | 与同步核心使用同一算法；URL 在 Worker 下载解析；支持取消、超时、错误恢复、显式 transferable 所有权 |
| AC-05 | P0 | 结果契约 | 紧凑列式存储、稳定网格 ID、查询和可选成员索引；不默认复制所有属性和多边形 |
| AC-06 | P1 | 专题闭环 | 从网格结果生成等距/分位数图例，严格匹配已有 Thematic；独立生产示例可运行 |
| AC-07 | P0 | 性能 | 1 万 / 10 万 / 50 万，至少三种空间分布和两种指标规模；同步、Worker、传输、内存、主线程阻塞有可重跑报告 |
| AC-08 | P0 | 工程 | Node ESM 纯核心、浏览器 Worker 子路径、TS 类型、Vitest、生产构建和原有测试通过 |

### 2.2 非目标

- 不做 IDW/Kriging、等值线、H3、空间连接、轨迹、聚类、抽稀、四叉树、空间索引通用框架；不预建空目录。
- 不做屏幕像素网格、动态缩放粒度、跨层 LOD 金字塔、时间切片、增量删除、流式聚合、数据源持久化、数据库。
- 不做面积权重、人口权重、任意用户 reducer、加权平均、分位数统计量、方差、median、distinct count。本期的分位数是**聚合结果的专题分级方法**，不是单格聚合统计量。
- 不做 MultiPoint、LineString、Polygon 的聚合；不自动取质心或拆分多点，不以重复 ID 去重。
- 不做精确地表等面积/等距离网格、任意 CRS 自动转换、反经线拼接、3D 网格。
- 不修改 `gis-core`、`adapter-ol`、`ol-extensions`、`ol-extensions-plugins`、`ui-vue` 的运行契约，不替换 Sector 数据结构，不扩大 Phase 1。

## 3. 坐标系统与网格数学契约

### 3.1 坐标规则（必须先明确）

GeoJSON RFC 7946 采用 WGS84 经度、纬度（度），不是 EPSG:3857 米坐标。[RFC 7946 §4](https://www.rfc-editor.org/rfc/rfc7946.html#section-4)。Web Mercator 适于网络地图；投影距离不等于地面距离，随纬度变化。[PROJ Web Mercator](https://proj.org/en/stable/operations/projections/webmerc.html)、[EPSG:3857](https://epsg.io/3857)。

v0.1 只提供两种明确输入：

| 输入 | 支持范围 | 聚合坐标 |
| --- | --- | --- |
| `geojson` | RFC 7946 FeatureCollection，Point，前两维为 lon/lat | 内置 4326→3857，grid.crs 必须 EPSG:3857 |
| `xy` | 已投影的平面点对象数组或列式 Float64 数据 | 输入 `crs` 必须与 grid.crs 完全相同；调用方保证单位一致 |

禁止根据坐标数值大小猜测 CRS；禁止把 50 米直接除以经纬度；禁止将 3857 的 50 投影米宣称为真实地面 50 米。西安纬度约 34° 时，球面近似下 100 投影米约对应 83 地面米，仅用于解释误差；不能作为全局校正。真实地面网格应由调用方先投影到合适的局部米制 CRS，再走 xy；不在本期引入 proj4 或自动投影引擎。

GeoJSON 经度有效域 `[-180,180)`、纬度 `[-atan(sinh(pi))*180/pi,+...]`（约 ±85.05112878°，Web Mercator 方形世界限制）。+180 明确作为无效坐标拒绝/跳过，不静默折回 -180；超限纬度不 clamp，不把极区点挤在同一边缘。第三维及后续维度忽略，前两维必须是有限 number。明确拒绝旧式非空 `crs` 声明，提示调用方转换为 RFC 7946 或 xy。v0.1 不做跨反经线连续聚合；两侧各自分桶。

Web Mercator 公式（R = 6378137，角度转弧度）：

```ts
x = R * lon * Math.PI / 180;
y = R * Math.asinh(Math.tan(lat * Math.PI / 180));
```

可用同等数值稳定公式。使用 Float64；无需依赖 OpenLayers。投影结果及索引、单元边界必须可表示。为防止极小 size 或超大坐标造成索引/单元边界不可区分，检查 safe integer、有限边界、下界严格小于上界及相邻边界一致；失败按坐标不可分桶错误报告，不能静默合并不同单元。

### 3.2 网格定义

```ts
export interface GridSpec {
  readonly crs: string; // EPSG:3857 或调用方已知的平面 CRS 标识
  readonly cellSize: number; // 正、有限，单位为 grid CRS 的坐标单位
  readonly origin?: readonly [number, number]; // 默认 [0,0]
}
```

只支持正方形；原点是**固定格网基准**，不是当前 extent 左下角。相同 crs、origin、cellSize 下，数据追加、不同子集、地图平移或缩放都不改变同一位置的格号。两个不同 GridSpec 的格号不能互相比对。对比多时段时必须共享同一规范化 GridSpec。结果必须回传规范化 crs、origin、cellSize。

设 origin=(ox,oy)，边长 s：

```text
ix = floor((x - ox) / s)
iy = floor((y - oy) / s)
cell = [ox+ix*s, ox+(ix+1)*s) × [oy+iy*s, oy+(iy+1)*s)
```

行列以数学坐标定义：X 向东，Y 向北，非屏幕行号。使用 `Math.floor`，不能截断负数、`parseInt` 或位运算强制 Int32。规范化 -0 为 0。边界归右/上相邻格；不采用全局 epsilon，不进行经纬度四舍五入，不把边界点重复分桶。浮点边界以实际 Float64 表示为准；文档明确十进制 0.3 / 0.1 等不能保证精确数学商。实现可用同一公式重算相邻边界并在有证据的相邻一格内纠正浮点舍入，使 `locateCell` 与 `getCellBounds` 半开区间一致；不能模糊归属，纠正后仍不成立则明确报 precision error。针对 next representable number 写测试。

例：origin=[0,0]，s=100。

| 坐标 | ix | iy | cellId |
| --- | ---: | ---: | --- |
| (0,0) | 0 | 0 | `0:0` |
| (99,99) | 0 | 0 | `0:0` |
| (100,99) | 1 | 0 | `1:0` |
| (-1,0) | -1 | 0 | `-1:0` |
| (-100,-100) | -1 | -1 | `-1:-1` |
| (-100.001,-1) | -2 | -1 | `-2:-1` |

`cellId = `${ix}:${iy}`` 是在同一 GridSpec 下稳定的局部业务标识，不是全局唯一 ID。内部可用 `Map<string, number>`，禁止用 `ix*常量+iy` 或 bit packing 导致碰撞；如果性能证实字符串昂贵，可以改双层 Map，但对外语义不变。

### 3.3 范围与稀疏性

只生成至少有一个有效且入范围点的格子；空网格不分配，不遍历 bbox 全部潜在网格。可选 extent 为 grid CRS 的 `[minX,minY,maxX,maxY]`，同样左下含、右上不含。先投影再过滤，要求范围有限且 min<max；仅按点是否在范围内决定聚合，输出是完整网格边界，不裁切边界网格。若用户需要全格统计，应传整格覆盖范围或聚合全量后再裁剪显示。

输出 bounds（若非空）是有数据网格的完整外包盒，而不是点 bbox 或输入 extent；空结果 bounds=null。支持负数及离原点很远的稀疏点。EPSG:3857 边缘网格可能越出有效世界范围，这是平面结果；本期不自动 wrap。后续渲染方决定裁剪显示。

## 4. 公开 API 与输入输出

下列是实施目标，命名可在 G2 收敛但不要改变语义。必要类型均从公开入口导出。示例不代表已存在代码。

### 4.1 输入与指标

```ts
export type Properties = Readonly<Record<string, unknown>>;
export interface XYPoint {
  readonly x: number;
  readonly y: number;
  readonly properties?: Properties | null;
}
export interface GeoJSONPointInput {
  readonly kind: 'geojson';
  readonly data: unknown; // 入口完整校验 FeatureCollection；逐条校验 Point
}
export interface XYInput {
  readonly kind: 'xy';
  readonly crs: string;
  readonly points: readonly XYPoint[];
}
export interface PackedXYInput {
  readonly kind: 'packed-xy';
  readonly crs: string;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly fields: Readonly<Record<string, PackedNumericColumn>>;
}
export interface PackedNumericColumn {
  readonly values: Float64Array;
  readonly validity?: Uint8Array; // 0 缺失、1 数值、2 非法
}
export type GridInput = GeoJSONPointInput | XYInput | PackedXYInput;
export type GridOperation = 'count' | 'sum' | 'avg' | 'min' | 'max';
export interface GridMetric {
  readonly id: string; // 输出指标 ID，唯一
  readonly field: string; // 直接属性名，不解析嵌套路径
  readonly operation: GridOperation;
}
export interface GridAggregateOptions {
  readonly grid: GridSpec;
  readonly metrics?: readonly GridMetric[]; // 默认 []，仅统计 pointCount
  readonly extent?: readonly [number, number, number, number];
  readonly invalidPointPolicy?: 'skip' | 'error'; // 默认 skip
  readonly membership?: 'none' | 'indices'; // 默认 none
  readonly limits?: {
    readonly maxPoints?: number;
    readonly maxCells?: number;
  };
}
```

`PackedXYInput` 是可选但本阶段要实现的低开销输入通道，用于已投影数据及 Worker A/B；不要求业务先把 GeoJSON 手动转列。所有列长度等于 x.length，y.length 相同；缺失字段整列视为 missing，列键与原始 field 一致。validity 存在时严格检查 0/1/2，1 但非有限值按非法；0/2 忽略 values 对应位置。validity 不存在时有限数有效、NaN 表示 missing、±Infinity 表示 invalid（需区分实际 NaN 非法时必须提供 validity）。不隐式转字符串或布尔值。数组孔洞按无效记录；无 properties/null 是缺失属性，不读原型链；`Object.hasOwn` 或等价安全方式。使用 Map/null-prototype，避免 `__proto__` 等键污染。

指标配置示例：

```ts
const options = {
  grid: { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] },
  metrics: [
    { id: 'meanRsrp', field: 'rsrp', operation: 'avg' },
    { id: 'minRsrp', field: 'rsrp', operation: 'min' },
    { id: 'maxRsrp', field: 'rsrp', operation: 'max' },
    { id: 'validRsrp', field: 'rsrp', operation: 'count' },
    { id: 'meanSinr', field: 'sinr', operation: 'avg' },
    { id: 'totalTraffic', field: 'traffic', operation: 'sum' },
  ],
  membership: 'none',
} as const satisfies GridAggregateOptions;
```

同一 field 的多个 operation 只读取一次并共享状态。pointCount 自动提供，无需配置 `count(*)`。指标 id 非空且唯一，`pointCount` 保留名；推荐禁止危险对象键作为指标 id，同时 field 支持任意非空实际属性名。空 metrics 合法。建议首版限制最多 16 个输出指标、最多 16 个 distinct fields；`maxPoints`、`maxCells` 默认 1,000,000 / 1,000,000（待实测校准），必须为正安全整数且不超过 Uint32 可表达计数范围；检查实际可分配规模，超预算明确报错，不静默截断。高 C×M 极端内存风险另见 §7。限额并非保证任何设备都能处理上限。

### 4.2 列式结果（核心合同）

```ts
export interface GridMetricColumn {
  readonly metric: GridMetric;
  readonly values: Float64Array; // NaN 表示无有效聚合值；count 永远有限
  readonly validCounts: Uint32Array;
  readonly missingCounts: Uint32Array;
  readonly invalidCounts: Uint32Array;
}
export interface GridMembership {
  readonly offsets: Uint32Array; // cellCount + 1
  readonly indices: Uint32Array; // 原始输入行号，按 cell 连续排列
}
export interface GridStats {
  readonly inputCount: number;
  readonly acceptedCount: number;
  readonly invalidPointCount: number;
  readonly outsideExtentCount: number;
  readonly cellCount: number;
}
export interface GridResult {
  readonly grid: Required<GridSpec>;
  readonly bounds: readonly [number, number, number, number] | null;
  readonly stats: GridStats;
  readonly ix: Float64Array; // safe integer，不用 Int32 截断
  readonly iy: Float64Array;
  readonly pointCounts: Uint32Array;
  readonly metrics: readonly GridMetricColumn[];
  readonly membership?: GridMembership;
}
```

- 输出 cell rows 按 `(iy ASC, ix ASC)` 数值排序，稳定可重复，不依赖 Map 插入顺序。指标列顺序与 options.metrics 一致。
- 所有列长度为 cellCount；同字段的计数列允许共享 backing buffer（传输时去重），调用者视为只读。
- TS `readonly` 不能使 TypedArray 元素不可变；文档明确返回缓冲区由调用者拥有，不可修改后继续使用缓存索引，不对非空 TypedArray 调 `Object.freeze`。
- 不返回每格完整原始点、属性对象或 Polygon。按需 materialize 单格对象、指标值、边界和成员。列式格式即后续 GridWebGLLayer 的高效输入，具体 GPU Buffer 尚不在本期。
- `NaN` 只是内部列式缺失哨兵，转换为普通对象或专题观测值时转 `null`；禁止直接将 GridResult JSON.stringify 当作持久化格式。结果不包含可执行函数，适合 structured clone/transfer。

### 4.3 API 列表

```ts
export function aggregateGrid(input: GridInput, options: GridAggregateOptions): GridResult;
export function locateGridCell(grid: GridSpec, point: readonly [number, number]): GridCellIndex;
export function getGridCellBounds(grid: GridSpec, cell: GridCellIndex): GridBounds;
export function findGridCell(result: GridResult, cell: GridCellIndex): number | undefined;
export function readGridCell(result: GridResult, row: number): GridCell;
export function getGridMetricObservations(result: GridResult, metricId: string): (number | null)[];
export function getGridCellMembers(result: GridResult, row: number): Uint32Array | undefined;
```

`GridCellIndex={ix:number;iy:number}`，`GridBounds=readonly [number,number,number,number]`。查询坐标均已处于 grid CRS，GeoJSON 位置先投影；可公开轻量 `projectLonLatToWebMercator`。`findGridCell` 二分有序 rows，O(log C)，空格返回 undefined；无需构建第二份 Map。`readGridCell` 输出 id、indices、bounds、pointCount、指标值（null 或 number）及质量计数；未知 metricId 或 row 越界抛可诊断错误。members 未启用返回 undefined，启用返回索引 subarray（借用视图、只读契约，若需修改由调用者复制）。成员使用原始输入顺序下的零基 row index，不等于 feature.id。所有 Point 以独立观测处理，同经纬度和同 ID 不去重。

不强制提供全量 `toGeoJSON`。本阶段示例通过 `readGridCell` 或 columns 展示；如需少量网格导出，只有确认 3857→4326、边缘及反经线正确后才能称 RFC 7946 GeoJSON；默认不得把米坐标 Polygon 伪装成 GeoJSON。后续 Grid 图层直接消费平面格网数据即可。

### 4.4 使用示例（预期）

```ts
import { aggregateGrid, readGridCell, getGridMetricObservations } from '@gis-kit/spatial-analysis';

const result = aggregateGrid({ kind: 'geojson', data: geojson }, options);
console.log(result.stats, result.bounds);
if (result.stats.cellCount) console.log(readGridCell(result, 0));
const observations = getGridMetricObservations(result, 'meanRsrp');
```

## 5. 指标语义与正确性例子

### 5.1 统一指标规则

| operation | 定义 | 无有效样本 |
| --- | --- | --- |
| pointCount（固定列） | 本格有效坐标且通过范围过滤的所有点数 | 只有非空格，>=1 |
| count | 指定 field 中有限数值的个数 | 0 |
| sum | 有效数值求和 | null（不是 0） |
| avg | 有效数值 sum / validCount | null |
| min / max | 有效数值最小 / 最大 | null |

null/undefined/缺少属性 → missing；字符串（包括数字字符串和空字符串）、布尔、对象、数组、NaN、Infinity → invalid。数值 0、负数是合法数。坐标合法但所有指标无效仍计入 pointCount，保留该网格。聚合不隐式丢弃零，不做异常值业务过滤，不默认把 -9999 当缺失。调用方可预处理业务哨兵；本期不要重复实现 Thematic 的归一化选项体系。对 RSRP 示例，算术平均 dBm 只是描述性统计，不等于线性功率平均，后者需调用方转换或以后显式新增策略。

计数守恒：

```text
inputCount = acceptedCount + invalidPointCount + outsideExtentCount
acceptedCount = sum(pointCounts)
对每个 cell 和每个 field：valid + missing + invalid = pointCount
若 membership 开启：offsets[C] = acceptedCount，每个入范围有效输入行恰出现一次
```

root 格式、配置错误一律 fail-fast；逐点几何无效默认 skip 并计数，`error` 模式抛出首个错误的输入行号；指标 missing/invalid 不受 invalidPointPolicy 影响。sum/avg 浮点溢出不能变成 missing 或无穷值：对需要 sum/avg 的字段检测累加和结果的有限性，抛 `NUMERIC_OVERFLOW` 并带 field、cell 信息；仅 min/max/count 的字段不执行 sum 以避免无关溢出。可使用 Neumaier 或 Kahan 补偿，验证在常规大范围与抵消序列中的准确性；不声称数学上的精确十进制运算。浮点比较使用绝对+相对误差，对已知手算例精确验证。固定输入次序稳定；任意重排时浮点和允许小误差。

### 5.2 手算 oracle

平面 grid origin=[0,0]、cellSize=100，输入：

| index | x,y | rsrp | sinr | traffic |
| ---: | --- | ---: | ---: | ---: |
| 0 | 10,10 | -90 | 10 | 2 |
| 1 | 90,90 | -110 | 20 | 3 |
| 2 | 50,50 | null | 0 | null |
| 3 | 100,20 | -80 | `"12"` | 5 |
| 4 | -1,0 | -100 | 5 | 0 |
| 5 | NaN,0 | -70 | 6 | 1 |
| 6 | 30,30 | `"-85"` | missing | -2 |

预期 cell (0,0)：pointCount=4，meanRsrp=-100，min=-110，max=-90，validRsrp=2，rsrp missing=1、invalid=1；meanSinr=10，traffic sum=3；成员 [0,1,2,6]。cell (1,0) pointCount=1，meanRsrp=-80，sinr avg=null，traffic sum=5。cell (-1,0) meanRsrp=-100，traffic sum=0（有效零）。input=7、accepted=6、invalidPoint=1、outside=0、cellCount=3。排序为 (-1,0),(0,0),(1,0)。成员 offsets=[0,1,5,6]，indices=[4,0,1,2,6,3]。

## 6. 聚合算法与模块实现

### 6.1 数据流

```mermaid
flowchart LR
  A[校验输入与配置] --> B[编译指标计划]
  B --> C[单次点遍历]
  C --> D[读坐标 / 投影 / extent]
  D --> E[计算 ix iy / 稀疏 Map]
  E --> F[按 distinct field 累加]
  F --> G[排序非空格 / 输出列]
  G --> H[可选 CSR 成员索引]
  H --> I[GridResult]
```

关键是 `N` 个点只进行 `N` 次坐标分桶尝试，不为每一个指标重新遍历 GeoJSON 或重新计算投影。每个入范围点对每个 distinct field 至多读取一次。规则网格不需要构建空间树；定位是 O(1) 数学计算 + Map 平均 O(1) 查找。令 N=输入点数、A=有效入范围点数、C=非空格数、F=distinct fields、M=输出指标数。时间 O(N + A×F + C log C + C×M)，membership 额外 O(N+C+A)。空间 O(C×F + C×M + N 可选 + A 可选)，不含原输入；不能把整个过程笼统称作 O(N) 且忽略排序和输出列。

### 6.2 编译计划

校验 metrics 后建立 `fieldPlans`：field、需要的累计项、输出 metric indices。按 field 归并；sum 和 avg 共用 sum+validCount，min/max 独立维护，count 不必做 sum。对每字段保存 valid/missing/invalid。提前缓存 field 字符串及 operation，不在热点循环中重复解析配置、不构建临时 `Object.entries(properties)`。

### 6.3 累加器布局

首选每个 distinct field 的 SoA（structure of arrays）：`Uint32Array` 计数 + 需要的 `Float64Array` 数值。全局 `Map<cellKey, insertionRow>`、坐标列、pointCount 列；采用按需扩容或固定页的简洁实现。避免为每点/指标创建对象、避免 `Array.from({length: N}, ...)` 预分配整个网格、避免每格一个由大量小 TypedArray 组成的对象。可先实现简单对象 oracle（仅 test）与生产列式实现 A/B；生产版本不要保留两套公共聚合器。

- 起始容量建议 256 或按有界估计；按 2 倍增长但不超过 maxCells；增长前检查内存预算。按需分配字段所需累计列，不总是分配 5 种统计量。
- min 初始化 Infinity、max -Infinity，只对有效值更新；没有有效值最终输出 NaN。若新增 row 使用零填充，必须显式初始化 min/max 对应位置。不要依赖未定义默认值。
- 计数增长前验证不溢出 Uint32。复用 metric 对应的 valid/missing/invalid 输出列，避免每个 operation 单独复制计数。释放临时 Map 与累加器引用；输出只返回实际 C 长度，不传未用的扩容尾部。
- 批量排序 `rowOrder`，最终输出列一次 gather；不要对每个 metric 独立排序。使用确定性的 iy/ix 比较。生成插入行→排序行 remap，用于 CSR。

伪代码（按真实工程约束拆分）：

```ts
const plan = compileGridPlan(options);
const accumulator = createGridAccumulator(plan);
for (const row of readInput(input, plan)) {
  // reader 不应为每行制造多余对象；可使用索引式 reader
  const coordinate = readProjectedCoordinate(row);
  if (!coordinate) { recordInvalid(row); continue; }
  if (!insideExtent(coordinate, plan.extent)) { recordOutside(); continue; }
  const index = locateNormalizedCell(plan.grid, coordinate);
  const cellRow = accumulator.findOrInsert(index);
  accumulator.incrementPoint(cellRow);
  accumulator.accumulateFields(cellRow, row);
  accumulator.recordMember(row.index, cellRow); // membership 关闭时不分配/不执行
}
return finalizeGrid(accumulator, plan);
```

`readInput` 仅表示访问层，不强制 generator；实际 A/B 避免每点对象分配。内部 helpers 使用规范化配置，勿在热循环重复校验整个 options。对输入一次扫描验证/计算，不先把全部 GeoJSON 转换为平面对象数组。不要依赖 `Object.freeze` 包裹每一条记录。

### 6.4 CSR 成员索引（可选）

默认 membership none 不保存原始行映射。开启 indices 时，可用 `Uint32Array(N)` 暂存 insertionRow+1（0 表示无效/过滤），最终根据 row remap 计算每格 prefix offsets，再按输入顺序扫描映射，将原始 row index 写入 `indices`。成员按原始顺序稳定。这样无需每格 `number[]` 或原始数据拷贝，复杂度 O(N+A+C)。如果 N=500,000，映射约 2MB，成员 indices 最多约 2MB，offsets 最多约 2MB（十进制 MB）。输出只保留 offsets/indices，释放临时映射。开启成员不意味着保留原始点数据；Worker URL 输入只能返回原始行号，调用者若无原始数据不可据此直接读取属性，本期不做远端查询协议。

## 7. 内存、限额与性能预算

### 7.1 内存模型

500,000 非空格、4 个指标字段、每字段 count 三列+sum/min/max（三 Float64）时，仅累计数据约 500000×4×(3×4+3×8)=72MB；另有 ix/iy/pointCount 约 10MB、Map、增长重分配、排序及输出列、原始 GeoJSON 和 Worker 克隆开销。若输出 6 个值列约 24MB，计数列每 field 共享时约 24MB；这些只是缓冲区估算，实际峰值显著更高。不要用稠密 bbox 网格节省 Map，远隔两点就可能分配数亿格。

预检长度、metric count、最大 C 与乘积 safe integer；动态达到 maxCells 时停止，明确 `LIMIT_EXCEEDED`。建议额外内部预算：生产列分配与增长同时存活的缓冲区计划上限 256 MiB（可调整但必须文档化，不能宣称包括 Map/输入/运行时），单次分配前用 checked arithmetic 估算；估算应考虑累计+输出+排序+可选成员+扩容旧列，不可等 OOM 后捕获。对超过预算返回可诊断错误，不降低精度、不少算指标。此预算为建议默认，基准后由 G2/G3 确定最终值；上限应覆盖 AC-07 基准，特别是稀疏 50 万、4 字段、6 输出；高指标×高 C 超限行为写测试。Node/browser 仍可能因输入 JSON 本身过大耗尽内存，需公开限制，不声称绝对防 OOM。

### 7.2 错误模型

`SpatialAnalysisError`，建议 code：`INVALID_INPUT`、`INVALID_OPTIONS`、`UNSUPPORTED_CRS`、`INVALID_POINT`、`GRID_PRECISION`、`LIMIT_EXCEEDED`、`NUMERIC_OVERFLOW`、`UNKNOWN_METRIC`、`INVALID_CELL`、`WORKER_UNAVAILABLE`、`WORKER_FAILED`、`FETCH_FAILED`、`PARSE_FAILED`、`TIMEOUT`、`ABORTED`、`DISPOSED`。附安全 message、可选 inputIndex/field/cellId/path；不把完整原始记录、URL 凭据或响应正文写入错误。核心错误不依赖 Core GISRuntimeError；浏览器取消可按统一自定义 code 或 AbortError 映射，客户端与测试必须选择一致语义。传输 error DTO 而非 Error 原型，主线程重建。避免吞掉真实错误或在取消时误发失败通知。

## 8. Browser Worker 大数据聚合

### 8.1 设计决策

与现有 Sector Worker 的长期驻留数据、recolor、commit 协议不同，本期空间分析是**一次输入、一次完整计算、一次结果返回**。不需要 committed/staged 数据集管理，不共享 Sector Worker，也不缓存整份数据。每个 client 同一时刻最多执行一个任务，采用 latest-wins；一次任务使用一个独立 Worker，结束后终止。这样可以真正取消同步 CPU 循环，而不是向一个无法处理消息的 Worker 发送 cancel 并宣称已停止。每次启动开销计入 cold benchmark；未来实测需要复用 Worker 再独立设计。

纯入口 `aggregateGrid()` 保持同步、可在 Node 或 Worker 直接调用。浏览器入口 `@gis-kit/spatial-analysis/worker` 提供异步 client。小数据由调用方选择同步，大数据优先 Worker；本阶段不自动推断阈值，也不把同步算法替换成 Promise。

### 8.2 API

```ts
import type { GridInput, GridAggregateOptions, GridResult } from '@gis-kit/spatial-analysis';

export type GridWorkerInput = GridInput | { readonly kind: 'geojson-url'; readonly url: string };
export interface GridWorkerRunOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number; // default 120000, finite positive, <= 2147483647
  readonly transferInput?: boolean; // default false, packed-xy only
}
export interface GridWorkerTimings {
  readonly totalMs: number; // main: call -> result received
  readonly postMessageMs: number; // main: synchronous postMessage cost
  readonly fetchAndParseMs?: number; // worker: combined time
  readonly computeMs: number; // worker: aggregateGrid
  readonly workerPostMessageMs?: number; // only if separately measured in benchmark
}
export interface GridWorkerResponse {
  readonly result: GridResult;
  readonly timings: GridWorkerTimings;
}
export interface GridWorkerClient {
  aggregate(input: GridWorkerInput, options: GridAggregateOptions,
    runOptions?: GridWorkerRunOptions): Promise<GridWorkerResponse>;
  cancel(): void;
  dispose(): void;
}
export function createGridWorkerClient(): GridWorkerClient;
```

API 示例：

```ts
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';

const client = createGridWorkerClient();
const controller = new AbortController();
try {
  const { result, timings } = await client.aggregate(
    { kind: 'geojson-url', url: '/data/measurements.geojson' },
    options,
    { signal: controller.signal },
  );
  console.log(result.stats, timings);
} finally {
  client.dispose();
}
```

不支持 Worker 的环境显式拒绝 `WORKER_UNAVAILABLE`，不要静默在主线程计算 50 万条数据。消费方可根据规模选择同步 fallback。`createGridWorkerClient()` 本身不访问 Worker 全局，首次 aggregate 时检测能力。Worker 创建失败不得影响同步核心。

### 8.3 Message 协议

```ts
// 仅内部 protocol.ts，不作为稳定业务 API
interface AggregateRequest {
  readonly type: 'aggregate';
  readonly requestId: number;
  readonly input: GridWorkerInput;
  readonly options: GridAggregateOptions;
}
type AggregateResponse =
  | { type: 'result'; requestId: number; result: GridResult; computeMs: number; fetchAndParseMs?: number }
  | { type: 'error'; requestId: number; error: SpatialErrorDTO };
```

不将 AbortSignal、函数、自定义 reducer、Vue proxy、OpenLayers Feature 或整个 Runtime 传入 Worker。主线程只持有 pending promise、Worker、timer、abort listener、requestId；worker 收到单个任务后调用同一个 aggregateGrid。worker 返回 result 时收集所有 TypedArray `.buffer`，用 Set 去重（多个 metric 的 count 可能共享 buffer）；使用 transfer list，不重复克隆大输出。只传实际输出区间，不把累加器扩容尾部带回主线程。请求 options 为普通可 structured-clone 数据；入口捕获 `DataCloneError`，不要悄悄丢字段。worker error、messageerror、非法/不匹配 response 均有明确错误处理；旧 Worker 的迟到事件只丢弃，不能改变新任务。

### 8.4 生命周期与取消（必须测试）

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Running: aggregate
  Running --> Idle: result / failure / cancel / timeout
  Running --> Running: 新任务 / 先拒绝并终止旧任务
  Idle --> Disposed: dispose
  Running --> Disposed: dispose / 拒绝并终止
  Disposed --> [*]
```

- 在启动前检查 client 是否 disposed、signal 是否已 aborted、options 是否可用；无效请求不应取消已有有效任务。配置/输入结构检查尽量轻量，不能在主线程扫描 50 万点；逐点校验由核心 Worker 完成。有效新任务先终止旧 Worker 并 reject 旧 promise，再创建新 Worker。
- 所有完成路径使用统一 settle helper：核对 pending identity、清 timer、移除 abort listener、解绑 handlers、terminate、释放引用、且只 resolve/reject 一次。不要让旧 finally 清理新任务。若 Worker 构造/postMessage 抛错，也进入同一清理逻辑。
- `cancel()` 幂等，终止当前任务，不销毁 client；`dispose()` 幂等，永久关闭 client，后续 aggregate reject `DISPOSED`。Worker 失败后 client 仍可新建任务。取消/超时不要求 Worker 协作、不中断当前主线程，也不会留下后台计算继续消耗资源。终止 Worker 同时不再处理其 fetch/计算结果；不要保证服务端请求一定被撤回。
- 超时含 worker 启动、fetch、parse、compute、传输及主线程事件等待；浏览器后台定时器可能被节流，不承诺硬实时截止。signal abort 和结果竞争以首先 settle 的有效事件为准。错误码及 AbortError 语义按 §7.2。
- 本阶段不做精确进度百分比、WorkerPool、SharedArrayBuffer、Atomics。独立示例显示 running、cancelled、error、done，足以验证。

### 8.5 输入所有权

| 输入 | 默认策略 | 高性能策略 |
| --- | --- | --- |
| GeoJSON URL | 主线程只传 URL；Worker fetch + JSON.parse | 推荐大数据主路径 |
| inline GeoJSON / XY 对象数组 | structured clone | 记录 clone/同步 postMessage 开销，不假装为零拷贝 |
| Packed XY | structured clone，原输入仍可用 | transferInput=true 时显式转移 |

URL 使用 `new URL(input.url, document.baseURI)` 或明确传入绝对 URL，主线程解析相对路径，避免相对 worker chunk 地址变化；仅允许 http/https，拒绝用户名密码及非支持协议；fetch 默认浏览器 same-origin 凭据规则，不新增 headers、鉴权参数或重试策略；跨域需服务端 CORS。HTTP 非 2xx → FETCH_FAILED，JSON parse 错误 → PARSE_FAILED；不输出响应正文。URL 大小限制：maxPoints 在解析后检查，不能保护 JSON 下载/解析的峰值；本期不实现流式 JSON，明确这一限制。URL 输入仅接受 RFC 7946 FeatureCollection，不支持任意脚本或动态数据源。

transferInput=true 仅支持 `packed-xy`，需要普通 ArrayBuffer-backed typed arrays、视图覆盖整个 backing buffer（byteOffset=0，byteLength=buffer.byteLength）；允许多个列共享同一完整 buffer 时去重；拒绝 SharedArrayBuffer、detached buffer 和有偏移/切片视图（提示先复制）。不默认转移用户数据；成功提交 postMessage 后原 buffer detach，失败/取消也不会自动恢复所有权，调用方不得继续使用。先验证结构和转移资格再调用 postMessage；错误路径说明所有权是否已移交。浏览器实际验证 `byteLength===0`（转移路径）和默认未 detach；测试传输列表唯一性。不要转移调用者仍需要的 GPU/数据集缓冲区。

## 9. Thematic 集成与后续渲染契约

空间分析不直接生成图例，只提供网格指标观测。后续渲染时对每格的最终值分类，一格对应一个观测，而不是一个原始点对应一个观测。不能对 rsrp 原始样本分级然后直接用于平均 rsrp 网格；也不能将 pointCount 权重偷偷加入分位数。

```ts
import { generateLegendFromValues } from '@gis-kit/thematic';
import { getGridMetricObservations } from '@gis-kit/spatial-analysis';

const observations = getGridMetricObservations(result, 'meanRsrp');
const generated = generateLegendFromValues(observations, {
  field: 'meanRsrp',
  role: 'numeric',
  classification: { method: 'quantile', classCount: 5 },
  data: { parseNumericStrings: false, emptyStringAsNull: false, invalidValues: [] },
  noData: { label: '无有效样本', color: '#94a3b8' },
});
if (generated.status === 'generated') {
  // 复用 matchLegendValue 校验格值落入的规则，实际渲染留待下一阶段
  console.log(generated.legend);
}
```

`getGridMetricObservations` 必须输出普通 `number | null` 数组：当前 thematic 会拒绝 TypedArray，不能直接传 Float64Array。count 指标的 0 是有效数值，空样本 sum/avg 的 null 才是 noData。若没有有效网格或值全相同，遵循 thematic 自身 skipped/enum 行为，不强行构造五级区间。图例统计的 sampleCount 应等于 cellCount，缺失数来自网格聚合值而不是原始点 missingCount。范围包含上限语义遵循 thematic；不增加 default/unmatched 图例项。

未来 GridWebGLLayer 可直接读取 ix/iy、pointCounts、metric values、grid spec 和可选 member indices，按实际需要转换为局部 Float32 GPU 坐标，避免每格构造 GeoJSON polygon。**本期不把颜色、渲染顺序、LOD、拾取、Core LayerHandle 塞进 GridResult。** 网格内原始记录聚合是空间统计，渲染 Chunk 是另一层职责。未来若需要按时间或分辨率重复聚合，应共享 grid origin，并明确重新聚合语义，不使用本期结果声称支持金字塔。

## 10. 工程目录与包边界

```text
packages/spatial-analysis/
├── package.json
├── tsconfig.json
├── tsconfig.core.json           # 验证核心无 DOM / Node 类型（可按实际简化）
├── README.md
├── src/
│   ├── index.ts                 # 只导出 pure core
│   ├── errors.ts
│   ├── types.ts
│   ├── grid/
│   │   ├── grid-spec.ts         # normalize、索引、bounds、projection
│   │   ├── input-reader.ts      # GeoJSON/XY/packed 读取与校验
│   │   ├── metric-plan.ts       # 编译字段与操作
│   │   ├── accumulator.ts       # 稀疏桶 + SoA 增长/计数
│   │   ├── finalize.ts          # 排序、列输出、bounds、成员
│   │   ├── aggregate.ts         # 聚合协调器
│   │   └── result-reader.ts    # 单格/指标/成员读取
│   └── worker/
│       ├── index.ts             # 可选浏览器入口
│       ├── protocol.ts
│       ├── client.ts
│       ├── grid.worker.ts
│       └── transfer.ts
├── test/
│   ├── grid-spec.test.ts
│   ├── aggregate.test.ts
│   ├── metrics.test.ts
│   ├── membership.test.ts
│   ├── input.test.ts
│   ├── worker-client.test.ts
│   ├── oracle.ts
│   └── performance.mjs
└── examples/                    # 可选 Node ESM 消费脚本
    └── basic.mjs
examples/spatial-analysis/
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
├── README.md
├── src/main.ts                  # 独立浏览器分析/基准验证，不引入 GIS UI
└── scripts/                     # seed fixture / 自动化 benchmark 按需
```

这是职责建议而非必须创建每个文件；少量相关 helper 可以合并，不能引入空 framework。`accumulator` 只管理当前聚合内部状态，不做数据服务；`aggregate` 负责流程，不直接持有 Worker；`worker/client` 只管理 transport/lifecycle，不复制算法。worker 入口不从核心 index 导出，避免 Node 消费时加载 DOM 模块。

### 10.1 package.json 目标

```json
{
  "name": "@gis-kit/spatial-analysis",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "sideEffects": false,
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./worker": { "types": "./dist/worker/index.d.ts", "import": "./dist/worker/index.js" }
  },
  "scripts": {
    "build": "tsc -b tsconfig.json",
    "typecheck": "tsc -b tsconfig.json --pretty false && tsc -p tsconfig.core.json --noEmit",
    "clean": "tsc -b tsconfig.json --clean",
    "benchmark": "node test/performance.mjs"
  }
}
```

保持现有 NodeNext、ESM、`.js` 相对 import、composite、声明及 sourcemap、rootDir src/outDir dist。核心纯 TS typecheck 使用 ES2022 lib、types:[]，include 根/index 及 core modules，排除 worker；不要以仅运行时不报错代替编译期验证。生产 tsconfig 可按仓库现有 Worker 模式使用适当 DOM/WebWorker 类型与显式 worker global 类型；若拆分 tsconfig 则确保不会重复覆盖 build info 或 dist，`pnpm build` 顺序可重复。浏览器 `new Worker(new URL('./grid.worker.js', import.meta.url), {type:'module'})` 必须位于可被 Vite 静态识别的模块中；参考 Sector 实际实现，不使用 blob/eval/CDN。既测试源码 Vitest alias，又测试 dist 真消费；构建产物路径以实测为准。

### 10.2 最小工程修改

- `pnpm-workspace.yaml` 已包含 `packages/*` 和 `examples/*`，无需无意义修改。新包如需示例 workspace 依赖，更新 `pnpm-lock.yaml`，不要升级无关依赖。
- 根 `tsconfig.json` 增加包 reference；`tsconfig.test.json` 已 glob 覆盖新包。Vitest alias 增加新包与 `/worker`（子路径先匹配，实际验证），纯 core 测试用 `// @vitest-environment node` 或等价配置，现有 jsdom 规则保持。
- 新示例使用 workspace 依赖 `@gis-kit/spatial-analysis` 与 `@gis-kit/thematic`，仅在示例组合。通过 Vite 生产构建验证 worker chunk、部署相对路径、JSON URL、取消和结果，不只是开发服务器。
- `README.md` 增加子包定位、快速示例、CRS、缺失值、内存与所有权、benchmark 命令和限制；根 README 增加包清单和示例链接，避免 API 文档漂移。
- `pnpm check` 现有门禁完整执行。仓库实际质量 ESLint 的复杂度/深度/有效行/参数阈值为 20/4/100/5，项目 profile 另有更严格新增代码目标 10/3/50/4；以启动时实际生效 Skill/项目规则为准，不修改规则或基线文件掩盖警告。算法热点若确有合理例外走审批并说明测量证据。

## 11. 正确性测试设计

### 11.1 核心单元测试矩阵

| 用例 ID | 场景 | 断言 |
| --- | --- | --- |
| TC-G01 | 固定原点与整边界 | §3.2 全部手算结果；负坐标使用 floor |
| TC-G02 | 非零原点、0.1 边长、边界前后 Float64 | 与 bounds 半开区间一致；不重复/漏分桶 |
| TC-G03 | 远隔两点及负大索引 | 只分配两个稀疏格；无 key collision、Int32 截断 |
| TC-G04 | 极端索引、极小 cellSize、无效原点 | 配置或 precision error；不静默合并 |
| TC-G05 | GeoJSON WGS84→3857 | 与已知基准坐标及独立 OL 仅测试参考一致；纬度/经度域、旧 crs、Z 忽略 |
| TC-G06 | extent 边界及不对齐范围 | 左下含、右上排除；完整格 bounds；计数守恒 |
| TC-I01 | 空、坏 root、null geometry、MultiPoint、LineString | 空合法；root 抛错；坏点 skip/error 正确 |
| TC-I02 | XY / Packed / GeoJSON 一致性 | 同一投影坐标与指标结果一致（浮点误差约定） |
| TC-I03 | Packed 长度不一致、mask 非法、缺列 | 明确错误；缺列 missing；mask 与非有限值规则正确 |
| TC-I04 | 属性缺失、原型属性、危险键、稀疏数组 | 严格 own-property 读取，无原型污染 |
| TC-M01 | §5.2 手算多指标 | 精确 counts、sum/avg/min/max/成员 |
| TC-M02 | 指标全缺失/非法、0、负数、字符串 | null vs 0 语义；保留格；统计守恒 |
| TC-M03 | 多输出同字段 | 只读取一次 field；不同 ID 保留；重复 ID 拒绝 |
| TC-M04 | 极值、抵消、累加溢出 | 有界误差；溢出明确错误；min-only 不做 sum |
| TC-M05 | 无 metrics、未知操作/字段 ID、限额 | pointCount-only 正常；无效配置 fail-fast |
| TC-R01 | 输入顺序变化、稳定排序和 ID | 格号与指标集合不变；浮点允许误差；原输入不变 |
| TC-R02 | readGridCell/find/observations/members | 二分查找、空格、row/metric 诊断、普通数组、缺失转 null |
| TC-R03 | membership off/on | off 无索引存储；on CSR 正确，原始行号稳定，跳过点不出现 |
| TC-R04 | 500k sparse 与高字段超限 | 预算内正确结果；超限清晰诊断、无部分结果 |
| TC-O01 | seed 随机 oracle | 多 seed、小中型、不同原点/分布/extent；逐 cell 与独立实现比较 |

oracle 用简单 `Map<key, rows[]>`、原始值数组和独立计算定义；只在小样本测试，不调用生产内部 locate/accumulate helpers 形成循环自证。针对随机坐标避免将浮点边界定义差异误判为 bug；专门的边界 fixtures 则用明确期望验证。加 invariant assertions 适用于所有大数据 benchmark，不能只测耗时不测输出。

### 11.2 Worker 测试矩阵

| 用例 ID | 场景 | 断言 |
| --- | --- | --- |
| TC-W01 | mock transport 生命周期 | 正常 resolve、timer/abort listener 清理、terminate once |
| TC-W02 | 已 abort signal、取消、超时 | 拒绝语义、无后台残留、后续任务可执行 |
| TC-W03 | A 慢、B 新任务 | A reject、B 正确结果；A 迟到事件不影响 B |
| TC-W04 | constructor/postMessage/error/messageerror | 错误被报告，资源清理，下次可恢复 |
| TC-W05 | dispose 重复调用 | 幂等；运行中拒绝；新任务 reject DISPOSED |
| TC-W06 | packed transfer 与默认 clone | 转移表去重、完整 buffer 校验、默认保留原输入 |
| TC-W07 | 生产 Worker 真实执行 | dist 入口加载，inline/packed/URL 与同步结果一致 |
| TC-W08 | 真实 URL 404/坏 JSON/CORS 或网络失败 | 可诊断错误，client 不污染，不产生未捕获 rejection |
| TC-W09 | 真实 Worker 取消大任务 | 终止实际 Worker、旧结果不生效；任务迅速恢复，不等待旧 CPU 循环完成 |
| TC-W10 | Node 纯核心 import | 无 window/document/Worker 依赖；Worker 子入口在 Node 调用时显式失败 |

Mock 仅验证控制逻辑，TC-W07~09 必须在真实浏览器生产产物完成；无法测则标记 blocked，不声称 Worker 已完整交付。故障注入覆盖 Promise race 和 stale identity，不依赖随机时间等待；真实浏览器用可观察 started / 请求已进入状态再取消，避免结果已正常完成而测试误判。

### 11.3 跨包验证

- 使用固定网格结果构造专题观测，调用 thematic 当前 `generateLegendFromValues`：等距、分位数、全 null、常量、count=0、负值；验证 sampleCount=cellCount、缺失值数、最后区间包含上限、matchLegendValue 对应输出。
- 核心 index 与 worker 子路径通过真实 package exports 消费；确保声明文件可解析、Worker chunk 不 404；Node 用 dist import 执行 basic.mjs。
- 不修改现有 Sector / UI 的样式、图例、Workspace 或 Snapshot；运行现有全仓测试证明无回归。

## 12. 性能测试与验收预算

### 12.1 测量原则

本功能是新增，没有旧版 SDK 可直接 A/B。建立可运行的参照基线：小样本 oracle 保证正确性；生产算法第一次完成后记录 v0.1 baseline；同环境比较同步 core、Worker inline、Worker URL、Worker packed clone / transfer。可额外用独立简单 Map 对象实现作实验参照（不进入公共 API，不把慢 oracle 当成现网旧版本）。优化前后保持同 seed、相同输入与选项；对照结果校验 hash/invariants，禁止通过减少计算内容获得性能提升。

沿用现有 thematic benchmark 的独立子进程思路，固定 seed、明确运行环境、把 fixture 生成时间与聚合时间分开。Node benchmark 只测核心吞吐与进程内存，浏览器 benchmark 测主线程和 Worker 真链路。两者不能混为一谈。

### 12.2 数据生成与测试矩阵

统一 N ∈ {10,000; 100,000; 500,000}，s=100，origin=[0,0]，平面 fixture 使用稳定 seed（例如 42），生成脚本输出输入数量、grid 配置和 seed；WGS84 fixture 独立验证投影成本。至少三个空间分布：

| 场景 | 设计 | 目的 |
| --- | --- | --- |
| uniform | 1000×1000 潜在格均匀随机取样 | 中高占用，典型广域稀疏业务 |
| clustered | 32 个热点，每热点约 10×10 格，确保热点集中 | 大量点合并到少量格，CPU 累加 |
| unique | 每点一个不同 cell，含负坐标 | C=N，最大稀疏度、排序和输出内存压力 |

指标规模：

- M1：meanRsrp（1 distinct field, 1 metric）；另可测 pointCount-only。
- M6：meanRsrp/minRsrp/maxRsrp/meanSinr/totalTraffic/validLoad（4 distinct fields, 6 metrics，其中 validLoad 是 load 数值有效数）。
- 固定约 5% missing、约 2% invalid；保留明确 0、负数。可将此比例设计成可复现计数，报告实际值，不声明随机正好等于比例。
- Node 必测 3 sizes × 3 distributions × 2 metrics = 18 case（membership off）；追加三种 N 的 M6 uniform membership on、50 万 clustered/unique membership on、WGS84 uniform M6 三种 N。每个案例验证守恒；小样本抽查 oracle。
- 浏览器必测三种 N 的 uniform M6、clustered M6、unique M6，比较同步与 Worker inline；三种 N 的 uniform M6 比较 packed clone/transfer 与 URL（URL 本地静态服务，单独测网络与 parse）；50 万至少覆盖三分布和高 C 的真实 Worker。性能报告可以用 CSV/JSON 附件，不将全部表格塞进 README。

### 12.3 测量口径

| 指标 | 定义 |
| --- | --- |
| fixtureBuildMs | 创建合成输入的时间，不计入纯聚合 |
| aggregateMs | 已有输入到 GridResult 的总耗时，含校验、投影、分桶、统计、排序、输出 |
| projection/bucket/finalizeMs | 可选阶段计时，仅 benchmark instrumentation；不能在每点循环调用 performance.now |
| workerTotalMs | 主线程调用到结果接收，包括 Worker cold start、传输、计算 |
| postMessageMs | 主线程 postMessage 同步调用耗时，不等于整个 clone/transfer |
| fetchAndParseMs | URL 方式 Worker fetch+JSON 解析；若能可靠分段再记录 fetch/parse，不能用错误时间差冒充 |
| computeMs | Worker 内 aggregateGrid 的耗时 |
| mainThreadBlocked | 浏览器 Long Task 次数、总时长、最大值；支持时记录 PerformanceObserver longtask；另用 RAF/heartbeat gap 测响应性 |
| resultBytes | 实际唯一输出 buffers byteLength 总和（去重），不含对象元数据 |
| peakRssMiB | Node 隔离进程 maxRSS/1024，包含 fixture、Node 运行时、GC；标注平台口径 |
| browserMemory | 浏览器可用堆/进程采样，标注支持性和是否峰值；不能拿 JS heap 当总内存 |
| correctness | accepted、cellCount、pointCount 合计、输出校验摘要、成员数 |

如无法读取 Long Task API 或浏览器内存，明确 unsupported，并使用实际可测的 RAF gap 或进程信息；不填写 0。冷启动和稳态分开：本设计每次任务创建 Worker，因此每次均有启动成本；同步 warm-up 可测算法稳定性。每 case 至少 1 次预热（不计入），5 次有效测量，报告 median、min/max；对 50 万主场景与真实浏览器关键路径建议 10 次或以上，P95 采用明确 nearest-rank 计算并标注样本量（5 次 P95 即 max，不能假装统计稳定）。使用同一环境、固定浏览器前台标签、记录 CPU/内存/OS/Node/浏览器版本、构建模式、是否 DevTools/电源模式；fixture 生成在计时前，GC 方式一致。RSS 峰值用每场景隔离子进程，标明包含输入创建；不能通过只看 GC 后 heap 声称峰值下降。

建议输出字段：`commit, seed, N, distribution, CRS, F, M, membership, mode, repeat, C, accepted, buildMs, aggregateMs, workerTotalMs, postMessageMs, fetchAndParseMs, computeMs, resultBytes, peakRssMiB, longTaskCount, maxLongTaskMs, rafGapP95Ms, checksum`。不适用字段 null，不填造数据。

### 12.4 验收目标（不是现有实测）

下表是开发预算，G2/G3 应在实际环境确认，不允许通过改门槛冒充通过；若未达标，定位热点、提交证据，按 Skill 决定是否需要再优化或用户批准接受限制。以普通桌面 Chromium/Node 为参照，不承诺所有设备。对于 50 万 unique，C=N，排序和输出内存均是实际业务成本，不得与 clustered 直接比较成性能退化。

| 指标 | 目标 |
| --- | --- |
| 正确性 | 所有计数守恒，oracle 与同步/Worker 结果一致，缺失和边界语义完全一致；强制门禁 |
| 10 万 uniform M6 同步核心 | median <= 300 ms（目标） |
| 50 万 clustered M6 同步核心 | median <= 1,000 ms（目标） |
| 50 万 uniform M6 同步核心 | median <= 1,500 ms（目标） |
| 50 万 unique M6 同步核心 | median <= 2,500 ms（目标） |
| 50 万 M6 Worker URL/packed transfer | compute 与同环境同步语义一致；端到端开销分项报告，目标计算不明显退化（例如 <= 同数据同步 core median×1.5 + 150ms；URL 网络解析单列，不计入该计算预算） |
| 主线程响应 | URL/packed transfer 路径不执行同步 N 点遍历，聚合阶段不引入明显长任务；目标 max main-thread task < 50ms、RAF P95 gap <= 32ms（60Hz 前台且环境稳定时）；无法归因的基线噪声需说明 |
| 50 万内存 | 无 OOM；生产缓冲区受限；报告 Node RSS、结果字节数与 Worker 输入模式；50 万 unique M6 需在默认预算内 |
| membership | 默认无成员分配；开启时额外输出符合 CSR 字节公式，时间/内存差异报告 |
| 可取消 | 运行中取消后及时 reject 且实际 Worker terminate；目标前台 100ms 内可观察，浏览器事件调度限制须说明 |

不把绝对 ms 阈值直接塞入默认 Vitest 单测，避免 CI 抖动。功能正确性、资源清理、预算检查是确定性测试；性能用显式 benchmark 命令，正式交付必须实际执行并报告。若 inline GeoJSON clone 造成长任务，不否定 Worker URL/packed 路径，也不能宣称 inline 已流畅；README 给出大数据推荐输入方式。不能把生成大对象 fixture、GeoJSON 下载或结果表格 DOM 渲染计入纯核心时间后再和核心预算比较。

### 12.5 性能优化顺序

1. 基准定位 projection/属性读取/Map 分桶/累加/排序/输出/clone；先查 C、F、M 与实际 RSS。
2. 仅在热点有证据时优化：合并 field reads、减少临时对象、SoA 扩容、输出复用计数列、避免多余排序及完整 GeoJSON 转换；不凭想象引入空间树或 WASM。
3. 评估字符串 Map vs 双层 Map、数组排序 vs typed index 排序，依据同输入 A/B 选择。不要为 50 万稀疏数据特殊作弊。
4. 性能改动后重新跑 oracle、同步/Worker 等价、边界及内存测试。保留真实失败和前后对照。

## 13. 独立浏览器示例及交付体验

新建 `examples/spatial-analysis`（仅作为独立 SDK 消费与浏览器性能夹具）。不依赖 OpenLayers、Vue UI 或 GIS Runtime，不做地图 UI 重构。建议一个简单 HTML 页面：选择数据规模（1/10/50 万）、分布、指标规模、cellSize、membership、sync/worker URL/inline/packed 模式；运行、取消按钮；显示输入/接受/非法/格数、耗时分项、前若干格的统计、专题图例摘要、错误信息。合成数据固定 seed，URL fixture 可按需生成在忽略目录，不提交巨大 50 万 GeoJSON。

页面只展示少量结果（例如前 20 格），不得默认生成 50 万 DOM 行或 Polygon。可以选择绘制小数据的简洁 Canvas 网格示意，但不要求任何渲染实现；主要验收是 Worker 实际生产路径、取消和性能。运行中禁用不合适操作或按 latest-wins 处理；取消后不显示旧结果为新结果。对 benchmark fixture 生成与测量本身的 UI 阻塞单独记录。若自动化浏览器工具可用，提供可重复脚本/页面参数以及真实运行日志；无法自动化则按 Skill 进行实际浏览器手动验证并记录，不用 mock 替代。

Node 示例演示纯 TS SDK 的 ESM dist 消费；浏览器示例演示可选 worker 子入口；两者都使用 README 指定命令，从干净构建验证。建议命令（按实际 package scripts 核对）：

```bash
pnpm --filter @gis-kit/spatial-analysis build
pnpm exec vitest run packages/spatial-analysis/test
pnpm --filter @gis-kit/spatial-analysis benchmark
pnpm --filter @gis-kit/example-spatial-analysis build
# 按示例 README 启动生产 preview，执行浏览器 benchmark
pnpm check
```

## 14. Codex 分阶段任务表

按依赖执行，任务通过 G4 才解锁后继；在 `.workflow` 使用真实任务编号映射，禁止伪造状态。所有任务应有 AC、改动范围、测试、真实退出码与证据路径。以下任务 ID 为本设计的业务追踪 ID，不取代 Skill 模板。

| ID | 优先级 | 依赖 | 任务及具体改动 | 完成标准 |
| --- | --- | --- | --- | --- |
| SA-00 | P0 | — | 检查 HEAD/工作区/Phase1 状态、项目指令与 Skill，建立 run，核对工程配置及已有测试 | G1–G3 有效；记录实际版本、命令、基线，不覆盖已有工作 |
| SA-01 | P0 | SA-00 | 创建 spatial-analysis workspace、纯入口、types/errors、TS 配置、Vitest alias；先写手算 oracle 与 fixture 工具 | 新包 Node typecheck/build，空/错误入口测试；范围和依赖正确 |
| SA-02 | P0 | SA-01 | 实现 grid-spec / 投影 / 输入 reader / extent / 限额；测试坐标边界 | TC-G/I，通过已知投影参考；严禁单位猜测 |
| SA-03 | P0 | SA-02 | metric-plan + sparse accumulator，单次分桶、多字段共享，count/sum/avg/min/max，错误及内存保护 | TC-M/手算/随机 oracle；计数守恒，字段读取次数可验证 |
| SA-04 | P0 | SA-03 | finalize、稳定排序、GridResult、query、CSR membership | TC-R/O；结果可消费、无多余数据拷贝，正确性和预算测试 |
| SA-05 | P0 | SA-04 | Node benchmark 第一轮：1/10/50万，3 分布、2 规模、membership、GeoJSON 投影 | 原始输出与环境记录；结果守恒；确认热点，不先调阈值 |
| SA-06 | P0 | SA-04 | 实现 browser worker 子路径、协议、URL fetch、transfer、cancel/timeout/dispose | TC-W01~06/10，dist 产物正确；无重复算法 |
| SA-07 | P1 | SA-04,SA-06 | 独立示例、Thematic 跨包验证、生产 preview | AC-06、TC-W07~09；URL/inline/packed 真实执行，图例缺失语义正确 |
| SA-08 | P0 | SA-05,SA-07 | 完成浏览器与 Node 性能矩阵，A/B，必要局部优化 | AC-07，所有真实数据和口径；未达预算按风险处理，不篡改基线 |
| SA-09 | P0 | SA-08 | 完善 README/API/限制，根包清单、锁文件、集成验证 | `git diff --check`、`pnpm check`、生产构建与 Node/浏览器消费真实结果 |
| SA-10 | P0 | SA-09 | 独立最终审查，核对 AC、范围、测试、资源及性能数据；修复阻断缺陷并重验 | G5–G7 有效，delivery.md 明确 completed/partial/blocked；停止本阶段 |

### 14.1 阶段性停止条件

- 核心正确性未通过，停止 Worker/性能优化依赖任务；不能为性能绕过数据校验。
- 工程环境问题、真实浏览器无法运行、独立审查不可用，按 Skill 标记阻塞或申请替代，不将未执行验证写为 PASS。
- 默认预算不能覆盖 50 万基准，先定位内存/算法，必要时回到设计审批；不偷偷降低规模、移除指标或关闭必要功能。
- 若发现必须修改 Core / Adapter / Thematic 公共契约才能继续，停止受影响任务并说明为什么；本设计特意选用独立 SDK + 普通观测数组，无需这类变化。不要自动开启下一轮架构重构。
- 本阶段完成后不实现 GridWebGLLayer / Grid Plugin。交付给下一阶段的只包括 GridResult 契约、实测数据、限制和消费示例。

## 15. 最终验收清单

### 15.1 API / 正确性

- [ ] `@gis-kit/spatial-analysis` 在 Node 环境直接 import，不依赖 DOM/OL/Vue/Core。
- [ ] 输入 GeoJSON / xy / packed-xy 支持，CRS 及单位明确，拒绝不合法数据；坐标边界和负数正确。
- [ ] grid origin 稳定；稀疏结果排序、id、bounds、查询和 CSR 正确；默认无成员开销。
- [ ] 多指标同一次分桶、按字段共享累加；count 与 pointCount 区分；缺失/非法计数守恒。
- [ ] 不隐式数值转型、无 Infinity 输出、溢出与精度问题可诊断；原始输入不修改（显式 Worker transfer 例外）。
- [ ] Thematic 直接消费指标普通数组，noData/null 和常量场景符合现有语义。

### 15.2 Worker / 性能

- [ ] 真实浏览器生产 Worker chunk 可以加载，URL 方式在 Worker 下载和解析；同步结果与 Worker 一致。
- [ ] clone/transfer 所有权明确；transfer list 去重；取消/超时/故障/销毁/旧消息处理正确；无未处理 rejection。
- [ ] 1/10/50 万三分布、多指标、membership、投影、Worker 输入方式全部有可重跑实测数据及环境说明。
- [ ] 正确性检查贯穿 benchmark，记录端到端、主线程、内存及结果大小；性能预算未达标明确处理，不伪造结论。

### 15.3 工程 / 交付

- [ ] 全仓 `pnpm check`、`git diff --check`、新增包 dist/示例构建与真实消费；不降低已有门禁。
- [ ] 文档包含 API、坐标系与误差、指标定义、Worker 所有权、内存/输入限制、benchmark 运行方式。
- [ ] `.workflow` 记录符合现行 Skill，独立审查覆盖正确性/资源/性能/范围；无未经批准的依赖或无关重构。
- [ ] 未修改现有 Runtime/Adapter/UI/Sector 公共契约；未擅自提交或推送。

## 16. 最终交付报告模板（内容要求）

实际报告使用仓库 Skill 模板，本节只列本任务特有字段，不创建第二套记录系统。

1. 实际基线 commit、最终 diff 范围、Skill run ID、任务状态、是否存在未提交的用户改动。
2. AC-01~08 对应真实源码、测试、运行证据。列出 test 数量、失败、跳过及原因；不能复制上次 359 项结果当作本次结果。
3. API 最终形态、与本文差异及批准记录、CRS/格网边界说明。
4. 实际 benchmark 表：N、C、F/M、distribution、mode、membership、median/P95、内存及正确性摘要，注明样本量与环境。记录最有价值的优化 A/B；若未优化，说明原因。
5. Worker 生产路径、取消和恢复证据、传输所有权测试；浏览器不可用明确 blocked。
6. 已知限制（投影米、无真实等面积格网、无增量、无高阶统计、URL 完整 JSON 解析、极端内存上限等）、性能预算未达标项和建议后续事项。
7. 结论 completed / partial / blocked；G1–G7 按真实状态；不自动执行 Phase 3。

## 17. 后续演进（不属于当前实施）

阶段三可基于本 SDK 开发 GridWebGLLayer 和 Runtime Plugin；先验证网格结果列式布局、属性与图例接入，再考虑 GPU 实例化、视口裁剪和 LOD。将来若确实需要空间抽稀、H3、IDW、等值线，按真实消费场景设计独立模块，并优先复用成熟算法；不为未知需求预先引入通用 SpatialOperationRegistry。

本次完成标志不是「写了一个网格算法」，而是**空间聚合结果正确、可独立复用、可在大数据 Worker 路径执行、可测量、可直接供后续图层消费**。
