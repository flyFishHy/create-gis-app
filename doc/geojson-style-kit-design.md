# @gis-kit/thematic 设计

> 版本范围：v0.1。工作区目录为 `packages/geojson-style-kit`，包名为 `@gis-kit/thematic`。

## 1. 定位与范围

SDK 从 GeoJSON 顶层属性或调用方提供的观测值推断主题图例。它提供可解释的字段统计、图例推荐、确定性的分类配色和单值匹配。嵌套属性须显式提取，详见 [Data Extract 设计](./geojson-style-kit-dataExtract-design.md)。

首版支持枚举、有序枚举、等间隔、分位数和手动数值区间。推荐按显式字段设置、调用默认设置、数据启发式依次取值。输出使用纯数据，输入保持原样。相同输入、配置和 SDK 版本给出相同结果。

连续渐变、发散色带、Jenks、Top N 和近似统计留待后续评估。几何处理、地图渲染和 UI 由调用方负责。

## 2. 输入与公开 API

```ts
export interface GeoJSONFeature {
  readonly type: 'Feature';
  readonly id?: string | number;
  readonly properties: Readonly<Record<string, unknown>> | null;
  readonly geometry: unknown;
}

export type GeoJSONInput = GeoJSONFeature | {
  readonly type: 'FeatureCollection';
  readonly features: readonly GeoJSONFeature[];
};

export function analyzeGeoJSON(input: GeoJSONInput, options?: AnalyzeOptions): GeoJSONAnalysis;
export function generateLegend(input: GeoJSONInput, field: string, options?: GenerateLegendOptions): LegendResult;
export function generateLegends(input: GeoJSONInput, options?: GenerateLegendsOptions): GenerateLegendsResult;
export function generateLegendFromValues(values: readonly unknown[], options?: GenerateValuesOptions): LegendResult;
export function generateLegendFromRecords(extracted: DataExtractResult, options?: GenerateLegendOptions): RecordLegendResult;
export function inferLegendType(stats: FieldStats, options?: GenerateLegendOptions): LegendRecommendation;
export function classifyNumericValues(values: readonly number[], options?: ClassificationOptions): ClassificationResult;
export function matchLegendValue(legend: LegendConfig, rawValue: unknown): LegendMatch;

export type GeoJSONStyleErrorCode = 'INVALID_GEOJSON' | 'UNSUPPORTED_INPUT' | 'INVALID_FIELD' | 'INVALID_OPTIONS';

export class GeoJSONStyleError extends Error {
  readonly code: GeoJSONStyleErrorCode;
  constructor(code: GeoJSONStyleErrorCode, message: string);
}
```

- `analyzeGeoJSON` 发现顶层自有字段并返回轻量、可 JSON 序列化的摘要。摘要只保存统计和有上限的标量样本。
- `generateLegend` 直接读取目标字段。字段名不存在时抛出 `INVALID_FIELD`。已存在但全部缺失的字段返回跳过结果。
- `generateLegends` 共用输入校验、字段发现和内部值分析流程，直接从每个字段的内部统计生成图例和摘要。
- `generateLegendFromValues` 以 `options.field` 命名，省略时使用 `value`。此入口使用调用方提供的观测集合，调用方负责确保它们属于同一指标。
- `generateLegendFromRecords` 使用 `extracted.source` 作为字段名，并在成功和跳过时都保留提取统计。提取记录只在当前调用中使用。
- 所有生成入口共用归一化、统计、推荐、分类和配色函数。中间状态仅在当前调用内使用。首版不引入 AnalysisSession、Manager、Registry 或全局缓存。

输入检查涵盖 Feature、FeatureCollection、集合元素及 `properties` 的对象或 null 形状。几何作为不透明值处理。未知 GeoJSON 根类型用 `UNSUPPORTED_INPUT`，结构错误用 `INVALID_GEOJSON`，配置错误用 `INVALID_OPTIONS`。批量调用中，非法全局选项直接抛错，非法字段覆盖仅跳过该字段并返回 `invalid-options`，其统计摘要按有效全局默认项计算。普通数据不适合生成图例时返回稳定的跳过原因。

