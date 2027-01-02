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

## T3 时钟、图层调度与生命周期（2027-01-02，已完成）

起点为 T2 提交 `d9b13e6`。本阶段接入 Core，使用测试句柄验证帧事务。未修改 OL 生产代码、空间分析子包或 UI。

### 本阶段变更

- [公开类型](packages/core/src/types/time.ts) 新增时间服务、只读状态、可选播放端口与可回滚帧变更。旧 `GISApp`、`AppContext` 的 `time` 成员可选。工厂及链式 `use()` 返回的 `GISAppWithTime` 和 `AppContextWithTime` 保证同一个时间服务可用。
- [时间服务](packages/core/src/temporal/time-service.ts) 和 [时钟](packages/core/src/temporal/playback-clock.ts) 支持启停、同步定位、变速、循环、自动播放及冻结快照订阅。每应用至多保留一个 rAF，卸载暂停，关闭时同步取消调度并使旧回调失效。无浏览器调度器时可手动定位。
- [帧调度](packages/core/src/temporal/frame-dispatch.ts) 只使用已发布的活动句柄。隐藏层参与范围计算，恢复可见时强制同步。首帧在 ready 前提交。写入失败时逆序回滚已尝试项，回滚失败的绑定停用至重建。普通帧不增加图层版本或应用快照修订号。
- [图层创建](packages/core/src/layers/layer-creation.ts) 对声明 `timeAxis` 却没有播放端口的句柄报 `CONFIG_INVALID / time-bind` 并清理资源。原时间过滤能力保留。配置测试替身已补端口，OL 测试改用正式 `app.time.seek`，普通数据所有权和时序双层断言分别验证。

### 验证记录

