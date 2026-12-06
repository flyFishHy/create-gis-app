# 执行记录协议（Standard / Full）

## 1. 唯一来源及加载范围

Fast 采用 core/workflow.md、templates/run.md 的单文件协议，不加载本文件全部结构。Standard/Full 在 `.workflow/runs/<run-id>/` 维护下列文件；只允许一个写入 Agent，检测并发暂停协调。目录名用英文唯一 slug。业务路径相对业务根，证据引用相对 run。无写入授权不创建 run。

| 文件 | 唯一职责 | 读取时机 |
|---|---|---|
| requirement.md/design.md/plan.md | 需求、设计及审查、计划与批准 | 当前阶段或关联 ID |
| tasks.json | 任务定义、依赖、AC/D/TA/TC；不写状态 | 计划、当前任务及依赖 |
| state.json | 当前状态、门禁、预算、证据定位 | 热数据：调度/恢复 |
| execution.jsonl | 追加事件、起点及阶段证据引用 | 冷数据：按 seq、checkpointSeq 或 taskId 定位，不默认全读 |
| results/T-xxx/attempt-NNN.json | 单轮详细检查、验收、审查、快照 | 当前验证或证据失效时 |
| results/T-xxx/result.md | 实现/Diff 摘要、决策及证据引用 | 当前或依赖相关 |
| integration.md | 最终新增验证、覆盖及最终审查 | 集成/收敛 |
| progress.md | 派生简短进度 | 人类查看、必要时重建 |
| delivery.md | 最终验收、风险和结论 | 交付 |

Run=一次授权需求；Phase=七阶段；Task=可独立验收能力；Step=具体动作（仅记录关键检查点）；Check=可观察验证；Gate=基于证据的放行。保留失败及变更历史，不覆盖 attempt 或日志；同一详细信息只写一次。摘要不能替代原始证据。无需为每个步骤创建状态文件。

## 2. 状态枚举与命名（权威）

- run.status：planning、running、waiting_approval、interrupted、blocked、partial、completed。
- phase：requirement、design、plan、execute、verify、review、deliver。
- task.status：pending、implementing、verifying、reviewing、fixing、recording、waiting_approval、blocked、stale、completed；ready 仅派生。
- gate.status / task.gate：pending、pass、revise、blocked、stale。
- check.status / attempt.conclusion / review.status / acceptance.status：PASS、FAIL、NOT_RUN、BLOCKED、NOT_APPLICABLE、WAIVED（必要 AC/审查必须真实满足，不可借豁免掩盖）。
- review.mode：self、independent、approved_substitute；mode：autonomous、checkpoint、manual；size：Fast、Standard、Full（结构化只允许后两种；定级前 null）。

中断不重置任务；需求 APPROVED 是评估而非用户批准。时间 ISO 8601，未执行为 null。ID FR/NFR/AC/D/T/TA/TC-001，各类别 run 内唯一；STEP 01.01；G1–G7；JSON 字段 camelCase、状态 snake_case、文件 kebab-case。

## 3. tasks.json 契约

根字段：runId（string）、requirementRevision/designRevision/planRevision（正整数）、tasks（array）。每个 task 需要：

| 字段 | 类型及要求 |
|---|---|
| id/title/objective | 非空 string；id 唯一 |
| dependsOn | string[]，引用存在的 T ID，无环 |
| acIds/designIds | string[]，引用实际 AC/D |
| allowedPaths/outOfScope | string[]，真实相对项目根路径或明确范围约定 |
| acceptance | array；每项 id、description、acIds，至少一个 |
| checks | array；每项 id、kind、required(boolean)、method、cwd、expected、acceptanceIds；按实际适用设置 |
| standards | string[]，当前适用规则 ID |

每个 TA 有检查；每个 AC 有最终或任务级验证。不可凭模板占位开始执行。所有必要任务必须完成；无需 optional 状态分支，不做的任务通过受控计划变更移除，历史保留在 plan/事件/结果。

## 4. 轻量 state.json 契约

模板见 `templates/state.json`，根字段均需保留；动态值可空。不要在 state 内嵌完整指纹、命令结果或历史检查点。

| 字段 | 含义/类型 |
|---|---|
| workflowVersion/runId | string，2.2.0/唯一标识 |
| mode/size/status/phase | 上述枚举 |
| requirementRevision/designRevision/planRevision | 正整数，随实质修订递增 |
| gates | G1–G7 map；每项 {status, checkpointSeq}，尚无提交时 null；通过证据在对应提交事件 |
| approvalRef | null 或 {path, anchor} 指向 plan 中真实批准；版本与范围在原批准记录 |
| baselineEventSeq | null 或 RUN_CREATED/迁移 RECOVERY 的事件 seq，定位起点快照 |
| tasks | 当前任务 ID map；详见下文 |
| budgets | {designRevisions, convergenceRounds}，已开始修订/收敛次数 |
| currentTask | T ID 或 null |
| checkpointSeq | 单调递增的最近可信提交编号，初始 0 |
| nextAction/blockedReason | 下一动作 string；阻塞原因 string/null |

