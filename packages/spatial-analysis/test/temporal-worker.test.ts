// @vitest-environment node
import { expect, it } from 'vitest';
import { vi, afterEach, beforeEach } from 'vitest';
import { createTemporalGridWorkerDataset as open } from '@gis-kit/spatial-analysis/worker';
import { createTemporalGridDataset } from '../src/index.js';
import type { Request } from '../src/worker/temporal-protocol.js';
const input = { kind: 'xy', crs: 'm', points: [{ x: 0, y: 0, properties: { at: 0 } }] } as const;
const options = {
  grid: { crs: 'm', cellSize: 1 },
  time: { field: 'at', format: 'epoch-ms' },
} as const;
const range = { start: 0, endExclusive: 1 };
const dataset = createTemporalGridDataset(input, options);
class Fake {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { preventDefault: () => void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn<(request: Request, transfer?: ArrayBuffer[]) => void>();
  constructor() {
    workers.push(this);
  }
  send(data: unknown) {
    this.onmessage?.({ data });
  }
  reply(requestId: number, patch = {}) {
    this.send({
      type: 'result',
      requestId,
      value: dataset.query(range),
      locateMs: 0,
      orderMs: 0,
      aggregateMs: 1,
      ...patch,
    });
  }
}
const workers: Fake[] = [];
const worker = () => workers[0];
const rejection = (promise: Promise<unknown>, code = 'ABORTED') =>
  expect(promise).rejects.toMatchObject({ code });
const business = {
  type: 'error',
  error: { code: 'INVALID_POINT', message: 'bad', details: { inputIndex: 1 } },
};
async function ready() {
  const promise = open(input, options);
  worker().send({ type: 'opened', stats: dataset.getStats(), indexMs: 1, requestId: 1 });
  return promise;
}
beforeEach(() => {
  workers.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('Worker', Fake);
});
afterEach(() => {
  const timers = vi.getTimerCount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(timers).toBe(0);
  for (const current of workers) {
    expect(current.terminate).toHaveBeenCalledTimes(1);
    expect(current.onmessage).toBeNull();
    expect(current.onerror).toBeNull();
    expect(current.onmessageerror).toBeNull();
  }
});
it('keeps one transport and drops replacements and late errors', async () => {
  const session = await ready();
  const cancelled = [1, 2, 3].map(() => rejection(session.query(range)));
  const latest = session.query(range);
  await Promise.all(cancelled);
  expect(worker().postMessage).toHaveBeenCalledTimes(2);
  worker().reply(2, business);
  expect(worker().postMessage.mock.calls.map(([r]) => r.requestId)).toEqual([1, 2, 5]);
  worker().reply(5);
  expect((await latest).result.stats.inputCount).toBe(1);
  expect(workers).toHaveLength(1);
  session.dispose();
});
it('validates before replacing and survives ordinary business errors', async () => {
  const session = await ready();
  const first = session.query(range);
  await rejection(session.query({ ...range, start: 1 }), 'INVALID_OPTIONS');
  await rejection(session.query(range, { signal: AbortSignal.abort() }));
  worker().reply(2);
  await first;
  const bad = rejection(session.query(range), 'INVALID_POINT');
  worker().reply(3, business);
  await bad;
  const next = session.query(range);
  worker().reply(4);
  await next;
  expect(worker().postMessage.mock.calls.filter(([r]) => 'input' in r)).toHaveLength(1);
  session.dispose();
});
it('times out pending only, removes listeners, retains cancelled transport', async () => {
  const session = await ready();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const first = rejection(session.query(range, { signal: controller.signal }));
  controller.abort();
  await first;
  expect(remove).toHaveBeenCalledOnce();
  const pending = rejection(session.query(range, { timeoutMs: 2 }), 'TIMEOUT');
  await vi.advanceTimersByTimeAsync(2);
  await pending;
  const abort = new AbortController();
  const next = rejection(session.query(range, { signal: abort.signal }));
  abort.abort();
  await next;
  worker().reply(2);
  expect(worker().postMessage).toHaveBeenCalledTimes(2);
  const last = session.query(range);
  worker().reply(5);
  await last;
  session.dispose();
});
it('retains active deadline after cancel and fails pending without reopening', async () => {
  const session = await ready();
  const old = rejection(session.query(range, { timeoutMs: 5 }));
  session.cancel();
  await old;
  const pending = rejection(session.query(range), 'TIMEOUT');
  await vi.advanceTimersByTimeAsync(5);
  await pending;
  await rejection(session.query(range), 'WORKER_FAILED');
  expect(session.getStats()).toEqual(dataset.getStats());
  session.dispose();
});
it('uses remaining queue budget and disposes active and pending', async () => {
  const session = await ready();
  const first = rejection(session.query(range));
  const second = rejection(session.query(range, { timeoutMs: 5 }), 'TIMEOUT');
  await first;
  await vi.advanceTimersByTimeAsync(4);
  worker().reply(2);
  await vi.advanceTimersByTimeAsync(1);
  await second;
  session.dispose();

  const promise = open(input, options);
  workers[1].send({ type: 'opened', requestId: 1, indexMs: 1, stats: dataset.getStats() });
  const another = await promise;
  const old = rejection(another.query(range));
  const last = rejection(another.query(range), 'DISPOSED');
  another.dispose();
  another.dispose();
  await Promise.all([old, last]);
  expect(() => another.getStats()).toThrow(/disposed/);
  await rejection(another.query(range), 'DISPOSED');
});
for (const fault of ['error', 'messageerror', 'id', 'range', 'mapping', 'shape']) {
  it('fails the session on ' + fault, async () => {
    const session = await ready();
    const rejected = rejection(session.query(range), 'WORKER_FAILED');
    if (fault === 'error') worker().onerror?.({ preventDefault: vi.fn() });
    if (fault === 'messageerror') worker().onmessageerror?.();
    if (fault === 'id') worker().reply(33);
    const value = dataset.query(range);
    if (fault === 'range')
      worker().reply(2, { value: { ...value, range: { start: -1, endExclusive: 1 } } });
    if (fault === 'mapping')
      worker().reply(2, { value: { ...value, sourceRowIndices: new Uint32Array(1) } });
    if (fault === 'shape') worker().reply(2, { value: {} });
    await rejected;
    await rejection(session.query(range), 'WORKER_FAILED');
  });
}
it('terminates on opening abort, malformed metadata, timeout and fetch errors', async () => {
  await rejection(open(input, options, { signal: AbortSignal.abort() }));
  await rejection(open(input, options, { transferInput: true }), 'INVALID_INPUT');
  expect(workers).toHaveLength(0);
  const controller = new AbortController();
  const first = rejection(open(input, options, { signal: controller.signal }));
  controller.abort();
  await first;
  const second = rejection(open(input, options, { timeoutMs: 10 }), 'TIMEOUT');
  await vi.advanceTimersByTimeAsync(10);
  await second;
  const third = rejection(open(input, options), 'WORKER_FAILED');
  workers[2].send({ type: 'opened', requestId: 1, stats: {} });
  await third;
  for (const code of ['FETCH_FAILED', 'PARSE_FAILED']) {
    const last = rejection(open(input, options), code);
    workers
      .at(-1)
      ?.send({ type: 'error', requestId: 1, error: { code, message: 'source', details: {} } });
    await last;
  }
});
it('rejects malformed JS abort signals before allocating or superseding', async () => {
  const broken = JSON.parse('{"signal":{"aborted":false}}');
  await rejection(open(input, options, broken), 'INVALID_OPTIONS');
  expect(workers).toHaveLength(0);
  const session = await ready();
  const running = session.query(range);
  await rejection(session.query(range, broken), 'INVALID_OPTIONS');
  expect(vi.getTimerCount()).toBe(1);
  worker().reply(2);
  await running;
  session.dispose();
});
