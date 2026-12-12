# TG-04 v1 Node 性能基准、独立参考 filter+aggregateGrid，1/10/50 万真实测试
Start #13 · AC-08 · TA-04

增加 Node 脚本，初探同种子后分离种子。见 node.md，109 配置各 6 轮 SHA 完全相等，含 CSR。按 §13.1 优化大 K 行号排序，两趟 11 位依赖 24N 限制，新增临时 4K+8192B。重验 61 passed，严格阈值通过。1h 未稳定提速，15min 有收益。

Diff paths, review & checks in results/TG-04/attempt-001.json and earlier attempts. Original doc preserved.
