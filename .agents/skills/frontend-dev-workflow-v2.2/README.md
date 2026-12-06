# frontend-dev-workflow V2.2

面向现代前端的强约束 AI 开发工作流。以需求、设计、任务和证据驱动研发，默认自主推进，不要求人在每个任务结束后发送「继续」。正文使用中文，文件及目录使用英文。

## 设计边界

本包是可复用的 Agent Skill + 执行协议 + 编码规范 + 可接入 ESLint 规则，不是独立 Agent、CLI 或后台调度器。不需要安装额外的工作流运行时。Agent 必须具备读写项目、执行命令的能力；浏览器验证依赖实际可用工具。模型额度、工具权限、会话终止仍可能中断执行。没有外部运行时，不能自动唤醒已退出的 Agent。

## 快速接入（Codex 优先）

1. 将完整的 v2.2 目录放到业务项目的 `.agents/skills/frontend-dev-workflow-v2.2/` 下。
2. 将 `adapters/codex/AGENTS.md` 合并到业务项目根目录已有 AGENTS.md，保留原有规则，并确认入口指向实际安装位置。也可以直接指定 v2.2 的 SKILL.md，或在宿主加载后调用 `$frontend-dev-workflow-v2-2`。
3. 从 `templates/project-profile.md` 创建 `.workflow/project-profile.md`，由 Agent 只读调研并填写真实项目约束、命令、浏览器环境；必要时让用户确认。默认配置直接读 Skill 内 `workflow.config.json`；项目仅在需要时复制为 `.workflow/config.json` 并按规则覆盖。
4. 按 `tooling/eslint/README.md` 将规则合并到现有 ESLint 配置；不自动安装依赖、不覆盖项目原有配置。不接入时不得假称机器门禁已通过。

```text
my-project/
├── AGENTS.md
├── .agents/skills/frontend-dev-workflow-v2.2/
│   ├── SKILL.md
│   ├── core/
│   └── ...
├── .workflow/
│   ├── project-profile.md
│   ├── config.json          # 可选
│   └── runs/                # 按需生成
└── src/
```

其他工具可使用 `adapters/claude-code/CLAUDE.md` 或 `adapters/generic/INSTRUCTIONS.md`，保持 Skill 目录完整并明确实际路径。Claude Code 可以将完整目录放在 `.claude/skills/` 下；若工具不识别 Skill，显式要求读取完整路径的 SKILL.md。不同客户端版本的发现机制可能不同，以实际识别结果为准。

## 三条日常指令

### 新需求

```text
使用 frontend-dev-workflow-v2-2 完成以下需求：<需求内容>。
采用默认自主模式。先评估需求合理性，设计并审查，拆解任务并校验覆盖。
按门禁执行；需要人工批准的事项集中提出，其他阶段自动继续。
每个任务完成后验证、记录并汇报进度，直到整个需求交付。
```

### 批准大型需求

```text
批准本次需求的当前设计、任务计划和明确列出的变更范围。
按 frontend-dev-workflow-v2-2 自主执行到最终验收，不需要逐个任务询问我。
```

### 恢复需求

```text
使用 frontend-dev-workflow-v2-2 恢复 .workflow/runs/<run-id>。
核对状态、Git 和最后验证证据；只重验受影响部分，自动继续未完成任务。
```

## 七阶段

Requirement → Design（含设计审查）→ Plan（含覆盖校验）→ Execute（自主循环）→ Verify（集成）→ Review（收敛）→ Deliver。
每个任务：读取规范 → 最小充分实现 → Diff Preview → 自动验证 → Runtime Preview（适用时）→ Code Review → 修复重验 → 记录 → 下一任务。

## 文件职责（人类导航，Agent 以 SKILL.md 为入口）

| 路径 | 职责 |
|---|---|
| CONSTITUTION.md | Agent 不得自行绕过的规则 |
| SKILL.md | 唯一运行入口和按需加载指令 |
| core/ | 核心流程、门禁、变更控制 |
| phases/ | 七阶段执行契约 |
| execution/ | 自主推进、记录协议和恢复 |
| standards/ | 强默认编码规范与反过度设计 |
| profiles/ | 技术栈差异，按需加载 |
| tooling/ | ESLint 和 Prettier 可合并配置 |
| templates/ | 需求、设计、计划、状态、结果模板 |
| adapters/ | 薄适配入口 |
| examples/ | 模拟案例，非真实运行证明 |

## 记录机制

每次开发在业务项目创建 `.workflow/runs/<run-id>/`。任务定义只在 tasks.json，运行状态只在 state.json；progress.md 是派生摘要，execution.jsonl 是追加事件日志。Markdown 不重复维护状态。详细见 `execution/tracking.md`。Fast 小需求只使用 run.md；Standard/Full 使用上述结构化记录。先定级再加载；保留必要验证与审查。

## 约束和验收（执行细节以 SKILL 及门禁为准）

默认函数 50 行、嵌套 3 层、圈复杂度 10、参数 4、回调嵌套 3、文件 400 行；认知复杂度 15（SonarJS 可选接入）。它们是本项目的治理阈值而非统一行业标准。历史问题采用不退化策略，例外需要授权和记录。禁止为满足指标机械拆分。

没有真实浏览器或测试工具就记录 BLOCKED/NOT_RUN；不能把缺少证据当作通过。大型需求需要集中确认一次当前计划，之后自动推进，重大变更重新授权。没有必要的检查证据不得宣称全部完成。

## 参考资料

- Spec Kit: https://github.com/github/spec-kit
- Codex ExecPlans: https://developers.openai.com/cookbook/articles/codex_exec_plans
- Agent Skills: https://learn.chatgpt.com/docs/build-skills
- ESLint Rules: https://eslint.org/docs/latest/rules/
- Playwright: https://playwright.dev/docs/best-practices

V2.2 是 V2.1 的执行效率优化版本。升级时替换 Skill 目录前保留原版本，业务项目 .workflow/runs/ 不覆盖。V2.0/V2.1 旧 run 按 execution/recovery.md 备份、核对并迁移引用，证据不足时重验。没有自动迁移或 CLI。

## V2.2 的改进

Fast/Standard/Full 自适应路径、先定级再加载、90 个阶段步骤保留但去掉重复流转语句、轻量 state 引用、单一详细证据、增量验证、Diff 复用、日志摘要、有限重试及按需恢复。详细示例在 `examples/grid-aggregation/`，Fast 示例在 `examples/fast-run.md`，均为模拟，不是真实测试。无 CLI、后台调度器或新增运行时。静态检查不代表实际节省 Token，详见 VALIDATION.md。
