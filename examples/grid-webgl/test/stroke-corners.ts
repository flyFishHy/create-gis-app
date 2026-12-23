import type { GridFrame } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import { normalizeGridStyle } from '../../../packages/ol-extensions/dist/grid/grid-style.js';
import { layoutGrid, rowBounds } from '../../../packages/ol-extensions/dist/grid/layout.js';
import {
  compileGridPalette,
  packPalette,
} from '../../../packages/ol-extensions/dist/grid/palette.js';
import { assert, fixture, readFrame, strokes } from './stroke-fixture.js';
import type { Inputs, Point } from './stroke-fixture.js';

const cells: Point[] = [
  [-1, -1],
  [0, -1],
  [-1, 0],
  [0, 0],
];
const hole: Point[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

function reference(points: Point[], x: number, y: number, ratio: number) {
  // Independent rectangle union via distance to centers, side = 40 CSS pixels.
  let distance = Infinity;
  for (const [i, j] of points) {
    const dx = Math.abs(x - (40 * i + 20)),
      dy = Math.abs(y - (40 * j + 20));
    distance = Math.min(distance, Math.abs(Math.max(dx, dy) - 20));
  }
  const soft = Math.min(0.5 / ratio, 10);
  return 127.5 * Math.min(1, Math.max(0, (4 + soft - distance) / (2 * soft)));
}

function compare(gl: WebGL2RenderingContext, view: GridFrame, points: Point[]) {
  const { data, width, height } = readFrame(gl);
  const [a, b, c, d] = view.inverse;
  let count = 0;
  for (let j = 0; j < height; j++) {
    const y = ((height - j - 0.5) * view.size[1]) / height - view.anchorPixel[1];
    for (let i = 0; i < width; i++) {
      const x = ((i + 0.5) * view.size[0]) / width - view.anchorPixel[0];
      const expected = reference(points, 4 * (a * x + c * y), 4 * (b * x + d * y), view.pixelRatio);
      const alpha = data[(j * width + i) * 4 + 3];
      if (Math.abs(alpha - expected) > 1.6 || alpha > 129)
        throw Error(
          'Coverage ' + JSON.stringify({ points, i, j, alpha, expected, ratio: view.pixelRatio })
        );
      count++;
    }
  }
  return { data, count };
}

async function checkOrder({ renderer, gl, frame }: Inputs, points: Point[]) {
  const grid = fixture(points);
  const base = await layoutGrid(grid);
  const chunks = Array.from(base.rows, (row, first) => ({
    first,
    count: 1,
    bounds: rowBounds(grid, row),
  }));
  const layout = { ...base, chunks };
  const style = normalizeGridStyle(strokes(8, 0.5));
  const pal = await packPalette(grid, layout, compileGridPalette(style));
  const stage = await renderer.stage(layout, pal);
  renderer.commit(stage);
  let total = 0;
  for (const [ratio, angle] of [
    [1, 0],
    [1.5, Math.PI / 6],
    [2, Math.PI / 4],
    [0.25, 0],
  ]) {
    const view: GridFrame = { ...frame(angle, ratio), size: [161, 163], anchorPixel: [80.5, 81.5] };
    renderer.draw(view, style, 0);
    const { data, count } = compare(gl, view, points);
    stage.batches.reverse();
    renderer.draw(view, style, 0);
    const other = readFrame(gl).data;
    assert(
      data.every((v, i) => v === other[i]),
      'Batch order changed corner coverage'
    );
    total += count;
  }
  return total;
}

async function verifyOuter({ renderer, gl, frame }: Inputs) {
  const grid = fixture([[-1, 0]]);
  const layout = await layoutGrid(grid);
  const style = normalizeGridStyle(strokes(8, 0.5));
  renderer.commit(
    await renderer.stage(layout, await packPalette(grid, layout, compileGridPalette(style)))
  );
  const view: GridFrame = {
    ...frame(0, 1),
    center: [20.5, 5],
    extent: [0.5, -15, 40.5, 25],
    clip: [0.5, 3, 10, 7],
  };
  const drawn = renderer.draw(view, style, 0, [-10, 0, 0, 10]);
  assert(drawn?.[0] && !renderer.highlighted, 'Only the exterior band should enter this view');
  const { data, width } = readFrame(gl);
  const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3];
  assert(
    alpha(0, 80) >= 126 && alpha(2, 80) === 0 && alpha(0, 88) === 0,
    'Clip leaked or moved the band'
  );
  for (const change of [{ strokeWidth: 0 }, { strokeOpacity: 0 }, { strokeWidth: 20 }]) {
    const off = normalizeGridStyle(change, style);
    assert(!renderer.draw(view, off, 0)?.[0], 'Suppressed stroke expanded the chunk');
    assert(!readFrame(gl).data.some(Boolean), 'Suppressed stroke left colored pixels');
  }
}

async function verifyFill({ renderer, gl, frame }: Inputs) {
  const grid = fixture([
    [-1, 0, 1],
    [0, 0, 2],
  ]);
  const layout = await layoutGrid(grid);
  const style = normalizeGridStyle({
    ...strokes(8, 0.5),
    fillOpacity: 0.5,
    legend: {
      type: 'category',
      field: 'rule',
      items: [
        { id: 'a', values: [1], color: '#f00' },
        { id: 'b', values: [2], color: '#00f' },
      ],
    },
  });
  renderer.commit(
    await renderer.stage(layout, await packPalette(grid, layout, compileGridPalette(style)))
  );
  renderer.draw(frame(0, 1, [-12, 2, 5, 9]), style, 0);
  const { data, width } = readFrame(gl);
  const pixel = (x: number, y: number, expected: number[]) => {
    const offset = (y * width + x) * 4;
    assert(
      expected.every((v, i) => Math.abs(data[offset + i] - v) <= 2),
      'Fill/clip mismatch ' + [x, y]
    );
  };
  pixel(79, 100, [191, 127, 127, 191]);
  pixel(80, 100, [127, 127, 191, 191]);
  pixel(39, 100, [127, 127, 127, 127]);
  pixel(79, 87, [0, 0, 0, 0]);
  pixel(99, 100, [0, 0, 128, 128]);
  pixel(100, 100, [0, 0, 0, 0]);
}

export async function verifyCorners(inputs: Inputs) {
  let samples = await checkOrder(inputs, hole);
  for (let mask = 0; mask < 16; mask++)
    samples += await checkOrder(
      inputs,
      cells.filter((_, i) => mask & (1 << i))
    );
  await verifyOuter(inputs);
  await verifyFill(inputs);
  return { samples, masks: 16, reverse: true, hole: true, outer: true, fill: true };
}
