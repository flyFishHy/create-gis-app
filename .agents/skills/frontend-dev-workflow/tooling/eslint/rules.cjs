// 仅提供核心规则；不改变项目 parser、插件、忽略路径或其他配置。
module.exports = {
  complexity: ['error', { max: 10 }],
  'max-depth': ['error', 3],
  'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
  'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
  'max-params': ['error', 4],
  'max-nested-callbacks': ['error', 3],
  'no-nested-ternary': 'error',
};
