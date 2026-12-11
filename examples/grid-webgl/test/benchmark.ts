import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import type { GridResult } from '@gis-kit/spatial-analysis';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';
import type { GridLegend } from '@gis-kit/ol-extensions';
import { PALETTE_STRIDE } from '../../../packages/ol-extensions/dist/grid/grid-palette-format.js';
import { GEOMETRY_STRIDE } from '../../../packages/ol-extensions/dist/grid/layout.js';
import { probeWebGL, gpuTimer } from '../../sector-webgl/src/benchmark/probe.js';
import {
  measure,
  measureFlags,
  movement,
  nextFrame,
  stats,
  viewport,
} from './benchmark-support.js';
import { demoLegend } from '../src/demo-legend.js';
import { fixtureURL, geoJSON, gridOptions, origin, packedXY, rows } from '../src/fixture.js';

const crs = 'EPSG:3857';
const emptyStyle = { fillOpacity: 0.8 };

function verify(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function distributionOptions(size: number, distribution: string) {
  return { size, distribution, settings: gridOptions() };
}

type Case = ReturnType<typeof distributionOptions>;

function setup(dpr: number) {
  const probe = probeWebGL();
  const layer = new GridWebGLLayer({ style: emptyStyle });
  const root = document.createElement('div');
  Object.assign(root.style, { width: viewport[0] + 'px', height: viewport[1] + 'px' });
  document.body.append(root);
  const view = new View({ projection: crs, center: [...origin], resolution: 300 });
  const map = new Map({
    target: root,
    view,
    layers: [layer],
    pixelRatio: dpr,
    controls: [],
    interactions: [],
  });
  map.setSize([...viewport]);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    map.removeLayer(layer);
    layer.dispose();
    map.setTarget(undefined);
    map.dispose();
    root.remove();
  };
  return { probe, layer, view, map, close };
}

type Scene = ReturnType<typeof setup>;

function check(scene: Scene, size: number, reference?: GridResult) {
  const stats = scene.layer.getDataStats();
  verify(stats?.acceptedCount === size && stats.inputCount === size, 'Input counts changed');
  if (reference) {
    verify(stats.cellCount === reference.stats.cellCount, 'Cell count changed');
    verify(
      String(scene.layer.getGridBounds()) === String(reference.bounds),
      'Result bounds changed'
    );
  }
  let checksum = 2166136261;
  const number = new Float64Array(1);
  const bits = new Uint32Array(number.buffer);
  const fields = scene.layer.getMetricFields();
  fields.forEach((field) => {
    const values = scene.layer.getFieldObservations(field);
    verify(values?.length === stats.cellCount, 'Missing metric columns');
    for (const item of values) {
      number[0] = item ?? NaN;
      checksum = Math.imul(Math.imul(checksum ^ bits[0], 16777619) ^ bits[1], 16777619);
    }
  });
  return (checksum >>> 0).toString(16).padStart(8, '0');
}

function checkGeometry(scene: Scene, expected: number) {
  const data = scene.probe.total();
  const layout = scene.layer.getDiagnostics();
  verify(
    layout.geometryBytes === expected * GEOMETRY_STRIDE &&
      layout.paletteBytes === expected * PALETTE_STRIDE,
    'Invalid instance bytes'
  );
  verify(
    data.bufferBytes >= expected * (GEOMETRY_STRIDE + PALETTE_STRIDE),
    'Missing active GPU buffers'
  );
}

function palette(field: string): GridLegend {
  return {
    type: 'interval',
    field,
    noData: { color: '#9daaa3' },
    ranges: [
      { id: 'negative', min: -1000, max: 0, color: '#27624d' },
      { id: 'positive', min: 0, max: 1e10, includeMax: true, color: '#a56324' },
    ],
  };
}

