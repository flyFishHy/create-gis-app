import type Map from 'ol/Map.js';
import type View from 'ol/View.js';
import type { GridBounds, GridResult } from '@gis-kit/spatial-analysis';
import { buildGridEdgeFlags } from '../../../packages/ol-extensions/dist/grid/grid-edges.js';
import { PALETTE_WORDS } from '../../../packages/ol-extensions/dist/grid/grid-palette-format.js';
import { layoutGrid } from '../../../packages/ol-extensions/dist/grid/layout.js';

export const viewport = [1280, 720] as const;
export const nextFrame = () => new Promise<number>(requestAnimationFrame);

function startObserver() {
  const durations: number[] = [];
  const supported =
    typeof PerformanceObserver === 'function' &&
    PerformanceObserver.supportedEntryTypes.includes('longtask');
  const observer = supported
    ? new PerformanceObserver((entries) =>
        durations.push(...entries.getEntries().map((item) => item.duration))
      )
    : undefined;
  observer?.observe({ type: 'longtask' });
  return async () => {
    await nextFrame();
    if (!observer) return null;
    durations.push(...observer.takeRecords().map((item) => item.duration));
    observer.disconnect();
    return durations;
  };
}

export async function measure<T>(operation: () => Promise<T>) {
  await nextFrame();
  const report = startObserver();
  const start = performance.now();
  try {
    const value = await operation();
    const ms = performance.now() - start;
    return { value, ms, longTaskMs: await report() };
  } catch (error) {
    await report();
    throw error;
  }
}

export function stats(values: readonly number[]) {
  const ordered = [...values].sort((left, right) => left - right);
  const pick = (q: number) => ordered[Math.max(0, Math.ceil(ordered.length * q) - 1)] ?? null;
  return {
    samples: ordered.length,
    min: ordered[0] ?? null,
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    max: ordered.at(-1) ?? null,
  };
}

export function movement(
  scene: { map: Map; view: View },
  area: GridBounds,
  zone: number,
  near?: readonly [number, number]
) {
  scene.view.setRotation(0);
  scene.view.fit([...area], { size: [...viewport], padding: [15, 15, 15, 15] });
  const fit = scene.view.getResolution() ?? 1;
  const resolution = near ? Math.min(fit / 20, 50 / 14) : fit / [1, 4, 20][zone];
  const fitCenter =
    zone === 0
      ? [(area[0] + area[2]) / 2, (area[1] + area[3]) / 2]
      : [area[0] + (area[2] - area[0]) * 0.5, area[1] + (area[3] - area[1]) * 0.45];
  const center = near ? [...near] : fitCenter;
  scene.view.setResolution(resolution);
  scene.view.setCenter(center);
  return (index: number) => {
    const delta = index / 52;
    const range = resolution * 55;
    scene.view.setCenter([
      center[0] + Math.sin(delta) * range,
      center[1] + Math.cos(delta) * range,
    ]);
    scene.view.setResolution(resolution * (1 + Math.sin(delta) * 0.017));
    scene.view.setRotation(Math.sin(delta) * 0.12);
    scene.map.renderSync();
  };
}

export async function measureFlags(result: GridResult) {
  const layout = await layoutGrid(result);
  const samples = [];
  for (let index = -1; index < 5; index++) {
    const words = new Uint32Array(result.stats.cellCount * PALETTE_WORDS);
    const { ms, longTaskMs } = await measure(() =>
      buildGridEdgeFlags(result, layout.instances, words)
    );
    if (index >= 0) samples.push({ ms, longTaskMs });
  }
  return {
    method: 'isolated builder, uniform rule',
    samples,
    ms: stats(samples.map((sample) => sample.ms)),
  };
}
