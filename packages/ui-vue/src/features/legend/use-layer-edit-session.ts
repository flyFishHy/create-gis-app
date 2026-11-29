import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { LayerInstance, LayerUpdate } from '@gis-kit/gis-core';
import type { LegendEditValue } from '../../components/legend-editor-types.js';
import { useAppState } from '../../use-app-state.js';
import { useGISApp } from '../../use-gis-app.js';

export const legendBaselines = new WeakMap<
  LayerInstance,
  Pick<LayerUpdate, 'legends' | 'activeLegendId' | 'defaultLegendId' | 'style'>
>();

export function useLayerEditSession(
  layer: LayerInstance,
  complete: () => void,
  initialVersion = layer.version
) {
  const { layers } = useGISApp();
  const current = useAppState((state) => state.layers.find((entry) => entry.id === layer.id));
  const saving = ref(false);
  const error = ref('');
  const editorKey = ref(0);
  let stopped = false;
  onBeforeUnmount(() => {
    stopped = true;
  });

  function read() {
    const style = layer.style;
    return {
      legend: layer.legendConfig,
      style:
        style &&
        typeof style.fillColor === 'string' &&
        typeof style.strokeColor === 'string' &&
        typeof style.strokeWidth === 'number'
          ? {
              ...style,
              fillColor: style.fillColor,
              strokeColor: style.strokeColor,
              strokeWidth: style.strokeWidth,
            }
          : undefined,
      version: layer.version,
    };
  }
  const base = shallowRef({ ...read(), version: initialVersion });
  const isCurrent = () => layers.get(layer.id) === layer && layer.status === 'ready';
  const alive = computed(() => current.value?.status === 'ready' && isCurrent());
  const conflict = computed(() => alive.value && current.value?.version !== base.value.version);

  function reload() {
    base.value = read();
    editorKey.value++;
    error.value = '';
  }

  async function save(
    patch: Pick<LayerUpdate, 'style' | 'legend' | 'legends' | 'activeLegendId' | 'defaultLegendId'>
  ) {
    if (saving.value || !isCurrent() || conflict.value) {
      return;
    }
    saving.value = true;
    error.value = '';
    try {
      await layer.update({
        expectedVersion: base.value.version,
        ...patch,
      });
      if (!stopped && isCurrent()) {
        complete();
      }
    } catch (cause) {
      if (!stopped && isCurrent()) {
        error.value = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      if (!stopped) {
        saving.value = false;
      }
    }
  }
  function submit(value: LegendEditValue) {
    return save({ legend: value.legend, ...(value.style ? { style: { ...value.style } } : {}) });
  }
  return { alive, conflict, base, saving, error, editorKey, reload, submit, save };
}