### 2.1 配置

```ts
export type Scalar = string | number | boolean;
export type FieldRole = 'identifier' | 'ignore' | 'category' | 'ordinal' | 'numeric';
export type NumericMethod = 'auto' | 'equal-interval' | 'quantile' | 'manual';

export interface ValueOptions {
  readonly parseNumericStrings?: boolean;
  readonly emptyStringAsNull?: boolean;
  readonly invalidValues?: readonly Scalar[];
}

export interface ClassificationOptions {
  readonly method?: NumericMethod;
  readonly classCount?: number;
  readonly breaks?: readonly number[];
}

export interface GenerateLegendOptions {
  readonly role?: FieldRole;
  readonly title?: string;
  readonly data?: ValueOptions;
  readonly maxSampleValues?: number;
  readonly maxEnumValues?: number;
  readonly maxCategories?: number;
  readonly classification?: ClassificationOptions;
  readonly order?: readonly Scalar[];
  readonly categoryOverrides?: readonly { value: Scalar; label?: string; color?: string }[];
  readonly colors?: readonly string[];
  readonly noData?: { label?: string; color?: string };
}

export interface GenerateValuesOptions extends GenerateLegendOptions {
  readonly field?: string;
}

export interface AnalyzeOptions {
  readonly data?: ValueOptions;
  readonly maxSampleValues?: number;
}

export interface GenerateLegendsOptions {
  readonly defaults?: GenerateLegendOptions;
  readonly fields?: Readonly<Record<string, GenerateLegendOptions>>;
}
```

批量调用按属性合并字段覆盖和默认项，`data`、`classification`、`noData` 分别按属性合并，数组配置整体覆盖。显式 `null`、非法色值、非法断点和非正整数级数视为配置错误。类别顺序和覆盖键对应归一化后的标量类型，并采用严格类型相等。

## 3. 值归一化与统计

每个原始观测按以下顺序得到一种状态。

1. `null`、`undefined` 或缺失属性归为缺失。默认把字面值空字符串 `''` 归为缺失。关闭 `emptyStringAsNull` 时，`''` 保持为字符串类别，即使开启了数字字符串解析。纯空白字符串与 `''` 区分。
2. 对原始标量检查 `invalidValues`，按类型和值精确匹配，命中归为非法。例如数值 `-9999` 和字符串 `'-9999'` 需要分别声明。缺失规则优先，哨兵检查发生在数值解析前。
3. 默认保留数字字符串。启用 `parseNumericStrings` 后，非空字符串去除首尾空白，仅接受 ASCII 十进制语法 `^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$`，并要求转换结果有限。空白、十六进制以及解析后溢出的值归为非法。
4. 有限数值、字符串和布尔值有效。数值 `-0` 归一为 `0`。非有限数值、对象、数组和其他非标量归为非法。

```ts
export interface FieldStats {
  readonly field: string;
  readonly featureCount?: number;
  readonly sampleCount: number;
  readonly validCount: number;
  readonly nullCount: number;
  readonly invalidCount: number;
  readonly uniqueCount: number;
  readonly uniqueRatio: number;
  readonly nullRatio: number;
  readonly valueType: 'number' | 'string' | 'boolean' | 'mixed' | 'empty';
  readonly min?: number;
  readonly max?: number;
  readonly mean?: number;
  readonly median?: number;
  readonly integerRatio?: number;
  readonly sampleValues: readonly Scalar[];
}

export interface GeoJSONAnalysis {
  readonly featureCount: number;
  readonly fields: Readonly<Record<string, FieldStats>>;
}
```

