// @vitest-environment node
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { getGridCellBounds, locateGridCell, projectLonLatToWebMercator } from '../src/index.js';
import { createInputReader } from '../src/grid/input-reader.js';
import { grid } from './oracle.js';

it.each([
  [0, 0, 0, 0],
  [99, 99, 0, 0],
  [100, 99, 1, 0],
  [-1, 0, -1, 0],
  [-100, -100, -1, -1],
  [-100.001, -1, -2, -1],
  [-Number.MIN_VALUE, 0, -1, 0],
])('assigns (%s, %s) to the half-open cell %s:%s', (x, y, ix, iy) => {
  expect(locateGridCell(grid, [x, y])).toEqual({ ix, iy });
});

it('keeps adjacent representable numbers distinct at a rounded decimal boundary', () => {
  const fractional = { ...grid, origin: [0.05, -0.17] as const, cellSize: 0.1 };
  const edge = getGridCellBounds(fractional, { ix: 3, iy: 0 })[0];
  const bits = new BigUint64Array(new Float64Array([edge]).buffer);
  const below = new Float64Array(BigUint64Array.of(bits[0] - 1n).buffer)[0];
  const above = new Float64Array(BigUint64Array.of(bits[0] + 1n).buffer)[0];
  expect([below, edge, above].map((x) => locateGridCell(fractional, [x, 0]).ix)).toEqual([2, 3, 3]);
});

it('rejects unsafe indices, collapsed intervals and malformed origins', () => {
  expect(() => locateGridCell(grid, [1e30, 0])).toThrow(
    expect.objectContaining({ code: 'GRID_PRECISION' })
  );
  expect(() => locateGridCell({ ...grid, origin: [1e20, 0] }, [1e20, 0])).toThrow(
    expect.objectContaining({ code: 'GRID_PRECISION' })
  );
  expect(() => locateGridCell({ ...grid, origin: [0, Infinity] }, [0, 0])).toThrow(
    expect.objectContaining({ code: 'INVALID_OPTIONS' })
  );
});

it('compares against the repository’s existing OpenLayers projection in tests', async () => {
  const resolve = createRequire(
    new URL('../../ol-extensions/package.json', import.meta.url)
  ).resolve;
  const moduleURL = pathToFileURL(resolve('ol/proj.js')).href;
  const reference: { fromLonLat(point: [number, number]): number[] } = await import(moduleURL);
  const points: [number, number][] = [
    [-178, -60],
    [108.95, 34.27],
    [160, 82],
  ];
  for (const point of points) {
    const expected = reference.fromLonLat(point);
    const actual = projectLonLatToWebMercator(point);
    expect(actual[0]).toBeCloseTo(expected[0], 5);
    expect(actual[1]).toBeCloseTo(expected[1], 5);
  }
});

it('matches known Web Mercator reference coordinates and domain edges', () => {
  expect(projectLonLatToWebMercator([0, 0])).toEqual([0, 0]);
  expect(projectLonLatToWebMercator([1, 45])[0]).toBeCloseTo(111319.49079327357, 7);
  expect(projectLonLatToWebMercator([1, 45])[1]).toBeCloseTo(5621521.486192066, 6);
  expect(
    projectLonLatToWebMercator([-180, (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI])[0]
  ).toBeCloseTo(-20037508.342789244, 6);
  for (const point of [
    [180, 0],
    [0, 85.1],
    [0, -90],
  ] as const) {
    expect(() => projectLonLatToWebMercator(point)).toThrow(
      expect.objectContaining({ code: 'INVALID_POINT' })
    );
  }
});

it('validates GeoJSON root, legacy CRS and feature geometry separately', () => {
  const data = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 45, 22] } }, null],
  };
  const reader = createInputReader({ kind: 'geojson', data }, 'EPSG:3857', 2);
  expect(reader.read(0)).toBe(true);
  expect([reader.x, reader.y]).toEqual(projectLonLatToWebMercator([1, 45]));
  expect(reader.read(1)).toBe(false);
  expect(() => createInputReader({ kind: 'geojson', data }, 'xy', 2)).toThrow(
    expect.objectContaining({ code: 'UNSUPPORTED_CRS' })
  );
  expect(() =>
    createInputReader({ kind: 'geojson', data: { ...data, crs: {} } }, 'EPSG:3857', 2)
  ).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_CRS' }));
  expect(() => createInputReader({ kind: 'geojson', data: {} }, 'EPSG:3857', 2)).toThrow(
    expect.objectContaining({ code: 'INVALID_INPUT' })
  );
});

it('rejects malformed or over-limit packed input before reading rows', () => {
  const input = {
    kind: 'packed-xy',
    crs: grid.crs,
    x: Float64Array.of(0),
    y: Float64Array.of(1),
    fields: { unused: { values: Float64Array.of(3), validity: Uint8Array.of(3) } },
  } as const;
  expect(() => createInputReader(input, grid.crs, 1)).toThrow(
    expect.objectContaining({ code: 'INVALID_INPUT' })
  );
  expect(() => createInputReader(input, grid.crs, 0)).toThrow(
    expect.objectContaining({ code: 'LIMIT_EXCEEDED' })
  );
  expect(() => createInputReader({ ...input, y: new Float64Array(0) }, grid.crs, 1)).toThrow(
    expect.objectContaining({ code: 'INVALID_INPUT' })
  );
});
