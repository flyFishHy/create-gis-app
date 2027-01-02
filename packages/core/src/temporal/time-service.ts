import { GISRuntimeError } from '../errors.js';
import type { LayerServiceImpl } from '../layers/layer-service.js';
import type {
  EventService,
  PlaybackRange,
  TimeConfig,
  TimeService,
  TimeState,
  Unsubscribe,
} from '../types.js';
import { FrameDispatch, frameError } from './frame-dispatch.js';
import { PlaybackClock, validTime, type ClockDriver } from './playback-clock.js';

const empty: TimeState = Object.freeze({
  range: null,
  currentTime: null,
  playing: false,
  speed: 1,
  loop: false,
});

function controlError(reason: string): GISRuntimeError {
  return new GISRuntimeError({
    code: reason === 'disposed' ? 'APP_DISPOSED' : 'APP_INVALID_STATE',
    stage: 'time-control',
    detail: { reason },
    message: `Playback command rejected: ${reason}.`,
  });
}

function sameRange(first: PlaybackRange | null, second: PlaybackRange | null) {
  return first?.start === second?.start && first?.end === second?.end;
}

function clamp(time: number, range: PlaybackRange) {
  return Math.max(range.start, Math.min(range.end, time));
}

type Listener = (state: TimeState) => void;

export class TimeServiceImpl implements TimeService {
  private state = empty;
  private readonly frames: FrameDispatch;
  private readonly clock: PlaybackClock;
  private readonly listeners = new Set<Listener>();
  private readonly queue: (() => void)[] = [];
  private notifying = false;
  private writing = false;
  private dataDepth = 0;
  private closed = false;
  private ready = false;
  private explicitRange?: PlaybackRange;
  private initialTime?: number;
  private retryRange = false;

  constructor(
    private readonly readLayers: LayerServiceImpl['playbackLayers'],
    private readonly events: EventService,
    driver?: ClockDriver
  ) {
    this.frames = new FrameDispatch((error) => this.report(error));
    this.clock = new PlaybackClock(
      (time) => this.move(time, false),
      (cause) => this.fail(cause),
      driver
    );
  }

  getState(): TimeState {
    return this.state;
  }

