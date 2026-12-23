import type Map from 'ol/Map.js';
import type { GridWebGLLayer } from '@gis-kit/ol-extensions';
import type { probeWebGL } from '../../sector-webgl/src/benchmark/probe.js';

export function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export async function rejected(task: Promise<void>, code: string) {
  try {
    await task;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === code) return;
    throw error;
  }
  throw new Error('Expected ' + code);
}

function strokeProfile(gl: WebGL2RenderingContext, offset = 0): string {
  const bytes = new Uint8Array(32);
  gl.readPixels(
    gl.drawingBufferWidth / 2 - 4 + offset,
    gl.drawingBufferHeight / 2 - 1,
    8,
    1,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    bytes
  );
  return [...bytes].filter((_value, index) => index % 4 === 3).join();
}

async function verifyStrokeRollback(
  layer: GridWebGLLayer,
  gl: WebGL2RenderingContext,
  map: Map,
  expected: string
) {
  const nextStyle = { legend: null } as const;
  const original = gl.bufferData;
  gl.bufferData = new Proxy(original, {
    apply(method, receiver, args) {
      args[2] = -1;
      return Reflect.apply(method, receiver, args);
    },
  });
  try {
    await rejected(layer.setStyle(nextStyle), 'GRID_WEBGL');
  } finally {
    gl.bufferData = original;
  }
  const abort = new AbortController();
  const outcome = layer.setStyle(nextStyle, abort.signal).catch((error: unknown) => error);
  abort.abort();
  const error = await outcome;
  ensure(
    error instanceof DOMException && error.name === 'AbortError',
    'Palette update did not cancel'
  );
  const outdated = rejected(layer.setStyle(nextStyle), 'ABORTED');
  await layer.setStyle({ fillColor: '#ff0022' });
  await outdated;
  map.renderSync();
  ensure(layer.getLegendFilter() === 'left', 'Palette failure changed the committed filter');
  ensure(strokeProfile(gl) === expected, 'Palette failure or cancellation changed stroke pixels');
}

async function waitStrokeRestore(gl: WebGL2RenderingContext, map: Map, expected: string) {
  const loss = gl.getExtension('WEBGL_lose_context');
  ensure(loss, 'Context-loss extension missing from local WebGL2');
  const event = (name: string) =>
    new Promise<void>((resolve) =>
      gl.canvas.addEventListener(name, () => resolve(), { once: true })
    );
  const lost = event('webglcontextlost');
  const recovered = event('webglcontextrestored');
  loss.loseContext();
  await lost;
  await new Promise((resolve) => setTimeout(resolve, 120));
  loss.restoreContext();
  await recovered;
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    map.renderSync();
    if (strokeProfile(gl) === expected) return true;
  }
  throw new Error('Restored context did not reproduce the committed stroke');
}

interface TransactionInputs {
  layer: GridWebGLLayer;
  map: Map;
  target: HTMLElement;
  probe: ReturnType<typeof probeWebGL>;
}
export async function verifyStrokeTransactions({ layer, map, target, probe }: TransactionInputs) {
  const gl = target.querySelector<HTMLCanvasElement>('canvas.ol-layer')?.getContext('webgl2');
  ensure(gl, 'Missing stroke context');
  map.getView().setRotation(0);
  map.renderSync();
  const exposed = strokeProfile(gl);
  const right = (100 * gl.drawingBufferWidth) / 300;
  const hidden = strokeProfile(gl, right);
  ensure(!hidden.split(',').some(Number), 'Hidden far side still drawn');
  const uploads = probe.total().uploads;
  const draws = layer.getDiagnostics().drawCalls;
  layer.setLegendFilter(undefined);
  map.renderSync();
  const shared = strokeProfile(gl);
  ensure(
    shared === exposed &&
      shared.split(',').some(Number) &&
      strokeProfile(gl, right) !== hidden &&
      layer.getDiagnostics().drawCalls === draws,
    'Filtering moved the seam, left a hidden edge or changed draw count'
  );
  await layer.setStyle({ strokeOpacity: 0.5, strokeWidth: 3 });
  await layer.setStyle({ strokeOpacity: 1, strokeWidth: 2 });
  layer.setLegendFilter('left');
  map.renderSync();
  const uniformUploads = probe.total().uploads - uploads;
  ensure(
    uniformUploads === 0 && strokeProfile(gl) === exposed,
    'Uniform-only changes uploaded buffers or failed to restore pixels'
  );
  await verifyStrokeRollback(layer, gl, map, exposed);
  return {
    shared,
    exposed,
    uniformUploads,
    draws,
    restored: await waitStrokeRestore(gl, map, exposed),
    paletteRollback: true,
    latestWins: true,
  };
}
