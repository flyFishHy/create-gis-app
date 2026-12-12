import { SpatialAnalysisError } from '../errors.js';
import { compileGridPlan } from '../grid/metric-plan.js';
import { checkedRange } from '../temporal/time.js';
import type { TemporalDatasetStats, TemporalGridOptions, TimeRange } from '../temporal/types.js';
import { prepareInput, terminate, validateRun } from './client.js';
import type { SpatialErrorDTO } from './protocol.js';
import { isOpened, isResult, type Request } from './temporal-protocol.js';
import type {
  TemporalGridWorkerDataset,
  TemporalWorkerOpenOptions,
  TemporalWorkerOpenTimings,
  TemporalWorkerQueryOptions,
  TemporalWorkerQueryResponse,
} from './temporal-types.js';
import type { GridWorkerInput } from './types.js';

const now = () => performance.now();
const failed = () =>
  new SpatialAnalysisError('WORKER_FAILED', 'Temporal Worker failed. Open a new dataset.');
const timeout = () => new SpatialAnalysisError('TIMEOUT', 'Temporal Worker deadline expired');
const disposed = () => new SpatialAnalysisError('DISPOSED', 'Temporal Worker disposed');
const aborted = () => new SpatialAnalysisError('ABORTED', 'Temporal request cancelled');
const restore = ({ code, message, details }: SpatialErrorDTO) =>
  new SpatialAnalysisError(code, message, details);

function checkedSignal(signal: AbortSignal | undefined) {
  if (signal === undefined) {
    return undefined;
  }
  // Check the native brand across realms before allocating a worker or timer.
  try {
    if (
      typeof signal.addEventListener === 'function' &&
      typeof signal.removeEventListener === 'function' &&
      typeof Reflect.get(AbortSignal.prototype, 'aborted', signal) === 'boolean'
    ) {
      return signal;
    }
  } catch {
    // Invalid receivers throw in the platform getter.
  }
  throw new SpatialAnalysisError('INVALID_OPTIONS', 'Expected an AbortSignal', { path: 'signal' });
}

interface Job {
  request: Extract<Request, { type: 'query' }>;
  start: number;
  deadline: number;
  queueMs: number;
  timer: ReturnType<typeof setTimeout>;
  settle?: (response: TemporalWorkerQueryResponse | SpatialAnalysisError) => void;
}

class Session implements TemporalGridWorkerDataset {
  #worker?: Worker;
  #disposed = false;
  #active?: Job;
  #pending?: Job;
  #serial = 1;
  constructor(
    worker: Worker,
    private readonly stats: TemporalDatasetStats,
    readonly openTimings: TemporalWorkerOpenTimings,
    private readonly members: boolean
  ) {
    this.#worker = worker;
    Object.freeze(stats.timeExtent);
    Object.freeze(stats);
    Object.freeze(openTimings);
    worker.onmessage = (event: MessageEvent<unknown>) => this.#receive(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.#stop(failed());
    };
    worker.onmessageerror = () => this.#stop(failed());
  }
  getStats() {
    if (this.#disposed) {
      throw disposed();
    }
    return this.stats;
  }
  async query(
    range: TimeRange,
    run: TemporalWorkerQueryOptions = {}
  ): Promise<TemporalWorkerQueryResponse> {
    if (this.#disposed) {
      throw disposed();
    }
    if (!this.#worker) {
      throw failed();
    }
    const safe = checkedRange(range);
    const { signal, timeoutMs } = validateRun({
      signal: checkedSignal(run?.signal),
      timeoutMs: run?.timeoutMs === undefined ? 30000 : run.timeoutMs,
    });
    const start = now();
    return new Promise((resolve, reject) => {
      const job: Job = {
        request: { type: 'query', requestId: ++this.#serial, range: safe },
        start,
        deadline: start + timeoutMs,
        queueMs: 0,
        timer: setTimeout(() => this.#expire(job), timeoutMs),
        settle: (outcome) => {
          job.settle = undefined;
          signal?.removeEventListener('abort', abort);
          if (outcome instanceof SpatialAnalysisError) {
            reject(outcome);
          } else {
            resolve(outcome);
          }
        },
      };
      const abort = () => this.#cancel(job, aborted());
      signal?.addEventListener('abort', abort, { once: true });
      this.cancel();
      if (this.#active) {
        this.#pending = job;
      } else {
        this.#send(job);
      }
    });
  }
  #cancel(job: Job, error: SpatialAnalysisError) {
    // An active job keeps its transport slot and hard deadline after public cancellation.
    if (this.#pending === job) {
      this.#pending = undefined;
      clearTimeout(job.timer);
    }
    job.settle?.(error);
  }
  cancel() {
    if (this.#pending) {
      this.#cancel(this.#pending, aborted());
    }
    if (this.#active) {
      this.#cancel(this.#active, aborted());
    }
  }
  #expire(job: Job) {
    if (this.#active === job) {
      this.#stop(timeout());
    } else if (this.#pending === job) {
      this.#cancel(job, timeout());
    }
  }
  #send(job: Job) {
    const sent = now();
    if (sent >= job.deadline) {
      clearTimeout(job.timer);
      job.settle?.(timeout());
      return;
    }
    job.queueMs = sent - job.start;
    this.#active = job;
    try {
      this.#worker?.postMessage(job.request);
    } catch {
      this.#stop(failed());
    }
  }
  #receive(data: unknown) {
    const job = this.#active;
    if (!job || !isResult(data, job.request, this.stats, this.members)) {
      this.#stop(failed());
      return;
    }
    if (now() >= job.deadline) {
      this.#stop(timeout());
      return;
    }
    if (data.type === 'error' && data.error.code === 'WORKER_FAILED') {
      this.#stop(restore(data.error));
      return;
    }
    clearTimeout(job.timer);
    this.#active = undefined;
    if (data.type === 'error') {
      job.settle?.(restore(data.error));
    } else {
      const { locateMs, orderMs, aggregateMs } = data;
      job.settle?.({
        ...data.value,
        timings: {
          locateMs,
          orderMs,
          aggregateMs,
          totalMs: now() - job.start,
          queueMs: job.queueMs,
        },
      });
    }
    const next = this.#pending;
    this.#pending = undefined;
    if (next) {
      this.#send(next);
    }
  }
  #stop(error: SpatialAnalysisError) {
    terminate(this.#worker);
    this.#worker = undefined;
    for (const job of [this.#active, this.#pending]) {
      if (job) {
        clearTimeout(job.timer);
        job.settle?.(error);
      }
    }
    this.#active = undefined;
    this.#pending = undefined;
  }
  dispose() {
    this.#disposed = true;
    this.#stop(disposed());
  }
}

