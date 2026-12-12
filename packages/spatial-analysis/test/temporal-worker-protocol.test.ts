// @vitest-environment node
import { expect, it } from 'vitest';
import { vi, afterEach } from 'vitest';
import {
  isOpened,
  isResult,
  type Request,
  type Response,
} from '../src/worker/temporal-protocol.js';
import { createTemporalGridDataset } from '../src/index.js';
const input = {
  kind: 'xy',
  crs: 'm',
  points: [4, 1, 3].map((at) => ({ x: 0, y: 0, properties: { at } })),
} as const;
const options = {
  grid: { crs: 'm', cellSize: 1 },
  time: { field: 'at', format: 'epoch-ms' },
  membership: 'indices',
  metrics: [
    { id: 'a', field: 'at', operation: 'avg' },
    { id: 'b', field: 'at', operation: 'min' },
  ],
} as const;
const dataset = createTemporalGridDataset(input, options);
const stats = dataset.getStats();
const range = { start: 2, endExclusive: 5 };
afterEach(() => vi.unstubAllGlobals());
it('validates statistics, timing, request range and query local mapping', () => {
  const opened = { type: 'opened', requestId: 1, stats, indexMs: 1 };
  expect(isOpened(opened)).toBe(true);
  for (const patch of [
    { indexBytes: 0 },
    { timeExtent: null },
    { sourceCount: 4 },
    { validTimeCount: NaN },
  ]) {
    expect(isOpened({ ...opened, stats: { ...stats, ...patch } })).toBe(false);
  }
  const request = { type: 'query', requestId: 2, range } as const;
  const value = dataset.query(range);
  const response = { type: 'result', requestId: 2, value, locateMs: 1, orderMs: 1, aggregateMs: 1 };
  expect(isResult(response, request, stats, true)).toBe(true);
  for (const patch of [
    { range: { ...range, start: 0 } },
    { sourceRowIndices: new Uint32Array(1) },
    { result: {} },
  ]) {
    expect(isResult({ ...response, value: { ...value, ...patch } }, request, stats, true)).toBe(
      false
    );
  }
});
it('opens once and transfers independent output buffers for three real worker handlers', async () => {
  let send = (data: Request) => {
    void data;
  };
  const replies: Response[] = [];
  vi.stubGlobal('addEventListener', (_: string, listener: (event: { data: Request }) => void) => {
    send = (data) => listener({ data });
  });
  vi.stubGlobal('postMessage', (response: Response, settings?: { transfer: ArrayBuffer[] }) => {
    if (response.type === 'result') {
      expect(settings?.transfer.length).toBe(11);
    }
    replies.push(structuredClone(response, settings));
  });
  await import('../src/worker/temporal-grid.worker.js');
  send({ type: 'open', requestId: 1, input, options });
  expect(replies[0]).toMatchObject({ type: 'opened', stats });
  for (const requestId of [2, 3, 4]) {
    send({ type: 'query', requestId, range });
    expect(replies.at(-1)).toMatchObject({ type: 'result', value: dataset.query(range) });
  }
  send({ type: 'open', requestId: 5, input, options });
  expect(replies.at(-1)).toMatchObject({ type: 'error', error: { code: 'WORKER_FAILED' } });
});
