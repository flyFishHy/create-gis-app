# Basic Vue 路测网格

- Workflow 2.2.0，Fast，自主。HEAD 38707ba，启动时工作区干净。
- 当前状态 partial，F.05。示例实现和验收通过，根组合格式门禁受既有资料影响。用户要求将 Grid WebGL 接入 basic-vue，并提供接近真实分布的模拟数据。

## G1–G3

现有 createOLExtensionsPlugin 已注册 Grid，现有 opt-in 使用扇区列表聚合频点。改动限同一示例，保留公开插件、SDK、配置和生命周期接口，使用 Fast。默认从本地模拟路测 GeoJSON 创建原生 Grid，旧总览使用单独参数与原存储键。更新 Grid 存储键以使旧试验数据不掩盖新默认。固定种子生成沿近似道路的多车次采样，信号与小区距离、遮挡和负载相关。数据属于模拟样本。

- AC-001，默认入口加载 Grid、Sector 和本地 GeoJSON，真实 Worker 下载和聚合。
- AC-002，数据可复现，路测采样具空间连续性，指标有明确单位和合理差异，报告样本数与格数。
- AC-003，生产浏览器验证图例、样式、过滤、属性、跨层拾取与配置往返。旧总览仍可进入。
- AC-004，执行根仓检查和受影响测试；既有基线问题与新增诊断分开。

T-001 复用现有示例、官方集合入口和生产 Chrome runner。检查包括固定种子文件校验、聚合 SDK 对照、示例 TypeScript/Vite 构建、真实 Chrome 动作和 diff。Fast 无需结构化任务状态或独立审查。

## 实际改动与核对

默认场景显示 100 EPSG:3857 投影米的路测网格，扇区和其他本地参考图层可按需打开。现有官方集合入口负责注册 Grid 和 Sector。旧总览使用 `?demo=overview` 和原总览浏览器存储键。新 Grid 演示用 `grid.v2` 键启用新的专用数据。审查范围为 basic-vue 的配置、生成器、fixture、生产用例和 README。

## 验证与审查

| 检查 | 退出码 | 实际结果 |
|---|---:|---|
| fixture 再生成与 SDK 聚合 | 0 | 字节哈希相同。5,052 点、422 格、12 条路线、34 个车次、378 条吞吐量缺测，见 [数据统计](fixture.log)。 |
| 示例 ESLint、Prettier、vue-tsc、Vite | 0 | 最终配置和构建通过，见 [构建](build-final.log)。 |
| 生产 Chrome / 默认路测场景 | 0 | Worker 实际请求专用 GeoJSON，核对点数、格数、RSRP、网格默认可见、扇区可切换，验证过滤、样式重置、点击、属性及有效和无效配置导入。见 [浏览器证据](browser.log) 和 [截图](preview.png)。一次启动期间 DevToolsActivePort 锁定，原构建不变重试通过。 |
| 完整 Diff / 自审 | 0 | git diff --check 通过。代码、资产和测试随示例交付。 |
| 根 pnpm check | 1 | Lint 和仓库既有质量基线通过。根格式校验报 005 run 的五个历史浏览器 JSON，与修改前执行 format:check 的结果一致。见 [根检查](pnpm-check.log)。 |

## 门禁

G1–G3 完成。G4 的本次实现、示例检查和生产浏览器验收通过。G5 的根组合门禁仍受旧格式文件影响。G6 示例范围自审已执行，未发现阻断缺陷。G7 按 partial 交付，旧证据保持原样。


