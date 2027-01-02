import { GISRuntimeError } from '../errors.js';
import { applyEngineEffects } from '../layers/layer-engine-effects.js';
import type { LayerServiceImpl } from '../layers/layer-service.js';
import type { PlaybackChange, PlaybackRange } from '../types/time.js';
import { checkRange } from './playback-clock.js';

type Binding = ReturnType<LayerServiceImpl['playbackLayers']>[number];

export function frameError(cause: unknown, layerId?: string): GISRuntimeError {
  if (
    cause instanceof GISRuntimeError &&
    (cause.stage === 'time-frame' || cause.stage === 'time-control')
  ) {
    return cause;
  }
  return new GISRuntimeError({
    code: 'APP_INVALID_STATE',
    stage: 'time-frame',
    message: 'Playback frame failed.',
    cause,
    detail: { layerId },
    cleanupErrors: cause instanceof GISRuntimeError ? cause.cleanupErrors : undefined,
  });
}

export class FrameDispatch {
  private bindings = new Map<Binding['instance'], Binding>();
  private readonly dirty = new Set<Binding['instance']>();
  private readonly disabled = new WeakSet<Binding['instance']>();

  constructor(private readonly report: (error: GISRuntimeError) => void) {}

  clear(): void {
    this.bindings.clear();
    this.dirty.clear();
  }

  refresh(entries: Binding[]): boolean {
    let changed = this.bindings.size !== entries.length;
    const next = new Map<Binding['instance'], Binding>();
    for (const binding of entries) {
      const { instance, port, version, visible } = binding;
      const old = this.bindings.get(instance);
      if (!old || old.version !== version || old.visible !== visible || old.port !== port) {
        this.dirty.add(instance);
        changed = true;
      }
      next.set(instance, binding);
    }
    for (const instance of this.dirty) {
      if (!next.has(instance)) {
        this.dirty.delete(instance);
      }
    }
    this.bindings = next;
    return changed;
  }

  extent(): PlaybackRange | null {
    let start = Infinity;
    let end = -Infinity;
    for (const { port, instance } of this.bindings.values()) {
      if (this.disabled.has(instance)) {
        continue;
      }
      const extent = port.getExtent();
      if (extent) {
        checkRange(extent);
        start = Math.min(start, extent.start);
        end = Math.max(end, extent.end);
      }
    }
    if (start > end) {
      return null;
    }
    checkRange({ start, end });
    return Object.freeze({ start, end });
  }

  private prepare(binding: Binding, time: number | null): PlaybackChange | undefined {
    const { instance, port, active } = binding;
    const change = port.prepareFrame(time, time === null || this.dirty.has(instance));
    if (!change) {
      return;
    }
    return {
      apply: () => {
        if (!active()) {
          throw new Error('Layer removed during playback.');
        }
        try {
          change.apply();
        } catch (cause) {
          throw frameError(cause, instance.id);
        }
      },
      rollback: () => {
        try {
          change.rollback();
        } catch (cause) {
          this.disabled.add(instance);
          throw cause;
        }
      },
      afterCommit: () => change.afterCommit?.(),
      dispose: () => change.dispose?.(),
    };
  }

  private notify(callback: () => void): void {
    try {
      callback();
    } catch (cause) {
      this.report(frameError(cause));
    }
  }

  dispatch(time: number | null, moved: boolean, publish: () => void): void {
    const changes: PlaybackChange[] = [];
    const attempted: Binding[] = [];
    let layerId: string | undefined;
    try {
      for (const binding of this.bindings.values()) {
        const { instance, visible } = binding;
        if (
          !visible ||
          this.disabled.has(instance) ||
          (!moved && !this.dirty.has(instance)) ||
          !binding.active()
        ) {
          continue;
        }
        layerId = instance.id;
        attempted.push(binding);
        const change = this.prepare(binding, time);
        if (change) {
          changes.push(change);
        }
      }
      layerId = undefined;
      // Publish last so a scheduling error can still undo engine writes.
      applyEngineEffects([...changes, { apply: publish, rollback() {} }], 'time-frame');
      for (const { instance } of attempted) {
        this.dirty.delete(instance);
      }
      for (const change of changes) {
        this.notify(() => change.afterCommit?.());
      }
    } catch (cause) {
      for (const { instance } of attempted) {
        this.dirty.add(instance);
      }
      throw frameError(cause, layerId);
    } finally {
      for (const change of changes.reverse()) {
        this.notify(() => change.dispose?.());
      }
    }
  }
}
