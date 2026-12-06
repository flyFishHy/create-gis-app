import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp } from '@gis-kit/gis-core';
import VectorLayer from 'ol/layer/Vector.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import { createOLAdapter, useOLMap } from '../../src/index.js';

const center = [0, 0] as const;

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

it('restores the committed source, selection and filter after a failed dataset write, then retries', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  try {
    await app.init({
      layers: [
        {
          id: 'points',
          type: 'geojson',
          source: {
            type: 'inline',
            data: {
              type: 'Feature',
              id: 'old-point',
              geometry: { type: 'Point', coordinates: [0, 0] },
              properties: { observed_at: '2026-12-05' },
            },
          },
        },
      ],
    });
    const layer = useOLMap(app).getLayers().item(0) as VectorLayer;
    const source = layer.getSource()!;
    const data = app.data.get('layer:points')!;
    const next = {
      type: 'Feature',
      id: 'new-point',
      geometry: { type: 'Point', coordinates: [1, 2] },
      properties: {},
    };
    const committed = app.layers.get('points')!;
    const timestamp = Date.UTC(2026, 11, 5);
    const filter = { field: 'observed_at', start: timestamp, end: timestamp };
    committed.setTimeFilter(filter);
    app.interactions.select({ feature: { layerId: 'points', id: 'old-point' } });
    const selection = app.interactions.getSelection();
    expect(selection?.id).toBe('old-point');
    const before = data.data;
    const version = committed.version;
    const previousFeature = source.getFeatureById('old-point');
    const read = vi.spyOn(GeoJSON.prototype, 'readFeatures');
    const observed = vi.fn();
    const snapshots = vi.fn();
    app.context.state.subscribe(snapshots);
    data.subscribe(observed);
    const failure = new Error('injected addFeatures failure');
    vi.spyOn(source, 'addFeatures').mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => data.update(next)).toThrow(failure);
    expect(read).toHaveBeenCalledOnce();
    expect(data.data).toBe(before);
    expect(source.getFeatures()).toEqual([previousFeature]);
    expect(committed.getTimeFilter()).toEqual(filter);
    expect(committed.version).toBe(version);
    expect(app.interactions.getSelection()).toEqual(selection);
    expect(observed).not.toHaveBeenCalled();
    expect(snapshots).not.toHaveBeenCalled();
    data.update(next);
    expect(read).toHaveBeenCalledTimes(2);
    expect(source.getFeatureById('new-point')).not.toBeNull();
    expect(committed.getTimeFilter()).toBeUndefined();
    expect(committed.version).toBe(version + 1);
    expect(app.interactions.getSelection()).toBeUndefined();
    expect(observed).toHaveBeenCalledExactlyOnceWith(next);
    expect(snapshots).toHaveBeenCalledOnce();
    const reference = app.exportScene();
    const live = app.exportScene({ dataPolicy: 'inline-live' });
    expect(reference.layers?.[0]?.source).toEqual({ type: 'inline', data: before });
    expect(live.layers?.[0]?.source).toEqual({ type: 'inline', data: next });
    expect(live.layers?.[0]?.source).not.toBe(reference.layers?.[0]?.source);
    expect(Object.isFrozen(next)).toBe(false);
    expect(app.context.state.snapshot().layers[0]).not.toHaveProperty('source');
  } finally {
    await app.dispose();
  }
});

it('detaches a partially added GeoJSON layer and releases its owned dataset', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  try {
    await app.init({ map: { center, zoom: 3 } });
    const layers = useOLMap(app).getLayers();
    const initial = layers.getLength();
    const failure = new Error('injected failure after layer insertion');
    const push = layers.push.bind(layers);
    vi.spyOn(layers, 'push').mockImplementationOnce((layer) => {
      push(layer);
      throw failure;
    });
    const config = {
      id: 'points',
      type: 'geojson',
      source: { type: 'inline', data: { type: 'FeatureCollection', features: [] } },
    };
    await expect(app.layers.add(config)).rejects.toBe(failure);
    expect(layers.getLength()).toBe(initial);
    expect(app.layers.has('points')).toBe(false);
    expect(app.data.get('layer:points')).toBeUndefined();
    await app.layers.add(config);
    expect(layers.getLength()).toBe(initial + 1);
  } finally {
    await app.dispose();
  }
});

it('releases all popups, listeners and the map target even if one popup cleanup throws', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  const target = document.body.appendChild(document.createElement('div'));
  const first = document.createElement('div');
  const second = document.createElement('div');
  const disconnect = vi.fn();
  try {
    await app.init({ map: { center, zoom: 3 } });
    const map = useOLMap(app);
    map.setTarget(target);
    const viewport = map.getViewport()!;
    expect(target.contains(viewport)).toBe(true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private element?: Element;
        observe(element: Element) {
          this.element = element;
        }
        disconnect() {
          disconnect(this.element);
          if (this.element === second) throw new Error('injected popup cleanup failure');
        }
      }
    );
    app.map.addPopupOverlay(first, { coordinate: center });
    app.map.addPopupOverlay(second, { coordinate: center });
    expect(map.getOverlays().getLength()).toBe(2);

    await expect(app.dispose()).rejects.toMatchObject({ code: 'APP_DISPOSE_FAILED' });
    expect(disconnect.mock.calls).toEqual([[second], [first]]);
    expect(map.getOverlays().getLength()).toBe(0);
    expect(map.getListeners('postrender') ?? []).toHaveLength(0);
    expect(map.getTargetElement()).toBeFalsy();
    expect(target.contains(viewport)).toBe(false);
  } finally {
    await app.dispose().catch(() => undefined);
    target.remove();
  }
});

it('rolls back an overlay if observing its element fails during setup', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  try {
    await app.init({ map: { center, zoom: 3 } });
    const map = useOLMap(app);
    const count = map.getListeners('postrender')?.length ?? 0;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {
          throw new Error('injected observer setup failure');
        }
        disconnect() {
          disconnect();
        }
      }
    );
    expect(() =>
      app.map.addPopupOverlay(document.createElement('div'), { coordinate: center })
    ).toThrow('injected observer setup failure');
    expect(disconnect).toHaveBeenCalledOnce();
    expect(map.getOverlays().getLength()).toBe(0);
    expect(map.getListeners('postrender') ?? []).toHaveLength(count);
  } finally {
    await app.dispose();
  }
});

it('updates the GeoJSON style descriptor for point, line, mixed and empty sources', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  const point = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [0, 0] },
    properties: {},
  };
  const line = {
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1, 1],
      ],
    },
    properties: {},
  };
  try {
    await app.init({
      layers: [{ id: 'shape', type: 'geojson', source: { type: 'inline', data: point } }],
    });
    const layer = app.layers.get('shape');
    const data = app.data.get('layer:shape');
    if (!layer || !data) throw new Error('Expected the GeoJSON layer and dataset');
    expect(layer.getStyleDescriptor?.()).toMatchObject({
      symbol: 'circle',
      editableProperties: expect.arrayContaining(['pointRadius']),
    });
    data.update(line);
    expect(layer.getStyleDescriptor?.()).toMatchObject({
      symbol: 'line',
      editableProperties: expect.arrayContaining(['lineCap']),
    });
    expect(layer.getStyleDescriptor?.()?.editableProperties).not.toContain('fillColor');
    data.update({ type: 'FeatureCollection', features: [point, line] });
    expect(layer.getStyleDescriptor?.()?.symbol).toBe('fill');
    data.update({ type: 'FeatureCollection', features: [] });
    expect(layer.getStyleDescriptor?.()).toBeUndefined();
  } finally {
    await app.dispose();
  }
});
