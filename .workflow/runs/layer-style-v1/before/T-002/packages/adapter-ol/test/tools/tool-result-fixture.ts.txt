import { createGISApp } from '@gis-kit/gis-core';
import { afterEach, beforeEach, vi, onTestFinished } from 'vitest';
import Feature from 'ol/Feature.js';
import VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import { createOLAdapter, useOLMap, useOLTools } from '../../src/index.js';

export const line = {
  type: 'LineString',
  coordinates: [
    [0, 0],
    [100, 0],
    [100, 100],
  ],
};
export const red = { strokeColor: '#ef4444', strokeWidth: 5, lineDash: 'dashed' } as const;
export const result = (
  id: string,
  toolId = 'measure-distance',
  geometry: Record<string, unknown> = line
) => ({ id, toolId, geometry, projection: 'EPSG:3857' });
export const routes = ['A', 'B'].map((kind, i) => ({
  type: 'Feature',
  id: i ? 'measure-b' : 'route-a',
  properties: {
    kind,
    observed_at: '2026-12-0' + (i + 1) + 'T00:00:00Z',
    ...(i ? { gisToolId: 'measure-distance', value: 111.2, unit: 'm' } : {}),
  },
  geometry: {
    type: 'LineString',
    coordinates: [
      [0, i / 1000],
      [0.001, i / 1000],
    ],
  },
}));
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

export async function setup(mixed = false) {
  const app = createGISApp().use(createOLAdapter());
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = async () => {
    await app.dispose();
    host.remove();
  };

  onTestFinished(dispose);
  await app.init({
    map: { projection: 'EPSG:3857', center: [0, 0], zoom: 15 },
    ...(mixed
      ? {
          tools: {
            draw: { targets: { line: 'routes' } },
            measure: { targets: { distance: 'routes' } },
          },
          layers: [
            {
              id: 'routes',
              type: 'geojson',
              style: red,
              source: { type: 'inline', data: { type: 'FeatureCollection', features: routes } },
            },
          ],
        }
      : {}),
  });
  const map = useOLMap(app);
  map.setTarget(host);
  function find(id: string) {
    for (const layer of map.getLayers().getArray()) {
      if (!(layer instanceof VectorLayer)) continue;
      const feature = layer.getSource()?.getFeatureById(id);
      if (feature instanceof Feature) return { layer, feature };
    }
    throw Error('Missing feature ' + id);
  }
  return { app, map, host, tools: useOLTools(app), find, styles: (id: string) => actual(find(id)) };
}
function actual({ layer, feature }: { layer: VectorLayer<VectorSource>; feature: Feature }) {
  const styles = (feature.getStyleFunction() ?? layer.getStyleFunction())?.(feature, 1);
  if (!styles) return [];
  return Array.isArray(styles) ? styles : [styles];
}
