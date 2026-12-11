import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import type { GISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createVueUI, loadWorkspaceConfig } from '@gis-kit/ui-vue';
import appConfig from './appConfig.json';
import { gridDemoConfig } from './grid-demo-config.js';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';
import { migrateSectorWorkspace } from './migrate-sector-workspace.js';
import 'ol/ol.css';
import '@gis-kit/ui-vue/style.css';
import './style.css';

const query = new URLSearchParams(location.search);
const sceneMode = query.get('workspace') === 'runtime-scene';
const gridDemo = query.get('demo') !== 'overview';
const workspaceMode = sceneMode ? 'scene' : 'workspace';
const workspaceStorageKey = `gis-kit.basic-vue.${workspaceMode}.${gridDemo ? 'grid.v2' : 'v1'}`;
const defaultConfig = parseGISAppConfig(appConfig);
const defaults = gridDemo ? gridDemoConfig(defaultConfig) : defaultConfig;
const saved = loadWorkspaceConfig(workspaceStorageKey, defaults);
function createApp(persistence = true) {
  return createGISApp({ id: 'basic-vue-example', name: 'GIS Runtime Example' })
    .use(createOLAdapter({ zoomControl: false }))
    .use(createOLExtensionsPlugin())
    .use(
      createVueUI(
        persistence
          ? {
              workspaceStorageKey,
              workspaceConfig: { mode: sceneMode ? 'runtime-scene' : 'initial-config-only' },
              prepareWorkspaceImport,
            }
          : {}
      )
    );
}

async function prepareWorkspaceImport(config: Readonly<GISAppConfig>): Promise<GISAppConfig> {
  const migrated = migrateSectorWorkspace(config);
  const candidate = createApp(false);
  try {
    await candidate.init(migrated);
    return migrated;
  } finally {
    await candidate.dispose();
  }
}
let app = createApp();
try {
  await app.init(saved === defaults ? defaults : migrateSectorWorkspace(saved));
  await app.mount('#app');
} catch (error) {
  await app.dispose();
  if (saved === defaults) throw error;
  const previous = loadWorkspaceConfig(workspaceStorageKey, defaults);
  const fallback = JSON.stringify(previous) === JSON.stringify(saved) ? defaults : previous;
  console.warn('Workspace could not be restored. Loading the previous configuration.', error);
  app = createApp();
  await app.init(fallback === defaults ? defaults : migrateSectorWorkspace(fallback));
  await app.mount('#app');
}

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void app.dispose();
  });
