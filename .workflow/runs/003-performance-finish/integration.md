# Phase 1 性能收尾实测

基线 `0a685c27b73e545c5d476aa7ab695c740eeeb823`，Windows 10.0.19045、Xeon E3‑1231 v3、7.9 GiB、Node 24.21.0、pnpm 12.14.0。浏览器为 Chrome 158.0.0.0，视口 1280 × 720，DPR 1.75，Vite 8.3.8 生产构建，未打开 DevTools。数据由固定公式生成，首点数值为 1013904223，步长 1664525，低基数枚举为八类。地图使用本地合成源，夹具使用回环地址。原始样本位于本目录的 `dist/`，复现方法见 `examples/basic-vue/performance/README.md`。

采用浏览器 `performance.now()`。Workspace 和 1 万、10 万 GeoJSON/ Sector 专题路径预热 3 轮、记录 10 轮。50 万专题因成本记录 5 轮，其 P95 仅描述本次样本。冷 Worker 每个场景记录 1 次。Snapshot 受控矩阵每格预热 3 轮、记录 10 轮，每轮 600 次 map-only 更新。中位数取居中的值或两值均值，P95 按升序 `ceil(0.95 × n)` 取样本。原始浏览器堆值仅为主页面估计值，未计入 Worker 自身峰值。首帧指运行结束后的首个 RAF，响应时间以实际浏览器计时器回调测量。

## Workspace

20 层，包含 5,000 个 inline GeoJSON 点。100 次已提交标题修改在单次 trailing 窗口内完成，最终写入验证了最新标题。

| 模式 | 捕获 / 最终序列化 / 写盘次数 | 窗口内保存同步时间中位数 | 单次最终序列化最大值（含捕获） |
| --- | --- | --- | --- |
| `initial-config-only` | 100/100/1 → 1/1/1 | 3049.55 → 71.55 ms，下降 97.65% | 63.20 → 85.30 ms |
| `runtime-scene` | 100/100/1 → 1/1/1 | 377.00 → 6.45 ms，下降 98.29% | 10.00 → 9.10 ms |

同步时间合计使用最终序列化耗时（包含捕获）加 storage 写入时间，原始样本保留捕获、序列化和写入的各自数据。初始建 baseline 独立计。两个模式均达到建议的 80% 降幅。大配置的单次序列化加写入仍实测到 86.8 ms。使用 250 ms trailing timer，持续变更期间落盘可推迟到下一次静默、unmount 或同步关闭通知。若 `runtime-scene` 关闭时已有异步图层写入导致导出返回 busy，报告错误并保留上份有效存档。两种模式在合法读状态下的 close、提前关闭观察者、失败的导入候选、即时导出及临时绘图分支均有定向覆盖。初始化的首个 ready 状态投影若在 `app:ready` 发出前被同步关闭，Core 会按原生命周期取消初始化。

原始证据为 `dist/before-workspace.json` 和 W04 复测 `dist/matrix-workspace.json`。中间结果保存为 `dist/after-workspace.json`。旧版样本的 Long Task 过滤可能漏掉先于采样点启动、随后覆盖采样窗口的任务，定量验收采用显式同步区间。W04 两模式修复前失败、修复后通过的日志为 `dist/w04-before.log` 和 `dist/final-targeted.log`。

## 专题 Worker

**决策 `not-adopted`。** 生产预览成功加载模块 Worker，GeoJSON 与 Sector 均调用实际属性观察接口。相同规则配置下冷样本的共享算法产物一致。首次运行 `dist/before-thematic.json` 在产品源码改动前保存，以下使用同一夹具的数据增强版 `dist/after-thematic.json` 和 `dist/after-worker.json` 做受控对照，产品专题路径在两次采集之间无修改。

| GeoJSON 场景 | 同步 → 热 Worker 端到端中位数 | Worker 主线程累计同步工作变化 | Worker 评估 |
| --- | --- | --- | --- |
| 10 万枚举 | 约 36 → 43 ms | 降约 28% | 小于 60% 目标 |
| 10 万等距 / 分位 | 约 102 / 132 → 121 / 143 ms | 降约 66% / 70% | 主线程收益可见 |
| 50 万枚举 | 162.9 → 308.1 ms | 增约 22% | 总耗时为 1.89 倍 |
| 50 万等距 | 968.5 → 1268.1 ms | 降约 65% | 总耗时为 1.31 倍 |
| 50 万分位 | 832.7 → 1063.1 ms | 降约 71% | 总耗时为 1.28 倍 |

50 万等距的热 Worker 中位数分段约为提取 273 ms、主线程 `postMessage` 63 ms、Worker 算法 841 ms、消息往返 988 ms。往返包含 Worker 算法、调度及克隆，不能与算法时长相加。首次 Worker 冷端到端分别为枚举 361 ms、等距 1450 ms、分位 1774 ms。热 Worker 的计时器在 50 万生成完成前均得到一次执行，回调延迟中位数仍约 199–340 ms。该回调与首个 RAF 是响应代理指标，夹具不挂载真实 LegendEditor。提取本身在最大场景已经超过 50 ms，等距和分位总耗时超过 1.25 倍，枚举没有主线程收益。保留现有同步产品流程。

Sector 对照使用实际 `sector-webgl` 频点观察能力，只测合法枚举。1 万与 10 万的热 Worker 总耗时分别为同期同步路径约 3.75 倍、2.56 倍。未把 50 万 GeoJSON 结论外推到 Sector。可转移数值缓冲实验 `dist/final-transfer.json` 将 50 万点等距/分位的主线程发送中位数降到约 0/0.1 ms，仍需 170/209 ms 属性提取及 23/25 ms 打包，最长主线程任务 235/240 ms。转换后的规则和 ID 在该实验的冷样本中也通过同步桥接层对照。保留实验可复现入口，无产品接线。