任务条目：`status`、`gate`、`attemptCount`（已分配次数）、`retryCount`（已开始自动修复数）、`startEventSeq`（TASK_STARTED 事件 seq 或 null）、`checkpointSeq`（最近通过提交号或 null）、`attemptRef`（最新已保存 attempt 的 run 相对路径或 null）、`blockedReason`（string/null）。`completed` 必须 gate=pass 且 checkpointSeq、attemptRef 指向有效通过证据；旧通过证据仍在日志。重试分配/失败留证不重置预算；若中断存在未写尝试，核对后补中断记录或恢复尚未执行的同轮，不能覆盖。移除任务保留历史事件/结果。同一根因不得借新 ID 重置预算。

批准在 plan.md 保存原话/可追踪来源、时间、requirementRevision/designRevision/planRevision、范围与例外；approvalRef 仅定位，专项批准由对应 gate 证据引用。无需批准时 null，plan 中说明。阶段版本兼容性在 change-control 记录，不能将旧批准静默用于重大变化。

## 5. 指纹与证据范围

Git branch、HEAD、staged/unstaged/untracked 和用户已有改动都要记录。Git HEAD/diff stat 不能替代实际内容。指纹建议 `{algorithm:"sha256",digest:"...",files:[{path:"src/a.ts",sha256:"..."}]}`。文件按相对路径排序，摘要为 UTF-8 编码的紧凑 JSON 文件清单（固定字段顺序 path、sha256）SHA-256；删除为 null。包括相关源、测试、配置、依赖锁文件及新增/删除；记录范围和遗漏限制。无 Git 用文件清单及内容；不能获得完整指纹则 null 并在恢复时重验。证据路径相对 run，业务文件路径相对项目根，勿混用。

详细起点快照放 RUN_CREATED/TASK_STARTED 事件的 snapshot；验证快照在 attempt；阶段门禁快照放 CHECKPOINT_COMMITTED 事件或引用已有同范围快照。snapshot 包含 branch/head、existingChanges（路径、类型、归属，适用时）、fingerprint、范围；无 Git 记录原因。无法取得完整指纹时标 null、说明限制，恢复或复用前重验。不要重复将这些对象复制到 state。证据必须覆盖真实依赖、测试、配置、环境；不确定不复用。

## 6. attempt-NNN.json 契约

模板见 `templates/attempt.json`。attempt 从 1 开始，不覆盖；中断已分配编号仍保留，恢复时补写真实中断记录或用新编号，并说明原因。snapshot 绑定实际验证代码。

每个 checks 元素包含 id（对应 TC）、status、required、method（实际命令/人工方法）、cwd、startedAt/finishedAt、exitCode（非命令或未执行为 null）、scope、summary、evidence、reason、waiver。FAIL/NOT_RUN/BLOCKED/NOT_APPLICABLE 必须有原因；命令 PASS 必须有实际成功退出码及有效输出；人工检查无退出码但有观察证据。waiver 非空时记录批准来源、范围、时间、原因、替代证据。

每个 acceptance 元素对应 TA ID，包含 status、checkIds、expected、actual、evidence；必要 TA 必须 PASS，不能仅凭 exitCode 推断。review 含 mode、status、findings（id、severity、location、evidence、impact、resolution）；必要 Review PASS，P0/P1 不可未解决。conclusion 是本轮真实结论，不等同于持久化 gate。运行时限制导致未完成的检查保留 NOT_RUN/BLOCKED，不能删除。

V2.2 增加每项 check 的 `reuse`（null 或 {path, checkId, rationale}）。实际新执行为 null；复用时 method/cwd/startedAt/finishedAt/exitCode 引用原始检查实际值或仅通过 reuse 定位（后者允许 null），不得写虚构新命令/时间；本轮 timestamp 为本轮判定时间。必须保存当前覆盖、环境及等价性依据，来源为原始实际 PASS、非循环复用链。必要人工检查同理。attempt 本身含 `environment`（工具版本、运行环境/数据及必要配置引用），`retry`（null 或 {failureKey, hypothesis, change}）保存本轮根因与新修复依据；验证时 snapshot 绑定当前代码。无变更的检查可复用，受影响检查重跑。失败结果不可覆盖。验收和 review 的详细发现只在 attempt 保存，result.md 引用它们。Runtime Preview 的操作/实际/证据可放 check.evidence 指向附件或 check.summary，不能只写 PASS。

