import { SpatialAnalysisError } from '../errors.js';
import { validateInput, validatePacked } from '../grid/input-reader.js';
import { compileGridPlan } from '../grid/metric-plan.js';
import type { GridPlan } from '../grid/metric-plan.js';
import type { GridAggregateOptions } from '../types.js';
import { isResponse } from './protocol.js';
import type { AggregateRequest } from './protocol.js';
import { inputBuffers } from './transfer.js';
import type {
  GridWorkerClient,
  GridWorkerInput,
  GridWorkerResponse,
  GridWorkerRunOptions,
} from './types.js';

const DEFAULT_TIMEOUT = 120_000;

function abortError(): SpatialAnalysisError {
  return new SpatialAnalysisError('ABORTED', 'Grid Worker task was cancelled');
}

function resolveURL(raw: string): string {
  let url: URL;
  try {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new Error('Missing URL');
    }
    url = new URL(raw, typeof document === 'undefined' ? undefined : document.baseURI);
  } catch {
    throw new SpatialAnalysisError('INVALID_INPUT', 'A valid GeoJSON URL is required');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new SpatialAnalysisError(
      'INVALID_INPUT',
      'GeoJSON URL must use HTTP or HTTPS without credentials'
    );
  }
  return url.href;
}

export function validateRun(run: GridWorkerRunOptions) {
  const { signal, timeoutMs = DEFAULT_TIMEOUT, transferInput = false } = run;
  if (signal?.aborted) {
    throw abortError();
  }
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > 0x7fff_ffff ||
    typeof transferInput !== 'boolean'
  ) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Invalid Worker timeout or transfer option');
  }
  return { timeoutMs, signal, transferInput };
}

export function prepareInput(input: GridWorkerInput, plan: GridPlan, transferInput: boolean) {
  if (transferInput && input?.kind !== 'packed-xy') {
    throw new SpatialAnalysisError(
      'INVALID_INPUT',
      'Only packed XY input supports ownership transfer'
    );
  }
  if (input?.kind === 'geojson-url') {
    if (plan.grid.crs !== 'EPSG:3857') {
      throw new SpatialAnalysisError(
        'UNSUPPORTED_CRS',
        'GeoJSON URL input requires an EPSG:3857 grid'
      );
    }
    return {
      input: { kind: 'geojson-url' as const, url: resolveURL(input.url) },
      transfer: [],
    };
  }
  validateInput(input, plan.grid.crs, plan.maxPoints);
  if (input.kind === 'packed-xy') {
    validatePacked(input, false);
    return { input, transfer: transferInput ? inputBuffers(input) : [] };
  }
  return { input, transfer: [] };
}

function prepare(input: GridWorkerInput, options: GridAggregateOptions, run: GridWorkerRunOptions) {
  const { timeoutMs, signal, transferInput } = validateRun(run);
  return { ...prepareInput(input, compileGridPlan(options), transferInput), timeoutMs, signal };
}

type Outcome = GridWorkerResponse | SpatialAnalysisError;

export function terminate(worker: Worker | undefined): void {
  if (!worker) {
    return;
  }
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  worker.terminate();
}

function listen(
  worker: Worker,
  requestId: number,
  timing: { started: number; postMessageMs: number },
  settle: (outcome: Outcome) => void
): void {
  worker.onmessage = (event: MessageEvent<unknown>) =>
    settle(receive(event.data, requestId, timing.started, timing.postMessageMs));
  worker.onerror = (event) => {
    event.preventDefault();
    settle(new SpatialAnalysisError('WORKER_FAILED', 'Grid Worker execution failed'));
  };
  worker.onmessageerror = () =>
    settle(new SpatialAnalysisError('WORKER_FAILED', 'Grid Worker message could not be decoded'));
}

function launch(request: AggregateRequest, prepared: ReturnType<typeof prepare>, started: number) {
  let cancel = () => {};
  const response = new Promise<GridWorkerResponse>((resolve, reject) => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const timing = { started, postMessageMs: 0 };
    const abort = () => settle(abortError());

    function settle(outcome: Outcome): void {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      prepared.signal?.removeEventListener('abort', abort);
      terminate(worker);
      worker = undefined;
      if (outcome instanceof SpatialAnalysisError) {
        reject(outcome);
      } else {
        resolve(outcome);
      }
    }

    cancel = abort;
    try {
      worker = new Worker(new URL('./grid.worker.js', import.meta.url), { type: 'module' });
      listen(worker, request.requestId, timing, settle);
      prepared.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(
        () => settle(new SpatialAnalysisError('TIMEOUT', 'Grid Worker task timed out')),
        prepared.timeoutMs
      );
      const beforePost = performance.now();
      worker.postMessage(request, prepared.transfer);
      timing.postMessageMs = performance.now() - beforePost;
    } catch {
      settle(
        new SpatialAnalysisError('WORKER_FAILED', 'Grid Worker could not start or accept its input')
      );
    }
  });
  return { response, cancel };
}

function receive(data: unknown, id: number, started: number, postMessageMs: number): Outcome {
  if (!isResponse(data, id)) {
    return new SpatialAnalysisError('WORKER_FAILED', 'Grid Worker returned an invalid response');
  }
  if (data.type === 'error') {
    return new SpatialAnalysisError(data.error.code, data.error.message, data.error.details);
  }
  const { result, computeMs, fetchAndParseMs } = data;
  return {
    result,
    timings: {
      totalMs: performance.now() - started,
      postMessageMs,
      computeMs,
      ...(fetchAndParseMs === undefined ? {} : { fetchAndParseMs }),
    },
  };
}

export function createGridWorkerClient(): GridWorkerClient {
  let pending: ReturnType<typeof launch> | undefined;
  let disposed = false;
  let requestId = 0;
  return {
    async aggregate(input, options, runOptions = {}) {
      const started = performance.now();
      if (disposed) {
        throw new SpatialAnalysisError('DISPOSED', 'Grid Worker client is disposed');
      }
      if (typeof Worker !== 'function') {
        throw new SpatialAnalysisError('WORKER_UNAVAILABLE', 'Browser Workers are unavailable');
      }
      const prepared = prepare(input, options, runOptions);
      pending?.cancel();
      const id = ++requestId;
      pending = launch(
        { type: 'aggregate', requestId: id, input: prepared.input, options },
        prepared,
        started
      );
      const current = pending;
      try {
        return await current.response;
      } finally {
        if (pending === current) {
          pending = undefined;
        }
      }
    },
    cancel() {
      pending?.cancel();
    },
    dispose() {
      disposed = true;
      pending?.cancel();
    },
  };
}
