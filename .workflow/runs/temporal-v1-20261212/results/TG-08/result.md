# TG-08 v1 真浏览器性能矩阵、描边/资源回归；可选 LRU 实验
Start #29 · AC-08,AC-09 · TA-08

生产 Chrome 80 组 480 轮通过，见 browser.md 与 matrix2.log。修正 null 语义、跨会话计数及恢复时序；hverify.log 20窗和20轮切换，32 Worker 全释放，跨 Chunk 4px 描边误差<0.55。旧例通过。常规窗口已达目标，完整切片结果约50MB，未启用 LRU。

Diff paths, review & checks in results/TG-08/attempt-003.json and earlier attempts. Original doc preserved.
