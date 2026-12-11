import { aggregateGrid, findGridCell } from '@gis-kit/spatial-analysis';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import type { GridFrame } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import type { GridRenderer } from '../../../packages/ol-extensions/dist/grid/grid-renderer.js';
import { normalizeGridStyle } from '../../../packages/ol-extensions/dist/grid/grid-style.js';
import type { NormalGridStyle } from '../../../packages/ol-extensions/dist/grid/grid-style.js';
import { CHUNK_CAPACITY, layoutGrid } from '../../../packages/ol-extensions/dist/grid/layout.js';
import {
  compileGridPalette,
  packPalette,
} from '../../../packages/ol-extensions/dist/grid/palette.js';

type Point = readonly [number, number];
type Frame = (rotation: number, ratio: number, clip?: GridBounds) => GridFrame;
type Inputs = { renderer: GridRenderer; gl: WebGL2RenderingContext; frame: Frame };
const crs = 'EPSG:3857';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function fixture(points: readonly (readonly [number, number, number?])[]) {
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: points.map(([xx, yy, rule]) => ({
        x: 10 * xx + 5,
        y: 10 * yy + 5,
        properties: { rule },
      })),
    },
    { grid: { crs, cellSize: 10 }, metrics: [{ id: 'rule', field: 'rule', operation: 'avg' }] }
  );
}

function readFrame(gl: WebGL2RenderingContext) {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const data = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return { width, height, data };
}

function measureStrip(
  gl: WebGL2RenderingContext,
  frame: GridFrame,
  side: {
    readonly at: Point;
    readonly opacity: number;
    readonly axis?: 'x' | 'y';
  }
) {
  const { width, height, data } = readFrame(gl);
  const {
    pixelRatio,
    anchorPixel,
    center,
    inverse: [aa, bb, cc, dd],
    cssUnits,
  } = frame;
  let sum = 0;
  let maxAlpha = 0;
  const samples = new Uint16Array(24);
  for (let row = 0; row < height; row++) {
    const vy = (height - row - 0.5) / pixelRatio - anchorPixel[1];
    for (let col = 0; col < width; col++) {
      const vx = (col + 0.5) / pixelRatio - anchorPixel[0];
      const xx = (center[0] - side.at[0] + aa * vx + cc * vy) * cssUnits[0];
      const yy = (center[1] - side.at[1] + bb * vx + dd * vy) * cssUnits[1];
      const across = side.axis === 'y' ? yy : xx;
      const along = side.axis === 'y' ? xx : yy;
      if (Math.abs(across) >= 6 || along < -12 || along >= 12) continue;
      const alpha = data[(row * width + col) * 4 + 3];
      sum += alpha;
      maxAlpha = Math.max(maxAlpha, alpha);
      if (Math.abs(across) <= Math.SQRT2 / pixelRatio) samples[Math.floor(along + 12)] += alpha;
    }
  }
  return {
    width: sum / (255 * side.opacity * 24 * pixelRatio ** 2),
    maxAlpha,
    centerBins: Array.from(samples),
  };
}

function strokes(width: number, opacity: number) {
  return { strokeWidth: width, fillOpacity: 0, strokeColor: '#fff', strokeOpacity: opacity };
}

function targetWidth(actual: number, expected: number, tolerance: number, label: string) {
  assert(
    Math.abs(actual - expected) <= tolerance,
    label + ' expected ' + expected + ' measured ' + actual + ' tolerance ' + tolerance
  );
}

function phaseSettings() {
  const scenarios = [];
  for (const dpr of [1, 1.5, 2]) {
    for (const angle of [0, Math.PI / 4, Math.PI / 2]) {
      for (const width of [0.5, 1, 4]) {
        scenarios.push({ dpr, angle, width });
      }
    }
  }
  return scenarios;
}

async function verifyPhases({ renderer, gl, frame }: Inputs) {
  const data = fixture([
    [-1, -1],
    [0, -1],
    [-1, 0],
    [0, 0],
  ]);
  const layout = await layoutGrid(data);
  const base = normalizeGridStyle();
  const palette = await packPalette(data, layout, compileGridPalette(base));
  renderer.commit(await renderer.stage(layout, palette));
  const observations = [];
  for (const { dpr, angle, width } of phaseSettings()) {
    const style = normalizeGridStyle(strokes(width, 0.5));
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const baseFrame = frame(angle, dpr);
      const displaced = { ...baseFrame, anchorPixel: [80 + phase / dpr, 80] as const };
      renderer.draw(displaced, style, 0);
      const shared = measureStrip(gl, displaced, { at: [0, -5], opacity: 0.5 });
      const outer = measureStrip(gl, displaced, { at: [-10, -5], opacity: 0.5 });
      targetWidth(shared.width, width, 0.3 + 0.65 / dpr, 'Rotated shared stroke');
      targetWidth(outer.width, width, 0.25 + 1 / dpr, 'Clipped outer stroke');
      assert(shared.centerBins.every(Boolean), 'Shared stroke has a central gap');
      assert(shared.maxAlpha <= 129 && outer.maxAlpha <= 129, 'Unexpected half-alpha stroke');
      observations.push({ dpr, angle, width, phase, opacity: 0.5, shared, outer });
    }
  }
  return observations;
}

