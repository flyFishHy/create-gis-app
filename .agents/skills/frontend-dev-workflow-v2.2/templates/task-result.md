# Task Result — T-xxx

- 任务目标 / AC/D/TA 引用；版本：
- 起点：TASK_STARTED event seq；有效 attempt：<路径>；失败尝试：<路径列表>。

## 1. 实际实现与最小方案

## 2. Diff Preview
| 文件 | A/M/D | 实际改动及原因 |
|---|---|---|
增删、公共 API/依赖、范围偏差、用户已有改动保护；相关原始 Diff 可核对。

## 3. 验收、验证与审查
引用有效 attempt 中 acceptance/checks/review（TC/TA ID）；只写总体结论与必要限制。Runtime Preview 证据引用；详细命令、时间、退出码、测试数量、审查发现和失败诊断不复制。失败历史通过 attempt 引用保留。

## 4. 决策与风险
仅记录实际设计偏差、理由、批准/质量例外、影响和遗留；无则说明。

## 5. G4 与下一步
条件编号组与证据路径，例外单列；checkpointSeq 由提交事件关联，运行状态只在 state.json。
