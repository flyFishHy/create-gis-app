# GridWebGLLayer 设计核对

采用用户所给 v1.0，保持公开契约和批准范围。

- D-001 原生包扩展：以 SDK 公开 API 消费只读列；外部 GridResult 分片验证顺序、计数、指标、CSR、精度与工作预算。AC-01/02/04/06，TC-01/02。
- D-002 精度及 GL：Float64 格界拆高低位，单 quad 实例化、独立 geometry/palette、分块真实 bbox、帧坐标变换与 CSS px/DPR 分离。AC-02/03/05/06，TC-01/03/04/06/07/09。
- D-003 生命周期和示例：SDK Worker、可取消的 staging、上下文代次、绘制快照版本与二分拾取，失败保留可用提交。AC-01/04/05/06，TC-05–09。
- D-004 性能：预聚合渲染与端到端分测，按 §11 记录可见格/提交实例、GL IO、耗时、资源；硬件与软件证据分开。AC-03/09，TC-15。
- D-005 Runtime：现有 LayerTypeDefinition、createOLLayerHandle、事务、Capability 和 reference 场景往返。AC-04–08，TC-10–14。
- D-006 全仓验证与独立终审，AC-01–10。

## G2 独立审查

方式 independent，审查者 grid_design_review。v1.0 通过，未发现剩余阻塞。以下为设计内的实施约束：

- 描边用欧氏导数或仿射等价式换算 CSS 像素，拾取使用同一距离及小格抑制条件。加入 45°、DPR 1/2 的回归；L1 fwidth 单独计算会导致旋转和 DPR 厚度偏差。
- 现有 Runtime 中 abortUpdate 仅由 LayerInstance.dispose 与应用关闭调用。分别测试销毁/关应用时资源释放，以及仍存活图层公共属性写入失败的样式回滚。若实作发现仍存活且被取消的通路，先复现，按变更控制申请共享修复。
- 上下文恢复仅为同一 context generation 和 committed snapshot 发布 GL 资源，替换/销毁使重建作废。loss、clip/visibility 更新要清除旧拾取帧。
- 外部 CSR 在申请校验位图之前验证输入行数、上限与工作预算；验证 detached、形状错误、重复索引与失败保留旧快照。
- 阶段二均已通过，原文 partial 描述仅为写作时历史。本机真实 WebGL2 预检使用 Chrome/158.0.8127.37，识别 ANGLE (NVIDIA, NVIDIA GeForce GTX 960 (0x00001401) Direct3D11 vs_5_0 ps_5_0, D3D11)，DPR 1 的现有 Sector 样本 264 项通过。记录在 webgl-preflight.json。Grid 的像素、资源、矩阵和预算留待实际验证。