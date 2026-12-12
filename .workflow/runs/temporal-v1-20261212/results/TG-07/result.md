# TG-07 v1 独立 temporal Grid Demo，播放/seek、固定图例、提交时间及映射
Start #23 · AC-07 · TA-07

新增 temporal 独立入口、fixture、视图和 Chrome 测试，修复 reentry。生产 5052 一次下载与创建，100次 seek 仅两次发送，像素红绿、映射、清空恢复、播放和竞态通过。probe active 跨销毁未扣除待命消息，TG08 校准资源统计，CORS 需补真正跨域。

Diff paths, review & checks in results/TG-07/attempt-003.json and earlier attempts. Original doc preserved.