| 执行项 | 实际结果 |
| --- | --- |
| `pnpm --filter @gis-kit/gis-core build`、`pnpm --filter @gis-kit/adapter-ol typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 全部通过，包含工厂、插件及旧接口兼容性断言。 |
| 变更的 TS 文件运行 `pnpm exec eslint` 并要求零警告、`pnpm exec prettier --check` | 通过。 |
| `pnpm lint:quality:check` | 通过。全仓严格规则仍报告 264 个错误和 59 个警告，未调整既有基线。 |
| `pnpm exec vitest run packages/core/test packages/adapter-ol/test packages/temporal-core/test --reporter=dot` | 40 个测试文件，297 项通过，5 项跳过，0 项失败。新增 A06–A08 共 18 项全部通过。 |
| Node ESM 直接导入 Core 构建产物 | 应用与上下文共用时钟。无 rAF 时定位 5000 ms、变速、停止及退订成功，快照身份不变。无调度器启动播放、销毁后定位均按契约拒绝。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

[时钟用例](packages/core/test/time-service.test.ts) 验证 2 倍速推进 250 ms 到 500、切换 4 倍速再推进 250 ms 到 1500，以及端点、越界回绕、暂停、卸载、观察者重入和销毁。[图层用例](packages/core/test/playback-layers.test.ts) 覆盖部分写入异常、准备失败、清理错误、范围变化失败后恢复、同 ID 重建及初始化失败回收。

### 未解决问题与下一阶段

5 项跳过包括 3 个既有专题性能用例和 2 个 OL 播放用例。时钟已经可用，当前 OL 工厂尚未提供播放端口，合成点也仍需要放宽基础源规则。两条 OL 用例只对各自已知的失败条件跳过。真实几何、样式、像素和性能尚未验证。

下一阶段 T4 从 A09 和 A12 的引用保护、工具禁写部分开始。先接入固定几何的 GeoJSON 属性播放，以站点红绿灰、回拖、筛选及属性帧坐标零写入为验收入口。

## T4 固定几何的属性播放（2027-01-02，已完成）

分支 `main`，起点 `0cf00db`。完成 A09 及 A12 的引用保护和工具禁写部分。

### 本阶段变更

- OL 绑定支持 inline、URL 和空间 ref，使用 `app.data` 的时序表。创建 VectorSource 前校验固定点线面及 Multi 几何、关联键和重复要素 ID，保留错误行号及字段。
- 对未声明 `position` 的图层，按实体和字段静默写入工作 Feature。回拖时区分原值、缺少字段和显式 null。帧失败恢复属性、游标与统计缓存，源数据、配置和图层版本保持不变。
- 静态基线用于时间维度及时间过滤。专题样式、图例过滤、搜索、点击和全源字段统计读取当前属性。提交成功后复核选择，仅在失效时清除。
- 新增可选 `DataSet.retain()`。租用期间拒绝移除和销毁，整批清空先预检。图层销毁或绑定失败时释放引用，私有源随后回收。播放层不提供绘制和测量写入目标。

### 验证记录

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @gis-kit/adapter-ol typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过。测试拾取回调先确认几何为 Point，修复了初次检查的类型错误。 |
| 14 个变更 TS 文件的 ESLint（零警告）及 Prettier | 通过。 |
| `pnpm lint:quality:check` | 通过。全仓严格规则报告 263 个错误、58 个警告，均比 T3 少 1，未调整基线。 |
| `pnpm exec vitest run packages/core/test packages/adapter-ol/test packages/temporal-core/test --reporter=dot` | 41 个文件，308 项通过，5 项跳过，0 项失败。含新增 OL 用例 11 项。 |
| 随后补充租用计数用例，单跑 `packages/core/test/data-interaction-events.test.ts` | 9 项通过。重复释放不会影响其他持有者，租用期间仍允许更新。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

[属性播放用例](packages/adapter-ol/test/playback-attributes.test.ts) 在 jsdom 中使用真实 OL Feature 与样式函数，按七个时刻验证站点绿、绿、红、红、灰、灰、绿。坐标及几何写入为零，相同值无显式重绘，变化时每层重绘一次。模拟像素命中验证重新点击、过滤交集和历史快照，另覆盖双层失败回滚、共享和私有源释放及错误诊断。

### 未解决问题与下一阶段

5 项跳过为 3 项既有专题性能测试和 2 项依赖轨迹的 OL 用例。当前播放绑定使用创建时的数据，调用 `DataSet.update()` 尚不会重建播放绑定。整表替换、跨层共享索引和导出留到 T6，浏览器真实像素拾取及性能验证留到 T7。

下一阶段 T5 从 A10 的现有点与无基础源合成点开始，验证位置与属性独立采样、投影转换、同表双层、旧位置与待选候选失效及高亮跟随。

## T5 轨迹与混合播放（2027-01-02，已完成）

分支 `main`，起点 `f391f8c`。完成 A10，移除两个轨迹用例的临时跳过条件。

### 本阶段变更

- 仅声明 `timeAxis.position` 时启用轨迹。支持已有二维 Point 和无基础源的合成点，沿用原关联键与属性，合成层不创建私有数据源。OL 将 ID 转成字符串索引，为避免数字与字符串等冲突，合成点对规范数字字符串、以 `s:` 开头和对象原型同名的字符串 ID 加 `s:` 前缀，业务关联字段保留原值及类型。
- 在输入坐标系内独立采样位置和属性，再投影到建层时的视图。校验二维基线、目标墨卡托纬度及投影结果。复用已有 Point，坐标相同不写入，回拖区分初始坐标、显式清空和过期。位置写入由 OL 维护空间索引，保留静态时间维度缓存。
- 几何与属性进入同一帧事务。提交后同步已选点高亮并使移动前的待选候选失效，保留选择快照。无位置时排除样式、搜索和选择。失败时恢复原 Point、坐标、属性和游标，避免发出临时选择事件。

### 验证记录

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @gis-kit/adapter-ol typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过。扩展用例改用已有的 `app.layers.getDataLocation(id)` 后通过类型及行为检查。 |
| 10 个变更 TS 文件的 ESLint（零警告）及 Prettier | 通过。 |
| `pnpm lint:quality:check` | 通过。全仓严格规则仍报告 263 个错误、58 个警告，与 T4 一致，未调整基线。 |
| `pnpm exec vitest run packages/adapter-ol/test/playback-track.test.ts --reporter=dot` | 14 项全部通过，含 2 项恢复执行和 9 项新增。 |
| `pnpm exec vitest run packages/core/test packages/adapter-ol/test packages/temporal-core/test --reporter=dot` | 41 个文件，320 项通过，3 项既有专题性能测试跳过，0 项失败。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

[轨迹用例](packages/adapter-ol/test/playback-track.test.ts) 覆盖七帧及回拖。5000 ms 时同表两层速度均为 20，轨迹层经度 108.95，纯属性层保持 108.93。另验证 3857 与 4326 双向投影、位置取前值同时速度插值、无坐标及过期、重名 ID、位置变化前后的空间索引命中、选中跟随和跨层故障回滚。

### 未解决问题与下一阶段

本阶段使用 jsdom 和真实 OL 要素、空间索引及高亮图层，多选测试模拟像素拾取回调。真实浏览器像素及性能验证留至 T7。播放层仍按创建时的数据采样，尚不响应整表替换。

下一阶段 T6 从 A11–A13 开始，处理时序表与空间源替换、跨层回滚、按实例与版本复用索引、引用清理，以及场景导出和重新加载。

## T6 数据替换、共享索引及场景导出（2027-01-02，已完成）

分支 `main`，起点 `fb02afd`。完成 A11–A13，沿用 T3 的时钟范围重算、错误报告及重试机制。

### 本阶段变更

- 每个时序 DataSet 使用一个更新参与者。按实例及编译所需的字段映射、时间格式、位置投影和数值校验条件复用只读索引，游标与工作 Feature 独立。同一数组再次更新仍生成新版本，提交前失败的索引不会复用。最后一层退出后解除参与者与引用。
- 时序表替换从已提交时刻重新采样，撤销新表中消失的覆盖，合成点按实体保留、增删。私有和共享空间源替换从新要素重建静态基线，重新校验时间过滤。失败时逆序恢复已尝试图层的要素、属性、几何、过滤与游标。成功后每个关联图层只增加一次版本。
- 图层导出保留 `timeAxis`，只在时序源和受支持的空间源位置接受精确的 `{type:'ref',key}`。场景导出递归收集持久化层使用的引用。默认策略沿用声明，运行时未声明的引用提示使用 `inline-live`。实时内联策略导出最新基础数据，保留空间引用，合成点不生成空间源。
- 场景记录有效时刻、倍速、循环及显式范围，关闭自动播放。自动范围交由新应用推导，空范围不写空时刻。普通场景不增加时间配置。

### 验证记录

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @gis-kit/adapter-ol typecheck`、`pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过。非法引用测试使用显式 JSON 类型，避免混合对象数组被推断出可选的 undefined 字段。 |
| 13 个变更 TS 文件的 ESLint（零警告）及 Prettier | 通过。 |
| `pnpm lint:quality:check` | 通过。全仓严格规则报告 263 个错误、58 个警告，与 T5 一致，未调整基线。 |
| `pnpm exec vitest run packages/core/test/scene-export.test.ts packages/adapter-ol/test/playback-data.test.ts --reporter=dot` | 2 个文件，19 项全部通过。新增 OL 13 项、核心导出 3 项。 |
| `pnpm exec vitest run packages/core/test packages/adapter-ol/test packages/temporal-core/test --reporter=dot` | 42 个文件，336 项通过，3 项既有专题性能测试跳过，0 项失败。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

[数据替换用例](packages/adapter-ol/test/playback-data.test.ts) 覆盖准备失败、部分写入、后置提交失败、范围夹紧故障重试、空表恢复、组创建失败及 URL 取消。验证夹紧帧失败时保留已提交的数据、暂停并上报，下一次 seek 恢复且版本不再增加。两种导出策略均经 JSON 往返并用新应用在 5000、0、10000 ms 比对属性和位置。[核心导出用例](packages/core/test/scene-export.test.ts) 覆盖精确引用、凭据拦截、URL 解析、冻结快照与缺失数据。

### 未解决问题与下一阶段

T6 未发现阻塞问题。两个不同 DataSet 的 update 各自原子，不提供跨两次调用的联合事务。真实浏览器像素拾取、帧耗时及性能规模仍待 T7 实测。

下一阶段 T7 从 A14 的无播放控件示例、浏览器行为验证和性能场景开始，补充使用说明与未来 UI 备注，最后执行一次 `pnpm check`。

## T7 无控件示例、浏览器验收与性能回归（2027-01-02，已完成）

分支 `main`，起点 `aa6aaa3`。A14 和专项工作量约束通过。根检查未全绿，具体原因见下方。

### 本阶段变更

- [示例入口](examples/basic-vue/src/temporal-main.ts) 使用 T0 的三层场景和 `app.map.setTarget`，提供控制台调试对象。Vite 多页构建同时生成原首页及 [temporal.html](examples/basic-vue/temporal.html)。没有新增播放 UI、SDK 计时钩子或固定跳帧策略。
- [浏览器测试](examples/basic-vue/test/temporal-browser.mjs) 按七个时刻等待渲染完成，测量真实像素及新旧位置命中，并验证鼠标点击、倍速、暂停、循环、停止、销毁和重建。截图及大样本原始记录保存在本地忽略目录。
- 新增固定种子数据生成器、浏览器性能入口和测试专用计数器。README 链接到[使用说明](doc/temporal-playback.md)，其中记录数据约定、导出、使用限制及后续 UI 备注。完整命令与分位数见[验收报告](examples/basic-vue/performance/temporal-results.md)。

### 验证记录

| 检查 | 结果 |
| --- | --- |
| `pnpm --filter @gis-kit/example-basic-vue typecheck`、变更文件 ESLint 和 Prettier | 通过。示例说明中的 JSON 也通过 `parseGISAppConfig`。 |
| `pnpm --filter @gis-kit/example-basic-vue dev --port 5173 --strictPort`，另运行 `node examples/basic-vue/test/temporal-browser.mjs http://127.0.0.1:5173/temporal.html --dpr 1` 和 `--dpr 2` | 两轮均通过。0、5000、10000 ms 的站点像素依次为 #198754、#D64545、#94A3B8，车辆经度为 108.94、108.95、108.96，速度为 10、20、30。回到 0 时合成点无几何，原位置无法命中。无未捕获异常。 |
| `node examples/basic-vue/performance/temporal-run.mjs --quick --cases 1,attributes,stress` 及默认完整命令 | 短测通过。正式 2 种 DPR × 5 组 × 3 轮共 30 条记录，数据请求和索引编译每组每轮各一次。 |
| `pnpm check` | 执行一次，首步全仓 ESLint 失败。继续分别执行后续各项，未调整规则。 |
| `pnpm lint:quality:check`、`pnpm format:check` | 严格质量基线通过，仍为 263 个错误和 58 个警告。格式检查报告 3 个既有文件。 |
| `pnpm typecheck`、`pnpm test`、`pnpm build` | 全部通过。99 个测试文件，683 项通过，3 项既有专题性能测试跳过，0 项失败。生产预览端口 4173 下重跑 A14（DPR 1）通过。 |
| `node examples/basic-vue/test/grid-browser.mjs` | 原脚本在第 88 行找不到旧的 fillColor 输入框。仅在本地临时副本中改用现有颜色选择器及 HEX 输入，复核原有网格、拾取、工作区及 Worker 断言通过，5,052 个样本、422 个网格。原脚本及 UI 保持不变。 |
| `git diff --check`、`git diff --cached --check` | 通过。 |

### 性能结论与未解决问题

Chrome 159，1280×720，DPR 1 和 2。1,000 辆车 × 100 个位置样本，另有 20,000 行状态，1×、10×、60× 的采样加提交 P95 三轮中位数为 6.2–6.9 ms。10,000 个固定点 × 50 个时刻，同一区间 100 次定位无重绘和写入，换色时每层最多一次显式重绘，但边界帧采样加提交 P95 为 27.9–29.3 ms，OL 绘制 P95 为 77.7–84.1 ms。不能据此承诺稳定 60 Hz。共享源压力场景每轮 500 次定位、20 次增删，全部回到资源计数基线。

全仓 ESLint 报告 `packages/ui-vue/vue-color-picker/src/components/ColorPicker/ColorPicker.vue:55` 的 color 重名。Prettier 报告同一子目录的 `index.html`、`src/App.vue` 和该组件。核对上述子目录与审查基线 `785ea0a7` 无差异，未更改这些文件或检查规则。本期任务至此停止。
