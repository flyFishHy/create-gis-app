# SectorWebGLLayer 技术设计：OpenLayers + TypeScript

> 版本：v1.0（技术设计稿）  
> 日期：2026-11-28  
> 目标规模：20 万～50 万条 GeoJSON Point 小区工参记录  
> 技术基线：OpenLayers 10.11.x、TypeScript、WebGL2、Web Worker、Flatbush  
> 定位：独立的通信工参扇区图层，可集成到普通 OpenLayers 项目；不依赖 Vue、Three.js 或业务看板框架。

## 0. 设计结论与约束

本文是此前 `sector-tile-layer-design.md` 讨论方案的 WebGL2 方向修订稿，不是对现有代码的审计。原 CanvasTile / OffscreenCanvas 方案不再作为默认渲染路径。现有数据预处理规则和 CPU 空间拾取思路可以复用。

| 事项 | v1 决策 |
| --- | --- |
| 输入 | GeoJSON FeatureCollection<Point>，默认 WGS84 经纬度 |
| 渲染 | 自定义 OpenLayers Layer + 原生 WebGL2 Instancing |
| 扇区形状 | 实心扇区，0° 北、90° 东；不是环形扇区，也不是实际无线传播覆盖 |
| 多频点 | 坐标 + 方位角分组，唯一频点降序，最多三圈（可配置 1～3） |
| 超限频点 | 不生成渲染实例、不参加拾取，但保留业务记录 |
| 同频点重复 | 默认合为一个绘制实例，保留全部记录关联；数值图例默认最大值记录优先 |
| 绘制顺序 | 空间块稳定顺序 → 方向组稳定顺序 → 外圈、中圈、内圈；每个实例填充与边框一起绘制 |
| GPU Buffer | 数据版本内常驻，地图平移/缩放/旋转不重建、不上传实例 Buffer |
| 视口裁剪 | CPU 空间块级裁剪；边界块允许少量视口外实例提交 GPU，最终由 GPU clip 裁剪 |
| 拾取 | Flatbush 粗筛 + CPU 几何精判，返回全部命中记录，按实际绘制顺序逆序 |
| LOD | v1 不做方格聚合、抽稀、强制最小像素或多图层切换；先实测 |
| 过滤 | 过滤后重新分组与排圈；异步构建新快照，不在地图交互热路径执行 |
| 投影 | v1 仅 EPSG:3857 视图，输入 EPSG:4326；不支持多世界复制和跨日期变更线数据 |

**核心不变量**：同一数据快照中，渲染、拾取、图例颜色、圈层、绘制顺序必须一致；地图视图变化不改变业务快照。性能目标需要在目标设备上验证，不能以 50 万实例必然达到 60 FPS 为前提。

本设计主动做出的两个可调整决定：使用数值最大值代表重复频点、过滤后重新排列圈层。前者延续此前最大指标最后可见的业务思路，但半透明重复绘制的视觉结果并不完全等价；后者可能使低频圈层晋升或原本超限的频点出现。需要由业务验收确认。本文不强制建设插件体系、复杂 Manager 或通用 GIS 渲染框架。

## 1. 目标与非目标

### 1.1 功能目标

- 一次加载 50 万条静态或低频更新的工参记录，避免创建同等数量的 OL Feature / Polygon。
- 支持不同方位角、频点、多圈半径、波束角、填充色、描边、透明度。
- 支持图例切换、属性过滤、显隐、透明度、zIndex、点击、重叠候选列表和单实例高亮。
- 支持地图连续缩放（包括小数 zoom）、拖动、旋转、尺寸变化。
- 视口外空间块不提交绘制，不因地图移动而重排实例数组。
- 对输入异常、数据更新竞争、WebGL context lost、移除图层和销毁具备明确处理。

### 1.2 非目标

- 不实现真实 RF 覆盖仿真、扇区地理围栏或精确测地线分析。
- 不做 MVT、CanvasTile、ImageBitmap 瓦片缓存、动态 GPU LRU、GPU Picking framebuffer。
- 不默认构建 Overview 聚合网格、方向抽稀或缩放自动隐藏数据。
- 不在 v1 支持频繁单条编辑、通用 arbitrary shader、任意地图投影及 WebGL1 fallback。
- 不在图层内部创建 Popup、Vue 组件、图例面板或属性面板；UI 由业务接入。

## 2. 整体架构

```mermaid
flowchart TD
  A[GeoJSON URL / 对象] --> B[Worker: 解析、校验、坐标归一化]
  B --> C[按坐标和方位角分组]
  C --> D[频点排序、截断、代表记录选择]
  D --> E[CPU Snapshot: TypedArray + 属性映射]
  E --> F[空间块组织 + 局部坐标]
  E --> G[Flatbush 实例包围盒索引]
  F --> H[WebGL2 Buffer / VAO 初始化]
  I[OL FrameState] --> J[View Transform / Chunk Culling]
  H --> K[Instanced Draw]
  J --> K
  K --> L[独立 WebGL Canvas]
  M[Map singleclick] --> N[Flatbush + 精确扇区命中]
  G --> N
  E --> N
  N --> O[业务候选列表 / 属性面板]
  O --> P[Selection Highlight]
  P --> K
```

### 2.1 职责划分

| 模块 | 职责 | 不负责 |
| --- | --- | --- |
| SectorWebGLLayer | OL Layer 接入、公开 API、快照提交、生命周期 | 实例数学计算和 UI |
| data/prepare | Worker 中处理 GeoJSON、校验、排序和圈层 | GL 调用 |
| data/snapshot | CPU TypedArray、业务记录映射、版本 | 地图事件 |
| spatial/chunks | 空间块布局和可见性查询 | GL 资源释放 |
| spatial/picking | Flatbush、精确距离检测、命中排序 | 弹窗和选择 UI |
| render/renderer | Canvas、GL program、VAO/VBO、Draw Call、资源清理 | 业务分组 |
| render/transform | OL 视图到 NDC 的变换、像素比例 | 业务状态 |
| style/legend | 图例校验、数值/枚举颜色解析 | 空间计算 |

### 2.2 两条独立路径

初始化或数据变化：解析 → 分组 → 生成快照 → 构建索引 → 上传 GPU → 原子提交。

每帧视图变化：读取 FrameState → 更新视图 Uniform → 选可见 Chunk → 绑定已有 VAO → drawArraysInstanced。禁止从此路径触发数据预处理、频点排序、索引重建或实例 Buffer 上传。

## 3. 公开 API（尽量简单）

### 3.1 TypeScript 契约

以下代码是实现契约与参考片段，不是已编译运行的完整 SDK。使用项目现有 `@types/geojson`、OL 及 Flatbush 版本锁定依赖。

```ts
import type { FeatureCollection, Point } from 'geojson';
import type { Pixel } from 'ol/pixel.js';
import type OlMap from 'ol/Map.js';

export type CellProperties = Record<string, unknown>;
export type CellGeoJSON = FeatureCollection<Point, CellProperties>;
export type CellData = CellGeoJSON | string; // URL（不是 JSON 字符串）
export type CellId = string | number;

export interface SectorFields {
  id?: string;
  azimuth: string;
  frequency: string;
}

export interface SectorGeometryOptions {
  radius?: number; // 地面米，默认 100
  ringGap?: number; // 地面米，默认 30
  maxRings?: 1 | 2 | 3; // 默认 3
  angles?: readonly number[]; // 默认 [60, 45, 30]，1～3 项
}

export type SectorLegend =
  | {
      type: 'range';
      field: string;
      items: readonly { min: number; max: number; color: string }[];
      defaultColor?: string;
    }
  | {
      type: 'category';
      field: string;
      items: readonly { value: string | number; color: string }[];
      defaultColor?: string;
    };

export interface SectorStyle {
  fillColor?: string; // 默认 #2563eb；无图例/缺失值时备用
  fillOpacity?: number; // 默认 0.8
  strokeColor?: string; // 默认 #334155
  strokeWidth?: number; // CSS px，默认 1；0 关闭
  strokeOpacity?: number; // 默认 1
  legend?: SectorLegend | null;
}

export interface SectorLayerOptions {
  fields: SectorFields;
  geometry?: SectorGeometryOptions;
  style?: SectorStyle;
  visible?: boolean;
  opacity?: number;
  zIndex?: number;
}

export interface SectorPickOptions {
  hitTolerance?: number; // CSS px，默认 3
  overlap?: 'all' | 'topmost'; // 默认 all
}

export interface SectorPickHit {
  instanceId: number; // 快照内有效
  recordId: CellId;
  frequency: number;
  ringIndex: number;
  azimuth: number;
  properties: Readonly<CellProperties>;
  representative: boolean;
}

export interface SectorPickResult {
  version: number;
  hits: readonly SectorPickHit[];
}

// 只支持可结构化克隆的声明式过滤，不允许传 JS predicate 给 Worker。
export interface SectorFilter {
  frequencies?: readonly number[];
  conditions?: readonly (
    | { field: string; op: 'in'; values: readonly (string | number)[] }
    | { field: string; op: 'range'; min: number; max: number }
  )[];
}
```

公开类继承 `ol/layer/Layer.js`，除 OL 自带的显隐、透明度、zIndex 方法外，仅提供以下业务方法：

```ts
// 签名摘要，不是直接复制编译的 class 声明。
setData(data: CellData): Promise<void>;
setGeometry(options: Partial<SectorGeometryOptions>): Promise<void>;
setStyle(style: Partial<SectorStyle>): Promise<void>;
setFilter(filter: SectorFilter | null): Promise<void>;
pick(map: OlMap, pixel: Pixel, options?: SectorPickOptions): SectorPickResult;
setHighlight(recordId: CellId | null): void;
getRecord(recordId: CellId): CellProperties | undefined;
dispose(): void; // 继承 OL 公共 dispose，内部重写 disposeInternal
```

