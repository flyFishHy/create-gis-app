# GeoJSON 自动样式与图例 SDK 设计

> 版本：0.1.0\
> 技术栈：TypeScript、ES Modules\
> 定位：输入 GeoJSON，分析 `properties`
> 中的字段，为每个适合可视化的指标生成可解释的样式与图例配置。\
> 非目标：UI、地图渲染器、数据编辑器、服务端、AI 在线推理。

## 1. 设计目标

### 1.1 核心能力

1.  接收 GeoJSON `Feature` / `FeatureCollection`。
2.  统计每个属性字段的数据特征。
3.  判断字段是否适合生成图例。
4.  推荐图例类型：不生成、枚举、分级区间、连续渐变。
5.  为枚举分类或数值分级生成标签、断点、颜色。
6.  返回推荐理由、统计信息与可解释的判断结果。
7.  支持用户规则覆盖自动推断。
8.  输出与渲染引擎无关的配置，可由 OpenLayers、J2D 或其他渲染器消费。
9.  对异常值、空值、混合类型、重复值和大数据量有明确行为。

### 1.2 设计原则

-   **统计与推断分离**：字段统计不决定业务含义；推断层只根据统计与可选语义提示做推荐。
-   **规则优先于猜测**：用户配置 \> 字段语义提示 \> 数据特征启发式规则。
-   **输出可解释**：每个推荐都包含 reason
    codes，不能只输出一个无法解释的结果。
-   **确定性**：相同输入、相同配置、相同 SDK 版本应生成相同结果。
-   **不修改输入**：不改写 GeoJSON，不修改 Feature 或 properties。
-   **核心无依赖**：纯 TypeScript/JavaScript，不依赖
    OpenLayers、DOM、Node.js 或 UI 框架。
-   **避免过度设计**：首版使用少量纯函数和明确的类型，不引入
    Manager、Registry、插件系统或复杂 DSL。
-   **图例和样式共用规则**：地图样式与图例必须从同一份规则配置生成，避免颜色不一致。

## 2. 非目标与边界

首版不负责：

-   地图展示、地图交互或图层管理。
-   GeoJSON 几何修复、拓扑检查、坐标转换。
-   自动理解任意业务字段的真实含义。
-   自动选择"绝对正确"的分类方法；SDK 输出的是基于规则的推荐。
-   数据持久化、云端项目、用户系统。
-   自动生成 OpenLayers `Style` 对象。可在后续独立适配包中实现。
-   内置大量行业专属词典。允许调用方提供字段语义提示和覆盖规则。

## 3. 包名与公开 API

暂定包名：`geojson-style-kit`。正式发布前可根据组织命名规范调整。

建议公开入口：

``` ts
import {
  analyzeGeoJSON,
  generateLegends,
  generateLegend,
  inferLegendType,
  classifyNumericValues,
} from 'geojson-style-kit';
```

推荐的主要调用方式：

``` ts
const analysis = analyzeGeoJSON(geojson);

const result = generateLegends(geojson, {
  fields: {
    status: { role: 'category', title: '状态' },
    traffic: { role: 'continuous', title: '流量' },
    station_id: { role: 'identifier' },
  },
  defaults: {
    classCount: 5,
    numericMethod: 'auto',
    colorScheme: 'auto',
  },
});

console.log(analysis.fields);
console.log(result.legends);
console.log(result.skippedFields);
```

`analyzeGeoJSON` 用于检查数据；`generateLegends` 是常用高层
API；`generateLegend` 用于单字段生成；`inferLegendType` 和
`classifyNumericValues` 用于需要自定义流程的高级调用者。

## 4. 数据模型

### 4.1 输入数据

接收标准 GeoJSON 对象。SDK 不要求调用方使用特定 GeoJSON 库。

``` ts
interface GeoJSONFeature {
  type: 'Feature';
  id?: string | number;
  properties: Record<string, unknown> | null;
  geometry: unknown;
}

interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}
```

