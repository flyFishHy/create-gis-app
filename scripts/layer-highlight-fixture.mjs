import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins';
import { createVueUI, captureWorkspaceConfig } from '@gis-kit/ui-vue';
import 'ol/ol.css';
import '@gis-kit/ui-vue/style.css';

function source(coordinates) {
  return {
    type: 'inline',
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'point',
          properties: { cell: 'tower', azimuth: 0, frequency: 3500, signal: -80 },
          geometry: { type: 'Point', coordinates },
        },
      ],
    },
  };
}

export async function setup() {
  const app = createGISApp()
    .use(createOLAdapter({ controls: false, tools: false }))
    .use(createOLExtensionsPlugin())
    .use(createVueUI());
  const host = globalThis.document.querySelector('main');
  await app.init({
    map: { center: [0, 0], zoom: 17 },
    layers: [
      { id: 'roads', title: 'Roads', type: 'geojson', source: source([0, 0]) },
      {
        id: 'grid',
        type: 'grid-webgl',
        source: source([0.001, 0.001]),
        options: {
          grid: { crs: 'EPSG:3857', cellSize: 200 },
          metrics: [{ id: 'mean', field: 'signal', operation: 'avg' }],
        },
      },
      {
        id: 'sector',
        type: 'sector-webgl',
        source: source([0, 0]),
        options: {
          fields: { id: 'cell', azimuth: 'azimuth', frequency: 'frequency' },
          geometry: { radius: 100 },
        },
      },
    ],
  });
  await app.mount(host);
  const map = useOLMap(app);
  map.updateSize();
  map.renderSync();
  app.interactions.select({ feature: { layerId: 'roads', id: 'point' } });
  const saved = () =>
    captureWorkspaceConfig(app, { mode: 'runtime-scene' }).layers.find(
      (item) => item.id === 'roads'
    )?.highlightStyle ?? null;
  return { app, map, saved };
}

function trackUploads() {
  const prototype = globalThis.WebGL2RenderingContext.prototype;
  const calls = [];
  const originals = new Map();
  for (const key of ['bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D']) {
    const original = prototype[key];
    originals.set(key, original);
    prototype[key] = function (...args) {
      calls.push(key);
      return original.apply(this, args);
    };
  }
  return {
    calls,
    stop() {
      for (const [key, original] of originals) {
        prototype[key] = original;
      }
    },
  };
}

function countGreen(map) {
  map.renderSync();
  let total = 0;
  for (const canvas of map.getViewport().querySelectorAll('canvas')) {
    const gl = canvas.getContext('webgl2');
    if (!gl) {
      continue;
    }
    const data = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset] < 20 && data[offset + 1] > 200 && data[offset + 2] < 20) {
        total++;
      }
    }
  }
  return total;
}

export async function probe({ app, map }, id) {
  const view = map.getView();
  view.setRotation(0);
  view.setResolution(1);
  view.setCenter([0, 0]);
  map.renderSync();
  const coordinate = id === 'grid' ? [100, 100] : [0, 50];
  const [hit] = await app.layers.identify(id, {
    coordinate,
    pixel: map.getPixelFromCoordinate(coordinate),
    projection: 'EPSG:3857',
    resolution: view.getResolution(),
    signal: new globalThis.AbortController().signal,
  });
  if (!hit) {
    throw new Error('Missing ' + id + ' hit at ' + coordinate);
  }
  app.interactions.select({ feature: hit });
  const before = countGreen(map);
  const uploads = trackUploads();
  const paint = (strokeWidth) =>
    app.layers.update(id, { highlightStyle: { strokeColor: '#00ff00', strokeWidth } });
  try {
    await paint(2);
    const thin = countGreen(map);
    await paint(10);
    const thick = countGreen(map);
    const calls = uploads.calls.slice();
    uploads.stop();
    let thinEdge;
    if (id === 'grid') {
      view.setRotation(Math.PI / 6);
      view.setResolution(12);
    } else {
      // Five CSS pixels beyond the viewport exceeds the old fixed 3.5 px culling padding.
      view.setCenter([0, -(map.getSize()[1] / 2 + 5) * view.getResolution()]);
      await paint(3);
      thinEdge = countGreen(map);
      await paint(14);
    }
    const edge = countGreen(map);
    await app.layers.update(id, { highlightStyle: null });
    const cleared = countGreen(map);
    return {
      before,
      thin,
      thick,
      thinEdge,
      edge,
      cleared,
      calls,
      selected: app.interactions.getSelection()?.layerId,
    };
  } finally {
    uploads.stop();
  }
}