- `setData` 负责替换数据，异步 resolve 时新快照已可绘制；不在构造函数里隐式启动网络请求。
- `setStyle` 浅合并样式，`legend: null` 显式清空；修改图例不要求调用者再次 setData。
- `setGeometry` 合并并校验，可能触发空间索引及实例重建。
- `setFilter(null)` 清空过滤；`frequencies: []` 表示匹配不到任何频点；字段条件为 AND。
- `pick()` 返回同步查询结果；业务层统一监听地图 click，不为每个图层自动绑定监听。
- 所有异步 API 遵循 latest-wins：被更新请求替代的 Promise 以 AbortError 结束；错误不清空上一可用快照。
- 合法更新基于当前期望配置合并。加载数据时发出的样式或几何更新应用于该待加载数据。提交失败后恢复已提交的配置。
- `instanceId` 不允许跨快照持久化，高亮与业务选择使用稳定 recordId。
- Worker、Chunk 容量、GL 细分参数、内部 Buffer 结构不暴露为常规业务配置。

### 3.2 使用示例

```ts
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { fromLonLat } from 'ol/proj.js';
import { unByKey } from 'ol/Observable.js';
import { SectorWebGLLayer } from './sector';

const map = new Map({
  target: 'map',
  view: new View({
    projection: 'EPSG:3857',
    center: fromLonLat([108.95, 34.26]),
    zoom: 13,
    multiWorld: false
  })
});

const layer = new SectorWebGLLayer({
  fields: {
    id: 'cellId',
    azimuth: 'azimuth',
    frequency: 'frequency'
  },
  geometry: {
    radius: 100,
    ringGap: 30,
    maxRings: 3,
    angles: [60, 45, 30]
  },
  style: {
    fillOpacity: 0.8,
    strokeColor: '#334155',
    strokeWidth: 1,
    legend: {
      type: 'range',
      field: 'rsrp',
      items: [
        { min: -140, max: -110, color: '#ef4444' },
        { min: -110, max: -95, color: '#f59e0b' },
        { min: -95, max: -60, color: '#22c55e' }
      ],
      defaultColor: '#94a3b8'
    }
  },
  zIndex: 20
});

map.addLayer(layer);
await layer.setData('/data/cells.geojson');

const clickKey = map.on('singleclick', (event) => {
  const result = layer.pick(map, event.pixel);
  if (result.hits.length === 0) {
    layer.setHighlight(null);
    return;
  }
  if (result.hits.length === 1) {
    layer.setHighlight(result.hits[0].recordId);
    // 业务 UI：显示属性面板
    return;
  }
  // 业务 UI：显示重叠候选列表，用户选择后 setHighlight(recordId)
});

await layer.setFilter({ frequencies: [3500, 2600, 1800] });

// 页面卸载时：先解绑业务事件，再移除和销毁图层。
function teardown() {
  unByKey(clickKey);
  map.removeLayer(layer);
  layer.dispose();
}
```

如果项目已有图例 Schema，应在 style/legend 中提供适配函数；不要在外部和内部同时维护两套图例真值。`range` 采用左闭右开 `[min, max)`，不自动将最后一个区间改为闭区间；缺失、非数字和未匹配值使用默认色。区间重叠、反向区间、非法颜色在进入 Worker 前报错。

## 4. 数据处理与多频点圈层规则

### 4.1 校验和归一化

- 输入必须是 Point；coordinates 前两项为有限数字，经度 [-180,180]、纬度在 Web Mercator 有效范围内（约 ±85.05113°）。不默默 clamp 越界记录。
- GeoJSON 按 `[lon, lat]` 读取；投影后不得再次 fromLonLat。
- 方位角允许有限数值，归一化为 `[0,360)`，360° 等于 0°；频点必须有限且大于 0。可接收非空数字字符串，拒绝 `null`、布尔、空字符串、NaN 和 Infinity。
- 频点用于数值排序，假设来自同一个可比较的频点编码体系；不同制式的 ARFCN/NR-ARFCN 若不能直接比较，应先由业务映射为统一数值（如 MHz），不做隐式换算。
- 默认坐标按 6 位小数归一化（约 0.1 米纬向量级），方位角按 0.1° 量化，均为内部常量。组内统一使用归一化坐标和方位角，避免同一圈层几何微小偏移。相邻量化格边界不是距离聚类，必要时由业务提供站点清洗。
- id 优先 `properties[fields.id]`（如配置）、其次 GeoJSON feature.id、最后使用输入行号生成快照内 ID。重复业务 ID 不得静默覆盖：标记冲突，要求业务修复或拒绝新数据。使用稳定业务 ID 才能跨全量刷新保持选择与排序。
- 非法几何或字段记录跳过，返回分类统计和少量错误样本；顶层格式不合法直接拒绝。保留有效记录，包括过滤掉和超限的记录。

```ts
function parseFinite(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  if (typeof value === 'string' && value.trim() === '') return;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function normalizeAzimuth(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return ((rounded % 360) + 360) % 360;
}
```

### 4.2 分组定义

逻辑关系如下，不要求每一层建立一个长生命周期 JS 对象：

```text
CellRecord (原始业务记录)
  -> SiteKey (经纬度归一化)
    -> DirectionGroup (SiteKey + azimuth)
      -> FrequencyBucket (唯一频点 + 关联记录列表)
        -> RenderInstance (最多 maxRings 个 / 方向组)
```

处理顺序：先业务过滤，再按坐标、方位角分组；组内按唯一频点数值降序取前 N 个；最后分配圈层和代表记录。不是对所有记录排序后直接取前三条。

| 频点 | 原始记录数 | 排序 | 半径（100 + 30 × i） | 角度 | 绘制 |
| --- | ---: | ---: | ---: | ---: | --- |
| 3500 | 2 | 0 | 100m | 60° | 内圈，1 实例 |
| 2600 | 1 | 1 | 130m | 45° | 中圈，1 实例 |
| 1800 | 3 | 2 | 160m | 30° | 外圈，1 实例 |
| 900 | 1 | 3 | — | — | 不绘制 |

7 条业务记录，3 个绘制实例；拾取可能返回多个业务记录。若最大圈数为 2，只绘制 3500 和 2600。若 3500 被过滤掉，2600、1800、900 分别成为新内、中、外圈。

```ts
const frequencies = [...frequencyBuckets.keys()]
  .sort((left, right) => right - left)
  .slice(0, maxRings);

for (let ringIndex = 0; ringIndex < frequencies.length; ringIndex++) {
  const frequency = frequencies[ringIndex];
  const radiusMeters = radius + ringIndex * ringGap;
  const angleDegrees = angles[Math.min(ringIndex, angles.length - 1)];
  // 生成一个实例并关联当前 bucket 中全部通过过滤的记录。
}
```

默认半径 100m、间距 30m 是示意尺寸，不是行业标准。校验 radius > 0、ringGap >= 0、angles 1～3 项且每项在 (0,180] 度内；极端半径应按产品数据域限制，避免地球尺度符号。

### 4.3 同频点的代表值和顺序

- 数值区间图例：取有限数值最大值记录作为代表，缺失值排在有效值之后；相同值按稳定 ID 决定代表（ID 比较使用确定性的类型与码点排序）。例如 -85 > -95 > -105，展示 -85 对应色。
- 枚举图例或无图例：默认取稳定 ID 排序首条记录，不擅自对类别做大小比较。
- 一个实例只有一份填充色；关联记录不丢失，拾取时代表记录排在该实例其他记录之前。
- 此策略等价于历史不透明、同几何、最大指标最后绘制的最终可见颜色，但不等价于多次半透明叠加。若业务强制保留每条记录的叠加色，需要另立需求，不能保持“每方向组最多三实例”的约束。

### 4.4 坐标、半径与投影

v1 采用局部平面扇形近似，GPU 与 CPU 使用同一几何公式。EPSG:3857 的单位虽然是米，但不是处处等于地面米；在纬度 φ 附近，投影半径近似 `Rprojected = Rground / cos(φ)`。例如西安纬度约 34°，100 地面米约 121 投影米。

使用 OL `fromLonLat` 计算中心，半径由局部比例近似换算。它适合数百米的小区示意符号；半径特别大或有严格测地线精度要求时应改用测地线几何，不属于本版本。

方位角 θ 从北顺时针，投影 Y 向北：

```text
forward = (sin θ, cos θ)
right   = (cos θ, -sin θ)
world   = center + right * localX + forward * localY
```

屏幕上的方向随 OL 旋转矩阵自然旋转，不在 Shader 中再次叠加地图 rotation。

## 5. CPU 数据模型与内存组织

### 5.1 快照

```ts
import type { Extent } from 'ol/extent.js';

interface SectorSnapshot {
  version: number;
  count: number;
  centerX: Float64Array;
  centerY: Float64Array;
  radius: Float32Array; // EPSG:3857 投影米，使用与 GPU 相同舍入
  azimuth: Float32Array; // degree
  halfAngle: Float32Array; // radians
  frequency: Float64Array;
  ringIndex: Uint8Array;
  representativeRow: Uint32Array;
  recordOffsets: Uint32Array; // count + 1，CSR 索引
  recordRows: Uint32Array; // 对应原始有效记录行号
  fillRgba: Uint8Array; // count * 4
  drawRank: Uint32Array; // 最终静态绘制序号
  chunks: readonly SectorChunkData[];
  indexBuffer: ArrayBuffer | null; // 空快照时 null
}

interface SectorChunkData {
  id: number;
  origin: readonly [number, number]; // Float64 JS number
  extent: Extent; // 全部实例几何 bbox 并集，不含屏幕描边
  start: number; // 最终绘制序中的起始实例位置
  count: number;
  geometryData: Float32Array; // 6 floats / instance
}
```

