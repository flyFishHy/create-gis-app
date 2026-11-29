import { classifyFrequencies, findRange } from './classification.js';
import { dictionary, GeoJSONStyleError, invalidOptions, isRecord, readFeatures } from './input.js';
import { checkAnalysisOptions, checkLegendOptions, resolveNormalization } from './options.js';
import type {
  AnalyzeOptions,
  DataExtractResult,
  EnumItem,
  FieldStats,
  GenerateLegendOptions,
  GenerateLegendsOptions,
  GenerateLegendsResult,
  GenerateValuesOptions,
  GeoJSONAnalysis,
  GeoJSONFeature,
  GeoJSONInput,
  LegendConfig,
  LegendMatch,
  LegendRecommendation,
  LegendResult,
  RangeItem,
  RecordLegendResult,
  Scalar,
} from './types.js';
import { collectStatistics, invalid, missing, normalize } from './values.js';

const categoricalColors = [
  '#2563eb',
  '#e67916',
  '#138a67',
  '#884bc6',
  '#bd3f70',
  '#2589aa',
  '#a47805',
  '#5159a9',
  '#637c2f',
  '#a55235',
  '#6e626d',
  '#327c80',
];

const sequentialColors = [
  '#e9f3ff',
  '#d0e6fc',
  '#b7d8f8',
  '#9bc9f2',
  '#7bb8ea',
  '#5ba6e1',
  '#4093d4',
  '#2b7ec5',
  '#206bb2',
  '#19599b',
  '#154a85',
  '#10396d',
];

const typeOrder = { number: 0, string: 1, boolean: 2 };

function recommend(stats: FieldStats, options: GenerateLegendOptions): LegendRecommendation {
  const { role } = options;
  if (role === 'ignore' || role === 'identifier')
    return { type: 'none', confidence: 'high', reasons: ['explicit-role'] };
  if (stats.validCount === 0)
    return { type: 'none', confidence: 'high', reasons: ['no-valid-values'] };
  if (role === 'numeric' || options.classification !== undefined) {
    const reason = role ? 'explicit-role' : 'explicit-classification';
    return stats.valueType === 'number'
      ? { type: 'range', confidence: 'high', reasons: [reason] }
      : { type: 'none', confidence: 'high', reasons: [reason, 'non-numeric-values'] };
  }
  if (role === 'category' || role === 'ordinal') {
    return stats.uniqueCount > (options.maxCategories ?? 12)
      ? { type: 'none', confidence: 'high', reasons: ['explicit-role', 'too-many-categories'] }
      : { type: 'enum', confidence: 'high', reasons: ['explicit-role'] };
  }
  if (/^(?:id|.*_id|uuid|guid|.*_uuid|.*_guid)$/i.test(stats.field)) {
    return { type: 'none', confidence: 'high', reasons: ['identifier-field'] };
  }
  if (stats.valueType === 'mixed')
    return { type: 'none', confidence: 'low', reasons: ['mixed-value-types'] };
  const confidence =
    stats.validCount < 3 ? 'low' : stats.valueType === 'number' ? 'medium' : 'high';
  if (
    stats.valueType === 'number' &&
    stats.uniqueCount > 1 &&
    stats.uniqueCount > (options.maxEnumValues ?? 8)
  ) {
    return { type: 'range', confidence, reasons: ['numeric-distribution'] };
  }
  return stats.uniqueCount > (options.maxCategories ?? 12)
    ? { type: 'none', confidence, reasons: ['too-many-categories'] }
    : {
        type: 'enum',
        confidence,
        reasons: [stats.valueType === 'number' ? 'low-numeric-cardinality' : 'scalar-categories'],
      };
}

export function inferLegendType(
  stats: FieldStats,
  options: GenerateLegendOptions = {}
): LegendRecommendation {
  checkLegendOptions(options);
  return recommend(stats, options);
}

function fieldExists(features: readonly GeoJSONFeature[], field: string): boolean {
  return features.some(({ properties }) => properties !== null && Object.hasOwn(properties, field));
}

function discoverFields(features: readonly GeoJSONFeature[]): Set<string> {
  const fields = new Set<string>();
  for (const { properties } of features) {
    if (properties === null) continue;
    for (const field of Object.getOwnPropertyNames(properties)) fields.add(field);
  }
  return fields;
}

function* fieldValues(features: readonly GeoJSONFeature[], field: string): Iterable<unknown> {
  for (const { properties } of features) {
    yield properties !== null && Object.hasOwn(properties, field) ? properties[field] : undefined;
  }
}

function* arrayValues(values: readonly unknown[]): Iterable<unknown> {
  for (let index = 0; index < values.length; index++) {
    yield Object.hasOwn(values, index) ? values[index] : undefined;
  }
}

