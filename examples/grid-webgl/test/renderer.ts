import { aggregateGrid } from '@gis-kit/spatial-analysis';

import { makeFrame, assert } from './stroke-fixture.js';
import type { GridFrame } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import { GridRenderer } from '../../../packages/ol-extensions/dist/grid/grid-renderer.js';
import { PALETTE_STRIDE } from '../../../packages/ol-extensions/dist/grid/grid-palette-format.js';
import { normalizeGridStyle } from '../../../packages/ol-extensions/dist/grid/grid-style.js';
import { layoutGrid } from '../../../packages/ol-extensions/dist/grid/layout.js';
import {
  compileGridPalette,
  packPalette,
} from '../../../packages/ol-extensions/dist/grid/palette.js';
import { probeWebGL } from '../../sector-webgl/src/benchmark/probe.js';
import { verifyStrokePixels } from './stroke-pixels.js';
import { captureAlignment } from './stroke-alignment.js';

function data() {
  const crs = 'EPSG:3857';
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: [
        { x: -5, y: -5, properties: { color: 1 } },
        { x: 5, y: -5, properties: { color: 2 } },
        { x: -5, y: 5, properties: { color: 3 } },
      ],
    },
    { grid: { crs, cellSize: 10 }, metrics: [{ id: 'color', field: 'color', operation: 'avg' }] }
  );
}

function rgba(gl: WebGL2RenderingContext, frame: GridFrame, [xx, yy]: readonly [number, number]) {
  const [aa, bb, cc, dd] = frame.linear;
  const dx = xx - frame.center[0];
  const dy = yy - frame.center[1];
  const cssX = frame.anchorPixel[0] + aa * dx + cc * dy;
  const cssY = frame.anchorPixel[1] + bb * dx + dd * dy;
  const result = new Uint8Array(4);
  gl.readPixels(
    Math.floor(cssX * frame.pixelRatio),
    gl.drawingBufferHeight - 1 - Math.floor(cssY * frame.pixelRatio),
    1,
    1,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    result
  );
  return Array.from(result);
}

function color(actual: number[], expected: number[]) {
  assert(
    actual.every((value, index) => Math.abs(value - expected[index]) <= 2),
    'Unexpected pixel ' + actual.join(',') + ' expected ' + expected.join(',')
  );
}

function scanWidth(gl: WebGL2RenderingContext, ratio: number, x: number, opacity: number) {
  const count = 12 * ratio;
  const data = new Uint8Array(count * 4);
  gl.readPixels((x - 6) * ratio, 60 * ratio, count, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
  const alpha = Array.from(data).filter((_, index) => index % 4 === 3);
  const width = alpha.reduce((sum, value) => sum + value, 0) / (255 * ratio * opacity);
  return { alpha, width };
}

async function measureGridStroke() {
  const renderer = new GridRenderer(() => undefined);
  const gl = renderer.canvas.getContext('webgl2');
  assert(gl, 'Missing native WebGL2 context');
  try {
    const result = data();
    const layout = await layoutGrid(result);
    const samples = [];
    const cases = [1, 2].flatMap((dpr) =>
      [2, 4].flatMap((width) => [1, 0.5].map((opacity) => ({ dpr, width, opacity })))
    );
    for (const { dpr, width, opacity } of cases) {
      const style = normalizeGridStyle({
        fillOpacity: 0,
        strokeWidth: width,
        strokeColor: '#fff',
        strokeOpacity: opacity,
      });
      const palette = await packPalette(result, layout, compileGridPalette(style));
      renderer.commit(await renderer.stage(layout, palette));
      const drawn = renderer.draw(makeFrame(0, dpr), style, 0);
      assert(drawn?.[0], 'Stroke regression fixture was not drawn');
      const outer = scanWidth(gl, dpr, 40, opacity);
      const shared = scanWidth(gl, dpr, 80, opacity);
      const tolerance = 0.25 + outer.alpha.length / (255 * dpr * opacity);
      const pass =
        [outer, shared].every((scan) => Math.abs(scan.width - width) <= tolerance) &&
        Math.abs(outer.width - shared.width) <= tolerance;
      samples.push({ dpr, width, opacity, outer, shared, tolerance, pass });
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { gpu: gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), samples };
  } finally {
    renderer.dispose();
  }
}

function observeUploads(gl: WebGL2RenderingContext) {
  const original = gl.bufferData;
  const bytes: number[] = [];
  let failNext = false;
  gl.bufferData = new Proxy(original, {
    apply(target, receiver, args) {
      if (ArrayBuffer.isView(args[1])) bytes.push(args[1].byteLength);
      if (failNext) {
        failNext = false;
        args[2] = -1;
      }
      return Reflect.apply(target, receiver, args);
    },
  });
  return {
    bytes,
    fail() {
      failNext = true;
    },
    restore() {
      gl.bufferData = original;
    },
  };
}

function eventOn(canvas: HTMLCanvasElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Missing WebGL event ' + event)), 5000);
    canvas.addEventListener(
      event,
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true }
    );
  });
}

