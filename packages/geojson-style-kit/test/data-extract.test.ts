import { describe, expect, it } from 'vitest';
import {
  extractDataRecords,
  generateLegend,
  generateLegendFromRecords,
  generateLegendFromValues,
  matchLegendValue,
  type DataSourceConfig,
  type GeoJSONFeature,
  type GeoJSONInput,
  type GenerateLegendOptions,
} from '../src/index.js';

function feature(
  properties: GeoJSONFeature['properties'],
  geometry: unknown = null
): GeoJSONFeature {
  return Object.freeze({ type: 'Feature', properties, geometry });
}

function collection(...features: GeoJSONFeature[]): GeoJSONInput {
  return { type: 'FeatureCollection', features };
}

const source: DataSourceConfig = {
  name: 'value',
  path: ['properties', 'series'],
  iterate: [
    { over: 'entries', keyAs: 'time' },
    { over: 'entries', keyAs: 'metric' },
  ],
  metricKey: 'metric',
  where: { metric: { eq: 'value' } },
};

describe('Data Extract', () => {
  it('preserves references and distinguishes missing paths, null and absent leaves', () => {
    const geometry = { type: 'Point', coordinates: [0, 0] };
    const original = feature(
      Object.freeze({
        series: Object.freeze({
          early: Object.freeze({ value: 80, other: 5 }),
          late: Object.freeze({ value: null }),
        }),
      }),
      geometry
    );
    const input = collection(
      original,
      feature(null),
      feature({ series: null }),
      feature({ series: {} })
    );
    const before = JSON.stringify(input);
    const result = extractDataRecords(input, source);
    expect(result.statistics).toEqual({
      featureCount: 4,
      pathFoundFeatureCount: 3,
      emittedFeatureCount: 1,
      recordCount: 2,
      filteredRecordCount: 1,
    });
    expect(
      result.records.map(({ value, featureIndex, context }) => ({ value, featureIndex, context }))
    ).toEqual([
      { value: 80, featureIndex: 0, context: { time: 'early', metric: 'value' } },
      { value: null, featureIndex: 0, context: { time: 'late', metric: 'value' } },
    ]);
    expect(
      result.records.every(({ feature }) => feature === original && feature.geometry === geometry)
    ).toBe(true);
    expect(result.records[0].context).not.toBe(result.records[1].context);
    expect(JSON.stringify(input)).toBe(before);
    expect(generateLegendFromRecords(result)).toMatchObject({
      extraction: result.statistics,
      legend: {
        statistics: {
          featureCount: 4,
          sampleCount: 2,
          validCount: 1,
          nullCount: 1,
          invalidCount: 0,
        },
      },
    });
    expect(
      extractDataRecords(feature({ series: null }), {
        name: 'direct',
        path: ['properties', 'series'],
      }).records[0].value
    ).toBeNull();
  });

  it('counts rejected leaves exactly, including a whole rejected branch and partially filtered features', () => {
    const input = collection(
      feature({
        series: {
          early: { value: 1, other: 2 },
          empty: {},
          broken: null,
          late: { value: 3, other: 4 },
        },
      }),
      feature({ series: { early: { value: 5, other: null } } })
    );
    const where = { metric: { eq: 'value' }, time: { eq: 'late' } };
    const expected = extractDataRecords(input, { ...source, where: undefined }).records;
    const filtered = expected.filter(
      ({ context }) => context.metric === 'value' && context.time === 'late'
    );
    const actual = extractDataRecords(input, { ...source, where });
    expect(actual.records).toEqual(filtered);
    expect(actual.statistics).toEqual({
      featureCount: 2,
      pathFoundFeatureCount: 2,
      emittedFeatureCount: 1,
      recordCount: 1,
      filteredRecordCount: 5,
    });
    const empty = extractDataRecords(input, { ...source, where: { time: { eq: 'missing' } } });
    expect(empty.statistics).toMatchObject({
      emittedFeatureCount: 0,
      recordCount: 0,
      filteredRecordCount: 6,
    });
    expect(generateLegendFromRecords(empty)).toMatchObject({
      status: 'skipped',
      extraction: empty.statistics,
      statistics: { sampleCount: 0, nullCount: 0 },
    });
  });

  it('reads only own properties and preserves typed array indices and special context keys', () => {
    const sparse = new Array<number>(3);
    sparse[0] = 1;
    sparse[2] = 3;
    const own = JSON.parse('{"__proto__":{"value":2}}') as Record<string, unknown>;
    const input = feature({ sparse, own });
    expect(
      extractDataRecords(input, { name: 'holes', path: ['properties', 'sparse', 1] }).records
    ).toEqual([]);
    expect(
      extractDataRecords(input, { name: 'string', path: ['properties', 'sparse', '0'] }).records
    ).toEqual([]);
    expect(
      extractDataRecords(input, { name: 'base', path: ['properties', 'constructor'] }).records
    ).toEqual([]);
    expect(
      extractDataRecords(input, { name: 'own', path: ['properties', 'own', '__proto__', 'value'] })
        .records[0].value
    ).toBe(2);
    const array: DataSourceConfig = {
      name: 'array',
      path: ['properties', 'sparse'],
      iterate: [{ over: 'entries', keyAs: '__proto__' }],
    };
    const output = extractDataRecords(input, array);
    expect(output.records.map(({ context }) => context.__proto__)).toEqual([0, 2]);
    expect(
      extractDataRecords(input, { ...array, where: JSON.parse('{"__proto__":{"eq":"0"}}') }).records
    ).toEqual([]);
  });

  it('rejects malformed configurations and mixed metrics', () => {
    const input = feature({ series: { late: { value: 80, other: 5 } } });
    const invalidConfigs: readonly unknown[] = [
      { ...source, path: [] },
      { ...source, metricKey: 'undeclared' },
      { ...source, iterate: [source.iterate![0], source.iterate![0]] },
      { ...source, where: { unknown: { eq: 'value' } } },
      { ...source, where: { metric: { eq: 'value', gt: 1 } } },
    ];
    for (const invalidConfig of invalidConfigs) {
      expect(() => extractDataRecords(input, invalidConfig as DataSourceConfig)).toThrow(
        expect.objectContaining({ code: 'INVALID_OPTIONS' })
      );
    }
    expect(() =>
      generateLegendFromRecords(extractDataRecords(input, { ...source, where: undefined }))
    ).toThrow(expect.objectContaining({ code: 'INVALID_OPTIONS' }));
  });

  it('generates a fixed scale and a separate single-time scale using shared algorithms', () => {
    const nested = collection(
      feature({ series: { early: { value: 80 }, late: { value: 95 } } }),
      feature({ series: { early: { value: 90 }, late: { value: 100 } } })
    );
    const options: GenerateLegendOptions = {
      classification: { method: 'equal-interval', classCount: 2 },
    };
    const fixed = generateLegendFromRecords(extractDataRecords(nested, source), options);
    const late = extractDataRecords(nested, {
      ...source,
      where: { ...source.where, time: { eq: 'late' } },
    });
    const instant = generateLegendFromRecords(late, options);
    const direct = generateLegend(
      collection(feature({ value: 95 }), feature({ value: 100 })),
      'value',
      options
    );
    const values = generateLegendFromValues([95, 100], options);
    expect(fixed).toMatchObject({ legend: { classification: { breaks: [80, 90, 100] } } });
    expect(instant).toMatchObject({ legend: { classification: { breaks: [95, 97.5, 100] } } });
    if (
      fixed.status !== 'generated' ||
      instant.status !== 'generated' ||
      direct.status !== 'generated' ||
      values.status !== 'generated'
    ) {
      throw new Error('Expected four legends.');
    }
    expect(instant.legend).toEqual(direct.legend);
    expect(instant.legend.items).toEqual(values.legend.items);
    expect(late.records.map(({ value }) => matchLegendValue(fixed.legend, value))).toMatchObject([
      { status: 'matched', itemIndex: 1 },
      { status: 'matched', itemIndex: 1 },
    ]);
  });

  it('handles deeply nested inputs without exhausting the call stack', () => {
    const depth = 3000;
    let nested: unknown = 1;
    for (let index = 0; index < depth; index++) nested = { key: nested };
    const result = extractDataRecords(feature({ nested }), {
      name: 'deep',
      path: ['properties', 'nested'],
      iterate: Array.from({ length: depth }, (_, index) => ({
        over: 'entries',
        keyAs: 'depth-' + index,
      })),
    });
    expect(result.records[0].value).toBe(1);
    expect(Object.keys(result.records[0].context)).toHaveLength(depth);
  });
});