function countVisible(result: GridResult, extent: readonly number[]): number {
  const { ix, iy, grid } = result;
  const side = grid.cellSize;
  const [ox, oy] = grid.origin;
  let count = 0;
  for (let row = 0; row < ix.length; row++) {
    const left = ox + ix[row] * side;
    const bottom = oy + iy[row] * side;
    if (
      left < extent[2] &&
      bottom < extent[3] &&
      left + side > extent[0] &&
      bottom + side > extent[1]
    )
      count++;
  }
  return count;
}

interface FrameCase {
  zone: number;
  repeat: number;
  strokeWidth: number;
}

function frameMotion(
  scene: Scene,
  result: GridResult,
  { zone, strokeWidth }: { zone: number; strokeWidth: number }
) {
  verify(result.bounds, 'Empty steady benchmark');
  const index = Math.floor(result.ix.length / 2);
  const {
    origin: [ox, oy],
    cellSize,
  } = result.grid;
  const near =
    strokeWidth > 0 && zone === 2
      ? ([
          ox + (result.ix[index] + 0.5) * cellSize,
          oy + (result.iy[index] + 0.5) * cellSize,
        ] as const)
      : undefined;
  const motion = movement(scene, result.bounds, zone, near);
  const cellCssPx = cellSize / (scene.view.getResolution() ?? 1);
  return { motion, cellCssPx };
}

async function collectFrames(
  scene: Scene,
  motion: (index: number) => void,
  timer: ReturnType<typeof gpuTimer>
) {
  const gaps: number[] = [],
    cpu: number[] = [],
    draws: number[] = [],
    submitted: number[] = [];
  for (let index = 0; index < 30; index++) {
    await nextFrame();
    motion(index);
  }
  let last = await nextFrame();
  for (let index = 0; index < 120; index++) {
    const now = await nextFrame();
    timer.poll();
    timer.begin(index);
    scene.probe.takeFrame();
    motion(index);
    timer.end();
    const actual = scene.probe.takeFrame();
    const diag = scene.layer.getDiagnostics();
    verify(
      actual.draws === diag.drawCalls && actual.instances === diag.submittedInstances,
      'GL probe and diagnostics disagree'
    );
    gaps.push(now - last);
    cpu.push(diag.renderMs ?? 0);
    draws.push(actual.draws);
    submitted.push(actual.instances);
    last = now;
  }
  timer.poll();
  return { gaps, cpu, draws, submitted };
}

async function steady(scene: Scene, result: GridResult, trial: FrameCase) {
  const { motion, cellCssPx } = frameMotion(scene, result, trial);
  const visibleCells = countVisible(result, scene.view.calculateExtent([...viewport]));
  const timer = gpuTimer(scene.probe.context);
  const initial = scene.probe.total().uploads;
  try {
    const samples = await collectFrames(scene, motion, timer);
    verify(scene.probe.total().uploads === initial, 'Moving the view uploaded static buffers');
    const { gaps, cpu, draws, submitted } = samples;
    return {
      ...trial,
      cellCssPx,
      visibleCells,
      ...samples,
      gpu: timer.supported ? [...timer.times] : null,
      perf: {
        raf: stats(gaps),
        cpu: stats(cpu),
        draws: stats(draws),
        submitted: stats(submitted),
        gpu: stats(timer.times),
      },
      reason: timer.supported ? null : 'EXT_disjoint_timer_query_webgl2 unavailable',
    };
  } finally {
    timer.close();
  }
}

async function isolated(scene: Scene, result: GridResult) {
  const records = [];
  for (let index = -1; index < 5; index++) {
    const load = await measure(async () => {
      await scene.layer.setResult(result);
      scene.map.renderSync();
      return scene.layer.getDiagnostics();
    });
    checkGeometry(scene, result.stats.cellCount);
    if (index >= 0) records.push(load);
  }
  return records;
}

