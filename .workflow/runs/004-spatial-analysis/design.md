# Phase 2 设计

采用原设计 v1.0 §§3–13。D-001～D-011 对应 SA-00～SA-10 的设计工作项。

使用 NodeNext 纯核心编译检查；Worker 单独导出。按字段共享列式计数，限额含同时存活的新旧缓冲区、排序与成员索引。采用 Neumaier 补偿，错误采用可诊断的 SpatialAnalysisError。浏览器使用已有 Chromium 和 Vite，校验从 dist 导入及真实网络/传输/终止。
