import type { FieldStats, NormalizationConfig, Scalar } from './types.js';

const decimal = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
export const missing = Symbol('missing');
export const invalid = Symbol('invalid');

export function normalize(
  raw: unknown,
  config: NormalizationConfig,
  sentinels?: ReadonlySet<unknown>
): Scalar | typeof missing | typeof invalid {
  if (raw === null || raw === undefined || (raw === '' && config.emptyStringAsNull)) return missing;
  if (sentinels ? sentinels.has(raw) : config.invalidValues.includes(raw as Scalar)) return invalid;
  let value = raw;
  if (typeof value === 'string' && value !== '' && config.parseNumericStrings) {
    const trimmed = value.trim();
    if (!decimal.test(trimmed)) return invalid;
    value = Number(trimmed);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value || 0 : invalid;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  return invalid;
}

export type NumericFrequencies = readonly (readonly [value: number, count: number])[];

export function interpolate(left: number, right: number, fraction: number): number {
  if (fraction === 0) return left;
  if (fraction === 1) return right;
  if (left < 0 && right > 0) return left * (1 - fraction) + right * fraction;
  return Math.min(right, Math.max(left, left + (right - left) * fraction));
}

export function createQuantile(
  frequencies: NumericFrequencies,
  count: number
): (p: number) => number {
  let index = 0;
  let end = frequencies[0][1];
  return (p) => {
    const rank = (count - 1) * p;
    const lowerRank = Math.floor(rank);
    // Keep the cursor at the lower rank so repeated requests in the same gap are stable.
    while (lowerRank >= end) end += frequencies[++index][1];
    const left = frequencies[index][0];
    const right = lowerRank + 1 < end ? left : (frequencies[index + 1]?.[0] ?? left);
    return interpolate(left, right, rank - lowerRank);
  };
}

function numericStatistics(frequencies: NumericFrequencies, validCount: number) {
  const min = frequencies[0][0];
  const max = frequencies[frequencies.length - 1][0];
  const scale = Math.max(Math.abs(min), Math.abs(max));
  let scaledSum = 0;
  let integerCount = 0;
  for (const [value, count] of frequencies) {
    if (scale !== 0) scaledSum += (value / scale) * (count / validCount);
    if (Number.isInteger(value)) integerCount += count;
  }
  return {
    min,
    max,
    mean: Math.max(min, Math.min(max, scaledSum * scale)),
    median: createQuantile(frequencies, validCount)(0.5),
    integerRatio: integerCount / validCount,
  };
}

export function collectStatistics(
  field: string,
  values: Iterable<unknown>,
  normalization: NormalizationConfig,
  maxSampleValues: number,
  featureCount?: number
) {
  let sampleCount = 0;
  let validCount = 0;
  let nullCount = 0;
  let invalidCount = 0;
  const frequencies = new Map<Scalar, number>();
  const sampleValues: Scalar[] = [];
  const types = new Set<'number' | 'string' | 'boolean'>();
  const sentinels = new Set(normalization.invalidValues);
  for (const raw of values) {
    sampleCount++;
    const value = normalize(raw, normalization, sentinels);
    if (value === missing) {
      nullCount++;
    } else if (value === invalid) {
      invalidCount++;
    } else {
      validCount++;
      types.add(typeof value as 'number' | 'string' | 'boolean');
      const previousCount = frequencies.get(value);
      if (previousCount === undefined && sampleValues.length < maxSampleValues)
        sampleValues.push(value);
      frequencies.set(value, (previousCount ?? 0) + 1);
    }
  }
  const valueType = types.size > 1 ? 'mixed' : (types.values().next().value ?? 'empty');
  const numericFrequencies =
    valueType === 'number'
      ? Array.from(frequencies as Map<number, number>).sort(([a], [b]) => a - b)
      : [];
  const statistics: FieldStats = {
    field,
    ...(featureCount === undefined ? {} : { featureCount }),
    sampleCount,
    validCount,
    nullCount,
    invalidCount,
    uniqueCount: frequencies.size,
    uniqueRatio: validCount === 0 ? 0 : frequencies.size / validCount,
    nullRatio: sampleCount === 0 ? 0 : nullCount / sampleCount,
    valueType,
    sampleValues,
    ...(numericFrequencies.length ? numericStatistics(numericFrequencies, validCount) : {}),
  };
  return { statistics, frequencies, numericFrequencies };
}
