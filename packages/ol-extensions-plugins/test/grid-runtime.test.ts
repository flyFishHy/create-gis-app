import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { createGISApp } from '@gis-kit/gis-core';
import type { GISApp, GISPlugin, LayerConfig } from '@gis-kit/gis-core';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import type { GridAggregateOptions, GridResult } from '@gis-kit/spatial-analysis';
import type { GridStyle } from '@gis-kit/ol-extensions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGridWebGLPlugin, createOLExtensionsPlugin } from '../src/index.js';
import type { GridLayerConfig } from '../src/index.js';

const native = vi.hoisted(() => ({
  afterLoad: vi.fn<(signal?: AbortSignal) => Promise<void>>(),
  initialization: vi.fn(),
  release: vi.fn(),
  recolor: vi.fn(),
  select: vi.fn<(index: { ix: number; iy: number }, key: string | undefined) => boolean>(),
  highlight: vi.fn(),
  paintHighlight: vi.fn(),
  pick: vi.fn(),
}));

vi.mock('@gis-kit/ol-extensions', async (importOriginal) => {
  const source = await importOriginal<typeof import('@gis-kit/ol-extensions')>();
  const { default: Layer } = await import('ol/layer/Layer.js');
  class SimulatedGrid extends Layer {
    private style: GridStyle;
    private result?: GridResult;
    private filter?: string;
    constructor({ style = {} }: { style?: GridStyle }) {
      super({});
      this.style = style;
      native.initialization();
    }
    async setData(
      input: { kind: 'geojson'; data: unknown },
      settings: GridAggregateOptions,
      options?: { signal?: AbortSignal }
    ) {
      await native.afterLoad(options?.signal);
      this.result = aggregateGrid(input, settings);
    }
    getDataStats() {
      return this.result?.stats;
    }
    getGridBounds() {
      return this.result?.bounds;
    }
    getMetricFields() {
      return ['pointCount', ...(this.result?.metrics.map(({ metric }) => metric.id) ?? [])];
    }
    getFieldObservations(field: string) {
      const raw = this.result?.metrics.find(({ metric }) => metric.id === field)?.values;
      return raw && Array.from(raw, (value) => (Number.isFinite(value) ? value : null));
    }
    getFieldValues(field: string) {
      return (this.getFieldObservations(field) ?? []).filter((value) => value !== null);
    }
    readonly pick = native.pick;
    readonly setHighlight = native.highlight;
    readonly setHighlightStyle = native.paintHighlight;
    readonly canSelectCell = native.select;
    getBaseStyle() {
      return {
        fillColor: this.style.fillColor ?? '#2563eb',
        fillOpacity: this.style.fillOpacity ?? 0.8,
        strokeColor: this.style.strokeColor ?? '#334155',
        strokeOpacity: this.style.strokeOpacity ?? 0,
        strokeWidth: this.style.strokeWidth ?? 1,
      };
    }
    getLegendFilter() {
      return this.filter;
    }
    setLegendFilter(id?: string) {
      this.filter = id;
    }
    async setStyle(style: GridStyle) {
      native.recolor(style);
      this.style = { ...this.style, ...style };
      if (style.legend === null) {
        this.filter = undefined;
      }
    }
    protected override disposeInternal() {
      native.release();
      super.disposeInternal();
    }
  }
  return { ...source, GridWebGLLayer: SimulatedGrid };
});

const grid = {
  id: 'grid',
  type: 'grid-webgl',
  source: {
    type: 'inline',
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { signal: -80 },
          geometry: { type: 'Point', coordinates: [0.001, 0.001] },
        },
        {
          type: 'Feature',
          properties: { signal: -90 },
          geometry: { type: 'Point', coordinates: [0.0015, 0.0015] },
        },
        {
          type: 'Feature',
          properties: { signal: null },
          geometry: { type: 'Point', coordinates: [0.01, 0.01] },
        },
      ],
    },
  },
  options: {
    grid: { crs: 'EPSG:3857', cellSize: 200 },
    metrics: [{ id: 'mean', field: 'signal', operation: 'avg' }],
    opacity: 0.8,
  },
  style: { fillColor: '#ffaa00' },
  legend: {
    type: 'category',
    field: 'mean',
    items: [{ id: 'expected', label: 'Expected mean', value: -85, color: '#44aacc' }],
  },
} satisfies GridLayerConfig & LayerConfig;

