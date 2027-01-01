<script setup lang="ts">
import type { LayerStyle } from '@gis-kit/gis-core';
import ColorPicker from './color-picker/ColorPicker.vue';
import LegendSwatch from './LegendSwatch.vue';

defineProps<{
  modelValue: string;
  label: string;
  symbol?: string;
  layerStyle?: LayerStyle;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <ColorPicker
    class="gis-ui-legend-color"
    :model-value="modelValue"
    :label="label"
    :disabled="disabled"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <LegendSwatch :symbol="symbol" :color="modelValue" :layer-style="layerStyle" />
  </ColorPicker>
</template>