实现时应使用符合 RFC 7946 的宽容输入类型，避免把 `geometry`
的完整递归类型复制到核心 API 中。运行时仍需检查 `type` 和 `features`。

首版支持： - `FeatureCollection` - 单个 `Feature`

首版不自动将任意对象转换为 GeoJSON；输入格式不合法时抛出带明确错误码的
`GeoJSONStyleError`。

### 4.2 字段统计结果

``` ts
type FieldValueType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date-like'
  | 'mixed'
  | 'object'
  | 'empty';

interface FieldStats {
  field: string;
  valueType: FieldValueType;
  featureCount: number;
  validCount: number;
  nullCount: number;
  invalidCount: number;
  uniqueCount: number;
  uniqueRatio: number;
  nullRatio: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  integerRatio?: number;
  sampleValues: unknown[];
}
```

约定： -
`null`、`undefined`、空字符串默认算作缺失值；是否把空字符串视为有效类别可以通过选项覆盖。 -
数值统计仅使用有限数值；`NaN`、`Infinity`、`-Infinity` 计入
`invalidCount`。 - 不默认把字符串 `"123"`
强制转换为数值，避免误把编码当作数值。可通过字段配置显式启用数值解析。 -
`uniqueRatio = uniqueCount / validCount`；`validCount === 0` 时为
`0`。 - `sampleValues` 仅用于诊断，不承诺包含所有类别。 -
为防止内存放大，`sampleValues` 和枚举类别数应有可配置上限。

### 4.3 字段语义提示

``` ts
type FieldRole =
  | 'identifier'
  | 'category'
  | 'ordinal'
  | 'continuous'
  | 'diverging'
  | 'ignore';

interface FieldHint {
  role?: FieldRole;
  title?: string;
  description?: string;
  valueLabels?: Record<string, string>;
  order?: Array<string | number | boolean>;
  colorByValue?: Record<string, string>;
  numericMethod?: NumericMethod;
  classCount?: number;
  colorScheme?: string;
}
```

含义： - `identifier`：默认不生成图例。 - `category`：枚举图例。 -
`ordinal`：有序类别图例；按照 `order` 排列，并使用有序色带。 -
`continuous`：数值分级或连续色带。 -
`diverging`：以指定中心值表达正负偏差；必须提供或明确推导 `center`。 -
`ignore`：不生成图例。 - `valueLabels`：将原始值映射成展示标签，例如
`0 -> 正常`。 - `colorByValue`：为指定枚举值固定颜色。 -
字段提示不改变原始属性值。

## 5. 图例模型

``` ts
type LegendType = 'none' | 'enum' | 'range' | 'continuous';

interface LegendItem {
  value?: string | number | boolean;
  min?: number;
  max?: number;
  minInclusive?: boolean;
  maxInclusive?: boolean;
  label: string;
  color: string;
  count?: number;
}

interface LegendConfig {
  field: string;
  title: string;
  legendType: Exclude<LegendType, 'none'>;
  items: LegendItem[];
  statistics: FieldStats;
  recommendation: {
    confidence: 'high' | 'medium' | 'low';
    reasons: string[];
  };
  classification?: {
    method: 'unique' | 'equal-interval' | 'quantile' | 'jenks' | 'manual';
    classCount: number;
    breaks?: number[];
  };
  noData?: {
    label: string;
    color: string;
    count: number;
  };
}

interface SkippedField {
  field: string;
  reason: string;
  statistics?: FieldStats;
}

interface GenerateLegendsResult {
  legends: Record<string, LegendConfig>;
  skippedFields: SkippedField[];
  analysis: GeoJSONAnalysis;
}
```

建议 `LegendConfig` 不存储 OpenLayers
样式实例。它应是可序列化的纯数据，便于 JSON 导出、测试和跨渲染器使用。

