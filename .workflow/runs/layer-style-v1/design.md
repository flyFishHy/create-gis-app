# Design · R1/D1

主设计为用户 doc/layer-style-management-refactor-v1.md §1–10、12，按原 §10 四批。适用路径均在 packages/adapter-ol/src，跨包仅回归。 

## 1–5. 选择、交互、模块、生命周期与简化

沿用 §3–6。保存后全部旧/新结果重新取 Vector 函数。仅测量绑定装饰，草图/编辑仍由现有会话管理。无 UI 新状态，沿用弹窗冲突重载、错误与取消。自动默认样式在 configFor 提交，按创建实例、写入计数及版本合并 CSS，拒绝直接操作 OL 或监听全局 version。显式层不写，失败上报。过滤只按目标通知，解绑取消，清理沿用 runCleanups。无需新依赖、公共 API、缓存服务或全局持久化。保留 GeoJSON 投影、单位与数据校验，禁止额外属性。回退顺序按 §12。

## 6. 验证

|AC|D|实现与验证|
|---|---|---|
|AC-001|D-001|§5 tool-result-style 复用角弧与节点几何、索引按旧条目释放，冻结样式与新旧对象实测 T01–07|
|AC-002|D-002|§4 tool-default-style 负责默认值与队列，Vector 内 epoch 可回滚，T08/09/17|
|AC-003|D-003|§6 可写目标转发谓词和订阅，按目标维护测量集合，同步显隐、合并过滤，T10–12/14|
|AC-004|D-004|§8 原有 Vue 弹窗、两种导出及重建，跨包测试与使用说明 T13/15|
|AC-005|D-005|§9.3/10 同环境渲染和生命周期计数，不设绝对阈值 T16|
|AC-006|D-006|§7/11/12 仅内部扩展，检查 exports、用户原文指纹、质量与完整 Diff|

## 7. 设计审查

## 8. 核查与决策记录

2026-12-24，HEAD 与 MD 相同。无范围变化。§4 冲突实际为 layer-instance.validateUpdate 抛 APP_INVALID_STATE/stage layer-update，结合版本及 epoch 判断。§5 主 Style 同时带 image、stroke、fill，不能按有无 image 单独区分节点，需按 GeometryFunction 判断。§6 geojson-layer 唯一构造点，按当前 data/source 身份检查，禁止在换源中间阶段刷新。初始 D1 局部适配，不涉及授权变化。

### G2 独立审查与局部细化

2026-12-24，隔离上下文 design_review 基于真实源码与需求独立初审及复核。初版 D1 内细化，下列决定优先。无需求、API、总体设计变化。
- DR-01 P1 D-002，layer-instance.ts update 入队时 pendingUpdates 增加，beginDataChange 会拒绝写入。按实例下一事件轮合并发起主题更新，销毁清定时器。import、非 seeded drawend、clear 若有在途主题写，先等本实例，再校验身份、投影与 ID，批量 apply 不插 await。同步 API 保持 Core busy 语义。T17 验证建层切色与并发追加。独立复核确认关闭。
- DR-02 P2 D-003，attach 增加 change:source，释放旧结果与待处理回调，不写第三方新源，T12 验证。
- DR-03 P2 D-003，interaction-service 清选择不等于停止 Modify，T14 验证编辑中被过滤，复用会话停止逻辑。
- 复核结论无其他阻断，G2.01–07 通过。