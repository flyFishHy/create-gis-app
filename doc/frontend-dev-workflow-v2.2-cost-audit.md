# frontend-dev-workflow-v2.2 成本审计

审计对象 `.workflow/runs/layer-style-v1` · 2026-12-24 · 只读核查，时间均为 UTC。

## 1. 执行摘要

主会话与独立设计审查共记录 **104 次用量增量，输入 9,542,598 Token，其中缓存输入 9,351,035，输出 37,818**。主会话单次输入从 15,814 增至 152,125，约 9.62 倍。执行阶段占总输入 67.9%。累计输入包含每轮携带的上下文，缓存输入占 98.0%。Plus 五小时额度的扣减公式、实际扣减比例及金额均为 **UNKNOWN**。

归档有 4 个已完成任务，1 个修复任务中断。工作区生产代码涉及 10 个文件，新增 556 行、删除 84 行。可直接定位的额外工作来自分开检查质量规则、输出截断后补读、反复生成和保存工作流记录。各项单独消耗的 Token 和额度为 UNKNOWN。

## 2. 数据边界与实际统计

|数据|观察值|证据|
|---|---:|---|
|主会话 / 独立审查|1 / 1|本地会话 JSONL，见下方定位|
|模型用量增量|91 / 13|去重后的 token_count|
|工具调用|89 / 10 次 exec，另有 4 次协作调用|custom_tool_call、function_call|
|命令日志|46 条，5 条退出码非零|logs/*.log 首行|
|显式文件读取|242 次，121 个路径|工具参数中可识别的文件读取，§4|
|归档|170 个文件，1,644,185 字节|运行目录递归文件统计|
|任务 / 可信检查点|4/5 完成，8 个检查点|state.json、execution.jsonl|
|生产改动|10 个文件，+556 / −84|Git HEAD 与当前工作区，§7|

原始记录位于用户目录 `.codex/sessions/2026/12/24/`。主文件名含 `01a2a7d0-fecb-78e3-8965-055d6ca30f78`，独立审查文件名含 `01a2a7d7-41d6-7b00-ac1c-958402cb365e`。主会话取 11:30:31 启动至 12:05:57 中断前，审查取 11:37:12 启动至结束。排除后续额度问答及本次审计。主会话最后用量快照在 12:04:36，之后至中断的额外模型用量为 UNKNOWN。

以下用 **E0–E88** 表示主会话的 exec，**E89–E98** 表示独立审查的 exec。各会话按 JSONL 中 `response_item.payload.type=custom_tool_call` 出现顺序编号，审查接续主会话编号。工具输出按 call_id 对应。日志名省略 `logs/` 和 `.log`。

## 3. 模型调用分布与上下文增长

按会话取 `event_msg.payload.info.total_token_usage` 相邻差值。主会话 92 条、审查 14 条 token_count，各有一次累计值重复。去重后每次输入增量均与 last_token_usage.input_tokens 一致。下表按用量事件计数。包括无用量记录的请求、服务端重试在内的模型调用总数为 **UNKNOWN**。

|阶段|用量增量次数|输入|其中缓存输入|输出|
|---|---:|---:|---:|---:|
|Requirement，含启动|18|802,102|749,731|4,428|
|Design 主会话|13|962,270|940,261|5,362|
|Design 独立审查|13|606,220|555,718|2,276|
|Plan 单独可归属|0|0|0|0|
|Execute，含跨阶段调用|55|6,480,238|6,419,087|24,907|
|Verify|5|691,768|686,238|845|
|合计|104|9,542,598|9,351,035|37,818|

以 execution.jsonl 的 seq 2、3、4、5、14、15、17、18 为时间边界，按事件时间归入后续阶段。E29 同一调用完成 G2、计划和启动任务，E77 同一调用处理 G5 失败、改计划和启动修复。Plan 独占用量为 UNKNOWN，表中 0 表示无独立采样。最终 Review、Deliver 尚未进入。主会话小计 8,936,378 输入、8,795,317 缓存输入、35,542 输出。两会话合计未缓存输入 191,563，缓存输入已包含在输入中。

|主会话采样时间|单次输入 Token|累计输入 Token|
|---|---:|---:|
|11:32:30|15,814|15,814|
|11:36:10|63,667|802,102|
|11:41:00|85,187|1,764,372|
|11:49:07|104,523|3,584,550|
|11:56:46|129,027|5,938,359|
|12:04:36|152,125|8,936,378|

主会话单次输入序列没有下降，阶段切换后继续增长。独立审查从 15,281 增至 64,678。主会话 35 次、审查 1 次工具输出含 `truncated` 标记。E2–E5 连续截断并补读需求阶段材料。各文件实际进入模型的 Token、截断损失和缓存计费权重均为 UNKNOWN。

## 4. Skill 加载与文件访问

统计可定位到具体路径的 Get-Content、Read-SkillFile 和批量读取参数，展开已知变量、列表及设计文档通配符。每次指定一个文件计一次，切片也计一次。排除 rg 搜索、目录枚举、脚本内部文件访问、工具间接加载及未解析路径。此口径统计读取请求，包含重复切片，不代表完整文件全部进入上下文。实际文件系统读取总数为 UNKNOWN。

|类别|读取|不同文件|重复读取|重复文件数|
|---|---:|---:|---:|---:|
|Skill|70|35|35|22|
|src 路径|88|39|49|13|
|其他|84|47|37|21|
|合计|242|121|121|56|

Skill 主会话 55 次，独立审查 15 次。当前文件合计 105852 字节，按读取次数加权为 239596 字节。加权值按整文件计算，实际返回字节及 Skill 专属 Token 为 UNKNOWN。独立审查需自行核对原文，其 15 次读取均与主会话路径重合。E2–E5 的需求模板和阶段反复读取可通过一次提取必填字段减少。门禁按阶段切片，模板校验和状态生成交给脚本。E76 已读取 Review 阶段内容，当时 G5 尚未通过，可延迟。

### Skill 文件清单

路径相对 `.agents/skills/frontend-dev-workflow-v2.2/`。字节数取审计时磁盘文件。

|文件|字节|次数|E 编号|
|---|---:|---:|---|
|CONSTITUTION.md|2223|2|1,90|
|core/change-control.md|3005|1|20|
|core/quality-gates.md|8061|6|2,9,20,72,90,91|
|core/workflow.md|5754|2|1,90|
|execution/autonomous.md|6187|4|8,9,22,76|
|execution/tracking.md|13070|2|2,3|
|phases/01-requirement.md|5838|4|2,3,4,5|
|phases/02-design.md|5706|2|9,90|
|phases/03-plan.md|4838|1|20|
|phases/04-execute.md|6538|2|27,28|
|phases/05-verify.md|4308|1|72|
|phases/06-review.md|4436|1|76|
|profiles/gis.md|502|2|11,91|
|profiles/monorepo.md|320|2|11,91|
|profiles/typescript.md|362|2|11,91|
|profiles/vue3.md|414|2|11,91|
|SKILL.md|6628|2|0,89|
|standards/anti-patterns.md|2260|2|5,91|
|standards/architecture.md|1878|2|11,91|
|standards/coding.md|3328|1|27|
|standards/complexity.md|3088|1|27|
|standards/review.md|2703|2|11,89|
|standards/testing.md|3218|1|20|
|templates/attempt.json|990|1|27|
|templates/design.md|911|2|9,91|
|templates/event.jsonl|304|3|2,3,4|
|templates/integration.md|998|1|72|
|templates/plan.md|814|1|20|
|templates/progress.md|286|3|2,3,4|
|templates/project-profile.md|1517|1|5|
|templates/requirement.md|1169|4|2,3,4,5|
|templates/state.json|1000|3|2,3,4|
|templates/task-result.md|938|1|27|
|templates/tasks.json|852|1|20|
|workflow.config.json|1408|2|1,90|

### 重复读取源码

|路径|当前字节|次数|E 编号|
|---|---:|---:|---|
|packages/adapter-ol/src/layers/common/create-layer-handle.ts|6348|2|24,93|
|packages/adapter-ol/src/layers/geojson/geojson-layer.ts|4646|4|23,60,78,93|
|packages/adapter-ol/src/layers/geojson/vector-data-sync.ts|2963|3|37,38,93|
|packages/adapter-ol/src/layers/geojson/vector-styling.ts|9258|8|7,16,28,56,68,78,81,93|
|packages/adapter-ol/src/tools/install-ol-tools.ts|23555|11|13,15,21,26,37,41,51,56,57,71,92|
|packages/adapter-ol/src/tools/measurement-display.ts|14034|5|14,31,41,60,95|
|packages/adapter-ol/src/tools/tool-default-style.ts|4044|7|47,53,76,80,81,82,86|
|packages/adapter-ol/src/tools/tool-interaction-session.ts|2851|3|50,56,93|
|packages/adapter-ol/src/tools/tool-result-index.ts|2740|4|13,44,50,92|
|packages/adapter-ol/src/tools/tool-result-style.ts|2941|3|48,53,78|
|packages/adapter-ol/src/tools/tool-targets.ts|6076|5|15,23,28,71,92|
|packages/core/src/layers/layer-instance.ts|21996|4|16,26,94,95|
|packages/ui-vue/src/features/layer-manager/BaseStyleEditor.vue|10455|3|66,67,74|

E56、E57 在相邻调用中读同一安装文件的不同片段。E80–E82 连续读取默认色模块，E86 再读修改结果。新版本复查与同版本补读的精确拆分为 UNKNOWN。其余重复文件如下，路径相对仓库，日志名相对运行目录。

|文件|当前字节|次数|E 编号|
|---|---:|---:|---|
|.workflow/project-profile.md|1415|3|2,3,4|
|design.md|3006|2|90,98|
|logs/a-lint.log|211|2|32,34|
|logs/a-types.log|175|2|32,34|
|logs/b-test.log|577|2|50,51|
|logs/b-types.log|260|2|50,52|
|logs/baseline.log|524|3|13,14,17|
|logs/before2.log|1162|2|36,38|
|logs/c-types.log|260|2|63,64|
|logs/check.log|1434|3|74,75,76|
|logs/complexity-before.log|8121|2|41,44|
|logs/fix-lint.log|498|2|80,81|
|logs/red.log|3033|3|31,32,36|
|doc/layer-style-management-refactor-v1.md|52565|10|2,3,5,6,7,8,23,91,92,96|
|doc/runtime-api.md|46957|3|66,67,68|
|packages/adapter-ol/test/integration.test.ts|59634|5|21,22,41,56,97|
|packages/adapter-ol/test/thematic-editor.test.ts|14206|2|27,28|
|packages/adapter-ol/test/tools/tool-result-style.test.ts|4723|2|47,53|
|packages/ol-vue/test/workspace-workflow.test.ts|10312|2|62,67|
|packages/ui-vue/test/layer-style-editor.test.ts|21389|2|62,66|
|packages/ui-vue/test/ol-tools-ui.test.ts|2900|2|67,70|

## 5. 工具调用和重复验证

99 次 exec 内有 19 次调用轮询助手，部分同时执行读取命令。协作调用为 1 次 spawn_agent、3 次 send_message。46 条命令日志按首行 method 归类，复合命令计一条。累计命令时长 554.981 秒，Vitest 占 185.525 秒。并行、等待及模型推理时间不由这些时长推算。

|类型|日志条数|证据|
|---|---:|---|
|Vitest|10|baseline、red、b-smoke、b-test、b2-test、c-red、c-test、d-test、fix-test、fix2-test|
|浏览器脚本|9|before、before2、b-preview、b2-preview、c-preview、d-preview、fix-preview、fix2-preview、ui1|
|类型检查|8|a-types、b-dev、b-types、b2-types、c-types、d-types、fix-types、fix2-types|
|Lint、配置与质量检查|17|lint、strict、config 相关日志及 check、fix-braces|
|其他|2|diff、fix-format|

按命令字符串精确匹配，10 组重复，共 29 条，首次之后 19 条。以下列出全部组。

- `a-types`、`d-types`
- `b-lint`、`b2-lint`、`c-lint`
- `b-preview`、`b2-preview`
- `b-smoke`、`b-test`、`b2-test`
- `b-strict`、`b2-strict`、`c-strict`、`complexity-before`、`fix2-strict`
- `b-types`、`b2-types`、`c-types`、`fix-types`、`fix2-types`
- `c-preview`、`fix-preview`
- `c-test`、`fix-test`、`fix2-test`
- `d-preview`、`fix2-preview`
- `fix-lint`、`fix2-lint`

两组重复 Vitest 分别为 41、47、47 项通过，以及 52、52、52 项通过，均各跳过 3 项。首次之后共 4 次同命令复跑。E50、E55、E61、E79、E85 有代码或测试变更，不能仅凭命令相同认定可以复用。red 和 c-red 分别记录 4、5 个预期失败。check 在质量检查退出，未执行其中的全量测试和构建。

非零退出的另外三条为 before、check、ui1。before 使用 .txt 直接启动 Node，报 ERR_UNKNOWN_FILE_EXTENSION，before2 改用标准输入成功。ui1 在 Vite 依赖优化后遇到 504 Outdated Optimize Dep，动态导入失败。E6、E8、E23 有路径或环境错误，E13、E14、E31、E32、E36、E50、E63、E80 出现日志文件尚不可读或路径错误。精确无效调用总数为 UNKNOWN，混合调用中仍有有效结果。

## 6. 工作流记录成本与增长

|目录或文件|数量|字节|
|---|---:|---:|
|state.json|1|2,221|
|tasks.json|1|12,481|
|execution.jsonl|1|20,323|
|progress.md|1|379|
|fingerprints/|7|548,719|
|before/|49|481,771|
|results/|55|433,486|
|logs/|46|109,294|
|其他文档、浏览器脚本及截图|13|35,511|
|合计|170|1,644,185|

results 内含 6 份 attempt 共 41,250 字节、5 份 result.md 和 44 份 base 副本共 385,598 字节。before、base 和 fingerprints 合计 1,416,088 字节，占归档 86.1%。7 份指纹每份 77,617–78,746 字节。execution.jsonl 有 20 条事件，8 条 CHECKPOINT_COMMITTED，seq 15、17、18 复用相同指纹 f199d4 前缀，仍分别记录快照。P1 四任务扩至 P2 五任务，见 seq 16 与 plan.md。state、tasks 历次文件大小和逐轮净增长为 UNKNOWN，当前目录只保留最终版本。

E10、E12、E25、E29、E39、E77 定义或扩展快照、状态、检查、计划、任务起点、结果和修复逻辑，六次完整工具参数共 18671 字节，包含业务记录与调用代码。E10 的 save 每次派生进度并复读，E29 和 E39 分别保存任务起点与逐轮基准。助手复用已定义函数，确定性记录的生成和写入反复执行。每次重新生成同一份脚本的次数及专属 Token 为 UNKNOWN。

## 7. 代码产出与有效完成任务

当前 HEAD 为 `14fd1925d90ea452c0c4f90a4281b6e53312af36`。用 git diff --numstat HEAD 限定生产路径，另计 git status 中未跟踪生产文件的实际行数。排除测试、文档、归档和临时脚本。

|packages/adapter-ol/src 下的文件|新增|删除|
|---|---:|---:|
|layers/common/layer-binding.ts|4|0|
|layers/geojson/geojson-layer.ts|28|10|
|layers/geojson/vector-styling.ts|59|10|
|tools/install-ol-tools.ts|69|37|
|tools/measurement-display.ts|14|13|
|tools/tool-result-index.ts|16|13|
|tools/tool-targets.ts|15|1|
|tools/tool-default-style.ts（新增）|136|0|
|tools/tool-result-style.ts（新增）|103|0|
|tools/tool-result-visibility.ts（新增）|112|0|
|合计|556|84|

另有 6 个测试文件及 1 个使用文档变更。T-001 至 T-004 的任务检查点为 4–7，T-005 处于 fixing，第二轮已有日志，尚无对应 attempt。fix2-strict 仍报告 53 行，限制为 50。G5 未通过，最终交付完成数为 0。任务完成数按归档状态统计，后续修复影响的最终有效性为 UNKNOWN。

## 8. 根因与 v2.3 优化清单

等级按可观察的成本机制划分。各项可节省额度及预期收益为 UNKNOWN。

|级别|根因及证据|v2.3 建议|
|---|---|---|
|P0|主会话单次输入持续增长，跨阶段沿用历史。§3、E29、E77|在检查点输出可直接恢复的任务摘要，宿主支持时切换上下文。记录每轮输入、缓存和输出，独立审查保留原始证据入口。|
|P0|输出截断后多次补读，需求材料 E2–E5，源码 E80–E82|按章节和符号读取，先返回行号、版本与摘要。记录同版本已读区间，变化后只展开受影响部分。|
|P0|已有设计仍需在会话内逐项拼装模板、计划和记录代码，E10、E25、E29、E39、E77|为已有设计提供核验入口，由脚本生成追踪矩阵及门禁字段，模型负责差异、风险和验收判断。|
|P1|普通 ESLint 与严格复杂度检查遗漏项目质量配置中的 curly、id-length。check 失败后追加 T-005，fix-strict、fix2-strict 又暴露行数问题|首次增量检查同时加载项目质量规则和 Skill 阈值，合并诊断，保留全仓门禁。|
|P1|测试和浏览器脚本重复启动，日志未落盘即查询。§5、E13–E14、E31–E32、E80|按变更和依赖指纹选择复验范围，完成后一次返回退出码和摘要。浏览器先等待依赖优化完成，固定脚本入口。|
|P2|同一阶段保存起点、基准及完整文件清单，§6、E29、E39|按内容哈希保存一次，事件和 attempt 引用共享对象，保留失败历史与可恢复性。|
|P2|状态写入、进度派生、证据核对由临时脚本实现，E10、E39、E77|内置版本化记录工具，统一校验 DAG、检查点和证据引用，记录各次写入字节及命令耗时。|

优先落地用量采集、按需读取和统一质量检查。下一次审计应保存请求 ID、阶段、任务、工具调用 ID、已读行区间、实际返回字节和前后指纹，以便区分同版本重复与必要复查。平台计费数据缺失时继续标记 UNKNOWN。
