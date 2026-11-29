# geojson-style-kit Data Extract 扩展设计

> 文档类型：增量设计文档\
> 基础设计：`geojson-style-kit-design.md`\
> 建议文件名：`geojson-style-kit-dataExtract-design.md`\
> 状态：设计提案；实施前需与现有源码 API 对齐。

## 1. 背景与目标

现有 `geojson-style-kit` 的核心流程是扫描每个 GeoJSON Feature 的顶层
`properties`，统计字段、推荐图例类型、分类并生成
`LegendConfig`。这适合普通字段：

``` json
{
  "type": "Feature",
  "properties": {
    "name": "A-001",
    "population": 12000
  },
  "geometry": null
}
```

但对于嵌套数据，例如
`properties.timeSeries[时间戳][指标名] = 数值`，当前按顶层属性逐字段分析的流程不足以表达其数据结构。

本设计新增通用数据提取层，通过 `path + iterate + where`
把嵌套数据转换成统一的
`DataRecord[]`，然后复用已有的值处理、统计、图例推荐、分类与配色逻辑。

### 设计原则

1.  **增量扩展**：不推翻现有公开 API，不改变普通 GeoJSON 的默认行为。
2.  **不硬编码业务结构**：核心不认识
    `timeSeries`、KPI、时间戳或可用率等业务概念。
3.  **提取与分析分离**：提取层只负责定位、遍历、过滤和输出记录。
4.  **保留来源关系**：每条记录关联原始 Feature、Feature
    索引和遍历上下文。
5.  **配置可序列化**：使用普通对象与数组，不使用函数或动态表达式。
6.  **避免过度设计**：首版不实现完整 JSONPath，不引入通用 ETL
    引擎、插件系统、事件总线或 Manager/Registry。
7.  **不修改输入**：不改写 Feature、properties 或嵌套对象。
8.  **确定性**：相同输入与配置产生相同的记录顺序和结果。

## 2. 与基础设计的关系

本模块是 `geojson-style-kit` 内部新增能力，首版不建议拆成独立 npm 包。

基础设计继续负责：

-   `FieldStats`、`FieldHint`、`LegendConfig`、`ClassificationResult`
-   字段分析、图例推断、数值分类、配色与标签
-   `analyzeGeoJSON`、`generateLegend`、`generateLegends`
-   缺失值、非法值和推荐理由的既有规则

Data Extract 新增负责：

-   `DataSourceConfig` 配置
-   路径解析、对象/数组遍历
-   遍历上下文和简单过滤
-   输出统一 `DataRecord`

``` text
GeoJSON Feature / FeatureCollection
                |
                v
        DataSourceConfig
                |
                v
     Data Extract（新增）
   path -> iterate -> where
                |
                v
           DataRecord[]
                |
                v
     复用现有值统计与推断逻辑
                |
                v
 Classification -> LegendConfig
```

普通字段仍走现有流程。只有需要从嵌套结构提取数据时，调用方才显式使用
`source` 配置。不能让 `analyzeGeoJSON`
默认递归扫描所有嵌套对象，否则容易把普通元数据或配置对象误判为指标。

## 3. 首版范围

### 支持

-   标准 GeoJSON `Feature` / `FeatureCollection`。
-   相对于每个 Feature 的 `path`，支持属性名与数组索引。
-   `iterate` 按层遍历对象条目和数组条目。
-   使用 `keyAs` 将每层的键或索引保存到 `context`。
-   `where` 对 `context` 字段进行简单严格等值过滤；多个条件为 AND。
-   保留
    `null`、字符串、数字、布尔值等原始叶子值，由后续统计逻辑决定是否有效。
-   输出原始 Feature 引用、Feature 索引、值与上下文。
-   对缺失路径、空容器和无效配置定义稳定行为。
-   通过内部共用值统计入口复用现有算法。

### 不支持

