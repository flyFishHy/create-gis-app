// @vitest-environment node
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import { expect, it, vi } from 'vitest';
import { buildGridEdgeFlags, sharedEdgeMask } from '../src/grid/grid-edges.js';
import {
  EDGE_FLAGS_WORD,
  PALETTE_STRIDE,
  PALETTE_WORDS,
  RULE_WORD,
} from '../src/grid/grid-palette-format.js';
import { normalizeGridStyle } from '../src/grid/grid-style.js';
import { CHUNK_CAPACITY, layoutGrid } from '../src/grid/layout.js';
import { compileGridPalette, packPalette } from '../src/grid/palette.js';

type Point = readonly [number, number, number?];
const scheme = normalizeGridStyle({
  fillColor: '#123456',
  legend: {
    type: 'category',
    field: 'value',
    items: [
      { id: 'one', values: [1], color: '#654321' },
      { id: 'two', values: [2], color: '#654321' },
    ],
    noData: { color: '#abcdef' },
  },
});
const compiled = compileGridPalette(scheme);
const crs = 'EPSG:3857';

function aggregate(points: readonly Point[]) {
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: points.map(([x, y, value]) => ({ x: x + 0.5, y: y + 0.5, properties: { value } })),
    },
    { grid: { crs, cellSize: 1 }, metrics: [{ id: 'value', field: 'value', operation: 'avg' }] }
  );
}

async function palette(points: readonly Point[]) {
  const result = aggregate(points);
  const layout = await layoutGrid(result);
  const packed = await packPalette(result, layout, compiled);
  const words = new Uint32Array(packed);
  const flags = Array.from(
    layout.instances,
    (instance) => words[instance * PALETTE_WORDS + EDGE_FLAGS_WORD]
  );
  const rules = Array.from(
    layout.instances,
    (instance) => words[instance * PALETTE_WORDS + RULE_WORD]
  );
  return { result, layout, packed, flags, rules };
}

it.each<{ title: string; points: Point[]; flags: number[] }>([
  { title: 'empty', points: [], flags: [] },
  { title: 'isolated', points: [[0, 0, 1]], flags: [0] },
  {
    title: 'horizontal with shared rule',
    points: [
      [0, 0, 1],
      [1, 0, 1],
    ],
    flags: [0x44, 0x11],
  },
  {
    title: 'horizontal with identical colors but different rules',
    points: [
      [0, 0, 1],
      [1, 0, 2],
    ],
    flags: [4, 1],
  },
  {
    title: 'negative vertical pair',
    points: [
      [-2, -5, 1],
      [-2, -4, 1],
    ],
    flags: [0x88, 0x22],
  },
  {
    title: '2 by 2',
    points: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
    flags: [0x44cc, 0x8899, 0x2266, 0x1133],
  },
  {
    title: 'L and diagonal',
    points: [
      [0, 0],
      [1, 0],
      [0, 1],
      [2, 1],
    ],
    flags: [0xcc, 0xcc11, 0x2222, 0x1100],
  },
  {
    title: 'sparse and safe integers',
    points: [
      [-(2 ** 39), -5],
      [-(2 ** 39) + 1, -5],
      [2 ** 39, 0],
      [2 ** 39, 2],
    ],
    flags: [0x44, 0x11, 0, 0],
  },
])('packs $title', async ({ points, flags }) => {
  const result = await palette(points);
  expect(result.flags).toEqual(flags);
  expect(result.packed.byteLength).toBe(points.length * 12);
});

it('keeps zero and no-data rules distinct and preserves RGBA and reserved bytes', async () => {
  const result = await palette([
    [0, 0, 0],
    [1, 0, 0],
    [2, 0],
    [3, 0],
  ]);
  expect(result.rules).toEqual([0, 0, 3, 3]);
  expect(result.flags).toEqual([0x44, 0x15, 0x45, 0x11]);
  expect(Array.from(new Uint8Array(result.packed).slice(0, PALETTE_STRIDE))).toEqual([
    0x12, 0x34, 0x56, 255, 0, 0, 0, 0, 0x44, 0, 0, 0,
  ]);
  expect(sharedEdgeMask(result.flags[1], 0)).toBe(5);
  expect(sharedEdgeMask(result.flags[1], 3)).toBe(1);
});

