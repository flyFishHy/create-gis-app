// @vitest-environment node
import { aggregateGrid, getGridCellBounds } from '@gis-kit/spatial-analysis';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import { expect, it } from 'vitest';
import {
  affineInverse,
  edgeDistance,
  gridWorldPoint,
  gridStroke,
  expandBounds,
} from '../src/grid/grid-frame.js';
import type { GridFrame } from '../src/grid/grid-frame.js';
import { PALETTE_WORDS, RULE_WORD } from '../src/grid/grid-palette-format.js';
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
  const words = new Uint32Array(palette);
  expect(
    Uint32Array.from(layout.rows, (_row, index) => words[index * PALETTE_WORDS + RULE_WORD])
  ).toEqual(Uint32Array.of(1, 2, 3));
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
  const style = normalizeGridStyle({ strokeOpacity: 1, strokeWidth: 2 });
  expect(gridStroke(3, { cssUnits: units, pixelRatio: 1 }, style).radius).toBe(0);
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

async function strokePickFixture() {
  const crs = 'EPSG:3857';
  const result = aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: [
        { x: 20, y: 20, properties: { val: 1 } },
        { x: 60, y: 20, properties: { val: 2 } },
      ],
    },
    { grid: { crs, cellSize: 40 }, metrics: [{ id: 'val', field: 'val', operation: 'avg' }] }
  );
  const layout = await layoutGrid(result);
  const style = normalizeGridStyle({
    fillOpacity: 0,
    strokeOpacity: 1,
    strokeWidth: 2,
    legend: {
      type: 'category',
      field: 'val',
      items: [
        { id: 'left', values: [1] },
        { id: 'right', values: [2] },
      ],
    },
  });
  const palette = await packPalette(result, layout, compileGridPalette(style));
  return { result, layout, palette, style, ownerId: 'grid', resultVersion: 1, filter: 0 };
}

function pickingFrame(dpr: number, angle: number, scale = 1): GridFrame {
  const aa = Math.cos(angle) * scale;
  const bb = Math.sin(angle) * scale;
  const linear = [aa, bb, bb, -aa] as const;
  const inverse = affineInverse(linear);
  if (!inverse) throw new Error('Singular picking fixture');
  return {
    ...frame(),
    center: [40, 20],
    linear,
    inverse,
    cssUnits: [scale, scale],
    pixelRatio: dpr,
    rotation: angle,
  };
}

it.each([
  [1, 0],
  [1.5, Math.PI / 4],
  [2, Math.PI / 2],
])(
  'uses per-edge nominal width before and after filtering at DPR %s / rotation %s',
  async (dpr, angle) => {
    const snapshot = await strokePickFixture();
    const view = pickingFrame(dpr, angle);
    const click = (xx: number, filter = 0) =>
      pickGrid({ ...snapshot, filter }, view, Uint8Array.of(1), [
        50 + view.linear[0] * (xx - 40),
        50 + view.linear[1] * (xx - 40),
      ]);
    expect(click(39.25)?.cell.id).toBe('0:0');
    expect(click(40.75)?.cell.id).toBe('1:0');
    expect(click(38.5)).toBeUndefined();
    expect(click(41.5)).toBeUndefined();
    expect(click(1.5)).toBeUndefined();
    expect(click(-0.75)?.cell.id).toBe('0:0');
    expect(click(38.5, 1)).toBeUndefined();
    expect(click(40.75, 1)?.cell.id).toBe('0:0');
    expect(click(41.5, 2)).toBeUndefined();
    expect(click(39.25, 2)?.cell.id).toBe('1:0');
    expect(click(40)?.cell.id).toBe('1:0');
    expect(click(38.5, 0)).toBeUndefined();
  }
);

it('keeps clip, suppression, hidden and filled-cell picking consistent', async () => {
  const snapshot = await strokePickFixture();
  const chunk = Uint8Array.of(1);
  const view = pickingFrame(1, 0);
  expect(pickGrid(snapshot, { ...view, clip: [0, 0, 40, 40] }, chunk, [50.5, 50])).toBeUndefined();
  expect(pickGrid(snapshot, pickingFrame(2, 0, 0.1), chunk, [49.95, 50])).toBeUndefined();
  const transparent = normalizeGridStyle({ strokeOpacity: 0 }, snapshot.style);
  expect(pickGrid({ ...snapshot, style: transparent }, view, chunk, [49.5, 50])).toBeUndefined();
  const filled = normalizeGridStyle({ fillOpacity: 1 }, snapshot.style);
  expect(pickGrid({ ...snapshot, style: filled }, view, chunk, [30, 50])?.cell.id).toBe('0:0');
});

