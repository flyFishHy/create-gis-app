<script setup lang="ts">
import type { LayerInstance } from '@joinmap/gis-core';
import type { LayerNode } from './layer-tree.js';
import { useGISUI } from '../../use-gis-ui.js';
import SvgIcon from '../../components/SvgIcon.vue';
import LayerStyleEntry from './LayerStyleEntry.vue';

defineProps<{ nodes: readonly LayerNode[] }>();
const emit = defineEmits<{
  toggle: [layer: LayerInstance];
  editStyle: [layer: LayerInstance, opener: HTMLButtonElement];
}>();
const ui = useGISUI();
</script>

<template>
  <ul class="gis-ui-layer-children">
    <li
      v-for="node in nodes"
      :key="node.layer.id"
      class="gis-ui-layer-child"
      :class="{ 'is-hidden': !node.layer.visible }"
    >
      <div class="gis-ui-layer-child-heading">
        <button
          type="button"
          class="gis-ui-layer-visibility"
          :aria-label="`${ui.locale.t('action.toggleLayer')} ${node.layer.title || node.layer.id}`"
          :aria-pressed="node.layer.ownVisible"
          @click="emit('toggle', node.layer)"
        >
          <SvgIcon :name="node.layer.ownVisible ? 'eye' : 'eye-off'" :size="16" />
        </button>
        <span class="gis-ui-layer-name" :title="node.layer.title || node.layer.id">{{
          node.layer.title || node.layer.id
        }}</span>
        <LayerStyleEntry
          :layer="node.layer"
          @edit="(layer, opener) => emit('editStyle', layer, opener)"
        />
      </div>
      <LayerChildren
        v-if="node.children.length"
        :nodes="node.children"
        @toggle="emit('toggle', $event)"
        @edit-style="(layer, opener) => emit('editStyle', layer, opener)"
      />
    </li>
  </ul>
</template>