async function verifyRestore(renderer: GridRenderer, gl: WebGL2RenderingContext) {
  const loss = gl.getExtension('WEBGL_lose_context');
  if (!loss) return 'unsupported';
  const lost = eventOn(renderer.canvas, 'webglcontextlost');
  loss.loseContext();
  await lost;
  assert(!renderer.ready, 'Lost WebGL was still available');
  const restore = eventOn(renderer.canvas, 'webglcontextrestored');
  await new Promise((resolve) => setTimeout(resolve, 120));
  loss.restoreContext();
  await restore;
  assert(renderer.ready, 'WebGL renderer did not initialize again');
  return 'restored';
}

async function verifyFineGrid(renderer: GridRenderer, gl: WebGL2RenderingContext) {
  const crs = 'EPSG:3857';
  const ox = 20_000_000;
  const oy = 10_000_000;
  const fine = aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: [
        { x: ox + 0.0005, y: oy + 0.0005 },
        { x: ox + 0.0015, y: oy + 0.0005 },
      ],
    },
    { grid: { crs, cellSize: 0.001, origin: [ox, oy] } }
  );
  const layout = await layoutGrid(fine);
  const style = normalizeGridStyle({ fillColor: '#ff0000', fillOpacity: 0.5 });
  renderer.commit(
    await renderer.stage(layout, await packPalette(fine, layout, compileGridPalette(style)))
  );
  for (const ratio of [1, 2]) {
    const frame: GridFrame = {
      ...makeFrame(0, ratio),
      center: [ox + 0.001, oy + 0.0005],
      extent: [ox - 0.004, oy - 0.004, ox + 0.008, oy + 0.004],
      resolution: 0.00005,
      linear: [20000, 0, 0, -20000],
      inverse: [0.00005, 0, 0, -0.00005],
      cssUnits: [20000, 20000],
    };
    renderer.draw(frame, style, 0);
    for (const dx of [0.00096, 0.001, 0.00104]) {
      color(rgba(gl, frame, [ox + dx, oy + 0.0005]), [128, 0, 0, 128]);
    }
    const stroke = normalizeGridStyle({
      fillOpacity: 0,
      strokeColor: '#fff',
      strokeOpacity: 0.5,
      strokeWidth: 4,
    });
    renderer.draw(frame, stroke, 0);
    for (const dx of [0.00095, 0.00105, 0.00005, -0.00005]) {
      color(rgba(gl, frame, [ox + dx, oy + 0.0005]), [128, 128, 128, 128]);
    }
    for (const dx of [0.00086, 0.00114, 0.00016]) {
      color(rgba(gl, frame, [ox + dx, oy + 0.0005]), [0, 0, 0, 0]);
    }
  }
  return 20;
}

