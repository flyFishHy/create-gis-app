<script setup lang="ts">
import { computed } from 'vue';
import type { LayerLegendEntry } from '@joinmap/gis-core';
const props = defineProps<{ legend: LayerLegendEntry; layerColor: string; label: string }>();
const bandColors = computed(() => {
  const definition = props.legend;
  if (definition?.type === 'interval') {
    return [...(definition.ranges ?? [])].sort((a, b) => a.min - b.min).map((row) => row.color);
  }
  if (definition?.type === 'category') {
    const items = definition.items ?? [];
    if (!items.length || (!definition.field && definition.useLayerStyle && items.length === 1)) {
      return [props.layerColor];
    }
    return items.map((item) => item.color ?? props.layerColor);
  }
  return [];
});
const continuousBand = computed(() => {
  if (props.legend?.type !== 'continuous') {
    return undefined;
  }
  const stops = [...(props.legend.stops ?? [])].sort((a, b) => a.value - b.value);
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) {
    return undefined;
  }
  const span = last.value - first.value;
  return span
    ? `linear-gradient(to right, ${stops.map((stop) => `${stop.color} ${((stop.value - first.value) / span) * 100}%`).join(', ')})`
    : first.color;
});
</script>
<template>
  <img
    v-if="legend.type === 'image' && legend.imageUrl"
    :src="legend.imageUrl"
    :alt="legend.title ?? label"
    class="gis-ui-layer-legend-band"
  />
  <div
    v-else-if="continuousBand || bandColors.length"
    class="gis-ui-layer-legend-band"
    role="img"
    :aria-label="label"
    :style="{ background: continuousBand }"
  >
    <span v-for="(color, index) in bandColors" :key="index" :style="{ backgroundColor: color }" />
  </div>
  <span v-else>—</span>
</template>
<style scoped>
.gis-ui-layer-legend-band {
  display: flex;
  width: 100%;
  min-width: 52px;
  max-width: 92px;
  height: 12px;
  overflow: hidden;
  border: 1px solid var(--gis-ui-border);
  border-radius: 99px;
  object-fit: contain;
}
.gis-ui-layer-legend-band span {
  flex: 1;
}
</style>