采用 CSR（compressed sparse row）避免每个实例创建一个 `recordIds: number[]` 对象。实例 i 的记录范围为 `[recordOffsets[i], recordOffsets[i+1])`。内部 `row` 是 Uint32 索引，业务字符串 ID 保存在独立属性存储中，禁止将业务长整数强制截断为 Uint32。JS number 无法精确表示的整数应由后端按字符串传输。

`PropertyStore` 不是渲染热路径：保存业务 ID、属性列或原始有效属性对象；建立 ID → row 和 row → 当前 instance 的映射，未绘制记录使用 sentinel。对象输入若调用者仍持有原始 GeoJSON，内存不会因图层释放引用而自动下降。

CPU 快照中的实例数组与 GPU 的排列采用同一稳定顺序（chunk → group → 外到内）。Flatbush ID 与实例数组下标对应。快照构造结束后视为不可变；图例局部更新可创建颜色/代表记录列的新版本并复用其余几何列。

### 5.2 GPU 实例布局

默认分两个 Buffer，便于只更新颜色，不重传几何。

| Buffer | 属性 | 类型 | 字节 / 实例 |
| --- | --- | --- | ---: |
| geometry | localX, localY | float32 × 2 | 8 |
| geometry | radiusProjected | float32 | 4 |
| geometry | sinAzimuth, cosAzimuth | float32 × 2 | 8 |
| geometry | halfAngle | float32 | 4 |
| geometry | localX、localY 的舍入残差 | float32 × 2 | 8 |
| color | RGBA | uint8 × 4, normalized | 4 |
| 合计 | | | **36** |

半径、方位角 sin/cos、半角由 Worker 计算一次；不在每次地图缩放中重复计算。GPU 不需要频点、原始 ID、业务属性和图例对象，除非后续功能确实需要它们。

| 实例数 | 单份 GPU 实例属性估算（36 B/实例） |
| ---: | ---: |
| 100,000 | 3.6 MB |
| 200,000 | 7.2 MB |
| 500,000 | 18.0 MB（约 17.17 MiB） |

基础几何、VAO、驱动副本、Framebuffer、浏览器合成、CPU 数组、索引及 Worker 中间对象另外计费。双快照切换期间 GPU 实例属性可能暂时接近 36 MB；GeoJSON 文本和属性对象往往比实例 Buffer 更占内存。

50 万原始记录最多生成 50 万实例（每个实例至少对应一条记录，不额外虚构频点），不应按 150 万实例预算，除非未来引入额外复制规则。

## 6. Worker 数据处理

建议使用 Vite 支持的模块 Worker：

```ts
const worker = new Worker(
  new URL('./data/sector.worker.ts', import.meta.url),
  { type: 'module' }
);
```

### 6.1 请求和响应

```ts
type WorkerRequest =
  | { type: 'load'; requestId: number; data: CellData; config: PrepareConfig }
  | { type: 'rebuild'; requestId: number; config: PrepareConfig }
  | { type: 'recolor'; requestId: number; baseVersion: number; style: SectorStyle }
  | { type: 'cancel'; requestId: number };

type WorkerResponse =
  | { type: 'ready'; requestId: number; snapshot: SectorSnapshot; stats: PrepareStats }
  | { type: 'colors'; requestId: number; baseVersion: number;
      fillRgba: Uint8Array; representativeRow: Uint32Array }
  | { type: 'error'; requestId: number; message: string };
```

`PrepareConfig/PrepareStats` 为内部标准化类型；统计输入、有效、过滤、超限、重复、实例、块数量及各阶段耗时。Worker 保存有效原始数据的列式记录/属性存储，用于后续过滤和几何更新；主线程持有拾取需要的快照以及属性查询所需数据。两侧保留的字段必须做内存预算，优先只将必要属性和字符串表复制给主线程；v1 为同步 getRecord/pick 可接受一份属性副本，但不得同时长期保留整份 GeoJSON 对象、OL Feature 与多份属性副本。若真实属性非常多，再评估异步详情查询（API 变更需独立决策）。

### 6.2 传输和取消

- URL 输入优先 Worker `fetch(url, {signal})` + JSON 解析，避免在主线程 parse 大 JSON。
- 对象输入会结构化克隆，20～50 万对象的 clone 可能卡主线程；大规模生产推荐 URL。也可由业务传 URL 对应的二进制协议作为后续扩展。
- Worker 将快照 TypedArray 的 ArrayBuffer 和 Flatbush.data 作为 Transferable 发送；同一个 buffer 只加入 transfer list 一次。Transfer 后原 buffer detached，不能继续读；Worker 需要保留的原始记录或颜色重建映射不能被 transfer 掉。
- fetch 可以 AbortController 取消；同步 JSON.parse 或同步排序不可被消息立即打断。长循环可分批让出事件循环并检查取消；即使旧任务无法即时结束，也必须按 requestId 丢弃过期响应。不要宣传 Worker 取消能中断任意同步计算。
- 不启用 SharedArrayBuffer，不依赖 COOP/COEP，不创建固定多 Worker 池。先验证单 Worker 足够。
- Worker 不能使用 OL Map 或访问 DOM，也不创建 WebGL 上下文；主线程负责渲染。

### 6.3 快照原子提交

旧 CPU/GPU 快照在新数据准备期间继续可见。主线程先校验版本，再分批创建新 GL 资源（例如每帧预算若干毫秒，预算需实测），完成后一次替换 `{snapshot, index, gpuResources, style}`，调用 `layer.changed()`，最后释放旧资源。拾取始终使用已提交且实际绘制的版本；不得让新索引与旧几何同时生效。新数据为空时提交空快照并清屏。

## 7. OpenLayers 接入

### 7.1 推荐路径

采用 `ol/layer/Layer.js` 的 `render` option：它接收 FrameState、返回 HTMLElement，可用自己的 WebGL2 Canvas。OpenLayers v10.11.0 源码已确认此入口以及 Composite renderer 接受无 source 的自定义图层。

不继承 OL 私有 `WebGLPointsLayerRenderer`、`WebGLHelper`；不复用底图的 WebGL 上下文。图层作为正常 managed layer 由 `map.addLayer()` 添加，使 zIndex/显隐顺序由 OL 管理。

```ts
import Layer from 'ol/layer/Layer.js';
import type { FrameState } from 'ol/Map.js';

export class SectorWebGLLayer extends Layer {
  private readonly sectorRenderer: SectorRenderer;

  constructor(options: SectorLayerOptions) {
    const renderer = new SectorRenderer();
    super({
      className: 'ol-layer ol-sector-webgl',
      visible: options.visible ?? true,
      opacity: options.opacity ?? 1,
      zIndex: options.zIndex ?? 20,
      render: (frameState: FrameState) => renderer.renderFrame(frameState)
    });
    this.sectorRenderer = renderer;
    // 校验 options；初始化数据控制器；绑定内部资源事件。
    // renderer 通过 owner callback 请求 layer.changed()。
  }

  protected override disposeInternal(): void {
    // 取消 Worker / 过期请求；解绑事件；释放 CPU 快照。
    this.sectorRenderer.dispose();
    super.disposeInternal();
  }
}
```

上述骨架刻意不包含未实现的业务方法。自定义 render option 绕过 OL 默认 LayerRenderer，`map.forEachFeatureAtPixel()` 不会自动识别内部扇区，需业务调用 `layer.pick()`。原生 `getFeatures()` / `getData()` 也不能假装返回自定义实例。

### 7.2 FrameState 适配边界

OL v10.11.0 的 FrameState 源码注明，应用层稳定使用的主要字段为 `pixelRatio`、`time`、`viewState`；`size`、`extent`、`coordinateToPixelTransform` 等为渲染内部字段。自定义 render callback 的使用本身受支持，但使用内部字段仍有版本兼容风险。把这些依赖集中在 `render/ol-frame.ts`，锁定并测试 OL 10.11.x，升级时检查转换。

```ts
interface RenderView {
  width: number; // CSS px
  height: number;
  pixelRatio: number;
  resolution: number;
  extent: Extent;
  transform: readonly number[]; // OL affine [a,b,c,d,e,f]
  opacity: number; // 当前 layerState（包含 group）
  clipExtent?: Extent; // OL 图层或图层组的裁剪范围
}
```

- 从 `frameState.size` 获取 CSS 尺寸；`frameState.pixelRatio` 获取 OL 的像素比，不直接假设 window.devicePixelRatio。
- `frameState.extent` 为旋转视图的保守 AABB，null / 无效尺寸则跳过绘制。
- 读取当前 layerState（`frameState.layerStatesArray[frameState.layerIndex]`）处理组合后的 opacity 和 extent。自定义 render 需自行落实 opacity / extent；不能仅设置 OL 属性却忽略它们。
- 图层整体 opacity 推荐应用到独立 Canvas 的 CSS opacity 一次，保留内部实例混合语义。图层组 extent 交集为空则清屏；非空时按世界坐标裁剪（轴对齐 scissor 不能精确裁剪旋转地图，可在 shader 按视图中心相对坐标执行 clip）；拾取应用相同范围。
- 若 v1 不支持某个 OL 组合行为，应明确报不支持，而非静默错画。
- v1 只支持内部 view EPSG:3857，不启用多世界复制；若项目 `useGeographic()` 或 `setUserProjection()`，不能直接把公开 map 坐标当内部坐标，拾取使用实际帧的逆仿射或显式投影转换。

### 7.3 Canvas 生命周期

```ts
const canvas = document.createElement('canvas');
canvas.className = 'ol-sector-webgl-canvas';
Object.assign(canvas.style, {
  position: 'absolute',
  left: '0',
  top: '0',
  pointerEvents: 'none'
});

const gl = canvas.getContext('webgl2', {
  alpha: true,
  premultipliedAlpha: true,
  antialias: false, // 使用 shader AA
  depth: false,
  stencil: false,
  preserveDrawingBuffer: false
});
```