const apps: GISApp[] = [];
function createApp(plugin: GISPlugin = createOLExtensionsPlugin()): GISApp {
  const app = createGISApp()
    .use(plugin)
    .use(createOLAdapter({ tools: false }));
  apps.push(app);
  return app;
}

beforeEach(() => {
  native.initialization.mockClear();
  native.release.mockClear();
  native.afterLoad.mockReset();
  native.recolor.mockClear();
  native.select.mockReset();
  native.highlight.mockClear();
  native.pick.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.dispose()));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([createGridWebGLPlugin, createOLExtensionsPlugin])(
  'registers grid and consumes SDK observations through plugin %#',
  async (createPlugin) => {
    const app = createApp(createPlugin());
    await app.init({ layers: [grid] });
    const layer = app.layers.get(grid.id);
    expect(layer?.getFields()).toEqual([
      { name: 'pointCount', type: 'number' },
      { name: 'mean', type: 'number' },
    ]);
    expect(layer?.getFieldObservations('mean')).toEqual([-85, null]);
    expect(layer?.getStyleDescriptor?.()?.symbol).toBe('fill');
    expect(app.layers.getDataLocation('grid')).toEqual({
      extent: [0, 0, 1200, 1200],
      projection: 'EPSG:3857',
    });
  }
);

it('keeps duplicate and opt-out registry semantics', async () => {
  const duplicate = createApp().use(createGridWebGLPlugin());
  await expect(duplicate.init({ layers: [] })).rejects.toThrow(/grid-webgl/i);
  const excluded = createApp(createOLExtensionsPlugin({ grid: false }));
  await expect(excluded.init({ layers: [grid] })).rejects.toMatchObject({
    code: 'LAYER_TYPE_NOT_FOUND',
  });
  expect(native.initialization).not.toHaveBeenCalled();
});

it('maps one grid hit to Core identity and rejects stale feature keys', async () => {
  const app = createApp();
  await app.init({ layers: [grid] });
  const key = '1/0:0';
  native.pick.mockReturnValue({
    hits: [{ cell: { id: '0:0' }, properties: { pointCount: 2, mean: -85 }, featureKey: key }],
  });
  native.select.mockImplementation((_index, featureKey) => featureKey === key);
  const [hit] =
    (await app.layers.identify(grid.id, {
      coordinate: [100, 100],
      pixel: [10, 10],
      projection: 'EPSG:3857',
      resolution: 2,
      signal: new AbortController().signal,
    })) ?? [];
  expect(hit).toMatchObject({
    layerId: grid.id,
    id: '0:0',
    featureKey: key,
    geometryType: 'Polygon',
  });
  expect(app.layers.canSelectFeature({ ...hit, featureKey: '0/0:0' })).toBe(false);
  app.interactions.select({ feature: hit });
  expect(native.highlight).toHaveBeenLastCalledWith({ ix: 0, iy: 0 });
  expect(app.layers.get(grid.id)?.getFieldValues('mean')).toEqual([-85]);
});

it.each<[Partial<LayerConfig>, string]>([
  [{ options: { ...grid.options, grid: { crs: 'EPSG:4326', cellSize: 100 } } }, 'options.grid.crs'],
  [{ options: { ...grid.options, interval: 1 } }, 'options.interval'],
  [{ source: { type: 'url', url: 'file:///secret' } }, 'source.url'],
  [
    { source: { type: 'inline', data: { type: 'FeatureCollection', features: [], crs: {} } } },
    'source.data',
  ],
  [{ style: { pointRadius: 4 } }, 'style.pointRadius'],
  [{ legend: { ...grid.legend, field: 'missing' } }, 'legend.field'],
  [
    { legend: { ...grid.legend, items: [{ id: 'text', label: 'Text', value: '0' }] } },
    'legend.items[0].values',
  ],
])('rejects invalid configuration before WebGL %# %s', async (patch, path) => {
  await expect(createApp().init({ layers: [{ ...grid, ...patch }] })).rejects.toMatchObject({
    code: 'CONFIG_INVALID',
    detail: { path: 'layers[0].' + path },
  });
  expect(native.initialization).not.toHaveBeenCalled();
});

