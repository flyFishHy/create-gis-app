# ESLint 接入（非独立配置）

`rules.cjs` 是真实可加载的核心规则对象，默认 error；兼容项目现有 ESLint 8 legacy 与 flat config 的接入方式。它不包含 parser、插件或完整 recommended 配置，不单独执行，也不自动安装依赖。使用实际 ESLint 版本验证规则。下面路径假设 Skill 位于 `.agents/skills/`。

## ESLint 8 legacy (.eslintrc.cjs)

在现有配置的 rules 合并（保留现有配置，检查冲突）：

```js
const fdwRules = require('./.agents/skills/frontend-dev-workflow/tooling/eslint/rules.cjs');
// 在现有 module.exports.rules 中合并：
// rules: { ...existingRules, ...fdwRules }
```

## Flat config (eslint.config.mjs)

```js
import fdwRules from './.agents/skills/frontend-dev-workflow/tooling/eslint/rules.cjs';
// 将以下对象放入现有 config 数组的适当位置，确保 parser 已配置：
// { files: ['**/*.{js,mjs,cjs,ts,tsx,jsx,vue}'], rules: fdwRules }
```

项目已启用 TypeScript ESLint 插件时，在对应 TS/SFC 配置加入 `@typescript-eslint/no-explicit-any: 'error'`；已启用兼容 SonarJS 插件时加入 `sonarjs/cognitive-complexity: ['error', 15]`。没有插件不得直接添加未注册规则。循环依赖可复用项目已有 dependency-cruiser 等配置。Vue parser 与模板规则独立核对。

检查 `eslint --print-config <实际源文件>` 确认规则最终生效，执行项目本地 ESLint 命令（例如 `pnpm exec eslint <实际路径>`，仅在真实使用 pnpm/ESLint 时），保留诊断。不要用 --fix 全仓改动。老项目先同配置采集基线，若 error 导致全仓历史失败则记录 FAIL 与历史问题，采用经批准的增量验证并证明无新增/加重；不能简单使用 warn 或忽略退出码把失败当成功。若项目阈值已收紧，不得被本规则覆盖放宽。可选择复制规则对象到项目配置目录以独立管理版本。

本包不含 ESLint 二进制或依赖，不提供自动增量对比工具；Agent 需执行和核对实际诊断。规则参考：https://eslint.org/docs/latest/rules/ 。