- `featureCount` 是原始输入 Feature 总数。纯值入口省略此属性。
- `sampleCount` 是过滤后进入分析的全部观测数，包括随后判为缺失或非法的值。顶层字段每个 Feature 贡献一个观测，属性不存在时计为缺失。嵌套数据以实际输出记录为观测，路径缺失、空容器或记录被过滤均不补缺失值，显式提取的 `null` 计为缺失。纯值入口按数组长度计数，稀疏数组空槽按缺失处理。
- 每个结果满足 `validCount + nullCount + invalidCount = sampleCount`。`uniqueRatio = uniqueCount / validCount`，`nullRatio = nullCount / sampleCount`，分母为零时统一返回 `0`。
- `valueType` 由有效标量决定。纯数值字段计算最小值、最大值、中位数、均值和整数比例。所有报告中的数字均须可 JSON 序列化。样本值是按输入顺序出现的前若干个不同有效标量，默认上限为 8。
- 字段名按自有键管理。`__proto__`、`constructor` 等名称是普通字段键，查询和输出字典须正确处理。

## 4. 推荐、图例与匹配

显式 `ignore` 和 `identifier` 跳过。显式 `category` 和 `ordinal` 允许混合标量，显式 `numeric` 或显式数值分类选项要求有效值全为数值。显式类别角色与数值分类选项同时设置时视为配置错误。类别数超限时返回 `too-many-categories`。

缺省情况下，空字段或无有效值的字段跳过，混合标量返回 `mixed-value-types`。常见标识字段名（如 `id`、`*_id`、`uuid`）作为可覆盖的跳过信号。字符串、布尔值和不超过 8 个不同值的数值字段默认生成枚举，其他纯数值字段默认生成区间，枚举上限默认为 12。高唯一比例和整数比例只参与诊断。

默认枚举按频数降序，平局按稳定类型顺序（数字、字符串、布尔）及类型内顺序（数值、UTF-16 码元、`false`/ `true`）排序。`order` 中命中的类别优先，其余类别按默认规则追加。标签优先使用显式覆盖。颜色优先使用类别覆盖、再使用显式色板、最后使用内置色板。普通枚举使用分类色板，有序枚举和区间使用顺序色带。颜色使用六位 CSS hex。自定义色板短于有效类别或区间数时循环使用，空色板无效。

```ts
export interface LegendRecommendation {
  readonly type: 'none' | 'enum' | 'range';
  readonly confidence: 'high' | 'medium' | 'low';
  readonly reasons: readonly string[];
}

export interface NormalizationConfig {
  readonly parseNumericStrings: boolean;
  readonly emptyStringAsNull: boolean;
  readonly invalidValues: readonly Scalar[];
}

export interface RangeRule {
  readonly min: number;
  readonly max: number;
  readonly includeMax: boolean;
  readonly count: number;
}

export interface ClassificationResult {
  readonly method: Exclude<NumericMethod, 'auto'>;
  readonly requestedClassCount: number;
  readonly actualClassCount: number;
  readonly breaks: readonly number[];
  readonly ranges: readonly RangeRule[];
}

type Presentation = { readonly label: string; readonly color: string };
type EnumItem = Presentation & { readonly value: Scalar; readonly count: number };
type RangeItem = Presentation & RangeRule;

type LegendBase = {
  readonly field: string;
  readonly title: string;
  readonly statistics: FieldStats;
  readonly recommendation: LegendRecommendation;
  readonly normalization: NormalizationConfig;
  readonly noData?: Presentation & { readonly count: number };
};

export type LegendConfig = LegendBase & (
  | { readonly type: 'enum'; readonly items: readonly EnumItem[] }
  | { readonly type: 'range'; readonly items: readonly RangeItem[];
      readonly classification: Omit<ClassificationResult, 'ranges'> }
);

export type LegendResult =
  | { readonly status: 'generated'; readonly legend: LegendConfig }
  | { readonly status: 'skipped'; readonly field: string; readonly reason: string;
      readonly statistics: FieldStats; readonly recommendation: LegendRecommendation };

export interface GenerateLegendsResult {
  readonly legends: Readonly<Record<string, LegendConfig>>;
  readonly skippedFields: readonly Extract<LegendResult, { status: 'skipped' }>[];
  readonly analysis: GeoJSONAnalysis;
}

export type LegendMatch =
  | { readonly status: 'matched'; readonly itemIndex: number; readonly item: EnumItem | RangeItem }
  | { readonly status: 'noData'; readonly item?: NonNullable<LegendConfig['noData']> }
  | { readonly status: 'unmatched' }
  | { readonly status: 'invalid' };
```

