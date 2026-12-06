<script setup lang="ts">
import { computed, useId } from 'vue';
import type { LayerStyle, LayerStyleDescriptor } from '@gis-kit/gis-core';
import LegendColor from '../../components/LegendColor.vue';
import LegendSwatch from '../../components/LegendSwatch.vue';
import GisSwitch from '../../components/GisSwitch.vue';
import OpacitySlider from '../../components/OpacitySlider.vue';
import { useGISUI } from '../../use-gis-ui.js';

const props = defineProps<{
  style: LayerStyle;
  descriptor: LayerStyleDescriptor & { preview: boolean };
  disabled: boolean;
}>();
const emit = defineEmits<{ 'change-style': [Partial<LayerStyle>] }>();
const { locale } = useGISUI();
const text = (key: string) => locale.t(key);
const titleId = useId();
const symbol = computed(() => props.descriptor.symbol);
const line = computed(() => symbol.value === 'line');
const point = computed(() => symbol.value === 'circle');
const editable = (key: keyof LayerStyle) => props.descriptor.editableProperties.includes(key);
const fillEditable = computed(() => editable('fillColor') || editable('fillOpacity'));
const strokeEditable = computed(() =>
  props.descriptor.editableProperties.some(
    (key) => key.startsWith('stroke') || key.startsWith('line')
  )
);
const symbolStyle = computed(() => ({
  ...props.style,
  fillColor: props.style.fillColor ?? '#ffffff66',
  strokeColor: props.style.strokeColor ?? '#3399cc',
}));
const patterns = ['solid', 'dashed', 'dotted'] as const;
const caps = ['round', 'butt', 'square'] as const;
function updateStyle<Key extends keyof LayerStyle>(key: Key, value: LayerStyle[Key]) {
  emit('change-style', { [key]: value });
}
</script>

<template>
  <div class="gis-ui-layer-base-style">
    <section class="gis-ui-layer-style-preview" :aria-label="text('layer.stylePreview')">
      <div class="gis-ui-layer-style-preview-heading">
        <span>{{ text('layer.stylePreview') }}</span>
        <span v-if="descriptor.preview && symbol !== 'sector'">
          {{
            text(
              point
                ? 'layer.stylePointGeometry'
                : line
                  ? 'layer.styleLineGeometry'
                  : 'layer.styleAreaGeometry'
            )
          }}
        </span>
      </div>
      <div class="gis-ui-layer-style-preview-grid">
        <LegendSwatch
          v-if="descriptor.preview"
          mode="preview"
          :symbol="symbol"
          :layer-style="symbolStyle"
          :label="text('layer.stylePreview')"
        />
        <span v-else>{{ text('layer.styleNoPreview') }}</span>
      </div>
    </section>

    <fieldset v-if="fillEditable" :disabled="disabled" class="gis-ui-layer-style-fields">
      <legend>
        <span>{{ text('layer.styleFill') }}</span>
      </legend>
      <div v-if="editable('fillColor')" class="gis-ui-layer-style-row">
        <label :for="titleId + '-fill-color'">{{ text('layer.styleColor') }}</label>
        <div class="gis-ui-layer-style-color">
          <LegendColor
            :model-value="style.fillColor ?? '#ffffff66'"
            :label="text('editor.fillColor')"
            @update:model-value="updateStyle('fillColor', $event)"
          />
          <input
            :id="titleId + '-fill-color'"
            :value="style.fillColor ?? '#ffffff66'"
            name="fillColor"
            :aria-label="text('editor.fillColor')"
            spellcheck="false"
            @input="updateStyle('fillColor', ($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>
      <OpacitySlider
        v-if="editable('fillOpacity')"
        class="gis-ui-layer-style-transparency"
        show-label
        name="fillOpacity"
        :model-value="Math.round((style.fillOpacity ?? 1) * 100)"
        :label="text('layer.styleOpacity')"
        @update:model-value="updateStyle('fillOpacity', $event / 100)"
      />
    </fieldset>

    <fieldset v-if="strokeEditable" :disabled="disabled" class="gis-ui-layer-style-fields">
      <legend>
        <span>{{ text(line ? 'layer.styleLine' : 'layer.styleOutline') }}</span>
      </legend>
      <div v-if="editable('strokeColor')" class="gis-ui-layer-style-row">
        <label :for="titleId + '-stroke-color'">{{ text('layer.styleColor') }}</label>
        <div class="gis-ui-layer-style-color">
          <LegendColor
            :model-value="style.strokeColor ?? '#3399cc'"
            :label="text(line ? 'layer.lineColor' : 'editor.strokeColor')"
            @update:model-value="updateStyle('strokeColor', $event)"
          />
          <input
            :id="titleId + '-stroke-color'"
            :value="style.strokeColor ?? '#3399cc'"
            name="strokeColor"
            :aria-label="text(line ? 'layer.lineColor' : 'editor.strokeColor')"
            spellcheck="false"
            @input="updateStyle('strokeColor', ($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>
      <OpacitySlider
        v-if="editable('strokeOpacity')"
        class="gis-ui-layer-style-transparency"
        show-label
        name="strokeOpacity"
        :model-value="Math.round((style.strokeOpacity ?? 1) * 100)"
        :label="text('layer.styleOpacity')"
        @update:model-value="updateStyle('strokeOpacity', $event / 100)"
      />
      <label v-if="editable('strokeWidth')" class="gis-ui-layer-style-row">
        <span>{{ text('layer.styleWidth') }}</span>
        <span class="gis-ui-layer-style-number">
          <input
            :value="style.strokeWidth"
            @input="updateStyle('strokeWidth', ($event.target as HTMLInputElement).valueAsNumber)"
            name="strokeWidth"
            type="number"
            placeholder="1.25"
            step="any"
          />
          <span>px</span>
        </span>
      </label>
      <div v-if="editable('lineDash')" class="gis-ui-layer-style-row">
        <span>{{ text('editor.lineDash') }}</span>
        <GisSwitch
          class="gis-ui-layer-style-options"
          :group-label="text('editor.lineDash')"
          :model-value="style.lineDash ?? 'solid'"
          :options="patterns.map((value) => ({ value, label: text('editor.' + value) }))"
          @update:model-value="
            updateStyle(
              'lineDash',
              patterns.find((value) => value === $event)
            )
          "
        />
      </div>
      <div v-if="editable('lineCap')" class="gis-ui-layer-style-row">
        <span>{{ text('editor.lineCap') }}</span>
        <GisSwitch
          class="gis-ui-layer-style-options"
          :group-label="text('editor.lineCap')"
          :model-value="style.lineCap ?? 'round'"
          :options="caps.map((value) => ({ value, label: text('editor.' + value) }))"
          @update:model-value="
            updateStyle(
              'lineCap',
              caps.find((value) => value === $event)
            )
          "
        />
      </div>
    </fieldset>

    <fieldset v-if="editable('pointRadius')" :disabled="disabled" class="gis-ui-layer-style-fields">
      <legend>
        <span>{{ text('layer.stylePointGeometry') }}</span>
      </legend>
      <label class="gis-ui-layer-style-row">
        <span>{{ text('layer.styleRadius') }}</span>
        <span class="gis-ui-layer-style-number">
          <input
            :value="style.pointRadius"
            @input="updateStyle('pointRadius', ($event.target as HTMLInputElement).valueAsNumber)"
            name="pointRadius"
            type="number"
            placeholder="5"
            step="any"
          />
          <span>px</span>
        </span>
      </label>
    </fieldset>
  </div>