async function interact(scene: Scene) {
  const timings = [];
  for (let sample = -1; sample < 5; sample++) {
    const before = scene.probe.total();
    const color = await measure(async () => {
      await scene.layer.setStyle({ legend: palette(sample % 2 ? 'meanRsrp' : 'meanSinr') });
      scene.map.renderSync();
    });
    const after = scene.probe.total();
    verify(after.geometryBytes === before.geometryBytes, 'Changing field rebuilt geometry');
    const start = performance.now();
    await scene.layer.setStyle({ strokeOpacity: 0.25 });
    scene.layer.setLegendFilter('negative');
    scene.layer.setOpacity(0.8);
    scene.layer.setLegendFilter(undefined);
    scene.layer.setOpacity(1);
    const uniforms = performance.now() - start;
    verify(scene.probe.total().uploads === after.uploads, 'Uniform changes uploaded buffers');
    if (sample >= 0)
      timings.push({ colorMs: color.ms, uniformMs: uniforms, longTaskMs: color.longTaskMs });
  }
  return timings;
}

async function throughWorker(scene: Scene, args: Case, reference: GridResult, expected: string) {
  const { size, distribution, settings } = args;
  const entries = [];
  for (const mode of size === 500_000 && distribution === 'unique'
    ? ['url', 'inline', 'packed']
    : ['url']) {
    const input =
      mode === 'url'
        ? ({ kind: 'geojson-url', url: fixtureURL(size, distribution) } as const)
        : makeWorkerInput(size, distribution, mode);
    const step = await measure(async () => {
      await scene.layer.setData(input, settings, { transferInput: mode === 'packed' });
      scene.map.renderSync();
      return scene.layer.getDiagnostics();
    });
    if (input.kind === 'packed-xy')
      verify(input.x.byteLength === 0, 'Packed ownership did not transfer');
    verify(check(scene, size, reference) === expected, 'Worker and precomputed checksum differ');
    entries.push({ mode, ...step });
  }
  return entries;
}

function makeWorkerInput(size: number, distribution: string, mode: string) {
  const source = rows(size, distribution);
  if (mode === 'inline') return { kind: 'geojson', data: geoJSON(source) } as const;
  return packedXY(source);
}

function pickSamples(scene: Scene, source: ReturnType<typeof rows>) {
  const bounds = scene.layer.getGridBounds();
  verify(bounds, 'Missing grid bounds');
  movement(scene, bounds, 0);
  scene.map.renderSync();
  const samples = [];
  for (const row of [0, Math.floor(source.length / 2), source.length - 1]) {
    const { x, y } = source[row];
    const coord = scene.map.getPixelFromCoordinate([x, y]);
    const start = performance.now();
    const result = scene.layer.pick(scene.map, coord);
    samples.push(performance.now() - start);
    verify(result.hits.length === 1, 'Known fixture cell was not picked at ' + String(coord));
  }
  return samples;
}

async function sampleFrames(scene: Scene, result: GridResult, strokeWidth: number) {
  const frames = [];
  for (const zone of [0, 1, 2]) {
    for (let repeat = 0; repeat < 3; repeat++) {
      frames.push(await steady(scene, result, { zone, repeat, strokeWidth }));
    }
  }
  return frames;
}

function releaseCase(scene: Scene) {
  const gl = scene.probe.context;
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const backend = gl?.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  const beforeRelease = scene.probe.total();
  scene.close();
  const afterRelease = scene.probe.total();
  verify(
    !afterRelease.liveBuffers && !afterRelease.liveVaos,
    'Grid GPU resources did not return to baseline'
  );
  return { backend, beforeRelease, afterRelease, peakBytes: scene.probe.peakBytes };
}

interface BenchmarkCase {
  size: number;
  distribution: string;
  dpr: number;
  strokeWidth?: number;
}

function aggregateFixture(args: Case, source: ReturnType<typeof rows>) {
  const start = performance.now();
  const result = aggregateGrid({ kind: 'xy', crs, points: source }, args.settings);
  const aggregateMs = performance.now() - start;
  verify(
    args.distribution !== 'unique' || result.stats.cellCount === args.size,
    'Unique fixture does not produce one cell per point'
  );
  return { result, aggregateMs };
}

