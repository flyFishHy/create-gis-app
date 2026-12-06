import { describe, expect, it } from 'vitest';
import {
  analyzeGeoJSON,
  classifyNumericValues,
  generateLegend,
  generateLegends,
  generateLegendFromValues,
  inferLegendType,
  matchLegendValue,
  type GeoJSONFeature,
  type GeoJSONInput,
  type LegendConfig,
  type LegendResult,
} from '../src/index.js';
import {
  baseColor,
  categoryCases,
  categoryItems,
  frequencyObservations,
  intervalCases,
  intervalItems,
  missingColor,
} from './matching-cases.js';

function feature(properties: GeoJSONFeature['properties']): GeoJSONFeature {
  return Object.freeze({ type: 'Feature', properties, geometry: null });
}

function collection(...features: GeoJSONFeature[]): GeoJSONInput {
  return { type: 'FeatureCollection', features };
}

function legend(result: LegendResult): LegendConfig {
  if (result.status !== 'generated') throw new Error(result.reason);
  return result.legend;
}

it('matches the shared strict category and closed-endpoint interval cases', () => {
  const base = {
    ...legend(
      generateLegendFromValues([0, 1], { role: 'category', noData: { color: missingColor } })
    ),
    normalization: { parseNumericStrings: false, emptyStringAsNull: false, invalidValues: [] },
  };
  const examples = [
    { scheme: { ...base, type: 'enum', items: categoryItems }, cases: categoryCases },
    {
      scheme: {
        ...base,
        type: 'range',
        items: intervalItems,
        classification: {
          method: 'manual',
          requestedClassCount: 2,
          actualClassCount: 2,
          breaks: [0, 2, 4],
        },
      },
      cases: intervalCases,
    },
  ] as const;
  for (const { scheme, cases } of examples) {
    for (const sample of cases) {
      const result = matchLegendValue(scheme, sample.value);
      expect(result.status, sample.name).toBe(sample.status);
      const color = 'item' in result ? result.item?.color : undefined;
      expect(color ?? baseColor, sample.name).toBe(sample.color);
    }
  }
});

it('generates a typed category from the native frequency observations', () => {
  const scheme = legend(generateLegendFromValues(frequencyObservations, { role: 'category' }));
  expect(matchLegendValue(scheme, 3500)).toMatchObject({ status: 'matched', item: { count: 2 } });
  expect(matchLegendValue(scheme, 1800)).toMatchObject({ status: 'matched', item: { count: 1 } });
  expect(matchLegendValue(scheme, '3500')).toEqual({ status: 'unmatched' });
});