  subscribe(listener: Listener): Unsubscribe {
    if (this.closed) {
      throw controlError('disposed');
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  initialize(config: TimeConfig = {}): void {
    if (this.closed) {
      throw controlError('disposed');
    }
    this.explicitRange = config.range && Object.freeze({ ...config.range });
    this.initialTime = config.currentTime;
    this.frames.refresh(this.readLayers());
    this.synchronize({ ...empty, speed: config.speed ?? 1, loop: config.loop ?? false });
  }

  activate(): void {
    if (this.closed) {
      return;
    }
    this.ready = true;
    if (this.state !== empty) {
      this.notify();
    }
  }

  autoPlay(): void {
    if (!this.closed) {
      this.observe(() => this.play());
    }
  }

  layersChanged(): void {
    if (!this.ready || this.closed) {
      return;
    }
    this.enqueue(() => {
      try {
        if (this.frames.refresh(this.readLayers())) {
          this.retryRange = true;
          this.synchronize(this.state);
        }
      } catch (cause) {
        this.fail(cause);
      }
    });
  }

  private synchronize(base: TimeState): void {
    const range = this.explicitRange ?? this.readExtent();
    const currentTime = range
      ? clamp(base.currentTime ?? this.initialTime ?? range.start, range)
      : null;
    const playing =
      base.playing &&
      !!range &&
      range.end > range.start &&
      (base.loop || currentTime !== range.end);
    this.commit({ ...base, range, currentTime, playing }, !sameRange(range, this.state.range));
  }

  private readExtent(): PlaybackRange | null {
    this.writing = true;
    try {
      return this.frames.extent();
    } finally {
      this.writing = false;
    }
  }

  assertFrameIdle(): void {
    if (this.writing) {
      throw controlError('busy');
    }
  }

  dataWrite(operation: () => void): void {
    this.dataDepth++;
    try {
      operation();
    } finally {
      this.dataDepth--;
    }
  }

  private control(operation: () => void): void {
    if (this.closed || !this.ready) {
      throw controlError(this.closed ? 'disposed' : 'not-ready');
    }
    if (this.writing || this.dataDepth) {
      throw controlError('busy');
    }
    this.enqueue(() => {
      if (this.retryRange) {
        this.synchronize(this.state);
      }
      operation();
    });
  }

  private enqueue(operation: () => void): void {
    if (this.notifying) {
      this.queue.push(operation);
      return;
    }
    operation();
  }

  private report(error: GISRuntimeError) {
    this.events.emit('app:error', { error });
  }

  private observe(operation: () => void) {
    try {
      operation();
    } catch (cause) {
      this.report(cause instanceof GISRuntimeError ? cause : frameError(cause));
    }
  }

  private notify() {
    if (!this.ready || this.closed) {
      return;
    }
    const snapshot = this.state;
    // Deliver a committed snapshot to every subscriber before the next command.
    this.queue.unshift(() => {
      for (const listener of [...this.listeners]) {
        if (this.closed) {
          break;
        }
        this.observe(() => listener(snapshot));
      }
    });
    if (this.notifying) {
      return;
    }
    this.notifying = true;
    try {
      while (this.queue.length) {
        this.observe(this.queue.shift()!);
      }
    } finally {
      this.notifying = false;
    }
  }

  private pauseAfterFailure() {
    this.clock.cancel();
    if (this.state.playing) {
      this.state = Object.freeze({ ...this.state, playing: false });
      this.notify();
    }
  }

  private fail(cause: unknown) {
    if (this.state.playing) {
      this.pauseAfterFailure();
    }
    this.report(frameError(cause));
  }

  private commit(next: TimeState, reanchor: boolean) {
    const old = this.state;
    const moved = old.currentTime !== next.currentTime;
    const changed =
      moved ||
      !sameRange(old.range, next.range) ||
      old.speed !== next.speed ||
      old.playing !== next.playing ||
      old.loop !== next.loop;
    this.writing = true;
    try {
      this.frames.dispatch(next.currentTime, moved, () => {
        if (this.closed) {
          throw controlError('disposed');
        }
        this.clock.sync(next, reanchor);
        if (changed) {
          this.state = Object.freeze(next);
        }
        if (next.range) {
          this.initialTime = undefined;
        }
        this.retryRange = false;
      });
    } catch (cause) {
      this.writing = false;
      this.pauseAfterFailure();
      throw cause;
    }
    this.writing = false;
    if (changed) {
      this.notify();
    }
  }

  private move(time: number, reanchor: boolean) {
    const { range, loop, playing } = this.state;
    if (!range) {
      throw controlError('empty-range');
    }
    const currentTime = clamp(time, range);
    this.commit(
      { ...this.state, currentTime, playing: playing && (loop || currentTime < range.end) },
      reanchor
    );
  }

  play(): void {
    this.control(() => {
      const { range, currentTime, playing } = this.state;
      if (!range || range.start === range.end || playing) {
        return;
      }
      this.commit(
        {
          ...this.state,
          playing: true,
          currentTime: currentTime === range.end ? range.start : currentTime,
        },
        true
      );
    });
  }

  pause(): void {
    this.control(() => {
      if (this.state.playing) {
        this.commit({ ...this.state, playing: false }, false);
      }
    });
  }

  stop(): void {
    this.control(() => {
      if (this.state.range) {
        this.commit({ ...this.state, playing: false, currentTime: this.state.range.start }, false);
      }
    });
  }

  seek(time: number): void {
    this.control(() => {
      if (!validTime(time)) {
        throw controlError('invalid-time');
      }
      this.move(time, true);
    });
  }

  setSpeed(speed: number): void {
    this.control(() => {
      if (!Number.isFinite(speed) || speed <= 0) {
        throw controlError('invalid-speed');
      }
      if (this.state.speed !== speed) {
        this.commit({ ...this.state, speed }, true);
      }
    });
  }

  setLoop(loop: boolean): void {
    this.control(() => {
      if (typeof loop !== 'boolean') {
        throw controlError('invalid-loop');
      }
      if (this.state.loop !== loop) {
        this.commit({ ...this.state, loop }, true);
      }
    });
  }

  close(): void {
    this.closed = true;
    this.clock.cancel();
    this.listeners.clear();
    this.queue.length = 0;
    this.frames.clear();
    if (this.state.playing) {
      this.state = Object.freeze({ ...this.state, playing: false });
    }
  }
}