it('picks the half width in both chunks at a tile boundary', async () => {
  const crs = 'EPSG:3857';
  const result = aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: Array.from({ length: 129 * 128 }, (_, row) => ({
        x: ((row % 129) + 0.5) * 40,
        y: (Math.floor(row / 129) + 0.5) * 40,
      })),
    },
    { grid: { crs, cellSize: 40 } }
  );
  const layout = await layoutGrid(result);
  const style = normalizeGridStyle({ fillOpacity: 0, strokeOpacity: 1, strokeWidth: 2 });
  const palette = await packPalette(result, layout, compileGridPalette(style));
  const state = { result, layout, style, palette, ownerId: 'grid', resultVersion: 1, filter: 0 };
  const view = { ...pickingFrame(2, 0), center: [5120, 820] as const };
  const both = Uint8Array.of(1, 1, 1);
  expect(pickGrid(state, view, both, [49.25, 50])?.cell.id).toBe('127:20');
  expect(pickGrid(state, view, both, [50.75, 50])?.cell.id).toBe('128:20');
  expect(pickGrid(state, view, both, [48.5, 50])).toBeUndefined();
  expect(pickGrid(state, view, Uint8Array.of(1, 1, 0), [50.75, 50])).toBeUndefined();
});

it('clips the outer band, excludes AA and preserves original bounds under suppression', async () => {
  const snapshot = await strokePickFixture();
  const view = { ...pickingFrame(1, 0), clip: [-2, -2, 0, 40] as const };
  const click = (x: number, y: number) =>
    pickGrid(snapshot, view, Uint8Array.of(1), [10 + x, 70 - y]);
  expect(click(-1, -1)?.featureKey).toBe('grid/1/0:0');
  expect(click(-1.01, 20)).toBeUndefined();
  expect(click(0, 20)).toBeUndefined();
  const bounds = snapshot.result.bounds;
  if (!bounds) throw Error('Missing bounds');
  expect(expandBounds(bounds, [2, 4], 2)).toEqual([-1, -0.5, 81, 40.5]);
  expect(bounds).toEqual([0, 0, 80, 40]);
  const low = { ...view, pixelRatio: 0.02 };
  expect(gridStroke(5, low, snapshot.style).radius).toBe(0);
  expect(gridStroke(6, low, snapshot.style)).toEqual({ half: 1, soft: 1.5, radius: 2.5 });
});

it('resolves a hole and diagonal ties by distance, even if the winning chunk is absent', async () => {
  const data = aggregateGrid(
    {
      kind: 'xy',
      crs: 'EPSG:3857',
      points: [
        { x: -5, y: 5 },
        { x: 5, y: -5 },
      ],
    },
    { grid: { crs: 'EPSG:3857', cellSize: 10 } }
  );
  const layout = await layoutGrid(data);
  const style = normalizeGridStyle({ strokeWidth: 4, strokeOpacity: 1, fillOpacity: 0 });
  const palette = await packPalette(data, layout, compileGridPalette(style));
  const state = { result: data, layout, style, palette, filter: 0, ownerId: 'g', resultVersion: 1 };
  const hit = (x: number, y: number, drawn = 1) =>
    pickGrid(state, frame(), Uint8Array.of(drawn), [50 + x, 50 - y])?.cell.id;
  expect(hit(1, 2)).toBe('-1:0');
  expect(hit(2, 1)).toBe('0:-1');
  expect(hit(2, 2)).toBe('-1:0');
  expect(hit(2, 2, 0)).toBeUndefined();
  expect(hit(2.1, 2.1)).toBeUndefined();
});

it('keeps the rightmost safe cell pickable at and beyond its maximum grid edge', async () => {
  const ix = Number.MAX_SAFE_INTEGER - 1;
  const grid = { crs: 'EPSG:3857', cellSize: 1, origin: [-ix, 0] as const };
  const data = aggregateGrid({ kind: 'xy', crs: grid.crs, points: [{ x: 0, y: 0.5 }] }, { grid });
  const layout = await layoutGrid(data);
  const style = normalizeGridStyle({ strokeWidth: 2, strokeOpacity: 1, fillOpacity: 1 });
  const palette = await packPalette(data, layout, compileGridPalette(style));
  const state = {
    result: data,
    layout,
    style,
    palette,
    filter: 0,
    ownerId: 'grid',
    resultVersion: 2,
  };
  const view = { ...pickingFrame(1, 0, 40), center: [1, 0.5] as const };
  const pick = (dx: number) => pickGrid(state, view, Uint8Array.of(1), [50 + dx, 50])?.cell.ix;
  expect(pick(0)).toBe(ix);
  expect(pick(0.75)).toBe(ix);
  expect(pick(1.25)).toBeUndefined();
});