## 7. 关键事件（execution.jsonl）

每行一个 JSON：seq（从 1 递增）、timestamp、runId、event、phase、taskId、attempt、checkpointSeq、evidence（run 相对路径/标题）、summary。可选 `snapshot`、`snapshotRef`（{eventSeq} 或 {path} 指原始 snapshot），`commit`（仅可信提交，{gate, revisions, conditions, approvalRef}；gate=G1–G7，G4 关联 taskId；conditions 为数组，每组 {ids:string[], status:PASS/FAIL/NOT_APPLICABLE/WAIVED/BLOCKED/NOT_RUN, evidence:string[], reason:string/null}，覆盖全部条件且例外逐项）。二者 snapshot/snapshotRef 只用一个；提交需对应快照或说明无法取指纹的限制；无循环引用。`revisions` 含 requirementRevision/designRevision/planRevision。起点事件需 snapshot。失败与重试关键事实通过 attempt 引用；日志 summary 不复制检查详情。审批、变更、暂停事件记录必要原因及引用，禁止记密钥。

事件名：RUN_CREATED、PHASE_STARTED（仅恢复需要时）、GATE_PASSED、GATE_FAILED、APPROVAL_REQUIRED、TASK_STARTED、VERIFICATION_FAILED、RETRY_STARTED、EVIDENCE_SAVED（单独保存但未提交时）、CHECKPOINT_COMMITTED、TASK_BLOCKED、PLAN_CHANGED、RECOVERY、RUN_INTERRUPTED、RUN_DELIVERED、RUN_BLOCKED。无需为每步都发事件；成功任务可合并 EVIDENCE_SAVED/GATE_PASSED 至 CHECKPOINT_COMMITTED。seq 与 checkpointSeq 不同；只有可信提交增加 checkpointSeq，其他事件沿用。提交事件携带证据与必要条件组，state 仅引用。例外必须单独解释，不用泛化 PASS。

## 8. 写入与检查点（MUST）

1. 新 run/任务开始：写真实基准/起点事件，state 保存 baselineEventSeq/startEventSeq、状态、下一动作及已分配 attempt。记录权限、范围与用户已有改动；禁止覆盖。普通步骤不写日志；中断、必要批准或失败须保存当前真实状态。
2. 每轮检查完成：写不可覆盖 attempt、result 或阶段产物；失败追加 VERIFICATION_FAILED/GATE_FAILED 并更新预算/下一步；成功准备门禁证据（条件编号组引用，例外单列）。只有保存证据后才可准备通过提交。
3. 门禁：核对条件、依赖、revision、批准、实际代码。准备下一 checkpointSeq 的完整 CHECKPOINT_COMMITTED 事件（含证据和快照引用），先追加并核对事件，再安全替换 state.json（写临时文件、解析、替换）；更新 gate/task checkpointSeq，G4 汇总仅在所有任务有效完成时 pass，G7 完成时设置 completed。事件先写不代表提交可信，须与 state 一致。
4. 由 state + tasks 更新 progress.md，复读必要字段和末尾事件确认一致；记录失败先停止相关任务，按 recovery 修复。成功后按 autonomous.md 的汇报规则继续。G4.08/G7.05 的记录条件须在 state、提交事件、progress 全部可核对后才真正成立；预写提交事件只是待确认记录，不单独授权后续任务。进度只在阶段/任务检查点、失败、暂停、恢复更新，不每个细动作重写。

文件协议不是事务。事件已写但 state 未替换时，先核对实际代码/证据和门禁，才补 state 或追加 RECOVERY 说明未生效事件；不得复用已占用的 checkpointSeq（后续取日志/state 最大号+1，允许有未生效间隔）。若 state 已替换但事件缺失，核对后追加 RECOVERY 及对应提交说明；不能证实即 stale。若 progress 缺失仅重建，不重做代码。任何不一致不得自动跳过门禁。

## 9. 进度及汇报

总数=tasks.json 当前 ID 数；完成数=其中 state.tasks.status==completed 且证据有效数量；列阻塞、失效、待批准、当前任务、下一动作及最近 checkpointSeq。规划未有任务显示 0/0，不除零。100% 仅任务数，不代表 G5–G7 或时间。进度不作为恢复依据，状态或证据不一致先核对。正常输出 3–6 行，引用详细证据，不重复生成报告；见 autonomous。
