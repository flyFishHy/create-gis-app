import type { GridFrame } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import { normalizeGridStyle } from '../../../packages/ol-extensions/dist/grid/grid-style.js';
import { CHUNK_CAPACITY, layoutGrid } from '../../../packages/ol-extensions/dist/grid/layout.js';
import { findGridCell } from '@gis-kit/spatial-analysis';
import {
  compileGridPalette,
  packPalette,
} from '../../../packages/ol-extensions/dist/grid/palette.js';
import { assert, fixture, readFrame, strokes } from './stroke-fixture.js';
import type { Inputs, Point } from './stroke-fixture.js';

const phases = [0, 0.25, 0.5, 0.75];
type Trial = { width: number; vertical: boolean; dpr: number; angle: number; x: number; y: number };
type Image = ReturnType<typeof readFrame>;

async function prepare({ renderer }: Inputs, vertical: boolean, cross = false) {
  const points: Point[] = [
    [-1, 0],
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [0, -1],
    [0, 1],
  ];
  const line = points.map(([x, y]): [number, number, number] => {
    const rule = y ? 2 : 1;
    if (cross) return [x + 127, y + 127, rule];
    return vertical ? [y, x, rule] : [x, y, rule];
  });
  // One preceding tile puts the central cell at the very end of the first batch.
  const pad = Array.from(
    { length: cross ? CHUNK_CAPACITY - 3 : 0 },
    (_, i) => [(i % 128) - 128, Math.floor(i / 128)] as const
  );
  const grid = fixture([...pad, ...line]);
  const layout = await layoutGrid(grid);
  if (cross) {
    const row = findGridCell(grid, { ix: 127, iy: 127 });
    assert(
      row !== undefined && layout.instances[row] === CHUNK_CAPACITY - 1,
      'Wrong seven-cell batch boundary'
    );
  }
  const style = normalizeGridStyle({
    legend: {
      type: 'category',
      field: 'rule',
      items: [
        { id: 'line', values: [1] },
        { id: 'arms', values: [2] },
      ],
    },
  });
  const palette = await packPalette(grid, layout, compileGridPalette(style));
  renderer.commit(await renderer.stage(layout, palette));
}

function viewFor({ frame }: Inputs, { vertical, dpr, angle, x, y }: Trial): GridFrame {
  return {
    ...frame((angle * Math.PI) / 180, dpr),
    center: vertical ? [5, 15] : [15, 5],
    size: [320, 320],
    anchorPixel: [160 + x / dpr, 160 + y / dpr],
    extent: [-60, -60, 80, 80],
  };
}

function measure(image: Image, view: GridFrame, trial: Trial, offset: Point) {
  const { width, height, data } = image;
  const rx = width / view.size[0],
    ry = height / view.size[1];
  const [a, b, c, d] = view.inverse;
  const [x, y] = offset;
  const cx = view.anchorPixel[0] + view.linear[0] * x + view.linear[2] * y;
  const cy = view.anchorPixel[1] + view.linear[1] * x + view.linear[3] * y;
  const bins = new Uint32Array(16);
  let mass = 0,
    moment = 0,
    peak = 0;
  // A 20px radius contains the rotated 16px segment and its widest scan.
  for (let j = Math.floor((cy - 20) * ry); j < (cy + 20) * ry; j++) {
    const dy = (j + 0.5) / ry - cy;
    for (let i = Math.floor((cx - 20) * rx); i < (cx + 20) * rx; i++) {
      const dx = (i + 0.5) / rx - cx;
      const xx = (a * dx + c * dy) * view.cssUnits[0],
        yy = (b * dx + d * dy) * view.cssUnits[1];
      const normal = trial.vertical ? xx : -yy;
      const along = trial.vertical ? yy : xx;
      if (Math.abs(normal) >= trial.width + 2 / trial.dpr || along < -8 || along >= 8) continue;
      const alpha = data[((height - j - 1) * width + i) * 4 + 3];
      mass += alpha;
      moment += alpha * normal;
      peak = Math.max(peak, alpha);
      bins[Math.floor(along + 8)] += alpha;
    }
  }
  assert(mass > 0, 'Missing alignment segment');
  return {
    width: mass / (127.5 * 16 * rx * ry),
    center: moment / mass,
    peak,
    continuous: bins.every(Boolean),
  };
}

