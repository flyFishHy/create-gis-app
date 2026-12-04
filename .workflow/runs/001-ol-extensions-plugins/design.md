# 技术设计

需求与设计修订均为 1。实现依据为 doc/ol-extensions-plugins-design.md §4–13，以下为针对实际工作区的决定。

| 设计 | 验收 | 方案与验证 |
| --- | --- | --- |
| D-001 | AC-001 | 两个公开工厂共用同步注册，声明 Adapter 依赖。以真实 GISApp 验证插件排序、禁用、重复注册和多实例隔离。 |
| D-002 | AC-002 | 解析可序列化的 Sector DTO，使用 GISRuntimeError 报告相对配置路径，由 LayerCreation 补实际索引。通用 JSON Schema 已支持 source 和 options，验证示例通过既有 schema。Inline 校验 FeatureCollection 外壳，Worker 保持逐要素跳过与统计。若现有严格 CellGeoJSON 签名无法表达此输入，保留原类型并为 setData 增加接受外壳的兼容输入类型。 |
| D-003 | AC-003 | 样式替换重置缺省值，只有有效填充或 palette 变化才请求相应原生更新。按图层已配置的频点字段映射规则，生效时校验。测试默认、清除、失败激活、非生效编辑和 Worker 更新次数。 |
| D-004 | AC-004 | 工厂拥有临时 Sector，初次加载到期清理 timer 和 Worker，成功移交 Handle。普通写入失败逆序回滚，聚合回滚错误。Core 的 abort signal 来自销毁，先用回归用例验证提交后取消窗口，再决定 Adapter 是否需要最小修补。 |
| D-005 | AC-005 | grouped capabilities 接入 CSS 像素拾取、属性、图例与可选 WGS84 定位，复用已有 UI。由单个 selection 订阅按图层和原始 ID 类型更新高亮。使用实际浏览器验收候选与高亮。 |
| D-006 | AC-006 | basic-vue 改用新包，启动时递归迁移该示例历史图层的配置和图例。工作区导入重载后走同一入口。测试迁移幂等及工作区往返。 |
| D-007 | AC-007 | 原生 getter 从已提交记录取原始频点观测，以记录数组身份缓存，保持重复值与数字字符串归一化。UI 通过 Core 能力生成草稿，保存走现有事务。 |
| D-008 | AC-008 | 复用包构建脚本、测试框架、已有示例和性能脚本。生产预览检查 Worker、渲染、拾取与样式，并以同条件比较迁移前后开销。 |

依赖方向为新插件 → Core、Adapter、原生扩展。Core 管理图层状态与事务，原生扩展管理数据及 GPU，Vue UI 从能力接口读取和更新。没有运行时外部依赖新增。V1 保留现有可选选择行为，无额外 canSelectRecord API。

## 独立审查

审查 Agent design_review 已核对设计与当前源码，结论为 G2 通过，无 P0/P1。审查覆盖 LayerCreation 的 active-only 投影和错误路径拼接、LayerInstance 的销毁时序、原生 snapshot 与频点记录、JSON Schema 和工作区导入入口。审查提出的 Inline 输入类型、有效填充比较和按提交记录缓存已纳入 D-002、D-003、D-007。