async function runGridBenchmark({ size, distribution, dpr, strokeWidth = 0 }: BenchmarkCase) {
  const args = distributionOptions(size, distribution);
  const source = rows(size, distribution);
  const { result, aggregateMs } = aggregateFixture(args, source);
  const scene = setup(dpr);
  try {
    await scene.layer.setStyle({ strokeWidth, strokeOpacity: Number(strokeWidth > 0) });
    const precomputed = await isolated(scene, result);
    const checksum = check(scene, size, result);
    const frames = await sampleFrames(scene, result, strokeWidth);
    const pickMs = pickSamples(scene, source);
    const changes = await interact(scene);
    const worker =
      dpr === 1 && !strokeWidth ? await throughWorker(scene, args, result, checksum) : [];
    const resources = releaseCase(scene);
    const flags = strokeWidth === 0 ? await measureFlags(result) : null;
    return {
      size,
      distribution,
      dpr,
      strokeWidth,
      strokeOpacity: Number(strokeWidth > 0),
      width: viewport[0],
      height: viewport[1],
      inputCount: result.stats.inputCount,
      cellCount: result.stats.cellCount,
      metrics: result.metrics.length,
      membership: false,
      aggregateMs,
      checksum,
      precomputed,
      frames,
      pickMs,
      changes,
      worker,
      geometryBytes: result.stats.cellCount * GEOMETRY_STRIDE,
      paletteBytes: result.stats.cellCount * PALETTE_STRIDE,
      flags,
      ...resources,
    };
  } finally {
    scene.close();
    scene.probe.close();
  }
}

async function runGridResourceCycles() {
  const Native = Worker;
  let workers = 0;
  window.Worker = class extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      workers++;
    }
    override terminate() {
      workers--;
      super.terminate();
    }
  };
  const contexts = [];
  try {
    for (let pass = 0; pass < 20; pass++) {
      const scene = setup(1);
      try {
        await scene.layer.setData({ kind: 'xy', crs, points: rows(10, 'unique') }, gridOptions());
        scene.close();
        const totals = scene.probe.total();
        verify(
          totals.liveBuffers === 0 && totals.liveVaos === 0 && workers === 0,
          'Resource cycle leaked native resources'
        );
        contexts.push({ buffers: totals.liveBuffers, vaos: totals.liveVaos, workers });
      } finally {
        scene.close();
        scene.probe.close();
      }
    }
  } finally {
    window.Worker = Native;
  }
  return contexts;
}

async function runGridThematic() {
  const scene = setup(1);
  const settings = gridOptions();
  const field = 'meanRsrp';
  try {
    const result = aggregateGrid({ kind: 'xy', crs, points: rows(500_000, 'unique') }, settings);
    await scene.layer.setResult(result);
    const begin = performance.now();
    const observations = scene.layer.getFieldObservations(field);
    const observed = performance.now();
    verify(observations?.length === 500_000, 'Thematic benchmark lost observations');
    const legend = demoLegend(observations, field, 'quantile');
    const generated = performance.now();
    verify(legend?.type === 'interval' && legend.ranges.length > 1, 'No generated intervals');
    const before = scene.probe.total().geometryBytes;
    await scene.layer.setStyle({ legend });
    const applied = performance.now();
    verify(scene.probe.total().geometryBytes === before, 'Thematic generation rebuilt geometry');
    return {
      observations: observations.length,
      ranges: legend.ranges.length,
      observationMs: observed - begin,
      quantileMs: generated - observed,
      paletteMs: applied - generated,
    };
  } finally {
    scene.close();
    scene.probe.close();
  }
}

Object.assign(window, { runGridBenchmark, runGridResourceCycles, runGridThematic });
