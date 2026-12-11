# GridWebGLLayer 独立示例

从仓库根运行以下命令。

```powershell
pnpm --filter @gis-kit/example-grid-webgl... build
pnpm --filter @gis-kit/example-grid-webgl preview
```

打开预览服务打印的地址。页面支持 1 万、10 万、50 万点，本机 URL、预聚合、Worker 内联与列式转移。可以在地图平移、缩放和旋转后拾取网格。选择指标和图例筛选，读取每格指标、质量计数及启用时的原始行号。

距离为 EPSG:3857 投影米。数据由示例本地生成，预览基准不依赖外部底图。生产验证使用真实 Chrome WebGL2、Worker 和相对部署路径。DPR 可在样式中选择，切换 DPR 及视图无需重新聚合。主线程时间与 Worker 下载解析和计算分开报告。

```powershell
pnpm --filter @gis-kit/example-grid-webgl verify
pnpm --filter @gis-kit/example-grid-webgl benchmark
```

本机 Chrome 也可通过 `CHROME_PATH` 或脚本的 `--chrome` 参数指定。

`GridWebGLLayer` 由 `@gis-kit/ol-extensions` 导出。用 `setResult()` 加载
空间分析 SDK 的列式结果，或用 `setData()` 通过真实 Worker 聚合数据。直接
使用时，`run.timeoutMs` 控制 Worker 聚合，`AbortSignal` 还能取消后续
布局和上传。图层只读使用传入的列，使用期间需保持缓冲区有效。
`setStyle()` 更新配色，`setLegendFilter()` 切换筛选，`pick(map, pixel)` 返回
当前已绘制快照中的命中。移除图层后调用 `dispose()` 释放资源。

性能矩阵覆盖 1 万、10 万、50 万点的均匀、聚簇和独立格，以及 10 万和
50 万点的广域稀疏场景。脚本输出 JSONL，每组包括不同视距、帧间隔、
绘制时间、实例数、GL 资源和 Worker 分阶段耗时。
[GTX 960 实测报告](../../.workflow/runs/005-grid-webgl-layer/performance.md)

## 网格描边

`strokeWidth` 表示整条线的 CSS 像素宽。两个可见相邻格在公共边两侧各画半宽，
空格和过滤隐藏的格会把相邻一侧变为全宽内描边。筛选只更新图例过滤状态。
开启描边后，近景可查看公共边和外轮廓的宽度。

```powershell
node examples/grid-webgl/test/browser-runner.mjs --stroke-only
node examples/grid-webgl/test/benchmark-runner.mjs --stroke-matrix
```

[描边像素与性能报告](../../.workflow/runs/006-grid-webgl-stroke/delivery.md)
