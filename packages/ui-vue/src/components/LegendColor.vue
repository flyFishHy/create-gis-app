<script setup lang="ts">
import { computed } from 'vue';
import type { LayerStyle } from '@gis-kit/gis-core';
import LegendSwatch from './LegendSwatch.vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label: string;
    symbol?: string;
    layerStyle?: LayerStyle;
    mode?: 'legend' | 'preview';
  }>(),
  { mode: 'preview' }
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const picker = computed(() => /^#[\da-f]{6}/i.exec(props.modelValue)?.[0] ?? '#3399cc');
</script>
<template>
  <label
    class="gis-ui-legend-color"
    :class="`is-${mode}`"
    :title="label"
    :style="{ '--legend-color': modelValue }"
  >
    <LegendSwatch
      v-if="mode === 'legend'"
      :symbol="symbol"
      :color="modelValue"
      :layer-style="layerStyle"
    />
    <input
      type="color"
      :value="picker"
      :aria-label="label"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
  </label>
</template>
