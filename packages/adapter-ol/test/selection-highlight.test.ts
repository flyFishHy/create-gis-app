import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp } from '@gis-kit/gis-core';
import VectorLayer from 'ol/layer/Vector.js';
import Style from 'ol/style/Style.js';
import { createOLAdapter, useOLMap, useOLTools } from '../src/index.js';
import { OLSelectionHighlight } from '../src/interactions/selection-highlight.js';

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

const source = {
  type: 'inline',
  data: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'business',
        properties: {},
        geometry: { type: 'Point', coordinates: [0, 0] },
      },
    ],
  },
};

function markerStroke(overlay: OLSelectionHighlight) {
  const style = overlay.layer.getSource()?.getFeatures()[0].getStyle();
  if (!Array.isArray(style) || !(style[1] instanceof Style)) {
    throw new Error('Missing marker stroke');
  }
  return style[1].getStroke();
}

it('refreshes selected vector highlight without reselecting', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  await app.init({
    layers: [
      { id: 'first', type: 'geojson', source, highlightStyle: { strokeColor: '#abc' } },
      { id: 'second', type: 'geojson', source },
    ],
  });
  const map = useOLMap(app);
  const overlay = new OLSelectionHighlight(map, app);
  try {
    const layer = map
      .getLayers()
      .getArray()
      .find((item) => item.get('gisLayerId') === 'first');
    if (!(layer instanceof VectorLayer)) {
      throw new Error('Missing vector');
    }
    const before = layer.getStyle();
    const feature = layer.getSource().getFeatureById('business');
    const own = feature.getStyle();
    const selected = vi.fn();
    app.interactions.onSelect(selected);
    app.interactions.select({ feature: { layerId: 'first', id: 'business' } });
    expect(markerStroke(overlay)?.getColor()).toBe('#abc');
    selected.mockClear();
    await app.layers.update('second', { highlightStyle: { strokeColor: '#def' } });
    expect(markerStroke(overlay)?.getColor()).toBe('#abc');
    await app.layers.update('first', { visible: true, highlightStyle: { strokeWidth: 8 } });
    expect(markerStroke(overlay)?.getWidth()).toBe(8);
    expect(markerStroke(overlay)?.getColor()).toBe('#0284c7');
    await app.layers.update('first', { highlightStyle: null });
    expect(markerStroke(overlay)?.getWidth()).toBe(3);
    expect(selected).not.toHaveBeenCalled();
    expect(layer.getStyle()).toBe(before);
    expect(feature.getStyle()).toBe(own);
    overlay.dispose();
    await app.layers.update('first', { highlightStyle: { strokeWidth: 9 } });
    expect(markerStroke(overlay)?.getWidth()).toBe(3);
  } finally {
    overlay.dispose();
    await app.dispose();
  }
});

it('resolves drawing and measurement selection strokes from their own layers', async () => {
  const app = createGISApp().use(createOLAdapter({ controls: false, interactions: false }));
  await app.init({});
  const tools = useOLTools(app);
  const overlay = new OLSelectionHighlight(useOLMap(app), app);
  try {
    await tools.importResults([
      {
        id: 'point',
        toolId: 'draw-point',
        projection: 'EPSG:3857',
        geometry: { type: 'Point', coordinates: [0, 0] },
      },
      {
        id: 'distance',
        toolId: 'measure-distance',
        projection: 'EPSG:3857',
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [100, 0],
          ],
        },
      },
    ]);
    for (const [id, layerId] of [
      ['point', 'ol-tools:draw-point'],
      ['distance', 'ol-tools:measure-distance'],
    ]) {
      tools.select(id);
      const initial = markerStroke(overlay)?.getColor();
      await app.layers.update(layerId, { highlightStyle: { strokeColor: '#00ff00' } });
      expect(markerStroke(overlay)?.getColor()).toBe('#00ff00');
      expect(tools.selected()).toBe(id);
      await app.layers.update(layerId, { highlightStyle: null });
      expect(markerStroke(overlay)?.getColor()).toBe(initial);
    }
  } finally {
    overlay.dispose();
    await app.dispose();
  }
});