async function verifyFilters({ renderer, gl, frame }: Inputs) {
  const data = fixture([
    [-1, -1, 1],
    [0, -1, 2],
    [-1, 0, 2],
    [0, 0],
  ]);
  const layout = await layoutGrid(data);
  const style = normalizeGridStyle({
    ...strokes(4, 0.5),
    legend: {
      type: 'category',
      field: 'rule',
      items: [
        { id: 'a', values: [1] },
        { id: 'b', values: [2] },
      ],
    },
  });
  const palette = await packPalette(data, layout, compileGridPalette(style));
  renderer.commit(await renderer.stage(layout, palette));
  const view = frame(0, 2);
  const rows = [];
  for (const filter of [0, 1, 2, 0]) {
    renderer.draw(view, style, filter);
    const seam = measureStrip(gl, view, { at: [0, -5], opacity: 0.5 });
    targetWidth(seam.width, 4, 0.26, 'Filtered seam');
    rows.push({ filter, seam });
  }
  const vertical = measureStrip(gl, view, { at: [-5, 0], axis: 'y', opacity: 0.5 });
  targetWidth(vertical.width, 4, 0.26, 'Vertical neighbors');
  const junctionAlpha = maxAlpha(gl);
  assert(junctionAlpha <= 129, 'Cross-junction alpha accumulated');
  const same = normalizeGridStyle(
    { legend: { type: 'category', field: 'rule', items: [{ id: 'same', values: [1, 2] }] } },
    style
  );
  renderer.commit(
    await renderer.stage(layout, await packPalette(data, layout, compileGridPalette(same)))
  );
  renderer.draw(view, same, 1);
  const sameRule = measureStrip(gl, view, { at: [0, -5], opacity: 0.5 });
  targetWidth(sameRule.width, 4, 0.26, 'Same-rule filtered seam');
  const edges = verifyClipAndHighlight({ renderer, gl, frame }, same);
  return { rows, vertical, junctionAlpha, sameRule, ...edges };
}

function verifyClipAndHighlight({ renderer, gl, frame }: Inputs, style: NormalGridStyle) {
  const clip = frame(0, 2, [-10, -10, 0, 10]);
  renderer.draw(clip, style, 0);
  const clipped = measureStrip(gl, clip, { at: [0, -5], opacity: 0.5 });
  targetWidth(clipped.width, 2, 0.26, 'Clip-truncated shared stroke');
  const hidden = normalizeGridStyle({ fillOpacity: 0, strokeOpacity: 0 });
  const view = frame(0, 2);
  renderer.draw(view, hidden, 0, [-10, -10, 0, 0]);
  const highlight = measureStrip(gl, view, { at: [0, -5], opacity: 1 });
  targetWidth(highlight.width, 2, 0.26, 'Independent highlight');
  return { clipped, highlight };
}

async function verifyChunk({ renderer, gl, frame }: Inputs) {
  const data = fixture(
    Array.from({ length: 129 * 128 }, (_, index) => [index % 129, Math.floor(index / 129)] as const)
  );
  const layout = await layoutGrid(data);
  const style = normalizeGridStyle(strokes(4, 0.5));
  renderer.commit(
    await renderer.stage(layout, await packPalette(data, layout, compileGridPalette(style)))
  );
  const left = findGridCell(data, { ix: 127, iy: 20 });
  const right = findGridCell(data, { ix: 128, iy: 20 });
  assert(left !== undefined && right !== undefined, 'Missing cross-tile pair');
  const batches = [left, right].map((row) => Math.floor(layout.instances[row] / CHUNK_CAPACITY));
  assert(batches[0] !== batches[1], 'Fixture did not produce distinct chunks');
  const view = {
    ...frame(Math.PI / 4, 2),
    center: [1280, 205] as const,
    extent: [1240, 165, 1320, 245] as const,
  };
  const drawn = renderer.draw(view, style, 0);
  assert(
    batches.every((batch) => drawn?.[batch]),
    'Cross-chunk cells were not both submitted'
  );
  const seam = measureStrip(gl, view, { at: [1280, 205], opacity: 0.5 });
  targetWidth(seam.width, 4, 0.55, 'Cross-chunk seam');
  return { batches, seam };
}

function maxAlpha(gl: WebGL2RenderingContext): number {
  return readFrame(gl).data.reduce(
    (max, value, index) => (index % 4 === 3 ? Math.max(max, value) : max),
    0
  );
}

async function verifyJunctions({ renderer, gl, frame }: Inputs) {
  const style = normalizeGridStyle(strokes(4, 0.5));
  const view = frame(Math.PI / 4, 2);
  const values: number[] = [];
  for (const points of [
    [
      [-1, -1],
      [0, -1],
      [-1, 0],
    ],
    [
      [-1, -1],
      [0, -1],
      [1, -1],
      [0, 0],
    ],
  ] as const) {
    const data = fixture(points);
    const layout = await layoutGrid(data);
    const palette = await packPalette(data, layout, compileGridPalette(style));
    renderer.commit(await renderer.stage(layout, palette));
    renderer.draw(view, style, 0);
    const alpha = maxAlpha(gl);
    assert(alpha >= 126 && alpha <= 129, 'L/T junction lost or accumulated stroke alpha');
    values.push(alpha);
  }
  renderer.draw({ ...view, cssUnits: [0.7, 0.7] }, style, 0);
  assert(maxAlpha(gl) === 0, 'Small-cell suppression used a halved width');
  return { lAlpha: values[0], tAlpha: values[1], smallCellsSuppressed: true };
}

export async function verifyStrokePixels(inputs: Inputs) {
  return {
    phases: await verifyPhases(inputs),
    filters: await verifyFilters(inputs),
    chunk: await verifyChunk(inputs),
    junctions: await verifyJunctions(inputs),
  };
}
