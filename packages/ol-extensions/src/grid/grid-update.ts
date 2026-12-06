import { SpatialAnalysisError } from '@gis-kit/spatial-analysis';
import { GridRenderError } from './types.js';

type UpdateKind = 'data' | 'style';
interface Update {
  readonly kind: UpdateKind;
  readonly controller: AbortController;
}

export class GridUpdateQueue {
  #pending?: Update;
  #disposed = false;

  get busy(): boolean {
    return this.#pending !== undefined;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  assertActive(): void {
    if (this.#disposed) {
      throw new GridRenderError('GRID_DISPOSED', 'Grid layer has been disposed');
    }
  }

  assertIdle(): void {
    this.assertActive();
    if (this.busy) {
      throw new GridRenderError('GRID_BUSY', 'Wait for the pending grid operation');
    }
  }

  async run<T>(
    kind: UpdateKind,
    signal: AbortSignal | undefined,
    work: (active: AbortSignal) => Promise<T>
  ): Promise<T> {
    this.assertActive();
    signal?.throwIfAborted();
    if (this.#pending && this.#pending.kind !== kind) {
      throw new GridRenderError('GRID_BUSY', 'A different grid operation is pending');
    }
    this.cancel();
    const job = { kind, controller: new AbortController() };
    this.#pending = job;
    const active = job.controller.signal;
    const abort = () => job.controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      return await work(active);
    } catch (error) {
      active.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (this.#pending === job) {
        this.#pending = undefined;
      }
    }
  }

  cancel(
    reason: unknown = new SpatialAnalysisError('ABORTED', 'Grid operation was cancelled')
  ): void {
    this.#pending?.controller.abort(reason);
    this.#pending = undefined;
  }

  dispose(): void {
    this.#disposed = true;
    this.cancel(new GridRenderError('GRID_DISPOSED', 'Grid layer has been disposed'));
  }
}