返回稳定的 HTMLElement 容器（`position:absolute; width:100%; height:100%; pointer-events:none`），内部 Canvas 不重复 append 到地图 DOM；OL 负责插入和移除。只在尺寸或 DPR 变化时设置 `canvas.width/height`，每帧直接设置会重置绘图状态并可能重分配 framebuffer。CSS width/height 为逻辑尺寸，实际像素宽高为四舍五入后的 `CSS * pixelRatio`；`gl.viewport` 使用实际像素。地图尺寸变化、DPR 变化触发正常重绘，不需要更新实例属性。

在不支持 WebGL2 或 context 创建失败时，进入明确 error 状态，不偷偷创建 50 万 Polygon 作为 fallback。

## 8. WebGL2 实例化渲染设计

### 8.1 两种扇区几何方案

| 方法 | GPU 工作 | 优点 | 风险 |
| --- | --- | --- | --- |
| 共享扇形三角网格（fan） | 每实例 N+2 个顶点，N 个三角形 | 扇区内部才产生主要片元，密集大扇区可能更省填充 | 圆弧近似；任意角度顶点变换；描边和顺序需额外处理 |
| 共享紧凑矩形（quad）+ 解析扇区距离 | 每实例 4 个顶点、2 个三角形，片元计算形状 | 圆弧光滑、可变角度、CSS px 描边、一次实例内完成填充和边框 | 透明区域也有片元计算，低端 GPU / 大面积重叠可能瓶颈 |

**v1 默认建议用 quad 作为实现基线**：不是因为它在所有设备上都更快，而是它能使用同一个 program 和有序实例列表统一填充、边框、抗锯齿及多圈表达，不需要为每圈重建几何，也不会引入全局描边 pass 的覆盖顺序歧义。若 profiling 显示片元是瓶颈，再做共享 fan A/B 测试。对于已经有成熟 fan shader 的项目，也可以先选择 fan，但需遵守相同的顺序和拾取语义。两种方法都属于 Instanced Rendering，不是为 50 万小区构建 50 万 Polygon。

### 8.2 共享基础几何

```ts
// TRIANGLE_STRIP: 左下、右下、左上、右上
const quadVertices = new Float32Array([
  -1, 0,
   1, 0,
  -1, 1,
   1, 1
]);
```

设局部 y 为扇区朝向、x 为右侧，半角 α∈(0,π/2]。真实扇区范围可保守包在：`x ∈ [-R*sin(α), R*sin(α)]`、`y ∈ [0,R]`，额外扩展描边半宽和 AA 像素。Quad 比整圆外接正方形更紧凑。

### 8.3 VAO/VBO 绑定

```ts
// geometryData interleaved stride = 32 bytes
// layout location 0 是每顶点的 quad position
// locations 1..4 和 6 是每实例几何，location 5 是颜色
function initChunkVao(
  gl: WebGL2RenderingContext,
  baseBuffer: WebGLBuffer,
  geometryBuffer: WebGLBuffer,
  colorBuffer: WebGLBuffer
): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  if (!vao) throw new Error('Failed to create VAO');
  gl.bindVertexArray(vao);

  gl.bindBuffer(gl.ARRAY_BUFFER, baseBuffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.vertexAttribDivisor(0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, geometryBuffer);
  const attrs = [
    { location: 1, size: 2, offset: 0 },
    { location: 2, size: 1, offset: 8 },
    { location: 3, size: 2, offset: 12 },
    { location: 4, size: 1, offset: 20 },
    { location: 6, size: 2, offset: 24 }
  ];
  for (const attr of attrs) {
    gl.enableVertexAttribArray(attr.location);
    gl.vertexAttribPointer(attr.location, attr.size, gl.FLOAT, false, 32, attr.offset);
    gl.vertexAttribDivisor(attr.location, 1);
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, 4, 0);
  gl.vertexAttribDivisor(5, 1);
  gl.bindVertexArray(null);
  return vao;
}
```

geometryBuffer 使用 `STATIC_DRAW`；colorBuffer 若经常更新可使用 `DYNAMIC_DRAW`（usage 是提示，不是性能保证）。初始化时分配并上传，render 时只 bind VAO，不反复 vertexAttribPointer。共享 quad VBO 只创建一次；每个 chunk 一套 geometry/color buffer 和 VAO。

### 8.4 视图矩阵和坐标精度

EPSG:3857 在中国区域可达千万级，直接将绝对中心写进 Float32 会有约米级量化误差。CPU 保留 Float64，GPU 中心采用 `center - chunkOrigin` 的相对坐标。

OL 的仿射矩阵：

```text
pixelX = a * worldX + c * worldY + e
pixelY = b * worldX + d * worldY + f
NDC.x = 2 * pixelX / width - 1
NDC.y = 1 - 2 * pixelY / height
```

实例中心保存 `Float32(center - chunkOrigin)` 和它的舍入残差。CPU 计算视口中心相对块原点的偏移，再将其舍入为可由 GPU 精确读取的锚点。`u_anchor.xy` 存锚点的块局部坐标，`u_anchor.zw` 存 CPU 以双精度算出的锚点 CSS 像素。GPU 先从实例中心高位减锚点，再加中心残差和扇区几何偏移，最后乘地图线性矩阵。

图层 clip 转到同一锚点坐标系。CPU 拾取和 AABB 用高位与残差恢复中心。地图线性矩阵、CSS 视口尺寸和 resolution 每帧更新，锚点及 clip 每可见块更新。

### 8.5 Vertex Shader 参考

以下 shader 为核心算法示意，实施时补充 compile/link 检查、uniform location 管理、可选 layer clip 和完整边界测试。

```glsl
#version 300 es
precision highp float;
layout(location=0) in vec2 a_quad;
layout(location=1) in vec2 a_centerLocal;
layout(location=2) in float a_radius;
layout(location=3) in vec2 a_heading; // sin, cos
layout(location=4) in float a_halfAngle;
layout(location=5) in vec4 a_color;
layout(location=6) in vec2 a_centerLow;

uniform mat2 u_worldToPixel;
uniform vec4 u_anchor;
uniform vec2 u_viewport;
uniform float u_resolution;
uniform float u_strokeWidth;
uniform float u_aaPaddingPx;

out vec2 v_localPx;
flat out float v_radiusPx;
flat out float v_halfAngle;
flat out vec4 v_color;

void main() {
  float pad = (u_strokeWidth * 0.5 + u_aaPaddingPx) * u_resolution;
  float halfWidth = a_radius * sin(a_halfAngle);
  vec2 local = vec2(
    a_quad.x * (halfWidth + pad),
    mix(-pad, a_radius + pad, a_quad.y)
  );
  vec2 forward = a_heading;
  vec2 right = vec2(a_heading.y, -a_heading.x);
  vec2 center = (a_centerLocal - u_anchor.xy) + a_centerLow;
  vec2 worldLocal = center + right * local.x + forward * local.y;
  vec2 pixel = u_anchor.zw + u_worldToPixel * worldLocal;
  gl_Position = vec4(2.0 * pixel.x / u_viewport.x - 1.0,
                     1.0 - 2.0 * pixel.y / u_viewport.y, 0.0, 1.0);
  v_localPx = local / u_resolution;
  v_radiusPx = a_radius / u_resolution;
  v_halfAngle = a_halfAngle;
  v_color = a_color;
}
```

`u_resolution` 是投影单位/CSS px；DPR 不乘到半径或线宽两次。实际片元 AA 使用屏幕导数，适应 framebuffer DPR。若符号在极低 zoom 已小于 1px，正常允许变得不明显，不默认放大。

### 8.6 Fragment Shader：解析扇形、边框和抗锯齿

扇形由两条径向线段和一条圆弧围成。不能只判断 `atan` 与半径后直接 discard，否则边框、角点与拾取容差难以一致。使用带符号距离：内部为负，外部为正，边界为 0。

局部坐标为 `(x, y)`，圆心 `(0, 0)`，扇区沿正 y。对半角不超过 90° 的扇形，角内判断为 `y*sin(α) >= abs(x)*cos(α)`，用小容差处理 180° 浮点边界。

```glsl
#version 300 es
precision highp float;
in vec2 v_localPx;
flat in float v_radiusPx;
flat in float v_halfAngle;
flat in vec4 v_color;

uniform vec4 u_strokeColor; // straight RGBA
uniform float u_strokeWidth;
uniform float u_fillOpacity;
uniform float u_strokeOpacity;
out vec4 outColor;

float distanceToSegment(vec2 p, vec2 endpoint) {
  float denominator = max(dot(endpoint, endpoint), 1e-20);
  float t = clamp(dot(p, endpoint) / denominator, 0.0, 1.0);
  return length(p - endpoint * t);
}

float sectorDistance(vec2 p, float radius, float halfAngle) {
  float s = sin(halfAngle);
  float c = max(0.0, cos(halfAngle));
  vec2 left = radius * vec2(-s, c);
  vec2 right = radius * vec2(s, c);
  float radial = length(p);
  bool inAngle = p.y * s >= abs(p.x) * c;
  float arcDistance = inAngle
    ? abs(radial - radius)
    : min(length(p - left), length(p - right));
  float boundaryDistance = min(arcDistance,
    min(distanceToSegment(p, left), distanceToSegment(p, right)));
  bool inside = inAngle && radial <= radius;
  return inside ? -boundaryDistance : boundaryDistance;
}

void main() {
  float d = sectorDistance(v_localPx, v_radiusPx, v_halfAngle);
  float aa = max(0.5 * fwidth(d), 0.0001);
  float fillCoverage = 1.0 - smoothstep(-aa, aa, d);
  float strokeCoverage = 0.0;
  if (u_strokeWidth > 0.0) {
    strokeCoverage = 1.0 - smoothstep(-aa, aa,
      abs(d) - u_strokeWidth * 0.5);
  }
  float fillAlpha = v_color.a * u_fillOpacity * fillCoverage;
  float strokeAlpha = u_strokeColor.a * u_strokeOpacity * strokeCoverage;
  // 实例内 stroke over fill，输出 premultiplied alpha。
  vec3 rgb = u_strokeColor.rgb * strokeAlpha
           + v_color.rgb * fillAlpha * (1.0 - strokeAlpha);
  float alpha = strokeAlpha + fillAlpha * (1.0 - strokeAlpha);
  outColor = vec4(rgb, alpha);
}
```

