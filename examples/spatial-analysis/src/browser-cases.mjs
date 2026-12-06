import { aggregateGrid, getGridMetricObservations } from '@gis-kit/spatial-analysis';
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';
import { matchLegendValue } from '@gis-kit/thematic';
import { fixture, grid, options } from '../../../packages/spatial-analysis/test/fixture.mjs';
import {
  summarize,
  verifyResult,
} from '../../../packages/spatial-analysis/test/benchmark-result.mjs';
import { datasetURL, execute, preparePacked } from './run.mjs';
import { legendFor } from './theme.mjs';

const failures = [];
addEventListener('unhandledrejection', (event) => failures.push(String(event.reason)));

function requireThat(actual, label) {
  if (!actual) throw new Error(label);
}

function checkTheme() {
  const metricOptions = {
    grid,
    metrics: [
      { id: 'sum', field: 'value', operation: 'sum' },
      { id: 'count', field: 'value', operation: 'count' },
    ],
  };
  const input = (values) => ({
    kind: 'xy',
    crs: grid.crs,
    points: values.map((value, row) => ({ x: row * 100, y: 0, properties: { value } })),
  });
  const result = aggregateGrid(input([-9, -4, 0, 8, null]), metricOptions);
  const observations = getGridMetricObservations(result, 'sum');
  requireThat(
    Array.isArray(observations) && observations.at(-1) === null,
    'Plain array with null is required'
  );
  for (const method of ['equal-interval', 'quantile']) {
    const { legend } = legendFor(result, 'sum', method);
    requireThat(
      legend.statistics.sampleCount === 5 && legend.statistics.nullCount === 1,
      method + ' statistics'
    );
    requireThat(legend.items.at(-1).includeMax, method + ' inclusive upper edge');
    requireThat(matchLegendValue(legend, 8).status === 'matched', method + ' upper edge matching');
    requireThat(matchLegendValue(legend, null).status === 'noData', method + ' noData matching');
    requireThat(matchLegendValue(legend, -9).status === 'matched', method + ' negative matching');
  }
  const count = legendFor(result, 'count', 'quantile');
  requireThat(
    matchLegendValue(count.legend, 0).status === 'matched',
    'Count zero must remain numeric'
  );
  const missing = legendFor(aggregateGrid(input([null, null]), metricOptions), 'sum', 'quantile');
  const constant = legendFor(aggregateGrid(input([1, 1]), metricOptions), 'sum', 'quantile');
  requireThat(
    missing.status === 'skipped' && missing.statistics.nullCount === 2,
    'All-null thematic contract'
  );
  requireThat(
    constant.status === 'generated' && constant.legend.type === 'enum',
    'Constant thematic contract'
  );
  return {
    cases: [
      'equal-interval',
      'quantile',
      'negative',
      'upper edge',
      'null',
      'count zero',
      'all missing',
      'constant',
    ],
  };
}

async function expectRejection(task, code) {
  try {
    await task;
  } catch (error) {
    requireThat(error.code === code, `Expected ${code}, got ${error.code}: ${error.message}`);
    return error.code;
  }
  throw new Error('Expected ' + code);
}

async function productionCheck() {
  const client = createGridWorkerClient();
  const { input, cellCount } = fixture(10_000, 'uniform', true);
  const expected = { size: 10_000, cellCount, membership: true };
  const settings = options(6, 'indices');
  const sync = verifyResult(aggregateGrid(input, settings), expected);
  const results = {};
  try {
    for (const mode of ['inline', 'url', 'packed-clone', 'packed-transfer']) {
      const source =
        mode === 'url'
          ? { kind: 'geojson-url', url: datasetURL(10_000, 'uniform') }
          : mode.startsWith('packed')
            ? preparePacked(input)
            : input;
      const { result, timings } = await execute(client, mode, source, settings);
      const actual = verifyResult(result, expected);
      requireThat(actual.checksum === sync.checksum, mode + ' GridResult differs from sync');
      const sourceBytes = source.x?.byteLength;
      if (mode.startsWith('packed')) {
        requireThat(
          sourceBytes === (mode === 'packed-transfer' ? 0 : expected.size * 8),
          mode + ' source ownership'
        );
      }
      requireThat(
        result.metrics[0].validCounts.buffer === result.metrics[1].validCounts.buffer,
        'Shared result count buffers must survive transport'
      );
      results[mode] = { timings, sourceBytes: sourceBytes ?? null, ...actual };
    }
    for (const [url, code] of [
      ['./missing.geojson', 'FETCH_FAILED'],
      ['./bad.geojson', 'PARSE_FAILED'],
      ['./network.geojson', 'FETCH_FAILED'],
    ]) {
      results[url] = await expectRejection(
        client.aggregate({ kind: 'geojson-url', url }, settings),
        code
      );
    }
    const recovered = await client.aggregate(input, settings);
    requireThat(
      verifyResult(recovered.result, expected).checksum === sync.checksum,
      'Failed to recover after URL error'
    );
    requireThat(failures.length === 0, 'Unexpected rejection: ' + failures.join(', '));
    return { results, theme: checkTheme(), unhandled: failures };
  } finally {
    client.dispose();
  }
}

