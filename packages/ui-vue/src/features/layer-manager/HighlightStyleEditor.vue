<script setup lang="ts">
import { computed } from 'vue';
import type { LayerHighlightStyle } from '@gis-kit/gis-core';
import ColorPicker from '../../components/color-picker/ColorPicker.vue';
import { useGISUI } from '../../use-gis-ui.js';

const props = defineProps<{
  modelValue: LayerHighlightStyle | null;
  properties: readonly (keyof LayerHighlightStyle)[];
  disabled: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: LayerHighlightStyle | null] }>();
const { locale } = useGISUI();
const text = (key: string) => locale.t(key);
const color = computed(() => props.modelValue?.strokeColor ?? '');
const width = computed(() => props.modelValue?.strokeWidth);
const invalidWidth = computed(
  () =>
    width.value !== undefined &&
    (!Number.isFinite(Math.fround(width.value)) || Math.fround(width.value) <= 0)
);
function update(strokeColor: string, strokeWidth?: number) {
  const next = {
    ...(strokeColor ? { strokeColor } : {}),
    ...(strokeWidth === undefined ? {} : { strokeWidth }),
  };
  emit('update:modelValue', Object.keys(next).length ? next : null);
}
function editWidth(event: Event) {
  const input = event.target as HTMLInputElement;
  update(color.value, input.value || input.validity.badInput ? input.valueAsNumber : undefined);
}
defineExpose({ invalid: invalidWidth });
</script>

<template>
  <fieldset class="gis-ui-highlight" :disabled="disabled">
    <legend>{{ text('layer.highlightStyle') }}</legend>
    <p>{{ text('layer.highlightHint') }}</p>
    <div v-if="properties.includes('strokeColor')" class="field">
      <span>{{ text('editor.strokeColor') }}</span>
      <ColorPicker
        show-value
        :disabled="disabled"
        :model-value="color"
        :placeholder="text('layer.highlightDefault')"
        :label="text('editor.strokeColor')"
        @update:model-value="update($event, width)"
      />
    </div>
    <div v-if="properties.includes('strokeWidth')" class="field">
      <label>
        {{ text('editor.strokeWidth') }}
        <input
          name="highlightWidth"
          type="number"
          step="any"
          min="0"
          :value="width"
          :placeholder="text('layer.highlightDefault')"
          :aria-invalid="invalidWidth"
          @input="editWidth"
        />
      </label>
    </div>
    <p v-if="invalidWidth" role="alert">{{ text('layer.highlightWidth') }}</p>
    <button type="button" :disabled="!modelValue" @click="emit('update:modelValue', null)">
      {{ text('layer.highlightReset') }}
    </button>
  </fieldset>
</template>

<style scoped>
.gis-ui-highlight {
  display: grid;
  min-width: 0;
  gap: 14px;
  margin: 0;
  padding: 16px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 8px;
}
legend {
  font-weight: 600;
}
p {
  margin: 0;
  color: var(--gis-ui-text-muted);
}
.field,
.field > label:first-child {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}
.field > label:first-child {
  flex: 1;
  flex-wrap: wrap;
}
input,
.gis-ui-highlight > button {
  box-sizing: border-box;
  padding: 7px 10px;
  border-radius: 6px;
  color: inherit;
  background: transparent;
  border: 1px solid var(--gis-ui-border);
  font: inherit;
}
input {
  width: min(100%, 150px);
}
.gis-ui-highlight > button {
  justify-self: start;
  cursor: pointer;
}
.gis-ui-highlight > button:disabled {
  opacity: 0.5;
  cursor: default;
}
[role='alert'] {
  color: var(--gis-ui-danger, #b42318);
}
[aria-invalid='true'] {
  border-color: var(--gis-ui-danger, #b42318);
}
</style>
