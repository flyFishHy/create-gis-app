# 时序属性与轨迹播放进度

## T0 基线与测试场景（2027-01-01，已完成）

分支 `main`，起点 `785ea0a76e956b955aa3260175049aecd7252c58`。Windows、Node v24.21.0、pnpm 12.14.0、Vitest 5.1.0。沿用已安装依赖。原有 52 个工作流文件删除及未跟踪的设计文档均未纳入本次提交。

### 本阶段变更

- [样例](examples/basic-vue/src/temporal-scene.json) 采用顶层 `data`，保留站点、车辆、合成轨迹三层及稀疏输入。
- [OL 测试](packages/adapter-ol/test/playback-track.test.ts) 固化第 2.1 节七行预期值和第 2.2 节同表双层场景。测试中复制车辆层，仅更换图层 ID 并移除 `position`。
- [任务清单](tasks.md) 记录已确认的类型兼容方案及 T0 状态。本阶段未修改生产代码、依赖、空间分析或 UI。

### 验证记录

| 执行项 | 实际结果 |
| --- | --- |
| 添加测试前执行 `pnpm exec vitest run --reporter=dot` | 90 个文件通过，543 项通过，3 项跳过，0 项失败。已有 Ajv strictTypes 警告。 |
| `pnpm --filter @gis-kit/adapter-ol typecheck` | 通过，项目引用包含 Core。 |
| `pnpm exec tsc --noEmit -p tsconfig.test.json` | 通过。 |
| `pnpm exec eslint packages/adapter-ol/test/playback-track.test.ts --max-warnings 0` | 通过，0 警告。 |
| `pnpm exec prettier --check examples/basic-vue/src/temporal-scene.json packages/adapter-ol/test/playback-track.test.ts` | 两个文件均通过。 |
| 首次执行 `pnpm exec vitest run packages/adapter-ol/test/playback-track.test.ts` | 2 项通过，2 项按预期失败，具体原因见下文。 |
| 补充七行复算及条件跳过后执行同一命令并加 `--reporter=verbose` | 3 项通过，2 项条件跳过，0 项失败。 |
| `git diff --check` 和 `git diff --cached --check` | 通过。 |

七行预期值由输入端点、状态行和图例独立复算。5000 ms 时 S1 为 -102、红色，V1 经度 108.95、速度 20、状态 moving，T1 经度 108.95。回到 0 ms 时 S1 为 -85、绿色，V1 经度 108.94、速度 10，T1 尚无位置。实际 OL 已验证双层 Feature 相互独立，固定层经度 108.93，移除车辆层后原表仍 ready，固定层 Feature 身份保持不变。

### 未通过的播放行为与后续入口

- 完整场景在 `normalizeGeoJSONConfig` 抛出 `CONFIG_INVALID`，路径 `source.type`，当前 `trace-only` 缺少基础源。仅对该明确错误条件跳过。T5 移除该分支并验证实际七帧、颜色、无几何时不可选及回拖。
- 双层场景初始化成功，首次定位因缺少 `app.time.seek` 失败。仅在应用没有 `time` 成员时跳过。T3 接入时钟后移除临时类型守卫，T5 完成位置与属性同时采样、移除后继续播放的验收。
- 七行复算不代表 SDK 已播放，真实浏览器像素及性能验证留在 T7。

下一阶段为 T1。确认后从 Core 配置类型、递归校验、Schema 及 A01–A02 开始，复用本阶段样例，保持现有 GeoJSON 来源保证。
