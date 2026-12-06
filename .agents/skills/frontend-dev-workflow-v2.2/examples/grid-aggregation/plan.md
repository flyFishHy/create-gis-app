# Plan — 模拟实施计划

requirementRevision 1 / designRevision 2 / planRevision 1。T-001 聚合 → T-002 摘要，测试随任务。依赖存在、无环；路径与验收一致。无需额外批准（模拟 Standard、无公共破坏性变化或新增依赖）。

| FR/NFR | AC | D | Task | TA | 检查 |
|---|---|---|---|---|---|
| FR-001 | AC-001 | D-001 | T-001 | TA-001 | TC-001–TC-005 |
| FR-002 | AC-002 | D-002 | T-002 | TA-002 | TC-006–TC-010 |
| NFR-001 | AC-003 | D-003 | T-001/T-002 | TA-001/TA-002 | TC-001/TC-006 |

G3（模拟）：ID 唯一、DAG 无环、AC/D 全覆盖，检查和范围明确，批准不适用理由已记。最终验证模拟 pnpm lint/typecheck/test/build；无运行态 UI 变化。
