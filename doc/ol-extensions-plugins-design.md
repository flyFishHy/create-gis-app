# @gis-kit/ol-extensions-plugins 详细设计

> 版本：设计草案 v1.0 · 2026-12-04（北京时间）  
> 仓库：[flyFishHy/create-gis-app](https://github.com/flyFishHy/create-gis-app)  
> 源码基线：`main` / [`94f0e154e8eb767ab4477d7da729f71c2a28edbe`](https://github.com/flyFishHy/create-gis-app/commit/94f0e154e8eb767ab4477d7da729f71c2a28edbe)，提交时间 2026-12-04 22:10:30 UTC+8，提交说明「重构」。  
> 包名：`@gis-kit/ol-extensions-plugins`；目录：`packages/ol-extensions-plugins`。  
> 文档性质：基于固定提交的静态代码审查与实施设计。下文将“现状”“V1 决策”“后续能力”区分。未修改远程仓库、未执行构建/测试/性能基准，示例代码是实施契约而非已经验证的完整实现。

## 0. 执行摘要

将目前 `examples/basic-vue` 中手写的 Sector Runtime 插件迁移为官方可复用插件。保留 `ol-extensions` 独立于 GIS Runtime 的纯 OpenLayers 定位，不改变 `gis-core` 的插件安装、图层注册及异步更新模型，不让 `adapter-ol` 反向依赖扩展库。

业务使用目标：

```ts
import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';
import { createVueUI } from '@gis-kit/ui-vue';

const app = createGISApp({ id: 'radio-network' });
app.use(createOLAdapter())
  .use(createOLExtensionsPlugin())
  .use(createVueUI());
await app.init(appConfig);
await app.mount('#app');
```

安装官方扩展插件后，只需要在配置中声明 `type: 'sector-webgl'`、数据源、字段映射、几何参数和通用样式。插件不自动创建业务图层，不自动安装其他 Adapter，不要求业务编写 LayerTypeDefinition、MapLayerHandle、拾取或高亮桥接。

V1 聚焦：官方插件入口、类型安全配置、旧示例迁移、频点专题分类、基础样式、图层定位、重叠拾取、选择高亮、异步样式事务、资源释放、与现有 `@gis-kit/thematic` 的频点自动图例生成能力（通过现有观察值契约）。不在本次实现完整时序、任意指标分级、动态换源、通用扩展控制器、空间分析、插件市场等功能。

## 1. 当前源码审查

### 1.1 当前架构事实

| 位置 | 已实现能力 | 对本次设计的意义 |
|---|---|---|
| [`examples/basic-vue/src/sector-layer.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/examples/basic-vue/src/sector-layer.ts) | `sectorPlugin` 名为 `business-sector`，注册 `sector-webgl`，创建原生图层并适配 Runtime | 迁移主入口，不重写核心链路 |
| [`examples/basic-vue/src/sector-style.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/examples/basic-vue/src/sector-style.ts) | 频点固定为 `frequency`，图例转换、基础样式转换及旧工作区迁移 | 通用转换进入新包；仅属于示例的历史迁移仍留示例 |
| [`packages/core/src/runtime/gis-app.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/runtime/gis-app.ts) | `use`、依赖顺序、安装、init、资源作用域 | 已有插件机制足够 |
| [`packages/core/src/layers/layer-creation.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/layers/layer-creation.ts#L59-L117) | 先 normalize，构建暂存图层树，挂载后发布；只向工厂投影生效图例 | 插件不得重复挂载或保存多套图例 |
| [`packages/core/src/layers/layer-instance.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/layers/layer-instance.ts#L439-L509) | `expectedVersion`、更新串行队列、`commitUpdateAsync`、提交后状态发布 | 必须保留 await 与回滚语义 |
| [`packages/adapter-ol/src/ol-adapter.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/adapter-ol/src/ol-adapter.ts) | `createOLLayerHandle`、`useOLMap`；内置 xyz/wms/wmts/geojson | 新包只调用公开 API |
| [`packages/adapter-ol/src/layers/common/create-layer-handle.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/adapter-ol/src/layers/common/create-layer-handle.ts) | 通用 setter、异步样式桥接、`validateOptions`，默认只支持 opacity | 需分离初始化扩展参数与通用可更新参数 |
| [`packages/ol-extensions/src/sector/SectorWebGLLayer.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ol-extensions/src/sector/SectorWebGLLayer.ts) | `setData`、`setStyle`、`setGeometry`、`setFilter`、`pick`、`setHighlight`、`getRecord`、`getFrequencyValues` | 原生层负责渲染与资源；不复制算法 |
| [`packages/ui-vue/src/workspace-config.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ui-vue/src/workspace-config.ts) | 基于 `app.config` 保存初始图层的 live style/legends/opacity | 配置迁移要在 `app.init` 前完成；动态参数不能假定已自动持久化 |
| [`doc/thematic-runtime-integration-design.md`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/doc/thematic-runtime-integration-design.md) | 已实现 `getFieldObservations` 到 LegendEditor 的统计生成入口 | Sector 可补观察值，无须引入第二套生成 UI |

特别说明：虽然当前专题包目录仍叫 `packages/geojson-style-kit`，其 [package.json](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/geojson-style-kit/package.json) 的实际 npm 包名已是 `@gis-kit/thematic`。本设计以真实包名为准。

### 1.2 当前问题和处置级别

| ID | 优先级 | 问题 / 事实 | V1 处理 |
|---|---|---|---|
| S01 | P0 | 业务示例承担正式插件实现 | 迁移并产品化 |
| S02 | P0 | `cellId/azimuth/frequency`、100m/30m/3圈/[60] 硬编码 | 配置化字段、几何；几何默认值明确 |
| S03 | P0 | 插件未声明 OL Adapter 依赖 | `dependencies: ['openlayers-adapter']` |
| S04 | P0 | Handle 默认校验仅支持 opacity | 初始化配置投影，仅将 opacity 交给通用 Handle；拒绝运行时修改专属参数 |
| S05 | P0 | 仅生效图例被投影给 Adapter；未生效方案不经过类型校验 | 明确 V1 在激活时拒绝不支持规则；不得承诺全库校验 |
| S06 | P0 | 当前样式事务存在异步取消及回滚边界风险 | 保留现有异步机制，覆盖取消/失败/回滚故障测试；必要时最小修复通用 Handle |
| S07 | P0 | cleanup 先等待图层任务，再释放插件 scope；初始化 dispose 也排队 | 对初次加载设置可配置有限超时，超时真正 dispose；不声称可即时取消 init |
| S08 | P1 | 字段候选已支持，原始观测值未提供 | 补充频点观测 getter，直接复用专题 SDK 的 UI 链路 |
| S09 | P1 | identify 仍为 legacy 扁平方法 | 改为 `capabilities.feature.identify` |
| S10 | P1 | `getRecord` 可查未绘制记录 | 不直接当成可选性；如需要，增加明确 `canSelectRecord` 原生查询 |
| S11 | P1 | 底层 range 是左闭右开、Core interval 有 includeMax；分类类型及数值归一化也有差异 | V1 仅频点 category；后续先统一语义再开放 interval |
| S12 | P1 | `source.extent` 是业务提供的定位信息，非自动计算 | 保持可选；未配置不虚构数据范围 |
| S13 | P2 | Sector 有异步 filter，而 Core legend/time filter 是同步接口 | V1 不宣称支持过滤；不 fire-and-forget |

S06、S07 是静态审查识别的边界风险，不代表已复现生产故障。

## 2. 目标与非目标

### 2.1 目标

- 官方插件零业务硬编码，可在一个 App 内创建多个不同字段映射、不同几何参数的 Sector 图层。
- 安装一行、配置驱动、支持 Vue UI 与无 UI Runtime 两种使用方式。
- 原生扩展库仍可脱离 Runtime 独立使用。
- 不引入全局可变状态；多个 App 使用相同 ID 不发生冲突。
- 复用 Core 既有图层树、可见性、顺序、样式、多方案、版本冲突、统一拾取等机制。
- 与旧示例的功能、默认样式、工作区恢复保持一致；错误可定位、测试可重复。

### 2.2 V1 非目标

- 不新增 `PluginManager`、`LayerFactoryRegistry`、`CapabilityRegistry`、`SectorManager`、通用 WebGL 基类。
- 不通过 `appConfig.json` 动态下载任意代码插件；不做自动探测安装及运行时热安装。
- 不强制将 Sector 数据转入主线程 DataService；不新增原始 GeoJSON 缓存或 Worker 框架。
- 不提供 `setGeometry/setData/setFilter` 的 Runtime 扩展写入接口。可以在普通 OL 项目中继续直接使用原生 API。
- 不在本轮改造所有图层状态模型，不增加 loading/error 图层发布路径。
- 不为本包新增 Vue 组件、图例编辑 UI、CSS 或地图事件入口。

## 3. 总体架构与依赖

```mermaid
flowchart TD
    App[业务入口与 appConfig] --> Core[gis-core]
    App --> Adapter[adapter-ol]
    App --> Plugins[ol-extensions-plugins]
    App --> UI[ui-vue 可选]
    Plugins --> Core
    Plugins --> Adapter
    Plugins --> Ext[ol-extensions]
    Adapter --> Core
    Adapter --> OL[OpenLayers]
    Ext --> OL
    UI --> Core
    UI --> Thematic[thematic]
```

箭头代表源码/包依赖，不是运行时调用顺序。

| 包 | 职责 | 禁止的反向依赖 |
|---|---|---|
| `gis-core` | 引擎中立的 Runtime、服务、插件和状态事务 | OL、Sector、新包、Vue |
| `adapter-ol` | MapAdapter、原生 OL 图层 Handle、地图事件、通用工具 | `ol-extensions`、新包 |
| `ol-extensions` | 原生 Sector 与未来高级 OL 图层、Worker、GPU、空间索引 | Core、Adapter、UI、新包 |
| `ol-extensions-plugins` | 官方扩展注册、配置与能力翻译、资源桥接 | Vue、内部私有路径、示例 |
| `ui-vue` | 通过 LayerInstance 契约展示和修改 | Sector 原生对象、新包私有实现 |

新包不直接依赖 `@gis-kit/thematic`：它只负责提供正确的观察值和规则适配。生成图例的 SDK 调用保持在现有 UI 或未来执行器中。普通 OL 项目不安装任何 Runtime 包。

## 4. 对外 API：默认插件与独立插件

### 4.1 推荐公开 API

```ts
// src/index.ts（设计签名）
export { createOLExtensionsPlugin } from './ol-extensions-plugin.js';
export { createSectorWebGLPlugin } from './sector/sector-plugin.js';
export type { OLExtensionsPluginOptions, SectorPluginOptions } from './types.js';
export type { SectorLayerConfig, SectorSourceConfig } from './sector/sector-config.js';
```

```ts
export interface SectorPluginOptions {
  /** 初次加载的有限超时，默认 120_000ms；可按数据规模配置。 */
  readonly loadTimeoutMs?: number;
}
export interface OLExtensionsPluginOptions {
  /** 默认启用官方 Sector；false 表示不注册。 */
  readonly sector?: false | SectorPluginOptions;
}
```

| 使用方式 | 含义 |
|---|---|
| `app.use(createOLExtensionsPlugin())` | 安装默认官方扩展集合；V1 仅 Sector |
| `app.use(createOLExtensionsPlugin({ sector: { loadTimeoutMs: 180000 } }))` | 默认集合并调整 Sector 初次加载超时 |
| `app.use(createSectorWebGLPlugin())` | 单独安装 Sector |
| `app.use(createOLExtensionsPlugin({ sector: false }))` | 显式关闭 Sector（未来可组合其他扩展） |

默认指“安装集合插件后自动注册官方图层类型”，不是不调用 `use` 就自动出现，也不是初始化时扫描 JSON 动态 import。对于同一应用，集合插件和独立 Sector 插件不要同时安装（除非集合中禁用 Sector）；重复注册应沿用 Core 错误，不静默覆盖。不保证集合自动 tree-shake 掉禁用扩展的静态导入；如果将来扩展体积明显增大，再增加独立 subpath exports。

### 4.2 实现原则

Core `GISPlugin.install` 为同步方法，`app.use` 只在 created 阶段允许调用。集合插件必须在自身 install 直接调用同一组注册函数，不能在 install/onInit 内嵌套 `app.use`。

```ts
// sector/sector-registration.ts：内部共享注册函数（示意）
export function registerSectorLayerType(
  app: GISApp,
  resources: ResourceScope,
  options: ResolvedSectorPluginOptions
): void {
  app.registerLayerType(
    'sector-webgl',
    createSectorLayerDefinition(app, resources, options),
    resources
  );
}
```

```ts
// sector/sector-plugin.ts
export function createSectorWebGLPlugin(
  options: SectorPluginOptions = {}
): GISPlugin {
  const resolved = normalizeSectorPluginOptions(options);
  return {
    name: 'sector-webgl-runtime',
    dependencies: ['openlayers-adapter'],
    install(app, _options, resources) {
      registerSectorLayerType(app, resources, resolved);
    },
  };
}
```

```ts
// ol-extensions-plugin.ts
export function createOLExtensionsPlugin(
  options: OLExtensionsPluginOptions = {}
): GISPlugin {
  const sector = options.sector === false
    ? false
    : normalizeSectorPluginOptions(options.sector ?? {});
  return {
    name: 'ol-extensions-plugins',
    dependencies: ['openlayers-adapter'],
    install(app, _options, resources) {
      if (sector !== false) {
        registerSectorLayerType(app, resources, sector);
      }
    },
  };
}
```

以上实现省略 import 和类型定义；参数只在创建时读取并规范化，避免被业务后续修改。超时为正的有限整数（且不超过 JS timer 可用最大值 2^31-1 ms），不允许 Infinity、0 或负数；默认 120s 是建议值，不是现有性能基准结论。无业务需求时不增加更多插件级选项。插件版本如需公开，应使用包构建的一致版本，不重复维护硬编码版本号。

## 5. 目录结构

```text
packages/ol-extensions-plugins/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts
│   ├── types.ts
│   ├── ol-extensions-plugin.ts
│   └── sector/
│       ├── sector-plugin.ts           # 独立 GISPlugin
│       ├── sector-registration.ts     # 共用注册函数
│       ├── sector-layer-type.ts       # defineLayerType 装配
│       ├── sector-config.ts           # 公开配置、校验与规范化
│       ├── sector-style.ts            # 样式、图例转换
│       ├── sector-runtime.ts          # 工厂与资源所有权
│       ├── sector-capabilities.ts     # attributes / identify / location / legend
│       └── sector-style-update.ts     # 异步样式事务桥接
└── test/
    ├── plugin.test.ts
    ├── sector-config.test.ts
    ├── sector-style.test.ts
    ├── sector-runtime.test.ts
    └── sector-integration.test.ts
```

这里只是目标职责划分。`sector-registration.ts` 如仅有几行且不引入循环引用，可合入 `sector-layer-type.ts`；不要为了文件数量创建空壳。只在有两个实际消费者时抽 `common/`。推荐函数与轻量闭包组合，不使用继承层级或 IoC 容器。

## 6. 图层配置契约

### 6.1 推荐 JSON（完整可复制配置片段）

```json
{
  "id": "radio-sectors",
  "type": "sector-webgl",
  "title": "小区扇区",
  "visible": true,
  "zIndex": 30,
  "source": {
    "type": "url",
    "url": "./data/cells.geojson",
    "extent": [-105.01, 39.726, -104.971, 39.754]
  },
  "options": {
    "opacity": 0.85,
    "fields": {
      "id": "cellId",
      "azimuth": "azimuth",
      "frequency": "frequency"
    },
    "geometry": {
      "radius": 100,
      "ringGap": 30,
      "maxRings": 3,
      "angles": [60]
    }
  },
  "style": {
    "fillColor": "#2563eb",
    "fillOpacity": 0.8,
    "strokeColor": "#334155",
    "strokeOpacity": 1,
    "strokeWidth": 1
  },
  "legends": [
    {
      "id": "uniform",
      "title": "小区扇区",
      "type": "category",
      "useLayerStyle": true,
      "items": [{ "id": "sector", "label": "小区扇区", "symbol": "fill" }]
    },
    {
      "id": "frequency",
      "title": "按频点分类",
      "type": "category",
      "field": "frequency",
      "items": [
        { "id": "f3500", "label": "3500 MHz", "values": [3500], "color": "#f79219" },
        { "id": "f2600", "label": "2600 MHz", "values": [2600], "color": "#14a18c" },
        { "id": "low-band", "label": "低频段", "values": [900, 1800], "color": "#1f7acc" }
      ]
    }
  ],
  "defaultLegendId": "uniform",
  "activeLegendId": "frequency"
}
```

`legend` 单方案旧契约仍受 Core 支持；不要同时传 `legend` 和 `legends/activeLegendId/defaultLegendId`。默认图例只是基础样式说明，不是 `legend.default` 兜底规则。设置 `activeLegendId: null` 时由 Core 选择默认图例（如存在），实际绘制使用基础样式。

### 6.2 类型与 JSON 兼容性

当前 Core `JsonValue` 使用可变数组和 JSON 对象索引签名；原生 `CellGeoJSON` 的 `readonly` 数组及 `unknown` 属性不能直接假定可赋值给 `JsonValue`。新包公开配置应严格是可序列化 JSON，解析得到独立内部 DTO，而不是 `as SectorLayerConfig` 假装已验证。

以下为目标类型示例（实施时用类型测试确认与 Core 兼容）：

```ts
import type { JsonValue, LayerConfig } from '@gis-kit/gis-core';

export type SectorFieldsConfig = {
  id?: string;
  azimuth: string;
  frequency: string;
};
export type SectorGeometryConfig = {
  radius?: number;
  ringGap?: number;
  maxRings?: 1 | 2 | 3;
  angles?: number[];
};
export type SectorExtent = [number, number, number, number];
export type SectorSourceConfig =
  | { type: 'url'; url: string; extent?: SectorExtent }
  | { type: 'inline'; data: JsonValue; extent?: SectorExtent };

export type SectorLayerOptionsConfig = {
  opacity?: number;
  fields: SectorFieldsConfig;
  geometry?: SectorGeometryConfig;
};

export type SectorLayerConfig = Omit<LayerConfig, 'type' | 'source' | 'options' | 'children'> & {
  readonly type: 'sector-webgl';
  readonly source: SectorSourceConfig;
  readonly options: SectorLayerOptionsConfig;
  readonly children?: never;
};
```

`data: JsonValue` 仅是序列化入口，必须校验为 FeatureCollection；Worker 保持逐要素校验及跳过坏记录的现有行为。不要因为使用 `JsonValue` 就允许任意结构通过。`normalizeSectorLayerConfig(input: LayerConfig)` 返回与 `LayerConfig` 可赋值的规范对象；`readSectorConfig` 内部可使用已验证的只读 `SectorFields/SectorGeometryOptions` 和 `CellData`。不修改输入或将函数、Worker、Map、原生图层写进配置。

### 6.3 字段及约束

| 路径 | 类型 / 规则 | 默认值 |
|---|---|---|
| `source.type` | url / inline 二选一 | 新配置必填 |
| `source.url` | 非空字符串；相对路径按原生层页面基准解析；部署遵守 CORS/CSP | 无 |
| `source.data` | JSON FeatureCollection；仅 inline | 无 |
| `source.extent` | 可选 WGS84 `[west,south,east,north]`，有限值，经度 ±180、纬度 ±85.051129；严格递增，V1 不支持跨日界线 | 不提供定位能力 |
| `options.fields.azimuth` | 非空属性名称，保留原名，不做隐式字段推断 | 必填 |
| `options.fields.frequency` | 非空属性名称，频点为可数值化的有限正数 | 必填 |
| `options.fields.id` | 可选属性名称；原生层可使用 Feature.id 或生成临时 ID | 无；建议业务提供稳定 ID |
| `options.geometry.radius` | 正且有限，Float32 后仍有效，地面米 | 100 |
| `options.geometry.ringGap` | 有限非负，地面米 | 30 |
| `options.geometry.maxRings` | 1/2/3 | 3 |
| `options.geometry.angles` | 1~3 个有效角度，0 < angle <= 180；浮点下溢校验与原生一致 | `[60]`（插件显式默认，保持 basic-vue 统一波束角） |
| 几何总尺度 | `radius + (maxRings - 1) * ringGap <= 100000` | 与底层一致 |
| `options.opacity` | [0,1] 有限数值 | 1（OL 默认） |
| `style` | 仅 fillColor/fillOpacity/strokeColor/strokeOpacity/strokeWidth；颜色及数值校验见 §8 | 原生 Sector 默认 |
| `legend` | 单符号或按映射频点字段的 category | 可缺省 |

原生图层未传 `angles` 时默认 `[60,45,30]`；插件默认 `[60]` 是主动设计决定，保证迁移前后示例画面不变，不修改原生默认。允许显式传入多角度数组，V1 不改圈层算法。字段与几何只在创建时配置，运行时修改不在 V1 支持范围内。

推荐拒绝未知 `options`/`fields`/`geometry`/`source` 键，避免拼写错误静默生效。`source` 不允许同时出现 url 与 data。JSON 输入已有 Core 基础校验，但插件仍必须检查本类型专属语义。尽量使用公共 `GISRuntimeError`（`CONFIG_INVALID`、`detail.path`、stage），保留 cause；不要深层 import Core 内部 `configError`。错误路径示例 `layer.options.geometry.radius`，由 LayerCreation 转换为真实图层路径。

### 6.4 兼容性策略

- 正式插件 V1 的 `fields.azimuth/frequency` 必填；不将 `cellId` 等示例字段变成全局隐式默认。
- `source: {url, extent}` 的历史写法可明确由示例迁移转换为 `{type:'url',url,extent}`，新插件只接受新契约（如有真实外部消费者，可加明确的 deprecated 兼容分支，而非长期双模型）。
- 只针对旧 basic-vue 的 `sector-webgl` 图层补齐旧字段及几何默认；已有显式配置优先。不得根据图例规则 ID 猜测任意业务数据字段。
- 老数字规则 ID 转换为频点值只适用于已知旧示例（原逻辑识别无 field、非单符号、数字 ID、无 values 的 category）。普通用户配置不做此猜测。
- Inline 建议小数据/鉴权外部加载；大文件优先 URL，避免 Core 配置深拷贝及 Worker structured clone。

## 7. LayerTypeDefinition、初始化与所有权

### 7.1 注册及创建流程

```mermaid
sequenceDiagram
    participant B as Business
    participant C as GISApp/Core
    participant P as Official Plugin
    participant S as Sector Layer
    participant A as OL Adapter
    B->>C: use(adapter), use(extensions)
    B->>C: init(appConfig)
    C->>P: install(app, resources)
    P->>C: registerLayerType(sector-webgl)
    C->>P: normalize(config)
    C->>A: create(map)
    C->>P: definition.create(context, effectiveConfig)
    P->>S: new SectorWebGLLayer(options)
    P->>S: await setData(url or data)
    P->>A: createOLLayerHandle(...)
    P-->>C: handle
    C->>A: addLayer(handle)
    C->>C: publish LayerTree and snapshot
    B->>C: mount(target)
```

Core 会在初始工厂运行前 normalize 全部图层配置（`gis-app.ts`）；动态 `app.layers.add/addChild` 同样走 LayerCreation。地图投影检查放在 create 阶段，地图未创建时不调用 `useOLMap`。`normalize` 无 IO、无 Worker、无地图访问、无事件监听。

```ts
// sector-layer-type.ts：示意
export function createSectorLayerDefinition(
  app: GISApp,
  resources: ResourceScope,
  pluginOptions: ResolvedSectorPluginOptions
): LayerTypeDefinition {
  return defineLayerType<SectorLayerConfig>({
    normalize: normalizeSectorLayerConfig,
    create: (context, config) => createSectorRuntimeHandle({
      app, context, config, resources, pluginOptions,
    }),
  });
}
```

`defineLayerType` 已由 Core 实现：内部在 normalize 后将泛型 Config 交给 create；本包不得在没有验证的前提下绕开。normalize 应幂等，不重新创建随机 ID，不修改 layer identity/topology。

### 7.2 创建过程

`createSectorRuntimeHandle` 是装配函数，建议拆出 `assertSectorProjection`、`loadSectorData`、`createSectorCapabilities`、`createSectorStyleUpdater`、`bindSectorSelection`，避免当前 160 行嵌套工厂迁移后违反质量规则。

1. 从已规范化配置解析 DTO，调用 `useOLMap(app)`，要求 `EPSG:3857`。
2. 构造 `SectorWebGLLayer({ fields, geometry, style })`，确保 style 由 Core 转换且已校验。
3. 创建幂等清理回调，并注册到 Plugin ResourceScope。构造失败若发生资源分配，原生构造器也应自行保证释放；插件只能清理成功获得的对象。
4. `await loadSectorData(layer, data, timeout)`；失败时终止图层和 Worker，清除定时器，抛出可诊断错误。
5. 建立提交状态（palette、baseStyle）、频点字段候选/观测缓存、选择监听；构造能力。
6. 将 config 的 `options` 投影为 **仅 opacity**，调用公开 `createOLLayerHandle`；不传自定义 validateOptions（否则自动 opacity capability 不会被默认注入）。
7. 保留 `getMetadata` 基础值并加入 `styleGeometry: 'sector'`；成功返回后撤销临时 scope 注册（撤销仅注销，不执行 dispose）。
8. Core 负责 attach、层树发布、显隐、排序、后续删除；插件不得调用 `map.addLayer/removeLayer`。

```ts
function projectOLConfig(config: SectorLayerConfig): LayerConfig {
  const { opacity } = config.options;
  return {
    ...config,
    options: opacity === undefined ? {} : { opacity },
  };
}
```

这个投影只用于构造通用 Handle，不改变 Core 持有的配置。`layer.update({options:{geometry:...}})`、`fields` 或任意不支持键必须被 `validateOLOptions` 拒绝；不能静默接受却不应用。不能因为初始配置含 geometry 就放宽通用更新校验。

### 7.3 资源归属与清理顺序

| 资源 | 创建阶段所有者 | 成功后所有者 | 释放时机 |
|---|---|---|---|
| 插件类型注册 | Plugin scope | Plugin scope | scope dispose 解除注册 |
| Sector 实例、Worker、GPU 资源 | 工厂临时 scope | Handle / Core LayerCreation | 创建失败或图层删除 |
| selection 监听 | 工厂 | Handle | 先解绑再 dispose 原生图层 |
| OLLayerCollection binding | Adapter | Adapter | Core removeLayer 后解除 attached 关联；WeakMap 随 Handle 生命周期回收 |
| 初次加载 timer | 本次加载函数 | 无 | finally 清除 |
| 原生数据/空间索引 | Sector | Sector | `layer.dispose()` |

清理回调只执行一次；即使一个清理步骤失败，继续执行其他步骤，保留原始错误为 cause，聚合 cleanup errors。不要只写 `catch { dispose(); throw original }` 而让 dispose 异常覆盖原始问题。测试 `createOLLayerHandle` 抛错、Core attach 部分成功后抛错、重复 dispose、ID 重用、多 App 关闭互不干扰。

### 7.4 超时、取消与当前 Core 的真实限制

当前 `GISApp.dispose()` 通过 operationQueue 排队；`cleanupRuntime` 在 scope.dispose 前等待 `layers.settle()`（[cleanup-coordinator.ts](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/runtime/cleanup-coordinator.ts)）。`SectorWebGLLayer.setData` 当前没有 AbortSignal 参数，但 dispose 会拒绝 pending 请求并 terminate Worker。因此：

- 不能认为 `resources.add(dispose)` 已解决所有初始化取消问题。初始化或动态 add 如果 Worker 永不返回，清理可能等待很久。
- V1 推荐有限的初次加载超时（120s 默认、可配置），计时器超时时触发真实的幂等 dispose 并拒绝加载任务，而不仅仅 Promise.race 后让 Worker 继续运行。使用 try/finally 清除 timer；捕获迟到 promise 的拒绝；失败时不发布图层。
- 不承诺调用 `app.dispose()` 可立即打断 `app.init()`。若需要严格的即时取消，后续在 Core 创建任务上下文提供 AbortSignal，并明确 cleanup-before-settle 顺序，再扩展原生 setData 的 signal；作为独立 Core 任务，不强行包含本轮。
- 初始图层加载失败按当前 Runtime 初始化失败处理；动态 add 失败不影响其他已提交图层。不要只删除 `await` 模拟 loading 状态。

## 8. 样式、图例和事务

### 8.1 LayerStyle 转换

| Core 字段 | Sector 字段 | 默认值/说明 |
|---|---|---|
| fillColor | fillColor | `#2563eb` |
| fillOpacity | fillOpacity | 0.8 |
| strokeColor | strokeColor | `#334155` |
| strokeOpacity | strokeOpacity | 1 |
| strokeWidth | strokeWidth | 1；Core 的合法值范围仍优先于原生更宽松约束 |
| lineDash / lineCap / pointRadius | 不支持 | 明确拒绝，不默默忽略 |
| options.opacity | OL Layer opacity | 通用 Handle 管理，非 fillOpacity |

Core 样式更新是完整 style 替换，Sector `setStyle` 是浅合并 patch。转换必须显式返回五个已知键，即使某属性缺省也要使 Sector 恢复默认。延续当前 `toSectorBaseStyle` 语义，不仅 spread 提供的键。原生配置有颜色解析及几何校验，推荐在 normalize 阶段对支持的 CSS 颜色提前校验（使用 `ol/color.js` 公共入口或提取原生包公共纯校验函数；不得深层 import 私有文件）。CSS 校验若依赖浏览器环境，测试区分 jsdom 与实际浏览器。

### 8.2 Legend 转换规则

Core 当前支持 `legends[]`、`activeLegendId`、`defaultLegendId`，但向引擎只传当前 `legend`；插件只缓存已经提交的原生 palette，不维护第二份专题方案库。转换约定：

| 输入 | 原生输出 |
|---|---|
| 未设置 legend | null，基础样式 |
| `legend: null` 更新 | 清除 palette |
| 无 field 且合法单符号 `useLayerStyle` | null，resolveLegend 用已提交基础填充颜色 |
| `type:'category'` 且 `field === fields.frequency` | `{type:'category',field,items,noData}` |
| 一个规则 values 多个数字 | 展开多个原生 `{value,color}`，保持其颜色一致 |
| 规则没有 color | 与现有行为相同：对应值回退基础色，不生成独立原生色值；UI 应按真实基础色解释或要求完整规则 |
| 频点 values 为数字字符串、boolean、非法数字 | 拒绝；数据端读频点可归一化数字字符串，但规则只存数字 |
| 区间、连续、image、其他字段的专题 | V1 不支持，明确拒绝 |
| 无字段但不是合法单符号 | 拒绝或在旧示例迁移阶段转换，不能默默作为基础样式 |
| `noData` | 仅按现有缺失语义转换；缺 color 时回退基础样式 |
| `default/defaultColor` | 不作为新 Runtime 配置；底层旧 defaultColor 仅原生兼容，不扩展新配置 |

普通分类规则的重复值按 Core 与原生约束拒绝，不以最后一个值悄悄覆盖；规则 ID/label 不进入原生 palette，但保留在 Core 中。分类方案只有 ID、标题、label 改变且颜色映射不变时无需 GPU recolor。

V1 仍保持原生 Sector 的同频点合并与代表记录语义。对于频点分类，合并组频点一致，颜色与按频点匹配相符。无效/缺失的必需 frequency 在原生读入时已被跳过，因此正常有效频点数据中 `noData` 基本不会出现；不要为了显示 noData 去修改数据校验或制造可渲染记录。若未来开放其他指标，再定义缺失的实际分类。未匹配值使用基础 Style，LegendPanel 不创建独立“未匹配值”项。

### 8.3 多方案的实际验证边界

`LayerCreation.adapterLayerConfig` 会删除 `legends/activeLegendId/defaultLegendId` 并只传生效图例，`prepareConfig` 对多方案还会恢复原始数组。`LayerInstance.applyUpdate` 也仅在当前生效 legend 改变时发送单一引擎 patch。

所以：

- 新包可以保证**生效方案在初始化/激活时合法**，但现有契约无法拦截所有未激活方案的类型专属错误。
- V1 不修改 Core；允许 Core 保存未激活方案，激活不支持方案时明确拒绝、旧状态/版本保持。UI 通过 `styling.thematic:['category']` 与字段能力约束正常编辑入口。
- 旧工作区迁移必须在 init 前递归检查并转换所有已知旧方案，而非在 adapter normalize 中期待修复完整数组。
- 如果业务硬性要求任何未激活方案保存时也做图层专属校验，需另行扩展 Core 可选的 legend-collection validation hook；不通过插件私下修改 `app.config`、监听并回写等方式绕过。

### 8.4 更新事务设计

当前 Core 先检查 `expectedVersion`、计划 legends/style、将 `EngineLayerPatch` 送给异步 Handle，成功后才发布 Core 状态和版本。`createOLLayerHandle` 的 `applyStyleAsync` 返回 `AppliedOLStyle`（commit/rollback）。V1 保留这一条链路，不使用未等待的 `setStyle`。

```mermaid
sequenceDiagram
    participant UI as UI / Runtime Client
    participant C as LayerInstance
    participant H as OL Handle
    participant S as SectorWebGLLayer
    UI->>C: await update(style, legends, expectedVersion)
    C->>C: validate + compute effective legend
    C->>H: commitUpdateAsync(enginePatch, signal)
    H->>S: await setStyle(normalizedPatch, signal)
    S-->>H: renderer snapshot committed
    H->>H: apply common opacity/visible/zIndex/title
    alt success
      H->>H: commit adapter cache
      H-->>C: resolve
      C->>C: publish snapshot / version
      C-->>UI: success
    else failure
      H->>H: restore common writes
      H->>S: rollback prior style/palette
      H-->>C: reject
      C-->>UI: error; old committed state
    end
```

实现重点：

- `undefined` legend 表示本次未改；`null` 是清除，不混淆。
- 保存上一份**已提交**原生基础样式与 palette；下一 palette 在副作用前转换、校验。
- palette 比较以原生有效渲染语义为准。V1 可采用当前 JSON 比较，若要避免对象键顺序造成多余更新，则规范化键/值序列；不要为此新增全局缓存。
- style 缺省字段重置到底层默认；`setStyle` 成功后使用 `getBaseStyle()` 取得实际生效值，`commit` 只发布缓存，不做可能失败的 IO。
- `rollback` 恢复旧 palette 和旧完整 style，并等待原生更新。普通写入失败但 signal 仍有效时，回滚不得被短路；失败应聚合报告。
- Core dispose 时 signal 会取消进行中的更新。已处于销毁流程且马上释放 Handle 时不需要额外上传旧 GPU buffer，但不得发布新 Runtime 状态。区分普通失败与销毁取消。
- 现有通用 `create-layer-handle.ts` 在 `await applyStyleAsync` 后、进入 try 前执行 `signal.throwIfAborted()`；回滚使用相同信号也可能遇到已取消的 signal。先用单测确认这个窗口及实际销毁路径，若造成活图层不一致，允许最小化修复通用 Handle（将 abort 检查纳入有恢复策略的边界，并明确恢复与销毁语义），禁止复制第二套通用事务。
- 若回滚本身失败，旧 Runtime 状态并不保证地图已恢复；应上报显式错误，要求重新加载/重建图层，不伪造事务成功。

### 8.5 样式更新性能要求

原生层已有按需 recolor / geometry rebuild / uniform 更新路径。本次不修改空间分块、GPU buffer、picking 或 renderer 算法。UI 修改透明度或描边不应新增整份 GeoJSON 加载；切换频点颜色不应重新生成几何。测试应区分原生数据版本、布局版本、图层 Runtime version，三者不是一个数字。

## 9. Capability 适配及与 UI 的集成

### 9.1 能力矩阵

| Capability | V1 实现 | 备注 |
|---|---|---|
| `opacity` | 通用 Handle 自动提供 | 不另写重复 setter |
| `styling.getStyle` | 已提交基础样式 | 不读正在更新的期望状态 |
| `styling.editable` | true | 依赖真实异步更新实现 |
| `styling.thematic` | `['category']` | 不开放 interval |
| `attributes.getFields` | 映射后的 frequency 字段，number | 不把业务字段名写死为 frequency |
| `attributes.getFieldValues` | 原生 `getFrequencyValues()` | 已去重、排序；可按当前数据源缓存 |
| `attributes.getFieldObservations` | 新增原生频点观测 getter 后接入 | 保留重复观测，§9.2 |
| `feature.identify` | 原生 `pick(map,pixel)` | 保留原有候选顺序及重叠记录 |
| `feature.canSelectFeature` | 可选，依赖明确的原生可绘制查询 | 不能使用 getRecord 代替 |
| `location.getDataLocation` | 已校验的 `source.extent` | 缺省不注册 |
| `legend.resolveLegend` | 单符号跟随 baseStyle.fillColor | 普通规则保留 Core 定义 |
| `legend.*Filter` | 不支持 | Core 同步契约 vs Sector 异步过滤 |
| `temporal` | 不支持 | 不伪造空实现 |
| `getMetadata()` | 保留原生 OL metadata，追加 `styleGeometry: 'sector'` | UI 使用现有分支；不把对象或全量记录放进快照 |

能力装配示例（签名为设计示意）：

```ts
function createSectorCapabilities(ctx: SectorCapabilityContext): Partial<LayerCapabilities> {
  const { layer, map, fields, location, committedStyle } = ctx;
  return {
    styling: {
      getStyle: committedStyle,
      editable: true,
      thematic: ['category'],
    },
    attributes: createSectorAttributes(layer, fields.frequency),
    feature: {
      identify: (query) => identifySector(layer, map, query),
    },
    legend: {
      resolveLegend: (legend) => resolveSectorLegend(legend, committedStyle()),
    },
    ...(location ? { location: { getDataLocation: () => location } } : {}),
  };
}
```

`LayerCapabilities` 的组级方法可选，但已注册的 group 必须实际提供对应方法。当前 `layerCapability` 优先使用 grouped contract，旧扁平方法仅在没有对应 group 时回退，故不要同时提供相互冲突的两套实现。`createOLLayerHandle` 默认 metadata 无注入选项，V1 可延续现有包装 `getMetadata` 的方式，不要求为了一个字段修改 Adapter API。

### 9.2 接入当前 thematic 自动生成：先解决观测值正确性

现状：`getFrequencyValues()` 扫描 snapshot.records、归一化频点、去重排序。它适合候选列表，不适合频数、分位数或类别排序。Core 已经有 `FieldObservation` 与 `getFieldObservations(field)`，UI 已支持从该能力生成专题规则。本包不需要依赖 thematic 或修改生成算法。

**推荐在原生 `ol-extensions` 增加一个小而明确的公共能力：**

```ts
// SectorWebGLLayer（新增，目标签名）
getFrequencyObservations(): readonly number[] | undefined;
```

约定：

- 未加载成功或已 dispose：undefined。
- 成功加载但没有有效记录：冻结空数组。
- 已加载：遍历 `snapshot.records`，使用原有 `readFrequency`；每条**有效原始业务记录**贡献一个数值，不做 Set 去重，保留记录顺序和重复值。
- 该 API 统计已被 Sector 接受的全量业务记录，包括未绘制的超限频点和同频点合并记录；不含因非法几何/必需字段被跳过的原始输入；不按视口、图层显隐、过滤条件截断。此口径与普通 GeoJSON 的原始 FeatureCollection 不完全相同，应在 README 写清。
- `readSectorRecords` 已拒绝非法或缺失 frequency。若以后底层契约变化，应显式重新定义缺失/非法口径，不能悄悄丢掉观测；V1 返回 number[] 是建立在这一不变量之上。
- 数据频点允许 `'3500'` 等可数值化字符串；渲染分类与观测统计均使用归一化后的数字 3500。不能拿原始字符串送 thematic 后得到一套原生无法匹配的规则。
- 只在需要时扫描；可以缓存冻结数组，按已提交的新数据源快照失效，不以每次 recolor 或 pan/zoom 为失效依据。不要拷贝 properties、geometry、完整 FeatureCollection。
- 若缓存 getter，保证失败更新不使旧快照失效；dispose 清空缓存。不要把观测结果写进 AppStateSnapshot 或 metadata。

```ts
// 新包内部：可使用缓存避免每次请求重算候选。
function createSectorAttributes(layer: SectorWebGLLayer, frequencyField: string) {
  const fields = Object.freeze([{ name: frequencyField, type: 'number' as const }]);
  return {
    getFields: () => fields,
    getFieldValues: (field: string) =>
      field === frequencyField ? layer.getFrequencyValues() : [],
    getFieldObservations: (field: string) =>
      field === frequencyField ? layer.getFrequencyObservations() : undefined,
  };
}
```

观测 getter 是 V1 后半阶段的小范围原生 API 增量；如果迁移阶段尚未实现，不得使用去重候选值伪装全量观测。先保持旧自动生成行为，再通过测试接通正确观察值。实际 UI 如在缺失回调时采用旧回退路径，应保持原有兼容，不能宣称频数已准确。

示例：原始有效记录 `[3500,3500,'3500',1800,900]`（包含重叠/未绘制记录），候选值 `[900,1800,3500]`，观察值 `[3500,3500,3500,1800,900]`。自动分类频数应为 3500→3、1800→1、900→1。类别超过 UI 上限时延续当前生成策略，未覆盖值回退基础样式，不额外生成 default 条目。

### 9.3 统一拾取和高亮

当前 Adapter 的 [`feature-hit-bridge.ts`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/adapter-ol/src/interactions/feature-hit-bridge.ts) 已把可见图层 ID（包括不产生原生 OL feature hit 的层）交给 Core 的 `pickFeatures`。Core 按 ID 调用图层 identify，返回统一 `FeaturePickCandidate`。

因此，新包只实现能力，不再注册 `singleclick` 监听，不自己创建 Popup 或右侧属性面板：

```ts
function identifySector(
  layer: SectorWebGLLayer,
  map: OlMap,
  query: LayerIdentifyQuery
): readonly LayerIdentifyHit[] {
  if (query.signal.aborted) {
    return [];
  }
  const result = layer.pick(map, [query.pixel[0], query.pixel[1]]);
  return result.hits.map((hit) => ({
    id: hit.recordId,
    title: String(hit.recordId),
    properties: hit.properties,
  }));
}
```

- 使用 CSS 像素，不乘 DPR、不转投影、不重算位置。
- 保持原生默认 hitTolerance=3 CSS px、默认 all 的语义；不截断全部候选。若要配置 topmost/容差，另作明确需求，本次不改。
- 同一渲染实例可以有多条业务记录，返回每个 recordId，不能只返回 instanceId 或只保留代表记录。
- 保留原始 number/string ID 类型；不得将 `1` 与 `'1'` 统一为字符串作为内部选择键。标题可用 String(id)，但标题不是身份。
- 保留 UI 正常机制：一个命中直接选中，多命中打开 FeaturePicker，属性展示由 Runtime/现有 UI 负责。
- `getRecord(id)` 可查询被过滤、超限、未绘制记录（见原生 prepare/README），并非可选性判断。V1 若没有额外原生 API，可以继续不提供 `canSelectFeature`（现有行为）；若要支持更严格校验，增加 `canSelectRecord(recordId): boolean`，检查当前 committed snapshot 的 `recordInstances[row] >= 0`，不得通过 pick 反向查询或扫描全数据。Core 自己仍负责 visible/ready 检查。此增强可独立提交，不能将它写成已实现能力。

选择监听仍在 Handle 生命周期内：

```ts
function bindSectorSelection(app: GISApp, layerId: string, layer: SectorWebGLLayer) {
  return app.interactions.onSelect((selected) => {
    const own = (!selected?.source || selected.source === 'layer') &&
      selected?.layerId === layerId;
    layer.setHighlight(own ? selected.id ?? null : null);
  });
}
```

这是闭包示意，实施时以 TypeScript 严格空值检查通过为准（`selected && ...` 更直接）。对于其他所有者（draw/measure 等），不高亮 Sector。保留原生高亮渲染，与 OL 普通矢量高亮层并存，不改变 FeaturePicker。

### 9.4 定位、metadata 与 UI

- V1 使用配置中的 WGS84 extent 返回 `{ extent, projection:'EPSG:4326' }`；不把 extent 当作 Sector 实际裁剪范围，不将其设置为 OL layer extent，否则拾取容差、扇区边缘可能被错误裁剪。
- 未提供 extent 时不注册 location，不返回 `[0,0,0,0]`。未来可让原生包输出真实 committed geometry bounds 并以 EPSG:3857 返回，但不新增本轮空间统计开销。
- 保留 `styleGeometry:'sector'`，样式编辑器使用现有 Sector 预览和支持项；不另增 Sector 专用样式弹框。
- metadata 可以后续增加小型标量 `validRecords/instances/chunks`，本轮不必；禁止将整个 `getDataStats().samples`、records、Worker 或 OL Layer 写入全局状态。

### 9.5 图例过滤和时序暂缓的理由

Core 当前 `setLegendFilter(ruleId)`、`setTimeFilter(filter)` 是同步能力；Sector `setFilter` 需要 Worker 重排圈/构建索引/GPU 更新，且过滤在排圈前发生，会影响频点晋升、可绘制记录与选中态。直接 `void layer.setFilter()` 会让 Runtime 认为已完成而引擎还在处理，失败也无法恢复。

因此 V1 `supportsLegendFilter()` 自然返回 false，不注册同步过滤方法，不伪造数据。将来如需开放，必须先定义：过滤目标是 record 还是 instance；叠加业务过滤、时间和图例条件的 AND 语义；规则切换清除旧 filter；异步提交/版本/取消；未绘制记录是否可选。作为 Core 异步过滤专项设计。

## 10. Workspace、旧配置和示例迁移

### 10.1 现有持久化真实行为

`captureWorkspaceConfig` 使用 `app.config` 的初始配置为基础，只捕获仍存活且 ready、类型/parent/实例身份匹配的初始图层。它从快照替换 legends、activeLegendId、defaultLegendId、style、title、visible、zIndex；opacity 合并到初始 `config.options`。

结论：如果在插件 normalize 中补全字段，但 `app.config` 仍保存原始旧配置，工作区导出不一定包含规范化后的 options。不能依赖 Core 的适配配置规范化自动写回原始 app.config。

### 10.2 推荐迁移步骤

```text
examples/basic-vue/src/
├── main.ts                     # 官方插件导入 + 旧工作区恢复
├── appConfig.json              # 显式 source.type/fields/geometry
└── migrate-sector-workspace.ts # 仅旧示例的兼容迁移
```

旧 `sector-layer.ts` 删除；`sector-style.ts` 中通用 style / legend 转换搬到新包，示例专用迁移提取到 `migrate-sector-workspace.ts`，不再直接导入原生 `SectorWebGLLayer`。

迁移函数输入和输出均为 GISAppConfig（纯 JSON）。递归遍历 group children，识别属于旧示例的 `sector-webgl` 配置：

1. 源格式补齐 type: url，保留 URL/extent；已有 type 保留。
2. 缺失字段映射补 `cellId/azimuth/frequency`；已有映射不覆盖，若映射不完整则按明确迁移版本和默认策略处理，不猜测任意业务字段。
3. 缺省几何补 100/30/3/[60]；显式值保留。
4. 转换所有 `legend` 或 `legends` 中历史无 field 的数字 ID 规则；已有 values/field/单符号不变。规则与方案 ID 保持稳定，不因迁移改变 active/default ID。
5. 最后使用 `parseGISAppConfig` 校验。不得原地修改被冻结的配置。

在 `app.init` 前完成，不放到 Plugin install/onInit 中，不修改 `app.config`。确保迁移幂等（同一配置迁移两次结果一致）。当前示例的恢复路径已支持初始化旧工作区失败后 dispose、清理旧 storage、创建新 App、使用 defaults，继续保留。避免在仅配置暂时无效时把用户原始数据无条件覆盖，测试 fallback 路径。

```ts
// main.ts 改造示意
function createApp() {
  return createGISApp({ id: 'basic-vue-example', name: 'GIS Runtime Example' })
    .use(createOLAdapter({ zoomControl: false }))
    .use(createOLExtensionsPlugin())
    .use(createVueUI({ workspaceStorageKey }));
}
// defaults 使用已迁移的 appConfig；saved 也先迁移并 parse，再 init。
```

V1 不改变 workspace 的动态新增图层持久化范围，不增加可运行的 Sector controller 写专属 options。这样导入/导出仍由现有 UI 管理，避免新增局部状态存储。

## 11. 工程配置与依赖管理

### 11.1 package.json

沿用当前仓库私有 workspace 包、NodeNext ESM、tsc -b 和测试约定。建议：

```json
{
  "name": "@gis-kit/ol-extensions-plugins",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "sideEffects": false,
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -b tsconfig.json",
    "typecheck": "tsc -b tsconfig.json --pretty false",
    "clean": "tsc -b tsconfig.json --clean"
  },
  "dependencies": {
    "@gis-kit/gis-core": "workspace:*",
    "@gis-kit/adapter-ol": "workspace:*",
    "@gis-kit/ol-extensions": "workspace:*"
  },
  "peerDependencies": {
    "ol": "~10.11.0"
  },
  "devDependencies": {
    "ol": "10.11.0"
  }
}
```

当前 OL Adapter 使用 `^10.11.0`、原生 extensions peer 使用 `~10.11.0` / dev 使用 `10.11.0`。新包选择跟随原生范围。当前仓库 `strictPeerDependencies: true`。执行 `pnpm install` 后检查 `pnpm-lock.yaml` 解析结果，保证宿主与适配器/扩展使用同一兼容 OL 实例，避免 `instanceof` / 图层类身份异常；若已出现多版本，使用 workspace 的统一版本策略纠正，不凭空添加 override。新包的 `sideEffects:false` 只有在确认所有入口不含顶层注册或 CSS 等副作用时才保留。

这些配置是 workspace 内部交付，不等同于 npm 公网发布。将来发布时应重新审视 Core/Adapter/Extensions 的 peer 关系、版本范围及发布顺序。

### 11.2 TypeScript Project References

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "composite": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "references": [
    { "path": "../core" },
    { "path": "../adapter-ol" },
    { "path": "../ol-extensions" }
  ],
  "include": ["src/**/*.ts"]
}
```

根 `tsconfig.json` 新增 `{ "path": "./packages/ol-extensions-plugins" }`。`pnpm-workspace.yaml` 已包含 `packages/*`，无需另增 glob。根 `tsconfig.test.json` 已包含 `packages/**/test/**/*.ts`。在 `vitest.config.ts` 新增 package root 源码 alias：

```ts
'@gis-kit/ol-extensions-plugins': fileURLToPath(
  new URL('./packages/ol-extensions-plugins/src/index.ts', root)
),
```

`examples/basic-vue/package.json` 添加新包依赖；如果迁移后没有直接使用原生 extensions，则移除其直接依赖；保留 OL 与其他包正常依赖。更新 lockfile。`examples/sector-webgl` 独立原生示例保持现状。

### 11.3 ESLint / Prettier / 质量门禁

真实根质量规则（[`eslint.quality.config.js`](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/eslint.quality.config.js)）：复杂度 20、最大嵌套 4、单函数有效代码 100 行、参数数 5（均 warn）；嵌套三元 warn；no-multi-assign、no-param-reassign、id-length 等约束。`scripts/check-quality.mjs` 对比按路径/规则计数的 baseline，新增告警可能使门禁失败。

新包所有新增源码应无质量告警，不能直接把旧大型工厂原样搬入后更新 baseline 来绕过。禁止无关全仓格式化、宽泛 eslint-disable、任意 `any` 或未经验证的断言。代码内部 import 使用 .js 扩展，type import 遵守 verbatimModuleSyntax；公共入口不深层 import 其他包内部文件。

## 12. 测试设计与验收

### 12.1 测试分层

- **纯单元测试**：配置、兼容转换、palette、默认值、错误路径、重复规则、归一化观测。
- **Runtime 测试（Vitest/jsdom）**：Mock 原生 Sector / Worker，只验证编排、所有权、调用顺序、Core 状态提交。对于已有 core/adapter 集成测试应复用相同测试结构，不把 Mock 当成 GPU 正确性证明。
- **原生层测试**：真实 Sector 更新测试，复用 `ol-extensions/test/updates.test.ts`、prepare/picking/batch 测试。观察值 getter 新测试应在原生包中。
- **生产构建/浏览器验证**：basic-vue 和独立 Sector 示例，真实 Worker 路径、WebGL2、CSS 像素拾取、实际 URL/CORS；不能只靠 Vitest mock 或开发服务器验收。

### 12.2 P0 测试用例（迁移及正确性）

| ID | 场景 | 预期 |
|---|---|---|
| PL-01 | 默认集合 / 单独安装 | 两种方式分别正确注册 sector-webgl，业务不手写注册 |
| PL-02 | 未安装 OL Adapter | Core 依赖错误，未创建 Worker |
| PL-03 | 先 use 扩展再 use Adapter | 依赖排序仍正确 |
| PL-04 | 两个入口均注册 Sector | 拒绝重复，清理已安装资源，不覆盖原定义 |
| PL-05 | `sector:false` | 不注册 Sector；存在 Sector 配置时报未注册图层类型 |
| PL-06 | 两个独立 App 均含相同 layerId | 实例、监听、palette 独立；关闭一个不影响另一个 |
| CF-01 | URL / Inline 两种合法源 | 分别向 setData 传 URL / 合法 FeatureCollection |
| CF-02 | 缺字段、非法几何、非法 opacity、未知 options | 配置校验失败，定位到字段；初始配置错误时不启动图层工厂 |
| CF-03 | 错误投影 | create 阶段明确拒绝非 EPSG:3857 |
| CF-04 | 两个不同字段映射和几何参数 | 各自独立创建、正确识别频点字段 |
| CF-05 | 非法 extent / 缺 extent | 非法明确报错；缺省正常显示但无定位能力 |
| CF-06 | 运行时 geometry/fields 更新 | 拒绝，不 silently ignore；合法 opacity 可独立更新 |
| ST-01 | 单符号、无图例、按频点分类 | 基础颜色与原生 palette 正确，默认图例 follow style |
| ST-02 | 一条规则含多个频点 | 颜色一致，Core 保留原 rule ID/label |
| ST-03 | 字符串/boolean/非法频点规则、interval、其他字段 | 不支持规则拒绝，旧状态保持 |
| ST-04 | 清除活跃专题或切换默认 | `legend:null` 或单符号转换为原生 palette null |
| ST-05 | 仅编辑未生效方案 | 不调用原生 setStyle；版本/方案由 Core 管理 |
| ST-06 | 不支持的未生效方案后续激活 | 激活失败，原活跃方案不变；不声称保存阶段已验证所有方案 |
| ST-07 | 样式完整替换省略某字段 | 对应值恢复原生默认，而不是保留旧值 |
| TX-01 | 异步 setStyle 未完成 | Runtime style/legend/version 不提前发布；UI 保持 saving |
| TX-02 | setStyle 拒绝 | Runtime 状态不变，原生保留已提交快照 |
| TX-03 | 原生样式成功后通用 setter 失败 | common writes 与原生样式恢复；验证 rollback 调用和顺序 |
| TX-04 | 取消窗口/回滚异常 | 不伪造成功；已销毁图层不发布；可恢复普通失败后状态一致，无法恢复显式报错 |
| TX-05 | 快速切换、版本冲突、连续更新 | Core 串行且 expectedVersion 生效；没有 fire-and-forget |
| LC-01 | setData 失败/超时 | 清理 timer、Worker、监听，不发布图层，保留根因 |
| LC-02 | createOLLayerHandle 失败 | 已获得的 Sector 实例释放 |
| LC-03 | attach 失败/组内其他图层失败 | Core 回滚；无残留已挂载图层或 pending 监听 |
| LC-04 | 动态 add/remove、同 ID 重用 | 正常 attach/清理；旧监听不再响应 |
| LC-05 | dispose during setStyle / pending add | 更新可取消；初次加载超时有界；如 Core 另有等待限制如实记录 |
| LC-06 | 关闭 App、多次 dispose、初始化失败清理 | 资源释放幂等；检查 Core 的 scope 顺序在真实 OL Adapter 下正常工作 |
| WS-01 | 旧版 source/旧数字规则 ID / nested GROUP | 迁移成功且幂等，保留 active/default ID |
| WS-02 | 工作区 export/import | source.type、fields、geometry、opacity、style、多方案保持；仅支持现有初始图层范围 |
| WS-03 | 非旧示例的无字段数字 ID | 不自动猜测频点，明确拒绝或由业务显式迁移 |

### 12.3 P1 用例（观测、交互及实际渲染）

| ID | 场景 | 预期 |
|---|---|---|
| OB-01 | 重复频点、数字字符串、合并与超限记录 | 候选去重、观察值不去重；归一化口径与渲染一致 |
| OB-02 | 未加载、空有效记录、失败更新、dispose | undefined 与 [] 区分；失败保留旧快照；缓存按数据源失效 |
| OB-03 | UI 自动生成频点类别 | SDK 使用原始观察值；生成后仅修改草稿；保存才应用 |
| ID-01 | 多个重叠扇区/多个图层 | 按原生顺序与 Core 排序合并，保留每个 recordId |
| ID-02 | 数字 ID 1 与字符串 ID '1' | 类型不混淆；高亮绑定正确对象 |
| ID-03 | 选择普通图层/绘制测量结果/取消选择 | Sector 高亮清除；不注册第二套 click listener |
| ID-04 | 隐藏父 Group 或删除已选图层 | 现有 Core 选择失效逻辑保持；无残留高亮 |
| ID-05 | 新快照首帧前/视图变化 | 保留原生 frame guard 与 Core 候选取消行为 |
| UI-01 | 基础样式弹框、默认图例和专题切换 | 无新 UI 分支；颜色、标题、opacity 与原实现一致 |
| UI-02 | unsupported filter / temporal | 不显示或禁用不支持的能力，不产生未处理 Promise |
| BR-01 | build 后启动 basic-vue | Worker URL 正常，实际请求成功，能显示、拾取、改样式 |
| BR-02 | standalone sector-webgl | 仍可不安装 Core/Plugin 独立工作 |

### 12.4 性能验证建议

不把新包当作渲染优化工程。本轮只要求“不引入明显额外开销”，使用迁移前后同一浏览器、相同数据、视角、DPR 和配置进行 A/B。数据包括原示例约千级、10 万、50 万条（大数据使用 URL）。记录：

- 初始化 `setData` 时间、首次可见画面时间，区分 Worker fetch/parse 和 GPU upload。
- 主线程峰值内存、Worker 内存（可测时）、长任务、拾取耗时。
- 频点观察值首次读取和重复读取成本；大数据只存一份轻量值数组，不把其写入快照。
- 改变基础 opacity、描边和分类时，Worker/Buffer 重建次数；没有新增几何 rebuild 或数据下载。
- 删除与重复创建后 Worker、GL resources、事件监听数量回到基准（以可观测资源/浏览器工具为准）。

不在没有基准的情况下承诺具体 FPS 或初始化秒数。若 50 万观测数组的主线程统计出现长任务，记录后再决定是否提供 Worker 统计入口，不能以抽样结果冒充精确频数。

### 12.5 验收命令

根脚本来自当前仓库 `package.json`。先安装依赖，再执行：

```sh
pnpm install
pnpm exec vitest run packages/ol-extensions-plugins/test
pnpm exec vitest run packages/ol-extensions/test
pnpm lint
pnpm lint:quality:check
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
# 最终综合验收（已包含上面大部分命令）
pnpm check
```

运行 `pnpm --filter @gis-kit/example-basic-vue dev` 手工检查实际 UI。生产构建需实际使用构建结果进行浏览器测试，不只检查构建 exit code。对 standalone 示例重复验证。所有通过项应来自真实命令输出；未运行或环境不支持 WebGL2 必须如实记录。

## 13. 分阶段实施任务（供 Codex / Agent 执行）

### Phase 1 · 迁移包与官方插件入口（P0）

目标：不改业务行为，正式归属扩展接入代码。

- [ ] 创建新包、工程配置、根 TS 引用和 Vitest alias。
- [ ] 提供集合插件和独立 Sector 插件、共享 registration，声明 Adapter 依赖。
- [ ] 将现有工厂按职责拆分，保留 setData、applyStyleAsync、属性、高亮与拾取。
- [ ] 实施 §6 配置契约，更新 appConfig，消除生产代码硬编码；同步示例旧 workspace 迁移。
- [ ] basic-vue 仅安装官方插件，删除旧 `sector-layer.ts`；standalone 不改。
- [ ] 完成 PL/CF/WS 基本测试；确保包可独立构建，迁移后现有示例功能不退化。

注意：配置与代码迁移最好是一个可独立运行的纵向切片，不能先把旧示例删除再留下无法启动的中间状态。

### Phase 2 · 能力及异步事务收敛（P0/P1）

- [ ] 使用 grouped capabilities 完成 identify、attributes、styling、legend 和 location。
- [ ] 完善异常路径、幂等 dispose、超时和资源归属；禁止复制通用 LayerHandle。
- [ ] 对现有 `applyStyleAsync` 取消/回滚窗口进行测试；只有发现当前契约缺口才做最小的 Adapter 修复。
- [ ] 补齐多方案生效验证、基础样式完整替换、无图例/default/noData 语义。
- [ ] 验证 inactive 方案更新无 GPU 操作；失败的激活不改变状态。
- [ ] 完成 TX/LC/ST/ID 相关测试和实际浏览器验证。

### Phase 3 · 与 thematic 观察值闭环（P1）

- [ ] 在原生 Sector 增加正确频点观测 getter；保留纯 OL 依赖边界。
- [ ] 适配现有 Core `getFieldObservations`，复用 UI 自动生成，无需直接依赖 thematic。
- [ ] 验证多种频点编码、重复值频数、合并/超限记录、空源、失效缓存。
- [ ] 验证保存/取消、色板自动生成与真实渲染一致。
- [ ] 完成 OB/BR、全仓质量门禁及 A/B 基准；更新 README 与接入文档。

### 执行方式（推荐给 Agent）

按上述顺序自动连续执行。每个阶段结束后输出已完成事项、修改文件、真实测试命令与结果、遗留问题、下一阶段任务，随后继续下一阶段，不为普通阶段切换等待人工确认。只有遇到无法恢复的环境问题、必须引入公共契约破坏或需要业务决策的重大冲突时停止并报告。失败先在当前范围内修复，不擅自扩展任务、修改全仓架构或降低质量规则。可以按阶段独立提交；是否提交/推送远程由用户另行决定。

## 14. 后续演进（不包含在 V1）

### 14.1 P1：更完整的 Sector 专题能力

当前原生 Sector 支持 range，但与 Core interval 的 `includeMax` 不一致，且对数值指标使用同频点最大值确定代表记录。若要开放 RSRP/SINR/流量等指标，先明确：

1. 字段推断与类型范围（数字字符串、无效值、boolean）。
2. Core 的 includeMax 与原生 range 端点一致；不通过 epsilon 模拟闭区间。
3. 同频点多记录的代表值策略及统计口径（全业务记录 vs 实例代表值）。不能用全量观测统计却声称图例计数就是地图实际符号数量。
4. 可选择的分类规则与 map 渲染实际匹配一致；缺失和未匹配仍按既定 noData/baseStyle 处理。
5. 在原生层完善对应规则和测试后，才将 `styling.thematic` 扩大到 interval；UI 无需新插件依赖。

### 14.2 P1/P2：动态更新与异步过滤

现有 `LayerUpdate.options` 无法直接覆盖 `setGeometry` 的异步事务；`LayerUpdate` 不含 source；现有 workspace 保存初始 options 而非任意动态参数。未来可评估在通用 Handle 中增加可选异步扩展参数 hook，或提供按 App 作用域的专属能力控制入口，必须统一序列化、版本、取消、事件和持久化。**不推荐直接暴露原生对象绕过 LayerInstance.update**，也不建议在当前建立全局 `Map<string,SectorWebGLLayer>`。只有实际业务消费者需要动态换数据、波束角、过滤才设计控制接口。

若需要图层先创建后加载/图层错误重试，应在 Core 明确 `loading → ready/error → disposed` 发布状态与 Task AbortSignal，而非只改 Sector 工厂。新增控制 API 必须考虑 GIS Exec / AI 调用可序列化配置和可观察结果；不预先设计第二个 Runtime。

### 14.3 接入第二个高级图层

未来 GridWebGL、Label、Trajectory 等由 `ol-extensions` 提供独立实现，再由新包接入。新增图层最小步骤：

```text
ol-extensions/src/<layer>/        原生实现
ol-extensions-plugins/src/<layer>/
  <layer>-config.ts              JSON 配置
  <layer>-layer-type.ts          normalize + create
  <layer>-runtime.ts             适配已有 Handle
  <layer>-plugin.ts              独立安装（确实需要时）
```

集合插件添加明确的静态注册及启用选项。仅当第二个消费者出现且有重复实现时，再提取 common 的配置错误、资源 scope、选择监听或异步样式桥接。不要事先设计 universal renderer、LayerRegistry 或继承树。热力图/聚合等已有 OL 原生能力应先评估是否属于基础 Adapter 而非高级扩展库；不能把所有新增类型都放进本包。

## 15. 关键架构决策记录（ADR）

| 编号 | 决策 | 为什么 / 代价 |
|---|---|---|
| ADR-01 | 独立 `ol-extensions-plugins` 包 | 保护原生库独立性；增加一个 workspace 工程，但依赖边界清晰 |
| ADR-02 | 默认集合显式 use + 独立插件可选 | 易用又可选；同一类型不得重复注册 |
| ADR-03 | 不修改 Core Plugin System | 现有同步 install、依赖排序、注册/资源清理足够 |
| ADR-04 | source/fields/geometry 用 JSON，style/legend 复用 Core | 业务配置驱动；专属参数首版仅初始化 |
| ADR-05 | URL 由 Worker 加载 | 保留大数据主线程优势；不自动获得 DataService 共享/缓存/请求头能力 |
| ADR-06 | 保持 await setData，添加有限超时 | 符合当前图层发布模型；仍会等待初始数据，不承诺即时取消 init |
| ADR-07 | V1 只支持 frequency/category | 与已实现渲染契约一致；其他指标、interval 另行设计 |
| ADR-08 | 观察值从有效业务记录读取 | 与当前 thematic 契约兼容、保留重复权重；并非原输入全部 Feature 或当前屏幕符号数 |
| ADR-09 | 不在图例中新增 default/unmatched | 基础样式回退已有语义；地图可能存在未在图例解释的基础色，后续可做规则覆盖提示 |
| ADR-10 | 旧示例迁移留业务侧 | 防止通用插件绑定历史业务字段；外部旧消费者需显式升级配置 |
| ADR-11 | 不提供同步过滤包装异步 setFilter | 避免 Runtime 与 GPU 状态分裂；时序及图例过滤暂缓 |
| ADR-12 | 不添加专属 controller / 第二图层注册表 | 避免绕过现有写入事务；真实消费者出现后再评估 |

## 16. 最终完成定义

本任务不以“多了一个 package.json”作为完成，而以如下结果为完成：

```ts
app.use(createOLAdapter())
  .use(createOLExtensionsPlugin())
  .use(createVueUI());
await app.init(appConfig);
```

业务可以纯配置创建至少两个不同字段映射和几何参数的 `sector-webgl` 图层，正常进入图层管理、样式设置、默认/专题图例、属性和候选拾取链路。用户保存样式时由 Runtime 管理版本与事务，Sector 正确提交/回滚。删除图层和 App 销毁后无残留 Worker 与监听。大数据 URL 仍在 Worker 加载，既有原生 OL 示例不受影响；使用真实频点观测时可直接复用现有专题生成 SDK。新包不引入新的 UI、Manager、Registry 或 Core 业务依赖。

需要实施者交付：新包源码及测试、示例迁移、lockfile/TS/Vitest 配置、README、更新后的 `doc/sector-webgl-integration.md`、实际执行的测试和构建结果，以及尚未验证的浏览器/性能项目清单。

### 源码依据补充（均为同一固定提交）

- [GISPlugin 契约](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/types/plugin.ts)、[LayerConfig / FieldObservation](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/types/layer.ts)、[MapLayerHandle / Capabilities](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/types/layer-handle.ts)、[ResourceScope](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/core/src/runtime/resource-scope.ts)
- [Sector 类型](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ol-extensions/src/sector/types.ts)、[原生配置与 palette](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ol-extensions/src/sector/config.ts)、[数据准备与实例关系](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ol-extensions/src/sector/data/prepare.ts)、[频点读取语义](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ol-extensions/src/sector/data/values.ts)
- [示例入口](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/examples/basic-vue/src/main.ts)、[OL Adapter 公开导出](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/adapter-ol/src/index.ts)、[UI 编辑会话](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/packages/ui-vue/src/features/legend/use-layer-edit-session.ts)
- [根工程配置](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/package.json)、[Vitest](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/vitest.config.ts)、[质量门禁脚本](https://github.com/flyFishHy/create-gis-app/blob/94f0e154e8eb767ab4477d7da729f71c2a28edbe/scripts/check-quality.mjs)

> 设计决策（包入口命名、V1 频点范围、[60] 插件默认、初次加载超时、配置专属参数只读等）是本设计提出的实施建议，不是 GitHub 当前已实现功能。实施时应先核对工作区 HEAD 是否仍与基线一致；如源码已变更，以真实契约和测试为准，不盲目照搬示例。本文未在本地克隆仓库运行构建和浏览器验证。
