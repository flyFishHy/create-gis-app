// @vitest-environment node
import { aggregateGrid, getGridCellBounds } from '@gis-kit/spatial-analysis';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import { expect, it } from 'vitest';
import {
  affineInverse,
  edgeDistance,
  gridWorldPoint,
  strokeVisible,
} from '../src/grid/grid-frame.js';
import type { GridFrame } from '../src/grid/grid-frame.js';
import { pickGrid } from '../src/grid/grid-picking.js';
import { normalizeGridStyle } from '../src/grid/grid-style.js';
import { layoutGrid, splitPosition } from '../src/grid/layout.js';
import { compileGridPalette, packPalette } from '../src/grid/palette.js';

function result() {
  const crs = 'EPSG:3857';
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: [
        { x: -5, y: -5, properties: { val: -10 } },
        { x: 5, y: 5, properties: { val: 0 } },
        { x: 15, y: 5 },
      ],
    },
    { grid: { crs, cellSize: 10 }, metrics: [{ id: 'val', field: 'val', operation: 'avg' }] }
  );
}

function frame() {
  const extent: GridBounds = [-50, -50, 50, 50];
  return {
    size: [100, 100],
    center: [0, 0],
    anchorPixel: [50, 50],
    mapId: 'sample',
    rotation: 0,
    resolution: 1,
    pixelRatio: 2,
    opacity: 1,
    extent,
    clip: undefined,
    linear: [1, 0, 0, -1],
    inverse: [1, 0, 0, -1],
    cssUnits: [1, 1],
  } satisfies GridFrame;
}

it('packs actual signed SDK corners and an inverse row mapping', async () => {
  const data = result();
  const layout = await layoutGrid(data);
  expect(layout.chunks).toEqual([{ first: 0, count: 3, bounds: [-10, -10, 20, 10] }]);
  for (const [instance, row] of layout.rows.entries()) {
    const ns = instance * 8;
    expect(layout.instances[row]).toBe(instance);
    const cell = getGridCellBounds(data.grid, { ix: data.ix[row], iy: data.iy[row] });
    expect(
      cell.map((_, index) => layout.geometry[ns + index] + layout.geometry[ns + 4 + index])
    ).toEqual(cell);
  }
  const [high, low] = splitPosition(20_000_000.003);
  expect(high + low).toBeCloseTo(20_000_000.003, 8);
});

it('preserves stable tile order and all row offsets across sort runs', async () => {
  const crs = 'EPSG:3857';
  const data = aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: Array.from({ length: 20_000 }, (_, row) => ({
        x: (row % 256) - 128 + 0.5,
        y: Math.floor(row / 256) + 0.5,
      })),
    },
    { grid: { crs, cellSize: 1 } }
  );
  const layout = await layoutGrid(data);
  const indices = Array.from(data.ix, (_, row) => row);
  const expected = indices.sort(
    (left, right) => Math.floor(data.ix[left] / 128) - Math.floor(data.ix[right] / 128)
  );
  expect(Array.from(layout.rows)).toEqual(expected);
  expect(Array.from(layout.rows, (row) => layout.instances[row])).toEqual(
    Array.from(layout.rows.keys())
  );
});

it('compiles numeric categories with distinct zero, noData and base fallback', async () => {
  const style = normalizeGridStyle({
    legend: {
      type: 'category',
      field: 'val',
      items: [
        { id: 'negative', values: [-10], color: '#f00' },
        { id: 'zero', values: [0] },
      ],
      noData: { color: '#0000' },
    },
  });
  const matcher = compileGridPalette(style);
  expect(matcher.match(-10)).toEqual({ id: 1, color: [255, 0, 0, 255] });
  expect(matcher.match(0)).toEqual({ id: 2, color: style.fill });
  expect(matcher.match(NaN)).toEqual({ id: 3, color: [0, 0, 0, 0] });
  expect(matcher.match(7)).toEqual({ id: 0, color: style.fill });
  const data = result();
  const layout = await layoutGrid(data);
  const palette = await packPalette(data, layout, matcher);
  expect(new Uint32Array(palette).filter((_, index) => index % 2 === 1)).toEqual(
    Uint32Array.of(1, 2, 3)
  );
  expect(() =>
    compileGridPalette(
      normalizeGridStyle({
        legend: {
          type: 'category',
          field: 'val',
          items: [
            { id: 'first', values: [0] },
            { id: 'same', values: [-0] },
          ],
        },
      })
    )
  ).toThrow('finite and distinct');
});

it('preserves interval IDs and applies explicit right-edge inclusion', () => {
  const low = { id: 'low', min: -10, max: 0, color: '#f00' };
  const high = { id: 'high', min: 0, max: 10, includeMax: true, color: '#0f0' };
  const make = (ranges: readonly (typeof low)[]) =>
    compileGridPalette(normalizeGridStyle({ legend: { type: 'interval', field: 'val', ranges } }));
  const m = make([high, low]);
  expect([m.match(-10).id, m.match(0).id, m.match(10).id, m.match(11).id]).toEqual([2, 1, 1, 0]);
  expect(() => make([high, { ...low, max: 1 }])).toThrow('overlap');
});

it('uses Euclidean CSS distance at 45 degrees independent of DPR', () => {
  const angle = Math.PI / 4,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  const inv = affineInverse([cos, sin, -sin, cos]);
  if (!inv) throw Error('rotation must be invertible');
  const units: [number, number] = [1 / Math.hypot(inv[0], inv[2]), 1 / Math.hypot(inv[1], inv[3])];
  expect(edgeDistance([0, 0, 10, 10], [1, 5], units)).toBeCloseTo(1);
  expect(strokeVisible([0, 0, 3, 3], units, 2)).toBe(false);
  expect(gridWorldPoint({ ...frame(), inverse: inv }, [50 + cos, 50 + sin])?.[0]).toBeCloseTo(1);
});

it('picks the half-open cell, excludes hidden and transparent fills, and hits only a visible stroke', async () => {
  const data = result();
  const layout = await layoutGrid(data);
  const style = normalizeGridStyle({ fillOpacity: 0, strokeOpacity: 1, strokeWidth: 1 });
  const palette = await packPalette(data, layout, compileGridPalette(style));
  const snap = {
    result: data,
    layout,
    palette,
    style,
    ownerId: 'grid',
    resultVersion: 3,
    filter: 0,
  };
  expect(pickGrid(snap, frame(), Uint8Array.of(1), [55, 45])).toBeUndefined();
  expect(pickGrid(snap, frame(), Uint8Array.of(1), [60, 45])?.featureKey).toBe('grid/3/1:0');
  expect(pickGrid(snap, frame(), Uint8Array.of(0), [60, 45])).toBeUndefined();
  expect(pickGrid({ ...snap, filter: 1 }, frame(), Uint8Array.of(1), [60, 45])).toBeUndefined();
  expect(
    pickGrid(snap, { ...frame(), clip: [-10, -10, 10, 10] }, Uint8Array.of(1), [60, 45])
  ).toBeUndefined();
});
