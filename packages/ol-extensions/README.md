# @gis-kit/ol-extensions

面向普通 OpenLayers 项目的扩展包。当前 `SectorWebGLLayer` 使用 OpenLayers 10.11.0 和 WebGL2，在 Worker 中处理 WGS84 GeoJSON Point 并绘制多频点扇形。

```sh
pnpm --filter @gis-kit/example-sector-webgl dev
```

示例从子包的 ESM 构建产物导入图层和 Worker。GeoJSON 模式通过 `fields` 映射方位角、频点和可选的业务 ID，再调用 `await layer.setData(urlOrFeatureCollection)`。URL 相对于应用的页面地址解析。方位角以北为 0°，顺时针递增，几何配置的半径和圈间距以地面米计。

每个同坐标、同方位角的方向组默认绘制频点最高的三个圈层。数值图例按同频点最大指标值选色，区间左闭右开。`getDataStats()` 返回最近成功加载的统计，包括按原因汇总的跳过数量。`getRecord(id)` 也可以查询超限频点的记录。有效记录的业务 ID 重复时，加载失败并保留上一快照。

在地图的 `singleclick` 回调中调用 `layer.pick(map, event.pixel)` 获取重叠候选，默认以 3 CSS 像素为容差，按绘制顺序逆序返回，同一扇形的代表记录排在最前。`{ overlap: 'topmost' }` 只取最上层扇形的代表记录。通过 `layer.setHighlight(recordId)` 高亮扇形，传入 `null` 清除。版本切换到新数据首帧之间，拾取返回空列表。

Phase 1 的 `instances` 静态接口仍可使用，接收 EPSG:3857 坐标和投影米半径。永久卸载时先调用 `map.removeLayer(layer)`，再调用 `layer.dispose()`。

空间块按扇形实际范围与视口求交，视图交互沿用已有实例 Buffer。

- `setStyle(patch, signal?)` 浅合并样式，`legend: null` 清空图例。可用 `AbortSignal` 取消尚未提交的更新。填充透明度和描边只更新 Uniform。切换图例或填充色时复用几何和空间索引，仅更新实例颜色和代表记录。
- `getBaseStyle()` 读取已提交的基础样式和实际默认值。`getFrequencyValues()` 从已加载的有效记录返回去重排序的数字频点，包括未渲染的记录。
- `setGeometry(patch)` 调整半径、角度和最大圈数。`setFilter(filter)` 在频点排圈前筛选，`null` 清空过滤，`frequencies: []` 隐去全部实例。属性条件按 AND 组合，数值过滤范围包含两端。过滤掉的记录仍可通过 `getRecord(id)` 查询。
- 连续更新基于合并后的期望配置。被替代的调用以 `AbortError` 结束，新版本就绪前继续显示旧版本，失败时保留已提交快照。WebGL 上下文丢失时取消当前更新，恢复后从已提交的 CPU 快照重建 GPU 资源。恢复失败会发出携带 `error` 的图层事件。

[性能基准与结果](../../doc/sector-webgl-performance.md)

扇区图例可用 `noData.color` 表示缺失字段或空值。未匹配的值使用基础填充色。旧的 `legend.defaultColor` 仅在未指定 `style.fillColor` 时作为基础填充色的兼容别名。

公开观测接口 `getFrequencyObservations()` 按源记录顺序保留重复数字频点，包含合并与超限记录。无已加载数据或已销毁时返回 `undefined`，已加载且无有效记录时返回冻结空数组。