实现注意：

- `fwidth` 需要在一致的控制流中计算；不在其之前执行条件 discard。抗锯齿的 padding 建议预留 2 CSS px；测试不同 DPR 和旋转角度是否被 quad 裁边。
- GL 使用 `gl.enable(gl.BLEND)` 和 `gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)`；清屏为透明黑；关闭 DEPTH_TEST、CULL_FACE、STENCIL_TEST。注意 Canvas context premultipliedAlpha 与输出保持一致。
- 图层 opacity 与图元 fillOpacity 不同：前者通过 CSS 对整层一次合成，后者参与每个实例的颜色混合。
- 0 透明度不代表必须从 GPU 几何中移除。完全不可见实例不应作为可见拾取结果；若 stroke 仍可见，则允许命中描边。
- 180° 扇区是半圆，中心处两条径向边组成直径；应专项测试。此公式不适用于 >180° 或带内孔形状。
- 此处对每个像素执行距离计算，可能比简单 fan shader 更贵，因此将 GPU profiling 作为验收的一部分，而不是声称一定最快。

### 8.7 绘制顺序：必须与业务一致

**同一方向组的所有圈层必须在同一个 Chunk 内。** 不允许按单实例位置分割后将内圈与外圈放到不同块。

完整顺序：

```text
Chunk 0
  Group A: ring 2 → ring 1 → ring 0
  Group B: ring 1 → ring 0
Chunk 1
  Group C: ring 2 → ring 1 → ring 0
  ...
Highlight: 最后一批单独绘制
```

在同一方向组内，外圈半径最大，先画；内圈最后绘制，避免外圈遮盖内圈。对于不同方向组，按确定性的空间块 ID 和归一化 group key 排序，禁止依赖 Flatbush.search 的返回顺序或异步任务完成顺序。将最终绘制序号存入 drawRank，用于拾取排序。若以后要求跨空间块按业务指标全局排序，需要另行设计；当前仅保证确定性及组内圈层顺序，不承诺全图按频点或指标统一排序。

不采用“所有实例先填充，再统一描边”的默认方案，因为后绘制的外圈描边可能覆盖此前期望位于上层的内圈填充。采用同一个片元 shader 在实例内部先填充再描边，可以使层叠关系更直观。

选中高亮在普通绘制之后完成，默认高亮描边、不重新填充整块。如果不同业务记录共享一个实例，任意关联记录都高亮该实例；高亮不改变普通实例的 drawRank。拾取顺序默认仍以基础扇区为准，不把高亮当作额外业务要素。

## 9. 视口裁剪与空间分块

### 9.1 为什么裁剪不应重建 Buffer

禁止以下设计成为 render 热路径：

```text
每次 pan/zoom → 查出所有可见实例 ID
  → 拼装新的 Float32Array → gl.bufferData → draw
```

采用静态分块：每个 Chunk 拥有固定几何数据与 GPU 资源。视口变化只决定是否提交该块；Chunk 不等于栅格瓦片，不等于地图 z/x/y，也不是可见时临时生成的 CanvasTile。

```mermaid
flowchart LR
  A[静态 Chunk Buffers] --> C[选择可见 Chunk]
  B[FrameState extent] --> C
  C --> D[更新视图 Uniform]
  D --> E[bind VAO + drawArraysInstanced]
```

### 9.2 Chunk 构建策略

1. 保留旧版投影坐标顺序，先按 20 km 网格列、行排序，再按桶内组中心 X、Y 和方位角排序。该顺序决定重叠扇区的层叠和拾取顺序。
2. 顺序装入完整方向组，允许跨网格合块。加入下一组会使实例数超过 5,000，或使任一轴的方向组中心跨度超过 200 km 时，开始新 Chunk。
3. 取 Chunk 的方向组中心包围盒中点作为局部原点，将中心偏移控制在每轴 100 km 投影单位以内。用实际写入的 Float32 扇区几何计算每个实例的包围盒，取并集作为 Chunk 的裁剪范围。
4. 按 Chunk 数组顺序分配连续的全局实例索引。该索引同时用于实例属性、Flatbush 和拾取顺序，Chunk 的 `start` 记录全局起点。