## Snapshot

**决策 `follow-up-needed`。** 保留当前投影实现。受控 Core 用真实 `AppStateImpl.refresh`，每次 map-only 更新读取 map、layer list、data 各一次，产生一次 revision 和通知。图层、数据分支引用始终复用。

| 图层数 | 0 方案投影 P95 | 1 方案投影 P95 | 3 方案投影 P95 |
| --- | ---: | ---: | ---: |
| 10 | 0.20 ms | 0.30 ms | 0.70 ms |
| 100 | 0.90 ms | 2.40 ms | 10.20 ms |
| 500 | 5.70 ms | 15.10 ms | 50.90 ms |

100 层单方案下，100 次单层 toggle 为 100 次投影、100 次通知，批量 group toggle 为 1 次投影和 1 次通知，输入不变的 100 次刷新产生 0 次 revision、0 次通知。单方案浏览器 OL 实测帧间隔 P95 为 10 层 8.4 ms、100 层 8.5 ms、500 层 58.3 ms。100 层单方案的真实 `refresh` P95 为 9.4 ms，1.7% 帧超过 16.7 ms。500 层单方案 82.5% 帧超过 33.3 ms。会话 RAF 常见间隔约 8.3 ms，OL 渲染及其他主线程工作也计入帧间隔。真实 `refresh` 包含读取、序列化、签名、冻结或复用、通知，`layers.list()` 计时仅覆盖列表取得。受控规模及图例密度变化能说明投影成本的增长，尚不能定量归因到某一个内部步骤。建议将 100 层常用场景和高图例压力下的分阶段归因留给独立专项。

证据为 `dist/before-snapshot.json`、`dist/before-snapshot-node.jsonl`、`dist/experiment-view.json`。真实 OL 基线按脚本持续平移和缩放，用来保持六格输入可重复。实际指针采样在每组 10 秒窗口内执行一次拖动和滚轮缩放，余下时间包括输入后的空闲帧。`dist/matrix-pointer.json` 提供前五格，第六格首次漏过输入窗口，通过 `dist/pressure-pointer-pressure.json` 独立补测，明确核对中心位置和缩放均改变。

| 实际输入场景 | 帧间隔 P95 | 大于 16.7 ms | 大于 33.3 ms | Long Task 次数 / 最长 |
| --- | ---: | ---: | ---: | ---: |
| 10 层 0 方案 | 8.4 ms | 1.0% | 0.5% | 0 |
| 10 层 1 方案 | 8.4 ms | 0.4% | 0.1% | 0 |
| 100 层 0 方案 | 8.4 ms | 0.1% | 0.0% | 0 |
| 100 层 1 方案 | 8.4 ms | 0.9% | 0.1% | 0 |
| 500 层 0 方案 | 8.5 ms | 2.1% | 0.8% | 0 |
| 500 层 1 方案 | 8.4 ms | 1.0% | 1.0% | 11 / 88 ms |

单次指针输入后的空闲帧解释了第六格 8.4 ms P95 与 88 ms 长任务可以同时出现。持续输入压力以程序化六格为准。另有 `dist/interaction-pointer.json` 记录了 100 层一方案的两次拖动和滚轮缩放，触发 69 次状态通知。Slice、观察者重入和投影失败由现有定向正确性测试覆盖，无可比的专项时序数据。

## 验证和范围

`pnpm check` 在基线阶段已经失败。阻断位于 `.agents/skills/frontend-dev-workflow-v2.2/tooling/eslint/rules.cjs` 的两条 `no-undef`。用户明确选择保留现状，既有 ESLint 规则和 Skill 文件均保留。Phase 2 文件和工作树原有改动不纳入本轮变更。未提交 Git。

| 检查 | 实际结果 |
| --- | --- |
| 变更文件 ESLint、Prettier、Git Diff | 通过 |
| `pnpm lint:quality:check` | 增量质量检查通过，原有 265 个错误和 59 个警告基线保留 |
| `pnpm typecheck` | 最终通过。首次检查发现测试中使用了 ES2024 Promise API，改用仓库现有测试写法后重验 |
| 定向回归 | 7 文件，54 项通过 |
| `pnpm test` | 68 文件，411 项通过，3 项跳过 |
| `pnpm build` | 全仓生产构建重试通过。首次最终重验遇到 Windows 对 `packages/ui-vue/dist/index.js` 的瞬时 `EPERM`，日志留档 |
| `pnpm check` | 最终仍在初始同两条 no-undef 处终止。用户选择保留现状 |
| 独立运行 `pnpm format:check` | 初轮 Skill 及并行 Phase 2 记录共 23 个问题。最终复查只报告 Skill 的 7 个文件，Phase 1 文件为 0。详见 `dist/final-format-check.log` |
| 生产示例预览 | 最终重建后，真实 Vue 生产页面 `workspace=runtime-scene` 切换示例航线，刷新后成功恢复隐藏状态，再恢复示例初始显隐。浏览器未记录错误 |

独立设计审查发现较早注册的观察者可以在 Workspace 收到一次已提交状态的通知之前开始关闭，最终用关闭前读取最新快照与两模式回归覆盖。独立最终审查复现 W04，用户批准最小类型范围扩展后修复，两种模式完成红绿验证。第二轮独立复审确认临时父节点和后代均被排除，正常业务更新仍触发保存。首个 `ready` 投影同步关闭属于 Core 原有的初始化取消路径，`app:ready` 不发布。
