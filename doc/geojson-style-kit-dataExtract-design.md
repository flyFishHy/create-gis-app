# @gis-kit/thematic Data Extract 设计

> 版本范围：v0.1。实现位于 `packages/geojson-style-kit`，由 `@gis-kit/thematic` 根入口导出。

## 1. 目标与边界

通过 `path + iterate + where` 从单个 Feature 或 FeatureCollection 显式提取嵌套观测值。提取层负责定位、展开、过滤与来源追溯。记录可直接交给 [基础设计](./geojson-style-kit-design.md) 定义的图例生成流程。普通 GeoJSON 分析仍只读取顶层自有属性。

数据源配置由普通对象和数组组成，支持 JSON 往返。提取算法只理解路径、条目与上下文键，时间戳和指标名由调用方指定。首版范围限于按层遍历和严格等值过滤，隐式聚合、自动选择最新时间点、复杂表达式和完整 JSONPath 留待独立需求。

## 2. 公共类型与 API

```ts
export type DataPathSegment = string | number;
export type DataContextValue = string | number;

export interface DataIterateStep {
  readonly over: 'entries';
  readonly keyAs: string;
}

export interface DataFilterCondition {
  readonly eq: DataContextValue;
}

export interface DataSourceConfig {
  readonly name: string;
  readonly path: readonly DataPathSegment[];
  readonly iterate?: readonly DataIterateStep[];
  readonly where?: Readonly<Record<string, DataFilterCondition>>;
  readonly metricKey?: string;
}

export interface DataRecord {
  readonly source: string;
  readonly featureIndex: number;
  readonly feature: GeoJSONFeature;
  readonly value: unknown;
  readonly context: Readonly<Record<string, DataContextValue>>;
}

export interface DataExtractStats {
  readonly featureCount: number;
  readonly pathFoundFeatureCount: number;
  readonly emittedFeatureCount: number;
  readonly recordCount: number;
  readonly filteredRecordCount: number;
}

export interface DataExtractResult {
  readonly source: string;
  readonly metricKey?: string;
  readonly records: readonly DataRecord[];
  readonly statistics: DataExtractStats;
}

export type RecordLegendResult = LegendResult & {
  readonly extraction: DataExtractStats;
};

export function extractDataRecords(input: GeoJSONInput, source: DataSourceConfig): DataExtractResult;
export function generateLegendFromRecords(extracted: DataExtractResult, options?: GenerateLegendOptions): RecordLegendResult;
```

`name` 为数据源和图例字段提供稳定标识。Feature 索引从零开始，单个 Feature 的索引为零。记录引用原 Feature 和原始值，保留几何引用。每条记录有独立的上下文对象。统计、生成图例和匹配不会写入输入对象，图例结果只保留提取计数。

## 3. 提取语义

### 3.1 路径

路径相对于每个 Feature 根对象。路径须包含至少一个段。普通对象只接受字符串键，数组只接受非负安全整数索引且必须小于数组长度。对象键 `'0'` 与数组索引 `0` 分属两种段类型。每一段只允许访问自有属性，跳过数组空槽和继承属性。中间值无法继续访问时，路径查找失败。

终点自有属性的值即使为 `null` 或 `undefined`，也算路径命中。省略 `iterate` 或传空数组时，整个终点值就是一条候选观测。启用遍历后，终点为 `null` 或其他非容器时，该分支没有候选叶子。

### 3.2 逐层遍历

每一步展开一层。普通对象按 ECMAScript 自有可枚举字符串键顺序展开，数组按升序展开自有索引，跳过空槽与附加属性。遍历按 Feature 输入顺序和深度优先顺序输出。每一步将对象键（字符串）或数组索引（数字）写入 `context[keyAs]`。空容器和无法展开的中间节点产生零个候选叶子。最后一步的每个条目值是一条候选观测，包括对象、数组、显式 `null` 和非有限数值。叶子是否有效由后续统计决定。

### 3.3 提前过滤与计数