describe('observations and options', () => {
  it('returns a bounded JSON summary and distinguishes missing, valid and invalid values', () => {
    const data = collection(
      feature({ x: 1 }),
      feature({ x: '' }),
      feature({ x: null }),
      feature({ x: undefined }),
      feature(null),
      feature({ x: Infinity }),
      feature({ x: { nested: 2 } }),
      feature({ x: '1' }),
      feature({ x: 1 })
    );
    const summary = analyzeGeoJSON(data, { maxSampleValues: 1 });
    expect(summary.fields.x).toEqual({
      field: 'x',
      featureCount: 9,
      sampleCount: 9,
      validCount: 3,
      nullCount: 4,
      invalidCount: 2,
      valueType: 'mixed',
      uniqueCount: 2,
      uniqueRatio: 2 / 3,
      nullRatio: 4 / 9,
      sampleValues: [1],
    });
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
    expect(inferLegendType(summary.fields.x)).toMatchObject({
      type: 'none',
      reasons: ['mixed-value-types'],
    });
    const result = legend(generateLegend(data, 'x', { role: 'category' }));
    expect(result.items).toMatchObject([
      { value: 1, count: 2 },
      { value: '1', count: 1 },
    ]);
  });

  it('only applies opted-in decimal parsing and uses raw typed sentinels', () => {
    const result = legend(
      generateLegendFromValues(
        [' 01 ', '-9999', -9999, '', '  ', '0x10', '1e500', '1.5e+1', -0, undefined, Number.NaN],
        {
          data: { parseNumericStrings: true, emptyStringAsNull: false, invalidValues: [-9999] },
          role: 'category',
          noData: {},
        }
      )
    );
    expect(result.statistics).toMatchObject({
      sampleCount: 11,
      validCount: 5,
      nullCount: 1,
      invalidCount: 5,
    });
    const restored = JSON.parse(JSON.stringify(result)) as LegendConfig;
    expect(matchLegendValue(restored, '-9999')).toMatchObject({
      status: 'matched',
      item: { value: -9999 },
    });
    expect(matchLegendValue(restored, -9999)).toEqual({ status: 'invalid' });
    expect(matchLegendValue(restored, ' 01 ')).toMatchObject({
      status: 'matched',
      item: { value: 1 },
    });
    expect(matchLegendValue(restored, '')).toMatchObject({
      status: 'matched',
      item: { value: '' },
    });
    expect(matchLegendValue(restored, ' ')).toEqual({ status: 'invalid' });
    expect(matchLegendValue(restored, undefined)).toEqual({
      status: 'noData',
      item: { count: 1, label: '无数据', color: '#9ca3af' },
    });
    const defaults = legend(generateLegendFromValues(['10', '01']));
    expect(matchLegendValue(defaults, 10)).toEqual({ status: 'unmatched' });
    expect(matchLegendValue(defaults, null)).toEqual({ status: 'noData' });
  });

  it('keeps special own keys and applies typed order and presentation overrides', () => {
    const properties = JSON.parse('{"__proto__":1,"constructor":"test"}') as Record<
      string,
      unknown
    >;
    const result = generateLegends(feature(Object.freeze(properties)));
    expect(Object.hasOwn(result.legends, '__proto__')).toBe(true);
    expect(result.legends.constructor).toMatchObject({ title: 'constructor' });
    const typed = legend(
      generateLegendFromValues([1, '1', 1, false, 'a'], {
        role: 'ordinal',
        order: ['1'],
        categoryOverrides: [{ value: '1', label: 'one', color: '#112233' }],
      })
    );
    expect(typed.items).toMatchObject([
      { value: '1', label: 'one', color: '#112233' },
      { value: 1, count: 2 },
      { value: 'a', count: 1 },
      { value: false, count: 1 },
    ]);
  });

  it('shares batch and single-field behavior and isolates invalid field settings', () => {
    const data = collection(feature({ x: 6, y: 'on', id: 1 }), feature({ x: 10, y: 'off', id: 2 }));
    const batch = generateLegends(data, {
      defaults: { maxSampleValues: 2, classification: { method: 'manual', breaks: [0, 8, 12] } },
      fields: { x: { classification: { classCount: 2 } }, y: { colors: ['red'] } },
    });
    expect(batch.legends.x).toEqual(
      legend(
        generateLegend(data, 'x', {
          maxSampleValues: 2,
          classification: { method: 'manual', breaks: [0, 8, 12], classCount: 2 },
        })
      )
    );
    expect(batch.skippedFields).toMatchObject([{ field: 'y', reason: 'invalid-options' }]);
    expect(batch.analysis.fields.y.validCount).toBe(2);
    expect(generateLegends(data).skippedFields).toMatchObject([
      { field: 'id', reason: 'identifier-field' },
    ]);
  });

  it('handles empty input, absent fields and invalid input or options', () => {
    expect(analyzeGeoJSON(collection())).toEqual({ featureCount: 0, fields: {} });
    expect(generateLegendFromValues(new Array(2))).toMatchObject({
      status: 'skipped',
      statistics: { sampleCount: 2, validCount: 0, nullCount: 2, nullRatio: 1, uniqueRatio: 0 },
    });
    expect(() => generateLegend(feature(null), 'missing')).toThrow(
      expect.objectContaining({ code: 'INVALID_FIELD' })
    );
    expect(() =>
      analyzeGeoJSON({ type: 'FeatureCollection', features: [null] } as unknown as GeoJSONInput)
    ).toThrow(expect.objectContaining({ code: 'INVALID_GEOJSON' }));
    expect(() => analyzeGeoJSON({ type: 'Point' } as unknown as GeoJSONInput)).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_INPUT' })
    );
    expect(() => generateLegends(feature({ x: 1 }), { defaults: { colors: [] } })).toThrow(
      expect.objectContaining({ code: 'INVALID_OPTIONS' })
    );
  });
});