function sample(inputs: Inputs, trial: Trial, filter = 0, view = viewFor(inputs, trial)) {
  inputs.renderer.draw(view, normalizeGridStyle(strokes(trial.width, 0.5)), filter);
  const image = readFrame(inputs.gl);
  const sides = [5, -5].map((side) =>
    [-20, -10, 0, 10, 20].map((at) =>
      measure(image, view, trial, trial.vertical ? [side, at] : [at, side])
    )
  );
  return { trial, sides };
}

export async function captureAlignment(inputs: Inputs) {
  const rows = [];
  let png = '';
  for (const vertical of [false, true]) {
    await prepare(inputs, vertical);
    for (const width of [4, 8, 12]) {
      rows.push(sample(inputs, { vertical, width, dpr: 1, angle: 0, x: 0, y: 0 }));
      if (!vertical && width === 8) png = inputs.renderer.canvas.toDataURL();
    }
  }
  return { png, rows };
}

function tolerance(t: Trial) {
  if (t.width < 2) return [0.55 / t.dpr, 0.75 / t.dpr, 0.3 + 0.65 / t.dpr];
  if (t.angle % 90 === 0 && t.dpr !== 1.5 && !t.x && !t.y) return [0.15, 0.2, 0.25];
  return [0.35, 0.5, 0.3 + 0.65 / t.dpr];
}

function check({ trial, sides }: ReturnType<typeof sample>) {
  const [center, range, width] = tolerance(trial);
  for (const side of sides) {
    const centers = side.map((s) => s.center);
    const spread = Math.max(...centers) - Math.min(...centers);
    if (!(spread <= range))
      throw Error('Stroke center spread ' + JSON.stringify({ trial, centers }));
    for (const s of side) {
      const aligned = Math.abs(s.center) <= center && Math.abs(s.width - trial.width) <= width;
      const covered = s.peak <= 129 && (trial.width < 2 || s.peak >= 126);
      if (!aligned || !covered || !s.continuous)
        throw Error('Stroke segment ' + JSON.stringify({ trial, s }));
    }
  }
}

function* matrix(vertical: boolean) {
  const angles = [0, 30, 45, 90];
  const shifts = phases.flatMap((x) => phases.map((y) => ({ x, y })));
  const views = [1, 1.5, 2].flatMap((dpr) => angles.map((angle) => ({ dpr, angle })));
  for (const width of [4, 8, 12, 2, 1, 0.5]) {
    for (const view of views) {
      for (const shift of shifts) yield { width, vertical, ...view, ...shift };
    }
  }
}

export async function verifyAlignment(inputs: Inputs) {
  let frames = 0,
    maxCenter = 0,
    maxWidthError = 0;
  for (const vertical of [false, true]) {
    await prepare(inputs, vertical);
    for (const trial of matrix(vertical)) {
      const row = sample(inputs, trial);
      check(row);
      frames++;
      for (const s of row.sides.flat()) {
        maxCenter = Math.max(maxCenter, Math.abs(s.center));
        maxWidthError = Math.max(maxWidthError, Math.abs(s.width - trial.width));
      }
    }
    for (const filter of [0, 1, 0]) {
      const trial = { vertical, width: 8, dpr: 1, angle: 0, x: 0, y: 0 };
      check(sample(inputs, trial, filter));
      const pixel = new Uint8Array(4);
      inputs.gl.readPixels(
        vertical ? 220 : 120,
        vertical ? 120 : 220,
        1,
        1,
        inputs.gl.RGBA,
        inputs.gl.UNSIGNED_BYTE,
        pixel
      );
      assert(filter === 1 ? pixel[3] === 0 : pixel[3] >= 126, 'Filtered arm visibility');
    }
  }
  await prepare(inputs, false, true);
  const trial = { vertical: false, width: 8, dpr: 1, angle: 0, x: 0, y: 0 };
  const cross: GridFrame = {
    ...viewFor(inputs, trial),
    center: [1285, 1275],
    extent: [1245, 1235, 1325, 1315],
  };
  for (const filter of [0, 1, 0]) check(sample(inputs, trial, filter, cross));
  return { frames, maxCenter, maxWidthError, crossChunk: true };
}
