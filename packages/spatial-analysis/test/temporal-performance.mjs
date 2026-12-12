import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { aggregateGrid } from '../dist/index.js';
import { TemporalDataset } from '../dist/temporal/dataset.js';
import { grid, sizes, distributions, options, seed } from './fixture.mjs';

const now = () => performance.now();
const config = { ...options(4, 'indices'), time: { field: 'at', format: 'epoch-ms' } };
const hour = 3600000;
const log = (record) => process.stdout.write(JSON.stringify(record) + '\n');

function generator(offset = 0) {
  let state = seed + offset;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * bound) / 4294967296);
  };
}
function inputs(n, space, time) {
  const random = generator(137),
    clock = generator();
  const x = new Float64Array(n),
    y = new Float64Array(n);
  const at = new Float64Array(n),
    rsrp = new Float64Array(n),
    sinr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let cell = i;
    if (space === 'uniform') cell = random(500000);
    if (space === 'clustered') cell = (i % 32) * 10000 + random(100);
    if (space === 'wide-sparse') cell = i * 137;
    x[i] = i % 997 === 0 ? NaN : (cell % 1000) * 100 + 50;
    y[i] = Math.floor(cell / 1000) * 100 + 50;
    at[i] = timestamp(time, clock, i);
    rsrp[i] = i % 17 === 0 ? NaN : (i % 61) - 130;
    sinr[i] = (i % 32) - 6;
  }
  return {
    kind: 'packed-xy',
    crs: grid.crs,
    x,
    y,
    fields: { at: { values: at }, rsrp: { values: rsrp }, sinr: { values: sinr } },
  };
}
function timestamp(time, random, i) {
  if (time === 'all-same') return 0;
  if (i % 991 === 0) return NaN;
  if (i % 983 === 0) return 0.5;
  if (time === 'skewed' && i % 5) return random(hour);
  if (time === 'sparse-days') return (i % 30) * 24 * hour + random(hour);
  if (time === 'week') return (i % 7) * 24 * hour + random(hour);
  return random(24 * hour);
}
function reference(input, range) {
  const selected = [];
  const times = input.fields.at.values;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (
      Number.isSafeInteger(t) &&
      Math.abs(t) <= 8640000000000000 &&
      t >= range.start &&
      t < range.endExclusive
    )
      selected.push(i);
  }
  const sourceRowIndices = Uint32Array.from(selected);
  function copy(column) {
    const out = new Float64Array(selected.length);
    for (let i = 0; i < out.length; i++) out[i] = column[selected[i]];
    return out;
  }
  const fields = {};
  for (const [key, { values }] of Object.entries(input.fields))
    fields[key] = { values: copy(values) };
  const result = aggregateGrid({ ...input, x: copy(input.x), y: copy(input.y), fields }, config);
  return { range, result, sourceRowIndices };
}
function digest(data) {
  const buffers = new Set();
  const hash = createHash('sha256');
  const metadata = JSON.stringify(data, (_, value) => {
    if (!ArrayBuffer.isView(value)) return value;
    buffers.add(value.buffer);
    hash.update(value);
    return [value.constructor.name, value.length];
  });
  return {
    checksum: hash.update(metadata).digest('hex'),
    bytes: [...buffers].reduce((sum, b) => sum + b.byteLength, 0),
  };
}
function sample(input, dataset, range) {
  const start = now();
  const expected = reference(input, range);
  const split = now();
  const { value, locateMs, orderMs, aggregateMs } = dataset.measure(range, now);
  const end = now();
  const check = digest(value);
  assert.deepEqual(check, digest(expected));
  return {
    scanMs: split - start,
    queryMs: end - split,
    locateMs,
    orderMs,
    aggregateMs,
    ...check,
    ...value.result.stats,
  };
}
function run(n, space, time) {
  const input = inputs(n, space, time);
  const start = now();
  const dataset = new TemporalDataset(input, config);
  const openMs = now() - start;
  const stats = dataset.getStats();
  assert.equal(stats.indexBytes, stats.validTimeCount * 12);
  const windows = [
    [0, 0.25],
    [0, 1],
    [0, 6],
    [0, 24],
    [-1, 0],
  ];
  if (time === 'week' || time === 'sparse-days') windows.push([23, 26], [0, 720]);
  for (const [from, to] of windows) {
    const range = { start: from * hour, endExclusive: to * hour };
    const samples = Array.from({ length: 6 }, () => sample(input, dataset, range));
    assert.ok(samples.every((s) => s.checksum === samples[0].checksum));
    log({
      n,
      space,
      time,
      from,
      to,
      openMs,
      ...stats,
      peakIndex: 12 * n + stats.indexBytes,
      cold: samples[0],
      samples: samples.slice(1),
    });
  }
  dataset.dispose();
}
log({
  cpu: os.cpus()[0].model,
  os: os.version(),
  node: process.version,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  seed,
  spaceSeed: seed + 137,
  config,
});
for (const size of sizes) {
  for (const time of ['uniform', 'skewed']) {
    for (const space of distributions) run(size, space, time);
  }
}
run(100000, 'unique', 'week');
run(500000, 'unique', 'all-same');
run(500000, 'wide-sparse', 'sparse-days');
