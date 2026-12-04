# SectorWebGLLayer 业务接入方案

## 接入路径

| 场景 | 接法 | 图层与交互归属 |
| --- | --- | --- |
| 已使用 create-gis-app Runtime，需要图层树、显隐、顺序、透明度和统一属性面板 | 安装官方扩展插件，在应用配置的 `layers` 声明 `sector-webgl` | Runtime 管图层生命周期和候选选择，扇区图层负责绘制、拾取和高亮 |
| 普通 OpenLayers 项目，或需要独立验证真实数据 | 通过 `map.addLayer()` 挂载 `SectorWebGLLayer` | 页面管理地图事件、候选面板、选中态和资源清理 |

在本仓库的 GIS 应用中，默认业务图层由应用配置声明。官方扩展插件注册图层类型，并沿用现有图层树和拾取链路。普通 OpenLayers 示例适合先验数据和定位渲染问题。相关契约见 [Runtime API](./runtime-api.md) 和 [扇区图层 API](../packages/ol-extensions/README.md)。

## 数据、渲染和部署约定

- 输入为 WGS84 GeoJSON `FeatureCollection<Point>`，坐标顺序为经度、纬度。地图内部 View 使用 EPSG:3857。配置真实的方位角、频点和唯一业务 ID 字段，方位角以正北为 0°、顺时针递增。会跨全量刷新保持选择时使用稳定业务 ID。
- 业务频点应来自可数值比较的同一编码体系，跨制式数据先明确转换口径。当前按归一化坐标和方位角分组、按频点降序分圈。同频点共用一个扇形并保留各条记录，超限频点保留属性，过滤后重新排圈。
- **统一波束角用 `geometry.angles: [60]`。** 60° 是可替换的业务示例，单元素数组会应用到所有圈层。半径和圈间距使用地面米，方位角由各记录决定。
- 大批量数据优先传同源 URL，由 Worker 下载和解析。相对 URL 按页面地址解析。跨域部署需验证 Worker 请求的 CORS 和鉴权。现有 `setData(url)` 使用 Worker 原生 fetch，若接口必须提供自定义请求头，可采用同源代理或由业务请求后传对象，并实测对象克隆成本。
- 仓库内使用 `@gis-kit/ol-extensions` 工作区依赖，宿主与扩展共享 OpenLayers 10.11.x。该子包目前是私有工作区包。独立仓库接入需要安排构建产物分发，并在宿主的生产构建中核对 Worker 产物路径、同源访问和 CSP。运行环境需支持 WebGL2。

## Runtime 接入示例

安装 OpenLayers Adapter 和官方扩展插件，再传入应用配置。Vue UI 可按需要安装。

```ts
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createGISApp } from '@gis-kit/gis-core';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';
import { createVueUI } from '@gis-kit/ui-vue';

const app = createGISApp({ id: 'radio-network' });
app.use(createOLAdapter()).use(createOLExtensionsPlugin()).use(createVueUI());
await app.init(appConfig);
await app.mount('#app');
```

在 `appConfig.layers` 中使用这段 JSON。字段名称按数据源填写，每层可以使用不同的字段和几何。

```json
{
  "id": "radio-sectors",
  "type": "sector-webgl",
  "title": "小区扇区",
  "source": {
    "type": "url",
    "url": "./data/cells.geojson",
    "extent": [-105.01, 39.726, -104.971, 39.754]
  },
  "options": {
    "opacity": 0.85,
    "fields": { "id": "cellId", "azimuth": "azimuth", "frequency": "frequency" },
    "geometry": { "radius": 100, "ringGap": 30, "maxRings": 3, "angles": [60] }
  },
  "style": { "fillColor": "#2563eb", "fillOpacity": 0.8 },
  "legend": {
    "title": "按频点分类",
    "type": "category",
    "field": "frequency",
    "items": [{ "id": "high", "label": "高频", "values": [2600, 3500], "color": "#f79219" }]
  }
}
```

也可以令 `source.type` 为 `inline`，把 GeoJSON FeatureCollection 放入 `source.data`。URL 与 Inline 均可提供用于定位的 WGS84 extent，顺序为西、南、东、北。

[basic-vue 示例](../examples/basic-vue/README.md) 加载丹佛采样站周边 1,464 条工参。它在启动时迁移旧工作区的 source、字段映射和历史数字 ID 图例。其他项目的历史工作区可参照 [插件配置文档](../packages/ol-extensions-plugins/README.md) 在初始化前转换。

### 样式、专题与生命周期

- 已生效的图例支持单符号和频点字段的数字分类。未生效方案在激活时校验。未匹配的频点沿用基础填充色。
- 配置中的 `options.opacity` 可动态修改。数据源、字段与几何在图层创建时读取，更换这些配置需要重建图层。
- 图例编辑器通过频点观测生成草稿，保存后才应用。观测以所有通过校验的业务记录为口径，保留同频点重复值以及超限、未绘制记录，并把数值字符串归一成数字。
- 图层工厂等待初次加载，默认超时 120 秒。失败或到期时清理 Worker 和图层资源。动态增删用 `app.layers.add(config)` 和 `app.layers.remove(id)`。
- Runtime 合并拾取候选并管理选择。插件用 CSS 像素交给 Sector 原生图层做拾取，由选中的记录 ID 驱动高亮。样式提交等待异步渲染结果，普通写入失败时回滚已提交的样式。

## 普通 OpenLayers 验证

在已有 EPSG:3857 地图中用原生 SectorWebGLLayer 创建图层，然后执行 `map.addLayer(layer)` 和 `await layer.setData(url)`。页面在 `singleclick` 中调用 `layer.pick(map, event.pixel)`，使用全部命中结果构建候选列表，用户选定后调用 `layer.setHighlight(recordId)`。清除高亮传 `null`。永久卸载时解绑页面事件、`map.removeLayer(layer)`、`layer.dispose()`。可先运行仓库示例核对单击和高亮行为。

```sh
pnpm --filter @gis-kit/example-sector-webgl dev
```

## 接入顺序与验收

1. 用少量真实工参验证字段、统一波束角、圈层顺序、图例和选中记录。核对重叠候选、过滤后频点晋升，以及无效记录、重复 ID 的表现。
2. 在目标应用的生产构建中验证 Worker、实际接口鉴权、加载错误重试和离开页面后的清理。在连续切换数据或筛选时处理预期的 `AbortError`，错误提示保持与最后一次仍有效的请求对应。
3. 使用真实数据、底图、目标办公机和实际波束角复测首帧、帧时及点击响应。明确业务是否经常进入稀疏远景，以及 DPR 2 的密集近景是否常用。根据结果决定先压低远景 Draw Call，还是先处理密集近景的 GPU 开销。复测的指标和基准命令见 [性能报告](./sector-webgl-performance.md)。
