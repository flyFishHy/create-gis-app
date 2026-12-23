// @vitest-environment node
import { expect, it } from 'vitest';
import { ownsSample } from '../src/grid/grid-stroke.js';
import { buildGridEdgeFlags } from '../src/grid/grid-edges.js';
import { EDGE_FLAGS_WORD, PALETTE_WORDS } from '../src/grid/grid-palette-format.js';

const modes = [
  [0.5, 1],
  [1, 1.5],
  [4, 2],
  [8, 1],
  [12, 0.25],
];
async function cells(mask: number) {
  const points = [
    [-1, -1],
    [0, -1],
    [-1, 0],
    [0, 0],
  ].filter((_, bit) => mask & (1 << bit));
  const ix = Float64Array.from(points, (p) => p[0]);
  const iy = Float64Array.from(points, (p) => p[1]);
  const words = new Uint32Array(points.length * PALETTE_WORDS);
  await buildGridEdgeFlags(
    { ix, iy },
    Uint32Array.from(points, (_, i) => i),
    words
  );
  return points.map(([i, j], row) => ({
    x: i * 32,
    y: j * 32,
    flags: words[row * PALETTE_WORDS + EDGE_FLAGS_WORD],
  }));
}

function band(w: number, r: number) {
  const s = Math.min(0.5 / r, 8);
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return (d: number) => clamp((w / 2 + s - d) / (2 * s)) - clamp((-w / 2 + s - d) / (2 * s));
}

function verifyPoint(
  group: Awaited<ReturnType<typeof cells>>,
  coverage: ReturnType<typeof band>,
  x: number,
  y: number
) {
  let reference = 0,
    actual = 0,
    writers = 0;
  for (const cell of group) {
    const a = x - cell.x,
      b = y - cell.y;
    const outside = Math.max(0, Math.abs(a - 16) - 16, Math.abs(b - 16) - 16);
    const distance = outside || 16 - Math.max(Math.abs(a - 16), Math.abs(b - 16));
    reference = Math.max(reference, coverage(distance));
    const edges = [a, b, 32 - a, 32 - b] as const;
    const ink = coverage(Math.abs(Math.min(...edges)));
    if (ink > 0 && ownsSample(edges, cell.flags, 0)) {
      actual += ink;
      writers++;
    }
  }
  if (writers > 1 || Math.abs(actual - reference) > 1e-8)
    throw Error(JSON.stringify({ group, x, y, actual, reference, writers }));
  return Number(reference > 0);
}

it('matches the rectangle union with exactly one writer in every occupied quadrant combination', async () => {
  let visible = 0;
  for (let mask = 0; mask < 16; mask++) {
    const group = await cells(mask);
    for (const [w, r] of modes) {
      const coverage = band(w, r);
      for (let p = 0; p < 81 * 81; p++) {
        visible += verifyPoint(group, coverage, (p % 81) / 4 - 10, Math.floor(p / 81) / 4 - 10);
      }
    }
  }
  expect(visible).toBe(196875);
});
it('prefers X on a tie and uses only same-rule competitors when filtered', () => {
  expect(ownsSample([34, 2, -2, 30], 0x200, 0)).toBe(true);
  expect(ownsSample([2, 34, 30, -2], 0x800, 0)).toBe(false);
  expect(ownsSample([2, 34, 30, -2], 0x800, 1)).toBe(true);
  expect(ownsSample([2, 34, 30, -2], 0x8800, 1)).toBe(false);
});
