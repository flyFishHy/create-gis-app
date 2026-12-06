# create-gis-app Phase 1：性能收尾实施方案

> **用途**：Codex 可直接执行的开发任务书，而不是新的全仓重构方案。  
> **目标仓库**：`flyFishHy/create-gis-app`（pnpm monorepo，`@gis-kit/*`）。  
> **审查基线**：[`0a685c27b73e545c5d476aa7ab695c740eeeb823`](https://github.com/flyFishHy/create-gis-app/commit/0a685c27b73e545c5d476aa7ab695c740eeeb823)，2026-12-06 09:47（北京时间）。执行时以本地实际 HEAD 为准，先检查差异。  
> **状态**：待实施。本文件给出设计、验证和交付要求，不宣称优化已经完成。  
> **范围**：Workspace 完整防抖、专题图例 Worker 计算验证、Snapshot 性能基准测试。  
> **总体原则**：可测量、局部修改、保持行为一致。完成后结束本轮性能收尾，转入 GIS 专业能力开发。

## 0. 给 Codex 的执行要求

当用户要求执行本文时，将本文作为当前开发需求和设计约束，结合仓库实际代码完成任务，而非仅输出另一份分析文档。

1. 先读取仓库 `AGENTS.md`（如有）和 `.agents/skills/frontend-dev-workflow-v2.2/SKILL.md`，按照其中启动步骤按需读取规则。建议初始定级 Standard；若生命周期公共契约变更或范围扩大导致 Full，按现有流程升级并履行 G3 审批，不规避门禁。
2. 检查 `git status --short`、`git rev-parse HEAD`、Node/pnpm 版本、相关源码及测试。保留用户未提交修改，不重置、不覆盖、不擅自提交、推送、发布或升级依赖。
3. 使用仓库既有 `.workflow/runs/<run-id>/` 和 G1–G7 机制记录需求、设计、计划、任务、尝试、集成验证及交付。推荐 run-id `003-performance-finish`（如已占用，按现有规则创建或恢复）。不要另造 workflow 或伪造执行证据。
4. 按第 7 节执行依赖顺序。已批准范围内的普通成功直接继续，局部阻塞不妨碍独立任务。涉及扩大范围、公共语义改变、替代独立审查等情况按 skill 要求处理。
5. 所有性能结论必须来自同环境实测；不将本文件建议阈值当作实际测试结果。Worker 和 Snapshot 的结论允许是“无需上线优化”，但必须有可复现证据。不可只交付一个异步函数或测试中 mock 的 Worker 就声称解决了浏览器卡顿。
6. 执行现有 `pnpm check` 全仓门禁，保留现有 ESLint、TypeScript、测试与构建要求。不得通过放宽规则、提高历史质量基线、删除失败用例来通过检查。
7. 完成后提供实际修改文件、前后指标、测试结果、未解决风险和下一步建议。未实际运行的验证明确标记 not run / blocked，不标记通过。

## 1. 当前基线及范围

### 1.1 已知实现与证据

下列内容基于固定提交的实际源码与仓库交付记录，执行前复核对应调用链。

| ID | 现状 | 依据 | 本轮优先级 | 处理方式 |
| --- | --- | --- | --- | --- |
| PERF-01 | Workspace 每次相关状态变化立即 capture + stringify，仅写入存储防抖 250ms | `workspace-persistence.ts` | P1 | 必做局部优化 |
| PERF-02 | `LegendEditor.generate()` 同步读取 observations 并调用专题算法；50 万记录的旧集成测试约 1393ms | `LegendEditor.vue`、`thematic-legend-rules.ts`、集成报告 | P1 | 必做验证；有收益且无回归才上线 Worker 路径 |
| PERF-03 | `AppState.refresh()` 每次读取 map/layers/data/extensions 并做 JSON 签名比较；OL View 通知已经按 RAF 合并 | `app-state.ts`、`read-snapshot.ts`、`map-view.ts` | P1 测量 / P2 改造 | 必做基准；不默认改 Core 刷新算法 |

旧交付记录：63 个测试文件、359 个用例通过、3 个可选性能用例跳过；曾另行执行 1/10/50 万专题性能用例。上述数量与 1393ms 为历史结果，不能作为本轮重新执行的证据。

固定源码链接：

- [Workspace persistence](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ui-vue/src/workspace/workspace-persistence.ts)
- [Workspace config](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ui-vue/src/workspace-config.ts)
- [LegendEditor](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ui-vue/src/components/LegendEditor.vue)
- [Thematic bridge](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/ui-vue/src/components/thematic-legend-rules.ts)
- [Vector properties](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/adapter-ol/src/layers/geojson/vector-properties.ts)
- [AppState](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/core/src/state/app-state.ts)
- [Snapshot reader](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/core/src/state/read-snapshot.ts)
- [OL map view](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/packages/adapter-ol/src/map/map-view.ts)
- [上一轮集成验证](https://github.com/flyFishHy/create-gis-app/blob/0a685c27b73e545c5d476aa7ab695c740eeeb823/.workflow/runs/002-code-review-refactor/integration.md)

### 1.2 不在本轮范围

- 不重构 GISPlugin、LayerService、LayerInstance、LayerTree、ResourceScope 或整个状态体系。
- 不建设非阻塞图层初始化、通用异步 Handle、Sector Worker 恢复、GridWebGLLayer、MVT、Timeline 或 gis-exec。
- 不统一重写专题算法，不改变图例匹配、边界、颜色、默认图例、noData 等现有语义。
- 不将 Workspace 改造成 IndexedDB/OPFS 持久化平台；不改变默认 storage key、导入格式、导出政策或地图移动不单独触发自动保存的现有行为。
- 不新增大型第三方依赖或全局 Worker 池，不将 Worker 强制引入 `@gis-kit/thematic` 的主入口。
- 不凭行数拆分文件，不预先建设全局性能监控、StateManager、DirtyRegistry 等抽象。

## 2. Phase 0：建立可复现性能基线（必做）

### 2.1 环境与通用测量方法

记录 commit、工作树状态、OS、CPU、内存、Node/pnpm、浏览器及版本、viewport/DPR、生产或开发构建、是否开启 DevTools、数据生成种子和大小、测量脚本、运行轮数与退出码。同一组 A/B 使用相同设备、数据和浏览器设置；真实运行使用生产构建，Vitest 仅用于确定性计数、回归与独立算法基准。

- 使用 `performance.now()` / mark-measure；浏览器支持时记录 PerformanceObserver 的 longtask（>50ms）以及 RAF 帧间隔。明确 Long Task 不支持的环境；不要用 jsdom 的 RAF/时间证明实际页面响应。
- 默认预热 3 轮，实测至少 10 轮；耗时昂贵的 50 万数据端到端实验可先 5 轮并明确样本限制，不将小样本 P95 当作稳定结论。需要评估 P95 的关键用例尽量 ≥20 轮。记录原始样本、median/P95/max（给出分位计算方法）；不要只取最佳成绩。
- 对同步计算区间单独计时；若使用 GC、冷 Worker、热 Worker，分别标注。堆内存若不可测，明确 N/A；Node RSS 与浏览器 JS heap 不混比。
- 测试数据使用固定种子的合成点、属性与图例；不依赖第三方在线地图、远程接口或私有数据。测量地图渲染场景可使用本地空底图和真实 OL view。
- 性能基准放到显式 opt-in 的脚本或现有性能测试体系，不让易抖动的墙钟指标阻塞默认 CI。确定性的调用次数、语义一致性和资源释放纳入默认单测。
- 不为测试向生产 API 暴露计数器。优先用 spy、已有测试辅助、独立夹具；如需埋点，仅在测试/示例路径或短期测量分支中使用。

### 2.2 三条基线

| 基线 | 场景 | 必须记录 |
| --- | --- | --- |
| B01 Workspace | 100 次有效图层变更、多个图层与大 inline GeoJSON、两种 Workspace 模式 | capture/serialize/setItem 次数、总主线程耗时、单次最大耗时、最终存档正确性 |
| B02 Thematic | 1 万、10 万、50 万条观测，枚举/等距/分位数，GeoJSON 与 Sector 至少覆盖实际可用类型 | observations 提取、算法计算、规则转换、总时长、长任务及交互响应 |
| B03 Snapshot | 10/100/500 个图层，视图更新、图层更新、批处理 | refresh 次数、各领域读取次数、耗时分布、revision 和通知次数、真实拖动帧间隔 |

先运行相关已有测试及 `pnpm check`，记录历史失败；如工具/依赖不可用，不假设已通过。基线存在严重回归先报告，不把无关缺陷纳入本轮。

## 3. PERF-01：Workspace 完整防抖

### 3.1 当前问题

`registerWorkspacePersistence()` 当前在状态订阅中执行：

```ts
const serialized = JSON.stringify(captureWorkspaceConfig(runtime, options));
// 比较 baseline / pending；250ms 后 flush 写 localStorage
```

`captureWorkspaceConfig()` 根据 `initial-config-only` 或 `runtime-scene` 生成配置。后者调用 `app.exportScene()`。频繁图层变更时，虽然最终 `setItem()` 被合并，但树遍历、配置投影、JSON 克隆/序列化仍在每次通知时同步执行。数据较大时可能影响滑块和地图交互。

本轮目标是将捕获配置、序列化和写入一起纳入防抖，同时保留现有可靠性语义。

### 3.2 目标行为与建议结构

```text
相关已提交状态变化
  → O(1) 或轻量比较：标记 dirty / 记录 revision
  → 重置 250ms trailing timer
  → 静默期结束：读取最新已提交场景
  → captureWorkspaceConfig 一次
  → JSON.stringify 一次（最终存档文本）
  → 与最后有效 baseline 比较
  → 有变化才 localStorage.setItem
  → 写入成功才更新 baseline
```

备注：这里的“一次序列化”指防抖任务的最终存档序列化，不意味着底层 `parseGISAppConfig` 或 `exportScene` 不会有自身的 JSON 克隆。测试应分别统计顶层 capture、最终文本生成和底层总成本，避免误报。

建议仍在现有 `workspace-persistence.ts` 内实现，只有闭包复杂度确实过高才抽取一个小型内部 helper。无需通用 DebounceService。

内部状态建议（示意，非强制新增公共接口）：

```ts
let baseline: string | undefined;
let dirty = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let dirtyRevision: number | undefined;
let awaitingImportMount = false;
```

- 初次有效状态建立 baseline，保留初始配置及初次挂载逻辑。无相关变更时不新增存档写入。
- 保留 `next.layers !== previous.layers` 与 UI 持久化偏好比较；不把 map-only、selection、临时工具等变化变成新的自动保存触发源。偏好值比较可保持轻量，不能因此重新序列化完整场景。
- 每个相关变更标记 dirty 并重新安排 trailing timer；定时器到期才捕获最新场景。由最新 revision/dirty 代次处理捕获期间可能出现的新通知，不能误清除后续变更。
- 若变化 A→B→A，允许最终捕获一次，但如果序列化结果等于 baseline 不写 storage。
- 原有明确的用户导出操作保持即时捕获，不经过自动保存定时器。
- 保留现有 250ms 延迟，不增加公共配置参数，不默认引入 maxWait。若持续变更长期不落盘，先在报告中说明；未来再评估是否需要额外策略。

### 3.3 重要边界：销毁前 flush 不能丢数据

旧代码的 `pending` 是已经生成的字符串，所以在资源清理时直接写入即可。新方案若只保留 dirty，清理时才调用 `app.exportScene()` 可能失败：当前 `exportScene()` 仅允许 ready/mounted/unmounted；`GISApp.dispose()` 请求 shutdown 后状态及图层可用性发生变化，不能假设 ResourceScope 的 cleanup 时仍可捕获场景。

必须先新增回归测试：最后一次修改后不足 250ms 即 `await app.dispose()`，在两个模式下均保存最后一次已提交修改；也验证 unmount、未成功导入、正在执行异步图层更新等边界。

推荐实施顺序：

1. 核对现有生命周期钩子与 shutdown 请求时序，优先复用能在合法读状态、清理图层前同步执行的真实钩子。
2. 如果没有可用钩子，允许在严格局部范围内增加一个**销毁请求前、同步、只读的 flush 通知契约**，例如 `app:before-dispose`（名称及接口由设计审查确定）。在 `requestShutdown()`、abortPending 和资源清理前触发一次；确保 dispose 幂等、重入安全、监听错误不阻止清理。不把它扩展成完整生命周期事件体系。
3. 若该方案需要突破现有公共契约的批准范围，按 workflow 做变更控制；不得偷改 `exportScene()` 允许任意 disposing 阶段读写，亦不得为此恢复每次变更即时 capture。
4. flush 必须基于合法的已提交状态。如果已有异步图层操作使场景导出返回 busy，不能导出未提交引擎状态或静默覆盖旧存档；按现有错误处理报告并保留上一份有效存档，记录无法保证保存的边界。若需在取消/settle 后重新捕获，则需证明图层仍完整且生命周期契约允许；超出本轮局部范围时标记阻塞。
5. unmount 仍应立即 flush；资源销毁时清除 timer、取消订阅，避免重复 capture、重复写入。页面直接关闭/崩溃的持久化保证不扩大；如项目已有 pagehide 处理需保留。

### 3.4 导入、异常与重试语义

- `awaitingImportMount` 时不得自动保存尚未挂载成功的候选配置；保留 `commitWorkspaceImport()` 时序及上一轮错误导入保护。
- quota / capture / serialize / storage 写入失败：只报告有效异常，不覆盖 last-known-good，不提前更新 baseline；后续合法相关变更允许重试，不无限循环重试。
- 保存任务捕获时图层 busy：识别实际 `GISRuntimeError` 诊断，保留旧存档；待后续状态变化或有界重试（若确需）后再捕获。禁止吞掉异常后把 dirty 清为“已保存”。
- 自动保存维持声明引用 `dataPolicy: reference` 默认值；不得无意将大 GeoJSON、Sector Worker 数据复制进 localStorage。
- 两个 app 不共享 timer、dirty、baseline；既有 storage key 冲突语义不扩展。

### 3.5 修改范围与回归测试

主要文件：

```text
packages/ui-vue/src/workspace/workspace-persistence.ts
packages/ui-vue/test/workspace-config.test.ts
```

仅在 flush 契约确有缺口时，考虑 `packages/core/src/runtime/gis-app.ts`、`packages/core/src/types/events.ts` 及其定向测试、API 文档。`workspace-config.ts` 原则上保持现有导出行为。

| TC | 验收场景 | 期望结果 |
| --- | --- | --- |
| W01 | 初始化、无有效变更 | baseline 建立；无额外 setItem |
| W02 | 100 次相关已提交状态变更均发生于同一防抖窗口 | 延迟内不 capture；结束仅一次顶层 capture/最终序列化、至多一次写入；最终内容正确 |
| W03 | 连续变更跨多个窗口、A→B→A | 每个稳定窗口最多一次 capture；等于 baseline 不写 |
| W04 | 仅 map move、selection、临时工具等非持久化变化 | 不触发新自动保存 |
| W05 | ready/mounted/unmounted 中的合法图层变更，未到延迟即 unmount/dispose | 合法状态下最后一次已提交修改被 flush，且不重复写 |
| W06 | dispose 重入、重复调用、关闭后 timer | 资源释放一次，不发生迟到写入 |
| W07 | capture/JSON/QuotaExceededError/storage 异常注入 | 旧有效存档保留，错误报告，后续成功变更可保存 |
| W08 | 候选导入挂载失败、成功挂载、旧档迁移 | 与现有行为一致，失败不覆盖旧档 |
| W09 | `initial-config-only` 与 `runtime-scene` | 两种模式保存范围不变，场景导出/重建仍正确 |
| W10 | 防抖时出现异步更新 busy、失败后重试 | 无半提交状态入档、旧存档不损坏；恢复策略符合 3.3 |
| W11 | 用户即时导出 | 读取最新已提交场景，无需等待 timer |

### 3.6 验收指标

- 确定性指标：连续 100 次有效变更，在同一防抖窗口内顶层 capture 由基线近 100 次降为 1 次（独立计初始 baseline）；最终写入 ≤1 次，且内容与即时导出语义一致。
- 性能目标（建议、需实测）：连续变更的自动保存相关同步工作总时长相对基线降低 ≥80%；最终一次序列化仍可能较慢，必须单独报告最大单次耗时，不承诺消除全部大数据卡顿。
- 通过全部 W01–W11 适用用例及既有工作区测试；如 W05 在 busy 例外之外无法保留原行为，不交付仅推迟捕获的半成品。

## 4. PERF-02：专题图例 Worker 计算验证

### 4.1 当前调用链与风险

```text
LegendEditor.generate()
  → layer.getFieldObservations(field)
  → adapter 从 Feature 列表提取属性，或 Sector 读取频点观测
  → generateThematicRules(...)
  → @gis-kit/thematic.generateLegendFromValues(...)
  → convertRules：匹配已有规则 ID / 生成 ID / 生成 UI 草稿
  → 用户点击保存 → layer.update(expectedVersion)
```

当前全部同步。历史集成测试 50 万记录生成约 1393ms，但这并不等于已测得同样长的浏览器 Long Task，也不能证明耗时全在算法。需要逐段测量主线程属性扫描、消息传输、分类计算、规则转换和 DOM 更新。

### 4.2 设计原则

- `packages/geojson-style-kit` 当前发布名为 `@gis-kit/thematic`。保持纯 TS 同步 API；现有 Node 和普通 TS 使用方式不变。
- 首先在 `ui-vue` 现有专题桥接层做 Worker 实验。这个包已依赖 thematic，已有 Vite library build；无需新增包或依赖反向引用。若后续有多个非 UI 消费者，再考虑可选 Worker 子入口。
- Worker 仅执行纯算法：接收原始 observations 及分类参数，返回算法结果或可识别的失败。不传入 Vue ref/proxy、OL Feature、LayerInstance、函数或 UI 草稿对象。
- `convertRules()` 及既有规则 ID 分配、草稿合并继续在主线程；保持现有新旧图例规则匹配和 noData 等语义，不在 Worker 里生成 UI ID。
- 不在 Worker 里直接写 Runtime；生成仍然只是草稿，保存与 `expectedVersion` 机制完全不变。
- 同步及异步路径必须调用同一个算法入口、采用同一参数映射。不得复制一份独立的分类算法。

### 4.3 推荐最小文件结构

```text
packages/ui-vue/src/components/
├── LegendEditor.vue                   # 接入生成状态与取消
├── thematic-legend-rules.ts           # 共享参数、算法结果转换；保留同步 API
└── thematic/                          # 仅在验证采用 Worker 后保留
    ├── thematic.worker.ts             # Worker 消息入口
    ├── thematic-worker-client.ts      # 请求、取消、错误、释放
    └── use-thematic-generation.ts     # 若组件复杂度需要，封装生成会话
```

上述目录为建议，不要求全部创建；Worker 协议简单时类型可就近定义。优先少量纯函数和一个会话所有者，不引入 WorkerPool/TaskManager。

### 4.4 Worker 输入输出契约（示意）

```ts
interface GenerateRequest {
  readonly id: number;
  readonly observations: readonly FieldObservation[];
  readonly field: string;
  readonly type: 'category' | 'interval';
  readonly method: 'equal-interval' | 'quantile';
  readonly colors: readonly string[];
}

type GenerateResponse =
  | { id: number; ok: true; result: ReturnType<typeof generateLegendFromValues> }
  | { id: number; ok: false; error: string };
```

实际协议可用 `Pick`/共享类型复用已有定义，保持现有 `maxCategories: 12`、区间 `classCount: 5`、`emptyStringAsNull: false`、`parseNumericStrings: false`、`invalidValues: []`，不更改 equal-interval / quantile 行为。

- 基础版本使用结构化克隆，保持 number/string/boolean/null/undefined/invalid observation 区别，不能 JSON 序列化后把 undefined 转成 null 或丢失非法标记。
- 不把 `getFieldValues()` 去重值当作完整 observations 来做分位数统计。保留无 observations 时的现有 legacy fallback、错误提示及 quantile 禁用语义。
- 纯数值 TypedArray + missing/invalid mask 仅作为实测显示克隆成本过高后的可选实验，禁止为了转移对象构造开销而引入新的全量复制或修改原始数据缓冲区。不得 transfer 业务缓存所有权。

### 4.5 生命周期、取消与草稿一致性

每个生成会话只允许一个有效请求。建议采用 requestId + captured context（字段、类型、分类方法、配色、草稿代次、图层实例及 version），并在返回时重新检查。当前组件通过 props 获取字段观测；如需身份校验，可由父编辑会话提供最小代次或 validity predicate，复用现有 `alive/conflict` 机制，避免把整个 GISApp 传给 Worker。

| 情况 | 要求 |
| --- | --- |
| 点击生成 | 小数据可同步，大数据采用经验证的 Worker；生成状态明确，不触发保存 |
| 连续点击/切换字段、分类类型、算法、色带 | 旧请求失效，不能覆盖最新草稿 |
| 修改规则或 noData、重置、快速编辑转完整设置 | 旧生成结果失效，草稿所有权保持唯一 |
| 关闭弹窗、切换方案、组件卸载、图层删除或同 ID 替换 | 取消任务并释放资源，不更新已失效 UI |
| 图层 version 改变 | 不合并过期结果；保留现有冲突和重新加载语义 |
| Worker error/messageerror/构造失败 | 退出 generating，保留草稿，显示现有或明确的错误提示 |
| 大数据 Worker 不可用 | 不静默回退到一秒以上的同步阻塞路径；明确失败或允许用户主动重试。小数据可使用同步路径 |

Worker 内同步排序/循环无法及时处理同一个线程中的 cancel 消息。若需要真正停止计算，采用 terminate + lazy recreate；仅忽略过期响应不是物理取消。建议一个编辑会话最多一个活跃 Worker，完成后可复用或按资源测试选择释放；不能积累 Worker 或 pending Promise。异步生成时按钮、保存及切换操作不得提交旧草稿；取消应可用，且不要新增无关 UI 设计。

### 4.6 性能实验：先验证再决定是否上线

分三组，使用相同数据及算法：

| 组 | 内容 | 目的 |
| --- | --- | --- |
| A | 现有同步完整链路 | 基线 |
| B | 主线程提取完整 observations + Worker 计算 + 主线程转换 | 验证计算迁移收益及克隆成本 |
| C（条件） | 如果 B 的主线程扫描仍超预算，验证分批提取/更合适的数字缓冲传输 | 定位剩余瓶颈，不默认改 Adapter/公共 API |

数据矩阵：

- N=1 万/10 万/50 万；数值均匀、重复密集、离群值、常量；枚举低基数（≤12）和高基数；含 null/undefined/非法值/混合类型。
- 普通 GeoJSON 用 interval(equal-interval/quantile) 与 category。Sector Runtime 当前只支持频点 category，不擅自扩展任意指标或区间。
- 冷 Worker 首次启动、热 Worker 后续生成分开统计。合成纯算法与真实 OL 属性提取分开记录。
- 测量 `getFieldObservations`、主线程 `postMessage` 调用、Worker 内计算、消息往返（不能简单等同结构化克隆耗时）、规则转换和首次 UI 绘制。记录总端到端耗时、最大主线程长任务、RAF/交互响应、内存可测值。
- 实际生产包通过 Vite build 验证 Worker URL/产物加载，不能只依赖 dev server。检查 `new Worker(new URL(..., import.meta.url), { type: 'module' })` 的真实产物行为；路径以实际构建规则为准。

如果 `getFieldObservations()` 自身很慢，不得以 Worker 内计算耗时变短宣布端到端成功。先给出具体瓶颈；只有轻量、可测试的局部提取优化在批准范围内才实施。涉及异步属性 Capability、数据模型或 Adapter 大规模改造则留下一阶段。

### 4.7 采用条件及验收目标

以下是工程建议目标，不是现有实测或设备无关的 SLA。先记录基线，若设备/数据不满足目标则如实报告，不事后降低门槛来声称通过。

- 小数据同步阈值由实测确定，可从 5 万 observations 作为实验起点，不作为硬性常量。以主线程预算、冷启动及分类方法决定；优先单一简单阈值，避免复杂动态策略。
- 对 10 万/50 万数据，B（或经批准的 C）相对 A 的生成相关主线程累计同步工作目标下降 ≥60%，50 万最大单次主线程任务目标 ≤50ms（或显著下降并说明剩余扫描瓶颈）。真实 UI 在计算期间保持响应。
- 热 Worker 总耗时不应显著恶化：建议 median ≤同步基线的 1.25 倍；若响应收益明确但总时长更长，必须在交付记录中解释取舍并按变更控制确认。冷启动单列，不混入热结果。
- 输出一致性、取消/错误/资源释放、生产构建均通过，才能正式接入默认的大数据生成路径。
- 若没有明显交互收益、无法在生产构建运行、引入明显内存问题或需要大规模改造，**不将实验性 Worker 默认接入产品**。保留最小可复现实验和报告，恢复原稳定路径。不得留下一套无人使用的复杂框架；是否保留实验代码由实际设计审查决定。

### 4.8 回归测试清单

| TC | 场景 | 期望 |
| --- | --- | --- |
| T01 | sync 与 Worker 同一输入、参数 | 算法结果一致；转换后规则、颜色、边界、noData 与现状一致 |
| T02 | 字符串 `1`、数字 `1`、布尔、null、undefined、invalid | 保持类型和缺失语义，不隐式强转 |
| T03 | 常量、重复分位、末端 includeMax、高基数枚举 | 与现有专题算法一致 |
| T04 | 无 observations / legacy | 原有提示及支持范围不变 |
| T05 | 已有规则 ID、用户草稿及颜色 | 相同输入保持原有 ID/转换语义，生成不提交 Runtime |
| T06 | 两次请求乱序返回 | 只有最新合法请求生效 |
| T07 | 字段/方法/色带/规则/方案改变、取消和关闭 | 旧结果被丢弃，状态正常结束 |
| T08 | 图层删除、替换、version 冲突 | 不覆盖新状态、不意外保存 |
| T09 | Worker error/messageerror/启动失败 | 保留草稿，提示准确，资源释放，可重新生成 |
| T10 | 反复打开/关闭/生成/取消 20 次 | 无残留 Worker、监听器及 pending 请求；不依赖 GC 时间断言 |
| T11 | 真实生产页面 | Worker 实际执行、地图/界面可响应，保存/取消正常 |

Vitest 可以用可控 Worker stub 测试竞态和释放，但 T11 必须在真实浏览器中验证，未执行则不能作为 Worker 上线依据。

## 5. PERF-03：Snapshot 性能基准测试

### 5.1 当前实现

`packages/core/src/state/app-state.ts` 中 `refresh()` 每次调用 `this.read()`，读取 map/layers/data，遍历 extension slices，使用 `stateValue()` 生成 JSON，再 `JSON.stringify()` 比较签名。`read-snapshot.ts` 遍历所有图层读取元数据、样式、图例等。分支引用复用减少 UI 通知后的重新渲染，但并未消除重新读取和比较成本。

`adapter-ol/src/map/map-view.ts` 已经按 RAF 合并地图视图事件，不重复实现第二层 RAF 合并。

当前事务具有 revision、投影失败重试、不可变 Snapshot、观察者重入等语义。本轮默认**不修改 AppState 实现、公开订阅 API 或刷新算法**。

### 5.2 测量夹具（两级）

**级别 A：Core 独立基准**

优先复用 `packages/core/test/fake-map.ts` 及现有测试工厂。通过真实 AppState/LayerService 路径或受控 reader 夹具触发视图状态更新，不用另造状态类代替实际实现。若使用内部 AppStateImpl 进行微基准，明确它与完整 Runtime 基准的区别。

建议新增 `packages/core/test/state-performance.test.ts` 或复用现有 perf 目录；性能部分 opt-in，语义/计数部分默认执行。命名以仓库既有习惯为准。

**级别 B：真实 OL + UI 浏览器基准**

使用 basic-vue 的生产构建或最小独立预览夹具。生成本地图层，无需网络，避免实际 WebGL 大数据渲染掩盖 Snapshot 的开销。必要时再加一个真实代表性业务图层作对照，单独报告其渲染成本。可在测试夹具中以可关闭的采样函数记录状态投影耗时，不把临时 instrumentation 留在公共产品 API。

### 5.3 场景矩阵

| ID | 图层数 | 图例配置 | 操作 |
| --- | --- | --- | --- |
| S01 | 10 / 100 / 500 | 无图例 | 600 次实际 map-only refresh 输入，改变 center/zoom |
| S02 | 10 / 100 / 500 | 每层 1 个方案、5–10 条规则 | 同 S01 |
| S03 | 10 / 100 / 500 | 每层 3 个方案、每个 10 条规则 | 同 S01，标注压力场景 |
| S04 | 100 | 同 S02 | 单个图层连续可见性、透明度或样式变化 100 次 |
| S05 | 100 | 同 S02 | 一次 Group 操作影响多叶子，统计 batch 前后投影和通知 |
| S06 | 100 | 同 S02 | 不变输入重复 refresh、状态 slice 更新、观察者重入及投影错误注入 |
| S07 | 10 / 100 / 500 | 无图例及代表性多图例 | 浏览器实际拖动/缩放 10 秒（尽量固定可重复操作），记录 RAF 与长任务 |

600 次为受控微基准刷新次数，不等价于浏览器实际 10 秒能渲染 600 帧；两者必须分别报告。不要让 500 图层压力场景取代常用 10–100 图层的判断。

### 5.4 指标与正确性验收

必须记录：

- refresh 调用次数、实际投影次数、耗时 median/P95/max、累计占用；在可测情况下拆分 map 读取、layer 读取（包含 style/legend/metadata）、data、extensions、JSON 转换、签名、freeze、通知。
- 每领域读取次数、revision 变化次数、观察者通知次数、批处理前后差异。确认仅 map 改变时 layers/data 等未变分支引用仍复用；无变化时不额外递增 revision。
- 真实浏览器帧间隔 P95、>16.7ms / >33.3ms 帧比例、Long Task 个数与最长值（支持时），同时标注目标刷新率、渲染及其他主线程工作。
- 现有投影异常恢复、事件对应 revision、观察者重入、状态不可变、插件 slice 注册/释放等定向回归测试必须继续通过。

建议使用下述判定线（本轮预设工程目标，非既有 SLA）：

| 判断 | 指标与结论 |
| --- | --- |
| 常用 10–100 图层可接受 | map-only 投影 P95 ≤2ms，且真实浏览器无可归因的明显 Snapshot 卡顿：保持实现 |
| 边界 | P95 2–4ms 或主线程占比较明显：记录热点，考虑下阶段局部优化，不本轮重构 |
| 需要后续优化 | 常用场景 P95 >4ms，或 Snapshot 稳定占 60Hz 帧预算 >25%（约 4.2ms），并通过 profiling 建立因果关联：另立专项 |
| 仅 500 图层极端压力超限 | 报告容量边界，不默认影响现有常规应用 |

不以整个浏览器帧率下降直接推断 AppState 是根因；必须分离 OL 渲染、UI、Workspace 保存、引擎元数据读取等成本。建议单独测无 Workspace / 开启 Workspace 两组，以区分 PERF-01 的贡献。

### 5.5 后续优化候选（只写结论，不本轮实施）

如果基准确实发现瓶颈，报告优先尝试的最小方案：

```ts
// 下一阶段概念示意，非本轮 API
state.invalidate('map');
state.invalidate('layers');
state.invalidate('data');
```

需要完整检查外部插件和 legacy adapter 变化、数据派生、组操作、回滚、投影重试、事件 revision、重入等失效传播，不能简单按 branch 名称缓存然后跳过依赖变化。优先找最热点的重复派生/规范化，保留现有不可变引用与订阅语义。未经新范围批准，不提交实际增量状态重构。

## 6. 工程约束与统一性能报告

### 6.1 建议修改文件范围

| 模块 | 允许修改 | 约束 |
| --- | --- | --- |
| ui-vue Workspace | persistence、定向测试 | 必做，配置格式/默认行为不变 |
| core 生命周期（条件） | 最小 pre-dispose 只读 flush 契约及测试、API 文档 | 仅在现有钩子不足且已通过设计/变更控制时 |
| ui-vue Thematic | LegendEditor、现有 bridge、最小 Worker client/entry、定向测试 | 实验结果决定是否上线 |
| thematic SDK | 优先零生产源码改动；需要时共享纯函数或测试 | 不破坏主入口、算法语义 |
| adapter-ol | 默认只用于测量；提取局部优化需证据 | 不重构 Capability 或数据事务 |
| core Snapshot | benchmark/test/报告 | 本轮不改核心状态算法 |
| examples | 最小 opt-in 性能夹具 | 不新增业务 UI 或永久 debug API |

### 6.2 性能记录表模板

在实际 run 的 `integration.md` 填入实测数据，未完成用 `N/A` + 原因，不填猜测值。

| 场景 / 指标 | Before | After / Worker | 差值或比例 | 样本数 / 环境 | 结论 |
| --- | ---: | ---: | ---: | --- | --- |
| Workspace 100 次连续更新：顶层 capture 次数 | N/A | N/A | N/A | 待测 | 待测 |
| Workspace 100 次连续更新：主线程总耗时 ms | N/A | N/A | N/A | 待测 | 待测 |
| Workspace 大 inline：最大一次保存耗时 ms | N/A | N/A | N/A | 待测 | 待测 |
| Thematic 1/10/50 万：提取耗时 ms | N/A | N/A | N/A | 待测 | 待测 |
| Thematic 1/10/50 万：计算/消息/转换/总耗时 ms | N/A | N/A | N/A | 待测 | 待测 |
| Thematic 冷/热 Worker：主线程长任务和响应 | N/A | N/A | N/A | 待测 | 待测 |
| Snapshot 10/100/500 图层：P95 ms | N/A | 不修改算法 | N/A | 待测 | 待测 |
| Snapshot 真实视图变化：帧间隔与 longtask | N/A | N/A | N/A | 待测 | 待测 |

每个数据规模与方法单独行，不能用一条平均数掩盖最慢场景。附原始样本路径/命令、运行结果、对照版本及限制。允许采用现有 .workflow 证据格式，不要求复制完整日志。

## 7. Codex 实施任务、依赖与验收

以下任务 ID 用于本文的实施映射；正式 `tasks.json` 遵循 skill 的 schema，补全 AC/检查/依赖，不直接复制一个不符合模板的 JSON。

| Task | 优先级 | 依赖 | 工作内容 | 完成条件 |
| --- | --- | --- | --- | --- |
| P1-00 | P0 门禁 | 无 | 检查仓库/skill，确认范围和环境，准备 run | 需求、设计、计划符合 G1–G3；保留用户改动 |
| P1-01 | P1 | P1-00 | 建立 B01/B02/B03 baseline 和可重复夹具 | 实测证据或明确环境阻塞；先于对应生产修改 |
| P1-02 | P1 | P1-01 的 B01 | Workspace 回归测试与关闭时 flush 设计 | 可重现 capture 次数；生命周期路径确认 |
| P1-03 | P1 | P1-02 | 实施完整防抖，处理失败及关闭 | W01–W11 适用用例通过，A/B 调用数与耗时记录 |
| P1-04 | P1 | P1-01 的 B02 | Worker 最小验证：共享算法、协议、真实浏览器 A/B | 冷/热测量、语义一致、构建可用、采用决策 |
| P1-05 | P1 / 条件 | P1-04 | 采用则接入 UI 并完整处理取消/竞态；不采用则收敛实验 | T01–T11 适用测试、实测收益；或明确 no-adopt 理由并维持原行为 |
| P1-06 | P1 | P1-01 的 B03 | 执行 Snapshot 基准矩阵并分析热点 | A/B 环境与原始样本完整；给出是否需要专项优化 |
| P1-07 | P0 门禁 | P1-03/05/06 | 全仓集成、生产构建、实际交互回归 | `pnpm check`、浏览器验证及证据，G5 |
| P1-08 | P0 门禁 | P1-07 | 独立复审、缺陷修正、交付与停止 | G6/G7，交付报告，剩余风险清晰 |

P1-03、P1-04、P1-06 可在各自 baseline 后独立推进；同一文件的修改需串行协调。若 Worker 实验阻塞，不阻塞 Workspace 和 Snapshot 独立验证；不得把未验证的默认 Worker 路径合入交付。必要验证缺失时按 workflow 标记 partial/blocked。

### 7.1 推荐检查命令（执行时核对实际路径）

```bash
git status --short
git rev-parse HEAD
node --version
pnpm --version
git diff --check
pnpm exec vitest run packages/ui-vue/test/workspace-config.test.ts
pnpm exec vitest run packages/ui-vue/test/legend-editor.test.ts packages/ui-vue/test/layer-style-editor.test.ts
pnpm exec vitest run packages/geojson-style-kit/test/thematic.test.ts packages/adapter-ol/test/thematic-editor.test.ts packages/ol-extensions-plugins/test/runtime.test.ts
pnpm exec vitest run packages/core/test/runtime-regressions.test.ts packages/core/test/scene-export.test.ts packages/core/test/layer-updates.test.ts
pnpm check
```

- 根 `pnpm check` 当前包含 lint、lint:quality:check、format:check、typecheck、test、build。新增测试按实际路径定向运行；不得删减检查。
- 现有 `pnpm --filter @gis-kit/thematic benchmark` 对应 `node test/performance.mjs`，先检查支持参数及数据规模；追加本轮浏览器端到端测量，不用 Node benchmark 代替。
- 新增 opt-in benchmark 的真实命令及环境变量由实施代码确定并写入报告；确保 Windows PowerShell 和常见 shell 均有可执行说明，不预设未实现的脚本。
- 从实际 examples package.json 确定生产 build/preview 命令，测试 basic-vue 生产页面、Worker 产物、工作区恢复和地图交互。没有可用浏览器时保留证据缺口，不伪造通过。

### 7.2 独立复审重点

1. 防抖是否只延迟 `setItem` 而没有真正延迟 capture；是否错误地把 Snapshot 自身的签名计算算成 Workspace 序列化收益。
2. 新 dirty/flush 机制是否在未到 250ms 的销毁、异步 busy、导入失败、配额异常、重复 dispose 等情况下回归。
3. Worker 是否真正生产构建可加载、是否仍在主线程执行全量算法、是否复制完整 GeoJSON、是否泄漏 Worker、是否存在旧结果覆盖新草稿。
4. 同步/Worker 是否共享算法配置，数字字符串、缺失、非法值、分位数、图例 ID、版本冲突等语义是否一致。
5. Snapshot 测量是否触发真实投影，而非仅测 cached `snapshot()` getter；是否区分 RAF 合并、引擎渲染和序列化；是否未经批准修改 Core 刷新机制。
6. 是否有无关重构、依赖升级、质量门禁放宽、旧测试删除或虚构性能数据。

## 8. 最终交付与停止条件

交付报告必须明确三个决策：

```text
Workspace：implemented / partial / blocked
  capture 次数、主线程开销、关闭及失败保护
Thematic Worker：adopted / not-adopted / blocked
  提取、传输、计算、总耗时、交互响应、正确性与生产验证
Snapshot：keep-current / follow-up-needed / blocked
  10/100/500 图层数据、瓶颈归因、后续建议
```

同时附改动文件清单、定向测试与全仓实际结果、浏览器/环境限制、已知剩余风险和后续优化范围。所有适用 AC 和 G1–G7 通过才标记 completed。

**停止条件**：Workspace 完整防抖通过行为与性能验证；Thematic Worker 有明确且有证据的采用/不采用决策；Snapshot 已得到可复现基准和是否值得另立专项的结论。本轮不以重写 Snapshot、建设通用 Worker 框架或全部性能指标达到某个绝对数字作为强制完成条件。

完成后不要自行开始 Phase 2。下一阶段建议另立规则网格聚合任务（`@gis-kit/spatial-analysis` / GridWebGLLayer），本文件不包含该阶段的实现授权。
