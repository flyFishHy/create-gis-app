import { invalidOptions, isRecord } from './input.js';
import type {
  AnalyzeOptions,
  ClassificationOptions,
  GenerateLegendOptions,
  NormalizationConfig,
  Scalar,
} from './types.js';

const colorPattern = /^#[0-9a-f]{6}$/i;

export function isScalar(value: unknown): value is Scalar {
  return (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function checkInteger(value: unknown, minimum: number, name: string): void {
  if (
    value !== undefined &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum)
  ) {
    invalidOptions(name + ' must be a safe integer greater than or equal to ' + minimum + '.');
  }
}

function checkColor(value: unknown): void {
  if (typeof value !== 'string' || !colorPattern.test(value))
    invalidOptions('Expected a six-digit hex color.');
}

function checkString(value: unknown, name: string): void {
  if (value !== undefined && typeof value !== 'string') invalidOptions(name + ' must be a string.');
}

function checkScalars(value: unknown, name: string): void {
  if (value !== undefined && (!Array.isArray(value) || !Array.from(value).every(isScalar))) {
    invalidOptions(name + ' must contain only finite scalar values.');
  }
}

export function checkAnalysisOptions(options: AnalyzeOptions): void {
  if (!isRecord(options)) invalidOptions('Expected an options object.');
  checkInteger(options.maxSampleValues, 0, 'maxSampleValues');
  if (options.data === undefined) return;
  if (!isRecord(options.data)) invalidOptions('Expected data options.');
  for (const key of ['parseNumericStrings', 'emptyStringAsNull'] as const) {
    const value = options.data[key];
    if (value !== undefined && typeof value !== 'boolean')
      invalidOptions(key + ' must be a boolean.');
  }
  checkScalars(options.data.invalidValues, 'invalidValues');
}

export function resolveNormalization(options: AnalyzeOptions): NormalizationConfig {
  return {
    parseNumericStrings: options.data?.parseNumericStrings ?? false,
    emptyStringAsNull: options.data?.emptyStringAsNull ?? true,
    invalidValues: [...(options.data?.invalidValues ?? [])].map((value) =>
      Object.is(value, -0) ? 0 : value
    ),
  };
}

export function resolveClassification(options: ClassificationOptions) {
  if (!isRecord(options)) invalidOptions('Expected classification options.');
  const { method = 'auto', classCount, breaks } = options;
  if (!['auto', 'manual', 'quantile', 'equal-interval'].includes(method)) {
    invalidOptions('Unknown classification method.');
  }
  checkInteger(classCount, 1, 'classCount');
  const resolvedMethod =
    method === 'auto' ? (breaks === undefined ? 'quantile' : 'manual') : method;
  if (resolvedMethod !== 'manual') {
    if (breaks !== undefined) invalidOptions('Breaks require manual classification.');
    if (classCount !== undefined && classCount > 10_000)
      invalidOptions('Automatic classCount cannot exceed 10000.');
    return { method: resolvedMethod, requestedClassCount: classCount ?? 5 } as const;
  }
  if (!Array.isArray(breaks) || breaks.length < 2)
    invalidOptions('Manual classification requires at least two breaks.');
  for (let index = 0; index < breaks.length; index++) {
    const value = breaks[index];
    if (!Number.isFinite(value) || (index > 0 && value <= breaks[index - 1])) {
      invalidOptions('Manual breaks must be finite and strictly increasing.');
    }
  }
  const requestedClassCount = breaks.length - 1;
  if (classCount !== undefined && classCount !== requestedClassCount) {
    invalidOptions('classCount does not agree with manual breaks.');
  }
  return {
    method: resolvedMethod,
    requestedClassCount,
    breaks: breaks as readonly number[],
  } as const;
}

export function checkLegendOptions(options: GenerateLegendOptions): void {
  checkAnalysisOptions(options);
  checkString(options.title, 'title');
  checkInteger(options.maxEnumValues, 1, 'maxEnumValues');
  checkInteger(options.maxCategories, 1, 'maxCategories');
  if (
    options.role !== undefined &&
    !['ignore', 'identifier', 'category', 'ordinal', 'numeric'].includes(options.role)
  ) {
    invalidOptions('Unknown field role.');
  }
  if (options.classification !== undefined) {
    resolveClassification(options.classification);
    if (options.role === 'category' || options.role === 'ordinal') {
      invalidOptions('A category role cannot specify numeric classification.');
    }
  }
  checkScalars(options.order, 'order');
  if (options.colors !== undefined) {
    if (!Array.isArray(options.colors) || options.colors.length === 0)
      invalidOptions('Expected a non-empty color palette.');
    Array.from(options.colors).forEach(checkColor);
  }
  if (options.categoryOverrides !== undefined) {
    if (!Array.isArray(options.categoryOverrides))
      invalidOptions('Expected an array of category overrides.');
    for (const override of options.categoryOverrides) {
      if (!isRecord(override) || !isScalar(override.value))
        invalidOptions('Expected a scalar category override.');
      checkString(override.label, 'Category label');
      if (override.color !== undefined) checkColor(override.color);
    }
  }
  if (options.noData !== undefined) {
    if (!isRecord(options.noData)) invalidOptions('Expected noData options.');
    checkString(options.noData.label, 'No-data label');
    if (options.noData.color !== undefined) checkColor(options.noData.color);
  }
}
