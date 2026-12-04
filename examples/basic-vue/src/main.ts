import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createVueUI, loadWorkspaceConfig } from '@gis-kit/ui-vue';
import appConfig from './appConfig.json';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';
import { migrateSectorWorkspace } from './migrate-sector-workspace.js';
import 'ol/ol.css';
import '@gis-kit/ui-vue/style.css';
import './style.css';

const workspaceStorageKey = 'gis-kit.basic-vue.workspace.v1';
const defaults = parseGISAppConfig(appConfig);
const saved = loadWorkspaceConfig(workspaceStorageKey, defaults);
function createApp() {
  return createGISApp({ id: 'basic-vue-example', name: 'GIS Runtime Example' })
    .use(createOLAdapter({ zoomControl: false }))
    .use(createOLExtensionsPlugin())
    .use(createVueUI({ workspaceStorageKey }));
}
let app = createApp();
try {
  await app.init(saved === defaults ? defaults : migrateSectorWorkspace(saved));
} catch (error) {
  if (saved === defaults) throw error;
  await app.dispose();
  localStorage.removeItem(workspaceStorageKey);
  console.warn('Saved workspace could not be restored. Loading the example configuration.', error);
  app = createApp();
  await app.init(defaults);
}

await app.mount('#app');

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void app.dispose();
  });