`range` 使用明确的区间边界规则。建议内部统一使用左闭右开区间
`[min, max)`，最后一个区间右端点闭合；展示标签可根据精度格式化，但不能改变实际匹配规则。对于断点重复、数值相同或某级为空的情况，分类算法必须合并或减少等级，不能生成无效区间。

## 6. 字段分析规则

### 6.1 统计步骤

对每个字段单独扫描所有 Feature：

1.  统计字段是否存在以及有效值数量。
2.  归一化缺失值与非法数值。
3.  判断字段值类型；不进行隐式强制转换。
4.  统计唯一值、唯一值比例和空值比例。
5.  对纯数值字段计算最小值、最大值、均值、整数比例和中位数。
6.  检测常见标识字段名，作为推断信号而非绝对结论。
7.  生成字段统计报告。

字段名匹配应忽略大小写，并支持下划线和常见后缀。首版可配置标识字段名模式，例如： -
`id`、`*_id` - `uuid`、`guid` - `name`、`*_name` - `url`、`*_url` -
`geometry`、`coordinates`

不要无条件排除所有 `code`、`type`、`class`
字段，因为它们可能具有有效的分类语义。

### 6.2 值类型判断

-   所有有效值均为有限数值：`number`。
-   所有有效值均为字符串：`string`；可额外标记
    date-like，但不能仅因字符串可解析成日期就自动认定为时间指标。
-   所有有效值均为布尔值：`boolean`。
-   有多种基本类型：`mixed`。
-   对象或数组值占主导：`object`。
-   没有有效值：`empty`。

对于混合字段，默认跳过并给出
`mixed-value-types`，除非调用方指定强制解析策略。

## 7. 图例类型推断规则

判断顺序必须固定：

1.  `role: 'ignore'`：不生成。
2.  `role: 'identifier'`：不生成。
3.  `role: 'category'`：枚举。
4.  `role: 'ordinal'`：有序枚举。
5.  `role: 'continuous'`：数值字段生成区间或连续色带。
6.  `role: 'diverging'`：发散型数值图例。
7.  检查字段统计与字段名启发式。
8.  无法确定时，采用保守默认并降低置信度。

### 7.1 无配置时的默认规则

以下是首版启发式，不是普适真理，应通过样本数据调整：

-   空字段：`none`。
-   对象、数组、混合类型：`none`。
-   明显标识字段：`none`，但允许显式覆盖。
-   字符串和布尔字段：默认 `enum`。
-   数值字段 `min === max`：默认
    `enum`，若是连续语义则可生成单值数值图例或跳过。
-   数值字段唯一值数量不超过 `8`：默认 `enum`。
-   数值字段唯一值数量大于 `8`：默认 `range`。
-   枚举唯一值数量超过 `maxCategories`（默认建议
    12）：不生成完整枚举图例，返回 `too-many-categories`；调用方可选择
    Top N + 其他，或强制枚举。
-   `uniqueRatio`
    高不能单独作为跳过理由，因为连续指标通常也有较高唯一值比例。
-   仅根据整数比例不能判断字段是业务编码还是连续指标。

`8` 和 `12`
是可配置的工程默认值，不是算法定律。应在结果中记录推断理由，避免把启发式包装成确定结论。

### 7.2 置信度

首版采用定性置信度，不输出伪精确的百分比： -
`high`：显式字段角色，或明显的字符串类别且类别数合理。 -
`medium`：根据数值类型和唯一值数量推断。 -
`low`：样本量小、字段类型混杂、字段名与值特征冲突。

## 8. 数值分级规则

### 8.1 可用方法

``` ts
type NumericMethod =
  | 'auto'
  | 'equal-interval'
  | 'quantile'
  | 'jenks'
  | 'manual';
```

首版实现： - `equal-interval` - `quantile` - `manual`

`jenks`
可以在后续版本添加，或通过可选算法模块实现。不要在核心包里声称支持一个实际未实现的算法。

### 8.2 自动选择分级方法

建议规则：

