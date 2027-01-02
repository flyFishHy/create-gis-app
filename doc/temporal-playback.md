# GeoJSON 时序属性与轨迹播放

在同一个应用里，所有播放图层共用 `app.time`。用顶层 `data` 声明表，用 `timeAxis.source` 引用表。省略 `position` 时只更新属性。提供 `position` 后，属性和坐标按各自的样本推进。

## 运行示例

从仓库根目录启动。首次运行前安装工作区依赖并构建适配器及其依赖。

```sh
pnpm install
pnpm --filter @gis-kit/adapter-ol build
pnpm --filter @gis-kit/example-basic-vue dev --port 5173 --strictPort
```

打开 [时序示例](http://127.0.0.1:5173/temporal.html)。页面只显示三个本地矢量图层，无底图、播放条或外部瓦片请求。初始画面中上方是站点，中间是巡检车，第三个点从 2000 ms 开始出现在下方。在浏览器控制台逐条执行以下命令。

```js
temporal.seek(4000)
temporal.read()
temporal.setSpeed(2)
temporal.setLoop(true)
temporal.play()
temporal.pause()
temporal.stop()
await temporal.destroy()
await temporal.rebuild()
```

`window.temporal` 是[示例入口](../examples/basic-vue/src/temporal-main.ts)提供的调试对象。业务项目直接使用应用实例。以下代码使用[完整场景](../examples/basic-vue/src/temporal-scene.json)，宿主需提供有宽高的 `#map` 元素。

```ts
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core'
import { createOLAdapter } from '@gis-kit/adapter-ol'
import scene from './temporal-scene.json'
import 'ol/ol.css'

const app = createGISApp().use(createOLAdapter({ tools: false, controls: false }))
await app.init(parseGISAppConfig(scene))
app.map.setTarget('map')
app.map.updateSize()
const unsubscribe = app.time.subscribe(({ currentTime }) => console.log(currentTime))
app.time.seek(5000)
app.time.play()

export async function destroy() {
  unsubscribe()
  await app.dispose()
}
```

## 配置与采样

`layers[].source` 指向基础 GeoJSON，支持 inline、URL 或命名引用。下例省略基础源，按车辆 ID 合成点。首个有效位置出现前，点没有几何，不能搜索、选择或拾取。

```json
{
  "map": { "projection": "EPSG:3857", "center": [12128259, 4063767], "zoom": 13 },
  "data": {
    "log": {
      "type": "inline",
      "data": [
        { "id": "V1", "ts": 0, "xy": [108.94, 34.26], "speed": 10, "status": "moving" },
        { "id": "V1", "ts": 4000, "status": "slow" },
        { "id": "V1", "ts": 10000, "xy": [108.96, 34.26], "speed": 30 }
      ]
    }
  },
  "layers": [
    {
      "id": "fleet",
      "type": "geojson",
      "timeAxis": {
        "source": { "type": "ref", "key": "log" },
        "joinField": "id",
        "timeField": "ts",
        "position": "xy",
        "fields": ["speed", "status"],
        "linearFields": ["speed"]
      }
    }
  ]
}
```

在 4000 ms，车速为 18，经度为 108.948，状态为 slow。中间行只更新状态，不会打断速度和位置的插值。

| 配置 | 行为 |
| --- | --- |
| `source` 与 `joinField` | 时序表必须引用已声明或动态加载完成的 JSON 数据。可用同名字符串，异名用 `{featureField, recordField}`。空间键取自 properties，须唯一。省略基础源时仅支持同名字符串。非空字符串和安全整数按类型区分。 |
| `timeField` 与 `timeFormat` | 默认 `epoch-ms`，另支持 `epoch-s` 和有时区的 `iso8601`。时钟范围和 seek 始终使用整数毫秒。相同实体、时刻和字段按原行序取最后一次显式更新。 |
| `position` | 可填坐标数组所在字段名或 `{x, y}` 两个字段名。已有几何须为二维 Point。省略时基础源必填，固定的点、线、面及相应 Multi 几何均可播放属性。 |
| `positionProjection` 与 `interpolation` | 默认 EPSG:4326，另支持 EPSG:3857。目标为墨卡托时纬度限制在 ±85.05112878°。默认在输入坐标系线性插值，再转换到建层时的视图投影。经度跨日期变更线走较短方向。可用 `previous` 保持前一个位置。 |
| `fields` 与 `linearFields` | 省略 fields 时推断标量列，显式空数组用于纯位置播放。有限数值列可以单独设为线性插值。非空表应包含所有显式指定的列。 |
| `sampling` | 普通属性默认 `previous`，也可选 `nearest` 或 `exact`。exact 未命中时恢复静态值，原先不存在的字段移除。 |
| `maxGapMs` | 可选正整数。超过允许间隔时不跨缺口插值，过期后清空。省略时默认不设时限。 |

缺少某列表示该通道没有新样本。显式 `null` 会覆盖静态属性或清空坐标，双列坐标需要同时设为 null。已有点在首个位置样本前使用原坐标。绑定已有点时保留 Feature.id，合成点的业务 ID 请读关联字段，适配器可能为避免 OL 字符串索引冲突而转义内部 ID。

## 时钟与交互

- `time.range` 是闭区间。省略时取绑定图层的有效时间并集，包括隐藏层。空范围时 currentTime 为 null，单点范围不能连续播放。`seek(ms)` 同步提交并限制在范围内，`pause()` 保持当前位置，`stop()` 回到起点。
- `getState()` 提供 range、currentTime、playing、speed 和 loop。`setSpeed()` 接受有限正数。`subscribe()` 返回退订函数。浏览器绘制完成需要另等 OL 的 `rendercomplete`。直接解绑地图容器前由宿主暂停播放。
- 图例过滤读取当前属性，时间过滤读取静态基线，字段统计面向全源。历史搜索和选择保留当时的属性快照。高亮跟随当前几何，位置消失或过滤失效时取消选择。绘制和测量应使用独立的普通 inline 图层。

## 替换与保存

```ts
// 对完整示例替换时序表。空间源的私有 ID 是 layer:cars。
app.data.get('vehicle-log')!.update([
  { vid: 'V1', ts: 0, coord: [108.94, 34.26], speed: 10, status: 'moving' },
  { vid: 'V1', ts: 10000, coord: [108.96, 34.26], speed: 20, status: 'arrived' }
])
const saved = app.exportScene({ dataPolicy: 'inline-live' })
const restored = createGISApp().use(createOLAdapter({ tools: false }))
await restored.init(saved)
await restored.dispose()
```

每次 `update` 替换整份数据。引用同一份数据的图层共同提交或回滚，两个不同数据源的调用各自独立。更新后避免原地修改数组。使用中的数据不能移除或销毁，先释放使用它的图层。一次提交后的范围同步若失败，已提交的数据保留，播放暂停并上报错误，下次控制操作重试。

| 调用 | 保存内容 |
| --- | --- |
| `app.layers.exportConfig()` | 持久化图层树、基础源和时序引用。宿主需提供命名字典。实时内联模式仅内嵌私有基础源，命名引用仍保留。 |
| `app.exportScene()` | 默认 reference 策略保留原声明及 URL，可传 `baseUrl` 解析相对资源。运行时新增且未声明的引用需要 inline-live。 |
| `app.exportScene({ dataPolicy: 'inline-live' })` | 读取实际导出图层引用的最新 ready 数据，保存静态基础数据和时序表。合成点仍无基础源。 |

两种场景策略均排除临时图层，记录有效时刻、倍速、循环及显式范围，关闭自动播放。自动范围由新应用重新推导。帧写入或数据事务进行中请等待提交再导出。URL 与凭据沿用原有资源检查，引用只允许精确的 `{type: 'ref', key}`。

## 限制与后续 UI 备注

表编译和整表替换同步执行。大表初始化和大量要素同时换色可能造成主线程长任务，实测边界见[性能与浏览器报告](../examples/basic-vue/performance/temporal-results.md)。轨迹是二维显示插值，不做道路匹配。

后续 Timeline 可从 `app.time` 读取和订阅状态，按动画帧合并拖动请求，松手提交最终时刻，卸载时退订。TimePicker 查询范围、播放范围和时间轴可视范围分别维护。本阶段没有新增组件、控制条或自动联动。
