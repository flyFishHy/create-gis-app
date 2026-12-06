# Phase 2 集成验证

## 恢复后的最终验证

在包含 Phase 2 的 HEAD 882f082 上，按用户补充授权修正根 ESLint 对 .cjs 的解析方式，并格式化七个既有 Skill 文件。原规则和阈值保留。pnpm check 退出 0，68 个测试文件、417 项通过，3 项既有可选 Thematic 性能用例跳过。全仓生产构建通过。当前正式证据为 resume-pnpm-check.log、results/SA-09/attempt-002.json 与 sa09-recovery-review.md。下文保留首次阻塞时的验证记录。

当前 dist Worker 仍为 grid.worker-Db0LVKTw.js，与浏览器验收记录一致。与旧 SA-09 清单对比，业务源码、消费者、依赖和设计文件的哈希一致，复用浏览器及性能证据。

基线 HEAD 为 0a685c27b73e545c5d476aa7ab695c740eeeb823。Phase 2 工作范围为 packages/spatial-analysis、examples/spatial-analysis、根 README、TypeScript/Vitest 接线和两个工作区锁文件链接。验证时工作区另有并行 Phase 1 修改。Phase 2 实施保持原始算法定义与 Worker 公开接口。

| 检查 | 结论 | 证据 |
| --- | --- | --- |
| Node ESM dist、纯核心 ES2022 类型与示例声明消费 | 通过，basic.mjs 得到两格与正确成员行 | results/SA-09/attempt-001.json |
| 新包 ESLint、严格复杂度、局部 Prettier、git diff --check | 通过 | results/SA-09/attempt-001.log |
| pnpm check | 退出 1，Skill 的 rules.cjs 第 2、3 行 no-undef，未继续流水线 | final-check.log |
| pnpm lint:quality:check | 退出 0，265 个错误和 59 个警告与仓库已记录基线一致 | workspace-quality.log |
| pnpm format:check | 退出 1，Skill 目录内七个文件告警 | workspace-format.log |
| pnpm typecheck | 退出 0 | final-typecheck.log |
| pnpm test --maxWorkers 4 | 68 文件、417 项通过，3 项跳过为既有 GIS_THEMATIC_PERF=1 可选 Thematic 场景。空间分析 46 项全部通过 | final-test.log |
| pnpm build | 退出 0，完整工作区。早期普通沙箱的 Sector dist EPERM 保留，原命令以审批权限重跑通过 | final-build.log、workspace-build.log |
| 离线冻结锁文件核验 | 退出 0，12 个工作区项目 | lockfile-verified.log |
| Chrome 生产构建与 Worker | 同步与四种 Worker 输入方式结果一致，clone 保留原缓冲区，显式转移分离。404、无效 JSON、网络故障、取消与同客户端恢复通过。真实取消观测点为 50 万点请求在途 | browser-review-verify.jsonl |
| 基准 | Node 26 组与浏览器 27 组校验通过，含所有必测规模；独立审查修复后重跑 50 万均匀点 5 组并通过 | performance.md、browser-review-500k.jsonl |
| 独立代码读审 | R-001 已修复，最新 dist 独立复验通过 | independent-review.md |

## 验收覆盖

- AC-01、AC-02、AC-03 和 AC-05 由手算 oracle、种子对照、OpenLayers 投影参考、计数守恒、内存预算、查询和 CSR 验证。
- AC-04 由 mock 生命周期与真实生产 Worker 验证。取消证据为 Worker 已发出请求后的真实 terminate 和恢复。
- AC-06 由生产消费验证。等距、分位数、常量、全缺失、0、负值及最高区间端点覆盖。
- AC-07 的原始数据、环境、样本量、长任务、RSS、bytes、校验值与 A/B 保存在性能报告与 JSONL。
- AC-08 的类型、Node ESM、生产构建和全仓测试通过。完整组合命令受既有 Skill 的 ESLint 和格式阻塞。

首次验证时正式 G5 未放行。当时的独立读审、SA-09 阻塞和未解锁状态保留为历史证据。

恢复后的全仓检查与正式独立终审均已通过，G5–G7 已放行。见 sa10-final-review.md。
