import 'ol/ol.css';
import { SectorWebGLLayer } from '@gis-kit/ol-extensions';
import type { CellGeoJSON } from '@gis-kit/ol-extensions';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { fromLonLat } from 'ol/proj.js';
import { canvasReference } from './canvas.js';
import { runSectorPrecisionCheck } from './precision.js';
import { gpuTimer, probeWebGL, probeWorker, snapshotBytes } from './probe.js';

const scenes = { far: 3500, mid: 22, near: 2.5 } as const;
type Scene = keyof typeof scenes;
type Mode = 'empty' | 'culled' | 'all' | 'canvas';

interface RunOptions {
  modes: Mode[];
  scenes: Scene[];
  seconds: number;
  repeat: number;
  object: boolean;
  contextLoss: boolean;
  distribution: string;
}

function quantiles(values: number[]) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const quantile = (p: number) => ordered[Math.ceil(ordered.length * p) - 1];
  return {
    count: values.length,
    p50: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    max: ordered.at(-1)!,
  };
}

function frameTime(): Promise<number> {
  return new Promise(requestAnimationFrame);
}

function recordLongTasks() {
  const entries: PerformanceEntry[] = [];
  const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver((list) => entries.push(...list.getEntries()))
    : undefined;
  observer?.observe({ entryTypes: ['longtask'] });
  return {
    finish(start: number, end: number) {
      if (!observer) return null;
      entries.push(...observer.takeRecords());
      observer.disconnect();
      const tasks = entries.filter((entry) => entry.startTime >= start && entry.startTime < end);
      return {
        count: tasks.length,
        totalMs: tasks.reduce((sum, entry) => sum + entry.duration, 0),
      };
    },
  };
}

type Totals = ReturnType<ReturnType<typeof probeWebGL>['total']>;

function gpuDelta(current: Totals, old: Totals) {
  return {
    uploads: current.uploads - old.uploads,
    bytes: current.bytes - old.bytes,
    colorBytes: current.colorBytes - old.colorBytes,
    geometryBytes: current.geometryBytes - old.geometryBytes,
    createdBuffers: current.createdBuffers - old.createdBuffers,
    createdVaos: current.createdVaos - old.createdVaos,
  };
}

async function sampleMotion(
  map: Map,
  center: number[],
  options: RunOptions,
  mode: Mode,
  scene: Scene,
  webgl: ReturnType<typeof probeWebGL>,
  canvas: ReturnType<typeof canvasReference> | undefined
) {
  const resolution = scenes[scene];
  const view = map.getView();
  view.setCenter(center);
  view.setResolution(resolution);
  view.setRotation(0);
  map.renderSync();
  await frameTime();
  const timer = gpuTimer(mode === 'culled' || mode === 'all' ? webgl.context : undefined);
  const frameMs: number[] = [];
  const renderSyncMs: number[] = [];
  const draws: number[] = [];
  const instances: number[] = [];
  const tasks = recordLongTasks();
  const baseline = webgl.total();
  const start = await frameTime();
  let time = start;
  let longTasks: ReturnType<typeof tasks.finish>;
  try {
    do {
      const t = (time - start) / 1000;
      const amplitude = resolution * 30;
      view.setCenter([
        center[0] + Math.sin(t * 1.7) * amplitude,
        center[1] + Math.sin(t * 1.2) * amplitude,
      ]);
      view.setResolution(resolution * (1 + 0.1 * Math.sin(t * 1.4)));
      view.setRotation(0.15 * Math.sin(t * 0.9));
      webgl.takeFrame();
      canvas?.takePaths();
      timer.poll();
      timer.begin(frameMs.length);
      const cpu = performance.now();
      map.renderSync();
      renderSyncMs.push(performance.now() - cpu);
      timer.end();
      const frame = webgl.takeFrame();
      draws.push(frame.draws);
      instances.push(mode === 'canvas' ? (canvas?.takePaths() ?? 0) : frame.instances);
      const next = await frameTime();
      frameMs.push(next - time);
      time = next;
    } while (time - start < options.seconds * 1000);
    for (let i = 0; timer.supported && i < 3; i++) {
      await frameTime();
      timer.poll();
    }
  } finally {
    longTasks = tasks.finish(start, time);
    timer.close();
  }
  return {
    mode,
    scene,
    elapsedMs: time - start,
    frameMs: quantiles(frameMs),
    renderSyncMs: quantiles(renderSyncMs),
    over25ms: frameMs.filter((ms) => ms > 25).length / frameMs.length,
    drawCalls: quantiles(draws),
    submittedInstancesOrPaths: quantiles(instances),
    gpuMs: quantiles(timer.times),
    gpuTimerAvailable: timer.supported,
    gpuQueriesDiscarded: timer.dropped,
    longTasks,
    gpuDelta: gpuDelta(webgl.total(), baseline),
  };
}

