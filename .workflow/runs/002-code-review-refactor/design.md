# 技术设计 · revision 1

采用审查报告第 3–8 节的目标与验收，以本文件固定兼容策略及事务边界。当前公开调用方通过 Runtime 注册图层，仓库内唯一直接调用 definition.create 的入口在 LayerCreation；defineLayerType 包装器也需要透传上下文。生产改动从 P0 回归用例开始。

| 设计 | 验收 | 实施约束和验证 |
| --- | --- | --- |
| D-C01 | AC-C01 | 复用 LayerCreation、ID 预留、暂存树和 ResourceScope。关闭请求立即 abort，生命周期操作仍入现有队列。官方工厂接入有 signal 与临时资源作用域的创建上下文，GeoJSON/WMTS 透传到 DataService，Sector 保留原超时并在取消时释放未移交资源。每个工厂独立拥有临时资源，Handle 返回后移交。待创建的 Group 子节点按整次原子 addition 取消；父 Group 删除和 clear 取消后代任务，ID 预留到真实清理结束。非合作工厂等待结束并清理迟到 Handle。以延迟、重复 dispose、挂载故障、ID 重用、Worker staging 验证。 |
| D-C03 | AC-C03 | 使用引擎 apply / 领域 commit / 投影和通知的明确边界，统一普通更新、发布/移除、Group 操作。已发布树不能因投影异常被错误回滚。已提交后投影一次受控重试，持续失败保留最后快照、报诊断、跳过无法对应 revision 的事件；下一次健康刷新恢复。批处理内部禁止生成或缓存中间投影；操作和刷新同时失败保留初始失败。以一次性及持续 getMetadata/resolveLegend 异常和观察者注入验证。 |
| D-C02 | AC-C02 | 保留同步 update、旧 validate/subscribe；添加明确的关键消费者准备/应用/逆序补偿契约。保留 VectorSource 身份，仅解析一次；写入失败包括失败消费者本身补偿。暂存 filter/选择/版本的变动，成功后提交并发布。对同一 DataSet 拒绝重入，验证与异步样式写入的交错；原生 OL 回调可能看到底层写入，Runtime 快照保持一致。记录 10 万级解析次数、耗时和可测内存。 |
| D-C06-U01 | AC-C06、AC-U01 | 可选 StyleDescriptor 仅声明既有通用符号及可编辑字段，旧插件走通用 metadata fallback。通用 UI 去除具体 type 分支，提交完整 style 时保留草稿未编辑的已配置属性。验证正式 GeoJSON/Sector、空源、换源和未知 type。 |
| D-C04 | AC-C04 | 从 LayerInstance 提取纯图例/更新计划，保持其唯一状态所有权及原队列，固定 legacy/active/default 等边界。 |
| D-U02 | AC-U02 | 复用编辑会话和 LegendEditor，集中一个 draft；仅抽取有独立职责的逻辑与受控组件。保存一次、取消/失败保留草稿语义，验收焦点、版本与同 ID 替换。 |
| D-A02 | AC-A02 | 引入可选 valueTypes，保留确定性 legacy type，混合类型不自动提供 interval。按已接受标量扫描，保留类型和重复原始观测。有实际用例才保存统计计数。 |
| D-U04 | AC-U04 | UI 建一次图层索引，聚合/搜索全量候选，分页限制 DOM；保留原对象和 typed ID，保持 overlay 和键盘契约。对 100/1,000/10,000 候选做同环境对比。 |
| D-C05 | AC-C05 | Core 导出当前已提交、可重建的图层配置树，保留 ownVisible、顺序和含 Group 操作在内的实际 opacity；跳过空组。与 AppState 高频投影分离。默认引用策略保留 URL 与原始声明；当前数据快照显式请求，能力不足时返回可解释错误，保护相对 URL 解析及敏感配置。 |
| D-U03 | AC-U03 | 由 Core 为每个已发布实例保留创建时有效外观，UI 通过现有带版本的 update 重置；编辑取消仍回到打开时状态。 |
| D-U05 | AC-U05 | 既有 initial-config-only 模式继续默认，runtime-scene 作为显式选项，自动保存也沿用该选择。导入预检并在失败时保留当前工作区/上一存档；不迁移示例专用 Sector 规则到 Core。 |
| D-A03 | AC-A03 | 先用共享匹配案例明确 noData、invalid、unmatched、类型和端点，再按证据复用实现。保持 Sector 频点归一化、原生边界及无新依赖方向。 |
| D-D01 | AC-D01 | 每阶段同步 README、实际 API、配置和示例；新增 API 在实际落地后文档化。 |

## G2 独立审查

独立审查 Agent g2_review 核对了 LayerCreation、AppState、DataSet、GeoJSON 及 UI/Workspace。结论为现有架构可承载。已纳入以下必要调整：

- C01 区分关闭意图与排队清理，明确原子子树取消、作用域移交和迟到 Handle；保留旧两参工厂兼容。新创建上下文分派不能由 Typed wrapper 丢弃。
- C03 跨过 tree.publish 即进入提交后语义。当前 AppState 在 batch 中仍构造并缓存中间投影，修复必须同时约束缓存和通知；提交后的选择协调与快照诊断应一并验证。
- C02 保持 VectorSource 身份，失败 effect 也需补偿，选择失效、时间和版本才能在成功路径对外统一可见。
- Phase 2/3 保留旧样式属性、旧 workspace 默认和 Core 纯依赖边界；增加 mixed 字段 interval 防护、Group 透明度导出、相对 URL 策略及数据不可导出的诊断。

新契约及行为变更在 G3 一次确认。创建上下文采用向后兼容分派：旧定义和旧直接调用继续可用，新工厂路径由 Runtime 保证传入上下文；如评审发现必须改变已公开的旧调用契约，需先走变更控制。本轮不引入新外部依赖，Phase 4 仅记录触发条件。

## D-BASE · 可复核起点

AC-BASE 对应基准、全仓门禁和三项故障注入。T00-01/02/03 证据见 baseline.md 与 results/。局部故障注入 fixture 在 run 的 dist 下，避免污染业务测试发现。
C01 的关闭请求同时通知 DataService.abortPending，await 后检查关闭意图，避免启动下一阶段或产生 ready。只禁止新的公开写入，保留内部 dispose/remove/clear 与适配器的所有权清理。
