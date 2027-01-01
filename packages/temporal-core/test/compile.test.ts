import { expect, it } from 'vitest';
import { compileSeries, parseTime, TemporalError } from '@gis-kit/temporal-core';

const spec = { recordField: 'id', timeField: 'ts' };

it('parses integer milliseconds, exact fractional seconds, offsets and leap days', () => {
  expect(parseTime(0, 'epoch-s')).toBe(0);
  expect(parseTime(1.001, 'epoch-s')).toBe(1001);
  expect(parseTime(-0.125, 'epoch-s')).toBe(-125);
  expect(parseTime('1970-01-01T08:00:00+08:00', 'iso8601')).toBe(0);
  expect(parseTime('1969-12-31T23:30:00.12-00:30', 'iso8601')).toBe(120);
  expect(parseTime('2000-02-29T00:00:00.1Z', 'iso8601')).toBe(Date.UTC(2000, 1, 29, 0, 0, 0, 100));
  expect(parseTime('0001-01-01T00:00:00Z', 'iso8601')).toBe(-62135596800000);
  expect(parseTime(8640000000000000)).toBe(8640000000000000);
});

it.each([
  '2025-02-29T00:00:00Z',
  '2024-04-31T00:00:00Z',
  '2024-01-01T24:00:00Z',
  '2020-01-01T00:00:00',
  '2020-01-01',
  '2020-02-01T12:00:00+24:00',
  '2020-01-01T00:00:00-01:60',
  '2024-02-29T00:00:00.0001Z',
  '2024-02-29T00:00:60Z',
])('rejects invalid ISO time %s', (value) => {
  expect(() => parseTime(value, 'iso8601')).toThrow(TemporalError);
});

it('rejects unsafe, sub-millisecond and coerced times with the original row and field', () => {
  for (const ts of [1.25, Infinity, NaN, '0', null, 8640000000000001]) {
    expect(() =>
      compileSeries(
        [
          { id: 0, ts: 2, v: 0 },
          { id: 0, ts, v: 1 },
        ],
        spec
      )
    ).toThrow(expect.objectContaining({ reason: 'invalid-time', field: 'ts', row: 1 }));
  }
  for (const ts of [0.0001, 8640000000001]) {
    expect(() => parseTime(ts, 'epoch-s')).toThrow(TemporalError);
  }
});

it('stable-sorts each channel, merges equal instants and copies coordinates', () => {
  const coord = [1, 2];
  const rows = [
    { id: 0, ts: '1970-01-01T00:00:01Z', value: 0, coord },
    { id: 0, ts: '1970-01-01T08:00:00+08:00', coord: [0, 0], value: 2 },
    { id: 0, ts: '1969-12-31T19:00:00-05:00', value: 3, flag: false },
    { id: 0, ts: '1970-01-01T00:00:00Z', value: null },
    { id: 1, ts: '1970-01-01T00:01:00Z', ignore: 'skipped' },
  ];
  const copy = structuredClone(rows);
  const result = compileSeries(rows, {
    ...spec,
    timeFormat: 'iso8601',
    position: 'coord',
    fields: ['value', 'flag'],
  });
  expect(rows).toEqual(copy);
  coord[0] = 100;
  expect(result.entities.size).toBe(1);
  const entity = result.entities.get(0)!;
  expect(entity.position?.values).toEqual([
    [0, 0],
    [1, 2],
  ]);
  expect(entity.attributes.get('value')).toEqual({
    times: Float64Array.of(0, 1000),
    values: [null, 0],
  });
  expect(entity.attributes.get('flag')?.values).toEqual([false]);
  expect(result.extent).toEqual({ start: 0, end: 1000 });
  expect(result.diagnostics).toEqual({ inputRows: 5, duplicateOverrides: 2, skippedRows: 1 });
});

it('infers the scalar union across all rows and keeps ID types distinct', () => {
  const result = compileSeries(
    [
      {
        id: '01',
        ts: 0,
        flag: false,
        value: null,
        empty: null,
        coord: [1, 2],
        geometry: 3,
        gisToolId: 3,
      },
      { id: '1', ts: 3, value: '', nested: {} },
      { id: 1, ts: -3, count: 0, constructor: 'blocked' },
      Object.assign(Object.create(null), { id: 0, ts: 1, count: 1 }),
    ],
    spec
  );
  expect([...result.entities.keys()]).toEqual(['01', '1', 1, 0]);
  expect(result.fields).toEqual(['flag', 'value', 'count']);
  expect(result.extent).toEqual({ start: -3, end: 3 });
  expect(result.entities.get('01')?.attributes.get('value')?.values).toEqual([null]);
  expect(
    compileSeries([{ id: 1, ts: 0, empty: null }], { ...spec, fields: ['empty'] }).fields
  ).toEqual(['empty']);
});

