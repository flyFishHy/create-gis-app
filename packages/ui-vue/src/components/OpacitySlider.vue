<script setup lang="ts">
import { computed } from 'vue';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  modelValue: number | null | undefined;
  label: string;
  title?: string;
  disabled?: boolean;
  inputId?: string;
  name?: string;
  mixedLabel?: string;
  showLabel?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: number] }>();
const value = computed(() => props.modelValue ?? 100);
const display = computed(() => (props.modelValue == null ? '—' : Math.round(value.value) + '%'));
</script>

<template>
  <div class="gis-ui-layer-opacity" :class="{ 'has-label': showLabel }" :title="title">
    <span v-if="showLabel" class="gis-ui-opacity-label">{{ label }}</span>
    <SvgIcon v-else name="opacity" :size="16" :title="label" />
    <input
      :id="inputId"
      :name="name"
      type="range"
      min="0"
      max="100"
      step="1"
      :style="{ '--gis-ui-opacity-progress': value + '%' }"
      :value="value"
      :disabled="disabled"
      :aria-label="label"
      :aria-valuetext="modelValue === null ? mixedLabel : value + '%'"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).valueAsNumber)"
    />
    <output :for="inputId">{{ display }}</output>
  </div>
</template>

<style scoped>
.gis-ui-layer-opacity {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px 6px;
  font-size: var(--gis-ui-font-xs);
  color: var(--gis-ui-text-muted);
}
.gis-ui-layer-opacity input {
  appearance: none;
  width: 100%;
  min-width: 0;
  height: 6px;
  margin: 8px 0;
  border: 0;
  border-radius: 99px;
  background:
    linear-gradient(var(--gis-ui-primary), var(--gis-ui-primary)) 0 /
      var(--gis-ui-opacity-progress, 100%) 100% no-repeat,
    var(--gis-ui-border);
  cursor: pointer;
}
.gis-ui-layer-opacity input::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  border: 3px solid var(--gis-ui-surface);
  border-radius: 50%;
  background: var(--gis-ui-primary);
  box-shadow:
    0 0 0 1px var(--gis-ui-primary),
    0 0 10px var(--gis-ui-focus-ring);
  transition: box-shadow 0.15s ease;
}
.gis-ui-layer-opacity input::-moz-range-thumb {
  width: 8px;
  height: 8px;
  border: 3px solid var(--gis-ui-surface);
  border-radius: 50%;
  background: var(--gis-ui-primary);
  box-shadow:
    0 0 0 1px var(--gis-ui-primary),
    0 0 10px var(--gis-ui-focus-ring);
}
.gis-ui-layer-opacity input:focus-visible {
  outline: 2px solid var(--gis-ui-primary);
  outline-offset: 5px;
}
.gis-ui-layer-opacity input:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.gis-ui-layer-opacity output {
  min-width: 4ch;
  text-align: right;
  color: var(--gis-ui-text-muted);
  font-variant-numeric: tabular-nums;
}
.has-label {
  grid-template-columns: minmax(0, auto) minmax(36px, 1fr) auto;
  column-gap: 12px;
  min-height: 32px;
}
.gis-ui-opacity-label {
  color: var(--gis-ui-text);
  font-size: var(--gis-ui-font-sm);
}
</style>
