# Phase 1 性能收尾计划

需求、设计、计划 revision 1。T-001 至 T-009 对应任务书 P1-00 至 P1-08。分别保留 Workspace、Worker、Snapshot 的基线证据，当前安排先建立三个基线后推进产品修改。集成检查归 T-008/G5，最终审查与交付归 G6/G7。

## 授权与范围

授权来自用户本轮指令，绑定任务书 §3.3 允许的局部同步关闭通知和本计划。跨 Core/UI 的关闭处理按 Full 要求独立审查。用户明确要求超出任务书的重大变更另行审批，并选择保留已有 Skill lint 失败。其他范围和授权保持按任务书。

Revision 2 的范围增量仅为 `packages/core/src/types/layer.ts` 的已有只读标记及 Workspace W04 过滤。用户在收到独立复审发现后明确批准。重新验证 W04、Workspace B01 After、代码质量及生产构建。产品未修改的专题和 Snapshot 证据继续有效。

先冻结任务书 §2 的三项实际基线。B01 可解锁 Workspace 回归设计，产品改动仍待三项实际基线。验证使用定向 Vitest、改动 ESLint/Prettier、实际 Diff/Review、生产 Vite 预览与同环境原始样本，以及全仓 `pnpm check` 和各子命令。任务和检查映射见 `tasks.json`。
