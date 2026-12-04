# 执行记录与持久化协议

每 run 独立目录 `.workflow/runs/<run-id>/`（英文 slug，唯一，不覆盖其他 run）。路径均相对业务项目根。仅一个 Agent 写同一 run；检测到并发写入先停止并协调，不设计复杂锁服务。

```text
.workflow/runs/001-feature/
├── requirement.md
├── design.md
├── plan.md
├── tasks.json
├── state.json
├── execution.jsonl
├── progress.md
├── results/
│   └── T-001/
│       ├── result.md
│       ├── attempt-001.json
│       └── attempt-002.json
├── integration.md
└── delivery.md
```

按阶段创建文件，Small 可合并设计计划文本，但 state 的门禁引用必须准确。tasks.json 只保存计划定义、版本、AC/依赖/检查，不保存运行状态；state.json 是运行状态唯一事实来源，包含 phase、run status、gates、tasks（按 ID）、批准、基准和 checkpoint。progress.md 仅从 state + tasks 计算，不能作为恢复依据。execution.jsonl 追加事件，不重复保存代码；results 内 attempt 证据不可覆盖，result.md 可更新但引用全部尝试。集成/最终审查统一写 integration.md，保留轮次。决策记录在对应 design/plan 或 result.md，无需新文件。

## 起点与证据

记录 Git branch、HEAD、实际 staged/unstaged/untracked 文件和必要指纹，明确用户已有变更。每 task 在实现前保存相关文件起点和批准路径。验收证据必须绑定实际被验证的代码/配置、命令范围、revision；推荐对相关源、测试、配置文件计算 SHA-256（相对路径+内容，包括新增/删除），并记录清单，不能只以 HEAD 或 diff stat 判定未变。无 Git 或不能取得完整指纹时记录限制、保存相关文件清单和重新验证策略；不确定即重验。

## 一次可信提交顺序

1. 追加 STARTED 事件，更新 state 中间状态与 nextAction；保存任务起点。
2. 写 attempt-NNN.json（成功/失败均保存）与 result.md；事件 EVIDENCE_SAVED 指向实际路径。
3. 核对证据、依赖、验收和门禁；更新 state（checkpointSeq 增加，任务状态、证据引用、版本和 nextAction）。有条件时先写临时文件，再安全替换；不删除上次可信记录。
4. 追加 CHECKPOINT_COMMITTED 事件，带同一 checkpointSeq、任务、证据引用。若中断于步骤 3/4，恢复时核对并补记 RECOVERY 事件，不重复编码。
5. 重新计算 progress.md，输出摘要。

这是一套 Agent 文件写入协议，不提供数据库级事务或自动原子保证。每次写后重新读取关键 JSON 核对可解析及一致性；失败时保留证据，停止相关任务。不能跨越未确认检查点。

## 事件字段

每行单独 JSON：`seq`（连续递增整数）、`timestamp`（ISO 8601）、`runId`、`event`、`phase`、`taskId`（可空）、`attempt`（可空）、`checkpointSeq`、`evidence`（相对 run 的路径数组）、`summary`。常见事件 RUN_CREATED、PHASE_STARTED、GATE_PASSED、APPROVAL_REQUIRED、TASK_STARTED、VERIFICATION_FAILED、EVIDENCE_SAVED、CHECKPOINT_COMMITTED、TASK_BLOCKED、PLAN_CHANGED、RECOVERY、RUN_DELIVERED。不要记录秘密、Token、敏感数据或完整环境变量。记录真实时间和脱敏结果。

## 进度

完成数 = 当前 tasks.json 中状态 completed 的任务数；总数 = 当前计划任务数；另列 blocked/stale/waiting_approval，显示当前 phase、最近 checkpoint、下一步。修订计划后比例可能下降，说明原因。任务数比例不代表工期；即使 100% 也要等 G5–G7。

## state.json 字段约定（模板补充）

- `status`：planning / running / waiting_approval / interrupted / blocked / partial / completed；当前阶段 `phase` 只取 core/workflow.md 七个阶段键。
- `gates.G1` 至 `G7`：`status` 为 pending / pass / revise / blocked / stale；`evidence` 为相对 run 路径数组；通过时补充 `revisions`（需求/设计/计划 revision）、`checkpointSeq`、必要的代码指纹和批准引用。G4 是所有当前任务通过的汇总状态，单任务门禁在 `tasks` 内记录。
- `approval`：未批准为 null；批准时记录 `requirementRevision`、`designRevision`、`planRevision`、`scope`（批准的路径/行为）、`source`（用户原话或可追踪引用）、`timestamp`、`exceptions`；非必要批准记录不适用原因，不伪造用户同意。
- `tasks`：以 task ID 为键，每个值含 `status`、`attemptCount`（从 0 起）、`retryCount`（从 0 起）、`evidence`（相对 run 路径）、`startSnapshot`、`lastVerifiedSnapshot`、`blockedReason`（可空）。初始化任务时建立这些字段；状态完成前另记录 `gate: "pass"` 和对应 TA/AC 证据。不得把尚未验证的模板字段填成通过。
- `lastCheckpoint`：可空；已提交时包含 `checkpointSeq`、`phase`、`taskId`（可空）、`evidence`、`fingerprint`、版本及 `timestamp`。每个阶段通过或任务完成均按提交顺序记录检查点。`currentTask` 为空代表不在任务实现中。
- `fingerprint`：建议保存 `{ "algorithm": "sha256", "digest": "...", "files": [{ "path": "...", "sha256": "..." }] }`，删除文件使用 null 哈希，按相对路径排序后计算摘要；不能生成时用 null，并在恢复时重验。Git HEAD 不能代替工作区指纹。
- `nextAction` 是面向 Agent 的可读动作说明，不是自动执行命令；`blockedReason` 为 null 或具体原因。阶段/任务结束、失败和暂停时都保存状态。

任务结果 `attempt-NNN.json` 的 `attempt` 从 1 起且不覆盖已有文件；`checks` 必须与当前任务定义的检查 ID 对应；必要检查不可缺失。`review.status` 与 `conclusion` 使用 core/quality-gates.md 的验证状态；发现项包括 id、severity、location、evidence、resolution。每个 `acceptance` 条目对应任务 TA ID，不能仅凭 check 的退出码推断验收；浏览器/人工检查须有实际观察记录。修订影响旧任务时保留其历史证据与 retryCount，不重新计数。
