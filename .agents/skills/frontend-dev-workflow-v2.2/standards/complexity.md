# 量化复杂度规范

默认阈值如下，作为新增代码的强默认 SHOULD 规则。未经批准的新增违规不得通过 G4。实际 ESLint 配置必须与生效阈值一致；项目可收紧，不可由 AI 私自放宽。

| ID | 检查项 | 默认 | 工具 |
|---|---|---:|---|
| CODE-001 | 函数有效行数（跳过空行、纯注释行） | 50 | max-lines-per-function |
| CODE-002 | 文件有效行数（同上） | 400 | max-lines |
| CODE-003 | JS/TS 代码块嵌套 | 3 | max-depth |
| CODE-004 | 圈复杂度 | 10 | complexity |
| CODE-005 | 认知复杂度 | 15 | sonarjs/cognitive-complexity（可选插件） |
| CODE-006 | 函数参数 | 4 | max-params |
| CODE-007 | 回调嵌套 | 3 | max-nested-callbacks |
| CODE-008 | 嵌套三元 | 禁止 | no-nested-ternary |

详细计数以所用 ESLint 版本规则为准，不等同于 DOM/template 层级。Vue SFC 需项目配置正确的 parser；文件长度和模板复杂度还需审查，不能假定 core 规则覆盖所有 template。SonarJS 未安装时记录 NOT_RUN 并做认知复杂度人工审查，不能报告量化通过；若该规则是项目必要机器检查则需补齐或申请批准替代。文件/函数超过阈值优先按真实职责重组，而非为了数字拆成跳转链。测试、生成代码、算法热路径可能有必要例外：明确规则 ID、符号/文件、理由、影响、批准与到期复查；不允许全局关闭。

## 具体计数与处理

| 规则 | 常见违规 | 合理修正 |
|---|---|---|
| CODE-001 / 002 | 单个函数混合多个职责 | 按可独立说明的业务职责拆分，保留紧密算法步骤 |
| CODE-003 | 多层 if/for 包裹主要逻辑 | Guard Clause、早返回、简化条件 |
| CODE-004 / 005 | 一个函数承担多种状态或路径 | 提取有意义的状态转换或领域策略；少量分支不强行模式化 |
| CODE-006 | 一组无语义的布尔参数 | 明确命名、必要时稳定参数对象 |
| CODE-007 | 多层异步回调 | async/await、具备语义的独立操作，保持错误传播 |
| CODE-008 | 三元表达式再嵌套三元 | 显式条件分支或清晰的映射 |

```ts
// 反例：每层条件都增加阅读成本
function update(layer: Layer | null) {
  if (layer) {
    if (layer.visible) {
      if (layer.source) {
        if (layer.source.ready) render(layer);
      }
    }
  }
}
// 推荐：不引入无意义 helper
function updateVisible(layer: Layer | null) {
  if (!layer?.visible || !layer.source?.ready) return;
  render(layer);
}
```

检查步骤：读取默认配置及项目收紧值 → 核对 `eslint --print-config` 实际结果 → 同规则运行基线与当前范围 → 对照诊断定位 → 修正真实职责 → 重验。没有 SonarJS 时人工审查不能声称数值 15 已自动通过。计数由真实工具版本决定；阈值不等于缺陷严重度。

例外记录：规则 ID、文件/符号、实际值、理由（如测量证明热路径拆分不合适）、影响、替代证据、批准来源、复查条件。批准必须具体，不能整仓豁免。