function verifyColors(
  renderer: GridRenderer,
  gl: WebGL2RenderingContext,
  style: ReturnType<typeof normalizeGridStyle>,
  uploads: ReturnType<typeof observeUploads>
) {
  let samples = 0;
  for (const rotation of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
    for (const ratio of [1, 2]) {
      const frame = makeFrame(rotation, ratio);
      const drawn = renderer.draw(frame, style, 0);
      assert(drawn?.[0], 'No grid chunk drawn');
      color(rgba(gl, frame, [-5, -5]), [128, 0, 0, 128]);
      color(rgba(gl, frame, [5, -5]), [0, 128, 0, 128]);
      color(rgba(gl, frame, [-5, 5]), [0, 0, 128, 128]);
      color(rgba(gl, frame, [5, 5]), [0, 0, 0, 0]);
      samples += 4;
    }
  }
  assert(uploads.bytes.length === 2, 'Frame updates re-uploaded per-cell buffers');
  const stroke = normalizeGridStyle({
    fillOpacity: 0,
    strokeColor: '#ffffff',
    strokeOpacity: 1,
    strokeWidth: 2,
  });
  for (const ratio of [1, 2]) {
    const frame = makeFrame(Math.PI / 4, ratio);
    renderer.draw(frame, stroke, 0);
    color(rgba(gl, frame, [-10, -5]), [255, 255, 255, 255]);
    color(rgba(gl, frame, [-5, -5]), [0, 0, 0, 0]);
    samples += 2;
  }
  const clipped = makeFrame(0, 1, [-10, -10, 0, 10]);
  renderer.draw(clipped, style, 0);
  color(rgba(gl, clipped, [5, -5]), [0, 0, 0, 0]);
  const flat = makeFrame(0, 1);
  renderer.draw(flat, style, 2);
  color(rgba(gl, flat, [-5, -5]), [0, 0, 0, 0]);
  color(rgba(gl, flat, [5, -5]), [0, 128, 0, 128]);

  return samples;
}