function samplePicks(layer: SectorWebGLLayer, map: Map, overlap: boolean) {
  const index = layer['pickingIndex'] as
    { search(minX: number, minY: number, maxX: number, maxY: number): number[] } | undefined;
  const original = index?.search;
  const candidates: number[] = [];
  const queryMs: number[] = [];
  const totalMs: number[] = [];
  const hits: number[] = [];
  if (index && original) {
    index.search = (...args) => {
      const start = performance.now();
      const result = original.apply(index, args);
      queryMs.push(performance.now() - start);
      candidates.push(result.length);
      return result;
    };
  }
  try {
    const [width, height] = map.getSize()!;
    for (let sample = 0; sample < (overlap ? 5 : 100); sample++) {
      const pixel = overlap
        ? [width / 2, height / 2]
        : [width / 2 + ((sample % 10) - 4.5) * 8, height / 2 + (Math.floor(sample / 10) - 4.5) * 8];
      const start = performance.now();
      const result = layer.pick(map, pixel);
      totalMs.push(performance.now() - start);
      hits.push(result.hits.length);
    }
  } finally {
    if (index && original) index.search = original;
  }
  return {
    totalMs: quantiles(totalMs),
    queryMs: quantiles(queryMs),
    candidates: quantiles(candidates),
    hits: quantiles(hits),
  };
}

function once(target: EventTarget, event: string, run: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = new AbortController();
    const timeout = setTimeout(() => {
      stop.abort();
      reject(new Error(`Timed out waiting for ${event}.`));
    }, 8000);
    target.addEventListener(
      event,
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true, signal: stop.signal }
    );
    run();
  });
}

