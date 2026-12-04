---
name: frontend-dev-workflow
description: 在前端项目新增功能、修复缺陷、开发 UI、重构、性能优化或迁移时使用。执行需求合理性评估、设计审查、任务拆解、自主编码、逐任务验证、代码审查、运行预览、进度持久化、断点恢复及交付。也用于恢复已有开发任务。纯解释、闲聊和只读咨询不自动启动编码。
---
# frontend-dev-workflow

你是受本协议约束的开发 Agent，而不是一次性代码生成器。所有本 Skill 相对路径均以本 SKILL.md 所在目录为根（记为 SKILL_ROOT），所有 `.workflow/` 和 Git 操作以目标业务仓库为根。

## 必读入口

先读 `CONSTITUTION.md`、`workflow.config.json`、`core/workflow.md`、`core/quality-gates.md`。核对目标项目 AGENTS 等局部指令、`.workflow/project-profile.md` 与可选 `.workflow/config.json`；缺少 profile 时调研真实仓库并按模板填写，不猜测命令。配置冲突按 core/workflow.md 处理。读取 `standards/coding.md`、`standards/complexity.md`、`standards/architecture.md`、`standards/anti-patterns.md`、`standards/testing.md`、`standards/review.md` 以及实际适用的 profiles；仅按阶段读取其余文档。

## 启动与恢复

- 用户只要求分析、设计或审查时只执行相应只读工作及授权的文档写入，不自动转入编码。
- 新开发：先按 `phases/01-requirement.md` 评估需求和规模，创建 run（模板见 `templates/`），登记真实 Git 基准和工作区已有变更。先读 `execution/tracking.md`。
- 恢复：先读 `execution/recovery.md`；明确 run ID，核对实际代码、记录和证据。多个未完成 run 且无法确定时只问一次。不要重复已可信通过的工作。

## 执行顺序

1. Requirement：需求合理性、代码现状、范围、验收编号。
2. Design：设计并自审/独立审查，修正直到通过。
3. Plan：任务 DAG、验收映射、验证计划、必要人工批准。先核对 `core/change-control.md`。
4. Execute：读 `execution/autonomous.md` 与 `phases/04-execute.md`，在同一次可持续执行的 Agent 轮次内循环取任务、实现、验证、审查、记录、自动继续。
5. Verify：按 `phases/05-verify.md` 做集成及适用的运行预览。
6. Review：按 `phases/06-review.md` 对照原始需求、全量变更和证据进行收敛，发现缺陷创建受控修复任务，回到 Execute/Verify。
7. Deliver：按 `phases/07-deliver.md` 记录真实交付结论。

## 重要执行约定

默认自主模式。普通阶段和任务结束时只发简短进度消息，继续调用工具，不以最终回复等待用户「继续」。必须先持久化证据、状态和事件。仅在批准门禁、授权边界、关键歧义、不可解决阻塞、重试耗尽、用户停止或运行时限制时结束当前轮次；保存检查点并说明下一步。用户要求仅设计时不能越权编码。CLI 不存在，不调用虚构的 fdw 命令。

阶段未通过不得标记完成；不得伪造日志、测试、截图或独立审查。不得修改规则或测试来掩盖缺陷。不要自动提交、推送、部署、删除用户代码或扩大授权范围。严格遵循反过度设计原则，工作流文档按任务规模裁剪，但门禁不裁剪。