describe('numeric classification', () => {
  it('retains empty equal-width and manual ranges, and resolves exact boundaries', () => {
    const equal = classifyNumericValues(Object.freeze([0, 8]), {
      method: 'equal-interval',
      classCount: 4,
    });
    expect(equal.breaks).toEqual([0, 2, 4, 6, 8]);
    expect(equal.ranges.map(({ count }) => count)).toEqual([1, 0, 0, 1]);
    const result = legend(
      generateLegendFromValues([-1, 0, 2, 6, 8, 9], { classification: { breaks: [0, 2, 4, 6, 8] } })
    );
    expect(result).toMatchObject({
      classification: { method: 'manual', requestedClassCount: 4, actualClassCount: 4 },
    });
    expect(result.items.map(({ count }) => count)).toEqual([1, 1, 0, 2]);
    expect(matchLegendValue(result, 2)).toMatchObject({ status: 'matched', itemIndex: 1 });
    expect(matchLegendValue(result, 8)).toMatchObject({ status: 'matched', itemIndex: 3 });
    expect(matchLegendValue(result, 9)).toEqual({ status: 'unmatched' });
    expect(matchLegendValue(result, '2')).toEqual({ status: 'unmatched' });
    expect(matchLegendValue(result, Infinity)).toEqual({ status: 'invalid' });
  });

  it('uses weighted Type 7 quantiles, deduplicates endpoints, and merges empty ranges', () => {
    const result = classifyNumericValues([1, 1, 1, 10], { method: 'quantile', classCount: 4 });
    expect(result).toMatchObject({
      requestedClassCount: 4,
      actualClassCount: 2,
      breaks: [1, 3.25, 10],
    });
    expect(result.ranges.map(({ count }) => count)).toEqual([3, 1]);
    const sparse = classifyNumericValues([0, 12, 24], { method: 'quantile', classCount: 8 });
    expect(sparse.breaks).toEqual([0, 3, 15, 24]);
    expect(sparse.ranges.map(({ count }) => count)).toEqual([1, 1, 1]);
    const repeats = classifyNumericValues([0, 0, 10, 20], { method: 'quantile', classCount: 6 });
    expect(repeats.breaks).toEqual([0, 5, 15, 20]);
  });

  it('handles constants, malformed manual breaks and extreme finite observations', () => {
    const constant = legend(generateLegendFromValues([2, 2], { role: 'numeric' }));
    expect(constant).toMatchObject({ type: 'enum', items: [{ value: 2, count: 2 }] });
    expect(classifyNumericValues([2, 2])).toMatchObject({ actualClassCount: 0, ranges: [] });
    expect(
      classifyNumericValues([2, 2], { breaks: [0, 2, 3] }).ranges.map(({ count }) => count)
    ).toEqual([0, 2]);
    for (const breaks of [
      [1, 1],
      [2, 1],
      [0, Infinity],
    ]) {
      expect(() => classifyNumericValues([], { breaks })).toThrow(
        expect.objectContaining({ code: 'INVALID_OPTIONS' })
      );
    }
    const extreme = legend(
      generateLegendFromValues([-Number.MAX_VALUE, Number.MAX_VALUE], {
        classification: { classCount: 2 },
      })
    );
    expect(extreme).toMatchObject({
      classification: { breaks: [-Number.MAX_VALUE, 0, Number.MAX_VALUE] },
      statistics: { median: 0, mean: 0 },
    });
  });
});
