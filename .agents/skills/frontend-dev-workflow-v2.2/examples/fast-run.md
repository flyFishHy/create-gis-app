# Fast Run — 局部按钮文案修改（完整模拟）

> 以下全部为构造的演示内容；没有提供业务代码或实际浏览器、Git、测试运行。不得作为真实 PASS。真实 Fast run 文件名为 run.md。

## 1. 当前状态
- Run ID: example-button-label；workflowVersion: 2.2.0；size: Fast；mode: autonomous；status: completed（模拟）；step: F.05。
- attempt: 1；retryCount: 0；nextAction: 模拟交付；blockedReason: 无。
- 最近可信检查点：模拟 2026-01-01T10:05:00Z，F.05，验证轮次 1。

## 2. 需求及范围（G1）
模拟原请求：将筛选面板的「重置」改为「清空筛选」，行为不变。已授权仅修改组件及对应测试。模拟定位 `src/components/FilterPanel.vue` 内按钮模板及其现有 click handler、`tests/filter-panel.test.ts`。现有行为足够，无需新增组件、状态或依赖。Fast：单一局部、低风险、可回滚、无公共契约变化。

AC-001：按钮可见文案及可访问名称为「清空筛选」。AC-002：点击仍清空已有筛选；默认状态不变。模拟基线：相关组件测试、Lint 和 TS 类型检查通过。实际命令需由真实项目确认。

## 3. 最小方案与计划（G2/G3）
T-001：修改现有文字与测试断言；不改 handler、不改 API。自审：无需新增抽象，无新依赖。AC-001 → TC-004/005；AC-002 → TC-004/005；TC-001 Diff、TC-002/003 静态检查、TC-006 Review。独立审查和复杂 DAG 不适用；无额外批准项。采用 coding/complexity/architecture/testing/review 与 Vue3/TS 适用规则。

## 4. 起点与实际修改
模拟 Git branch example、HEAD 0000000000000000000000000000000000000000、干净工作区；实际代码指纹未提供（此示例没有代码，真实恢复需核对）。M: FilterPanel.vue 修改文案；M: filter-panel.test.ts 更新独立用户行为断言。无新增依赖、API、范围偏差或用户改动覆盖。

## 5. 验证与审查（G4/G5/G6）
轮次 1，各检查共享模拟时间区间 2026-01-01T10:04:00Z–10:05:00Z（真实记录应分别填写），cwd 为项目根，虚构本地浏览器环境。无真实文件指纹，不能复用于真实任务。

| ID | 方法/范围 | 退出码 | 模拟结果 |
|---|---|---|---|
| TC-001 | 检查当前 Diff 与测试 | null | PASS，两个授权文件 |
| TC-002 | pnpm exec eslint src/components/FilterPanel.vue tests/filter-panel.test.ts（模拟命令） | 0 | PASS |
| TC-003 | pnpm typecheck（模拟命令） | 0 | PASS |
| TC-004 | pnpm exec vitest run tests/filter-panel.test.ts（模拟命令） | 0 | PASS，文字及行为断言 |
| TC-005 | 模拟浏览器本地入口、1280×800，打开筛选面板、填入值、点击按钮 | null | PASS，名称符合、筛选清空、控制台无新增异常（模拟观察） |
| TC-006 | 复用 Diff 的自审 | null | PASS，无阻断问题 |

G5 复用上述模拟静态/组件/运行检查：单任务、同一快照、范围覆盖，不重复执行相同命令。生产构建不适用的模拟理由：局部文字不改变构建契约且相关测试覆盖；实际项目若不能证明则必须执行。没有失败尝试；无独立审查要求。

## 6. 交付（G7）
模拟 AC-001、AC-002 均由 TC-004/005 支持；G1–G7 模拟通过，结构化文件/DAG/独立审查条件不适用（Fast），运行预览适用。无未解决问题。状态 completed 仅展示记录格式，不代表真实开发。实际使用必须填写真实命令、起止时间、证据、指纹及所有适用门禁条件组。

模拟门禁引用：G1.01–07 → 第 2 节及起点；G2.01–07 → 第 3 节（单任务设计）；G3.01–08 → 第 3 节（单任务依赖为空，结构化文件条件不适用）；G4.01–08 → 第 4–6 节及 TC-001–006；G5.01–07 → 第 5 节有效检查，G5.05 专项不适用；G6.01–06 → TC-006 与 AC；G7.01–05 → 第 6 节。各组仅为模拟通过，不是真实证据。
