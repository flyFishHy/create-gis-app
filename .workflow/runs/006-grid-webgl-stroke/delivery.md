# GridWebGLLayer 公共边等宽修复交付

HEAD 75411a503aa96ae473e9c2f2220065c48b0f5837，基线分支 main，变更保留在当前工作区。 GS-00 至 GS-05 完成。GS-06 的全仓格式门禁仍受五个历史 JSON 阻塞。

## 交付内容

- 同一实例化 Pass 内按邻接标记选半宽或全宽，正常描边和 CPU 拾取使用同一规则。现有 Quad、Geometry、Chunk、Palette 分工与图例过滤 uniform 继续使用。
- Palette 从 8 B/格增至 12 B/格。32 B Geometry 合计 44 B/格。50 万独立格全域 62 次基础 draw call。稳定 GL buffer 22,000,032 B，完整换数据实测峰值 44,000,032 B，均含共享 Quad。
- 真实 GTX 960 / Chrome 像素扫描中，2 CSS px 的公共边由 4 px 修正为 2 px，4 CSS px 的公共边由 8 px 修正为 4 px。半透明 2/4 px 对应积分 1.992/3.984 px，外边与公共边一致。
- 通过 108 组相位/宽度/DPR/旋转剖面、垂直与跨 Chunk 邻接、L/T/十字接头、clip、高亮、1 mm 高缩放与小格抑制。半透明 L/T 样本最大 alpha 均为 127/255。过滤后的暴露边回到原始全宽，过滤及统一样式零上传。
- 生产浏览器验证名义半宽/可见全宽拾取、异步取消、latest wins、上传失败保留前一画面及上下文恢复后的相同像素。20 轮 Worker/VBO/VAO 归零。原生与 Runtime 的真实生产 Worker、UI 样式编辑、Reset、Properties、跨层拾取和工作区导入均已验证。

## 真实性能与差异

完成新版 22 组 1 万/10 万/50 万无描边矩阵、12 组 50 万启用描边场景、10 组复测及 4 组片元优化实验。50 万独立格无描边：

| 指标 | DPR 1 | DPR 2 |
|---|---:|---:|
| 准备 P50 / P95 | 684.6 / 741.9 ms | 683.4 / 757.8 ms |
| 隔离 flags P50 | 25.3 ms | 29.4 ms |
| 换色 P50 / P95 | 106.0 / 184.2 ms | 134.6 / 142.5 ms |
| 最差 RAF P95 | 8.4 ms | 8.4 ms |

部分 GPU P95 和换色相对建议值在定点复测中仍有差距。均匀 DPR2、1 px 描边的近景 GPU P95 为旧版 0.40 ms、新版 7.00 ms、定点 6.61 ms，新版首次近景 GPU P50 为 0.43 ms。实验性的按距离分组覆盖让部分场景好转，其他场景的尾部上升，最终保留较直接的逐边计算。一次 78 ms 的 50 万独立格初始化长任务在定点复测中消失，隔离 flags 与换色未观察到同类长任务。报告单列大内联 GeoJSON 的结构化克隆和不可测的进程 RSS/驱动内存。

## 验证与续接

- 全仓类型、测试、构建、原生示例额外 TypeScript 检查、实际生产浏览器与独立源代码审查通过。根 pnpm check 的历史格式失败见 [日志](pnpm-check-first.log)。Tests  467 passed | 3 skipped (470)。
- 原 005 run 仍记录 GW-09 进行中、GW-10 待执行。本轮原生与 Vue 复验及仓库门禁可供旧 run 核对时引用。旧原始报告和门禁由原 run 保留。
- [集成与终审](integration.md)
- [截图辅助](stroke-preview.png)、[生产像素原始数据](native-delivery-final.json)
- [性能表及 JSONL 索引](performance.md)