1.  有业务断点：`manual`。
2.  数据范围有明确业务意义，或分布接近均匀：`equal-interval`。
3.  数据明显偏斜、极端值较多，且目标是让各级要素数量相对均衡：`quantile`。
4.  数据聚类明显且需要自然分组：后续可推荐 `jenks`。
5.  数据量过小、有效值过少或所有值相同：减少级数，必要时退回枚举或不生成。

自动推荐分级方式时，可计算分位数、重复值比例、偏度和极端值提示。首版不必用复杂评分器；若证据不足，默认
`quantile` 或 `equal-interval` 并给出理由。选择应可配置、可复现。

### 8.3 分级数量

-   默认 `classCount = 5`。
-   建议范围 `3–7`，允许调用方覆盖。
-   实际级数不能超过有效唯一数所能支持的级数。
-   断点重复时去重并减少级数。
-   不生成空区间；如因边界值或重复值导致空级，应重新调整断点。

### 8.4 区间边界

内部规则： - 除最后一级外，使用 `[min, max)`。 - 最后一级使用
`[min, max]`。 - `min` 和 `max` 是实际数值边界，不是格式化后的标签。 -
标签格式化与数值精度分离。 - 如果范围从负数跨越
0，不能自动认定为发散图例；必须有 `diverging` 语义或明确中心值。

### 8.5 大数据量

-   统计阶段使用单次遍历。
-   分位数需要排序时，时间复杂度约为
    `O(n log n)`；大数据可后续增加抽样或近似分位数实现。
-   首版可采用精确排序，但应限制重复拷贝，避免同时保留多份完整数值数组。
-   Jenks 不作为首版默认算法。

## 9. 枚举分类规则

1.  对原始值按稳定方式去重；不要把数字 `1` 与字符串 `"1"` 合并。
2.  默认按出现次数降序或按自然排序展示，必须明确采用哪一种。建议默认按出现次数降序，平局时按稳定值排序；有
    `order` 时严格按 `order`。
3.  标签优先级：`valueLabels` \> 原始值字符串化。
4.  颜色优先级：`colorByValue` \> 用户提供的色板 \> 内置分类色板。
5.  未指定 `order` 时，枚举顺序必须确定，避免不同运行产生颜色漂移。
6.  超出 `maxCategories` 时默认跳过并说明原因；可选 `topN`
    策略应将其余类别聚合为"其他"，但必须保留类别计数并清楚说明该规则。
7.  空值默认不参与分类；可以配置 `noData` 项。
8.  若字段是
    `ordinal`，优先按用户指定的顺序排列，颜色使用有序渐变，而非随机类别色。

## 10. 配色规则

首版内置少量可读性较好的色板即可，不要追求色板数量。

-   `categorical`：离散类别色板，类别间差异明显。
-   `sequential`：由浅到深的单向色带。
-   `diverging`：两端不同色、中间为中性色；只用于有明确中心值的指标。

默认策略： - 枚举 → `categorical`。 - 有序枚举 → `sequential`。 -
一般数值分级 → `sequential`。 - 明确正负偏差指标 → `diverging`。

颜色配置必须可覆盖。对同一个字段和同一份配置，颜色顺序应稳定。不要每次生成时随机选色。SDK
输出 CSS hex 颜色（如 `#3b82f6`），透明度作为单独属性，或在后续 schema
中增加 `opacity`，避免颜色格式混杂。

首版可以不内置完整的色觉障碍评估算法，但应选择对比明显、避免只依赖红绿差异的色板。

## 11. 缺失值、异常值和特殊值

建议默认策略： - `null`、`undefined`、空字符串：作为缺失值。 -
`NaN`、`Infinity`、`-Infinity`：作为非法数值，不参与数值分级。 - 字符串
`"3.4028235e38"` 不自动当成异常哨兵值，因为它可能只是文本。 - 数值
`3.4028235e38` 也不应在所有场景无条件剔除；允许通过 `invalidValues`
或字段规则显式声明。 - 缺失值可选择跳过或生成 `noData` 图例项。 -
对明显离群值只给出诊断提示，默认不静默删除。 -
分级使用的数据集合和最终统计的 Feature 总数必须区分，保证输出透明。

