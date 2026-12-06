// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aggregateGrid } from '../src/index.js';
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';
import type { AggregateRequest } from '../src/worker/protocol.js';
import { resultBuffers } from '../src/worker/transfer.js';
import { grid, metrics, points } from './oracle.js';

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn<(request: AggregateRequest, transfer: ArrayBuffer[]) => void>();
  terminate = vi.fn();

  constructor() {
    MockWorker.instances.push(this);
  }

  resolve() {
    const [request] = this.postMessage.mock.calls[0];
    if (request.input.kind === 'geojson-url') throw new Error('Mock expects inline input');
    this.onmessage?.({
      data: {
        requestId: request.requestId,
        type: 'result',
        computeMs: 1,
        result: aggregateGrid(request.input, request.options),
      },
    });
  }
}

const input = { kind: 'xy', crs: grid.crs, points } as const;
const options = { grid, metrics, membership: 'indices' } as const;
const current = () => MockWorker.instances[MockWorker.instances.length - 1];

beforeEach(() => {
  MockWorker.instances = [];
  vi.stubGlobal('Worker', MockWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('settles once, releases timer and abort listener, and preserves shared output buffers', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const client = createGridWorkerClient();
  const task = client.aggregate(input, options, { signal: controller.signal });
  const worker = current();
  worker.resolve();
  const { result, timings } = await task;
  expect(result).toEqual(aggregateGrid(input, options));
  expect(timings.computeMs).toBe(1);
  expect(resultBuffers(result)).toHaveLength(20);
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(worker.onmessage).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  client.dispose();
});

it('rejects stale replacement, ignores late handlers and preserves work on preflight failure', async () => {
  const client = createGridWorkerClient();
  const old = client.aggregate(input, options);
  const staleWorker = current();
  const sticky = staleWorker.onmessage;
  await expect(
    client.aggregate(input, { ...options, grid: { ...grid, cellSize: 0 } })
  ).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
  expect(staleWorker.terminate).not.toHaveBeenCalled();
  const replacement = client.aggregate(input, options);
  await expect(old).rejects.toMatchObject({ code: 'ABORTED' });
  sticky?.({ data: { type: 'error', requestId: 1 } });
  current().resolve();
  expect((await replacement).result.stats.acceptedCount).toBe(6);
  expect(staleWorker.terminate).toHaveBeenCalledTimes(1);
});

it('supports pre-abort, active abort, explicit cancel, timeout, and disposal', async () => {
  vi.useFakeTimers();
  const client = createGridWorkerClient();
  const controller = new AbortController();
  const active = client.aggregate(input, options, { signal: controller.signal });
  controller.abort();
  await expect(active).rejects.toMatchObject({ code: 'ABORTED' });
  await expect(
    client.aggregate(input, options, { signal: controller.signal })
  ).rejects.toMatchObject({ code: 'ABORTED' });
  expect(MockWorker.instances).toHaveLength(1);
  const timed = client.aggregate(input, options, { timeoutMs: 5 });
  const rejected = expect(timed).rejects.toMatchObject({ code: 'TIMEOUT' });
  await vi.advanceTimersByTimeAsync(5);
  await rejected;
  const cancelled = client.aggregate(input, options);
  client.cancel();
  client.cancel();
  await expect(cancelled).rejects.toMatchObject({ code: 'ABORTED' });
  const disposed = client.aggregate(input, options);
  client.dispose();
  client.dispose();
  await expect(disposed).rejects.toMatchObject({ code: 'ABORTED' });
  await expect(client.aggregate(input, options)).rejects.toMatchObject({ code: 'DISPOSED' });
  for (const worker of MockWorker.instances) expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it.each(['post', 'error', 'messageerror', 'invalidResponse', 'wrongId'])(
  'settles %s failures and recovers',
  async (failure) => {
    const client = createGridWorkerClient();
    if (failure === 'post') {
      vi.stubGlobal(
        'Worker',
        class extends MockWorker {
          constructor() {
            super();
            this.postMessage.mockImplementation(() => {
              throw new Error('DataCloneError');
            });
          }
        }
      );
    }
    const task = client.aggregate(input, options);
    const worker = current();
    if (failure === 'error') worker.onerror?.({ preventDefault: () => undefined });
    if (failure === 'messageerror') worker.onmessageerror?.();
    if (failure === 'invalidResponse')
      worker.onmessage?.({ data: { type: 'result', requestId: 1, computeMs: 0 } });
    if (failure === 'wrongId') worker.onmessage?.({ data: { type: 'result', requestId: 99 } });
    await expect(task).rejects.toMatchObject({ code: 'WORKER_FAILED' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    vi.stubGlobal('Worker', MockWorker);
    const recovered = client.aggregate(input, options);
    current().resolve();
    expect((await recovered).result.stats.cellCount).toBe(3);
  }
);

it('handles constructor failure and rejects explicitly in Node without Worker', async () => {
  const client = createGridWorkerClient();
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('Worker denied');
      }
    }
  );
  await expect(client.aggregate(input, options)).rejects.toMatchObject({ code: 'WORKER_FAILED' });
  vi.stubGlobal('Worker', undefined);
  await expect(client.aggregate(input, options)).rejects.toMatchObject({
    code: 'WORKER_UNAVAILABLE',
  });
});

it.each(['grid', 'stats', 'bounds', 'metrics', 'sparseMetrics', 'duplicateMetrics'] as const)(
  'rejects malformed %s metadata and recovers',
  async (name) => {
    const client = createGridWorkerClient();
    const task = client.aggregate(input, options);
    const worker = current();
    const valid = aggregateGrid(input, options);
    const malformed = {
      grid: { grid: {} },
      stats: { stats: { cellCount: valid.stats.cellCount } },
      bounds: { bounds: undefined },
      metrics: { metrics: valid.metrics.map((column) => ({ ...column, metric: {} })) },
      sparseMetrics: { metrics: new Array(1) },
      duplicateMetrics: { metrics: [valid.metrics[0], valid.metrics[0]] },
    };
    worker.onmessage?.({
      data: {
        type: 'result',
        requestId: 1,
        computeMs: 0,
        result: { ...valid, ...malformed[name] },
      },
    });
    await expect(task).rejects.toMatchObject({ code: 'WORKER_FAILED' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    const next = client.aggregate(input, options);
    current().resolve();
    expect((await next).result).toEqual(valid);
  }
);

it('deduplicates complete input buffers and rejects slices, SharedArrayBuffer and detached buffers', async () => {
  const session = createGridWorkerClient();
  const x = Float64Array.of(1);
  const packed = {
    kind: 'packed-xy',
    crs: grid.crs,
    x,
    y: x,
    fields: { rsrp: { values: x } },
  } as const;
  const cloned = session.aggregate(packed, options);
  expect(current().postMessage.mock.calls[0][1]).toEqual([]);
  current().resolve();
  await cloned;
  const eligible = session.aggregate(packed, options, { transferInput: true });
  expect(current().postMessage.mock.calls[0][1]).toEqual([x.buffer]);
  current().resolve();
  await eligible;
  const slice = Float64Array.of(0, 1).subarray(1);
  await expect(
    session.aggregate({ ...packed, x: slice }, options, { transferInput: true })
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const shared = new Float64Array(new SharedArrayBuffer(8));
  await expect(
    session.aggregate({ ...packed, x: shared }, options, { transferInput: true })
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  structuredClone(x, { transfer: [x.buffer] });
  await expect(session.aggregate(packed, options, { transferInput: true })).rejects.toMatchObject({
    code: 'INVALID_INPUT',
  });
  const empty = new Float64Array(0);
  const validEmpty = session.aggregate({ ...packed, x: empty, y: empty, fields: {} }, options, {
    transferInput: true,
  });
  current().resolve();
  expect((await validEmpty).result.stats.cellCount).toBe(0);
});
