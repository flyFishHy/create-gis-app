// @vitest-environment node
import { expect, it } from 'vitest';
import { vi } from 'vitest';
import {
  aggregateGrid,
  createTemporalGridDataset as open,
  type GridInput,
  type GridOperation,
  type TemporalGridOptions,
  type XYPoint,
} from '@gis-kit/spatial-analysis';
import * as readers from '../src/grid/input-reader.js';
const crs = 'EPSG:3857';
const operations: GridOperation[] = ['count', 'avg', 'sum', 'min', 'max'];
const options: TemporalGridOptions = {
  grid: { crs, cellSize: 1 },
  time: { field: 'at', format: 'epoch-ms' },
  membership: 'indices',
  metrics: operations.map((operation) => ({ id: operation, field: 'v', operation })),
};
const window = { start: 0, endExclusive: 1 };
const xy = (points: XYPoint[]): GridInput => ({ kind: 'xy', crs, points });
function packed(points: XYPoint[]) {
  const fields = {
    at: { values: Float64Array.from(points, (p) => Number(p.properties?.at)) },
    v: { values: Float64Array.from(points, (p) => Number(p.properties?.v)) },
  };
  return {
    kind: 'packed-xy',
    crs,
    x: Float64Array.from(points, (p) => p.x),
    y: Float64Array.from(points, (p) => p.y),
    fields,
  } as const;
}
function geo(points: XYPoint[]): GridInput {
  return {
    kind: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: points.map(({ x, y, properties }) => ({
        type: 'Feature',
        properties,
        geometry: { type: 'Point', coordinates: [x, y] },
      })),
    },
  };
}
function fixture() {
  let seed = 85;
  return Array.from({ length: 33 }, (_, i) => {
    seed = (seed * 16807) % 2147483647;
    return {
      x: i % 11 === 0 ? NaN : (i % 9) - 4,
      y: i % 4,
      properties: { at: (seed % 21) - 10, v: [-1e16, 1, 1e16, undefined, 'bad', 0][i % 6] },
    };
  });
}
for (const make of [xy, geo, packed]) {
  it('equals static oracle for 210 windows ' + make.name, () => {
    const points = fixture();
    const scale = make === geo ? 100000 : 1;
    const settings: TemporalGridOptions = {
      ...options,
      extent: [-3 * scale, 0, 3 * scale, 3 * scale],
      grid: { crs, cellSize: scale, origin: [-scale, scale] },
    };
    const dataset = open(make(points), settings);
    let seed = 14;
    for (let i = 0; i < 210; i++) {
      seed = (seed * 16807) % 2147483647;
      const start = (seed % 31) - 15,
        endExclusive = start + 1 + (seed % 15);
      const selected = points.flatMap(({ properties: { at } }, row) =>
        at >= start && at < endExclusive ? [row] : []
      );
      const result = aggregateGrid(make(selected.map((row) => points[row])), settings);
      expect(dataset.query({ start, endExclusive })).toStrictEqual({
        result,
        range: { start, endExclusive },
        sourceRowIndices: new Uint32Array(selected),
      });
    }
  });
}
it('retains original rows across invalid geometry, missing time, limits and errors', () => {
  const input = xy([
    { x: 1, y: 2 },
    { x: 1, y: 2, properties: { at: NaN } },
    { x: NaN, y: 1, properties: { at: 0 } },
    { x: 4, y: 2, properties: { at: 1 } },
  ]);
  const data = open(input, { ...options, invalidPointPolicy: 'error' });
  expect(data.getStats()).toMatchObject({
    missingTimeCount: 1,
    invalidTimeCount: 1,
    validTimeCount: 2,
  });
  expect(() => data.query(window)).toThrow(
    expect.objectContaining({ code: 'INVALID_POINT', details: { inputIndex: 2 } })
  );
  expect(data.query({ start: 1, endExclusive: 2 }).sourceRowIndices).toEqual(new Uint32Array([3]));
  expect(() => open(input, { ...options, limits: { maxPoints: 3 } })).toThrow(/maxPoints/);
  expect(() => open(input, { ...options, metrics: Array(17).fill(options.metrics?.[0]) })).toThrow(
    /16/
  );
  expect(() => open(input, { ...options, grid: { crs: 'x', cellSize: 1 } })).toThrow(/CRS/);
  data.dispose();
  data.dispose();
  expect(() => data.query(window)).toThrow(/disposed/);
  expect(() => data.getStats()).toThrow(/disposed/);
});
it('isolates caller options and every returned result', () => {
  const input = xy([{ x: 0, y: 0, properties: { at: 0, v: 2 } }]);
  const config = structuredClone({ ...options, extent: [0, 0, 1, 1] as const });
  const data = open(input, config);
  const first = data.query(window);
  const original = structuredClone(first);
  Object.assign(config.extent, { 0: 1 });
  Object.assign(first.result.grid.origin, { 0: 55 });
  Object.assign(first.result.metrics[0].metric, { operation: 'max' });
  first.result.pointCounts.fill(999);
  first.sourceRowIndices?.fill(999);
  expect(data.query({ start: 1, endExclusive: 2 }).result.bounds).toBeNull();
  expect(data.query(window)).toEqual(original);
  expect(open(input, { ...options, membership: 'none' }).query(window)).not.toHaveProperty(
    'sourceRowIndices'
  );
});
it('reads K times from a single validated packed reader', () => {
  const create = vi.spyOn(readers, 'createInputReader');
  const input = packed(fixture());
  const validity = new Uint8Array(input.x.length).fill(1);
  const scan = vi.spyOn(validity, 'some');
  const data = open(
    { ...input, fields: { ...input.fields, v: { ...input.fields.v, validity } } },
    options
  );
  const read = vi.spyOn(create.mock.results[0].value, 'read');
  const hits = data.query(window).result.stats.inputCount;
  data.query(window);
  expect(hits).toBeGreaterThan(0);
  expect(read).toHaveBeenCalledTimes(2 * hits);
  expect(create).toHaveBeenCalledOnce();
  expect(scan).toHaveBeenCalledOnce();
});
it('preserves precision errors and capacity and overflow guards', () => {
  const points = [0, 0, 1].map((x) => ({ x, y: 0, properties: { at: 0, v: Number.MAX_VALUE } }));
  expect(() => open(xy(points), options).query(window)).toThrow(/overflow/);
  expect(() =>
    open(xy(points), { ...options, metrics: [], limits: { maxCells: 1 } }).query(window)
  ).toThrow(/maxCells/);
  const extreme = xy([{ ...points[0], x: 1e20 }]);
  expect(() =>
    open(extreme, { ...options, grid: { crs, cellSize: 1e-8 }, invalidPointPolicy: 'error' }).query(
      window
    )
  ).toThrow(expect.objectContaining({ code: 'GRID_PRECISION' }));
});