建议配置：

``` ts
interface DataOptions {
  emptyStringAsNull?: boolean;
  invalidValues?: Record<string, Array<string | number | boolean>>;
  includeNoData?: boolean;
  maxSampleValues?: number;
  maxCategories?: number;
}
```

## 12. 推荐的公开 API

``` ts
export function analyzeGeoJSON(
  input: GeoJSONInput,
  options?: AnalyzeOptions
): GeoJSONAnalysis;

export function inferLegendType(
  stats: FieldStats,
  hint?: FieldHint,
  options?: InferOptions
): LegendRecommendation;

export function classifyNumericValues(
  values: number[],
  options?: ClassificationOptions
): ClassificationResult;

export function generateLegend(
  analysis: GeoJSONAnalysis,
  field: string,
  options?: GenerateLegendOptions
): LegendConfig | SkippedField;

export function generateLegends(
  input: GeoJSONInput,
  options?: GenerateLegendsOptions
): GenerateLegendsResult;
```

### 12.1 选项结构

``` ts
interface AnalyzeOptions {
  data?: DataOptions;
}

interface InferOptions {
  maxEnumValues?: number;
  maxCategories?: number;
}

interface ClassificationOptions {
  method?: NumericMethod;
  classCount?: number;
  breaks?: number[];
}

interface GenerateLegendsOptions {
  fields?: Record<string, FieldHint>;
  defaults?: {
    classCount?: number;
    numericMethod?: NumericMethod;
    colorScheme?: 'auto' | 'categorical' | 'sequential' | 'diverging';
  };
  data?: DataOptions;
}
```

选项只保留首版真正使用的字段。不要提前加入大量未实现的开关。

### 12.2 返回错误

定义一个轻量错误类型：

``` ts
class GeoJSONStyleError extends Error {
  code:
    | 'INVALID_GEOJSON'
    | 'UNSUPPORTED_INPUT'
    | 'INVALID_FIELD'
    | 'INVALID_OPTIONS';

  constructor(
    code: GeoJSONStyleError['code'],
    message: string
  ) {
    super(message);
    this.name = 'GeoJSONStyleError';
    this.code = code;
  }
}
```

无效输入或无效选项抛出错误；单个字段不适合生成图例时，不应让整个任务失败，而是放入
`skippedFields` 并附上原因。

