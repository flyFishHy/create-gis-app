import { nextTick, onBeforeUnmount, shallowRef } from 'vue';
import type { GISApp, LayerInstance } from '@joinmap/gis-core';

const openStyleEditors = new WeakSet<GISApp>();

export function useLayerStyleDialog(app: GISApp) {
  const editing = shallowRef<{ layer: LayerInstance; opener: HTMLElement }>();
  function open(layer: LayerInstance, opener: HTMLElement) {
    if (
      !openStyleEditors.has(app) &&
      app.layers.get(layer.id) === layer &&
      layer.status === 'ready'
    ) {
      openStyleEditors.add(app);
      editing.value = { layer, opener };
    }
  }
  function close() {
    const previous = editing.value;
    if (previous) {
      editing.value = undefined;
      openStyleEditors.delete(app);
      void nextTick(() => previous.opener.focus());
    }
  }
  onBeforeUnmount(() => {
    if (editing.value) {
      openStyleEditors.delete(app);
    }
  });
  return { editing, open, close };
}
