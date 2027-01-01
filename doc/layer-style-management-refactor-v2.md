# 图层样式管理 V2 · 选择高亮

[沿用 V1 第 11.1 节](./layer-style-management-refactor-v1.md#111-v2-图层级高亮)。本次只改变选中后的外观。绘制、测量过程中的草图、编辑手柄、业务要素主样式和专题分类规则保持原行为。

## 1. 图层拥有配置

在 LayerConfig 和 LayerAppearance 中增加可选 `highlightStyle: LayerHighlightStyle`。实际覆盖值从 LayerInstance.highlightStyle 读取。初始值保留在 getInitialAppearance()，恢复默认时清除覆盖，不复制初始配置。

```ts
await layer.update({ highlightStyle: { strokeColor: '#00aaff', strokeWidth: 4 } })
await layer.update({ highlightStyle: { strokeWidth: 2 } }) // 颜色回到当前渲染器默认
await layer.update({ highlightStyle: null }) // 全部使用默认值
```

| 输入 | 结果 |
| --- | --- |
| 配置缺省或更新省略 | 新建使用默认，更新保持原值 |
| 非空对象 | 整体替换。颜色为 3、4、6、8 位十六进制 CSS 颜色，宽度以 CSS px 表示，须转换为有限正 Float32 |
| 更新传 null | 恢复渲染器默认，配置文件不写 null |
| 空对象、未知字段、无对应能力或非法值 | 拒绝，不发布新状态 |

沿用 LayerCapabilities.styling.highlight 声明可编辑字段，通过可选 getHighlightProperties() 读取。旧插件无需增加接口。基础样式、专题和高亮各自提交有变化的字段。无新服务、子包或迁移。向旧版本回退前移除新增可选字段。

## 2. 更新与恢复

Core 在现有版本检查与更新队列内构造 EngineLayerPatch。显式 null 穿透计划。适配器预校验，异步业务变更成功后，在可回滚区内检查取消并提交高亮和公共属性。任一步失败按相反顺序恢复。仅变更高亮不安排专题计算。Core 在引擎成功后才发布覆盖值和版本。

快照中默认值为 null。运行时场景从当前实例导出，初始配置模式先剔除原覆盖，再投影当前覆盖。两者均不保存默认色或选择对象。图例面板原来展开整个初始外观，新增字段会导致重置图例连带重置高亮，因此明确排除。临时工具层仍遵守原有持久化边界。

## 3. 渲染与交互

- 普通矢量和工具结果使用已有选择覆盖层。只刷新当前选中图层，不重新派发选择，不写 Feature 主样式。未覆盖颜色的工具结果继续跟随主题，销毁时释放监听。
- Grid 仅改变高亮 pass 的颜色与宽度 uniform，按 DPR 处理内描边和抗锯齿，输出预乘透明度。保留相邻格普通边线的覆盖关系。
- Sector 复用独立高亮 pass，裁剪范围随描边宽度和视图分辨率扩展。两类 WebGL 均保留业务实例、数据源、索引和调色缓冲。
- 在样式设置中按能力显示高亮页，独立编辑覆盖值，取消丢弃草稿。恢复默认暂存为 null，保存时与其余脏字段共用一次带 expectedVersion 的更新。版本冲突沿用重新加载流程。

## 4. 验收路径

| 任务与依赖 | 可观察结果 | 验证入口 |
| --- | --- | --- |
| T-001 | 更新隔离、非法输入拒绝、快照和两种 Workspace 往返不复活旧值 | core 的 layer-highlight 和 ui-vue 的 workspace-config 测试 |
| T-002 依赖 T-001 | 已选中即时刷新，异步取消和失败恢复，样式修改不重建业务数据 | adapter-ol、ol-extensions 和插件测试 |
| T-003 依赖 T-002 | 能力控制、单次保存、取消和重置，真实选中结果刷新 | Vue 消费者测试与 Chrome 中的 vector-dialog、grid-highlight、sector-highlight |

测试通过情况以 FDW 运行 layer-highlight-v2 的真实记录为准。