## 13. 推荐目录结构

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
│  └─ utils/
│     ├─ values.ts
│     ├─ statistics.ts
│     └─ labels.ts
├─ tests/
│  ├─ analyze.test.ts
│  ├─ infer.test.ts
│  ├─ classify.test.ts
│  ├─ colors.test.ts
│  └─ legend.test.ts
├─ examples/
│  └─ basic.ts
├─ package.json
├─ tsconfig.json
├─ vitest.config.ts
├─ README.md
└─ CHANGELOG.md
```

模块职责： - `types.ts`：公共类型定义。 -
`analyze.ts`：字段发现和统计。 - `infer.ts`：图例类型推断及理由。 -
`classify.ts`：数值分级算法。 - `colors.ts`：色板与颜色分配。 -
`legend.ts`：组合统计、推断、分级和图例结果。 - `utils/`：通用纯函数。 -
`index.ts`：唯一公共导出入口。

不要为了这些函数再引入 `Manager`、`Registry`、事件总线或插件系统。

## 14. 构建与发布

建议： - TypeScript 编译为 ES Modules。 - 使用 `tsup` 或 `unbuild` 生成
`dist/index.js`、`dist/index.d.ts`。 - `package.json` 提供
`exports`、`types`、`files`。 - `sideEffects: false`。 -
核心包不依赖浏览器 DOM。 - 通过 Vitest 进行单元测试。 - CI 执行
typecheck、lint、test、build。

示例 `package.json`：

``` json
{
  "name": "geojson-style-kit",
  "version": "0.1.0",
  "type": "module",
  "sideEffects": false,
  "files": ["dist"],
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  }
}
```

以上为示意配置，实施时应确保选定的构建工具和版本与参数一致。

## 15. 测试策略

至少覆盖以下用例：

### 输入与统计

-   合法 FeatureCollection、单个 Feature。
-   空 features 数组。
-   properties 为 null 或字段缺失。
-   null、空字符串、NaN、Infinity。
-   字符串数字与真正的 number 不混淆。
-   混合类型、对象值、数组值。
-   重复值、单一值、全部缺失值。

### 图例推断

-   `status: 0/1/2` → enum。
-   `type: A/B/C` → enum。
-   `traffic` 大量数值 → range。
-   `station_id` 高唯一值 → none。
-   显式 `role` 覆盖默认推断。
-   字段名与数据特征冲突时，结果理由正确、置信度合理。

### 数值分级

-   常量数据。
-   负数、跨零数据。
-   极端离群值。
-   重复值导致重复断点。
-   小样本、唯一值不足。
-   手动断点顺序错误或超出范围。
-   所有输出区间边界无重叠歧义且覆盖预期有效值。

### 配色与稳定性

-   类别颜色唯一性尽可能满足。
-   指定颜色覆盖默认色板。
-   相同输入和选项得到相同输出。
-   不修改输入 GeoJSON。
-   图例区间与分类匹配逻辑一致。

### 性能

-   1 万、10 万 Feature 的分析耗时和内存。
-   高基数字段的内存上限。
-   大量数值排序时避免重复复制数组。
-   为性能测试记录基准，不把未经测试的耗时写成保证。

## 16. 版本路线

### v0.1：核心 MVP

-   GeoJSON 字段统计。
-   基础语义提示。
-   枚举图例。
-   等间隔、分位数、手动分级。
-   基础分类色板和顺序色带。
-   输出推荐理由和跳过原因。
-   单元测试、README、可运行示例。

### v0.2：增强分类质量

-   更可靠的连续 / 离散识别。
-   极端值与分布诊断。
-   Top N + 其他类别。
-   更丰富的标签格式化。
-   可选 Jenks 算法。
-   大数据量抽样或近似分位数。

### v0.3：渲染器适配

-   单独提供 OpenLayers 样式适配器。
-   从同一份 `LegendConfig` 生成 OpenLayers Style。
-   提供图例项与 Feature 匹配函数。
-   不让核心包直接依赖 OpenLayers。

## 17. 关键验收标准

1.  给定合法 GeoJSON，能发现全部顶层 properties 字段。
2.  每个字段都有统计结果，或有清晰的失败 / 跳过原因。
3.  每个自动推荐都包含理由和定性置信度。
4.  枚举分类的值类型稳定，数字 `1` 与字符串 `"1"` 不混淆。
5.  数值分级没有重复断点、空区间或边界匹配歧义。
6.  同一输入和配置得到稳定输出。
7.  输出是可 JSON 序列化的纯数据。
8.  输入数据不被修改。
9.  单字段失败不影响其他字段生成结果。
10. OpenLayers 不属于核心包依赖。

## 18. 最终建议

先实现一个小而完整的纯 TypeScript SDK，不做 UI、不绑定地图引擎、不引入
AI 模型。

最有价值的部分是： - 统计结果可信； - 推断理由透明； - 分级边界正确； -
颜色稳定； - 输出配置可直接复用。

自动推荐永远不可能只靠字段类型就知道业务语义。因此应把"自动推断"定位为默认建议，并为调用方提供简单、明确的字段提示覆盖入口。这样既能自动处理大多数常见
GeoJSON，也不会为了追求全自动而隐藏错误。
