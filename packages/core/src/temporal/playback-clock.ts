import { GISRuntimeError } from '../errors.js';
import type { PlaybackRange, TimeState } from '../types/time.js';

export interface ClockDriver {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
}

function browserDriver(): ClockDriver | undefined {
  if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') {
    return {
      now: () => performance.now(),
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (id) => cancelAnimationFrame(id),
    };
  }
}

export function validTime(value: number): boolean {
  return Number.isInteger(value) && Math.abs(value) <= 8640000000000000;
}

function clockError(reason: string) {
  return new GISRuntimeError({
    code: 'APP_INVALID_STATE',
    stage: 'time-control',
    message: 'Cannot advance the playback clock.',
    detail: { reason },
  });
}

export function checkRange(range: PlaybackRange): void {
  if (
    !validTime(range.start) ||
    !validTime(range.end) ||
    range.end < range.start ||
    !Number.isSafeInteger(range.end - range.start)
  ) {
    throw clockError('invalid-range');
  }
}

function advance(state: TimeState, anchor: number, elapsed: number): number {
  const { start, end } = state.range!;
  const product = elapsed * state.speed;
  const raw = anchor + Math.floor(product);
  if (
    elapsed < 0 ||
    !(product <= Number.MAX_SAFE_INTEGER) ||
    !Number.isSafeInteger(raw) ||
    !Number.isSafeInteger(raw - start)
  ) {
    throw clockError('unsafe-time');
  }
  if (raw <= end) {
    return raw;
  }
  return state.loop && end > start ? start + ((raw - start) % (end - start)) : end;
}

export class PlaybackClock {
  private pending?: number;
  private generation = 0;
  private anchorTime = 0;
  private anchorNow = 0;

  constructor(
    private readonly tick: (time: number) => void,
    private readonly failed: (cause: unknown) => void,
    private driver?: ClockDriver
  ) {}

  cancel(): void {
    this.generation++;
    const id = this.pending;
    this.pending = undefined;
    if (id !== undefined) {
      this.driver?.cancelFrame(id);
    }
  }

  sync(state: TimeState, reanchor: boolean): void {
    if (!state.playing) {
      this.cancel();
      return;
    }
    this.driver ??= browserDriver();
    const driver = this.driver;
    if (!driver) {
      throw clockError('scheduler-unavailable');
    }
    if (reanchor) {
      this.cancel();
      this.anchorNow = driver.now();
      this.anchorTime = state.currentTime!;
    }
    if (this.pending !== undefined) {
      return;
    }
    const generation = ++this.generation;
    this.pending = driver.requestFrame((now) => {
      if (this.generation !== generation) {
        return;
      }
      this.pending = undefined;
      try {
        // A frame timestamp can precede a performance.now() anchor taken
        // inside another callback of the same browser frame.
        this.tick(advance(state, this.anchorTime, Math.max(0, now - this.anchorNow)));
      } catch (cause) {
        this.failed(cause);
      }
    });
  }
}
