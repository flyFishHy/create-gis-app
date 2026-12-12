# 集成验收与终审

R1/D1/P1 · 2026-12-12 · main 187c780 → codex/temporal-grid-v1。运行环境见 node.md、browser.md。根目录执行，命令的起止时间及退出码见同名 txt，原始输出见 log。用户新增 GitHub 提交授权见 plan.md。未放宽质量脚本或配置。

## 轮次

- 基线 base 106 通过，baseline 退出 1。首次集成 finalcheck 退出 1，finaltest 496 通过 3 跳过，finaltype、finalbuild 通过。独立执行 fl、fq 退出 0，fp 退出 1。旧 005 文件告警与基线相同。
- 复审修正 signal 校验与慢帧测试。jlint 的漏导入和函数长度见 jlint2 复验，jstrict 通过。junit 76 项通过，endcheck 仍在格式检查退出 1，前置 lint 与质量检查成功。质量报告和基线同为 265 个历史错误、59 个警告。endtype、endbuild 退出 0，endtest 78 文件共 497 通过 3 跳过。ESM 与声明见 packages/spatial-analysis/dist/index.d.ts、worker/index.d.ts，core tsconfig 无 DOM。未安装 SonarJS，认知复杂度人工审查。新增源及测试的圈复杂度、长度、深度、参数与回调上限另见 dstrict、ees、jstrict、g3lint、jlint2、hfinal。
- 旧公共行为见 oldgrid（含 2×2、L/T、过滤、跨 Chunk、上下文恢复与资源测试）、oldbuild 与 oldvue（静态图例、拾取、Workspace）。后续变更仅 temporal client 与测试，未触及这些旧路径。WebGL 生产预览在沙箱外使用仓库独立临时 Chrome profile。初次沙箱内 preview 目标崩溃，preview2 成功。demo.png 是首屏检查截图。390×844 DPR 2 的 Chrome 设备模拟使用键盘右键前进一小时、焦点保持、无横向超出，见 mobile.log，后续 signal 预检不改变页面布局。
- 生产 Chrome 实测见 jverify、endmatrix。触发方式为 Vite dist HTTP 服务下 /preview/temporal.html?test。先打开真实路测，再执行控件与测试事件。完整指标、样本和限制见 browser.md 和 node.md。早期矩阵 matrix 因 GeoJSON NaN 与无掩码 Packed 缺失语义不同中止，显式转换 null 后 matrix2 完成。上下文丢失首次恢复测试在事件分发未结束时请求恢复，hpreview 等不到恢复，关闭测试专用进程后改到下一帧并加超时，hverify 与 jverify 通过。首轮 smoke 提交重入失败，页面初始化时注册快照监听后复验通过。
- 追踪按同编号 FR/NFR、AC、D 与 tasks.json，逐项见 delivery.md。TG-00 至 TG-08 已提交检查点。TG-09 完成技术验证，仓库原有格式阻断后续门禁。TG-10 按设计 §13 与 Skill Deliver 执行 partial 报告，不把未解锁任务或 G4–G7 标为通过。

## 独立审查

Full 独立上下文 final_review 覆盖基线至当前的两个包目录所有已跟踪和新增文件、运行证据、公共 API、资源所有权和兼容性。自审与独立复审均无未处理 P0/P1。

| 编号 | 优先级 | 证据及影响 | 处置 |
|---|---|---|---|
| R1 | P2 | temporal-client.ts 无类型 JS 畸形 signal 在打开失败后可能遗留 Worker | checkedSignal 在分配前校验，temporal-worker.test.ts 复验未创建 Worker、未占定时器且旧请求继续，独立复审关闭 |
| R2 | P2 | temporal-checks.mjs 缺主动慢帧与页面隐藏验证 | slowFrame 延迟 1115.5ms 仅 1 次查询，模拟 visibilitychange 后无追赶，独立复审关闭 |
| R3 | P3 | Node 50 万均匀时间 1h 热查询未达到提速建议 | 两趟排序已明显减少乱序行号恢复成本，保留未达项，详见 delivery.md |

正式 G5/G6 前置未满足。G7 未通过，不将历史门禁替换为增量通过。