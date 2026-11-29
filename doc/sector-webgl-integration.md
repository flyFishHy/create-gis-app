# SectorWebGLLayer 业务接入方案

## 接入路径

| 场景 | 接法 | 图层与交互归属 |
| --- | --- | --- |
| 已使用 create-gis-app Runtime，需要图层树、显隐、顺序、透明度和统一属性面板 | 业务插件注册 `sector-webgl`，在应用配置的 `layers` 声明图层 | Runtime 管图层生命周期和候选选择，扇区图层负责绘制、拾取和高亮 |
| 普通 OpenLayers 项目，或需要独立验证真实数据 | 通过 `map.addLayer()` 挂载 `SectorWebGLLayer` | 页面管理地图事件、候选面板、选中态和资源清理 |

在本仓库的 GIS 应用中，默认业务图层由应用配置声明。业务插件负责注册工厂并沿用现有图层树和拾取链路。普通 OpenLayers 示例适合先验数据和定位渲染问题。相关契约见 [Runtime API](./runtime-api.md) 和 [扇区图层 API](../packages/ol-extensions/README.md)。

## 数据、渲染和部署约定

- 输入为 WGS84 GeoJSON `FeatureCollection<Point>`，坐标顺序为经度、纬度。地图内部 View 使用 EPSG:3857。配置真实的方位角、频点和唯一业务 ID 字段，方位角以正北为 0°、顺时针递增。会跨全量刷新保持选择时使用稳定业务 ID。
- 业务频点应来自可数值比较的同一编码体系，跨制式数据先明确转换口径。当前按归一化坐标和方位角分组、按频点降序分圈。同频点共用一个扇形并保留各条记录，超限频点保留属性，过滤后重新排圈。
- **统一波束角用 `geometry.angles: [60]`。** 60° 是可替换的业务示例，单元素数组会应用到所有圈层。半径和圈间距使用地面米，方位角由各记录决定。
- 大批量数据优先传同源 URL，由 Worker 下载和解析。相对 URL 按页面地址解析。跨域部署需验证 Worker 请求的 CORS 和鉴权。现有 `setData(url)` 使用 Worker 原生 fetch，若接口必须提供自定义请求头，可采用同源代理或由业务请求后传对象，并实测对象克隆成本。
- 仓库内使用 `@gis-kit/ol-extensions` 工作区依赖，宿主与扩展共享 OpenLayers 10.11.x。该子包目前是私有工作区包。独立仓库接入需要安排构建产物分发，并在宿主的生产构建中核对 Worker 产物路径、同源访问和 CSP。运行环境需支持 WebGL2。

## Runtime 接入示例

仓库的 [basic-vue 示例](../examples/basic-vue/README.md) 在 [appConfig.json](../examples/basic-vue/src/appConfig.json) 的 `layers` 中声明 **小区扇区**，启动时加载丹佛采样站周边 120 个模拟站点的 1,464 条工参。分类图例使用 `field: 'frequency'` 和规则 `values` 中的数字频点。图层树使用可选的 `source.extent` 定位数据，经纬度范围按西、南、东、北填写。加载已保存或导入的示例工作区时，会将旧式数字 ID 图例迁移成频点规则。

先安装 OpenLayers adapter 和业务插件，再把应用配置传给 `app.init()`。下面给出最小图层工厂示例，实际实现见 [sector-layer.ts](../examples/basic-vue/src/sector-layer.ts)。