`where` 对上下文做严格等值比较，多条件取 AND。数组索引 `1` 与对象键 `'1'` 不相等。配置校验确保每个过滤键都在 `iterate` 中声明。遍历绑定某个键时立即检查相应条件。分支一旦确定不匹配，后续只按剩余层数统计候选叶子数，跳过上下文构造、后续条件检查和 `DataRecord` 分配。共享一个分支的多个过滤失败原因只计一次，过滤统计按叶子累计。

| 计数 | 定义 |
| --- | --- |
| `featureCount` | 输入 Feature 总数。 |
| `pathFoundFeatureCount` | 成功解析到路径终点的 Feature 数，包含空容器和显式空值。 |
| `emittedFeatureCount` | 过滤后至少输出一条记录的 Feature 数，每个 Feature 最多计一次。 |
| `recordCount` | 过滤后输出的记录数，等于 `records.length`。 |
| `filteredRecordCount` | 因 `where` 排除的候选叶子数。路径不存在、空容器和遍历失败的分支没有候选叶子。 |

例如某个 Feature 的路径存在，第一层条件排除了一个分支，而该分支在剩余层中有两个叶子。此时路径命中数为 `1`，输出 Feature 数和记录数均为 `0`，过滤数为 `2`。如果同一分支在剩余层里是空对象，过滤数为 `0`。计数满足 `emittedFeatureCount <= pathFoundFeatureCount <= featureCount`，候选叶子总数等于 `recordCount + filteredRecordCount`。

### 3.4 配置及错误

沿用基础设计的 `GeoJSONStyleError`。未知根类型和非法 GeoJSON 结构分别使用 `UNSUPPORTED_INPUT` 与 `INVALID_GEOJSON`。`name` 或 `keyAs` 为空白、路径段类型非法、`keyAs` 重复、未知遍历操作符、未知过滤键、非法比较值或 `metricKey` 未声明为遍历键时，抛出 `INVALID_OPTIONS`。

`where` 只接受自有键，每个条件只允许一个 `eq`，比较值须为字符串或有限数值。路径容器与段类型不匹配时视为数据未命中。输入和上下文字典中的 `__proto__`、`constructor` 等键按普通自有键处理。

## 4. 记录分析与指标隔离

`generateLegendFromRecords` 接收完整提取结果，使用 `extracted.source` 作为字段名，将 `extracted.statistics.featureCount` 作为原始 Feature 数，将过滤后的记录数作为 `sampleCount`。记录原值直接交给共享的值归一化与分类逻辑。路径缺失、空容器和被过滤的叶子不产生观测，输出的显式 `null` 会计入 `nullCount`。成功和跳过结果均返回提取统计 `extraction`。

包含多个指标的结构必须在 `DataSourceConfig.metricKey` 声明标识指标的上下文键。提取 API 可以返回多个指标供调用方查看。生成图例前检查该键在输出记录中只有一个严格相等的值，混入第二个指标即抛出 `INVALID_OPTIONS`。调用方可以为每个指标分别配置 `where` 并独立提取。省略 `metricKey` 适用于调用方已保证单指标的数据源。SDK 无法从任意对象键推断量纲和语义。时间维度可以跨时刻分析同一指标。

## 5. timeSeries 示例

示例用同一份数据展示两种用途。固定色标按全部时间点的观测生成，选中时刻只更新参与匹配的值。单时刻统计以该时刻的观测单独生成图例。两条路径都明确筛选同一个指标。

