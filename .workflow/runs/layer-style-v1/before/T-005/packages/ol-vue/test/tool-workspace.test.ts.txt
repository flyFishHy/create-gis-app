import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createGISApp, type GISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter, useOLTools, useOLMap } from '@gis-kit/adapter-ol';
import { createVueUI, captureWorkspaceConfig } from '@gis-kit/ui-vue';
import VectorLayer from 'ol/layer/Vector.js';
import Feature from 'ol/Feature.js';

beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
);
afterEach(() => vi.unstubAllGlobals());
const initial: GISAppConfig = {
  map: { center: [0, 0], zoom: 14 },
  tools: { measure: { targets: { distance: 'routes' } } },
  layers: [
    {
      id: 'routes',
      title: 'Routes',
      type: 'geojson',
      style: { strokeWidth: 3 },
      source: { type: 'inline', data: { type: 'FeatureCollection', features: [] } },
    },
  ],
};
const distance = {
  id: 'm',
  toolId: 'measure-distance',
  projection: 'EPSG:3857',
  geometry: {
    type: 'LineString',
    coordinates: [
      [0, 0],
      [100, 0],
    ],
  },
};
async function start(config = initial) {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createGISApp()
    .use(createOLAdapter())
    .use(createVueUI({ config: { locale: 'en' } }));
  onTestFinished(async () => {
    await app.dispose();
    host.remove();
  });
  await app.init(config);
  await app.mount(host);
  function width() {
    const vector = useOLMap(app)
      .getLayers()
      .getArray()
      .find((item) => item.get('gisLayerId') === 'routes');
    if (!(vector instanceof VectorLayer)) throw Error('Missing vector');
    const feature = vector.getSource()?.getFeatureById('m');
    if (!(feature instanceof Feature)) throw Error('Missing measurement');
    const value = feature.getStyleFunction()?.(feature, 1);
    if (!Array.isArray(value)) throw Error('Missing composed styles');
    return value[0]?.getStroke()?.getWidth();
  }
  return { app, host, tools: useOLTools(app), width };
}
it('round-trips persistent measurements and uses the receiving style on import', async () => {
  const { app, tools } = await start();
  await tools.importResults([distance, { ...distance, id: 'sketch', toolId: 'draw-line' }]);
  await app.layers.update('routes', { style: { strokeWidth: 7 } });
  const original = captureWorkspaceConfig(app, { mode: 'initial-config-only' });
  const scene = captureWorkspaceConfig(app, { mode: 'runtime-scene', dataPolicy: 'inline-live' });
  for (const config of [original, scene]) {
    expect(config.layers?.map((layer) => layer.id)).toEqual(['routes']);
    expect(config.layers?.[0]?.style?.strokeWidth).toBe(7);
  }
  const restored = await start(scene);
  expect(restored.width()).toBe(7);
  expect(restored.tools.list()).toHaveLength(1);
  const saved = tools.exportResults().filter((item) => item.id === 'm');
  expect(saved[0]).not.toHaveProperty('style');
  const receiver = await start(original);
  expect(receiver.tools.list()).toHaveLength(0);
  await receiver.app.layers.update('routes', { style: { strokeWidth: 8 } });
  await receiver.tools.importResults(saved);
  expect(receiver.width()).toBe(8);
});

it('protects a stale UI draft and saves a reloaded draft to the real result', async () => {
  const { app, host, tools, width } = await start();
  await tools.importResults([distance]);
  await flushPromises();
  host.querySelector<HTMLButtonElement>('[aria-label="Style settings Routes"]')?.click();
  await flushPromises();
  const field = () =>
    host.querySelector<HTMLInputElement>('.gis-ui-layer-style-dialog input[name="strokeWidth"]');
  const set = () => {
    const input = field();
    if (!input) throw Error('Missing width field');
    input.value = '5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set();
  expect(width()).toBe(3);
  await app.layers.update('routes', { style: { strokeWidth: 4 } });
  await flushPromises();
  const reload = host.querySelector<HTMLButtonElement>('.gis-ui-editor-conflict button');
  expect(reload).toBeTruthy();
  reload?.click();
  await flushPromises();
  expect(field()?.value).toBe('4');
  set();
  await flushPromises();
  host
    .querySelector<HTMLButtonElement>('.gis-ui-layer-style-dialog button[type="submit"]')
    ?.click();
  await flushPromises();
  expect(width()).toBe(5);
});
