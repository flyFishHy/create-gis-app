# @gis-kit/spatial-analysis

独立的 TypeScript 空间分析 SDK。主入口可在 Node ESM 和浏览器同步使用。浏览器可从 `@gis-kit/spatial-analysis/worker` 启动模块 Worker。

```ts
import { aggregateGrid, readGridCell } from '@gis-kit/spatial-analysis';

const result = aggregateGrid(
  {
    kind: 'xy',
    crs: 'survey:metres',
    points: [
      { x: -6, y: 20, properties: { signal: -90 } },
      { x: 12, y: 30, properties: { signal: -80 } },
    ],
  },
  {
    grid: { crs: 'survey:metres', cellSize: 100 },
    metrics: [{ id: 'meanSignal', field: 'signal', operation: 'avg' }],
    membership: 'indices',
  }
);
if (result.stats.cellCount) console.log(readGridCell(result, 0));
```

## 坐标与输入

| 输入        | 坐标与规则                                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `geojson`   | RFC 7946 Point FeatureCollection。经纬度依次为经度和纬度，转为 EPSG:3857 后分桶。有效域为经度 `[-180, 180)`、纬度约 ±85.05112878°（含端点）。旧式非空 `crs` 声明会报错。 |
| `xy`        | 对象数组。输入的 CRS 和单位须与网格相符。                                                                                                                                |
| `packed-xy` | 相同长度的 Float64 坐标与属性列。每个可选 Uint8 掩码用 0/1/2 表示缺失/数值/非法。没有掩码时 NaN 表示缺失，Infinity 表示非法。                                            |

`grid.origin` 默认为 `[0,0]`。相同 CRS、边长与原点共享同一个格号空间。每个方向以 `floor((coordinate - origin) / cellSize)` 定位，格子包含左下边界。右上边界属于相邻的格子。浮点边界以 Float64 实际表示为准，SDK 会检查索引能否表示，并用边界公式校正相邻一格内的舍入。负坐标按向下取整分桶。`extent` 同样为半开区间，在投影后生效。返回范围包住所有有数据的完整格子。

EPSG:3857 边长使用投影米。常见网络地图下，地表距离与投影距离的比例取决于纬度。应用若需要特定地面尺度，可先投影到合适的局部 CRS，再通过 `xy` 或 `packed-xy` 输入。格网按平面笛卡尔坐标计算。反经线两侧各自分桶。原始要素 ID 不参与去重。

## 指标、结果与查询

| 操作                       | 语义                                                  |
| -------------------------- | ----------------------------------------------------- |
| `pointCounts`              | 每格所有坐标有效、入范围的点                          |
| `count`                    | 指定字段的有限数值个数。无有效值返回 0。              |
| `sum`、`avg`、`min`、`max` | 仅处理有限数值。无有效值的列元素为 NaN，读取为 null。 |

`null`、`undefined` 和不存在的自有属性计入 missing。字符串、布尔值、对象、NaN 与 ±Infinity 计入 invalid。有限负数和 0 保持数值语义。同字段的指标共享同一组质量计数。求和使用 Float64 补偿算法，溢出抛出 `NUMERIC_OVERFLOW`。配置或输入根格式错误会抛 `SpatialAnalysisError`，坏点默认跳过。`invalidPointPolicy: 'error'` 返回首个坏点的行号。每格的 `valid + missing + invalid` 等于 `pointCount`。

结果按 `(iy, ix)` 升序存储为 TypedArray，指标顺序与配置一致。结果拥有缓冲区。在多处复用结果时，请把列和视图视为只读。相同字段的计数 backing buffer 可能共享。持久化需要自行定义格式。

- `locateGridCell(grid, point)` 与 `getGridCellBounds(grid, cell)` 计算平面索引和完整格界；经纬度可先用 `projectLonLatToWebMercator`。
- `findGridCell(result, cell)` 在有序结果中二分查找，返回行号或 `undefined`。
- `readGridCell(result, row)` 读取单格 ID、边界、点数、指标和质量计数。
- `getGridMetricObservations(result, metricId)` 输出普通 `(number | null)[]`，可直接传给 Thematic 的 `generateLegendFromValues`，每格贡献一个观测。
- `getGridCellMembers(result, row)` 在启用 `membership: 'indices'` 时返回 CSR 成员视图，行号来自原始输入顺序。默认关闭。CSR 输出占 `4 × (C + 1 + A)` 字节，其中 C 为格数，A 为接受的点数。

默认最多处理 100 万点、100 万格和 16 个指标。列式工作内存限额为 256 MiB，预算包括扩容时同存的旧列与新列、累加与输出、排序和 CSR。输入对象、稀疏 Map、运行时内存和浏览器结构化克隆另计。超限抛出 `LIMIT_EXCEEDED`。

## 浏览器 Worker

```ts
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';

const client = createGridWorkerClient();
const controller = new AbortController();
try {
  const { result, timings } = await client.aggregate(
    { kind: 'geojson-url', url: './stations.geojson' },
    { grid: { crs: 'EPSG:3857', cellSize: 100 } },
    { signal: controller.signal, timeoutMs: 120_000 }
  );
  console.log(result.stats, timings);
} finally {
  client.dispose();
}
```

每任务启动一个 Worker，同一客户端只保留一个任务。新任务取代当前任务。`cancel()`、AbortSignal 和超时都会结束实际 Worker。取消以 `ABORTED` 拒绝，超时以 `TIMEOUT` 拒绝。取消后仍可运行新任务。`dispose()` 幂等，之后调用返回 `DISPOSED`。无 Worker 的环境返回 `WORKER_UNAVAILABLE`。

- 大数据可用 HTTP(S) URL，让 Worker 下载并解析完整 GeoJSON。跨域资源须通过 CORS。点数限制在解析后生效，下载和整文档解析内存另计。
- 对象或列式内联输入默认 structured clone。大对象克隆可能占用主线程。
- 仅 `packed-xy` 支持 `transferInput: true`。每个 TypedArray 须覆盖完整的普通 ArrayBuffer。同一缓冲区只转移一次。`postMessage` 成功后输入已分离，取消或计算失败也不会恢复所有权。
- 使用能打包静态模块 Worker 的构建器。仓库通过 Vite 生产构建验证了相对部署路径、Worker chunk 与模块类型。

## 运行示例与基准

```bash
pnpm --filter @gis-kit/spatial-analysis build
node packages/spatial-analysis/examples/basic.mjs
pnpm exec vitest run packages/spatial-analysis/test
pnpm --filter @gis-kit/spatial-analysis benchmark
pnpm --filter @gis-kit/example-spatial-analysis... build
pnpm --filter @gis-kit/example-spatial-analysis preview
pnpm --filter @gis-kit/example-spatial-analysis verify
pnpm --filter @gis-kit/example-spatial-analysis benchmark
```

Node 基准按场景隔离进程。浏览器基准通过 Chromium、生产构建和本地 fixture 服务运行。浏览器路径可用 `CHROME_PATH` 指定，也可向脚本传入 `--chrome <path>`。基准输出为 JSON Lines，含样本、环境、校验值、时延、RSS 或主线程指标。浏览器脚本和复跑说明见[独立示例](../../examples/spatial-analysis/README.md)。
