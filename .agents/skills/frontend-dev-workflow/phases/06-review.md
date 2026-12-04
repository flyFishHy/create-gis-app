# 06 Review — 最终代码审查与需求收敛

以原始需求及批准变更为准，读取 design、plan、tasks、state、result 与 integration.md。检查从本 run 起点到当前的完整实际 Diff（含 staged/unstaged/untracked），排除已有用户改动但不丢失交互风险。

- 按 standards/review.md 审查正确性、架构、复杂度、过度设计、类型、兼容、安全、资源、性能、测试和范围。
- Large 尽量独立审查；缺少能力按 G2/G6 替代审批规则，不假称独立。
- 逐条核对原 FR/NFR/AC 是否实现且有有效证据；不能因为 tasks 全完成就认为需求完成。
- P0/P1 阻断交付；可复现的缺陷转修复任务，更新计划并重新执行 G4/G5/G6。P2/P3 记录处理/接受理由；不得掩盖实际未满足的 AC。

在 integration.md 追加最终审查方式、问题清单、处置、覆盖矩阵及 G6 结论。最多 maxConvergenceRounds 轮自动收敛，重复失败或超限时阻塞。通过后自动进入 Deliver。
