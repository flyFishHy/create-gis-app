import assert from 'node:assert/strict';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import { generate, geographic, config, epoch, hour } from '../src/temporal-fixture.ts';
import { gpuTimer } from '../../sector-webgl/src/benchmark/probe.ts';

function checksum({ result, sourceRowIndices }) {
  const seen = new Set();
  let hash = 2166136261,
    bytes = 0;
  function add(column) {
    if (seen.has(column.buffer)) return;
    seen.add(column.buffer);
    bytes += column.byteLength;
    for (const value of new Uint8Array(column.buffer)) hash = Math.imul(hash ^ value, 16777619);
  }
  add(result.ix);
  add(result.iy);
  add(result.pointCounts);
  add(result.membership.indices);
  add(result.membership.offsets);
  add(sourceRowIndices);
  for (const metric of result.metrics) {
    add(metric.values);
    add(metric.validCounts);
    add(metric.invalidCounts);
    add(metric.missingCounts);
  }
  return { hash: hash >>> 0, bytes, ...result.stats };
}
function oracle(input, { start, endExclusive }) {
  const rows = [];
  input.fields.measuredAt.values.forEach((at, i) => {
    if (Number.isInteger(at) && at >= start && at < endExclusive) rows.push(i);
  });
  const copy = (values) => Float64Array.from(rows, (i) => values[i]);
  const fields = {};
  for (const [key, column] of Object.entries(input.fields))
    fields[key] = { values: copy(column.values) };
  const result = aggregateGrid({ ...input, x: copy(input.x), y: copy(input.y), fields }, config);
  return checksum({ result, sourceRowIndices: new Uint32Array(rows) });
}
function observe() {
  const long = [];
  const observer = new globalThis.PerformanceObserver((list) => {
    long.push(...list.getEntries().map((e) => e.duration));
  });
  observer.observe({ type: 'longtask' });
  return () => {
    long.push(...observer.takeRecords().map((e) => e.duration));
    observer.disconnect();
    return {
      longCount: long.length,
      longMax: Math.max(0, ...long),
      longSum: long.reduce((sum, v) => sum + v, 0),
    };
  };
}
async function measure(range, hash, startObserver) {
  const { temporal: t, probe, requestAnimationFrame: raf } = globalThis;
  const frame = () => new Promise((done) => raf.call(globalThis, done));
  await frame();
  let previous = performance.now(),
    active = true;
  const gaps = [];
  function collect(time) {
    gaps.push(time - previous);
    previous = time;
    if (active) globalThis.requestAnimationFrame(collect);
  }
  globalThis.requestAnimationFrame(collect);
  probe.resetPeak();
  const stop = startObserver();
  const start = performance.now();
  if (!(await t.query(range)))
    throw Error(globalThis.document.getElementById('status').textContent);
  const commitMs = performance.now() - start;
  await frame();
  active = false;
  await frame();
  const visibleMs = performance.now() - start;
  const tasks = stop();
  const value = t.snapshot();
  const diag = t.grid.getDiagnostics();
  const { load, ...draw } = diag;
  return {
    commitMs,
    visibleMs,
    ...value.timings,
    ...load,
    ...draw,
    ...tasks,
    gaps,
    activeBytes: probe.total().bufferBytes,
    peakBytes: probe.peakBytes,
    check: hash(value),
  };
}

async function steady(timer) {
  const { temporal: t, testGL: gl } = globalThis;
  const gpu = timer(gl);
  let previous;
  const frames = [];
  for (let i = -30; i < 120; i++) {
    const time = await new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
    gpu.poll();
    if (i >= 0) gpu.begin(i);
    t.map.renderSync();
    gpu.end();
    if (i >= 0) frames.push(time - previous);
    previous = time;
  }
  gpu.poll();
  gpu.close();
  return { frames, gpu: gpu.supported ? gpu.times : null, dropped: gpu.dropped };
}
async function openCase(settings, geo, startObserver) {
  const { n, time, space, mode, dpr } = settings;
  const { temporal: t } = globalThis;
  t.map.setPixelRatio(dpr);
  let input;
  if (mode === 'url') input = { kind: 'geojson-url', url: './series.json' };
  else {
    input = t.generate(n, time, space);
    if (mode === 'inline') input = { kind: 'geojson', data: geo(input) };
  }
  const stop = startObserver();
  await t.load(input, mode === 'transfer');
  const stats = t.session()?.getStats();
  if (stats?.sourceCount !== n)
    throw Error(globalThis.document.getElementById('status').textContent);
  const view = t.map.getView();
  view.setCenter([-11687000, 4828000]);
  view.setResolution(160);
  t.map.renderSync();
  await new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
  return {
    stats,
    open: t.session().openTimings,
    openTasks: stop(),
    view: t.map.getSize(),
    style: t.grid.getBaseStyle(),
  };
}

export function urlData(n) {
  const data = geographic(generate(n, 'uniform', 'clustered'));
  for (const { properties } of data.features) {
    const at = properties.measuredAt;
    if (Number.isSafeInteger(at)) properties.measuredAt = new Date(at).toISOString();
    else if (Number.isFinite(at)) properties.measuredAt = 'bad';
  }
  return JSON.stringify(data);
}
async function runCase(ctx, settings) {
  const { log, evaluate } = ctx;
  const { n, time, space, dpr, mode } = settings;
  const source = generate(n, time, space);
  if (mode === 'url') ctx.serve(urlData(n));
  const opened = await evaluate(
    'return (' + openCase + ')(' + JSON.stringify(settings) + ',' + geographic + ',' + observe + ')'
  );
  ctx.serve(null);
  log({ settings, ...opened });
  const durations = dpr === 1 ? [0.25, 1, 24, 0] : [1, 24];
  for (const hours of durations) {
    const range = { start: hours ? epoch : epoch - hour, endExclusive: epoch + hours * hour };
    const expected = oracle(source, range);
    const samples = [];
    for (let round = 0; round < 6; round++) {
      const result = await evaluate(
        'return (' + measure + ')(' + JSON.stringify(range) + ',' + checksum + ',' + observe + ')'
      );
      assert.deepEqual(result.check, expected);
      assert.equal(result.geometryBytes, expected.cellCount * 32);
      assert.equal(result.paletteBytes, expected.cellCount * 12);
      if (expected.cellCount) assert.ok(result.drawCalls > 0);
      samples.push(result);
    }
    log({ settings, hours, expected, cold: samples.shift(), samples });
    if (steadyCase(settings, hours)) {
      log({ settings, hours, steady: await evaluate('return (' + steady + ')(' + gpuTimer + ')') });
    }
  }
}
export async function matrix(context) {
  for (const n of [10000, 100000, 500000]) {
    await transfers(context, n);
    if (n === 100000) continue;
    for (const mode of ['clone', 'inline', 'url']) {
      await runCase(context, { n, time: 'uniform', space: 'clustered', dpr: 1, mode });
    }
  }
}
function steadyCase({ n, space, mode, time }, hours) {
  return (
    n === 500000 &&
    space === 'unique' &&
    mode === 'transfer' &&
    time === 'uniform' &&
    [1, 24].includes(hours)
  );
}
async function transfers(context, n) {
  for (const time of ['uniform', 'skewed']) {
    for (const space of ['clustered', 'unique']) {
      for (const dpr of n === 500000 ? [1, 2] : [1]) {
        await runCase(context, { n, time, space, dpr, mode: 'transfer' });
      }
    }
  }
}
