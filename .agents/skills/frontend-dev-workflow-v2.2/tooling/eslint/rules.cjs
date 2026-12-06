// 核心规则对象。默认阈值只从 Skill 配置读取；不修改项目 parser/插件。
const defaults = require('../../workflow.config.json').quality;
module.exports = {
  complexity: ['error', { max: defaults.maxCyclomaticComplexity }],
  'max-depth': ['error', defaults.maxDepth],
  'max-lines-per-function': [
    'error',
    { max: defaults.maxFunctionLines, skipBlankLines: true, skipComments: true },
  ],
  'max-lines': ['error', { max: defaults.maxFileLines, skipBlankLines: true, skipComments: true }],
  'max-params': ['error', defaults.maxParams],
  'max-nested-callbacks': ['error', defaults.maxNestedCallbacks],
  'no-nested-ternary': 'error',
};