function* recordValues(extracted: DataExtractResult): Iterable<unknown> {
  let indicator: string | number | undefined;
  for (const { value, context } of extracted.records) {
    if (extracted.metricKey !== undefined) {
      const metric = Object.hasOwn(context, extracted.metricKey)
        ? context[extracted.metricKey]
        : undefined;
      if (metric === undefined || (indicator !== undefined && indicator !== metric)) {
        invalidOptions('Select one metric before generating a legend.');
      }
      indicator = metric;
    }
    yield value;
  }
}

function compareScalar(left: Scalar, right: Scalar): number {
  if (typeof left !== typeof right) {
    return (
      typeOrder[typeof left as keyof typeof typeOrder] -
      typeOrder[typeof right as keyof typeof typeOrder]
    );
  }
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function itemColor(
  options: GenerateLegendOptions,
  index: number,
  count: number,
  sequential: boolean
): string {
  if (options.colors) return options.colors[index % options.colors.length];
  if (!sequential) return categoricalColors[index % categoricalColors.length];
  return sequentialColors[
    count === 1 ? 6 : Math.round((index * (sequentialColors.length - 1)) / (count - 1))
  ];
}

function enumItems(
  frequencies: ReadonlyMap<Scalar, number>,
  options: GenerateLegendOptions
): EnumItem[] {
  const order = new Map<Scalar, number>();
  for (const value of options.order ?? []) {
    if (!order.has(value)) order.set(value, order.size);
  }
  const overrides = new Map(
    options.categoryOverrides?.map((override) => [override.value, override])
  );
  const entries = Array.from(frequencies).sort(([a, aCount], [b, bCount]) => {
    const aOrder = order.get(a) ?? order.size;
    const bOrder = order.get(b) ?? order.size;
    return aOrder - bOrder || bCount - aCount || compareScalar(a, b);
  });
  return entries.map(([value, count], index) => {
    const override = overrides.get(value);
    return {
      value,
      count,
      label: override?.label ?? String(value),
      color:
        override?.color ?? itemColor(options, index, entries.length, options.role === 'ordinal'),
    };
  });
}

function skipped(
  statistics: FieldStats,
  recommendation: LegendRecommendation
): Extract<LegendResult, { status: 'skipped' }> {
  return {
    status: 'skipped',
    field: statistics.field,
    reason: recommendation.reasons[recommendation.reasons.length - 1],
    statistics,
    recommendation,
  };
}

function generate(
  field: string,
  values: Iterable<unknown>,
  options: GenerateLegendOptions,
  featureCount?: number
): LegendResult {
  const normalization = resolveNormalization(options);
  const { statistics, frequencies, numericFrequencies } = collectStatistics(
    field,
    values,
    normalization,
    options.maxSampleValues ?? 8,
    featureCount
  );
  const recommendation = recommend(statistics, options);
  if (recommendation.type === 'none') return skipped(statistics, recommendation);
  const base = {
    field,
    title: options.title ?? field,
    statistics,
    normalization,
    recommendation,
    ...(options.noData && {
      noData: {
        label: options.noData.label ?? '无数据',
        color: options.noData.color ?? '#9ca3af',
        count: statistics.nullCount,
      },
    }),
  };

  if (recommendation.type === 'enum') {
    return {
      status: 'generated',
      legend: { ...base, type: 'enum', items: enumItems(frequencies, options) },
    };
  }

  const { ranges, ...classification } = classifyFrequencies(
    numericFrequencies,
    statistics.validCount,
    options.classification ?? {}
  );
  if (ranges.length === 0) {
    return {
      status: 'generated',
      legend: {
        ...base,
        type: 'enum',
        items: enumItems(frequencies, options),
        recommendation: {
          ...recommendation,
          type: 'enum',
          reasons: [...recommendation.reasons, 'constant-value'],
        },
      },
    };
  }

  const reasons = [...recommendation.reasons];
  if (classification.method === 'quantile' && (options.classification?.method ?? 'auto') === 'auto')
    reasons.push('auto-quantile');
  if (classification.actualClassCount < classification.requestedClassCount)
    reasons.push('reduced-class-count');
  const items: RangeItem[] = ranges.map((range, index) => ({
    ...range,
    label: '[' + range.min + ', ' + range.max + (range.includeMax ? ']' : ')'),
    color: itemColor(options, index, ranges.length, true),
  }));
  return {
    status: 'generated',
    legend: {
      ...base,
      type: 'range',
      items,
      classification,
      recommendation: { ...recommendation, reasons },
    },
  };
}

export function analyzeGeoJSON(input: GeoJSONInput, options: AnalyzeOptions = {}): GeoJSONAnalysis {
  checkAnalysisOptions(options);
  const features = readFeatures(input);
  const fields = dictionary<FieldStats>();
  const normalization = resolveNormalization(options);
  for (const field of discoverFields(features)) {
    fields[field] = collectStatistics(
      field,
      fieldValues(features, field),
      normalization,
      options.maxSampleValues ?? 8,
      features.length
    ).statistics;
  }
  return { featureCount: features.length, fields };
}

export function generateLegend(
  input: GeoJSONInput,
  field: string,
  options: GenerateLegendOptions = {}
): LegendResult {
  checkLegendOptions(options);
  const features = readFeatures(input);
  if (typeof field !== 'string' || !fieldExists(features, field)) {
    throw new GeoJSONStyleError('INVALID_FIELD', 'Target field does not exist.');
  }
  return generate(field, fieldValues(features, field), options, features.length);
}

function mergeOptions(
  defaults: GenerateLegendOptions,
  options: GenerateLegendOptions
): GenerateLegendOptions {
  return {
    ...defaults,
    ...options,
    data: options.data === undefined ? defaults.data : { ...defaults.data, ...options.data },
    classification:
      options.classification === undefined
        ? defaults.classification
        : { ...defaults.classification, ...options.classification },
    noData:
      options.noData === undefined ? defaults.noData : { ...defaults.noData, ...options.noData },
  };
}

export function generateLegends(
  input: GeoJSONInput,
  options: GenerateLegendsOptions = {}
): GenerateLegendsResult {
  if (!isRecord(options)) invalidOptions('Expected batch options.');
  if (options.fields !== undefined && !isRecord(options.fields))
    invalidOptions('Expected a field options dictionary.');
  const defaults = options.defaults === undefined ? {} : options.defaults;
  checkLegendOptions(defaults);
  const features = readFeatures(input);
  const legends = dictionary<LegendConfig>();
  const fields = dictionary<FieldStats>();
  const skippedFields: Extract<LegendResult, { status: 'skipped' }>[] = [];
  for (const field of discoverFields(features)) {
    const override =
      options.fields && Object.hasOwn(options.fields, field) ? options.fields[field] : undefined;
    let configuration = defaults;
    if (override !== undefined) {
      try {
        if (!isRecord(override)) invalidOptions('Expected a field options object.');
        for (const nested of [override.data, override.classification, override.noData]) {
          if (nested !== undefined && !isRecord(nested))
            invalidOptions('Expected a nested field options object.');
        }
        configuration = mergeOptions(defaults, override);
        checkLegendOptions(configuration);
      } catch (error) {
        if (!(error instanceof GeoJSONStyleError) || error.code !== 'INVALID_OPTIONS') throw error;
        const { statistics } = collectStatistics(
          field,
          fieldValues(features, field),
          resolveNormalization(defaults),
          defaults.maxSampleValues ?? 8,
          features.length
        );
        fields[field] = statistics;
        skippedFields.push(
          skipped(statistics, { type: 'none', confidence: 'high', reasons: ['invalid-options'] })
        );
        continue;
      }
    }
    const result = generate(field, fieldValues(features, field), configuration, features.length);
    if (result.status === 'generated') {
      legends[field] = result.legend;
      fields[field] = result.legend.statistics;
    } else {
      skippedFields.push(result);
      fields[field] = result.statistics;
    }
  }
  return { legends, skippedFields, analysis: { featureCount: features.length, fields } };
}

export function generateLegendFromValues(
  values: readonly unknown[],
  options: GenerateValuesOptions = {}
): LegendResult {
  checkLegendOptions(options);
  if (options.field !== undefined && typeof options.field !== 'string')
    invalidOptions('Expected a field name.');
  if (!Array.isArray(values)) invalidOptions('Expected an array of observations.');
  return generate(options.field ?? 'value', arrayValues(values), options);
}

export function generateLegendFromRecords(
  extracted: DataExtractResult,
  options: GenerateLegendOptions = {}
): RecordLegendResult {
  checkLegendOptions(options);
  return {
    ...generate(
      extracted.source,
      recordValues(extracted),
      options,
      extracted.statistics.featureCount
    ),
    extraction: { ...extracted.statistics },
  };
}

export function matchLegendValue(legend: LegendConfig, rawValue: unknown): LegendMatch {
  const value = normalize(rawValue, legend.normalization);
  if (value === missing)
    return legend.noData ? { status: 'noData', item: legend.noData } : { status: 'noData' };
  if (value === invalid) return { status: 'invalid' };
  const itemIndex =
    legend.type === 'enum'
      ? legend.items.findIndex((item) => item.value === value)
      : typeof value === 'number'
        ? findRange(legend.items, value)
        : -1;
  return itemIndex === -1
    ? { status: 'unmatched' }
    : { status: 'matched', itemIndex, item: legend.items[itemIndex] };
}