`matchLegendValue` 使用图例存储的有效归一化配置，因此图例经 JSON 往返后仍能按相同规则匹配。缺失值始终返回 `noData`，仅在配置缺失色块时附带图例项，省略标签或颜色时分别使用 `无数据` 和 `#9ca3af`。非法值返回 `invalid`。有效标量未命中类别或落在手动区间外时返回 `unmatched`。规则频数与单值匹配共用同一套判定，缺失色块只统计 `nullCount`。

推荐包括稳定理由码和定性置信度。显式角色通常为 `high`，数值启发式为 `medium`，样本不足或信号冲突为 `low`。理由码包括 `explicit-role`、`identifier-field`、`no-valid-values`、`mixed-value-types`、`too-many-categories`、`constant-value`、`reduced-class-count`、`auto-quantile` 和 `invalid-options`。实际图例类型发生回退时更新推荐类型并记录原因。

## 5. 数值分类算法

`classifyNumericValues` 仅使用有限数值，并且不改动输入数组。默认请求 5 级。等间隔和分位数最多请求 10,000 级，超限报 `INVALID_OPTIONS`。手动分级的级数由调用方提供的断点决定。`auto` 在提供 `breaks` 时选择 `manual`，否则选择 `quantile`。请求级数和实际级数分别记录为 `requestedClassCount` 和 `actualClassCount`。自动分级遇到常量时，高层生成入口回退为单值枚举，底层数值分类返回零个区间。空观测时高层跳过，底层返回零个自动区间。手动分类仍可对常量生成调用方指定的合法区间。

| 方法 | 断点及计数 |
| --- | --- |
| 等间隔 | 在最小值和最大值之间按请求级数等分。保留合法等宽区间，允许其中某级计数为零，不按唯一值数缩减级数。浮点舍入造成无法区分的相邻断点时去重，实际级数据此减少。 |
| 分位数 | 对升序排列的全部有效数值观测取 Type 7 分位数，保留重复值的权重。去除重复或等于端点的内部断点。左到右处理空区间，每遇到空区间就删除其右边界并入下一段，末段为空时删除其左边界。合并后重新计算实际级数和频数。 |
| 手动 | `breaks` 至少两个，必须有限且严格递增。保留所有区间和零计数区间。范围外的有效值为 `unmatched`。请求级数和实际级数都是 `breaks.length - 1`。若同时指定了不同的 `classCount`，或者非手动方法显式传入 `breaks`，报 `INVALID_OPTIONS`。 |

Type 7 分位数按零基索引计算。对第 `i` 个内部断点，令 `p = i / requestedClassCount`，`h = (n - 1) × p`，`j = floor(h)`，`g = h - j`，在 `x[j]` 和 `x[min(j + 1, n - 1)]` 之间以比例 `g` 做线性插值。实现可用排序后的不同数值及累计频数查找这两个秩。等间隔与 Type 7 插值均要处理极端有限端点，避免直接相减溢出。

例如 `[1, 1, 1, 10]` 请求四级，内部候选断点为 `[1, 1, 3.25]`，最终断点为 `[1, 3.25, 10]`，请求四级、实际两级，对应频数 `[3, 1]`。同一个观测值永远落入同一规则。

所有区间左闭右开，最后一个区间的右端点闭合，由 `includeMax` 明确表达。实际区间必须满足有限的 `min < max`。等间隔和分位数覆盖全部有效数值，手动分级的区间计数之和可以小于 `validCount`。标签可舍入显示，匹配与计数始终使用原始断点。

## 6. 性能与内存