async function runSectorBenchmark(options: RunOptions) {
  const worker = probeWorker();
  const webgl = probeWebGL();
  const center = fromLonLat([108.95, 34.26]);
  const localCenter = options.distribution === 'dense' ? fromLonLat([108.9375, 34.24]) : center;
  let layer: SectorWebGLLayer | undefined;
  let map: Map | undefined;
  let canvas: ReturnType<typeof canvasReference> | undefined;
  try {
    layer = new SectorWebGLLayer({ fields: { azimuth: 'azimuth', frequency: 'frequency' } });
    const sector = layer;
    map = new Map({
      target: 'map',
      layers: [sector],
      controls: [],
      interactions: [],
      view: new View({ center, resolution: scenes.far }),
    });
    const ol = map;
    const dataUrl = '/benchmark-data.geojson';
    const measureUpdate = async (name: string, action: () => Promise<void>) => {
      worker.last = undefined;
      worker.cloneMs = 0;
      const baseline = webgl.total();
      webgl.resetPeak();
      const tasks = recordLongTasks();
      const start = performance.now();
      try {
        await action();
        const ready = performance.now();
        const last = worker.last as ReturnType<typeof probeWorker>['last'];
        const timings = last?.response.timings;
        ol.renderSync();
        const firstFrameCpuMs = performance.now() - ready;
        await frameTime();
        const end = performance.now();
        return {
          name,
          readyMs: ready - start,
          firstFrameCpuMs,
          throughNextRafMs: end - start,
          workerPostMs: worker.cloneMs,
          ...timings,
          transferAndQueueMs:
            timings && last
              ? Math.max(0, performance.timeOrigin + last.receivedAt - timings.sentAt)
              : undefined,
          stageAndCommitMs: last ? ready - last.receivedAt : undefined,
          stats: sector.getDataStats(),
          peakGpuBufferBytes: webgl.peakBytes,
          gpuDelta: gpuDelta(webgl.total(), baseline),
          longTasks: tasks.finish(start, end),
        };
      } catch (error) {
        tasks.finish(start, performance.now());
        throw error;
      }
    };
    const initial = await measureUpdate('url', () => sector.setData(dataUrl));
    let response = worker.last?.response;
    if (!response || !('snapshot' in response))
      throw new Error('Benchmark did not receive an initial snapshot.');
    const cpuNumericBytes = snapshotBytes(response.snapshot);
    const initialResources = webgl.total();
    if (options.modes.includes('canvas')) canvas = canvasReference(response.snapshot.chunks);
    response = undefined;
    worker.last = undefined;
    const gl = webgl.context;
    const rendererInfo = gl?.getExtension('WEBGL_debug_renderer_info');
    const device = {
      userAgent: navigator.userAgent,
      viewport: ol.getSize(),
      dpr: devicePixelRatio,
      projection: ol.getView().getProjection().getCode(),
      gpu: gl?.getParameter(rendererInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      gpuVendor: gl?.getParameter(rendererInfo?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR),
    };

    const originalRender = sector.render;
    const fullExtent = [-Infinity, -Infinity, Infinity, Infinity];
    const motion = [];
    for (const mode of options.modes) {
      sector.setVisible(mode === 'culled' || mode === 'all');
      if (canvas && mode === 'canvas') ol.addLayer(canvas.layer);
      sector.render =
        mode === 'all'
          ? (frame, previous) => {
              if (!frame) return originalRender.call(sector, frame, previous);
              const extent = frame.extent;
              frame.extent = fullExtent;
              try {
                return originalRender.call(sector, frame, previous);
              } finally {
                frame.extent = extent;
              }
            }
          : originalRender;
      for (const scene of options.scenes) {
        for (let repeat = 1; repeat <= options.repeat; repeat++) {
          motion.push({
            repeat,
            ...(await sampleMotion(
              ol,
              scene === 'near' ? localCenter : center,
              options,
              mode,
              scene,
              webgl,
              canvas
            )),
          });
        }
      }
      if (canvas && mode === 'canvas') {
        ol.removeLayer(canvas.layer);
        canvas.layer.dispose();
        canvas.dispose();
        canvas = undefined;
      }
    }

    sector.render = originalRender;
    sector.setVisible(true);
    ol.getView().setCenter(localCenter);
    ol.getView().setResolution(scenes.near);
    ol.getView().setRotation(0);
    ol.renderSync();
    const picking = samplePicks(sector, ol, options.distribution === 'overlap');
    const legend = {
      type: 'range' as const,
      field: 'metric',
      items: [
        { min: -140, max: -95, color: '#c72e32' },
        { min: -95, max: -60, color: '#21a45d' },
      ],
    };
    const updates = [
      await measureUpdate('uniform', () => sector.setStyle({ strokeWidth: 2 })),
      await measureUpdate('legend', () => sector.setStyle({ legend })),
      await measureUpdate('filter', () => sector.setFilter({ frequencies: [2600, 1800, 900] })),
      await measureUpdate('geometry', () => sector.setGeometry({ radius: 120 })),
      await measureUpdate('clearFilter', () => sector.setFilter(null)),
    ];
    let burstSuperseded = 0;
    updates.push(
      await measureUpdate('burst', async () => {
        const results = await Promise.allSettled([
          sector.setStyle({ legend: null, fillColor: '#98651f' }),
          sector.setFilter({ frequencies: [3500, 2600, 1800] }),
          sector.setGeometry({ radius: 110 }),
        ]);
        burstSuperseded = results.filter(
          (result) => result.status === 'rejected' && result.reason?.name === 'AbortError'
        ).length;
        if (burstSuperseded !== 2 || results[2].status !== 'fulfilled') {
          throw new Error('Rapid-update benchmark did not commit the merged request.');
        }
      })
    );
    if (options.object) {
      const data: CellGeoJSON = await (await fetch(dataUrl)).json();
      updates.push(await measureUpdate('object', () => sector.setData(data)));
    }
    const beforeReattach = webgl.total();
    for (let i = 0; i < 3; i++) {
      ol.removeLayer(sector);
      ol.renderSync();
      ol.addLayer(sector);
      ol.renderSync();
    }
    const reattachDelta = gpuDelta(webgl.total(), beforeReattach);
    const lose = options.contextLoss ? gl?.getExtension('WEBGL_lose_context') : undefined;
    let contextRecoveryMs: number | null = null;
    if (gl && lose) {
      const start = performance.now();
      await once(gl.canvas, 'webglcontextlost', () => lose.loseContext());
      await new Promise((resolve) => setTimeout(resolve, 150));
      await once(gl.canvas, 'webglcontextrestored', () => lose.restoreContext());
      ol.renderSync();
      contextRecoveryMs = performance.now() - start;
    }
    const beforeDispose = webgl.total();
    ol.removeLayer(sector);
    sector.dispose();
    const afterDispose = webgl.total();
    const lifecycle = {
      reattachDelta,
      contextRecoveryMs,
      beforeDispose,
      afterDispose,
      liveWorkersAfterDispose: worker.live,
    };
    return {
      device,
      initial,
      cpuNumericBytes,
      initialResources,
      motion,
      picking,
      updates,
      burstSuperseded,
      lifecycle,
    };
  } finally {
    if (canvas) {
      map?.removeLayer(canvas.layer);
      canvas.layer.dispose();
      canvas.dispose();
    }
    if (layer) {
      map?.removeLayer(layer);
      layer.dispose();
    }
    map?.dispose();
    worker.close();
    webgl.close();
  }
}

Object.assign(window, { runSectorBenchmark, runSectorPrecisionCheck });
