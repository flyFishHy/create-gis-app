# @gis-kit/thematic

从 GeoJSON 属性或自定义观测值生成主题图例。包提供精确统计、可解释的分类推荐、确定性配色和规则匹配。SDK 使用纯 TypeScript 和 ESM，可在浏览器与 Node.js 中使用。

## 快速开始

```ts
import { generateLegendFromValues, matchLegendValue } from '@gis-kit/thematic';

const result = generateLegendFromValues([1, 1, 1, 10], {
  field: 'traffic',
  classification: { method: 'quantile', classCount: 4 },
});

if (result.status === 'generated') {
  const match = matchLegendValue(result.legend, 10);
  console.log(match);
}
```

`generateLegend(input, field, options?)` 用于单字段，`generateLegends(input, options?)` 用于批量分析。只需要统计摘要时使用 `analyzeGeoJSON(input, options?)`。调用方已有观测数组时可直接使用 `generateLegendFromValues(values, options?)`。

`matchLegendValue` 可返回 `matched`、`noData`、`unmatched` 或 `invalid`。分类使用实际断点，区间左闭右开，最后一段包含上界。空字符串默认计为缺失，数字字符串默认保留其字符串类型。可用 `data` 选项指定数字字符串解析和哨兵值。

## 嵌套数据

先调用 `extractDataRecords(input, source)`，再把结果传给 `generateLegendFromRecords(extracted, options?)`。提取可显式配置路径、逐层遍历和等值过滤。多指标结构用 `metricKey` 声明指标维度，并按指标分别生成图例。若每个 Feature 在多个时刻有观测，可用全部时刻生成固定色标，然后使用选中时刻的观测匹配；也可仅用选中时刻的样本重新生成图例。

从仓库根目录运行以下命令：

```sh
pnpm --filter @gis-kit/thematic build
node packages/geojson-style-kit/examples/basic.mjs
node packages/geojson-style-kit/examples/time-series.mjs
pnpm --filter @gis-kit/thematic benchmark
```

## 性能场景

基准覆盖单字段、四字段批量、高基数，以及嵌套高低两种过滤比例。顶层场景的规模为 Feature 数，嵌套场景的规模为候选叶子数，每个 Feature 有十个候选叶子。嵌套低过滤保留 90%，高过滤保留 10%。脚本分别记录数据构造、提取和图例生成耗时。每个场景在独立进程执行，峰值 RSS 包含进程基线、输入和输出。

以下为 Windows、Node.js 24.21.0 的一次本地测量，每个单元格为生成耗时（毫秒）和峰值 RSS（MiB）。嵌套两个场景另列提取耗时。

| 场景               |      1 万 |       10 万 |       50 万 |
| ------------------ | --------: | ----------: | ----------: |
| 单字段             | 24 / 51.8 |   40 / 71.7 | 120 / 153.2 |
| 四字段批量         | 52 / 59.2 | 165 / 107.5 | 730 / 290.1 |
| 高基数单字段       | 35 / 58.5 | 116 / 105.7 | 497 / 263.4 |
| 嵌套低过滤         | 15 / 63.8 |  82 / 157.7 | 566 / 371.2 |
| 嵌套高过滤         |  9 / 54.9 |   14 / 94.4 |  66 / 166.0 |
| 嵌套低过滤提取耗时 |     37 ms |      290 ms |    1,084 ms |
| 嵌套高过滤提取耗时 |     27 ms |       80 ms |      464 ms |

设计细节见 [基础设计](../../doc/geojson-style-kit-design.md) 和 [Data Extract 设计](../../doc/geojson-style-kit-dataExtract-design.md)。
