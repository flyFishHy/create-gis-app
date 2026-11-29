import { resolveClassification } from './options.js';
import type { ClassificationOptions, ClassificationResult, RangeRule } from './types.js';
import { createQuantile, interpolate, type NumericFrequencies } from './values.js';

function exceedsUpperBound(value: number, range: RangeRule): boolean {
  return value > range.max || (value === range.max && !range.includeMax);
}

export function findRange(ranges: readonly RangeRule[], value: number): number {
  let left = 0;
  let right = ranges.length;
  while (left < right) {
    const middle = left + Math.floor((right - left) / 2);
    if (exceedsUpperBound(value, ranges[middle])) left = middle + 1;
    else right = middle;
  }
  return left < ranges.length && value >= ranges[left].min ? left : -1;
}

function countRanges(breaks: readonly number[], frequencies: NumericFrequencies): RangeRule[] {
  let cursor = 0;
  const ranges: RangeRule[] = [];
  for (let index = 1; index < breaks.length; index++) {
    const range = {
      min: breaks[index - 1],
      max: breaks[index],
      includeMax: index === breaks.length - 1,
      count: 0,
    };
    while (cursor < frequencies.length) {
      const [value, count] = frequencies[cursor];
      if (exceedsUpperBound(value, range)) break;
      if (value >= range.min) range.count += count;
      cursor++;
    }
    ranges.push(range);
  }
  return ranges;
}

function mergeEmptyRanges(breaks: readonly number[], ranges: readonly RangeRule[]): number[] {
  const merged = [breaks[0]];
  for (const range of ranges) {
    if (range.count !== 0) merged.push(range.max);
  }
  // Preserve the upper endpoint when an empty last range merges into its neighbor.
  merged[merged.length - 1] = breaks[breaks.length - 1];
  return merged;
}

export function classifyFrequencies(
  frequencies: NumericFrequencies,
  validCount: number,
  options: ClassificationOptions
): ClassificationResult {
  const resolved = resolveClassification(options);
  const { method, requestedClassCount } = resolved;
  if (resolved.method === 'manual') {
    const breaks = resolved.breaks.map((value) => value || 0);
    return {
      method,
      requestedClassCount,
      actualClassCount: requestedClassCount,
      breaks,
      ranges: countRanges(breaks, frequencies),
    };
  }
  if (frequencies.length < 2) {
    return { method, requestedClassCount, actualClassCount: 0, breaks: [], ranges: [] };
  }

  const min = frequencies[0][0];
  const max = frequencies[frequencies.length - 1][0];
  const quantile = method === 'quantile' ? createQuantile(frequencies, validCount) : undefined;
  let breaks = [min];
  for (let index = 1; index < requestedClassCount; index++) {
    const fraction = index / requestedClassCount;
    const limit = quantile ? quantile(fraction) : interpolate(min, max, fraction);
    if (limit > breaks[breaks.length - 1] && limit < max) breaks.push(limit || 0);
  }
  breaks.push(max);
  let ranges = countRanges(breaks, frequencies);
  if (method === 'quantile' && ranges.some((range) => range.count === 0)) {
    breaks = mergeEmptyRanges(breaks, ranges);
    ranges = countRanges(breaks, frequencies);
  }
  return { method, requestedClassCount, actualClassCount: ranges.length, breaks, ranges };
}

export function classifyNumericValues(
  values: readonly number[],
  options: ClassificationOptions = {}
): ClassificationResult {
  const frequencies = new Map<number, number>();
  let validCount = 0;
  for (let index = 0; index < values.length; index++) {
    if (!Object.hasOwn(values, index)) continue;
    const value = values[index];
    if (Number.isFinite(value)) {
      frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
      validCount++;
    }
  }
  return classifyFrequencies(
    Array.from(frequencies).sort(([a], [b]) => a - b),
    validCount,
    options
  );
}