async function verifyUploads(
  renderer: GridRenderer,
  gl: WebGL2RenderingContext,
  style: ReturnType<typeof normalizeGridStyle>,
  {
    layout,
    packed,
    uploads,
  }: {
    layout: Awaited<ReturnType<typeof layoutGrid>>;
    packed: ArrayBuffer;
    uploads: ReturnType<typeof observeUploads>;
  }
) {
  const flat = makeFrame(0, 1);
  uploads.fail();
  let rejected = false;
  try {
    await renderer.stage(layout, packed);
  } catch {
    rejected = true;
  }
  assert(rejected, 'Invalid GPU upload unexpectedly succeeded');
  renderer.draw(flat, style, 0);
  color(rgba(gl, flat, [-5, -5]), [128, 0, 0, 128]);
  const before = uploads.bytes.length;
  renderer.commit(await renderer.stage(layout, packed));
  assert(
    uploads.bytes.slice(before).join() === String(3 * PALETTE_STRIDE),
    'A palette change rebuilt geometry'
  );

  const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl.getParameter(rendererInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  const context = await verifyRestore(renderer, gl);
  if (context === 'restored') {
    renderer.commit(await renderer.stage(layout, packed));
    renderer.draw(flat, style, 0);
    color(rgba(gl, flat, [-5, 5]), [0, 0, 128, 128]);
  }

  return { gpu, context };
}

async function verifyGridRenderer() {
  const errors: unknown[] = [];
  const renderer = new GridRenderer((event, cause) => {
    if (event === 'error') errors.push(cause);
  });
  const gl = renderer.canvas.getContext('webgl2');
  assert(gl, 'Missing native WebGL2 context');
  document.body.append(renderer.canvas);
  const colors = [
    { id: 'red', values: [1], color: '#ff0000' },
    { id: 'green', values: [2], color: '#00ff00' },
    { id: 'blue', values: [3], color: '#0000ff' },
  ];
  const style = normalizeGridStyle({
    fillOpacity: 0.5,
    legend: { type: 'category', field: 'color', items: colors },
  });
  const result = data();
  const layout = await layoutGrid(result);
  const packed = await packPalette(result, layout, compileGridPalette(style));
  const uploads = observeUploads(gl);
  let samples = 0;
  try {
    renderer.commit(await renderer.stage(layout, packed));
    assert(
      uploads.bytes.join() === [96, 3 * PALETTE_STRIDE].join(),
      'Geometry/palette upload sizes changed'
    );
    samples = verifyColors(renderer, gl, style, uploads);
    const { gpu, context } = await verifyUploads(renderer, gl, style, { layout, packed, uploads });
    const flat = makeFrame(0, 1);
    samples += await verifyFineGrid(renderer, gl);
    assert(errors.length === 0 && gl.getError() === gl.NO_ERROR, 'Unexpected GL or restore error');
    const oversize = { ...flat, size: [65536, 65536] } satisfies GridFrame;
    assert(!renderer.draw(oversize, style, 0), 'Oversized canvas unexpectedly drew a frame');
    assert(!renderer.draw(oversize, style, 0), 'Oversized canvas unexpectedly recovered');
    assert(errors.slice().length === 1, 'Oversized canvas error was not deduplicated');
    assert(renderer.draw(flat, style, 0), 'Normal canvas size did not recover');
    return { gpu, context, samples, uploads: uploads.bytes, canvasSizeRecovery: true };
  } finally {
    uploads.restore();
    renderer.dispose();
    renderer.dispose();
  }
}

async function verifyStagedDispose() {
  const probe = probeWebGL();
  const renderer = new GridRenderer(() => undefined);
  const gl = renderer.canvas.getContext('webgl2');
  assert(gl, 'Missing staging test context');
  const getExtension = gl.getExtension.bind(gl);
  const bufferData = gl.bufferData;
  try {
    const result = data();
    const layout = await layoutGrid(result);
    const palette = await packPalette(result, layout, compileGridPalette(normalizeGridStyle()));
    const chunks = Array.from(layout.rows, (_row, first) => ({
      first,
      count: 1,
      bounds: layout.chunks[0].bounds,
    }));
    gl.getExtension = new Proxy(gl.getExtension, {
      apply: (method, receiver, args) =>
        args[0] === 'WEBGL_lose_context' ? null : Reflect.apply(method, receiver, args),
    });
    gl.bufferData = new Proxy(bufferData, {
      apply(method, receiver, args) {
        const end = performance.now() + 8;
        while (performance.now() < end) {
          // Force the next staging chunk to yield before disposal.
        }
        return Reflect.apply(method, receiver, args);
      },
    });
    const pending = renderer.stage({ ...layout, chunks }, palette).catch((error) => error);
    const allocated = probe.total();
    assert(allocated.liveVaos === 1, 'Fault did not interrupt a partially staged upload');
    renderer.dispose();
    const outcome = await pending;
    assert(outcome?.code === 'GRID_DISPOSED', 'Disposed upload was not rejected');
    const released = probe.total();
    assert(!released.liveBuffers && !released.liveVaos, 'Partially staged buffers leaked');
    return { withContextLossDisabled: true, allocated, released };
  } finally {
    renderer.dispose();
    getExtension('WEBGL_lose_context')?.loseContext();
    probe.close();
  }
}

async function verifyExtendedStroke(capture = false) {
  const renderer = new GridRenderer(() => undefined);
  const gl = renderer.canvas.getContext('webgl2');
  assert(gl, 'Missing native WebGL2 context');
  try {
    const inputs = { renderer, gl, frame: makeFrame };
    return capture ? await captureAlignment(inputs) : await verifyStrokePixels(inputs);
  } finally {
    renderer.dispose();
  }
}

Object.assign(window, {
  verifyGridRenderer,
  verifyStagedDispose,
  measureGridStroke,
  verifyExtendedStroke,
});
