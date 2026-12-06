# Phase 1 性能收尾设计

D-001/002：沿用已批准任务书的三场景矩阵。生产 Vite 夹具注入采样仅用于 opt-in；使用本地合成数据，原始样本、带宽及帧耗时分开。先冻结业务修改前数据。

D-003/004：使用现有 workspace 状态订阅，维护 dirty 代次并将 capture、最终 stringify、setItem 同置 trailing timer。只捕获已提交值。关闭前同步通知仅在现有项目无合法挂钩且经审批时接入；busy 失败保留旧档。保留候选挂载、立即导出、引用策略和 map-only 语义。

D-005/006：用相同生产 SDK 与配置执行实际 Worker；采样主线程提取、计算、传输、转换与响应。结果达标才扩大为 UI 接入，保留 stable 同步路径直至决定。

D-007：用 Core 真实性能测量和真实 OL 视图独立归因，不改刷新算法。

D-008/009：使用现有门禁、针对性浏览器旅程和独立最终审查。已有的项目基线 ESLint 失败由实际结果单独记录。

自审记录：同步 baseline 创建保留，序列化为最终文本口径。预览分离 core 与 UI，RAF 间隔需与真实投影开销对照；性能不设墙钟 CI 断言。

关闭路径核对：`GISAppImpl.dispose` 先创建并保存唯一 promise，然后请求 shutdown 并中止未完成工作；插件资源域与 UI 销毁均晚于 shutdown。`exportScene()` 只接受 ready/mounted/unmounted，并沿 `layers.exportConfig` 拒绝 busy 写入。复用 `EventService` 增加一次同步 `app:before-dispose`，位于 promise 保存之后、请求 shutdown 之前。只读监听可读当前已提交状态，`EventService` 已隔离监听者错误。重入复用同一 promise，Workspace 清 timer 后 flush，失败报告并保留旧档。不扩大既有导出时段。任务书 §3.3 已明确批准这一最小非破坏性方案。

独立审查 `design_review` 第 1 轮发现先订阅的观察者可以在 Workspace 收到最后一次通知前触发 `dispose()`。方案修订为先用相同条件处理最新快照，再同步 flush，忽略同版或过期状态。捕获期间 guard 防止错误事件导致同步重入。采用 scope 管理的事件订阅。两种模式均加入观察者提前关闭的测试。`initial-config-only` 可读已提交快照，`runtime-scene` 遇到 busy 保留旧档；下一次有效相关提交触发重试。程序化 OL 视图与实际指针输入分别报告。

## W04 审查修订

`g6_independent` 复现了仅平移地图和创建临时绘图组就保存场景的问题。用户明确批准在 `types/layer.ts` 为已有实例标记声明可选的只读 `transient`。Workspace 仅在 layers 分支改变时计算可持久化图层变化，排除临时节点及其后代。无需改变图层实例实现、导出算法、AppState 及 Adapter。比较业务图层的版本、实例、拓扑、渲染顺序、状态及保存所需的 opacity，不序列化整个场景。覆盖两种模式、临时父节点下新增子节点、真正可恢复变更，以及关闭前判定。
