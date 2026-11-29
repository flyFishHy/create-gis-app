<script setup lang="ts">
import { computed } from 'vue';
import type { LayerStyle } from '@gis-kit/gis-core';

const props = withDefaults(
  defineProps<{
    color?: string;
    symbol?: string;
    layerStyle?: LayerStyle;
    mode?: 'legend' | 'preview';
    label?: string;
  }>(),
  { mode: 'legend' }
);
const dash = computed(() =>
  props.layerStyle?.lineDash === 'dashed'
    ? props.mode === 'legend'
      ? '4 2'
      : '8 5'
    : props.layerStyle?.lineDash === 'dotted'
      ? props.mode === 'legend'
        ? '1 3'
        : '1 4'
      : undefined
);
const fill = computed(() => props.color ?? props.layerStyle?.fillColor ?? 'currentColor');
function isTransparent(paint: string): boolean {
  const color = paint.trim();
  return (
    /^(?:transparent|none|#[\da-f]{3}0|#[\da-f]{6}00)$/i.test(color) ||
    /\/\s*(?:0(?:\.0*)?|\.0+)%?\s*\)$/i.test(color) ||
    /^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,\s*(?:0(?:\.0*)?|\.0+)%?\s*\)$/i.test(color)
  );
}
const outline = computed(() => {
  const style = props.layerStyle;
  return (
    (style?.fillOpacity === 0 || isTransparent(fill.value)) &&
    !!style?.strokeColor &&
    style.strokeOpacity !== 0 &&
    !isTransparent(style.strokeColor)
  );
});
const shapePaint = computed(() => ({
  fill: outline.value ? 'none' : fill.value,
  'fill-opacity': props.layerStyle?.fillOpacity,
  stroke: outline.value
    ? props.layerStyle?.strokeColor
    : 'var(--gis-ui-legend-symbol-border, rgb(0 0 0 / 15%))',
  'stroke-opacity': outline.value ? props.layerStyle?.strokeOpacity : undefined,
  'stroke-width': outline.value ? 2 : 1,
  'stroke-dasharray': outline.value ? dash.value : undefined,
  'stroke-linecap': outline.value ? props.layerStyle?.lineCap : undefined,
}));
</script>

<template>
  <svg
    v-if="mode === 'preview'"
    viewBox="0 0 160 90"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="!label || undefined"
    :fill="color ?? layerStyle?.fillColor ?? '#ffffff66'"
    :fill-opacity="layerStyle?.fillOpacity ?? 1"
    :stroke="layerStyle?.strokeColor ?? '#3399cc'"
    :stroke-opacity="layerStyle?.strokeOpacity ?? 1"
    :stroke-width="layerStyle?.strokeWidth ?? 1.25"
    :stroke-dasharray="dash"
    :stroke-linecap="layerStyle?.lineCap ?? 'round'"
  >
    <circle v-if="symbol === 'circle'" cx="80" cy="45" :r="layerStyle?.pointRadius ?? 5" />
    <polyline v-else-if="symbol === 'line'" points="24,62 58,62 95,28 136,28" fill="none" />
    <path v-else-if="symbol === 'sector'" d="M80 78 46 24a64 64 0 0 1 68 0Z" />
    <polygon v-else points="25,61 45,25 109,20 134,54 86,76" />
  </svg>
  <svg v-else class="gis-ui-legend-swatch" viewBox="0 0 16 16" aria-hidden="true">
    <line
      v-if="symbol === 'line'"
      x1="1.5"
      y1="8"
      x2="14.5"
      y2="8"
      :stroke="color ?? layerStyle?.strokeColor ?? 'currentColor'"
      :stroke-opacity="layerStyle?.strokeOpacity"
      stroke-width="2"
      :stroke-dasharray="dash"
      :stroke-linecap="layerStyle?.lineCap ?? 'round'"
    />
    <circle
      v-else-if="symbol === 'circle'"
      cx="8"
      cy="8"
      :r="outline ? 7 : 7.5"
      v-bind="shapePaint"
    />
    <path
      v-else-if="symbol === 'sector'"
      d="M8 15 1.5 5a11.9 11.9 0 0 1 13 0Z"
      v-bind="shapePaint"
    />
    <rect
      v-else
      :x="outline ? 1 : 0.5"
      :y="outline ? 1 : 0.5"
      :width="outline ? 14 : 15"
      :height="outline ? 14 : 15"
      rx="2.5"
      v-bind="shapePaint"
    />
  </svg>
</template>

<style scoped>
.gis-ui-legend-swatch {
  display: block;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
}
</style>
