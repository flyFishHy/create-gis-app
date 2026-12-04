# 中断恢复案例（模拟）

Agent 在 T-002 完成代码、但尚未保存验证时退出。state 为 implementing，而实际 Git Diff 含已完成实现。下一会话读取 state、tasks、上次 checkpoint 和 T-002 代码；核对用户已有修改及设计 revision。先验证当前实现，不重复生成代码；若检查通过，保存 attempt 证据、审查、result，提交 checkpoint 并补记 RECOVERY；若失败，记录失败后修复。若用户在此期间改变公共契约，先标记相关任务 stale 并重新评估设计和批准，不盲目继续。