-   完整 JSONPath 或任意表达式。
-   `and/or/not` 嵌套条件、正则、函数或动态代码执行。
-   `groupBy`、平均值、最大值、求和等聚合。
-   自动判断业务含义或自动识别时间序列。
-   自动决定地图使用最新值、平均值或最大值。
-   流式处理、Worker、异步迭代。
-   自动生成多指标、多时间维度的地图渲染方案。

这些能力均不属于首版的隐含承诺，应在有真实需求后单独评估。

## 4. 公共类型

### 4.1 路径

``` ts
export type DataPathSegment = string | number;
```

路径相对于**单个 Feature 根对象**，而不是整个 FeatureCollection。

``` ts
['properties', 'population']
['properties', 'timeSeries']
['properties', 'records', 0, 'value']
```

### 4.2 数据源配置

``` ts
export interface DataSourceConfig {
  /** 本次分析数据源的稳定名称。 */
  name: string;

  /** 相对于单个 Feature 的路径。 */
  path: DataPathSegment[];

  /** 对 path 定位到的容器逐层遍历。 */
  iterate?: DataIterateStep[];

  /** 对遍历生成的 context 做过滤；多个条件按 AND 处理。 */
  where?: Record<string, DataFilterCondition>;
}

export interface DataIterateStep {
  /** 当前值必须是普通对象或数组。 */
  over: 'entries';

  /** 将当前条目的键或数组索引保存到 context 的哪个字段。 */
  keyAs: string;
}

export interface DataFilterCondition {
  /** 严格相等，不进行隐式类型转换。 */
  eq: string | number | boolean | null;
}
```

`name` 是必填项，因为嵌套数据不一定对应原始 `properties`
的某个字段；它为统计结果和图例提供稳定标识。

`iterate`
使用明确的步骤数组，而不是字符串路径表达式。每一步只展开一层。对象按自身可枚举字符串键遍历；数组按索引从小到大遍历。`keyAs`
对象条目保存字符串，数组条目保存数字索引。`keyAs` 不能为空或重复。

`where` 只过滤 `context`，不访问整个 Feature，也不直接过滤
`value`。首版只支持 `eq`，多条件为 AND；条件键不存在时，该记录不匹配。

### 4.3 统一记录

``` ts
export type DataContextValue = string | number;

export interface DataRecord {
  /** 对应 DataSourceConfig.name。 */
  source: string;

  /** 原始 Feature 在输入集合中的索引，从 0 开始。 */
  featureIndex: number;

  /** 原始 Feature 引用，不复制、不修改。 */
  feature: GeoJSONFeature;

  /** 最终提取的原始值；有效性由后续分析规则判断。 */
  value: unknown;

  /** 遍历过程中产生的键或索引。 */
  context: Record<string, DataContextValue>;
}
```

`featureIndex` 用于区分集合中不同位置的 Feature，不把业务 `feature.id`
当作唯一标识。`feature` 保留引用，避免每条时间序列记录复制整个
geometry。`context` 只保存遍历元数据，不自动复制 Feature 的其他属性。

### 4.4 提取结果

``` ts
export interface DataExtractResult {
  source: string;
  records: DataRecord[];
  statistics: {
    featureCount: number;
    matchedFeatureCount: number;
    recordCount: number;
    skippedFeatureCount: number;
    filteredRecordCount: number;
  };
}
```

-   `featureCount`：输入中的 Feature 总数。
-   `matchedFeatureCount`：至少成功解析到 `path` 的 Feature 数。
-   `recordCount`：过滤后输出的记录数。
-   `skippedFeatureCount`：因路径不存在或无法按配置遍历而未能提取记录的
    Feature 数。
-   `filteredRecordCount`：已提取但被 `where` 排除的记录数。

这些计数是汇总信息，不为每条异常路径保存诊断对象，以免放大内存占用。实现时必须明确一个
Feature 存在多个遍历分支时如何计数，避免重复累计 `skippedFeatureCount`。