```ts
import type { GISPlugin, LayerConfig } from '@gis-kit/gis-core';
import { createOLLayerHandle, useOLMap } from '@gis-kit/adapter-ol';
import { SectorWebGLLayer } from '@gis-kit/ol-extensions';

function dataUrl(config: LayerConfig): string {
  const source = config.source;
  if (
    !source ||
    typeof source !== 'object' ||
    !('url' in source) ||
    typeof source.url !== 'string' ||
    !source.url.trim()
  ) {
    throw new Error('扇区图层需要 source.url');
  }
  return source.url;
}

const sectorPlugin: GISPlugin = {
  name: 'business-sector',
  install(app, _options, resources) {
    app.registerLayerType('sector-webgl', {
      normalize(config) {
        dataUrl(config);
        return config;
      },
      async create(context, config) {
        const layer = new SectorWebGLLayer({
          fields: { id: 'cellId', azimuth: 'azimuth', frequency: 'frequency' },
          geometry: { radius: 100, ringGap: 30, maxRings: 3, angles: [60] },
          style: { fillColor: '#2563eb', fillOpacity: 0.8 },
        });
        let stopSelection: (() => void) | undefined;
        try {
          await layer.setData(dataUrl(config));
          const map = useOLMap(app);
          stopSelection = app.interactions.onSelect((selected) => {
            const selectedId = selected?.layerId === config.id ? selected.id : undefined;
            layer.setHighlight(selectedId ?? null);
          });
          const handle = createOLLayerHandle(context, layer, config, {
            dispose() {
              stopSelection?.();
              layer.dispose();
            },
          });
          handle.identify = ({ pixel, signal }) => {
            if (signal.aborted) return [];
            return layer.pick(map, [pixel[0], pixel[1]]).hits.map((hit) => ({
              id: hit.recordId,
              title: String(hit.recordId),
              properties: hit.properties,
            }));
          };
          return handle;
        } catch (error) {
          stopSelection?.();
          layer.dispose();
          throw error;
        }
      },
    }, resources);
  },
};

// 创建应用时，在已安装的 OpenLayers adapter 之后安装插件。
app.use(sectorPlugin);
// 调用 app.init(config)，Runtime 读取 config.layers 并创建图层。
```

### Runtime 边界

- 工厂等待首批数据准备完成后返回 handle。默认图层的加载错误会走应用初始化失败流程。运行时临时增加图层仍可使用 `app.layers.add()`。移除用 `await app.layers.remove(id)`，由 Runtime 负责从地图移除并调用 handle 的清理回调。
- `identify` 使用 Runtime 提供的 CSS 像素，并保留扇区图层返回的前后顺序和重复频点记录。选择回调把 `recordId` 送回扇区图层绘制高亮。复用 Runtime 的单击链路即可，页面无需另绑一套单击拾取。
- 示例的 `LayerConfig.options` 只传原生 handle 支持的 `opacity`。首版将字段映射、几何、图例和数据 URL 校验保持在业务插件。若需要从配置驱动更多扇区选项，可在自定义配置和 `normalize` 中明确字段及错误路径。配置只保存可序列化数据。
- 实际示例通过 `createOLLayerHandle` 的 `applyStyleAsync` 绑定 Runtime 的基础样式和频点分类，等待 `setStyle` 完成后发布新状态。图例快捷编辑与图层管理的「样式设置」共用该链路。业务插件仍可按需接入 `setGeometry`、`setFilter` 和 `setData`。
- 换数据或重新排圈成功后，首版可清理该业务层当前的 Runtime 选择和临时候选。同频点记录、过滤记录和超限记录都可能仍能通过 `getRecord(id)` 查询。后续要精确保留选择时，需要额外暴露可绘制记录的查询能力，再接入 `canSelectFeature`。

## 普通 OpenLayers 验证

在已有 EPSG:3857 地图中创建与上文相同的图层，然后执行 `map.addLayer(layer)` 和 `await layer.setData(url)`。页面在 `singleclick` 中调用 `layer.pick(map, event.pixel)`，使用全部命中结果构建候选列表，用户选定后调用 `layer.setHighlight(recordId)`。清除高亮传 `null`。永久卸载时解绑页面事件、`map.removeLayer(layer)`、`layer.dispose()`。可先运行仓库示例核对单击和高亮行为。

```sh
pnpm --filter @gis-kit/example-sector-webgl dev
```

## 接入顺序与验收

1. 用少量真实工参验证字段、统一波束角、圈层顺序、图例和选中记录。核对重叠候选、过滤后频点晋升，以及无效记录、重复 ID 的表现。
2. 在目标应用的生产构建中验证 Worker、实际接口鉴权、加载错误重试和离开页面后的清理。在连续切换数据或筛选时处理预期的 `AbortError`，错误提示保持与最后一次仍有效的请求对应。
3. 使用真实数据、底图、目标办公机和实际波束角复测首帧、帧时及点击响应。明确业务是否经常进入稀疏远景，以及 DPR 2 的密集近景是否常用。根据结果决定先压低远景 Draw Call，还是先处理密集近景的 GPU 开销。复测的指标和基准命令见 [性能报告](./sector-webgl-performance.md)。
