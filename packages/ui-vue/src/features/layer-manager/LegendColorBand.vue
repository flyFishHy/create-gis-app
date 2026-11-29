<script setup lang="ts">
import { computed } from 'vue';
import type { LayerLegendEntry, LayerStyle } from '@gis-kit/gis-core';
import LegendSwatch from '../../components/LegendSwatch.vue';
import { legendItemSymbol } from '../../components/legend-symbol.js';

const props = defineProps<{
  legend: LayerLegendEntry;
  layerStyle: LayerStyle;
  symbol: string;
  label: string;
}>();
const symbols = computed(() => {
  const definition = props.legend;
  if (definition?.type === 'interval') {
    return [...(definition.ranges ?? [])]
      .sort((a, b) => a.min - b.min)
      .map(({ id, color }) => ({ id, color, symbol: props.symbol }));
  }
  if (definition?.type === 'category') {
    const items = definition.items ?? [];
    if (!items.length || (!definition.field && definition.useLayerStyle && items.length === 1)) {
      return [{ id: definition.id, color: undefined, symbol: props.symbol }];
    }
    return items.map(({ id, color, symbol }) => ({
      id,
      color,
      symbol: legendItemSymbol(props.symbol, symbol),
    }));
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
    v-else-if="continuousBand"
    class="gis-ui-layer-legend-band"
    role="img"
    :aria-label="label"
    :style="{ background: continuousBand }"
  />
  <div
    v-else-if="symbols.length"
    class="gis-ui-layer-legend-symbols"
    role="img"
    :aria-label="label"
  >
    <LegendSwatch
      v-for="entry in symbols"
      :key="entry.id"
      :color="entry.color"
      :symbol="entry.symbol"
      :layer-style="layerStyle"
    />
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
.gis-ui-layer-legend-symbols {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  min-width: 16px;
  max-width: 92px;
}
</style>