## 5. 配置执行语义

### 5.1 `path`

每个 Feature 独立解析路径。

``` ts
{
  name: 'population',
  path: ['properties', 'population']
}
```

路径存在且值为 `null` 时，仍输出一条 `value: null`
的记录；路径不存在时，该 Feature 不输出记录，并计入跳过统计。

### 5.2 `iterate`

每个步骤对当前节点展开一层条目，按声明顺序执行。

``` ts
{
  name: 'availability',
  path: ['properties', 'timeSeries'],
  iterate: [
    { over: 'entries', keyAs: 'time' },
    { over: 'entries', keyAs: 'metric' }
  ]
}
```

第一层将时间戳写入 `context.time`；第二层将指标名写入
`context.metric`；第二层条目的值成为 `record.value`。`iterate`
完成后，每个叶子值生成一条记录。

空对象或空数组产生零条记录，不视为错误。遇到非普通对象/数组的中间容器时，该分支跳过；错误统计以
Feature 为单位汇总，避免同一 Feature 因多个分支失败被重复计数。

### 5.3 `where`

``` ts
where: {
  metric: { eq: 'Availability Rate (TCH_PDCH Channel)_STD' },
  time: { eq: '2026-10-28 10:00:00' }
}
```

所有条件必须同时满足。使用严格相等，因此数字 `1` 与字符串 `'1'`
不相等。条件键不存在时视为不匹配。首版不支持值范围筛选；如未来需要，应新增明确的值过滤语义，而不是把它混入
`context` 过滤。

## 6. `timeSeries` 示例

### 6.1 提取指定指标的全部时间点

``` ts
const source: DataSourceConfig = {
  name: 'availability',
  path: ['properties', 'timeSeries'],
  iterate: [
    { over: 'entries', keyAs: 'time' },
    { over: 'entries', keyAs: 'metric' }
  ],
  where: {
    metric: {
      eq: 'Availability Rate (TCH_PDCH Channel)_STD'
    }
  }
};

const result = extractDataRecords(geojson, source);
```

每个 Feature 的每个时间点都会形成一条匹配记录。示意结果：

``` ts
{
  source: 'availability',
  featureIndex: 0,
  feature,
  value: 100,
  context: {
    time: '2026-10-28 10:00:00',
    metric: 'Availability Rate (TCH_PDCH Channel)_STD'
  }
}
```

### 6.2 提取指定时间点

在 `where` 中同时指定 `metric` 和 `time`。这样每个 Feature
对该指标最多贡献一条记录，适合分析某个时间点的分布。

### 6.3 提取所有指标

移除 `where`
可以提取所有指标，但**不能直接把不同指标的值放进同一个统计集合**。可用率和失败次数的量纲、语义不同，混合统计没有合理含义。调用方应按
`context.metric` 拆分并分别分析；首版不自动创建多份图例，也不内置
`groupBy`。

## 7. 与现有分析 API 的集成

基础设计已有以下公开 API，普通字段行为必须保持不变：

``` ts
analyzeGeoJSON(input, options?)
generateLegends(input, options?)
generateLegend(analysis, field, options?)
inferLegendType(stats, hint?, options?)
classifyNumericValues(values, options?)
```

### 7.1 新增提取 API

首版明确新增：

``` ts
export function extractDataRecords(
  input: GeoJSONInput,
  source: DataSourceConfig
): DataExtractResult;
```

此函数只负责提取，不计算统计、不推荐图例、不分类、不配色。

### 7.2 复用值统计逻辑

实现时应把现有"对一组值计算统计结果"的逻辑抽成内部纯函数，让普通字段分析和提取记录分析共用同一套算法，不复制出第二套统计模块。

内部可以使用类似的输入抽象（不要求公开导出）：

``` ts
interface ValueAnalysisInput {
  field: string;
  values: unknown[];
  featureCount: number;
  recordCount: number;
}
```

