export interface GeoJSONFeature {
  readonly type: 'Feature';
  readonly id?: string | number;
  readonly properties: Readonly<Record<string, unknown>> | null;
  readonly geometry: unknown;
}

export type GeoJSONInput =
  | GeoJSONFeature
  | {
      readonly type: 'FeatureCollection';
      readonly features: readonly GeoJSONFeature[];
    };

export type GeoJSONStyleErrorCode =
  'INVALID_GEOJSON' | 'UNSUPPORTED_INPUT' | 'INVALID_FIELD' | 'INVALID_OPTIONS';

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

export type Presentation = { readonly label: string; readonly color: string };
export type EnumItem = Presentation & { readonly value: Scalar; readonly count: number };
export type RangeItem = Presentation & RangeRule;

export type LegendBase = {
  readonly field: string;
  readonly title: string;
  readonly statistics: FieldStats;
  readonly recommendation: LegendRecommendation;
  readonly normalization: NormalizationConfig;
  readonly noData?: Presentation & { readonly count: number };
};

export type LegendConfig = LegendBase &
  (
    | { readonly type: 'enum'; readonly items: readonly EnumItem[] }
    | {
        readonly type: 'range';
        readonly items: readonly RangeItem[];
        readonly classification: Omit<ClassificationResult, 'ranges'>;
      }
  );

export type LegendResult =
  | { readonly status: 'generated'; readonly legend: LegendConfig }
  | {
      readonly status: 'skipped';
      readonly field: string;
      readonly reason: string;
      readonly statistics: FieldStats;
      readonly recommendation: LegendRecommendation;
    };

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