it('rejects foreign projections and releases a failed load', async () => {
  await expect(
    createApp().init({ map: { projection: 'EPSG:4326' }, layers: [grid] })
  ).rejects.toThrow();
  expect(native.initialization).not.toHaveBeenCalled();
  native.afterLoad.mockRejectedValueOnce(new Error('load failed'));
  const app = createApp();
  await expect(app.init({ layers: [grid] })).rejects.toThrow();
  expect(native.release).toHaveBeenCalledOnce();
});

it('passes shutdown cancellation to the active load and releases only once', async () => {
  const app = createApp();
  await app.init({});
  native.afterLoad.mockImplementationOnce(
    (signal) =>
      new Promise<void>((_resolve, reject) => {
        if (!signal) {
          reject(new Error('Grid factory did not pass the creation signal'));
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
  );
  const cancelled = expect(app.layers.add(grid)).rejects.toMatchObject({ code: 'APP_DISPOSED' });
  await vi.waitFor(() => expect(native.afterLoad).toHaveBeenCalledOnce());
  const signal = native.afterLoad.mock.calls[0][0];
  await Promise.all([cancelled, app.dispose()]);
  expect(signal?.aborted).toBe(true);
  expect(app.layers.has(grid.id)).toBe(false);
  expect(native.release).toHaveBeenCalledOnce();
});

it('times out an unfinished Grid creation and allows a subsequent add', async () => {
  const app = createApp(createGridWebGLPlugin({ loadTimeoutMs: 25 }));
  await app.init({});
  native.afterLoad.mockImplementationOnce(
    (signal) =>
      new Promise<void>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
  );
  await expect(app.layers.add(grid)).rejects.toThrow('Grid layer creation exceeded its deadline');
  expect(native.afterLoad.mock.calls[0][0]?.reason).toMatchObject({ code: 'TIMEOUT' });
  expect(app.layers.has(grid.id)).toBe(false);
  expect(native.release).toHaveBeenCalledOnce();
  await app.layers.add(grid);
  expect(app.layers.has(grid.id)).toBe(true);
});

it('restores committed style and filter if a public OL setter fails', async () => {
  const app = createApp();
  await app.init({ layers: [grid] });
  const layer = app.layers.get(grid.id);
  expect(layer?.supportsLegendFilter()).toBe(true);
  layer?.setLegendFilter('expected');
  const physical = useOLMap(app).getLayers().item(0);
  vi.spyOn(physical, 'setZIndex').mockImplementationOnce(() => {
    throw new Error('setter fault');
  });
  await expect(
    app.layers.update(grid.id, { style: { fillColor: '#000' }, legend: null, zIndex: 19 })
  ).rejects.toThrow();
  expect(native.recolor).toHaveBeenCalledTimes(2);
  expect(layer?.getLegendFilter()).toBe('expected');
  expect(layer?.style?.fillColor).toBe('#ffaa00');
  await expect(
    app.layers.update(grid.id, { expectedVersion: -1, title: 'Stale' })
  ).rejects.toThrow();
  await expect(app.layers.update(grid.id, { options: { grid: { cellSize: 10 } } })).rejects.toThrow(
    /grid/
  );
  await app.layers.update(grid.id, { style: { strokeWidth: 4 }, options: { opacity: 0.4 } });
  expect(layer?.style?.fillColor).toBe('#2563eb');
  expect(app.exportScene().layers?.[0]?.options).toEqual({ ...grid.options, opacity: 0.4 });
  expect(() => app.exportScene({ dataPolicy: 'inline-live' })).toThrow(/live source/i);
});

it('updates WebGL highlight without rebuilding data', async () => {
  const app = createApp();
  const original = { strokeColor: '#123456' };
  await app.init({ layers: [{ ...grid, highlightStyle: original }] });
  native.recolor.mockClear();
  native.afterLoad.mockClear();
  await app.layers.update('grid', { highlightStyle: { strokeWidth: 7 } });
  expect(native.paintHighlight).toHaveBeenLastCalledWith({ strokeWidth: 7 });
  await app.layers.update('grid', { highlightStyle: null });
  expect(native.paintHighlight).toHaveBeenLastCalledWith(null);
  expect(native.recolor).not.toHaveBeenCalled();
  expect(native.afterLoad).not.toHaveBeenCalled();
  expect(app.layers.get('grid')?.highlightStyle).toBeUndefined();
});
