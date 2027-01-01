# 时序属性与轨迹播放进度

## T0 基线与测试场景（2027-01-01，已完成）

分支 `main`，起点 `785ea0a76e956b955aa3260175049aecd7252c58`。Windows、Node v24.21.0、pnpm 12.14.0、Vitest 5.1.0。沿用已安装依赖。原有 52 个工作流文件删除及未跟踪的设计文档均未纳入本次提交。

### 本阶段变更

- [样例](examples/basic-vue/src/temporal-scene.json) 采用顶层 `data`，保留站点、车辆、合成轨迹三层及稀疏输入。
- [OL 测试](packages/adapter-ol/test/playback-track.test.ts) 固化第 2.1 节七行预期值和第 2.2 节同表双层场景。测试中复制车辆层，仅更换图层 ID 并移除 `position`。
- [任务清单](tasks.md) 记录已确认的类型兼容方案及 T0 状态。本阶段未修改生产代码、依赖、空间分析或 UI。

### 验证记录

| 执行项 | 实际结果 |
| --- | --- |
| 添加测试前执行 `pnpm exec vitest run --reporter=dot` | 90 个文件通过，543 项通过，3 项跳过，0 项失败。已有 Ajv strictTypes 警告。 |
| `pnpm --filter @gis-kit/adapter-ol typecheck` | 通过，项目引用包含 Core。 |
| `pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过。 |
| `pnpm exec eslint packages/adapter-ol/test/playback-track.test.ts --max-warnings 0` | 通过，0 警告。 |
| `pnpm exec prettier --check examples/basic-vue/src/temporal-scene.json packages/adapter-ol/test/playback-track.test.ts` | 两个文件均通过。 |
| 首次执行 `pnpm exec vitest run packages/adapter-ol/test/playback-track.test.ts` | 2 项通过，2 项按预期失败，具体原因见下文。 |
| 补充七行复算及条件跳过后执行同一命令并加 `--reporter=verbose` | 3 项通过，2 项条件跳过，0 项失败。 |
| `git diff --check` 和 `git diff --cached --check` | 通过。 |

七行预期值由输入端点、状态行和图例独立复算。5000 ms 时 S1 为 -102、红色，V1 经度 108.95、速度 20、状态 moving，T1 经度 108.95。回到 0 ms 时 S1 为 -85、绿色，V1 经度 108.94、速度 10，T1 尚无位置。实际 OL 已验证双层 Feature 相互独立，固定层经度 108.93，移除车辆层后原表仍 ready，固定层 Feature 身份保持不变。

### 未通过的播放行为与后续入口

- 完整场景在 `normalizeGeoJSONConfig` 抛出 `CONFIG_INVALID`，路径 `source.type`，当前 `trace-only` 缺少基础源。仅对该明确错误条件跳过。T5 移除该分支并验证实际七帧、颜色、无几何时不可选及回拖。
- 双层场景初始化成功，首次定位因缺少 `app.time.seek` 失败。仅在应用没有 `time` 成员时跳过。T3 接入时钟后移除临时类型守卫，T5 完成位置与属性同时采样、移除后继续播放的验收。
- 七行复算不代表 SDK 已播放，真实浏览器像素及性能验证留在 T7。

下一阶段为 T1。确认后从 Core 配置类型、递归校验、Schema 及 A01–A02 开始，复用本阶段样例，保持现有 GeoJSON 来源保证。

## T1 配置契约与校验（2027-01-01，已完成）

起点为 T0 提交 `46d6859`。本阶段只处理配置及引用校验，未添加时钟、算法、OL 采样或 UI。

### 本阶段变更

- [Core 类型](packages/core/src/types/time.ts) 公开 `TimeConfig`、`LayerTimeAxis` 及关联类型。沿用 `data` 与 `app.data`，位置由 `position` 启用，并允许同时配置属性。
- [OL 配置](packages/adapter-ol/src/layers/ol-layer-config.ts) 新增 `TemporalGeoJSONLayerConfig`，保留旧 GeoJSON、OL 联合类型的必填空间源。无基础源要求位置和字符串关联键，栅格配置排除时序字段。
- [Schema](schemas/gis-app-config.schema.json) 和 [运行时校验](packages/core/src/config/time-config.ts) 覆盖封闭字段、位置依赖、数组去重和递归图层。字段冲突、保留键、引用存在性和时间先后由运行时检查。显式范围的毫秒跨度若超出安全整数，在配置阶段即拒绝。
- 初始化加载前检查声明，动态添加时在工厂调用前核对实例是否 ready。禁止通过 `LayerUpdate` 或 `options.timeAxis` 修改关联规则。无效更新不改版本及显隐状态。
- [配置测试](packages/core/test/config-schema.test.ts) 与 [类型兼容测试](packages/adapter-ol/test/playback-config.test.ts) 覆盖 A01–A02。用 Core 测试替身验证动态引用、同一数据实例复用和移除后的失效引用。真实 OL 绑定留给 T4–T5。

### 验证记录

| 执行项 | 实际结果 |
| --- | --- |
| `pnpm --filter @gis-kit/adapter-ol typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过，覆盖 Core 项目引用、OL 及测试类型断言。 |
| `pnpm exec eslint` 对本阶段 14 个 TypeScript 文件使用 `--max-warnings 0` | 通过，0 警告。 |
| `pnpm exec prettier --check` 对以上文件和 Schema | 15 个文件全部通过。 |
| `pnpm lint:quality:check` | 通过，全仓严格规则报告 264 个错误、59 个警告，未超过既有基线，未调整基线。 |
| `pnpm exec vitest run packages/core/test/config-schema.test.ts --reporter=dot` | 52 项全部通过。 |
| `pnpm exec vitest run packages/core/test packages/adapter-ol/test --reporter=dot` | 35 个文件通过，247 项通过，5 项跳过，0 项失败。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