let cancellation;
function beginCancellation() {
  const NativeWorker = Worker;
  const telemetry = { started: 0, terminated: 0 };
  // Wrap the real methods for observation; Chrome still runs the emitted Worker chunk.
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      telemetry.started++;
    }
    terminate() {
      telemetry.terminated++;
      super.terminate();
    }
  };
  const client = createGridWorkerClient();
  const settings = options(6);
  const task = expectRejection(
    client.aggregate({ kind: 'geojson-url', url: './held.geojson?size=500000' }, settings),
    'ABORTED'
  );
  cancellation = { client, task, telemetry, NativeWorker, settings };
}

async function finishCancellation() {
  const { client, task, telemetry, NativeWorker, settings } = cancellation;
  try {
    const started = performance.now();
    client.cancel();
    const code = await task;
    const cancelMs = performance.now() - started;
    requireThat(
      telemetry.started === 1 && telemetry.terminated === 1,
      'Actual Worker must terminate on cancel'
    );
    const recovery = await client.aggregate(fixture(10_000, 'unique', true).input, settings);
    requireThat(
      recovery.result.stats.cellCount === 10_000,
      'Cancellation recovery did not return new data'
    );
    requireThat(failures.length === 0, 'Unexpected rejection after cancel');
    return { code, cancelMs, recovered: recovery.result.stats, ...telemetry, unhandled: failures };
  } finally {
    client.dispose();
    window.Worker = NativeWorker;
  }
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
function trackMainThread() {
  const tasks = [];
  const gaps = [];
  const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver((list) => tasks.push(...list.getEntries()))
    : undefined;
  observer?.observe({ type: 'longtask' });
  let prior = performance.now();
  let handle;
  function sample(now) {
    gaps.push(Math.max(0, now - prior));
    prior = now;
    handle = requestAnimationFrame(sample);
  }
  handle = requestAnimationFrame(sample);
  return () => {
    cancelAnimationFrame(handle);
    tasks.push(...(observer?.takeRecords() ?? []));
    observer?.disconnect();
    const durations = tasks.map(({ duration }) => duration);
    return {
      longTaskCount: observer ? tasks.length : null,
      maxLongTaskMs: observer ? Math.max(0, ...durations) : null,
      totalLongTaskMs: observer ? durations.reduce((sum, value) => sum + value, 0) : null,
      rafGapP95Ms: gaps.length ? summarize(gaps).p95 : null,
    };
  };
}

async function measure(client, mode, source, settings) {
  await frame();
  const stop = trackMainThread();
  try {
    const observed = await execute(client, mode, source, settings);
    await frame();
    await frame();
    return { ...observed, mainThread: stop() };
  } catch (error) {
    stop();
    throw error;
  }
}

async function browserBenchmark({ size, distribution, mode, repeat, expectedCellCount }) {
  const start = performance.now();
  const generated = mode === 'url' ? undefined : fixture(size, distribution, true);
  const input = generated?.input;
  const cellCount = generated?.cellCount ?? expectedCellCount;
  const packed = mode.startsWith('packed') ? preparePacked(input) : undefined;
  const fixtureBuildMs = performance.now() - start;
  const expected = { size, cellCount, membership: false };
  const client = createGridWorkerClient();
  const settings = options(6);
  const samples = [];
  let checked;
  try {
    for (let index = -1; index < repeat; index++) {
      const startPreparation = performance.now();
      let source = packed ?? input;
      if (mode === 'packed-transfer') source = structuredClone(packed);
      if (mode === 'url') source = { kind: 'geojson-url', url: datasetURL(size, distribution) };
      const preparationMs = performance.now() - startPreparation;
      const { result, timings, mainThread } = await measure(client, mode, source, settings);
      let actual;
      try {
        actual = verifyResult(result, expected);
      } catch (error) {
        throw new Error(`Sample ${index} in ${mode}: ${error.message}`, { cause: error });
      }
      requireThat(!checked || actual.checksum === checked.checksum, mode + ' checksum changed');
      checked = actual;
      if (packed)
        requireThat(
          source.x.byteLength === (mode === 'packed-transfer' ? 0 : size * 8),
          mode + ' ownership failed'
        );
      if (index >= 0) samples.push({ ...timings, ...mainThread, preparationMs });
    }
  } finally {
    client.dispose();
  }
  const timing = Object.fromEntries(
    Object.keys(samples[0]).map((name) => [
      name,
      samples[0][name] === null ? null : summarize(samples.map((sample) => sample[name])),
    ])
  );
  return {
    size,
    distribution,
    mode,
    fixtureBuildMs,
    repeat,
    warmups: 1,
    metrics: 6,
    fields: 4,
    samples,
    timing,
    ...checked,
    visibility: document.visibilityState,
    browserMemory: performance.memory
      ? {
          kind: 'non-peak Chromium JS heap snapshot; excludes Worker and native allocations',
          usedJsHeapBytes: performance.memory.usedJSHeapSize,
        }
      : null,
  };
}

async function idleBaseline() {
  const stop = trackMainThread();
  for (let count = 0; count < 60; count++) await frame();
  return stop();
}

Object.assign(window, {
  productionCheck,
  beginCancellation,
  finishCancellation,
  browserBenchmark,
  idleBaseline,
});