it('ignores nested cells only for inferred attributes', () => {
  const rows = [
    { id: 1, ts: 0, v: 'ok' },
    { id: 1, ts: 5, v: { detail: 1 } },
  ];
  const series = compileSeries(rows, spec);
  expect(series.extent).toEqual({ start: 0, end: 0 });
  expect(series.diagnostics.skippedRows).toBe(1);
  expect(() => compileSeries(rows, { ...spec, fields: ['v'] })).toThrow('invalid-scalar');
});

it('allows an empty table and defers coverage checks until the first nonempty input', () => {
  const inferred = compileSeries([{ id: 1, ts: 0, value: null, coord: [1, 2] }], {
    ...spec,
    position: 'coord',
  });
  expect(inferred.fields).toEqual([]);
  const mapped = { ...spec, position: 'coord', fields: ['speed'], linearFields: ['speed'] };
  expect(compileSeries([], mapped)).toMatchObject({
    extent: null,
    fields: ['speed'],
    entities: new Map(),
  });
  expect(() => compileSeries([{ id: 'a', ts: 1, speed: 3 }], mapped)).toThrow('missing-position');
  expect(() => compileSeries([{ id: 'a', ts: 1, coord: [0, 0] }], mapped)).toThrow('missing-field');
  expect(() => compileSeries([{ id: 'a', ts: 1, v: null }], spec)).toThrow('missing-attributes');
});

it('rejects malformed tables, inherited properties, non-scalars, coercion and bad numeric samples before merging', () => {
  for (const value of [{}, null, [null], [[]], [Object.create({ id: 1, ts: 2, v: 3 })]]) {
    expect(() => compileSeries(value, { ...spec, fields: ['v'] })).toThrow(TemporalError);
  }
  for (const id of ['', ' ', null, 1.1, 2 ** 53, false]) {
    expect(() => compileSeries([{ id, ts: 0, v: 2 }], spec)).toThrow('invalid-id');
  }
  for (const value of [[], {}, NaN, Infinity, undefined]) {
    expect(() => compileSeries([{ id: 1, ts: 1, value }], { ...spec, fields: ['value'] })).toThrow(
      'invalid-scalar'
    );
  }
  expect(() =>
    compileSeries(
      [
        { id: 1, ts: 1, v: '1' },
        { id: 1, ts: 1, v: 2 },
      ],
      { ...spec, linearFields: ['v'] }
    )
  ).toThrow(expect.objectContaining({ row: 0, field: 'v', reason: 'invalid-linear-value' }));
});

it('never assembles a position across rows and distinguishes double null from absent coordinates', () => {
  const pair = { ...spec, position: { x: 'lon', y: 'lat' } };
  const valid = { id: 'a', ts: 0, lon: 0, lat: 0 };
  const data = compileSeries(
    [valid, { id: 'a', ts: 1, lon: null, lat: null }, { id: 'a', ts: 2, speed: 3 }],
    pair
  );
  expect(data.entities.get('a')?.position?.values).toEqual([[0, 0], null]);
  expect(data.fields).toEqual(['speed']);
  expect(() =>
    compileSeries(
      [
        { id: 'a', ts: 0, lon: 1 },
        { id: 'a', ts: 0, lat: 1 },
      ],
      pair
    )
  ).toThrow(expect.objectContaining({ row: 0, field: 'lat' }));
  for (const coord of [
    [0],
    [1, 2, 3],
    [181, 0],
    [0, -91],
    ['1', 0],
    [1, Infinity],
    [null, 1],
    {},
  ]) {
    expect(() => compileSeries([{ id: 1, ts: 0, coord }], { ...spec, position: 'coord' })).toThrow(
      TemporalError
    );
  }
  expect(() =>
    compileSeries([{ id: 1, ts: 0, coord: [0, 20037509] }], {
      ...spec,
      position: 'coord',
      positionProjection: 'EPSG:3857',
    })
  ).toThrow('invalid-coordinate');
});
