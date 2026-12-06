// @vitest-environment node
import { expect, it } from 'vitest';
import {
  aggregateGrid,
  findGridCell,
  getGridCellMembers,
  getGridMetricObservations,
  projectLonLatToWebMercator,
  readGridCell,
} from '@gis-kit/spatial-analysis';
import type { GridAggregateOptions, XYPoint } from '@gis-kit/spatial-analysis';
import { grid, metrics, oracleGroups, oracleMetric, points } from './oracle.js';

it('matches the hand-calculated columns, sparse bounds, queries and CSR', () => {
  const result = aggregateGrid(
    { kind: 'xy', crs: grid.crs, points },
    { grid, metrics, membership: 'indices' }
  );
  expect(result.stats).toEqual({
    inputCount: 7,
    acceptedCount: 6,
    invalidPointCount: 1,
    outsideExtentCount: 0,
    cellCount: 3,
  });
  expect(result.bounds).toEqual([-100, 0, 200, 100]);
  expect(Array.from(result.ix)).toEqual([-1, 0, 1]);
  expect(Array.from(result.pointCounts)).toEqual([1, 4, 1]);
  expect(Array.from(result.membership?.offsets ?? [])).toEqual([0, 1, 5, 6]);
  expect(Array.from(result.membership?.indices ?? [])).toEqual([4, 0, 1, 2, 6, 3]);
  expect(findGridCell(result, { ix: 1, iy: 0 })).toBe(2);
  expect(findGridCell(result, { ix: -2, iy: 0 })).toBeUndefined();
  expect(getGridCellMembers(result, 1)?.buffer).toBe(result.membership?.indices.buffer);
  expect(readGridCell(result, 1)).toMatchObject({
    id: '0:0',
    pointCount: 4,
    metrics: {
      meanRsrp: { value: -100, validCount: 2, missingCount: 1, invalidCount: 1 },
      minRsrp: { value: -110 },
      maxRsrp: { value: -90 },
      validRsrp: { value: 2 },
      meanSinr: { value: 10 },
      totalTraffic: { value: 3 },
    },
  });
  expect(result.metrics[0].validCounts).toBe(result.metrics[1].validCounts);
  expect(getGridMetricObservations(result, 'meanSinr')).toEqual([5, 10, null]);
  expect(getGridMetricObservations(result, 'totalTraffic')).toEqual([0, 3, 5]);
  expect(() => getGridMetricObservations(result, 'missing')).toThrow(
    expect.objectContaining({ code: 'UNKNOWN_METRIC' })
  );
  expect(() => readGridCell(result, 3)).toThrow(expect.objectContaining({ code: 'INVALID_CELL' }));
});

it('accepts empty inputs and represents very distant cells with exact safe integer columns', () => {
  const result = aggregateGrid({ kind: 'xy', crs: grid.crs, points: [] }, { grid, metrics });
  expect(result.bounds).toBeNull();
  expect(result.ix.byteLength).toBe(0);
  expect(
    result.metrics.every(
      (column) =>
        column.values.length === 0 &&
        column.validCounts.length === 0 &&
        column.missingCounts.length === 0 &&
        column.invalidCounts.length === 0
    )
  ).toBe(true);
  expect(result.membership).toBeUndefined();
  expect(result.stats.cellCount).toBe(0);
  const distant = [
    { x: 4e12, y: 4e12 },
    { x: -4e12, y: -4e12 },
  ];
  const sparse = aggregateGrid({ kind: 'xy', crs: grid.crs, points: distant }, { grid });
  expect(Array.from(sparse.ix)).toEqual([-4e10, 4e10]);
  expect(getGridCellMembers(sparse, 0)).toBeUndefined();
});

it('distinguishes packed values, missing and invalid data and uses own property names', () => {
  const options = {
    grid,
    metrics: [{ id: 'total', field: '__proto__', operation: 'sum' }],
  } as const;
  const fields = {
    ['__proto__']: {
      values: Float64Array.of(0, Infinity, 8, 9),
      validity: Uint8Array.of(1, 1, 0, 2),
    },
  };
  const packed = aggregateGrid(
    { kind: 'packed-xy', crs: grid.crs, x: new Float64Array(4), y: new Float64Array(4), fields },
    options
  );
  expect(readGridCell(packed, 0).metrics.total).toEqual({
    value: 0,
    validCount: 1,
    missingCount: 1,
    invalidCount: 2,
  });
  const inherited = { x: 0, y: 0, properties: Object.create({ ['__proto__']: 99 }) };
  const xy = aggregateGrid({ kind: 'xy', crs: grid.crs, points: [inherited] }, options);
  expect(readGridCell(xy, 0).metrics.total).toEqual({
    value: null,
    validCount: 0,
    missingCount: 1,
    invalidCount: 0,
  });
});

function randomPoints(seed: number): XYPoint[] {
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const sample = [undefined, null, '4', Infinity, false, -10, 5, 0, 2];
  return Array.from({ length: 600 }, () => ({
    x: random() * 1200 - 600,
    y: random() * 1200 - 600,
    properties: {
      rsrp: sample[Math.floor(random() * sample.length)],
      sinr: sample[Math.floor(random() * sample.length)],
      traffic: sample[Math.floor(random() * sample.length)],
    },
  }));
}

