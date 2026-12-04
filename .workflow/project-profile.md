# 项目配置

- 项目 create-gis-app，根目录为当前 Git 工作区。Node 24.21.0、pnpm 12.14.0。TypeScript NodeNext、Vue 3、Vite、OpenLayers 10.11；运行态验收需 WebGL2。
- pnpm workspace 覆盖 packages 与 examples。新插件依赖 Core、OL Adapter、原生扩展。UI 使用公开 Core 能力，原生扩展仍支持独立 OL 接入。
- 按 gis、monorepo、typescript、vue3 profiles 执行。插件使用公开入口、JSON 配置与既有资源作用域。保留用户已有的 skill 和原始设计。
- 仓库 ESLint 质量配置的圈复杂度、嵌套层级、单函数有效行与参数数为 20、4、100、5。工作流新增代码要求为 10、3、50、4，新增代码按更严格值审查，仓库配置保持原值。认知复杂度采用人工审查。
- 基线 pnpm check 在 lint 退出 1。未跟踪的 skill 文件 tooling/eslint/rules.cjs 第 2 行报告 no-undef。后续应保留原命令结果并单独执行受影响范围及其他门禁。

| 检查 | 命令或方法 | 范围 |
| --- | --- | --- |
| Lint 与格式 | pnpm lint、pnpm lint:quality:check、pnpm format:check | 根目录 |
| 类型、测试与构建 | pnpm typecheck、pnpm test、pnpm build | 根目录 |
| 综合 | pnpm check | 根目录 |
| 运行预览 | 使用 basic-vue 与 sector-webgl 的 Vite 生产构建输出，通过浏览器检查 WebGL2、Worker、交互及错误 | 两个示例 |
