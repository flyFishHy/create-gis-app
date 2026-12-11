# 集成验证与独立终审

HEAD 75411a503aa96ae473e9c2f2220065c48b0f5837，基线分支 main，变更保留在当前工作区。

| 任务验收 | 最终来源 |
|---|---|
| 基线失败／真实像素修复 | [8 组旧像素](pixels-baseline.json)，[生产像素与生命周期](native-delivery-final.json) |
| 全局邻接、ABI、取消 | [CPU 套件](adjacency-tests.log)，[受影响 OpenLayers](pick-tests.log)，[全仓检查](pnpm-check.log) |
| Runtime 与工作区 | [basic-vue 生产日志](runtime-delivery.json) |
| 全矩阵及效能 | [性能报告](performance.md) |

pnpm check 在与 HEAD 一致的 005 五个历史 JSON 的 Prettier 检查处停止。ESLint 和质量基线脚本通过，已单独通过全仓类型、测试和 workspace 构建。Tests  467 passed | 3 skipped (470)。额外通过原生 Grid 示例的 TypeScript 检查。生产版本在 Chrome/158.0.8127.108、ANGLE (NVIDIA, NVIDIA GeForce GTX 960 (0x00001401) Direct3D11 vs_5_0 ps_5_0, D3D11) 运行。

独立审查 stroke_design_review 核对全部源代码、变更边界、A/B 数据与 Shader、CPU 拾取等价性。测试辅助拆分和扁平化解决新代码深度、文件长度与嵌套三元问题。生产代码没有未解决 P0/P1。旧基础 Shader 变更留在同一 Quad 单 Pass，实际 draw 序列一致。

GPU 与换色相对建议值的偏差、78 ms 初始化样本和定点复测记录均保留。绝对预算及 44 B、62 批、资源归零和正确性检查通过。建议性能值不覆盖硬验收或原始记录。
