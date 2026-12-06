# Spatial analysis example

独立浏览器示例使用 SDK 的 ESM 声明和生产 Worker 入口，并将格网指标交给现有 Thematic。页面展示最多 20 个格子。可切换固定种子数据规模、分布、指标数、网格边长、成员索引与执行方式。

```bash
pnpm --filter @gis-kit/example-spatial-analysis... build
pnpm --filter @gis-kit/example-spatial-analysis preview
```

打开命令输出的本地地址。预览使用 production dist，本地服务按需生成固定种子的 GeoJSON fixture。页面的 URL 模式由 Worker 请求这个端点。

```bash
pnpm --filter @gis-kit/example-spatial-analysis verify
pnpm --filter @gis-kit/example-spatial-analysis benchmark
```

`verify` 使用隔离的 Chromium，覆盖真实 Worker、输入所有权、结果等价、HTTP 与解析故障、运行中取消、恢复、图例以及页面运行操作。`benchmark` 运行 27 组生产环境场景，复用相同的固定种子数据。可用 `CHROME_PATH` 或 `--chrome` 指定 Chromium 内核浏览器。也可直接运行 `node examples/spatial-analysis/test/browser-runner.mjs --screenshot preview.png` 导出预览画面。

报告包含主线程、Worker 计算、结构化克隆或转移、URL 下载解析、结果字节、检查摘要、Long Task 与 RAF。构造基准数据和逐行验证放在计时窗口之外。5 个样本的 nearest-rank P95 等于最大值。Chromium 提供时会记录主页面的单次 JS 堆快照，Worker 与原生内存另计。Node RSS 为隔离进程的峰值，包含输入与运行时。

可附加 `--size 500000 --distribution unique` 复跑单组。浏览器每组开始前进行一次 CDP 堆回收，样本间由 Chromium 自然回收。URL 端点缓存预编码响应。
