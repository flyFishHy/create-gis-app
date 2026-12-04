# 需求评估

- 用户指定 doc/ol-extensions-plugins-design.md 的 V1 需求，并要求按 frontend-dev-workflow 开始执行。规模为 Large，涉及公共插件 API、跨包接入、异步事务和示例迁移。
- 基线 main / 94f0e154e8eb767ab4477d7da729f71c2a28edbe，和需求引用一致。起始已有未跟踪 skill 目录与需求文档。当前无 staged 或 tracked 修改。
- examples/basic-vue/src/sector-layer.ts 同时承担注册、Native 配置、拾取和更新，字段与几何写死。统一为 workspace 插件可让 Runtime 应用复用；原生层继续承担 Worker、WebGL 与空间索引。
- createOLLayerHandle 已接纳异步 style 和公共 options 写入。LayerInstance 与 LayerCreation 已支持版本、队列、有效图例和挂载回滚。UI LegendEditor 已通过 getFieldObservations 接入 thematic。

| 验收 | 结果要求 | 来源 |
| --- | --- | --- |
| AC-001 | 集合及独立插件、Adapter 依赖排序、禁用与重复注册；两个 App 和同 App 两图层相互隔离 | PL |
| AC-002 | URL/Inline、独立字段和几何、配置路径错误、投影和 extent、仅 opacity 可动态更新 | CF |
| AC-003 | 基础样式与频点分类、默认图例、无图例、非激活方案与失败激活 | ST |
| AC-004 | 异步更新原子发布，版本冲突与取消，加载超时和错误清理，动态增删与销毁 | TX、LC |
| AC-005 | 统一重叠拾取、ID 类型、高亮、定位；复用样式/图例 UI | ID、UI |
| AC-006 | basic-vue 配置和历史工作区迁移，导入/导出保留配置 | WS |
| AC-007 | 频点候选与完整观测分别提供，归一化后复用 thematic 草稿、保存和取消流程 | OB |
| AC-008 | 发布前类型、测试、Lint、构建与两示例生产预览，记录真实浏览器及可测性能证据，更新接入文档 | BR、交付 |

V1 沿用现有插件系统、Runtime 状态模型与原生渲染。过滤、时序、动态换源、独立管理器和外部发布均在范围外。