200 km 跨度是当前合块上限。中心残差和视口锚点用于控制宽块的高缩放误差，实测范围见[高缩放顶点精度](sector-webgl-performance.md#高缩放顶点精度)。

保守 bbox 使用中心 ± 投影半径足以保证不漏几何；如果需要更精确，可通过圆弧端点、圆心和落在角域内的轴向极值计算实际 bbox。为避免 CPU Float64 与 GPU 局部 Float32 舍入造成极小边缘漏绘，bbox 额外加与块局部坐标精度对应的小量误差余量，拾取也在边界使用容差。

### 9.3 可见范围查询

视口 extent 是旋转地图的 AABB，允许少量额外提交，最终由 GPU 对 NDC 进行精确裁剪。描边向几何外延伸，因此查询前按当前 resolution 扩展视口；高亮可额外预留最大高亮线宽。

```ts
import type { Extent } from 'ol/extent.js';
import { intersects, buffer } from 'ol/extent.js';

function collectVisibleChunks(
  chunks: readonly SectorChunkData[],
  extent: Extent,
  resolution: number,
  strokeWidth: number
): SectorChunkData[] {
  const padPx = strokeWidth * 0.5 + 2; // AA padding
  const queryExtent = buffer(extent, padPx * resolution);
  // 输入 chunks 已按最终绘制顺序排列。
  return chunks.filter((chunk) => intersects(chunk.extent, queryExtent));
}
```

第一版直接遍历 Chunk 包围盒即可。约百级 Chunk 与 50 万实例逐条查询不是同一个成本量级，不必为此单独构建 ViewportCulling 类。若真实数据分布产生数千或更多 Chunk 且测出 CPU 查询瓶颈，再引入 Chunk Flatbush；查询结果需排序或使用有序遍历恢复 draw order。

**边界语义**：完全不可见的块零 draw call；相交块内的全部实例仍提交 GPU，屏幕外图元会被 clip，不保证每个屏幕外实例零顶点执行。若要求逐实例严格不提交，需要更细空间分块或其他索引/间接绘制策略，会增加复杂度；不为实现这一字面要求而每帧重新构建 Buffer。

### 9.4 Buffer 常驻策略

- 第一版预上传全部 Chunk，内存足够时不做 LRU。每个 chunk 的 geometry/color buffer 都在当前数据版本内保持不变。
- 不可见不等于释放 Buffer；重新进入视口时直接绑定旧 VAO。
- 若目标设备显存或 WebGL context 压力确有问题，后续再引入按需上传、预取和淘汰。这属于另一种缓存策略，不满足所有首次平移零上传，需要单独说明。
- 提供仅用于 benchmark 的 `cullingEnabled` 内部开关，同一套 Chunk 与 Buffer 在全绘制和裁剪之间比较，不改变业务 API。单个大 Buffer 的全量基线可在局部数据上另外测试；全国数据要先解决 Float32 绝对坐标精度。

## 10. 每帧渲染与资源更新规则

### 10.1 renderFrame 伪代码

```ts
renderFrame(frameState: FrameState): HTMLElement {
  const view = readOlFrame(frameState);
  if (!view || this.contextLost || this.disposed) {
    return this.container;
  }

  this.resizeIfNeeded(view);
  this.applyLayerOpacity(view.opacity);
  this.gl.clearColor(0, 0, 0, 0);
  this.gl.clear(this.gl.COLOR_BUFFER_BIT);

  const active = this.activeSnapshot;
  if (!active || view.opacity <= 0) {
    this.lastRenderedFrame = null;
    return this.container;
  }

  const visibleChunks = collectVisibleChunks(
    active.snapshot.chunks,
    view.extent,
    view.resolution,
    active.style.strokeWidth
  );

  this.gl.useProgram(this.program);
  this.setFrameUniforms(view, active.style);

  for (const chunk of visibleChunks) {
    const gpu = active.gpuChunks[chunk.id];
    this.setChunkOriginUniform(view, chunk.origin);
    this.gl.bindVertexArray(gpu.vao);
    this.gl.drawArraysInstanced(
      this.gl.TRIANGLE_STRIP, 0, 4, chunk.count
    );
  }

  this.drawHighlightIfVisible(view, active);
  this.gl.bindVertexArray(null);
  this.saveRenderedFrame(view, active.version);
  return this.container;
}
```

上面省略了 GL 初始化、裁剪 extent uniform、异常处理等实现；不是完整可编译类。`drawHighlightIfVisible()` 使用独立小 Buffer，选择变更时才更新实例属性；地图移动只更新 Uniform，不能每帧重写高亮 Buffer。

OL 负责地图交互触发 frame render；数据快照、样式、选择变化使用 `layer.changed()` 请求绘制。不额外启动一个持续 requestAnimationFrame 循环，也不监听每个 change:center / change:resolution 再手动重复绘制。静态地图应停止空转。

### 10.2 允许的资源更新

| 事件 | 几何 Buffer | 颜色 Buffer | 空间索引 | 视图 Uniform / draw |
| --- | --- | --- | --- | --- |
| 平移、缩放、旋转 | 不更新 | 不更新 | 不重建 | 更新 |
| CSS 尺寸、DPR | 不更新 | 不更新 | 不重建 | framebuffer resize + draw |
| 视口进入其他已有 Chunk | 不更新 | 不更新 | 不重建 | 切换 draw list |
| 图层显隐、opacity | 不更新 | 不更新 | 不重建 | CSS / draw |
| fillOpacity、strokeColor/Width/Opacity | 不更新 | 不更新 | 不重建（查询 padding 动态） | 更新 Uniform |
| 图例或统一 fillColor | 不更新 | 更新（必要时重新选代表） | 不重建 | 新颜色快照 + draw |
| 业务过滤 | 重建受影响的新快照 | 更新 | 重建 | 新快照提交 |
| radius、ringGap、angles、maxRings | 重建（v1 全量异步） | 按需要更新 | 重建 | 新快照提交 |
| 选中小区 | 主 Buffer 不变 | 主 Buffer 不变 | 不重建 | 独立高亮 Buffer 在选中变化时更新 |
| setData | 重建 | 重建 | 重建 | 新快照提交 |
| context restored | 重新上传 | 重新上传 | CPU 索引可复用 | 恢复绘制 |

颜色更新建议先创建新的 color buffers 并分批上传，再与代表记录列原子切换；也可在同一个短同步事务中使用 bufferSubData 修改所有块，但不能在多帧渐进更新时产生颜色与拾取版本错配。保留足够显存时优先双缓冲提交。

### 10.3 诊断计数器

内部记录累计 bufferDataCalls、bufferSubDataCalls、bytesUploaded、liveBuffers、liveVaos、drawCalls、visibleChunks、submittedInstances。生产环境关闭高频详细日志；开发 benchmark 可按固定时间采样并在页面显示。稳定交互阶段验收：实例属性 Buffer 上传字节增量必须为 0，且无 VAO/VBO 创建。首次加载尚未结束、显式数据/样式修改、Context 恢复不属于稳定阶段。

## 11. 点击拾取（支持元素重叠）

### 11.1 为什么不用 GPU color picking

常见 GPU picking 将实例 ID 渲染到离屏 framebuffer，再 readPixels 得到最上层 ID；要获取完整重叠列表需要额外 pass 或复杂算法，且同步 readPixels 可能造成 GPU/CPU 等待。

本业务明确需要重叠元素列表，因此 v1 采用 CPU Flatbush + 精确几何距离判断。它与可见 Chunk 裁剪分离，查询一次点击附近的真实扇区候选，不会扫描全部 50 万记录。

### 11.2 索引构建

```ts
import Flatbush from 'flatbush';

function buildIndex(snapshot: SectorSnapshot): Flatbush | null {
  if (snapshot.count === 0) return null;
  const index = new Flatbush(snapshot.count);
  for (let i = 0; i < snapshot.count; i++) {
    const x = snapshot.centerX[i];
    const y = snapshot.centerY[i];
    const r = snapshot.radius[i];
    index.add(x - r, y - r, x + r, y + r);
  }
  index.finish();
  return index;
}
```

生产代码需叠加 §9 的浮点误差余量；空数组不调用 Flatbush(0)。索引仅包含实际生成的可绘制实例，不包含超圈数和过滤掉的记录。可在 Worker 中建立后 transfer `index.data`，主线程 `Flatbush.from(buffer)` 恢复。Flatbush 为静态索引，几何发生变化时重新建立，不能原地增删。

### 11.3 从点击像素到局部坐标

读取最后已绘制 frame 的 affine transform，反解 CSS pixel 到内部 EPSG:3857 坐标。不要将 CSS px 与 canvas physical px 混用。地图尚未绘制、图层不可见、opacity 为 0、版本切换未完成、map 不属于当前 Layer 时返回空；如新的快照尚未绘制，需保留上一实际绘制版本直到下一帧或暂时禁用拾取，不允许使用未上屏快照。

对于某个实例：

```ts
const dx = coordinate[0] - centerX;
const dy = coordinate[1] - centerY;
const localX = dx * cosAzimuth - dy * sinAzimuth;
const localY = dx * sinAzimuth + dy * cosAzimuth;
```

除以 resolution 后得到扇区局部 CSS px，与 shader 输入一致。命中区域采用和 fragment shader 相同的实心扇形带符号距离。CPU 应复用 GPU 上传的 heading/halfAngle/radius 参数（或严格相同舍入），保证几何边界一致；不能拿原始经纬度和真实地面半径直接精判已投影的符号。

```ts
function distanceToSegment(x: number, y: number, ex: number, ey: number): number {
  const denominator = ex * ex + ey * ey;
  if (denominator === 0) return Math.hypot(x, y);
  const t = Math.max(0, Math.min(1, (x * ex + y * ey) / denominator));
  return Math.hypot(x - ex * t, y - ey * t);
}

function sectorDistance(
  x: number,
  y: number,
  radius: number,
  halfAngle: number
): number {
  const sine = Math.sin(halfAngle);
  const cosine = Math.max(0, Math.cos(halfAngle));
  const edgeX = radius * sine;
  const edgeY = radius * cosine;
  const radial = Math.hypot(x, y);
  const inAngle = y * sine >= Math.abs(x) * cosine;
  const arcDistance = inAngle
    ? Math.abs(radial - radius)
    : Math.min(Math.hypot(x - edgeX, y - edgeY), Math.hypot(x + edgeX, y - edgeY));
  const boundary = Math.min(
    arcDistance,
    distanceToSegment(x, y, edgeX, edgeY),
    distanceToSegment(x, y, -edgeX, edgeY)
  );
  return inAngle && radial <= radius ? -boundary : boundary;
}
```

建议把这套距离算法放在 `geometry/sector.ts`，GPU GLSL 使用对应实现并共享测试样例，不必开发 TypeScript → GLSL 编译器。

### 11.4 精判条件

设 `distancePx` 是有符号距离，`tolerancePx` 是用户传入的 CSS 像素容差，默认 3；描边可见且宽度大于 0 时 `strokeHalfPx = width/2`。

- 填充可见：`distancePx <= tolerancePx`。
- 描边可见：`abs(distancePx) <= strokeHalfPx + tolerancePx`。
- 两者满足任一即命中；否则不返回。
- query padding = `(hitTolerance + strokeHalfPx + precisionMarginPx) * resolution`，先用 Flatbush 搜索点击位置附近矩形，再逐候选精判。
- 图层 extent/组 extent 限制应与实际 shader 裁剪一致。点击位于裁剪外默认不返回；边界容差不跨越显式 clipExtent。AA 边缘按几何加容差解释，不要求与单个实际栅格像素完全相同。
- 容差必须有限且非负；若允许很大容差，注意候选数增长。不静默截断命中列表。

### 11.5 多元素排序

1. 将命中的实例按 drawRank 降序排序，最上层实例在前。
2. 对每个实例展开关联的有效 recordRows，代表记录先返回，其余按稳定业务 ID 排序；根据 recordId 去重（数据校验已保证唯一）。
3. `overlap: 'all'` 返回全部候选；`topmost` 返回最高绘制层命中实例的代表记录一条。
4. 即使外圈被不透明内圈覆盖，`all` 仍返回几何命中的外圈，这是有意的重叠选取语义，不是仅查询最终可见像素。
5. 同频点合并实例返回所有关联记录；超限、过滤掉或完全透明的实例不返回。
6. UI 使用虚拟列表展示极端大量候选，不将业务分页逻辑塞入渲染器。业务选择后按 recordId 调用高亮。

## 12. 高亮、样式与属性过滤

### 12.1 高亮

- 维护单个选中 recordId；通过 row → instance 映射定位，不遍历实例数组。
- 选中实例使用小独立 GPU buffer（最多一个实例）及高亮颜色/线宽，在普通 draw 后执行一次 instanced draw。
- 同频点重复记录共享实例时，高亮只能指示该共同几何，属性面板仍展示实际选中记录。
- 新快照提交时重新按 recordId 查找，若记录不再绘制则清空高亮；不因 instanceId 重排误高亮另一条记录。

### 12.2 图例切换

图例字段变化可能改变同频点代表记录；Worker 用现有分组映射重新计算代表和 RGBA。几何位置、圈层、索引不变。颜色每实例 4 字节，50 万实例约 2 MB；不要为了改色重复上传中心和角度。统一颜色可进一步使用 Uniform 优化，但 v1 可共用相同颜色更新路径。

### 12.3 过滤规则

过滤在频点排名之前执行。例如原数据 3500/2600/1800/900，屏蔽 3500 后 900 可以晋升为外圈。过滤掉同频点代表时，重新计算剩余记录的代表色。过滤操作属于业务数据更新，不属于每帧视图更新。

- 第一版由 Worker 全量重建快照，切换前继续显示旧结果，并允许 UI 显示正在更新状态。
- 属性过滤条件按 AND 组合。枚举条件按类型精确匹配，数值过滤使用闭区间 `[min, max]`。
- 如果业务后续要求滑动指标阈值的实时连续反馈，应另行评估 GPU mask / GPU 条件过滤，但 GPU discard 不会自动重新排圈，必须先确认过滤语义是否允许固定圈层。
- 暂不实现增量空间索引、复杂倒排索引；先根据真实性能数据判断是否需要。

## 13. LOD 与 GPU Overdraw 的最终取舍

### 13.1 v1 不做强制 LOD

50 万实例的实际性能应以 WebGL2 测试为准。先保持完整扇区、固定业务几何半径，不进行方格/六边形聚合，不切换 OL 图层，不按缩放丢弃记录。地图缩小时符号自然变小和重叠，是地理表达的正常结果。

如果客户希望在全国范围仍能辨认每个小区，这是制图表达问题，不能仅靠更快 GPU 保证可读性。网格聚合应作为独立的统计分析图层，而非 SectorWebGLLayer 隐式 LOD。

### 13.2 实际 GPU 开销

以 50 万实例全部可见为例：

| 基础几何 | 名义每实例顶点 | 总顶点处理量（每帧，不计其他 pass） | 三角形数 |
| --- | ---: | ---: | ---: |
| Quad | 4 | 200 万 | 100 万 |
| 8 段 fan | 10 | 500 万 | 400 万 |
| 16 段 fan | 18 | 900 万 | 800 万 |

Instancing 减少 CPU 几何分配和 Draw Call，但 GPU 仍执行每个实例的顶点处理与片元计算。Quad 的片元距离函数更复杂，因此表格不能直接推出哪个方案帧率更高。

GPU Overdraw 取决于实际投影后的屏幕面积、视口内数量、重叠、DPR 和透明混合，并不单由原始 50 万记录决定。假设一个 60° 扇区的屏幕半径为 20px，其几何面积约 `π * 20² / 6 = 209 px²`；若 1 万个这样的扇区都完全在屏幕内，单计算扇区内部覆盖就约 209 万 CSS 像素次，实际 quad、AA 和 DPR 还会改变片元数。这是量级估算，不是实测 GPU 耗时。

### 13.3 只有实测发现问题才启用优化

| 发现的瓶颈 | 先做什么 |
| --- | --- |
| CPU 提交 draw calls 较多 | 增大 Chunk 或合并静态批次 |
| GPU 顶点负担较大 | 更细空间裁剪，验证 quad 基线 |
| GPU 片元/混合负担较大 | A/B 测试 fan；检查 stroke、DPR、透明度开销 |
| 大范围大量亚像素符号 | 可选几何细分调整/亚像素 AA 优化；不改变业务语义 |
| 数据密集不可读 | 业务可选抽稀或独立概览层（v2 需求） |

若增加 fan LOD，应共享预建 8/16/24 段 mesh，只切换基础几何或 VAO，不重新上传实例 Buffer；需要重新验证实际绘制几何与 CPU 拾取边界的近似误差。若使用解析 quad，本身没有圆弧细分 LOD，勿为它再增加无意义的 `LODController`。强制最小像素尺寸会增加重叠与片元负担，还会改变命中范围，不应默认启用。

## 14. 生命周期与错误处理

```text
idle -> loading -> preparing -> uploading -> ready
                       |           |
                       +--> error <-+
ready -> updating -> ready
ready -> context-lost -> restoring -> ready/error
任意状态 -> disposed
```

- 初次加载前渲染透明 Canvas，数据加载失败报告错误。更新失败则保留上一可用快照。
- 业务请求使用单调 requestId，接收 Worker 响应与 GL 上传完成时都检查版本；被替代任务及时回收其临时 GPU 资源，防止连续切换图例导致泄漏。
- GL context lost：监听 Canvas `webglcontextlost`，调用 preventDefault（允许恢复），停止提交 GL 命令；清理逻辑引用并禁止拾取旧的已上屏状态。不要尝试在 lost context 上继续 bufferData。
- `webglcontextrestored`：重新 compile program，创建共享 VBO、VAO、所有实例 Buffer，从 CPU 快照恢复，成功后 layer.changed()；先恢复最新已提交快照，处理或取消正在进行的新请求。
- dispose：取消请求、终止 Worker、解绑 canvas 事件及业务层绑定、deleteBuffer/deleteVertexArray/deleteProgram，清除 CPU 引用与高亮状态，防止后续异步回调写入。正常销毁不必强制 `WEBGL_lose_context`。
- removeLayer 与 dispose 不同：移除只停止参与地图合成，可重新添加；永久卸载时业务显式 dispose。默认不为每次隐藏图层释放 Buffer。
- Shader compile/link 错误、WebGL2 不支持、非法配置均输出可定位错误；开发模式打印必要 GL 日志，生产不要每帧调用 getError、getParameter 或同步 readPixels。
- v1 一个图层一个上下文。应用若创建大量此类图层，需注意浏览器上下文上限、合成开销；不在第一版实现多图层共享上下文。

## 15. 推荐目录结构

目录按职责划分，避免每个小功能都新建一个 Manager/Controller/Registry。

```text
src/sector/
├── index.ts                       # 仅导出公开 API 与 types
├── SectorWebGLLayer.ts            # OpenLayers 集成、业务 API、快照提交
├── types.ts                       # 公开契约与配置类型
├── defaults.ts                    # 默认值及校验
├── data/
│   ├── sector.worker.ts            # Worker 消息入口
│   ├── prepare.ts                  # 校验、分组、排序、代表值、实例
│   ├── snapshot.ts                 # TypedArray、CSR、属性映射
│   └── protocol.ts                 # Worker 请求/响应类型
├── geometry/
│   └── sector.ts                   # 扇区局部坐标、距离、bbox
├── spatial/
│   ├── chunks.ts                   # 分块、可见块查询（纯函数优先）
│   └── picking.ts                  # Flatbush、命中排序与业务记录展开
├── render/
│   ├── renderer.ts                 # 帧绘制、Canvas、GL 生命周期
│   ├── buffers.ts                  # GL Buffer/VAO 创建释放
│   ├── ol-frame.ts                 # FrameState 版本依赖隔离
│   ├── program.ts                  # shader compile/link/uniform locations
│   └── shaders.ts                  # GLSL vertex / fragment
└── style/
    └── legend.ts                   # 区间/枚举、颜色转换、代表记录

tests/
├── prepare.test.ts
├── geometry.test.ts
├── chunks.test.ts
├── picking.test.ts
├── legend.test.ts
└── browser/                        # Playwright + WebGL 实际环境

demo/
├── main.ts
├── generate-cells.ts               # 可复现随机种子，生成工参测试数据
└── benchmark.ts                    # 性能统计与对照实验
```

核心技术依赖：`ol@10.11.x`（以实际项目 lockfile 为准）、`flatbush`；类型 `@types/geojson`；构建 Vite + TS；测试 Vitest/Playwright。推荐 TS strict 模式、2 空格缩进；不引入 Three.js、PixiJS、deck.gl 或大型状态库仅为实现扇区图层。

## 16. 性能测试与验收方案

### 16.1 数据集设计

用固定随机种子构建 1 万、10 万、20 万、50 万三类分布（真实生产数据另测）。数量均指原始记录，报告必须记录最终实例数和重合率。

| 场景 | 数据特征 | 主要验证 |
| --- | --- | --- |
| 稀疏均匀 | 全国/省级均匀点位，单频点比例高 | 全量 GPU 顶点负担、分块跨度 |
| 城市密集 | 绝大部分集中在城市，部分簇聚 | 片元、透明混合、视口裁剪 |
| 重复工参 | 同坐标/方位角/频点重复，多于三档频点 | 分组、颜色代表、拾取完整性 |
| 极端同位置 | 大量重复及不同方向，少量站点 | 分组效率、候选列表、浮点边界 |

所有数据集包含 0/90/180/270° 方位、负角度/360° 归一化、1～3 圈和超限频点、空指标和边界图例值。额外制作小规模黄金样例供可视化和 CPU 拾取准确性验证。

### 16.2 测试设备和条件

至少记录：CPU、GPU、内存、系统、浏览器版本、硬件加速状态、实际 DPR、viewport 尺寸、投影、数据分布及实例数量。目标设备至少包含普通集成显卡办公机与典型实际客户环境（如虚拟机）；开发者独显仅作参照。

同一环境下分别对照：当前 Canvas 方案、WebGL2 全块提交、WebGL2 Chunk 裁剪；必要时比较 quad 和 fan。固定数据、视口、DPR、填充与描边，避免用不同样式或聚合数量得出错误性能结论。

### 16.3 测试操作

1. 冷启动 URL 加载：分别记录网络、parse、prepare、index、transfer、upload、首帧；对象输入额外测 structured clone 主线程耗时。
2. 热状态连续平移、缩放、旋转：远景全量可见、中景密集区域、近景少量可见；每种至少 10 秒，重复至少三次。
3. 频繁切换图例、频点过滤及几何配置：验证 latest-wins 和原子快照，旧快照可持续交互。
4. 密集区重叠点击，边界容差，图层隐藏及高亮。
5. 多次 remove/re-add、dispose/recreate 和 context lost/restored（扩展可用时）；验证 liveBuffers/liveVaos、事件和 Worker 不持续增长。
6. 缩放到高 zoom 检查块边界和高 DPR 下半径、方位角、描边及拾取一致性。

### 16.4 性能观测指标

| 指标 | 观测方法 |
| --- | --- |
| 各阶段 CPU 耗时 | performance.now / performance.mark / measure |
| 交互帧时 | requestAnimationFrame 时间间隔，报告 p50/p95/p99 和掉帧比例；不是只看平均 FPS |
| GPU 时间 | 可用时 `EXT_disjoint_timer_query_webgl2` 异步采样，disjoint 样本丢弃，不使用 gl.finish 强行同步 |
| 主线程长任务 | PerformanceObserver（浏览器支持时）、DevTools trace |
| Buffer 上传 | 内部计数器记录次数、字节数、原因、版本 |
| 内存 | TypedArray byteLength、GPU 资源账本、浏览器 heap 工具；不假设 WebGL 能提供准确可用显存 |
| Draw Call | 每帧实际计数，包含高亮及其他 pass；报告提交实例数、可见 Chunk 数 |
| 拾取 | query、精判、排序、记录展开分别计时，并记录候选数量 |

CPU `drawArraysInstanced` 返回耗时不等于 GPU 执行耗时；必须区分 CPU 提交与 GPU 执行，避免误判优化收益。

### 16.5 验收目标（提议值，非实测结果）

目标先以 1920×1080 CSS viewport、DPR=1、实际办公机为基线；DPR=2 及更弱设备作为压力测试。实际验收设备和网络条件需项目组确认后锁定。

| 项目 | 建议验收 |
| --- | --- |
| 正确性 | 圈层、顺序、重叠拾取、图例、过滤规则全部通过黄金用例 |
| 50 万热交互 | 期望稳定场景 p95 帧时 ≤ 33.3ms（约 30 FPS 量级），理想 60 FPS 量级；未达标需要定位瓶颈而非隐瞒 |
| 20 万热交互 | 争取 p95 ≤ 16.7ms，需扣除底图本身耗时对比 |
| 视口移动 Buffer 上传 | 稳定数据版本下 geometry/color 上传字节增量 = 0，VAO/VBO 创建增量 = 0 |
| CPU 裁剪 | 完全不可见 Chunk 不提交；相交边界扇区不漏绘 |
| 点击响应 | 普通密集点的 pick p95 目标 ≤ 16ms（不含 UI）；极端大量真实重叠单独报告，不截断候选 |
| 初始化 | 分阶段实测并与 Canvas 对照；不制定与未知网络大小绑定的虚假秒数 |
| 生命周期 | 连续数据切换与销毁测试无资源持续增长，context 恢复后正常绘制 |

若某级别全屏 50 万实例在低端设备上仍不达标，优先 profiling，再考虑 fan、细分空间块或可选几何 LOD，而不是直接恢复方格聚合。

## 17. 关键测试用例（必须实现）

| 编号 | 输入/行为 | 预期 |
| --- | --- | --- |
| DATA-01 | 同组频点 900/1800/2600/3500 + 重复 3500 | 仅三个实例：3500 内、2600 中、1800 外；900 保留业务记录但不绘制 |
| DATA-02 | maxRings=2 或 angles=[60] | 只生成两圈；缺少角度沿用末项 |
| DATA-03 | 0°、360°、-360° | 归为同方向组 |
| DATA-04 | null/空字符串/非法坐标/重复 ID | 非法记录统计；ID 冲突明确报错；不得把 null 转为 0 |
| STYLE-01 | 同频点 RSRP -85/-95/-105 | 一个实例，-85 代表色；三条记录可拾取 |
| STYLE-02 | 图例区间公共边界 -95 | 只命中 `[ -95, -60 )`，没有重复匹配 |
| STYLE-03 | 修改图例字段 | 几何 Buffer、索引不重建；代表记录和颜色同时更新 |
| GEO-01 | 0°/90°/180°/270° | 北/东/南/西正确，地图旋转 90°后仍对齐 |
| GEO-02 | 不同纬度地面半径 100m | 按局部投影比例转换；投影和拾取一致 |
| GEO-03 | 180°、很小角度、扇区顶点、圆弧端点 | 无 NaN、无错误裁剪，精判与可视一致 |
| DRAW-01 | 同组 3 圈实心扇区 | 外→中→内稳定；填充与描边顺序符合约定 |
| DRAW-02 | 不同 chunk 重叠、重复进入视口 | 视觉顺序不因 Flatbush 顺序或缓存改变 |
| CULL-01 | 中心在视口外，但扇区末端进入视口 | 必须绘制和可拾取 |
| CULL-02 | 完全不相交 Chunk | 零 Draw Call；Buffer 仍保留 |
| CULL-03 | 地图连续拖动/缩放/旋转 | 实例 Buffer 0 上传、0 新建，视图矩阵正确 |
| CULL-04 | DPI/resize | Canvas 尺寸正确，geometry/color buffer 不变 |
| PICK-01 | 内圈中心处同时命中多圈 | 返回全部几何候选，按 drawRank 逆序 |
| PICK-02 | 同频点合并三个业务记录 | 三条均返回，代表记录优先 |
| PICK-03 | 描边可见、填充透明 | 只在描边/容差范围内命中 |
| PICK-04 | 完全透明或图层隐藏、过滤超限 | 不返回命中 |
| PICK-05 | 图层 group opacity/extent、地图旋转 | 与实际绘制状态一致，不依赖公开用户投影坐标 |
| FILTER-01 | 过滤掉 3500，原 900 超限 | 2600/1800/900 重新排圈且原子替换 |
| ASYNC-01 | 快速发出多个 setData/setStyle | 只有最后一份有效快照提交，不出现跨版本颜色/几何 |
| LIFE-01 | dispose 后 Worker 才返回 | 忽略响应，不调用已销毁 GL |
| LIFE-02 | context loss/restore | 使用 CPU 数据重建全部 GPU 资源，不重新下载业务数据 |

## 18. 分阶段实施计划（给 Codex）

### Phase 1：小数据原型

- 创建 TypeScript 模块及 Vite demo，锁定 OL 版本。
- 实现 `Layer({render})`、独立 WebGL2 canvas、共享 quad、实例属性与视图 transform。
- 先用几十条静态实例验证 EPSG:3857、方位角、半径、角度、描边、旋转和 DPR。
- 实现基本 shader 编译错误提示和透明合成。禁止先搭完整框架却无法显示单个扇区。

退出条件：地图拖动缩放正确、Buffer 热路径不更新，黄金扇区图可见。

### Phase 2：业务数据与多圈

- 实现 `prepare.ts`、业务字段校验、频点排序与截断、代表记录、CSR、图例。
- 实现稳定绘制顺序与空间块本地坐标。
- 用 Worker 加载和构建 TypedArray，支持 20 万/50 万数据。

退出条件：实例数量不超过有效记录数；每组不超过 maxRings；图例及圈层测试通过。

### Phase 3：空间裁剪和重叠拾取

- 构建真实扇区 bbox 与 Flatbush，支持 CPU 精判。
- 完成 `pick`、排序、记录展开、高亮和可选 topmost。
- 实现 Chunk 裁剪；提供全块提交 vs 裁剪 benchmark。

退出条件：边界扇区不消失；重复记录完整返回；0 次交互 Buffer 上传。

### Phase 4：数据更新、生命周期

- 实现 setFilter、setStyle、setGeometry、latest-wins 及原子提交。
- 支持图层透明度、显隐、zIndex、group extent、context restore 和 dispose。
- 完善数据错误报告及资源账本。

退出条件：连续过滤、图例切换、移除重加及销毁测试通过。

### Phase 5：性能验证

可复现命令、测量口径和本机基线见 [性能基准](./sector-webgl-performance.md)。

- 生成固定随机种子的不同分布数据。
- 记录 20 万、50 万基线与当前 Canvas 对照结果。
- 如有瓶颈，先归因 CPU/GPU，再决定 fan、分块策略、AA 或可选 LOD；没有实测证据不加入额外缓存系统。

退出条件：提交 benchmark 表格、设备信息、DevTools trace 或 GPU timer 数据（可用时）、遗留问题及下一步建议。禁止仅用一次平均 FPS 或开发机表现宣布达标。

## 19. 实现指令与禁止事项

给 Codex 的核心要求：按上述 Phase 顺序逐步交付可运行代码和测试；优先复用现有业务图例 schema 与工程规范。发现实际 OL API、数据字段或现有项目结构与文档不符时，先说明差异，在适配层修正，不盲目照抄伪代码，不随意改变已明确的业务语义。

以下做法不得作为默认实现：

- 将 50 万 Point 转为 50 万 OL Polygon / Feature 实例。
- 每次地图 render、move、zoom 根据 Flatbush 可见 ID 重新拼装 GPU 数据。
- 地图缩放触发实例 geometry bufferData / bufferSubData 或创建新 VAO。
- 为三个圈层分别创建三个 OpenLayers 图层并动态切换。
- 将超过最大圈数的频点挤入最后一圈重复绘制。
- 合并同频点几何后丢弃其他原始记录，或让图例颜色与选中记录映射不一致。
- 依赖 Flatbush 返回顺序、请求完成时间或不稳定排序决定层叠顺序。
- 默认创建方格聚合、复杂 LODController、动态 GPU LRU、多线程 WorkerPool 或通用插件系统。
- 使用绝对 EPSG:3857 Float32 坐标并忽略高 zoom 精度。
- 通过 GPU readPixels 作为默认重叠拾取方式。

## 20. 已确认决策、风险及参考资料

### 20.1 开发前需要核对

- 真实数据频点是否可直接按数值排序，尤其跨制式编码。
- 坐标及方位角归一化精度是否符合业务站点分组口径。
- 半径、间距、三圈角度和重复记录的代表色策略是否与历史渲染一致。
- 过滤是否确实需要动态晋升圈层（本文采用动态排序）。
- 实际目标设备、浏览器硬件加速情况、真实 GeoJSON 属性体积。
- 当前仓库锁定 OL 10.11.0。接入其他项目时核对实际 OL 版本、自定义投影和多世界需求。

本文未读取用户现有工程源码或真实 50 万数据，未执行 WebGL 性能实测，代码为设计参考；因此不存在已验证的具体 FPS 或可直接复制整段即运行的保证。最终实现须结合实际工程完成 TS 编译、浏览器渲染、业务验收及性能测试。

### 20.2 技术参考（实现时锁定版本）

- OpenLayers v10.11.0 Layer 源码：自定义 render option、Layer 生命周期。<https://github.com/openlayers/openlayers/blob/v10.11.0/src/ol/layer/Layer.js>
- OpenLayers v10.11.0 Composite 源码：图层排序、无 source 自定义图层与 DOM 合成。<https://github.com/openlayers/openlayers/blob/v10.11.0/src/ol/renderer/Composite.js>
- OpenLayers v10.11.0 Map 源码：FrameState 字段及稳定性说明。<https://github.com/openlayers/openlayers/blob/v10.11.0/src/ol/Map.js>
- OpenLayers v10.11.0 EPSG:3857 源码：投影与局部点分辨率。<https://github.com/openlayers/openlayers/blob/v10.11.0/src/ol/proj/epsg3857.js>
- MDN：WebGL2 drawArraysInstanced。<https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/drawArraysInstanced>
- MDN：WebGL2 vertexAttribDivisor。<https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/vertexAttribDivisor>
- MDN：WebGL best practices。<https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices>
- Flatbush：静态空间索引、ArrayBuffer 与查询 API。<https://github.com/mourner/flatbush>

---

**总结：让业务数据和 GPU 实例尽量静态化，让地图交互尽量只改变视图矩阵与可见批次。先验证完整扇区的 WebGL2 性能，再决定是否需要更复杂的优化。**
