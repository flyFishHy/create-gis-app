# Temporal Grid Analysis V1 交付报告

2026-12-12 · temporal-v1-20261212 · R1/D1/P1 · **partial**

实现已通过算法、Worker、真实生产 Chrome WebGL、旧示例及独立技术审查。全仓 pnpm check 和 format:check 在历史 run 005 的 5 个 JSON 上退出 1，与基线相同。未修改归档或降低门禁。TG-00 至 TG-08 通过，TG-09 集成与复审已执行但门禁阻塞，按 TG-10 提供部分交付，不声明 G4 汇总、G5、G6 或 G7 通过。

## 交付及使用

- [SDK](../../../packages/spatial-analysis/README.md) 新增根入口 createTemporalGridDataset 及 /worker 入口 createTemporalGridWorkerDataset。纯 TS 排序索引、半开区间、原序扫描，复用 InputReader、Accumulator、finalizeGrid 及 GridResult。旧一次性 Worker 仅共享内部校验及 fetch，公开行为保留。
- [独立动态示例](../../../examples/grid-webgl/README.md) 复用 GridWebGLLayer.setResult，按实际提交顺序替换画面、标签及成员映射。运行 pnpm --filter @gis-kit/example-grid-webgl... build 和 pnpm --filter @gis-kit/example-grid-webgl preview，打开 /preview/temporal.html。见 [Chrome 截图](demo.png)。
- [36 个业务、测试与文档文件及工作区 SHA-256](files.sha256)。无新依赖，无 Core、渲染层或 Shader 修改，无预聚合、复杂 Timeline、动态 Buffer 或结果缓存。用户后续授权 GitHub 分支提交，原始未跟踪设计稿保持本地。
- [集成验收与独立审查](integration.md) · [计划](tasks.json) · [Node 全量](node.md) · [Chrome 全量](browser.md) · 原始 JSONL 为 d3.log 和 endmatrix.log，另有 d3-summary.jsonl、browser-summary.jsonl。

```ts
const dataset = createTemporalGridDataset(input, {
  grid: { crs: 'EPSG:3857', cellSize: 100 },
  time: { field: 'measuredAt', format: 'iso8601' },
  membership: 'indices',
});
try {
  const { result, sourceRowIndices } = dataset.query({ start, endExclusive });
  const local = result.membership?.indices[0];
  if (local !== undefined) console.log(sourceRowIndices?.[local]);
} finally {
  dataset.dispose();
}
```

## 逐项验收

| AC | 实测及证据 | 结果 |
|---|---|---|
| 01 | aunit、junit，早期年份、闰日、DST、秒溢出、负时间、Date 上界、缺失及 mask | 通过 |
| 02 | bunit、drunit，240 个随机窗、50 万同刻、二分与 K 行读取，一次 mask 校验 | 通过 |
| 03 | cunit、junit，三种输入各 210 窗逐列静态对照，保留原序和 NaN | 通过 |
| 04 | 空窗 CSR、局部成员到原始行、输入错误原始下标、配置及结果隔离，Chrome 真实接收 | 通过 |
| 05 | eeunit、junit、jverify，一次下载与建索引，三次连续 handler 转移，clone 与 transfer，404/跨域/解析失败 | 通过 |
| 06 | 100 次连续 seek 仅发送首尾 2 次，未完成传输峰值 1。覆盖过期响应、排队与已取消 active 的超时、崩溃、重开、错误 signal。33 个 Worker 创建和终止相等，关闭后 0 deadline、0 被测 abort 监听、0 VBO/VAO | 通过 |
| 07 | jverify，首窗 3472 点 420 格，红绿像素、图例筛选、拾取映射 3→2，空窗清零并恢复。连续播放 20 窗，慢帧与模拟隐藏，提交边界重入、GPU 上传异常及上下文恢复。DPR 1/2，0/45/90° 半透明 4px 跨块公共边实测 3.889–3.992px，邻居消失后 3.754–4.486px，均在 ±0.55px 内。oldgrid 的 L/T 交叉最大 alpha 均 127 | 通过 |
| 08 | Node 109 个配置、Chrome 80 个配置，每组热身 1 轮、实测 5 轮，全量校验结果。性能建议未达见下 | 通过 |
| 09 | 默认关闭 LRU。全日独立格一个结果 49,850,608 B，64 MiB 只能保留一个同规模结果，顺序播放没有复用；本期未做可选实验 | 满足默认方案 |
| 10 | SDK 声明、文档、旧示例、全仓类型与构建通过，78 文件 497 通过 3 跳过。独立技术复审无 P0/P1。全仓格式仍失败 | 阻塞 |

