/* global Storage, performance, localStorage */
import { createGISApp } from '@gis-kit/gis-core';
import { createVueUI } from '@gis-kit/ui-vue';
import {
  createFakeLayerDefinition,
  createFakeMapPlugin,
} from '../../../packages/core/test/fake-map.ts';
import { geojson, longs, measureCounters, stopCounters, sum, track, wait } from './metrics.mjs';

const storageWrite = Storage.prototype.setItem;

export async function workspace() {
  const results = [];
  for (const mode of ['initial-config-only', 'runtime-scene']) {
    const key = 'phase1-performance-' + mode;
    const data = geojson(5000);
    const app = createGISApp()
      .use(createFakeMapPlugin(undefined, { probe: createFakeLayerDefinition() }))
      .use(createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode } }));
    try {
      await app.init({
        layers: Array.from({ length: 20 }, (_, index) => ({
          type: 'probe',
          id: 'layer-' + index,
          title: 'Layer ' + index,
          ...(index === 0 ? { source: { type: 'inline', data } } : {}),
        })),
      });
      const layer = app.layers.get('layer-0');
      for (let sample = -3; sample < 10; sample++) {
        const counters = measureCounters();
        Storage.prototype.setItem = function write(storageKey, value) {
          return track('write', () => storageWrite.call(this, storageKey, value));
        };
        const start = performance.now();
        for (let update = 1; update <= 100; update++) {
          await layer.update({ title: 'Sample ' + sample + ' update ' + update });
        }
        const burstMs = performance.now() - start;
        await wait(325);
        const end = performance.now();
        const stored = JSON.parse(localStorage.getItem(key));
        if (stored?.layers[0].title !== layer.title)
          throw new Error('Last committed title was lost.');
        if (sample >= 0) {
          const { capture = [], serialize = [], write = [] } = counters;
          results.push({
            mode,
            sample,
            counts: [capture.length, serialize.length, write.length],
            capture,
            serialize,
            write,
            saveMs: sum(serialize) + sum(write),
            burstMs,
            longTasks: longs(start, end),
          });
        }
        stopCounters();
      }
    } finally {
      stopCounters();
      Storage.prototype.setItem = storageWrite;
      localStorage.removeItem(key);
      await app.dispose();
    }
  }
  return results;
}
