import { onBeforeUnmount, shallowReactive, type Ref } from 'vue';
import type {
  DeepReadonly,
  LayerInstance,
  LayerService,
  LayerStateSnapshot,
} from '@joinmap/gis-core';

export function useLayerOpacity(
  layers: LayerService,
  snapshot: Readonly<Ref<DeepReadonly<readonly LayerStateSnapshot[]>>>,
  report: (cause?: unknown) => void
) {
  const drafts = shallowReactive(new Map<LayerInstance, number>());
  const jobs = new Map<LayerInstance, { next: number | undefined }>();
  onBeforeUnmount(() => {
    jobs.clear();
    drafts.clear();
  });

  function opacity(layer: LayerInstance): number | null | undefined {
    const draft = drafts.get(layer);
    if (draft !== undefined) {
      return draft;
    }
    void snapshot.value;
    const value = layers.getOpacity(layer.id);
    return typeof value === 'number' ? Math.round(value * 100) : value;
  }

  function changeOpacity(layer: LayerInstance, percentage: number) {
    const value = Math.max(0, Math.min(100, percentage));
    if (!Number.isFinite(value) || layers.get(layer.id) !== layer || opacity(layer) === undefined) {
      return;
    }
    drafts.set(layer, value);
    const job = jobs.get(layer);
    if (job) {
      job.next = value;
    } else {
      void flush(layer, { next: value });
    }
  }

  async function flush(layer: LayerInstance, job: { next: number | undefined }) {
    jobs.set(layer, job);
    const active = () => jobs.get(layer) === job && layers.get(layer.id) === layer;
    report();
    try {
      while (job.next !== undefined && active()) {
        const value = job.next / 100;
        job.next = undefined;
        await layers.setOpacity(layer.id, value);
      }
    } catch (cause) {
      if (active()) {
        report(cause);
      }
    } finally {
      jobs.delete(layer);
      drafts.delete(layer);
    }
  }

  return {
    opacity,
    changeOpacity,
    supportsOpacity: (layer: LayerInstance) => opacity(layer) !== undefined,
  };
}