</template>

<style scoped lang="scss">
.gis-ui-layer-base-style {
  --gis-ui-style-label-width: clamp(66px, 23%, 112px);
  display: grid;
  gap: 16px;
}
.gis-ui-layer-style-fields {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.gis-ui-layer-style-fields legend {
  width: 100%;
  margin-bottom: 9px;
  padding: 0;
  font-weight: 600;
}
.gis-ui-layer-style-fields legend span {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gis-ui-layer-style-fields legend span::after {
  flex: 1;
  min-width: 16px;
  height: 1px;
  background: var(--gis-ui-border);
  content: '';
}
.gis-ui-layer-style-row {
  display: grid;
  grid-template-columns: var(--gis-ui-style-label-width) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  min-height: 32px;
}
.gis-ui-layer-style-transparency.gis-ui-layer-opacity {
  grid-template-columns: var(--gis-ui-style-label-width) minmax(30px, 1fr) auto;
}
.gis-ui-layer-style-color,
.gis-ui-layer-style-number {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gis-ui-layer-style-color :deep(.gis-ui-legend-color) {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: 6px;
}
.gis-ui-layer-style-row input {
  box-sizing: border-box;
  min-width: 0;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 6px;
  background: var(--gis-ui-surface);
  color: var(--gis-ui-text);
  font: inherit;
  font-variant-numeric: tabular-nums;
}
.gis-ui-layer-style-color input {
  flex: 1;
}
.gis-ui-layer-style-number input[type='number'] {
  width: 88px;
}
.gis-ui-layer-style-number span {
  color: var(--gis-ui-text-muted);
}
.gis-ui-layer-style-options {
  width: fit-content;
  max-width: 100%;
  flex-wrap: wrap;
}
.gis-ui-layer-style-preview {
  display: grid;
  gap: 4px;
  padding: 8px 12px;
  border: 1px solid var(--gis-ui-border);
  border-radius: 9px;
  background: var(--gis-ui-background);
}
.gis-ui-layer-style-preview-heading {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--gis-ui-text-muted);
  font-size: var(--gis-ui-font-xs);
}
.gis-ui-layer-style-preview-grid {
  --gis-ui-preview-grid-line: color-mix(in srgb, var(--gis-ui-text-muted) 8%, transparent);
  display: grid;
  place-items: center;
  min-height: 106px;
  background-image:
    linear-gradient(to right, var(--gis-ui-preview-grid-line) 1px, transparent 1px),
    linear-gradient(var(--gis-ui-preview-grid-line) 1px, transparent 1px);
  background-position: center;
  background-size: 36px 24px;
  color: var(--gis-ui-text-muted);
  text-align: center;
}
.gis-ui-layer-style-preview svg {
  width: min(220px, 100%);
  height: 116px;
}
.gis-ui-layer-base-style :is(button, input, select):focus-visible {
  outline: 2px solid var(--gis-ui-primary);
  outline-offset: 1px;
}
</style>
