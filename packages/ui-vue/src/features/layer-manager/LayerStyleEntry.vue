<script setup lang="ts">
import type { LayerInstance } from '@gis-kit/gis-core';
import SvgIcon from '../../components/SvgIcon.vue';
import Tooltip from '../../components/Tooltip.vue';
import { useGISUI } from '../../use-gis-ui.js';

defineProps<{ layer: LayerInstance }>();
const emit = defineEmits<{ edit: [layer: LayerInstance, opener: HTMLButtonElement] }>();
const { locale } = useGISUI();
</script>

<template>
  <Tooltip v-if="layer.supportsStyleEditing?.()" :content="locale.t('layer.styleSettings')">
    <button
      type="button"
      class="gis-ui-icon-button gis-ui-layer-style-entry"
      :aria-label="`${locale.t('layer.styleSettings')} ${layer.title ?? layer.id}`"
      @click.stop="emit('edit', layer, $event.currentTarget as HTMLButtonElement)"
    >
      <SvgIcon name="palette" :size="16" />
    </button>
  </Tooltip>
</template>