普通字段通常每个 Feature 对应一个值；时间序列可能每个 Feature
对应多条记录。因此必须区分：

-   `featureCount`：涉及的原始 Feature 数。
-   `recordCount`：提取出的记录数。
-   `validCount`：通过现有值处理规则的有效值数。

基础设计中的 `FieldStats.featureCount`
语义应保持兼容。若现有类型无法表达记录数，可先把 `recordCount` 保留在
`DataExtractResult`，不要悄悄改变既有字段含义。

### 7.3 是否新增更高层 API

首版不强制公开 `analyzeDataRecords` 或
`generateLegendFromRecords`。先实现提取 API 和内部统计复用。待
`FieldStats` 中 Feature
数、记录数的语义明确后，再决定是否公开更高层入口。

若后续增加这些 API，必须明确： - `field` 使用
`DataSourceConfig.name`。 - 统计数量表示 Feature 数还是记录数。 -
分类结果描述的是所有记录的分布，还是每个 Feature
最终用于地图渲染的值。 - 如何把分析结果关联回原始 Feature。

## 8. 时间序列统计与地图渲染的边界

提取全部时间值并计算分类断点，不等于确定了每个 Feature
在地图上的最终颜色。

例如同一个小区有多个时间点的可用率。将全部记录用于分类，得到的是所有记录的总体分布；地图着色则必须先确定每个
Feature 当前使用哪个值。

首版允许： - 提取全部时间点并分析总体分布。 - 用 `where`
选定时间点再分析。 - 由调用方在提取前后明确计算每个 Feature
的平均值、最大值等聚合结果。

首版不自动选择最新值、平均值或最大值，也不提供隐式聚合。聚合属于独立的数据处理决策，不应由图例
SDK 擅自推断。

## 9. 错误与边界行为

### 抛出错误

沿用现有 `GeoJSONStyleError`： - 非法 GeoJSON：`INVALID_GEOJSON` /
`UNSUPPORTED_INPUT`。 - `name` 为空、`path` 格式非法。 - `keyAs`
为空或重复。 - `where` 格式错误或使用未支持的操作符：`INVALID_OPTIONS`。

首版不新增大量细分错误码。

### 按数据情况跳过或保留

-   路径不存在：跳过该 Feature 的提取并计数。
-   路径终点为 `null`：保留一条 `value: null` 的记录。
-   空对象或空数组：输出零条记录。
-   不满足 `where`：过滤该记录并计数。
-   叶子值为对象、数组或非法数值：提取层保留原值，后续分析模块按基础设计中的规则处理。

### 输入不变性

-   不写入 `Feature.properties`。
-   不把遍历键写回原始对象。
-   不对原始值做原地转换。
-   `DataRecord.feature` 保留原始引用，`context` 是独立创建的轻量对象。

## 10. 性能与内存

嵌套时间序列可能让一个 Feature
展开为多条记录。首版使用同步、内存内的提取方式，应遵循：

1.  不复制 Feature 或 geometry。
2.  每条记录只保留一个 Feature 引用、一个值和必要的上下文。
3.  不复制完整 `properties`。
4.  不保存完整的中间节点树。
5.  保持对象遍历、数组遍历和过滤顺序确定。
6.  用基准测试测量普通字段、两层嵌套和大量记录的耗时与内存。

首版不提供流式 API，也不静默截断结果。若实测证明完整 `DataRecord[]`
占用过高，再评估迭代器或回调式 API。

## 11. 目录结构建议

在基础设计现有结构上最小化新增：

``` text
geojson-style-kit/
├─ src/
│  ├─ index.ts
│  ├─ types.ts
│  ├─ errors.ts
│  ├─ analyze.ts
│  ├─ infer.ts
│  ├─ classify.ts
│  ├─ colors.ts
│  ├─ legend.ts
│  ├─ data-extract.ts
│  └─ utils/
│     ├─ values.ts
│     ├─ statistics.ts
│     └─ labels.ts
├─ tests/
│  ├─ analyze.test.ts
│  ├─ infer.test.ts
│  ├─ classify.test.ts
│  ├─ colors.test.ts
│  ├─ legend.test.ts
│  └─ data-extract.test.ts
├─ examples/
│  ├─ basic.ts
│  └─ time-series.ts
└─ ...
```