### 未解决问题与下一阶段

5 项跳过包括 3 个需显式开启的既有专题性能用例和 2 个 T0 播放用例。配置解析已覆盖无基础源的合成点，但当前 OL 工厂仍要求 inline 或 URL，且尚无 `app.time.seek`。T3 接入时钟，T4–T5 处理真实数据绑定及轨迹。

下一阶段 T2 从独立的 `@gis-kit/temporal-core` 包及 A03–A05 开始。复用 T0 样例，验证分列索引、随机采样与游标的一致性，包含稀疏记录、显式清空和最近邻过期后恢复。

## T2 时序核心算法（2027-01-01，已完成）

起点为 T1 提交 `f3f295d`。本阶段限于算法包、工作区接线及相关测试。未改 Core 生产代码、OL 工厂、空间分析或 UI。

### 本阶段变更

- 新增 [@gis-kit/temporal-core](packages/temporal-core/src/index.ts)，使用 ES2022、NodeNext、纯 TypeScript。接入根项目引用、Vitest、测试类型映射及 OL 工作区依赖，新增适配器类型断言。算法包无运行时依赖。
- [时间解析](packages/temporal-core/src/time.ts) 处理毫秒、秒和带时区的 ISO 时间。[编译](packages/temporal-core/src/compile.ts) 按严格类型的实体 ID 及字段分组，稳定合并重复样本，保留稀疏通道并统计输入、跳过和覆盖次数。仅含 null 的列需显式选择。自动发现时忽略嵌套值，显式选中此类值时报错。
- [随机采样](packages/temporal-core/src/sample.ts) 分开处理位置与属性，区分无覆盖、清空及有效值。支持最近邻、前值、精确命中、线性插值、过期和经度跨界。
- [游标](packages/temporal-core/src/cursor.ts) 按通道下一变化时刻维护最小堆，空闲帧只检查堆顶。prepare 不改已提交值，commit 推进，rollback 恢复读数及调度顺序。调用方应提交需要推进的候选，即使 changes 为空。
- [共享七行断言](examples/basic-vue/test/temporal-frames.ts) 由算法与 OL 测试共同读取，保留 T0 的预期值和跳过条件。

### 验证记录

| 执行项 | 实际结果 |
| --- | --- |
| `pnpm install --offline --ignore-scripts` | 成功，下载 0 个包，锁文件只增本地包及其链接。 |
| `pnpm --filter @gis-kit/temporal-core build`、新包及 adapter-ol 的 `typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 全部通过。 |
| 相关 TS 文件执行 `pnpm exec eslint` 并要求零警告，新包源码另用严格质量规则，相关文件执行 `pnpm exec prettier --check` | 全部通过。 |
| `pnpm lint:quality:check` | 通过。全仓严格规则仍为 264 个错误、59 个警告，与 T1 相同，未调整基线。 |
| `pnpm exec vitest run packages/temporal-core/test packages/adapter-ol/test/playback-config.test.ts packages/adapter-ol/test/playback-track.test.ts --reporter=verbose` | 5 个文件，36 项通过，2 项条件跳过，0 项失败。A03–A05 的 32 项全部通过。 |
| 在 adapter-ol 目录以 Node ESM 从包名导入构建产物 | 5000 ms 的经度 108.95、速度 20、状态 moving 正确，提交末帧再回滚并回拖到 0 ms 后速度为 10。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

固定种子测试按 previous、nearest、exact 各跑 500 个时刻，每次比较 6 个实体的位置、线性速度及离散状态。随机访问和游标结果均与直接扫描原始行的参考实现一致。初次游标测试中全空列未显式声明，已修正测试输入并单独覆盖自动发现排除全空列的行为。

### 未解决问题与下一阶段

剩余 2 项跳过仍为 T0 的真实 OL 播放用例。目标投影的纬度限制、空间关联诊断和跨层索引共享由后续绑定阶段处理。尚未测量浏览器帧率。

下一阶段 T3 按 A06–A08 接入应用时钟、可选播放端口、帧事务及生命周期，先使用假时钟和假句柄。保留旧接口兼容性，并验证工厂返回类型、链式调用和上下文中的时间服务。