it('preserves half-open range, complete output bounds and sparse-row accounting', () => {
  const points = new Array<XYPoint>(5);
  points[1] = { x: 12, y: 22 };
  points[2] = { x: 112, y: 22 };
  points[3] = { x: 111, y: 23 };
  points[4] = { x: 11, y: 24 };
  const result = aggregateGrid(
    { kind: 'xy', crs: grid.crs, points },
    {
      grid,
      extent: [12, 22, 112, 45],
      membership: 'indices',
    }
  );
  expect(result.stats).toEqual({
    inputCount: 5,
    acceptedCount: 2,
    invalidPointCount: 1,
    outsideExtentCount: 2,
    cellCount: 2,
  });
  expect(result.bounds).toEqual([0, 0, 200, 100]);
  expect(Array.from(result.membership?.indices ?? [])).toEqual([1, 3]);
  expect(() =>
    aggregateGrid({ kind: 'xy', crs: grid.crs, points }, { grid, extent: [0, 0, 0, 1] })
  ).toThrow(expect.objectContaining({ code: 'INVALID_OPTIONS' }));
});

it('matches GeoJSON, XY and packed results with valid coordinates and missing fields', () => {
  const settings = { grid: { ...grid, crs: 'EPSG:3857' }, metrics, membership: 'indices' } as const;
  const coords = [
    [108, 34],
    [108, 34.0002],
    [-30, -15],
  ] as const;
  const features = coords.map((coordinates) => ({
    type: 'Feature',
    id: 'repeated',
    geometry: { type: 'Point', coordinates: [...coordinates, 20] },
    properties: { rsrp: -44 },
  }));
  const projected = coords.map(projectLonLatToWebMercator);
  const xy = projected.map(([x, y]) => ({ x, y, properties: { rsrp: -44 } }));
  const packed = {
    kind: 'packed-xy',
    crs: settings.grid.crs,
    x: Float64Array.from(projected, ([x]) => x),
    y: Float64Array.from(projected, ([, y]) => y),
    fields: { rsrp: { values: Float64Array.of(-44, -44, -44) } },
  } as const;
  const expected = aggregateGrid({ kind: 'xy', crs: settings.grid.crs, points: xy }, settings);
  expect(
    aggregateGrid({ kind: 'geojson', data: { type: 'FeatureCollection', features } }, settings)
  ).toEqual(expected);
  expect(aggregateGrid(packed, settings)).toEqual(expected);
  expect(expected.stats.acceptedCount).toBe(3);
  expect(expected.metrics[4].missingCounts.reduce((a, b) => a + b, 0)).toBe(3);
});

it('reports the first invalid GeoJSON geometry or skips all invalid records', () => {
  const settings = { grid: { ...grid, crs: 'EPSG:3857' } };
  const geometries = [
    null,
    { type: 'MultiPoint', coordinates: [[0, 0]] },
    {
      type: 'LineString',
      coordinates: [
        [1, 1],
        [2, 2],
      ],
    },
  ];
  const input = {
    kind: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: geometries.map((geometry) => ({ type: 'Feature', geometry })),
    },
  } as const;
  expect(aggregateGrid(input, settings).stats).toMatchObject({
    cellCount: 0,
    invalidPointCount: 3,
  });
  expect(() => aggregateGrid(input, { ...settings, invalidPointPolicy: 'error' })).toThrow(
    expect.objectContaining({ code: 'INVALID_POINT', details: { inputIndex: 0 } })
  );
});

it('keeps output ordering and values when input runs in reverse', () => {
  const make = (source: readonly XYPoint[]) =>
    aggregateGrid({ kind: 'xy', crs: grid.crs, points: source }, { grid, metrics });
  const reverse = [...points].reverse();
  expect(make(reverse)).toEqual(make(points));
  expect(reverse[0]).toBe(points[6]);
});

it.each([21, 42, 195])('matches an independent grouped-array oracle with seed %s', (seed) => {
  const pointList = randomPoints(seed);
  const options: GridAggregateOptions = {
    grid: { ...grid, origin: [7, -13] },
    metrics,
    membership: 'indices',
    extent: [-400, -400, 350, 450],
  };
  const expected = oracleGroups(pointList, options);
  const result = aggregateGrid({ kind: 'xy', crs: grid.crs, points: pointList }, options);
  expect(result.stats.cellCount).toBe(expected.size);
  for (let row = 0; row < expected.size; row++) {
    const cell = readGridCell(result, row);
    const sourceRows = expected.get(cell.id) ?? [];
    expect(cell.pointCount).toBe(sourceRows.length);
    expect(Array.from(getGridCellMembers(result, row) ?? [])).toEqual(sourceRows);
    for (const metric of metrics) {
      const values = sourceRows.map((source) => pointList[source].properties?.[metric.field]);
      expect(cell.metrics[metric.id]).toEqual(oracleMetric(values, metric.operation));
    }
  }
});

it('rejects high-field sparse allocation before the simultaneous growth exceeds budget', () => {
  const length = 500_000;
  const x = Float64Array.from({ length }, (_, row) => row * 100);
  const values = new Float64Array(length);
  const names = Array.from({ length: 16 }, (_, row) => 'field' + row);
  const fields = Object.fromEntries(names.map((field) => [field, { values }]));
  expect(() =>
    aggregateGrid(
      { kind: 'packed-xy', crs: grid.crs, x, y: values, fields },
      {
        grid,
        metrics: names.map((field) => ({ id: field, field, operation: 'sum' })),
      }
    )
  ).toThrow(expect.objectContaining({ code: 'LIMIT_EXCEEDED' }));
});