`data-extract.ts`
负责配置校验、路径解析、遍历、过滤和输出。若实现后确实过大，再拆分路径、遍历和过滤模块；首版不预先拆成很多文件。

## 12. 测试设计

### 路径与输入

-   普通属性路径、多层嵌套路径、数组索引路径。
-   路径不存在、中间节点为 `null`、终点为 `null`、`properties: null`。
-   合法 FeatureCollection、单个 Feature、空 features。

### 遍历

-   单层与两层对象遍历。
-   数组按索引顺序遍历。
-   空对象、空数组及错误类型的遍历容器。
-   `keyAs` 为空或重复。
-   不遍历原型链；输出顺序稳定。

### 过滤

-   单条件和多条件 AND。
-   字符串与数字严格区分。
-   context 键不存在、无匹配结果、未配置过滤。

### 完整性与时间序列

-   `feature` 引用、`featureIndex` 和 `context` 正确。
-   各记录的 `context` 不共享可变对象。
-   提取前后输入 GeoJSON 深度相等。
-   指定指标的全部时间点、指定时间点、无匹配指标。
-   Feature 缺少 `timeSeries`，某个指标值为 `null`。
-   多 Feature、多时间点时来源关联正确。
-   不自动把多个指标混合成同一分析集合。

### 性能

-   1 万 Feature 普通字段提取。
-   多 Feature、多时间点、多指标的嵌套提取。
-   记录数量增长时的耗时和内存观察。
-   确认未复制 Feature 或 geometry。

性能文档记录实际测量结果，不预设未经测试的耗时保证。

## 13. 实施顺序

1.  对照基础设计与现有源码，确认 GeoJSON 类型、错误类型、`FieldStats`
    和统计函数的实际定义。
2.  定义 `DataSourceConfig`、`DataRecord`、`DataExtractResult`。
3.  实现配置校验和 `path` 解析。
4.  实现 `iterate`，保证对象与数组遍历顺序确定。
5.  实现 `where` 严格等值过滤。
6.  实现 `extractDataRecords` 与提取计数。
7.  将现有值统计抽成可复用的内部纯函数，保持普通字段行为不变。
8.  用实际 `timeSeries` 数据完成端到端测试。
9.  更新 README 与示例，明确记录分布不等于地图最终渲染值分布。
10. 根据真实需求再决定是否增加高层分析 API。

## 14. 验收标准

1.  不配置 `source` 时，现有普通 GeoJSON API 行为不变。
2.  `path + iterate + where` 能处理两层 `timeSeries` 对象。
3.  记录可追溯到原始 Feature、索引和上下文。
4.  不同指标不会在提取层被隐式混合。
5.  过滤、缺失路径、空容器、空值和非法配置的行为稳定。
6.  输入 GeoJSON 不被修改。
7.  统计与分类复用既有算法，不产生重复实现。
8.  相同输入与配置得到稳定结果。
9.  不引入完整 JSONPath、动态代码执行、插件系统或地图引擎依赖。

## 15. 最终建议

首版将 Data Extract 定义为 `geojson-style-kit`
内部的轻量模块，而不是独立业务包或通用 ETL 框架。

首版只明确新增：

``` ts
extractDataRecords(input, source)
```

配置采用 `path + iterate + where`；统一输出采用
`DataRecord { source, featureIndex, feature, value, context }`。统计、图例推荐、分类与配色继续使用基础设计中的实现。

对外公开更高层的提取数据分析 API，应在确认 `FieldStats` 中 Feature
数与记录数的语义后再决定，避免过早锁定不成熟的 API。