it('writes both edges across an actual chunk boundary and tile boundary', async () => {
  const points = Array.from(
    { length: 129 * 128 },
    (_, index) => [index % 129, Math.floor(index / 129), 1] as const
  );
  const { layout, flags } = await palette(points);
  const chunk = (row: number) => Math.floor(layout.instances[row] / CHUNK_CAPACITY);
  const south = 63 * 129;
  const north = south + 129;
  expect(chunk(south)).not.toBe(chunk(north));
  expect(flags[south] & 0x88).toBe(0x88);
  expect(flags[north] & 0x22).toBe(0x22);
  expect(chunk(127)).not.toBe(chunk(128));
  expect(flags[127] & 0x44).toBe(0x44);
  expect(flags[128] & 0x11).toBe(0x11);
  expect(flags[south] & 0x4400).toBe(0x4400);
  expect(flags[north + 1] & 0x1100).toBe(0x1100);
  expect(flags[128] & 0x8800).toBe(0x8800);
  expect(flags[127 + 129] & 0x2200).toBe(0x2200);
});

it('matches a fixed-seed independent coordinate lookup, including holes and T junctions', async () => {
  let seed = 17;
  const points: Point[] = [];
  for (let y = -22; y < 28; y++) {
    for (let x = -24; x < 31; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      if (seed % 5 < 3) points.push([x, y, (seed >>> 9) % 3]);
    }
  }
  const { flags, rules } = await palette(points);
  const lookup = new Map(points.map(([x, y], row) => [x + ',' + y, row]));
  const sides = [
    [-1, 0, 1],
    [0, -1, 2],
    [1, 0, 4],
    [0, 1, 8],
    [-1, -1, 256],
    [1, -1, 512],
    [1, 1, 1024],
    [-1, 1, 2048],
  ];
  const expected = points.map(([x, y], row) => {
    let value = 0;
    for (const [dx, dy, side] of sides) {
      const neighbor = lookup.get(x + dx + ',' + (y + dy));
      if (neighbor !== undefined) value |= side + (rules[row] === rules[neighbor] ? 16 * side : 0);
    }
    return value;
  });
  expect(flags).toEqual(expected);
});

it('reclassifies mask rules without mutating an already packed palette or layout', async () => {
  const { result, layout, packed, flags } = await palette([
    [0, 0, 1],
    [1, 0, 2],
  ]);
  const geometry = layout.geometry;
  const single = compileGridPalette(normalizeGridStyle());
  const next = await packPalette(result, layout, single);
  expect(next).not.toBe(packed);
  expect(flags).toEqual([4, 1]);
  expect(new Uint32Array(packed)[EDGE_FLAGS_WORD]).toBe(4);
  expect(new Uint32Array(next)[EDGE_FLAGS_WORD]).toBe(0x44);
  expect(layout.geometry).toBe(geometry);
});

it('reclassifies diagonals without equating equal colors or mutating the old palette', async () => {
  const { result, layout, flags } = await palette([
    [-1, -1, 1],
    [0, 0, 2],
  ]);
  const next = await packPalette(result, layout, compileGridPalette(normalizeGridStyle()));
  expect(flags).toEqual([0x400, 0x100]);
  expect(new Uint32Array(next)[layout.instances[0] * PALETTE_WORDS + EDGE_FLAGS_WORD]).toBe(0x4400);
});

it('aborts before or during sliced scanning and can rebuild a fresh 500k palette', async () => {
  const count = 500_000;
  const ix = Float64Array.from({ length: count }, (_, row) => row * 4);
  const iy = new Float64Array(count);
  const instances = Uint32Array.from({ length: count }, (_, row) => row);
  const controller = new AbortController();
  const start = vi.spyOn(performance, 'now');
  let time = 0;
  start.mockImplementation(() => {
    time += 10;
    return time;
  });
  try {
    const pending = buildGridEdgeFlags(
      { ix, iy },
      instances,
      new Uint32Array(count * PALETTE_WORDS),
      controller.signal
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      buildGridEdgeFlags({ ix, iy }, instances, new Uint32Array(), controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    start.mockRestore();
  }
  const words = new Uint32Array(count * PALETTE_WORDS);
  await buildGridEdgeFlags({ ix, iy }, instances, words);
  expect(words.some(Boolean)).toBe(false);
});