## 性能结论

Xeon E3-1231 v3，GTX 960，Windows 10，Node 24.21，Chrome 158，ANGLE D3D11。下表为均匀时间、独立格、1 小时窗，毫秒。Node 对照同一 Packed 输入、2 字段 4 指标。Chrome 用业务 fixture、3 字段 4 指标、Packed transfer、DPR 1。两环境数据不同，仅在各自环境内比较。P95 按最近秩，5 个热样本取最大值。可见耗时止于 renderSync 后两个 RAF，为呈现代理。

| 规模 | Node K | 全扫 P50 | 索引 P50 | Chrome K / C | Worker P50 | 可见 P50 / P95 |
|---:|---:|---:|---:|---:|---:|---:|
| 1 万 | 418 | 0.637 | 0.549 | 417 / 417 | 2.5 | 16.5 / 16.6 |
| 10 万 | 4092 | 3.242 | 2.917 | 4091 / 4086 | 9.1 | 20.8 / 24.8 |
| 50 万 | 20921 | 17.272 | 18.608 | 20908 / 20884 | 26.0 | 49.2 / 56.3 |

- 50 万全有效索引 6,000,000 B，显式建索引峰值 12,000,000 B。核心 50 万数据含无效时刻，V=498987，常驻 5,987,844 B。50 万各组 open 中位 216.85ms，二分 P95 0.0062ms，K≤10 万聚合中位 4.48ms，均达建议。内存不含源对象、引擎临时区、Map、驱动私有内存和 RSS 峰值。
- **未达建议**。50 万 1 小时的三种空间分布均未快于 Packed 全扫。独立格行号恢复从 1.092 降至 0.223ms，聚合仍占 18.379ms。全天乱序独立格恢复从 37.279 降至 6.959ms，已排序同刻特例从 4.751 升至 12.008ms。15 分钟独立格全扫 5.200ms、索引 4.449ms。两趟排序增加 4K+8192 B 临时空间。详见 d2.log 和 d3.log。
- 50 万均匀 1 小时，DPR 2 独立格 P95 61.7ms，DPR 1 聚集分布 30.3ms，满足 500ms 建议。全天独立格 498486 格，61 次 draw，活跃/峰值 21,933,416 / 43,866,800 B。P50 可见 1412.8ms，Worker 684.4ms，布局 434.6ms，上传 49.6ms。高峰 1 小时命中 403374 行，可见 P95 1213.5ms。大窗口仍须等待。
- 50 万聚集数据打开一次，Packed 转移 244.1ms、复制 259.9ms、inline GeoJSON 1877.9ms、URL 1875ms。inline postMessage 占 648.7ms。URL 含下载解析 1168.5ms 以及 ISO 解析，不能单独归因为传输差异。GPU 与 RAF、长任务、首轮冷值和 Buffer 字节见 browser.md 及原始数据。计数基于探针，不保证浏览器 GC 或驱动返还时点。

## 剩余项及下一阶段

1. 经单独授权处理 005 历史格式后重跑 pnpm check。5 个文件见 endcheck.log，未变更用户文件。
2. 优先评估重复投影和列式输入、长查询协作式取消。当前 cancel 只结束调用方等待，运行任务保留 watchdog，立即停止计算需要 dispose 后重开。
3. 若高峰或全窗成为常用操作，另案评估时间桶统计中间量、布局复用与边标记更新。Runtime 异步联动需独立定义时间边界与提交协议。本期停止。