以 `N` 表示 Feature 数、`P` 表示出现的自有属性总数、`F` 表示被分析字段数，`U` 表示当前字段有效唯一值数，`Q` 表示请求级数。下表给出完成配置校验和索引后的预期上界，空间另计输入、配置和返回结果。分位点对应的秩递增，可在有序频数表上用一次移动扫描确定插值端点。

| 场景 | 时间 | 额外工作空间 |
| --- | --- | --- |
| 单字段 | 读取属性与累计频数 `O(N)`，必要时按不同值排序 `O(U log U)`，断点和有序数值频数可同步扫描，额外 `O(U + Q)`。 | `O(U + Q)`。 |
| 批量字段 | 共用校验与字段发现 `O(N + P)`，逐字段处理最坏 `O(NF)`，另加各字段排序和分类成本。 | 逐字段释放临时频数和排序表，约 `O(F + max(U + Q))`，另计各字段摘要和最终图例。 |
| 高基数字段 | 精确频数和中位数可能达到 `U ≈ N`，排序最坏 `O(N log N)`，另计请求级数。 | 最坏 `O(N + Q)`。跳过超限枚举可省下配色和枚举排序，精确唯一数仍需要存储频数。 |
| 嵌套记录 | 提取成本见扩展设计。分析在过滤后的 `R` 条记录上累计频数 `O(R)`，排序和分类按该指标的 `U` 与 `Q` 计。 | `O(U + Q)`，调用方持有的 `DataRecord[]` 另计。 |

频数表保留不同有效标量及次数，可用于精确中位数、分位数和类别计数。批量分析共享字段发现，并在处理完一个字段后释放工作数据。首版不为了单次遍历缓存全部字段的完整观测序列，也不引入 Worker、流式处理、近似统计或复杂缓存。

## 7. 工程边界与实施阶段

使用纯 TypeScript、ESM 和独立的包入口。源码仅使用 ECMAScript 标准 API，依赖边界排除 Core、Adapter、Vue、地图引擎、DOM 和 Node.js 专属 API。沿用工作区 `packages/*`、根 TypeScript 项目引用、`tsc -b` 的 ESM 和声明文件产物、ESLint、Vitest 与 `test/` 目录约定。首版按 workspace 私有包规划，包入口沿用 `exports`、`types` 与 `dist/` 约定。

1. 修订基础与 Data Extract 文档，明确类型、API、算法语义和验收用例。
2. 创建独立子包，实现普通字段与纯值入口的统计、推荐、分类、配色和匹配。
3. 实现 Data Extract 和记录入口，共用值分析算法，跑通 `timeSeries` 示例。
4. 完善单元测试、性能测试、README 和独立示例，使用仓库 `pnpm check` 验证。

独立 SDK 完成后的接入方案见 [Runtime 图例编辑集成设计](./thematic-runtime-integration-design.md)。该设计涵盖区间端点、规则 ID、未匹配值和完整观测读取。

## 8. 验收

- 单 Feature、空集合、字段缺失、`properties: null`、非法输入和特殊键均有明确行为。摘要 JSON 往返后保留计数，原始输入保持原样。
- 覆盖数字字符串默认保留和显式解析、不同类型哨兵、空字符串开关、非有限值、对象值和混合类型。验证计数恒等式与空分母规则。
- 对同一观测集合，经顶层字段、纯值和提取记录入口生成一致的推荐、规则与计数，来源字段名和 Feature 元数据按各入口定义取值。
- 覆盖常量、重复分位点、稀疏等间隔、手动空区间、手动范围外值、端点相等和极端有限数值。断点和规则频数可按 `matchLegendValue` 逐条复核，覆盖四种匹配结果。
- 对单字段、批量字段、高基数字段和嵌套记录分别测试 **1 万、10 万、50 万条**，顶层场景以 Feature 数为单位，嵌套以展开的候选叶子数为单位并同时记录过滤后记录数。记录样本形状、耗时和峰值内存，区分输入构造、分析和提取的开销，性能目标以实测为依据。
