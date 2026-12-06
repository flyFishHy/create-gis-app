// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { GridUpdateQueue } from '../src/grid/grid-update.js';

function barrier() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('cancels a data operation when a newer data operation starts and preserves the new slot', async () => {
  const queue = new GridUpdateQueue();
  const first = barrier();
  const older = queue
    .run('data', undefined, async (signal) => {
      await first.promise;
      signal.throwIfAborted();
      return 1;
    })
    .catch((error) => error);
  const next = barrier();
  const newer = queue.run('data', undefined, async () => {
    await next.promise;
    return 2;
  });
  first.resolve();
  expect(await older).toMatchObject({ code: 'ABORTED' });
  expect(queue.busy).toBe(true);
  await expect(queue.run('style', undefined, async () => 0)).rejects.toMatchObject({
    code: 'GRID_BUSY',
  });
  next.resolve();
  await expect(newer).resolves.toBe(2);
  expect(queue.busy).toBe(false);
});

it('bridges a caller deadline and allows reuse', async () => {
  const queue = new GridUpdateQueue();
  vi.useFakeTimers();
  try {
    const deadline = new AbortController();
    setTimeout(() => deadline.abort(new DOMException('Caller deadline', 'TimeoutError')), 10);
    const result = queue
      .run('data', deadline.signal, async (signal) => {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        );
        signal.throwIfAborted();
      })
      .catch((error) => error);
    await vi.advanceTimersByTimeAsync(11);
    expect(await result).toMatchObject({ name: 'TimeoutError' });
    await expect(queue.run('data', undefined, async () => 10)).resolves.toBe(10);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
