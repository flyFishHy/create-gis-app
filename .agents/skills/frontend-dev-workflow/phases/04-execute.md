# 04 Execute — 自主执行与逐任务验证

先读取 execution/autonomous.md、tracking.md、standards 与当前任务对应的设计片段。确认 G3 有效、前置任务完成、工作区无未解释漂移。

每个 task：
1. 标记 implementing，记录起点 Git/文件指纹、已有变更和当前 revision；只修改批准路径。
2. 编码：最小充分实现，复用项目能力；补充独立预期的测试，处理边界和资源生命周期。
3. Diff Preview：查看实际 git status、git diff、git diff --cached，另检查未跟踪文件；用任务起点快照区分本任务与既有改动。记录文件、增删摘要、公共 API/依赖、范围偏差；不必保存完整代码。未跟踪文件不能因为 git diff 不显示就忽略。
4. Verify：执行 tasks.json 定义的检查；记录真实命令、退出码、输出摘要、范围、AC 和证据位置。Lint/typecheck/测试按实际配置执行。检查历史基线是否退化。
5. Runtime Preview（涉及用户可观察运行行为时必须）：启动/复用安全的本地服务，打开实际页面，验证相关状态、交互、视口、控制台、网络；UI 按设计比较截图（可用时）。GIS 验证拖拽、缩放、拾取等受影响行为。记 URL/环境/动作/结果/截图路径；未运行按 BLOCKED/NOT_RUN，不能用构建通过替代。
6. Code Review：按 standards/review.md 检查 Diff 和规范；若发现问题，修复后重新执行受影响检查和审查。不能放松规则获得通过。
7. Recording：写 attempt 证据与 result.md，核对所有 AC 和 G4；更新 state.json、事件日志与 progress.md，再发进度摘要。只有证据齐全才 completed。
8. 默认继续下一任务。不要在普通任务完成后发最终回复。阻塞依赖不得执行；独立且无风险任务可继续。所有必要任务完成后进入 Verify。

任何变更超出范围按 core/change-control.md 处理。重复失败按 execution/autonomous.md 重试上限；真实中断保存恢复信息。
