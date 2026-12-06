# Fast Run — <需求名称>

> 仅 Fast；以下字段按真实结果填写。必要日志可作附件，不创建结构化状态文件。

## 1. 当前状态（唯一权威）

- Run ID / workflowVersion: 2.2.0 / size: Fast
- mode: autonomous；status: planning；phase/step: F.01
- status 允许 planning/running/waiting_approval/interrupted/blocked/partial/completed；仅当前值可更新。
- 当前尝试 / 已开始修复轮数：0 / 0；下一步：<动作>；阻塞：无或原因。
- 最新可信检查点（步骤、时间、当前证据/指纹引用）：<实际值>

## 2. 原始需求与分析（G1）
原始请求、授权、目标/非目标、实际入口和调用者、必要性/复用、风险及 Fast 判定。AC-001 等可观察条件（前置/操作/预期）；局部质量基线、真实命令及限制。

## 3. 最小方案及计划（G2/G3）
单任务 T-001；实际改动范围、方案/替代、设计自审、AC→检查 TC ID、执行方式及必要批准；不适用结构化条件说明。必要项目规则与适用 Profile。

## 4. 起点与实际改动
Git branch/HEAD、staged/unstaged/untracked、用户已有改动、相关文件起点指纹（或无 Git 的文件清单及指纹）。保留用户改动；说明实际文件 A/M/D、API/依赖、范围及 Diff Preview。

## 5. 验证与审查（G4/G5/G6）
按轮次追加，不覆盖失败。每轮记录时间、实际代码/测试/配置/依赖指纹与环境、检查范围；复用旧证据注明原轮次/检查、等价依据及原时间。无完整指纹说明限制并在恢复时重验。

| Attempt/TC | 命令/方法、cwd、范围 | 起止时间 | 退出码 | 状态及实际结果 | 证据/原因 |
|---|---|---|---|---|---|

状态 PASS/FAIL/NOT_RUN/BLOCKED/NOT_APPLICABLE/WAIVED；人工检查退出码为 null。必要缺失不是不适用。Runtime Preview 记录环境/操作/预期/实际/控制台/截图或观察证据；纯逻辑说明不适用。Review 记录方式、实际 Diff、发现 ID、级别、位置、影响、处置/重验；无阻断问题才能过门禁。失败记根因、新假设、修复及重验引用；保留预算、暂停与恢复历史。

## 6. 验收、门禁与交付（G7）
| AC | 实际表现 | 有效检查/证据 | 结论 |
|---|---|---|---|
记录适用 G1–G7 的结论及条件组引用，例外单列原因；状态仅使用 pending/pass/revise/blocked/stale。必要条件未满足则不 completed。摘要实际交付、风险、下一动作；最终保存、复读再报告。升档时本文件保留为历史，state.json 生效后不再写当前状态。
