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
