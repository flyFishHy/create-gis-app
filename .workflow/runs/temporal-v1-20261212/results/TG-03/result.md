# TG-03 v1 scanReader 最小抽取、indexed reader、同步 temporal dataset、CSR 映射
Start #11 · AC-03,AC-04 · TA-03

增加 dataset + root 导出和 scanReader，旧循环未变。69 passed，630 窗逐列相等，K 读取且一次 mask，错误原行号及配置隔离复查通过。dispose 清唯一 source 引用。

Diff paths, review & checks in results/TG-03/attempt-001.json and earlier attempts. Original doc preserved.
