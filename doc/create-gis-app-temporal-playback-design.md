# create-gis-app 时序属性与轨迹播放接入设计

**Codex 开发规格 · v1.0 · 2027-01-01**

目标仓库为 [flyFishHy/create-gis-app](https://github.com/flyFishHy/create-gis-app/tree/785ea0a76e956b955aa3260175049aecd7252c58)，核对基线为 `main@785ea0a76e956b955aa3260175049aecd7252c58`。本文移植 agentic-gis 讨论过的播放语义。下文新增的 API、配置与文件均待开发。沿用现有插件、服务和图层句柄体系。

> **给执行 Codex 的入口**　先读第 1、2、4 节确认协议，再按第 12 节 T0 至 T7 的顺序实施。第 3 节给出代码位置，第 5 至 10 节定义边界行为与失败恢复。所有阶段都要完成。第 13 节为最终验收清单。以下未由用户明确指定的默认值是本次设计选择，可直接按文档实现。

## 1. 交付目标与边界

宿主调用 `app.init(config)` 加载一次数据，调用 `app.time.seek(t)` 即可看到当前时刻的几何、专题颜色和业务属性。`play()` 时同一应用的图层共用时钟。暂停、回拖、变速、切换显隐和数据替换之后，指定时刻的结果仍然唯一。

**用户确定的契约**

- 图层入口固定为 `layers[].timeAxis`。禁止新增 `timeAxis.type`，也不引入 `mode`、`kind`、`isTrajectory` 等等价开关。`source.type` 只表示数据如何取得。
- 无 `position` 时仅采样属性，图层几何来自空间数据。有 `position` 时增加位置采样，继续处理属性。依据是配置中有无该字段，严禁用首行数据、列名或文件名猜测。
- 同一数据集、同一实体、同一行可以同时给出坐标和多个属性。位置与各属性还可以按不同频率上报。禁止用 `if (position) ... else ...` 二选一处理整个实体。
- 本次交付 SDK、OL 适配、无控件示例和测试。UI 只在文末记录后续接入点。保留原有 TimePicker 行为。

**本版工程选择**

| 问题 | 落地决定 |
| --- | --- |
| 现有空间分析 | `packages/spatial-analysis/src/temporal` 保持原样，时间窗口网格查询和播放互不调用。无迁移、重命名、Worker 改造 |
| 图层 | 内置 `geojson`。固定点、线、面及其 Multi 几何支持属性播放。轨迹用二维 Point，支持绑定已有点和直接从时序表生成点 |
| 数据来源 | 独立扁平 JSON 行表，使用现有 DataService。兼容顶层 data，允许输入 datasets。命名数据集可共享 |
| 播放控制 | 顶层 `time` 配置应用时钟，图层 `timeAxis` 配置如何解释行。`app.time` 提供命令和只读订阅 |
| 算法 | 新建纯 TS 工作区包 `@gis-kit/temporal-core`，只做索引、采样与差量。GIS Core 负责调度，OL 负责数据绑定和呈现 |
| 配置变更 | 支持初始化、动态增删图层、DataSet.update 整表替换。改变关联规则用移除后重建，不扩展 LayerUpdate 做部分合并 |
| 后续扩展 | grid-webgl、sector-webgl、矢量瓦片、WMS/WMTS/XYZ 切片、尾迹线、三维姿态、在线流式分页另立任务。首版误配必须报错 |

**首个验收动作**　使用第 2 节配置执行 `seek(5000)`。车辆 V1 位于两采样点中间，速度为 20，状态为 moving。站点 S1 已更新属性且坐标不动。执行 `seek(0)` 后全部回到原值，图层、数据集和 Feature 引用保持不变。

## 2. 可复制的最小场景

将本节 JSON 原样放入新增的 `examples/basic-vue/src/temporal-scene.json`，用作示例与测试输入。数值时间是 Unix 毫秒，0 是合法时刻。为了便于手算，示例用纪元后的前 10 秒。地图中心使用视图坐标，GeoJSON 和时序坐标使用经纬度。

```json
{
  "map": { "projection": "EPSG:3857", "center": [12128259, 4063767], "zoom": 13 },
  "time": { "range": { "start": 0, "end": 10000 }, "currentTime": 0, "speed": 1, "loop": false, "autoPlay": false },
  "datasets": {
    "site-kpi": {
      "type": "inline",
      "data": [
        { "siteId": "S1", "ts": 0, "rsrp": -85 },
        { "siteId": "S1", "ts": 4000, "rsrp": -102 },
        { "siteId": "S1", "ts": 8000, "rsrp": null }
      ]
    },
    "vehicle-log": {
      "type": "inline",
      "data": [
        { "vid": "V1", "ts": 0, "coord": [108.94, 34.26], "speed": 10, "status": "moving" },
        { "vid": "V1", "ts": 4000, "status": "slow" },
        { "vid": "V1", "ts": 5000, "status": "moving" },
        { "vid": "V1", "ts": 10000, "coord": [108.96, 34.26], "speed": 30, "status": "arrived" }
      ]
    },
    "trace": {
      "type": "inline",
      "data": [
        { "id": "T1", "ts": 2000, "lon": 108.94, "lat": 34.25 },
        { "id": "T1", "ts": 8000, "lon": 108.96, "lat": 34.25 }
      ]
    }
  },
  "layers": [
    {
      "id": "sites",
      "type": "geojson",
      "source": {
        "type": "inline",
        "data": {
          "type": "FeatureCollection",
          "features": [
            { "type": "Feature", "id": "f1", "properties": { "siteId": "S1", "name": "站点一", "rsrp": -70 }, "geometry": { "type": "Point", "coordinates": [108.95, 34.27] } }
          ]
        }
      },
      "timeAxis": {
        "source": { "type": "ref", "key": "site-kpi" },
        "joinField": "siteId",
        "timeField": "ts",
        "fields": ["rsrp"]
      },
      "legend": {
        "type": "interval",
        "field": "rsrp",
        "ranges": [
          { "id": "weak", "min": -150, "max": -95, "color": "#D64545" },
          { "id": "good", "min": -95, "max": 0, "includeMax": true, "color": "#198754" }
        ],
        "noData": { "id": "na", "label": "无数据", "color": "#94A3B8" }
      }
    },
    {
      "id": "cars",
      "type": "geojson",
      "source": {
        "type": "inline",
        "data": {
          "type": "FeatureCollection",
          "features": [
            { "type": "Feature", "id": "car-1", "properties": { "vehicleId": "V1", "name": "巡检车" }, "geometry": { "type": "Point", "coordinates": [108.93, 34.26] } }
          ]
        }
      },
      "timeAxis": {
        "source": { "type": "ref", "key": "vehicle-log" },
        "joinField": { "featureField": "vehicleId", "recordField": "vid" },
        "timeField": "ts",
        "position": "coord",
        "fields": ["speed", "status"],
        "sampling": "previous",
        "linearFields": ["speed"]
      }
    },
    {
      "id": "trace-only",
      "type": "geojson",
      "style": { "fillColor": "#2563EB", "pointRadius": 6 },
      "timeAxis": {
        "source": { "type": "ref", "key": "trace" },
        "joinField": "id",
        "timeField": "ts",
        "position": { "x": "lon", "y": "lat" },
        "fields": []
      }
    }
  ]
}
```

页面提供有尺寸的 `<div id="map">`。`app.mount()` 需要已安装的 UI Adapter，这个示例直接使用现有 `app.map.setTarget`。

```ts
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core'
import { createOLAdapter } from '@gis-kit/adapter-ol'
import config from './temporal-scene.json'
import 'ol/ol.css'

const app = createGISApp().use(createOLAdapter({ tools: false }))
await app.init(parseGISAppConfig(config))
app.map.setTarget('map')
app.map.updateSize()
app.time.seek(5000)
const unsubscribe = app.time.subscribe(state => console.debug(state.currentTime))
app.time.setSpeed(2)
app.time.play()

// 由宿主卸载时调用
export async function destroy() {
  unsubscribe()
  app.map.setTarget(undefined)
  await app.dispose()
}
```

生产环境把 `datasets["vehicle-log"]` 换为 `{ "type": "url", "url": "./data/vehicles.json", "format": "json" }`，响应体是相同的数组。基础空间源可以单独换为 `{ "type": "url", "url": "./data/cars.geojson" }`。

### 2.1 固定断言

| t（ms） | S1 的 rsrp / 颜色 | V1 经度 / speed / status | T1 经度 |
| ---: | --- | --- | --- |
| 0 | -85 / 绿 | 108.940 / 10 / moving | 无几何，不命中 |
| 2000 | -85 / 绿 | 108.944 / 14 / moving | 108.940 |
| 4000 | -102 / 红 | 108.948 / 18 / slow | 108.946666667 |
| 5000 | -102 / 红 | 108.950 / 20 / moving | 108.950 |
| 8000 | null / 灰 | 108.956 / 26 / moving | 108.960 |
| 10000 | null / 灰 | 108.960 / 30 / arrived | 保持 108.960 |
| 回拖 0 | -85 / 绿 | 108.940 / 10 / moving | 再次无几何 |

经度以反投影到 EPSG:4326 后误差小于 `1e-8` 度为准，颜色检查有效填充色。V1 在 4000 和 5000 只有状态变化，坐标及速度应继续跨越它们插值。`rsrp:null` 必须遮蔽静态值 -70。

### 2.2 用同一份数据验证 position 的唯一作用

复制 cars 图层为 cars-kpi，保留相同的内联空间源和 vehicle-log 引用，只删除 timeAxis.position。其余时序配置相同。两层使用不同的 OL Feature，引用同一张原始时序表。执行 seek(5000) 后，两层均读到 speed=20、status=moving。cars 的经度为 108.95，cars-kpi 保持静态经度 108.93。删掉 cars 后 cars-kpi 仍能播放。这里列映射不同，允许使用不同的编译索引，原始 URL 只请求一次。

## 3. 仓库现状与代码接入位置

以下从仓库根目录起算，`C` 表示 `packages/core/src`，`O` 表示 `packages/adapter-ol/src`。执行前对比实际分支与基线，已有等价能力时在原位置接入。

| 已核对的文件及入口 | 当前行为 | 必须做的调整 |
| --- | --- | --- |
| `C/types/app.ts`、`C/types/layer.ts`、`C/types.ts`、`C/index.ts` | GISAppConfig 已有 data，LayerConfig 已有 source、legend、children | 补 time、datasets 输入、timeAxis、app.time 及类型转导出，保持 GROUP 和嵌套 children |
| `C/config/app-config.ts`、`C/config/layer-config.ts`、`schemas/gis-app-config.schema.json` | 检查 JSON 后克隆、校验、冻结。单图层另走 normalizeLayerInput | 增加结构校验、全局引用复核、递归路径。同步 Schema 与运行时 |
| `C/runtime/gis-app.ts` | init 先 prepareInitial，随后 load 顶层 data，再建地图、addPrepared，最后 ready | 预检只看声明。数据加载完才解析引用。ready 前一次完成范围与首帧 |
| `C/runtime/app-assembly.ts`、`C/context/app-context.ts` | 每应用独立装配，AppContext 构造末尾冻结 | 构造单一服务，同时注入 GISApp 和 AppContext，补齐 Services 的 Pick |
| `C/data/data-service.ts`、`C/data/data-set.ts` | load 同 ID 报错，update 同步调用参与者并支持回滚 | 共享引用用 get。增加绑定数据的释放保护。沿用原更新事务 |
| `C/layers/layer-creation.ts`、`layer-service.ts`、`layer-instance.ts` | 整树暂存、attach、publish。beginDataChange 会提升版本 | 只调度已发布且活动的叶节点。普通帧不走版本写入。保留 addChild、组显隐和回滚 |
| `C/types/layer-handle.ts`、`C/layers/layer-capabilities.ts` | temporal 已用于时间字段探测、闭区间过滤，兼容旧平铺方法 | 播放用独立可选句柄端口。保持旧 temporal 契约和 legacyMethods 不变 |
| `O/ol-adapter.ts`、`O/layers/ol-layer-config.ts` | 内置 geojson、xyz、wms、wmts。geojson 原要求 inline 或 url | 扩展 geojson 规范化与工厂，允许有位置时省略基础源 |
| `O/layers/geojson/geojson-layer.ts`、`vector-data-sync.ts` | 创建私有 `layer:<id>`，空间数据替换时重建 Feature | 增加时序绑定和空间重绑步骤。普通播放不触发源替换 |
| `O/layers/geojson/vector-styling.ts`、`vector-properties.ts`、`vector-search.ts` | 画图、字段统计和搜索直接读 Feature | 统一读取当前属性。旧时间维度只看静态字段 |
| `O/interactions/feature-reference.ts`、`selection-highlight.ts`、`feature-hit-bridge.ts` | 点击返回属性快照，高亮跟随源事件克隆几何 | 校验点击、搜索、标记、过滤和回滚的一致性 |
| `C/layers/layer-instance.ts#exportOwnConfig`、`C/runtime/gis-app.ts#exportScene` | 显式挑选字段，新增类型不会自动导出 | 保留 time、timeAxis，处理共享 ref、URL、inline-live 与再初始化 |

[初始化源码](https://github.com/flyFishHy/create-gis-app/blob/785ea0a76e956b955aa3260175049aecd7252c58/packages/core/src/runtime/gis-app.ts) · [数据事务](https://github.com/flyFishHy/create-gis-app/blob/785ea0a76e956b955aa3260175049aecd7252c58/packages/core/src/data/data-set.ts) · [GeoJSON 工厂](https://github.com/flyFishHy/create-gis-app/blob/785ea0a76e956b955aa3260175049aecd7252c58/packages/adapter-ol/src/layers/geojson/geojson-layer.ts) · [导出检查](https://github.com/flyFishHy/create-gis-app/blob/785ea0a76e956b955aa3260175049aecd7252c58/packages/core/src/layers/layer-config-export.ts)

## 4. 公开配置契约

在 `C/types/time.ts` 新增下述类型。既有接口按注释增量修改。Unsubscribe、DataSourceConfig 沿用项目类型。

```ts
export interface PlaybackRange {
  readonly start: number
  readonly end: number
}

export interface TimeConfig {
  readonly range?: PlaybackRange
  readonly currentTime?: number
  readonly speed?: number
  readonly loop?: boolean
  readonly autoPlay?: boolean
}

export type PlaybackJoin = string | {
  readonly featureField: string
  readonly recordField: string
}
export type PositionFields = string | { readonly x: string; readonly y: string }
export type PlaybackRef = { readonly type: 'ref'; readonly key: string }

export interface LayerTimeAxis {
  readonly source: PlaybackRef
  readonly joinField: PlaybackJoin
  readonly timeField: string
  readonly timeFormat?: 'epoch-ms' | 'epoch-s' | 'iso8601'
  readonly position?: PositionFields
  readonly positionProjection?: 'EPSG:4326' | 'EPSG:3857'
  readonly interpolation?: 'linear' | 'previous'
  readonly fields?: readonly string[]
  readonly sampling?: 'previous' | 'nearest' | 'exact'
  readonly linearFields?: readonly string[]
  readonly maxGapMs?: number
}

// GISAppConfig 增加 readonly time?: TimeConfig
// 以及 readonly datasets?: Readonly<Record<string, DataSourceConfig>>
// LayerConfig 增加 readonly timeAxis?: LayerTimeAxis
// GISApp、AppContext 增加 readonly time: TimeService
```

`timeAxis.source.type` 固定为 ref，内联和 URL 放在顶层字典。应用创建参数不增加 datasets。`positionProjection` 和 `interpolation` 只修饰坐标，`fields` 和 `linearFields` 只修饰属性。

### 4.1 字段语义

| 字段 | 约定 |
| --- | --- |
| joinField | 字符串表示两侧同名。异名用 featureField / recordField。只读 GeoJSON properties 自有键，字符串 `"id"` 也指 properties.id。Feature.id 保持原有拾取身份。合成点要求字符串简写 |
| timeField | 时序行的时间列。默认 epoch-ms，epoch-s 乘 1000 后复核。iso8601 要求完整日期、时分秒、可选 1–3 位毫秒和 Z 或显式时区。拒绝无时区、非法日历日期及无效偏移 |
| position | 字符串对应一列二维数组 `[x,y]`，对象对应两列标量。空串、空对象、null、同名 x 和 y、三元数组、单边有值均报错。省略时数据里恰好有 coord 或 lon 也不能移动 |
| positionProjection | 默认 EPSG:4326，经度在 [-180,180]，纬度在 [-90,90]，目标为 3857 时限制在 ±85.05112878。3857 使用米，限定常规世界范围 ±20037508.343。无 position 时禁用 |
| interpolation | 坐标默认 linear，previous 用前一个坐标。无 position 时禁用 |
| fields | 属性白名单。省略时扫描全表自有标量键并集，排除关联、时间、位置和保留字段。仅 null 的列须显式声明。`[]` 仅在有 position 时合法 |
| sampling | 默认 previous，适用于未列入 linearFields 的属性。nearest 等距取左，exact 只命中本时刻 |
| linearFields | 默认空。必须是属性字段子集，值只能为有限数或 null。没有 position 也可使用 |
| maxGapMs | 可选正安全整数。缺省不限制。超时规则见第 5 节 |
| time.range | 可选闭区间，单位毫秒，允许单点。与空间分析的半开查询窗口独立 |
| time.currentTime | 整数毫秒，初始值夹到播放范围内。未提供取起点。无范围时暂存初始值 |
| speed / loop / autoPlay | 有限正倍速，默认 1。后两者为布尔值，默认 false。倒退通过 seek 完成 |

字段名是非空无首尾空白的字面键，不解释点路径。数组禁止重复。时间、记录关联键、坐标键、属性输出键不得冲突，属性不得覆盖 featureField、geometry、实际 geometryName、`__proto__`、`constructor`、`prototype` 或适配器内部标记（含 gisToolId）。仅访问自有属性。对象或数组不自动作为标量，显式选中后遇到非标量直接失败。空表允许，字段校验推迟到首次有数据。非空表若显式字段从未出现，按拼写错误拒绝。属性模式非空表至少具备一个业务字段。

### 4.2 两种空间来源

| 基础 layer.source | position | 行为 |
| --- | --- | --- |
| inline / url，或本版新增 ref | 缺省 | 固定几何。可按面或线做专题，每个要素只更新属性 |
| inline / url / ref | 有 | 用已有点做实体。沿用 Feature.id、名称和静态属性。只允许二维 Point |
| 缺省 | 有 | 按 ID 合成点，首条有效位置前无几何，无需准备空 GeoJSON |
| 缺省 | 缺省 | 拒绝。普通 geojson 的原有必填规则不放宽 |

仅有 timeAxis 的图层启用扩展。空间源与时序源不能引用同一个 DataSet。空间源要求 FeatureCollection。GROUP 仅允许子层各自配置。timeAxis 误放到 options、非支持类型或 LayerUpdate 时明确报错。没有 timeAxis 的自定义图层和普通 GeoJSON 保持原行为。

### 4.3 注册、校验与规范化顺序

1. `validateJsonValue` 后克隆，冻结前接受 datasets 作为 data 的输入别名。两者同时出现时报 CONFIG_INVALID，提示合并到同一个字典。按原始字段名校验路径后，将 datasets 改写为 data 并移除 datasets。`parseGISAppConfig` 重复执行结果一致。`app.config.data` 和场景导出统一输出 data。
2. 初始配置递归校验时，引用必须在字典中存在，format 不能是 text。以字典自有键为准。拒绝新引用指向 `layer:` 私有 ID。`app.layers.add/addChild` 则允许引用宿主先 `await app.data.load(source,{id})` 注册且 ready 的实例。
3. `prepareInitial` 在数据加载前执行，normalize 只检查结构、类型、字段冲突，create 才调 `context.data.get(key)` 检查实例、内容与关联。禁止为 ref 再次 load。
4. Schema 在 `$defs` 新增 playbackRange、timeConfig、playbackRef、playbackJoin、positionFields、layerTimeAxis。新对象 `additionalProperties:false`，要求 source、joinField、timeField，数组 uniqueItems，时间为 integer，倍速 exclusiveMinimum 0。顶层 datasets 复用 data 字典定义，并用 `not: {required: ["data","datasets"]}` 排除同时出现。不要关闭其他图层扩展字段。
5. `$defs.layer.allOf` 新增条件。存在 timeAxis 时 type 必须 geojson。缺少 position 必须有 source，fields 不能空，禁止 positionProjection 和 interpolation。位置对象要求 x、y。空白串、额外字段、timeAxis.type 由 Schema 和 Runtime 双拒绝。跨字段相等、实际数据、引用存在、范围先后交给 Runtime。保留原递归 children 约束。

## 5. 实体级时间索引与确定性采样

### 5.1 数据结构和编译

在 `packages/temporal-core/src` 实现 `time.ts`（解析）、`compile.ts`（校验与分组）、`sample.ts`（随机访问）、`cursor.ts`（增量推进）、`index.ts`（出口）。禁止依赖 DOM、OL、Vue、GIS Core 或 spatial-analysis。纯函数错误携带 row、field、reason，由绑定层包装。该包只接收普通行、字段映射、数值时间和采样参数，不读 URL、不解析 GeoJSON。

```ts
type EntityId = string | number
type Scalar = string | number | boolean | null
type XY = readonly [number, number]
interface Channel<T> {
  readonly times: Float64Array
  readonly values: readonly T[]
}
interface EntitySeries {
  readonly position?: Channel<XY | null>
  readonly attributes: ReadonlyMap<string, Channel<Scalar>>
}
interface CompiledSeries {
  readonly entities: ReadonlyMap<EntityId, EntitySeries>
  readonly extent: { readonly start: number; readonly end: number } | null
  readonly fields: readonly string[]
}
```

1. 校验扁平普通对象数组。ID 只接受非空字符串或安全整数，严格按类型匹配，`0` 合法，`"01"`、`"1"` 与 `1` 不混用。时间转为整数毫秒，绝对值不超过 8640000000000000。坐标、数值拒绝 NaN、Infinity 和隐式字符串转换。
2. 按 ID 分组，每组按 (时间, 原行号) 升序稳定排序，不原地修改输入。对同 ID、同毫秒、同一字段保留最后一个显式值。来自不同记录的不同字段合并。坐标始终作为一个整体，禁止跨行拼 x/y。
3. 缺键表示该行没有更新该通道，不生成样本。显式 null 表示清空，生成断点。双列位置同时缺失表示无更新，两列均 null 表示清空，其余不成对情形拒绝。允许只有位置或只有属性的记录。无任何有效输出列的行跳过并计数。
4. 非空且声明 position 时至少有一行包含完整有效坐标，否则报错。单个实体只有属性时，绑定的已有点可用原几何，合成点保持不可见。静态要素缺关联键或键重复报错，原 Feature.id 若重复或转为字符串后冲突也拒绝。先检查原始 FeatureCollection，再交给 VectorSource，防止漏检。
5. 有基础源时按要素键匹配，未匹配的静态要素保持原值，孤立记录不创建新要素。无基础源时一实体一个 Feature，ID 采用带类型前缀的稳定编码（如 `s:1` 和 `n:1`），properties 存原始业务键。只在装载或替换数据时增删实体。
6. 记录输入行、重复覆盖、未匹配实体、未匹配要素和无输出行计数，供诊断和测试读取。播放范围取所有有效输出通道首末样本的并集，包含孤立实体，避免替换空间源时改变时间轴。空表范围为 null。

**索引复用**　相同 DataSet 实例、同一数据版本且记录字段映射相同的图层共享只读索引。键包含 recordField、timeField、timeFormat、位置列/投影和字段选择（区分省略与空数组）。数值字段校验应按各绑定独立执行或纳入键。游标、Feature 映射及投影结果归图层私有。不能只按字符串 ID 缓存。普通播放不重新分组、排序、解析日期或扫描整张原始表。

**模块调用约定**

| 函数 | 输入与返回 | 调用节点 |
| --- | --- | --- |
| `compileSeries(rows, spec)` | 只收字段与解析规则，返回 CompiledSeries 及诊断计数 | 数据初次绑定、DataSet.update 准备阶段 |
| `sampleAt(entity, t, options)` | 返回单实体位置与逐字段的三态结果。位置无配置时完全省略该输出 | 单元测试、首次采样与随机重定位 |
| `createCursor(compiled, options)` | 返回每绑定独享的游标。options 只包含 sampling、linearFields、interpolation、maxGapMs 等采样参数 | 绑定创建或索引换版 |
| `cursor.prepare(t, force)` | 返回变更通道、候选游标和旧游标，提供可撤销的 commit、rollback 与 dispose | 适配器 prepareFrame 内调用。候选在本帧 apply 中交换，失败时回滚 |

三态结果可用 `undefined`、`null` 和具体值表达。差量里“没有这个键”表示未变化，须用 Map.has 或自有属性检查区分“有键且值为 undefined”的回退操作。类型和函数均从新包根导出。适配器显式映射 LayerTimeAxis 到算法参数，忽略 source、featureField 等无关上下文。

### 5.2 采样优先级

每个属性和位置分别对自己的通道做 `upperBound(times,t)`，得到右侧首个严格大于 t 的下标和左邻点。先判断精确命中，再处理边界。输出要能区分“无覆盖”“显式清空”“当前值”，禁止用 `value ?? base` 合并。

| 情况 | 属性结果 | 位置结果 |
| --- | --- | --- |
| 缺通道或早于首样本 | 回退静态属性，不存在则删掉运行时键 | 已有点回退原坐标，合成点无几何 |
| 命中样本 | 精确值，包括 0、false、空字符串、null | 精确坐标，显式 null 使几何为空 |
| previous | 左值，直到该列下一次更新 | 左侧坐标 |
| nearest | 仅在通道覆盖期内比较左右距离，等距取左。左值 null 时保留清空至下一有效值，右值 null 不提前清空 | 不适用 |
| exact 未命中 | 无覆盖，包括末样本之后 | 不适用 |
| linear | 两端均为数值时插值。左 null 持续清空，右 null 则保持左值至断点 | 两端均有坐标才插值，断点同左 |
| 晚于末样本 | exact 以外保持末值 | 保持末坐标或空 |
| 超过 maxGapMs | 返回 null，触发 noData | 无几何，不参与命中 |

对设有 maxGapMs 的通道，精确命中优先。previous 与末值采用 `t-left.time > maxGapMs` 判过期，nearest 按所选样本距离判定。linear 两点间隔超过阈值时不跨越插值，改用 previous 并执行过期规则。清空保持到下一有效值。无覆盖与过期分开处理，回拖前必须移除旧覆盖。

```ts
const ratio = (t - t0) / (t1 - t0) // 去重后 t0 < t < t1
const value = v0 + (v1 - v0) * ratio
```

坐标在声明的输入坐标系内分别插值，再由适配器转换到创建时目标投影。EPSG:4326 跨日期变更线取最短经差，归一回 [-180,180]，相差恰好 180° 时保留原方向。此规则是二维显示近似，不承诺测地线或道路匹配。投影失败、结果非有限时当前帧失败，不写入损坏坐标。

### 5.3 前进、快进与回拖

- 保留无状态 `sampleAt(series,t)` 作为正确性基准。增量路径输出与该函数逐字段相同。允许复用预分配的变更缓冲区，但禁止跨订阅者泄露可变引用。
- 普通前进按图层维护下一变化时间和变化通道列表。previous 在下一样本或过期时变化，nearest 在两点的中点之后首个整数毫秒发生切换，首样本之前不提前显示，exact 在样本时刻及其后 1 ms 变化，linear 只对有效插值区间中的通道连续求值。跳过相同值和相同坐标。
- 倍速跨越多个样本时直接求目标时刻的最终值。每个字段每帧最多写一次。回拖、循环、数据换版、首次激活或越过多个区间时允许对各通道二分重定位，但不可重建索引或重放历史帧。
- 最坏建索引 O(N log N)，内存 O(K+E)，N 为行数，K 为实际产生的通道样本数，E 为实体数。随机 seek 对每条所需通道做 O(log n) 查询。仅属性且没有边界经过的帧应在图层级直接跳过。未实现增量优化前先用基准函数跑通断言。

## 6. 时钟、调度与图层协议

### 6.1 公开服务

```ts
export interface TimeState {
  readonly range: PlaybackRange | null
  readonly currentTime: number | null
  readonly playing: boolean
  readonly speed: number
  readonly loop: boolean
}

export interface TimeService {
  getState(): Readonly<TimeState>
  subscribe(listener: (state: Readonly<TimeState>) => void): Unsubscribe
  play(): void
  pause(): void
  stop(): void
  seek(time: number): void
  setSpeed(speed: number): void
  setLoop(loop: boolean): void
}
```

在 `C/temporal/time-service.ts` 实现服务，时钟计算独立到 `playback-clock.ts`，帧提交独立到 `frame-dispatch.ts`。测试注入 `{ now, requestFrame, cancelFrame }`。浏览器使用同一单调时基的 performance.now 和 rAF。无浏览器环境下初始化、读取和手动 seek 仍可用，只有 play 需要调度器。服务实例归应用，`app.time === app.context.time`。无需注册新的 AppState 切片或每帧写全局状态。

| 操作 | 明确行为 |
| --- | --- |
| getState / subscribe | 返回冻结对象，range 也冻结。可在 init 前订阅，不立即回调，首次有效提交通知。回调在发布帧后触发，重复状态不通知，退订幂等 |
| play | 正在播放时无操作。末端重播先回起点。空范围或单点保持暂停，不创建循环。autoPlay 仅首次 ready 后尝试一次 |
| pause | 取消后续回调，保留最后成功提交的时刻，不跳到下一样本。重复暂停无操作 |
| stop | 暂停并 seek 到当前 range.start，空范围无操作。停在首帧，不清空数据 |
| seek | 只收有效整数毫秒，夹到闭区间。同步完成所有可见图层更新后返回，保持原播放意图，非循环抵达末端则暂停。无范围报 APP_INVALID_STATE |
| setSpeed | 有限正数。以最后提交时间和当前单调时钟重建锚点，禁止把历史时间乘新倍速 |
| setLoop | 仅收布尔值。恰好命中 end 时显示末帧，超过后才回绕 |
| 无任何播放图层 | 有显式 range 时仍可手动操作独立时钟。没有显式 range 时 currentTime 与 range 均为 null，playing=false |

推进按 `raw = anchorTime + floor((now - anchorNow) * speed)`。非循环夹到 end 并停。循环且 raw > end 时取 `start + ((raw - start) % (end - start))`。先排除零长度，防止除零。时钟跨度和乘积超过安全精度时报错并暂停。seek、恢复、变速和范围重算时重新锚定。后台标签页恢复后直接定位目标帧，不补跑丢失帧。每应用最多一个待执行 rAF，回调捕获代次，暂停、销毁或重排后旧回调直接退出。

### 6.2 内部句柄端口

为 `MapLayerHandle` 新增可选 `readonly playback?: LayerPlaybackPort`，端口类型从 core 公共类型入口导出。保持 `capabilities.temporal` 的字段探测和过滤方法原样，避免老适配器只实现过滤就被误判为能播放。

```ts
export interface LayerPlaybackPort {
  getExtent(): PlaybackRange | null
  prepareFrame(time: number | null, force: boolean): PlaybackChange | undefined
}
export interface PlaybackChange {
  apply(): void
  rollback(): void
  afterCommit?(): void
  dispose?(): void
}
```

`prepareFrame(null,true)` 清除覆盖并恢复静态状态。force 表示重新计算，仍应比较结果再写。没有变化返回 undefined。端口不自行启动时钟，不通过 AppContext 反查 GISApp。

**接线顺序**

1. 在 assembleApp 中构造 layers 和 time，以闭包向 time 提供 LayerServiceImpl 的内部读取函数。该函数遍历 `tree.list()`，按 `tree.isActive(instance)`、`instance.getInternalHandle()?.playback` 筛选，返回实例身份、实际 visible 和端口。只在结构变化时刷新缓存，禁止普通帧查询全树。
2. 初始化时先设置 time 配置，暂停调度。工厂在 `createGeoJSONLayer` 的最终 handle 上挂端口，通过原 `trackLayer` 返回。LayerCreation 在工厂返回后的受保护 try 内检查，声明 timeAxis 却没有端口时报错并走 releaseOwnedLayer。没有绑定的句柄零改动。
3. 暂存节点不进入活动列表。init 内最后一个 addPrepared 完成后统一收集端口，显式 range 优先，否则取所有已绑定层（含隐藏层）有效范围的并集，求初值并同步提交首帧，再进入 ready。首帧失败沿用 init 异常清理路径。
4. ready 后，应用装配时先于外部观察者订阅 layers 事件。add、remove、visibility、update 后重读活动实例，按实例身份和数据版本消重。组事件重查叶节点的有效 visible，不能仅处理事件 ID。若可见性通过 update 改变也要处理。order 不改变播放。工厂阶段预校验和预采样，发布后的运行错误按第 6.3 节处理，不宣称回滚已发布的树。
5. 移除和数据替换引起范围变化时保留并夹紧当前时刻。首次从空变非空取待用初值或 start。若自动范围变空则暂停并清空。缩至单点提交一次后暂停。隐藏层保留索引，跳过普通帧，恢复可见时在下次绘制前按当前时间强制同步。动态 add 完成、父组恢复可见后不等待下一次 tick。
6. 移除起始即令端口失效，清理时按实例身份删除缓存，防止同 ID 重建后旧回调污染新层。`app.unmount()` 暂停，重新 mount 保留游标、显式 play 才继续。`app.dispose()` 请求关闭时同步取消 rAF、禁用写入，初始化失败同样处理。清理资源时注销事件、清空缓存及订阅。无 UI 宿主直接解绑 map target 时自行 pause。

### 6.3 一次提交一帧

```mermaid
flowchart TD
  A["seek 或时钟推进"] --> B{"有效时间或绑定有变化？"}
  B -->|否| C["跳过"]
  B -->|是| D["可见图层准备差量"]
  D --> E{"全部准备成功？"}
  E -->|否| F["释放暂存并暂停"]
  E -->|是| G["按顺序应用图层差量"]
  G --> H{"全部应用成功？"}
  H -->|否| I["逆序回滚已尝试的写入"]
  I --> F
  H -->|是| J["提交游标和时间"]
  J --> K["同步选中状态并通知订阅者"]
```

- 先全部 prepare，暂存游标和读写差异，不动可见状态。用现有 `C/layers/layer-engine-effects.ts` 的 `applyEngineEffects(changes,'time-frame')`，失败要连同出错的那个 effect 一起回滚。回滚同时恢复各通道游标、属性、几何、增量边界及缓存。所有 change 在 finally 逆序 dispose，包括 prepare 途中失败的前序项。
- 每层 apply 可暂时切换私有游标并提供逆操作，全部成功后才对外发布时钟和新游标。afterCommit 仅做无须回滚的通知，观察者异常隔离并报告。执行过程中拒绝嵌套帧写入，抛出 APP_INVALID_STATE / busy。订阅回调须在解除写锁后执行，按快照遍历，回调发起的新命令按序处理，不能递归覆盖正在通知的帧。
- 手动 seek 出错同步抛错，自动帧出错暂停并通过 app:error 报告一次。保留最后成功时刻，标记目标层下次强制重算。若回滚本身失败，保留 cleanupErrors，禁用故障绑定直到移除重建。这里保证 SDK 提交边界一致，原生 OL 同步事件仍可能看到中间值，内部监听器使用写入保护。
- 普通帧禁止调用 `app.layers.update`、`DataSet.update`、`setTimeFilter`、`beginDataChange`、`state.refresh` 或 `layers.batchMutation`。无选择状态变化时不增加 layer.version 或应用 revision，不发 layer:updated。独立订阅者从 `app.time.getState()` 读取时间。

## 7. OpenLayers 接入

### 7.1 创建与资源所有权

建议新增 `O/layers/geojson/playback-binding.ts`、`playback-frame.ts`、`playback-index.ts`。沿用 geojson-layer.ts 的 ResourceScopeImpl 和 catch 清理。保持无 timeAxis 分支原行为，不为普通层分配索引、基线快照或监听器。

| 资源 | 获取与释放 |
| --- | --- |
| 基础 inline / url | 继续由 loadOwnedDataSet 以 `layer:<layerId>` 创建。释放时先解除绑定，随后仅删除同一实例 |
| 空间 ref、时序 ref | 从 context.data.get 获取 ready 实例。图层只持有使用权，移除图层释放引用与订阅，不能 remove 共享数据 |
| 合成轨迹 | 创建空 VectorSource 并在初次绑定按实体创建稳定 Feature。无需虚构 layer 私有数据集，不调用普通空间源 bindVectorData |
| 绑定的工作对象 | 每层保留 Map<业务ID,Feature>、静态基线、当前覆盖、投影转换函数与游标。索引按应用与数据实例复用，清理时释放引用 |
| 取消与重复销毁 | 每次 await 后检查 signal，异步阶段结束后重新核对 DataSet 身份。所有释放幂等，异常仍继续释放其他资源 |

扩展 GeoJSONLayerConfig 为可区分的联合，普通分支 source 仍必填，轨迹分支必须有 position 才允许缺失。RasterConfig 在类型层排除 timeAxis。不要通过强转让原 `loadSource` 解构 undefined。`createGeoJSONLayer` 先分支解析基础源，再构造 vectorSource、styling、properties、绑定、搜索及 handle。播放层无论来源都不暴露 writableTarget，现有绘制/测量写入会把动态投影写回源数据。明确将时序层设为工具目标应提示改用独立普通 inline 图层。

### 7.2 当前属性与坐标

本版采用**仅在 OL 工作 Feature 上应用差量**。保存每个被覆盖键的原始存在性、原值和原始点坐标副本。DataSet.data、app.config 和输入 GeoJSON 保持不变。持有工作 Feature 的插件会读到当前值，读取原始数据用 DataService。

1. 每个实体先计算位置差异，再独立遍历属性通道。两者都参与同一 PlaybackChange。字段使用 `feature.set(name,value,true)` 和 `feature.unset(name,true)` 静默写，显式 null 用 set。回退时按原始存在性恢复或删除。静态几何在纯属性帧零写入。
2. 只在坐标变化时变更现有 Point，优先 `point.setCoordinates(xy)`。无几何到有几何时再 setGeometry，清空用 setGeometry(undefined)，保留 Feature 身份。按创建时的实际投影用 OL transform，坐标相同时不重复写。禁止直接改内部坐标数组、静默替换 geometry 或关闭空间索引。可在恢复时重用缓存 Point。
3. 纯属性写入结束后每个有变化的图层至多一次显式 `vectorLayer.changed()`。坐标变化会引起 Feature、VectorSource 原生通知与空间索引维护，不能承诺只有一个原生事件。禁止逐要素调用 renderSync、重装样式或 clear/addFeatures。
4. 在 vector-properties.ts 增加显式属性缓存失效入口。静默属性写使当前字段、值、观测统计缓存失效，不能只等 source.change。动态坐标修改不得触发全表时间探测。拆开静态时间维度缓存与当前统计缓存，静态维度仅在基础数据替换后重建。
5. 按 ID 生成点的实体在无坐标时无几何。绑定已有点在首样本前用基线，显式清空或过期后也无几何。缺位置的普通属性行不影响上一次坐标。替换空间数据时从新 Feature 采集基线，绝不能从已应用过播放的旧 Feature 提取。

### 7.3 渲染、筛选与查询一致性

| 能力 | 开发要求 |
| --- | --- |
| 专题样式 | 复用 vector-styling 的 ruleFor、category、interval、noData 与颜色缓存。静默写后重绘，禁止每帧重建 Legend 或自动重算分级断点 |
| 原时间筛选 | getTimeDimensions / setTimeFilter 继续基于静态字段和闭区间。给 vector-properties 注入静态字段读取函数，动态覆盖同名列也用基线过滤。不将播放行的 ts 自动加入维度 |
| 可见与命中 | 有效层可见、播放位置有效、原时间谓词和图例筛选同时满足。vector-styling 的 matchesFeature 和样式函数共同应用位置有效性。无几何不能靠 ID 兜底命中。旧无播放层完全保持原语义 |
| 搜索及点击 | vector-search 复用 matchesFeature，describeFeature 得到当前属性，坐标取当前几何。点击与新搜索为调用时快照，历史结果不随时钟改变。多选候选确认前重验可选性，对已移动或过期的候选重新拾取或取消 |
| 字段读取 | getFields、getFieldValues、getFieldObservations 返回当前投影下的全量要素属性，继续保留原有全源统计口径，不因过滤删行。getDataLocation 返回当前有几何的全源范围，空时 undefined |
| 选择与高亮 | 保留已选引用的点击时快照。高亮标记跟随当前点移动。属性变更导致图例不匹配、坐标清空或实体移除时清空选择一次。未失效时不触发新选择事件。不得每帧重新 select |
| 事件保护 | 扩展 vector-data-sync 的 replacing 保护或新增独立的同步写标记。使 selection-highlight 的 syncGeometry 在事务内跳过，成功后只同步已选要素，回滚后恢复。纯属性静默写也要在成功后主动复核选中性 |

新增的选中同步入口可放在绑定与 OLSelectionHighlight 共享的按 VectorSource 索引的 WeakMap 中。监听器随原 sourceListeners 解除。只在受影响层有选择时执行。禁止每帧取消所有图层的拾取或扫描全图层寻找高亮。

## 8. 数据替换、共享与失败恢复

### 8.1 事务必须覆盖的两条路径

`app.data.get('vehicle-log')!.update(nextRows)` 替换时序表。`app.data.get('layer:cars')!.update(nextGeoJSON)` 替换私有空间源。共享空间源使用实际配置键。两次 update 各自原子，不提供跨两个独立 DataSet 的联合事务。建议先为单一数据源完成下列流程，再加入跨层测试。

| 阶段 | 时序表替换 | 基础 GeoJSON 替换 |
| --- | --- | --- |
| prepare | 校验全表，构建候选索引、字段集合与映射。合成点按新旧 ID 求增删交集。保存旧索引和当前覆盖 | 扩展原 bindVectorData 的同一参与者。读取候选 Feature、检查关联键与几何、生成新基线和绑定，保留 previousFilter |
| apply | 按已提交的当前时间求候选差量，撤销新表不再包含的覆盖，更新合成点集合。暂存共享索引指针 | 在 replacing 保护内执行原替换逻辑，切换映射并采样当前帧。按原逻辑清理失效过滤字段 |
| rollback | 恢复旧指针、属性、几何、被移除的 Feature 对象、索引与游标。丢弃新实体 | 恢复旧 Feature 对象、旧映射、时间过滤、旧基线和选中标记。失败单独收集 |
| afterCommit | 发布索引版本，调用本层 change.commit 一次，清理失效选择。通知时钟重新读取范围 | 延用原 change.commit 与 clearObsoleteSelection，避免重复提交 |
| dispose | 释放候选/旧资源、写保护与 change 租约，即使其他层 prepare 失败也执行 | 保持原清理顺序，确保 replacing.delete 与租约释放 |

- 使用 `DataSet.registerUpdateParticipant`，不得只在 subscribe 中更新。`registerUpdateParticipant` 不可用时绑定失败。一个图层对同一数据集只取得一次 `beginDataChange()`。准备阶段先完成可能抛错的计算再取得租约，已取得而未返回的租约要本地 finally 释放。
- 共享时序源建议一个 DataSet 级协调对象统一注册一个参与者，候选索引按字段映射只构建一次，内部按所有活跃绑定组合子 change。若中途 prepare 失败，已创建的子 change 全部 dispose。apply 出错时只逆序回滚已尝试项一次，不能在内外两层重复回滚。不得缓存失败候选。静态源可保留每层原参与者。
- `DataSetImpl.commitData` 在 apply 与 commit 都成功后才 setReady，afterCommit 仅做通知。范围重算由 layer 事件触发，在本次批量变更事件发布时读取最终结果，按版本去重。若范围夹紧改变时刻，再同步所有受影响层。重算导致的帧故障走 6.3 的暂停与报告路径，不能把已提交的数据误报为未提交。更新过程中禁止 reentrant seek 或再次更新同一层。
- 数据替换属于低频真实数据变更，相关层 version 应增长一次。未修改的层即便被同步到新时刻也不增长版本。传入与前次相同的数组引用也按一次新 update 处理。禁止业务代码在 update 后原地修改数组。
- 在创建与异步装载期间，取引用后到注册参与者前若存在 await，注册前再读取最新 ready 实例与内容，防止漏更新。绑定失败、组的后续子层失败、父层删除、init 失败、abort 都应释放已注册参与者。

### 8.2 引用释放

在 `C/types/data.ts` 的 DataSet 增加可选 `retain?(): Unsubscribe`，内置 DataSetImpl 维护独立的租用计数。时序绑定必须获得此能力。计数只保护释放，不阻止 update，不能把计数检查放进 update 也要调用的 assertIdle。新增 `assertDisposable()` 检查空闲且零租用。

- `data.remove(id)`、直接 `dataSet.dispose()` 对租用中实例抛 APP_INVALID_STATE，reason 为 dataset-in-use。`data.clear()` 先遍历全部实例做预检再释放，某项被占用时不得先删其他数据。旧未租用数据行为保持。
- 绑定销毁先退订参与者、解除索引引用，再释放租约。私有 layer 源也应受保护，先归还再走 loadOwnedDataSet 的释放回调。用 ResourceScope 的逆序清理和显式幂等回调保证顺序。
- 同一数据集被两层共享时删掉一层不能中断另一层。最后一个使用者退出后清理索引，不自动移除应用拥有的数据。资源销毁顺序保持停止调度、释放图层、清理业务数据。保留 cleanupRuntime 对 pending 操作的 abort 和 settle。

## 9. 导出与重新加载

**导出的是可再播放的场景。** 即使 V1 已移动，也不能把当前坐标写进初始 GeoJSON。只在场景包含 time 配置或有持久化播放图层时补充时间配置，普通场景输出不变。

| 入口 | reference（默认） | inline-live |
| --- | --- | --- |
| `app.layers.exportConfig` | 保留原空间源和 timeAxis 声明。ref 是外部依赖 | 私有空间源按原 getInlineSource 读取最新基础数据，命名 ref 保留。仅导出层时仍需宿主提供字典 |
| `app.exportScene` | 字典使用原声明和 URL。运行时更新过的数据内容不会被保存 | 递归遍历实际导出的图层，收集所用的时序及空间 ref，各写一次最新 ready 数据到 `data[key]={type:'inline',data:...}`。其余数据延续旧策略 |
| 合成点 | 省略空间 source，保留时序引用 | 仍省略空间 source，不导出合成点快照 |
| 时间 | 保留显式 range，不固化自动推导范围。写当前有效时刻、倍速、loop，强制 autoPlay=false | 同左。范围为空时不写 null 时间 |
| 临时图层 | 遵循原 transient 和空组排除，运行时专为临时图层加入的数据不得自动带出 | 同左 |

**必须处理的导出细节**

1. `LayerInstanceImpl.exportOwnConfig` 显式投影原 timeAxis。空间 ref 在原 inline-live 分支前识别，避免重复内嵌。`GISAppImpl.exportScene` 先获得一次 layers.exportConfig，再递归收集 ref，补顶层 data、time。运行时动态加载的数据若没有初始声明，reference 抛 `configExportError('undeclared-ref',path,...)` 并提示用 inline-live。inline-live 读取不到 ready 数据时失败，禁止悬空引用。
2. `projectExportResources` 的凭据正则会命中属性名 `key`。只在已校验的 `timeAxis.source` 和支持的空间 ref 位置，按精确结构 `{type:'ref',key:string}` 单独重建冻结对象，拒绝任何多余键。其余字段继续走现有资源检查。禁止全局放开 key，禁止仅凭任意对象带 type=ref 就跳过检查。顶层命名字典 ID 仍受原凭据规则保护。
3. URL 保留原 baseUrl 解析、临时 URL 与凭据拦截。内联数据按 `exportInlineSource` 校验 JSON、深拷贝并冻结，不序列化 OL 对象、索引、游标、定时器、监听器。导出时处于数据或帧写入中则按 busy 拒绝。
4. 测试第二次 init 需创建全新 app。reference 使用未变的源验证，inline-live 在修改空间与时序源后验证。除当前时刻外，再 seek 到首帧和末帧比较，才能发现把当前结果误当基线的错误。

## 10. 错误分类

沿用 `GISRuntimeError`。保留原底层异常为 cause，detail 提供 path、layerId、dataSetId、row、field、reason 中相关项。行号从 0 开始，不回传整条记录或带令牌的 URL。

| 场景 | code / stage | 结果 |
| --- | --- | --- |
| type、position、fields 配错，引用声明缺失 | CONFIG_INVALID / config-validation | init 在请求资源前失败。示例路径 `layers[1].timeAxis.position.x` |
| 动态 ref 不存在或尚未 ready | DATASET_NOT_FOUND 或 APP_INVALID_STATE / time-bind | 拒绝添加，释放工厂资源 |
| URL 加载失败 | DATA_LOAD_FAILED / data-load | 保留原错误和 abort 行为 |
| 行值不合法、关联重复、几何不支持 | CONFIG_INVALID / time-bind 或 data-update | 整次拒绝，detail 标出行列和实体，保留上个可用版本 |
| 运行中调度失败、写入冲突 | APP_INVALID_STATE / time-frame 或 time-control | 暂停或拒绝重入，报告一次 |
| 已销毁仍控制、初始化前调用控制 | APP_DISPOSED 或 APP_INVALID_STATE / time-control | 不再调度，退订仍幂等 |
| 导出缺引用、非法资源 | APP_INVALID_STATE / scene-export | 延续 configExportError 的 reason 与 path |

若经过已有图层工厂包装，测试同时验证外层 stage、内层 cause 与 detail。避免为同一 init 失败重复发送 app:error。

## 11. 性能预算与验证方案

### 11.1 防止快进拖垮渲染

时钟每次只提交最新目标时间。订阅频率、数据采样频率、地图实际绘制频率彼此独立。属性是离散值时，播放 60 次调度不意味着重绘 60 次。运动要素数量决定几何写入成本。Point 更新仍会触发 OL 的空间索引和事件，不能凭算法复杂度承诺百万点帧率。

- 不创建每层定时器。手动 seek 保持同步，未来拖拽 UI 在调用侧按 rAF 合并，最后一次松手强制提交。播放帧禁止 fetch、全量 GeoJSON 解析、克隆全表、重建 Layer/Source、逐要素重新构造 Style。
- 首版对加载和 DataSet.update 保持同步索引编译语义。若长任务集中在编译阶段，单独评估 Worker 预编译与可转移 TypedArray，不能在同步事务里直接 await。若瓶颈在 OL 几何写入，另测渲染批处理、数量分级和 WebGL。禁止未经测量默认引入固定跳帧或丢弃用户最终 seek。
- 不把逻辑时间上报到全量 AppState。仅在测试或性能入口记录 compileMs、indexBytes（仅统计实际可测数组）、sampleMs、applyMs、changedFeatures、geometryWrites、attributeWrites、explicitRedraws、rAF 间隔、长任务与帧丢失数量，区分采样、提交和浏览器绘制。

### 11.2 可复现的测试集

在 `examples/basic-vue/performance/` 旁扩展独立入口或脚本，使用固定种子生成，不把大文件提交仓库。相同机器和浏览器、固定视口 1280×720、DPR 1 和 2 各跑一轮，预热 5 秒，采样 30 秒，重复 3 次，记录环境、行数、实体数、可见数量、P50/P95 与最大值。若资源不足，保留可复现命令、实际跑过的规模及限制。

| 场景 | 输入 | 必查项 |
| --- | --- | --- |
| 离散属性 | 10,000 个静态点 × 50 个采样时刻，间隔 1 s | 同一属性区间连续 100 次 seek，值无变化时显式重绘为 0。跨界每层至多一次显式重绘 |
| 混合轨迹 | 1,000 辆车 × 100 条位置，每隔 5 条额外更新状态 | 同一帧同时更新坐标与状态。统计 1×、10×、60×，末帧与随机查询一致 |
| 共享源 | 两层引用同一 URL、映射相同，一个隐藏，一个可见 | 请求一次，索引一次，不共享游标。隐藏层普通帧零写入。恢复后直接到当前时刻 |
| 压力回拖 | 固定种子 500 次正反向 seek，重复 20 次 add/remove | 最终时间、值和几何正确，活动时钟、绑定与订阅计数回到基线，无滞留订阅与请求 |

建议将每帧采样加提交 P95 ≤ 16.7 ms 作为 60 Hz 主线程探索目标，同时记录真实渲染。该数值尚未实测，不作为所有设备统一承诺。硬性验收为上述工作量约束、正确性和资源清理。

## 12. Codex 执行清单

### 12.1 工作区接线

- [ ] `packages/temporal-core/package.json` 用 `@gis-kit/temporal-core`，保持 private、ESM、dist/index.js、dist/index.d.ts。参照 packages/core 的 build、typecheck、clean。tsconfig 继承根 base，NodeNext、composite、declaration、rootDir=src、outDir=dist、lib 仅 ES2022、types 为空。相对导入带 .js。
- [ ] 根 `tsconfig.json` 增加 reference。`packages/adapter-ol/package.json` 增加 `workspace:*` 依赖，对应 tsconfig 增加 project reference。`vitest.config.ts` 增加源码 alias，`tsconfig.test.json` 增加 paths。检查 pnpm-workspace 包含新包，由 pnpm 更新 lockfile。算法包只供适配器运行时调用，core 保留自身的图层契约类型。通过类型测试检查两者映射，无循环依赖。
- [ ] 新增 `C/types/time.ts`、`C/config/time-config.ts`、`C/temporal/{time-service,playback-clock,frame-dispatch}.ts` 以及第 7 节的 OL 模块。修改第 3 节列出的已有文件，优先抽出小函数。不要把索引、采样、数据注册继续堆进 LayerService。
- [ ] `examples/basic-vue/temporal.html` 使用第 2 节场景，加载 `src/temporal-main.ts`。设置地图容器尺寸，页面不实现播放条。演示可以通过测试专用入口暴露 play、pause、seek、read、destroy。演示在 Vite dev server 下可访问。若要求 build 后直接打开此路由，补 Vite 多页 input 且保留原首页。
- [ ] 在 doc 补使用说明、导出规则、已知限制。保留 `doc/timeline-design.md` 和 `doc/timepicker.md` 原样，本次不执行里面的界面开发计划。

### 12.2 按可验证功能分步交付

| 顺序 | 代码任务 | 退出条件 |
| --- | --- | --- |
| T0 基线 | 核对分支、已有测试、工作区脚本与本地修改。将第 2 节固化成 fixture，先加失败测试 | 确认旧测试基线和新增测试的预期失败原因 |
| T1 配置 | 接入 time、timeAxis、datasets、Schema、类型出口，完成封闭字段验证 | 合法示例与规范化后配置均通过。误配带路径。普通场景输出不变 |
| T2 算法 | 新包、时间解析、按实体按列索引、采样与前进游标 | 独立运行第 2 节全部断言，随机访问与增量结果一致 |
| T3 时钟 | 装配 app.time、句柄端口、首帧、生命周期、帧回滚。先接 fake handle | 假时钟可复现，失败时不发布半帧，零重复 rAF |
| T4 属性闭环 | GeoJSON 绑定、引用保护、静态基线、样式、字段、时间过滤、选择 | 先用 sites + seek 跑通红绿灰与回拖，确认坐标零写入 |
| T5 轨迹闭环 | 现有 Point、无空间源、双列坐标、投影、稀疏记录 | cars 和 trace-only 的中点、边界、命中、回拖与高亮通过 |
| T6 数据与导出 | 两类数据替换、共享索引、失败恢复、引用清理、场景往返 | 两层联合回滚、重载、移除重建、dispose 通过 |
| T7 性能与回归 | 时间推进优化、无 UI 示例、浏览器冒烟、性能报告与文档 | 完成下表测试和根检查，记录实测环境、未覆盖项与变更文件 |

不要把某个阶段的 stub 当作最终交付。若实施时已有同名时间服务，先比对本规格 API，合并为单一时钟。每步只跑相关测试，最后跑一次全仓检查，避免重复输出大段日志。

### 12.3 自动化测试矩阵

测试放在各包 `test/**/*.test.ts`。单元测试用可注入单调时钟，不依赖真实等待。OL 测试沿用 `packages/adapter-ol/test/integration.test.ts` 的装配方式，浏览器用实际地图渲染。每条至少有一个可失败的行为断言。

| 用例 | 新增或扩展的测试文件 | 关键断言 |
| --- | --- | --- |
| A01 | core/test/config-schema.test.ts | 同名/异名键、字符串/双列坐标、纯属性、纯轨迹、混合、递归 GROUP、data 兼容、重复 parse |
| A02 | 同上 | timeAxis.type、position 为 null 或缺 y、无位置却给 interpolation、非 geojson、缺静态源、别名冲突、负速度、错误路径。区分 Schema 和语义校验 |
| A03 | temporal-core/test/compile.test.ts | 乱序、跨时区同一瞬间、0 秒、重复行字段合并、无时区、非法日期、溢出、空表、ID 类型、不变输入 |
| A04 | temporal-core/test/sample.test.ts | 缺键、null、0、false、exact 过点清除、nearest 平局、线性断点、maxGapMs、跨日期变更线、首末点 |
| A05 | temporal-core/test/cursor.test.ts | 固定种子随机时刻，逐列对照独立慢速参考算法，覆盖快进、回退、重复时间、单点和超大步进 |
| A06 | core/test/time-service.test.ts | t=0、2× 运行 250 ms 到 500，再改 4× 运行 250 ms 到 1500。暂停无漂移，循环整端点、越界取余、autoPlay、重复 play |
| A07 | core/test/playback-layers.test.ts | 两应用隔离、组隐藏与恢复、addChild、动态范围扩缩、同 ID 重建、创建失败、移除中帧、dispose 后旧回调无效 |
| A08 | 同上 | 第二个 handle.apply 写一半后抛错，两层均恢复旧值。prepare 失败释放前序项，观察者抛错不撤销成功帧 |
| A09 | adapter-ol/test/playback-attributes.test.ts | 固定点线面、专题颜色、getFieldObservations、时间过滤与图例过滤交集、搜索和重新点击、不污染 DataSet |
| A10 | adapter-ol/test/playback-track.test.ts | 第 2 节全表，轨迹与属性同时生效，原始和合成点身份、4326/3857、选中跟随、旧位置不再命中、无坐标点不命中 |
| A11 | adapter-ol/test/playback-data.test.ts | 两层共享，恶意插入一个失败参与者，验证原 DataSet、Feature、索引、时间、选择与版本不变。随后合法更新成功 |
| A12 | 同上 | 替换静态 FeatureCollection、变更 ID、移除属性、清空及重新填充、引用占用 remove/clear/dispose、工具写入被拒、取消 URL 请求 |
| A13 | core/test/scene-export.test.ts 及 OL 往返测试 | reference、inline-live、URL baseUrl、transient、运行时 ref、无空间源。合法 ref.key 可导出，其他 key/headers 仍被拒绝 |
| A14 | examples/basic-vue/test/temporal-browser.mjs | 真浏览器首帧、seek、像素颜色、拾取位置变化、渲染完成后截图、停播、重建、页面无未捕获异常 |

### 12.4 验证命令

使用根 package.json 指定的 pnpm 12.14.0 和兼容 Node 环境。仓库根执行。首次接入新增工作区依赖后运行 pnpm install。测试文件路径按上表创建。

```bash
git status --short
git rev-parse HEAD
node --version
pnpm --version
pnpm install
pnpm --filter @gis-kit/temporal-core build
pnpm --filter @gis-kit/gis-core build
pnpm --filter @gis-kit/adapter-ol build
pnpm exec vitest run packages/temporal-core/test
pnpm exec vitest run packages/core/test/config-schema.test.ts packages/core/test/time-service.test.ts packages/core/test/playback-layers.test.ts packages/core/test/scene-export.test.ts
pnpm exec vitest run packages/adapter-ol/test/playback-attributes.test.ts packages/adapter-ol/test/playback-track.test.ts packages/adapter-ol/test/playback-data.test.ts
pnpm check
git diff --check
```

浏览器脚本是本次新增交付，参考现有 grid-browser.mjs 的浏览器启动方式。终端一运行 `pnpm --filter @gis-kit/example-basic-vue dev --port 5173 --strictPort`，终端二运行 `node examples/basic-vue/test/temporal-browser.mjs http://127.0.0.1:5173/temporal.html`。浏览器脚本自行等待地图可用，暂停后按固定时刻 seek，等待对应 rendercomplete，再做断言。无画面变化时不要无限等待新 rendercomplete，设置超时与失败截图。根 pnpm check 不代替浏览器脚本。

### 12.5 设计阶段已做的核对

第 2 节 JSON 已按基线 Schema 加拟议约束的临时验证模型检查。原输入与规范化输入均通过，另有 9 个无效配置按预期被拒绝。将 datasets 映射到 data 后，使用基线 Core 的 normalizeConfig 验证基础配置及重复解析。另按独立计算复核第 2.1 节 7 行数据。基线解析器仍不理解新增播放协议，这些核对不代表已经实现 SDK。执行者必须在目标仓库运行上述正式测试，特别是 OL 的实际像素、命中与帧耗时。

## 13. UI 后续备注与完成标准

**UI 留待单独设计。** 后续 Timeline 读取 app.time.getState()，通过 subscribe 订阅，调用 play、pause、stop、seek、setSpeed、setLoop。组件卸载只负责退订。TimePicker 的查询范围、播放范围和时间轴可视范围分别维护。本期不加 Vue 组件、控制条、样式、主题参数、面板配置或自动联动。

Codex 完成后提交变更摘要、实际执行命令与通过数、首末帧和中间帧的结果、浏览器及性能数据、已知限制。以下各项全部核实后方可报告功能完成。

- [ ] `timeAxis` 无类型开关。省略 position 坐标零写入。提供 position 后位置与属性互不排斥。
- [ ] 共享同一行表的多个图层可各自决定是否读取位置。只改属性的记录不切断轨迹，只改位置的记录不清空属性。
- [ ] 无 UI 能启停、定位、变速和循环，暂停、回拖、隐藏恢复后结果一致。
- [ ] 普通帧不改原始数据，不重建图层和要素，不污染配置版本。旧过滤、图例、搜索、拾取和高亮回归通过。
- [ ] 数据替换失败能恢复，导出后能重新播放，销毁后没有活动时钟、租约、监听器或失效层回调。
- [ ] 空间分析及既有动态网格示例不改语义。没有交付 UI，不声称支持尚未验证的图层规模。
