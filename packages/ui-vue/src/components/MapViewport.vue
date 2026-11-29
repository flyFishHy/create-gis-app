<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useGISApp } from '../use-gis-app.js';
import { mapViewportTargets } from '../workspace/map-viewport-targets.js';

const app = useGISApp();

const target = ref<HTMLElement>();

onMounted(() => {
  if (app.map.isReady && target.value) {
    app.map.setTarget(target.value);
    mapViewportTargets.set(app, target.value);
  }
});

onBeforeUnmount(() => {
  if (!target.value || mapViewportTargets.get(app) !== target.value) {
    return;
  }
  if (app.map.isReady) {
    app.map.setTarget(undefined);
  }
  if (mapViewportTargets.get(app) === target.value) {
    mapViewportTargets.delete(app);
  }
});
</script>

<template>
  <div ref="target" class="gis-ui-map-viewport" tabindex="0" aria-label="GIS map" />
</template>
