# @gis-kit/ol-extensions-plugins

在 GIS Runtime 注册 OpenLayers 扩展图层。集合入口提供 `sector-webgl` 和
`grid-webgl`；两种图层可分别启用。

```ts
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createGISApp } from '@gis-kit/gis-core';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';

const app = createGISApp();
app.use(createOLAdapter()).use(createOLExtensionsPlugin());
await app.init({
  layers: [{
    id: 'cells',
    type: 'sector-webgl',
    source: { type: 'url', url: './data/cells.geojson' },
    options: { fields: { id: 'cellId', azimuth: 'azimuth', frequency: 'frequency' } },
  }],
});
```

也可用 `createSectorWebGLPlugin({ loadTimeoutMs: 180_000 })` 单独安装。集合入口使用 `createOLExtensionsPlugin({ sector: { loadTimeoutMs: 180_000 } })` 调整加载超时，使用 `{ sector: false }` 禁用 Sector 注册。同一个 App 只需要注册一次该图层类型。两个入口均依赖 `openlayers-adapter`。

TypeScript 可使用导出的 `SectorLayerConfig` 和 `SectorSourceConfig`。配置适用于初始图层和 `app.layers.add()`。

| 配置 | 约定 |
| --- | --- |
| `source` | `{ type: 'url', url }` 或 `{ type: 'inline', data }`。Inline 使用 WGS84 GeoJSON FeatureCollection，Worker 校验每条记录。 |
| `source.extent` | 可选 WGS84 定位范围，按西南东北排序，纬度限制在 Web Mercator 范围内。 |
| `options.fields` | 必填 `azimuth`、`frequency` 字段名，可选 `id`。 |
| `options.geometry` | 半径 100 米、圈间距 30 米、最多 3 圈、波束角 `[60]` 为默认值。单个角度应用到各圈。 |
| `options.opacity` | 取值 0–1，可在运行时更新。切换源、字段或几何需要重建图层。 |
| `style` | `fillColor`、`fillOpacity`、`strokeColor`、`strokeOpacity`、`strokeWidth`。更新时省略某个属性会恢复其默认值。 |
| `legend` | `useLayerStyle` 单符号，或指定频点字段的 `category`，分类值必须是有限正数。多方案在生效时校验。 |

UI 通过样式能力读取 Sector 符号及可编辑的五个字段。
场景按引用导出时保留 Sector 声明源、字段映射和几何配置。Sector Worker
没有提供实时数据内联快照。

地图 View 采用 EPSG:3857，浏览器需支持 WebGL2。URL 数据由 Worker 加载。默认初次加载超时为 120 秒，到期会销毁未完成的图层。图层就绪后由 Runtime 负责其挂载和移除。应用关闭或取消待创建图层时，Runtime 立即通知插件终止正在加载的 Worker，再按操作队列释放资源。

自动图例使用已接受业务记录的频点观测。数值字符串统一为数字，同频点重复记录和未绘制记录均计入统计。按需从图层实例读取 `getFieldObservations(field)`，使用 `getFieldValues(field)` 获取去重排序的候选。未匹配分类值使用基础样式。

旧项目可在初始化前把 `source: { url, extent }` 转为 `source: { type: 'url', url, extent }`，并填写数据实际使用的字段映射。频点图例用 `field` 关联映射字段，用数字 `values` 保存分类。

[完整 Runtime 接入与原生 OpenLayers 示例](../../doc/sector-webgl-integration.md)

## Grid

`createGridWebGLPlugin({ loadTimeoutMs })` 单独注册网格。集合入口接受
`{ grid: { loadTimeoutMs } }` 或 `{ grid: false }`。TypeScript 可使用
`GridLayerConfig` 和 `GridSourceConfig`。网格图层使用 EPSG:3857 视图，输入
为 URL 或内联 GeoJSON；位于格内的点由空间分析 SDK 的 Worker 聚合。
现有样式和图例面板支持数值分类、区间、筛选和选择。
[Grid Runtime 配置及导出限制](../../doc/runtime-api.md#openlayers-grid-plugin)