function prepare(
  input: GridWorkerInput,
  options: TemporalGridOptions,
  run: TemporalWorkerOpenOptions
) {
  const { signal, timeoutMs, transferInput } = validateRun({
    ...run,
    signal: checkedSignal(run?.signal),
  });
  if (typeof Worker !== 'function') {
    throw new SpatialAnalysisError('WORKER_UNAVAILABLE', 'Browser Workers unavailable');
  }
  const plan = compileGridPlan(options);
  const prepared = prepareInput(input, plan, transferInput);
  const request: Request = { type: 'open', requestId: 1, input: prepared.input, options };
  return { request, transfer: prepared.transfer, signal, timeoutMs, members: plan.members };
}

function decode(
  worker: Worker,
  data: unknown,
  members: boolean,
  timing: { start: number; timeoutMs: number; postMessageMs: number }
) {
  if (!isOpened(data)) {
    return failed();
  }
  const totalMs = now() - timing.start;
  if (totalMs >= timing.timeoutMs) {
    return timeout();
  }
  if (data.type === 'error') {
    return restore(data.error);
  }
  const { indexMs, fetchAndParseMs } = data;
  return new Session(
    worker,
    data.stats,
    { totalMs, indexMs, postMessageMs: timing.postMessageMs, fetchAndParseMs },
    members
  );
}
export async function openTemporal(
  input: GridWorkerInput,
  options: TemporalGridOptions,
  run: TemporalWorkerOpenOptions = {}
): Promise<TemporalGridWorkerDataset> {
  const start = now();
  return launch(prepare(input, options, run), start);
}
function launch(
  { signal, timeoutMs, request, transfer, members }: ReturnType<typeof prepare>,
  start: number
): Promise<TemporalGridWorkerDataset> {
  return new Promise((resolve, reject) => {
    let worker: Worker | undefined;
    let postMessageMs = 0;
    let done = false;
    const abort = () => finish(aborted());
    const timer = setTimeout(() => finish(timeout()), timeoutMs);
    function finish(outcome: Session | SpatialAnalysisError) {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (outcome instanceof SpatialAnalysisError) {
        terminate(worker);
        reject(outcome);
      } else {
        resolve(outcome);
      }
    }
    try {
      worker = new Worker(new URL('./temporal-grid.worker.js', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!done && worker) {
          finish(decode(worker, data, members, { start, timeoutMs, postMessageMs }));
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        finish(failed());
      };
      worker.onmessageerror = () => finish(failed());
      signal?.addEventListener('abort', abort, { once: true });
      const posting = now();
      worker.postMessage(request, transfer);
      postMessageMs = now() - posting;
    } catch {
      finish(failed());
    }
  });
}
