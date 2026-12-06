---
name: frontend-dev-workflow-v2-2
description: 前端新增功能、修复缺陷、UI、重构、性能优化、迁移和恢复任务时使用；先判定风险与规模，按 Fast/Standard/Full 执行最小充分设计、审查、编码、Preview、验证、记录和自主交付。仅分析、设计或审查时不自动编码。
---
# frontend-dev-workflow-v2-2

## 1. 启动（MUST）

1. 明确意图及授权：初始化、只读分析/设计/审查、新开发或恢复。只读不写业务代码，也不擅自创建记录。所有 Skill 路径相对 SKILL.md 所在目录；项目命令、Git、`.workflow/` 相对业务根。
2. 首次只读 `CONSTITUTION.md`、`workflow.config.json`、`core/workflow.md`；核对项目指令、根、实际 Git 状态及必要入口。若存在 `.workflow/config.json` 读取合法覆盖；按需定位 `.workflow/project-profile.md` 的相关段落。不要先加载所有门禁、记录协议或规范。
3. 新需求初步定级 Fast/Standard/Full（风险优先，默认 Standard）；不确定则升级。Fast 直接执行 core/workflow.md 的 Fast 路径；Standard/Full 创建 run 前读 tracking 并进入 Requirement。恢复按 recovery 先定位真实 run、路径及版本。仅在无法安全确定时询问。
4. 加载当前阶段/步骤所需文档和规则（见索引）；复用已读取且仍有效内容。不要为了初始化擅自安装依赖或修改项目配置。

## 2. 文档索引与加载时机

| 路径 | 职责与加载时机 |
|---|---|
| `CONSTITUTION.md` | 强制原则，启动 |
| `workflow.config.json` | 默认配置，启动 |
| `core/workflow.md` | 路由、Fast 执行步骤、模式与优先级，启动 |
| `core/quality-gates.md` | G1–G7 唯一条件，判定时读相应节；例外/证据通则适用 |
| `core/change-control.md` | Plan、变更及升档时 |
| `execution/autonomous.md` | Standard/Full Execute、重试、输出控制；Fast 用 core 快速协议 |
| `execution/tracking.md` | Standard/Full 创建 run、记录；按节查字段 |
| `execution/recovery.md` | 恢复、记录冲突、版本迁移；按路径选节 |
| `standards/` | 按设计/编码/验证/审查加载适用约束（下表） |
| `profiles/` | 仅实际适用技术栈 |
| `templates/` | 写对应产物前读取对应模板 |
| `tooling/` | ESLint/Prettier 接入与规则生效核对 |
| `adapters/` | 安装薄入口；README 面向人，不是运行前置 |
| `examples/` | 仅格式疑问时参考；模拟数据不是证据 |

| 阶段 | Phase 文件 | 产物/门禁（Standard/Full） |
|---|---|---|
| Requirement | `phases/01-requirement.md` | requirement.md / G1 |
| Design | `phases/02-design.md` | design.md / G2 |
| Plan | `phases/03-plan.md` | plan.md、tasks.json / G3 |
| Execute | `phases/04-execute.md` | results/ / 每任务 G4 |
| Verify | `phases/05-verify.md` | integration.md / G5 |
| Review | `phases/06-review.md` | integration.md / G6 |
| Deliver | `phases/07-deliver.md` | delivery.md / G7 |

| 规范 | 时机 |
|---|---|
| `standards/coding.md`、`standards/complexity.md` | 编码、审查 |
| `standards/architecture.md`、`standards/anti-patterns.md` | 方案取舍、设计、编码、审查 |
| `standards/testing.md`、`standards/review.md` | 计划、验证及相应审查 |
| `profiles/typescript.md`、`profiles/vue3.md`、`profiles/react.md`、`profiles/monorepo.md`、`profiles/gis.md` | 只读适用技术及任务相关段落 |

## 3. 最小充分上下文（MUST）

先定位符号、调用者、测试再展开相关代码；证据充分即停止扩大。当前只需任务、AC/D/TA/TC、依赖摘要、适用规则、代码与最近证据。不要反复加载仍有效的规范、完整历史、所有结果、全部源代码、README/CHANGELOG/示例；状态/证据采用引用，必要时展开。上下文压缩、版本变化或事实不确定时，重读当前关键规则与原始证据，不以摘要代替事实。命令输出成功摘要、失败聚焦诊断，原始必要日志按需留本地，保留真实退出码。独立审查不以省 Token 为由降级。

Full 在阶段切换时更新续跑摘要；大段输出或长历史累积时，可在可信检查点使用宿主支持的上下文压缩或接续能力。具体字段及浏览器、Diff 输出规则见 `execution/autonomous.md`。

## 4. 执行主循环

默认自主：需求合理性→最小充分设计及审查→计划覆盖与授权→实现/测试→Diff Preview→增量验证→Runtime Preview（适用）→Code Review→证据与检查点→下一任务→集成验证、最终审查与交付。Fast 合并判定、同一 Diff 可复用；Standard/Full 按七阶段执行，按 `execution/autonomous.md` 汇报。每个任务通过才解锁依赖；失败留证、分析新根因、有限修复，受影响证据重验。重大变更回退并重新批准。普通成功不等待「继续」。用户仅分析/设计到指定边界结束。

## 5. 记录及恢复（MUST）

实际开发在 `.workflow/runs/<run-id>/` 建立或恢复 run，先确定路径。Fast 仅 `run.md`（`templates/run.md`），必要日志附件按需；内含状态、需求、方案、验收、起点、验证、审查、失败历史及恢复动作。Standard/Full：

- `requirement.md` / `design.md` / `plan.md`：需求、方案、计划及批准；`tasks.json` 只定义任务、依赖和检查。
- `state.json`：唯一当前运行状态，引用证据与最近检查点，不嵌入详细快照；`execution.jsonl` 追加关键事件、阶段/起点证据或引用；`progress.md` 从状态派生。
- `results/<task-id>/attempt-NNN.json`：每轮真实检查、验收、审查和验证指纹；`result.md`：实际变更和引用；`integration.md` / `delivery.md`：最终验证与交付引用。
- 先证据、再状态与事件、后进度；不复制完整测试结果。详见 tracking；中断先按 recovery 核对代码与证据，不盲目重做。模板位于 `templates/`，按产物同名选取，事件用 event.jsonl、任务结果用 task-result.md、尝试用 attempt.json。

## 6. 暂停和完成

只有必要批准、关键歧义、越权、风险、工具/环境阻塞、记录故障、预算耗尽、用户停止或运行时限制才暂停；局部阻塞可继续安全独立任务。不得覆盖用户修改或未经授权提交、推送、发布、部署。Full 默认 G3 集中确认一次；独立审查不可用须获准替代。所有适用 G1–G7、必要 AC/检查、审查及记录均有效才 completed，否则如实 partial/blocked。无独立运行时，不承诺退出后自动唤醒。
