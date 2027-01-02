import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { toLonLat } from 'ol/proj.js';
import scene from './temporal-scene.json';
import 'ol/ol.css';

async function createScene() {
  const app = createGISApp().use(createOLAdapter({ tools: false, controls: false }));
  await app.init(parseGISAppConfig(scene));
  app.map.setTarget('map');
  app.map.updateSize();
  return app;
}

let app = await createScene();

// Console and browser-test entry point for this example only.
const temporal = {
  play: () => app.time.play(),
  pause: () => app.time.pause(),
  stop: () => app.time.stop(),
  seek: (ms: number) => app.time.seek(ms),
  setSpeed: (speed: number) => app.time.setSpeed(speed),
  setLoop: (loop: boolean) => app.time.setLoop(loop),
  read: () => app.time.getState(),
  selection: () => app.interactions.getSelection(),
  get map() {
    return useOLMap(app);
  },
  toLonLat,
  destroy: () => app.dispose(),
  async rebuild() {
    await app.dispose();
    app = await createScene();
  },
};
Object.assign(window, { temporal });
window.addEventListener('pagehide', () => void temporal.destroy(), { once: true });
if (import.meta.hot) import.meta.hot.dispose(() => void temporal.destroy());