```ts
import {
  extractDataRecords,
  generateLegendFromRecords,
  matchLegendValue,
  type DataSourceConfig,
  type GenerateLegendOptions,
  type GeoJSONInput,
} from '@gis-kit/thematic';

const morning = '2026-10-28T10:00:00+08:00';
const noon = '2026-10-28T12:00:00+08:00';
const geojson: GeoJSONInput = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'A',
      geometry: null,
      properties: {
        timeSeries: {
          [morning]: { availability: 80, failures: 4 },
          [noon]: { availability: 95, failures: 1 },
        },
      },
    },
    {
      type: 'Feature',
      id: 'B',
      geometry: null,
      properties: {
        timeSeries: {
          [morning]: { availability: 90, failures: 2 },
          [noon]: { availability: 100, failures: 0 },
        },
      },
    },
  ],
};

const source: DataSourceConfig = {
  name: 'availability',
  path: ['properties', 'timeSeries'],
  iterate: [
    { over: 'entries', keyAs: 'time' },
    { over: 'entries', keyAs: 'metric' },
  ],
  metricKey: 'metric',
  where: { metric: { eq: 'availability' } },
};
const options: GenerateLegendOptions = {
  title: '可用率 (%)',
  role: 'numeric',
  classification: { method: 'equal-interval', classCount: 2 },
};

// 固定色标使用全部时刻。样本数为 4，断点为 [80, 90, 100]。
const allTimes = extractDataRecords(geojson, source);
const fixed = generateLegendFromRecords(allTimes, options);

const atNoon = extractDataRecords(geojson, {
  ...source,
  where: { ...source.where, time: { eq: noon } },
});

// 时刻切换时复用固定断点，按 featureIndex 将颜色关联回原 Feature。
if (fixed.status === 'generated') {
  const matches = atNoon.records.map(({ featureIndex, value }) => ({
    featureIndex,
    match: matchLegendValue(fixed.legend, value),
  }));
  console.log(matches);
}

// 单时刻图例的样本数为 2，断点为 [95, 97.5, 100]。
const noonOnly = generateLegendFromRecords(atNoon, options);
console.log(noonOnly);
```

固定色标的区间计数描述全部时间点的样本分布，单时刻图例的区间计数描述该时刻的样本分布。示例使用以时间戳和指标名为键的对象，选定时刻后每个 Feature 最多输出一条指标记录。如果调用方选择的数据源对一个 Feature 仍有多条记录，由调用方显式决定使用哪个观测。

## 6. 性能与实现顺序

设 `N` 为 Feature 数、`L` 为路径段数、`V` 为遍历检查的对象条目和数组槽位总数、`D` 为展开层数、`R` 为过滤后记录数。配置校验后可按 `keyAs` 索引条件，每绑定一层最多检查一次。最坏时间为 `O(NL + V + R(D + 1))`，提前排除的子树仍可能为精确计数访问其后代。输出占用 `O(R(D + 1))`，不复制 Feature、geometry 或完整 properties。

遍历使用深度优先工作状态，额外工作空间为 `O(D + A)`，其中 `A` 是当前路径上为枚举容器持有的键表总长。高深度实现须避免依赖 JS 调用栈大小。过滤分支只沿用计数遍历。记录分析阶段对输出记录逐条累计频数，无需再物化一份完整值数组，复杂度见基础设计。首版使用同步内存 API，测试分别记录提取与分析的耗时和峰值内存。

先完成基础子包和值分析，再增加提取、记录入口和示例。配置校验、路径、遍历及计数可先放在 `src/data-extract.ts`，测试沿用 `test/`。复用包内的输入检查、错误类型和算法。

## 7. 验收

- 对单 Feature、空集合、顶层属性、数字数组索引、多层对象键、稀疏数组、继承属性与特殊键验证输出。检查缺失路径、终点空值、空容器及不可展开的中间节点。
- 校验严格等值与多个 AND 条件。用只在叶子过滤的参考结果对比提前过滤后的输出、顺序和计数，覆盖提前剔除后包含多个叶子、零叶子、同一 Feature 部分分支失败和全部记录被过滤。
- 验证输出记录沿用原 Feature 和 geometry 引用，上下文彼此独立，整个输入保持原样。
- 固定色标和单时刻示例验证样本数、断点、规则匹配结果及来源索引。验证不同指标混入同一图例时报错，缺失路径与显式 `null` 的统计有区别。
- 嵌套场景按 **1 万、10 万、50 万**候选叶子分别测试低与高过滤比例，记录 Feature 数、展开深度、候选叶子数、实际输出数、耗时和峰值内存。覆盖高基数指标并与基础设计的普通字段场景一起记录。
