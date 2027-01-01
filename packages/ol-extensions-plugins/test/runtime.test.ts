import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { createGISApp } from '@gis-kit/gis-core';
import type { GISApp, GISAppConfig, GISPlugin, LayerConfig } from '@gis-kit/gis-core';
import type { SectorLayerOptions, SectorStyle } from '@gis-kit/ol-extensions';
import Layer from 'ol/layer/Layer.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateSectorWorkspace } from '../../../examples/basic-vue/src/migrate-sector-workspace.js';
import { captureWorkspaceConfig } from '../../ui-vue/src/workspace-config.js';
import { createOLExtensionsPlugin, createSectorWebGLPlugin } from '../src/index.js';
import type { SectorLayerConfig } from '../src/index.js';

const native = vi.hoisted(() => ({
  constructed: vi.fn(),
  load: vi.fn(),
  style: vi.fn(),
  pick: vi.fn(),
  highlight: vi.fn(),
  paintHighlight: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock('@gis-kit/ol-extensions', () => ({
  SectorWebGLLayer: class extends Layer {
    private style: SectorStyle;
    constructor(options: SectorLayerOptions) {
      super({});
      native.constructed(options);
      this.style = options.style ?? {};
    }
    readonly setData = native.load;
    readonly pick = native.pick;
    readonly setHighlight = native.highlight;
    readonly setHighlightStyle = native.paintHighlight;
    getFrequencyValues() {
      return [1800, 3500];
    }
    getFrequencyObservations() {
      return [3500, 3500, 1800];
    }
    getBaseStyle() {
      const { fillColor = '#2563eb', strokeWidth = 1 } = this.style;
      return { fillColor, strokeWidth };
    }
    async setStyle(patch: SectorStyle, signal?: AbortSignal) {
      await native.style(patch, signal);
      this.style = { ...this.style, ...patch };
    }
    protected override disposeInternal() {
      native.dispose();
      super.disposeInternal();
    }
  },
}));

const sector: SectorLayerConfig = {
  id: 'sector',
  type: 'sector-webgl',
  source: { type: 'url', url: './cells.json', extent: [0, 1, 2, 3] },
  options: { opacity: 0.8, fields: { azimuth: 'bearing', frequency: 'band' } },
};

const classification = {
  id: 'bands',
  type: 'category',
  field: 'band',
  items: [{ id: 'primary', label: 'Primary bands', values: [3500, 1800], color: '#ff0000' }],
} as const;

const single = {
  id: 'single',
  type: 'category',
  useLayerStyle: true,
  items: [{ id: 'default', label: 'Single symbol' }],
} as const;

const apps: GISApp[] = [];
function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createApp(plugin: GISPlugin = createOLExtensionsPlugin()): GISApp {
  const app = createGISApp()
    .use(plugin)
    .use(createOLAdapter({ tools: false }));
  apps.push(app);
  return app;
}

beforeEach(() => {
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
  vi.useRealTimers();
});

describe('registration and configuration', () => {
  it.each([createOLExtensionsPlugin, createSectorWebGLPlugin])(
    'installs plugin %# after its adapter',
    async (createPlugin) => {
      const app = createApp(createPlugin());
      await app.init({ layers: [sector] });
      expect(app.layers.get(sector.id)?.getFields()).toEqual([{ name: 'band', type: 'number' }]);
      expect(app.layers.getOpacity(sector.id)).toBe(0.8);
      expect(app.layers.getDataLocation(sector.id)).toEqual({
        extent: [0, 1, 2, 3],
        projection: 'EPSG:4326',
      });
      expect(native.load).toHaveBeenCalledWith('./cells.json');
    }
  );

  it('requires the adapter and prevents a duplicate registration', async () => {
    const missing = createGISApp().use(createOLExtensionsPlugin());
    apps.push(missing);
    await expect(missing.init({ layers: [sector] })).rejects.toMatchObject({
      code: 'PLUGIN_DEPENDENCY_MISSING',
    });
    const duplicate = createApp().use(createSectorWebGLPlugin());
    await expect(duplicate.init({ layers: [sector] })).rejects.toThrow(/sector-webgl/i);
    expect(native.constructed).not.toHaveBeenCalled();
  });

  it('can disable Sector in the collection', async () => {
    await expect(
      createApp(createOLExtensionsPlugin({ sector: false })).init({ layers: [sector] })
    ).rejects.toMatchObject({ code: 'LAYER_TYPE_NOT_FOUND' });
    expect(native.constructed).not.toHaveBeenCalled();
  });

  it('creates layers with different fields, geometries and source types', async () => {
    const data = { type: 'FeatureCollection', features: [null] };
    const second: SectorLayerConfig = {
      id: 'second',
      type: 'sector-webgl',
      source: { type: 'inline', data },
      options: {
        fields: { azimuth: 'heading', frequency: 'channel', id: 'cell' },
        geometry: { radius: 30, angles: [80, 40] },
      },
    };
    const app = createApp();
    await app.init({ layers: [sector, second] });
    expect(native.load).toHaveBeenNthCalledWith(2, data);
    expect(native.constructed).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ geometry: { radius: 100, ringGap: 30, maxRings: 3, angles: [60] } })
    );
    expect(native.constructed).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        fields: second.options.fields,
        geometry: { radius: 30, ringGap: 30, maxRings: 3, angles: [80, 40] },
      })
    );
    expect(app.layers.getDataLocation('second')).toBeUndefined();
    expect(app.layers.get('second')?.getFields()).toEqual([{ name: 'channel', type: 'number' }]);
    await app.layers.update('second', { options: { opacity: 0.4 } });
    await expect(app.layers.update('second', { options: { opacity: 2 } })).rejects.toThrow();
    const scene = app.exportScene();
    expect(scene.layers?.[0]?.source).toEqual(sector.source);
    expect(scene.layers?.[1]).toMatchObject({
      source: { type: 'inline', data },
      options: {
        opacity: 0.4,
        fields: second.options.fields,
        geometry: { radius: 30, angles: [80, 40] },
      },
    });
    const restored = createApp();
    await restored.init(JSON.parse(JSON.stringify(scene)));
    expect(restored.layers.getOpacity('second')).toBe(0.4);
    expect(restored.exportScene()).toEqual(scene);
    expect(() => app.exportScene({ dataPolicy: 'inline-live' })).toThrow(
      /cannot export its live source/i
    );
  });

  it('exposes repeated observations separately from frequency candidates', async () => {
    const app = createApp();
    await app.init({ layers: [sector] });
    const layer = app.layers.get(sector.id);
    expect(layer?.getFieldValues('band')).toEqual([1800, 3500]);
    expect(layer?.getFieldObservations('band')).toEqual([3500, 3500, 1800]);
    expect(layer?.getFieldObservations('frequency')).toBeUndefined();
  });

  it.each<[Partial<LayerConfig>, string]>([
    [{ options: { fields: { frequency: 'band' } } }, 'options.fields.azimuth'],
    [{ options: { ...sector.options, geometry: { radius: 0 } } }, 'options.geometry.radius'],
    [{ options: { ...sector.options, opacity: 2 } }, 'options.opacity'],
    [{ options: { ...sector.options, raduis: 100 } }, 'options.raduis'],
    [{ source: { type: 'url', url: './cells.json', extent: [2, 0, 1, 3] } }, 'source.extent'],
    [{ source: { type: 'inline', data: { type: 'FeatureCollection' } } }, 'source.data'],
    [{ source: { type: 'url', url: '   ' } }, 'source.url'],
  ])('rejects malformed config before creation with path %s %s', async (patch, field) => {
    await expect(createApp().init({ layers: [{ ...sector, ...patch }] })).rejects.toMatchObject({
      code: 'CONFIG_INVALID',
      detail: { path: `layers[0].${field}` },
    });
    expect(native.constructed).not.toHaveBeenCalled();
  });

  it('rejects other map projections before creating the layer', async () => {
    await expect(
      createApp().init({ map: { projection: 'EPSG:4326' }, layers: [sector] })
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('EPSG:3857') },
    });
    expect(native.constructed).not.toHaveBeenCalled();
  });

  it('isolates the same layer id in two apps and rejects initialization-only updates', async () => {
    const first = createApp();
    const second = createApp();
    await first.init({ layers: [sector] });
    await second.init({ layers: [sector] });
    expect(useOLMap(first).getLayers().item(0)).not.toBe(useOLMap(second).getLayers().item(0));
    await expect(
      second.layers.update(sector.id, { options: { geometry: { radius: 20 } } })
    ).rejects.toThrow(/geometry/);
    await first.dispose();
    await first.dispose();
    expect(native.dispose).toHaveBeenCalledOnce();
    await second.layers.setOpacity(sector.id, 0.2);
    expect(second.layers.getOpacity(sector.id)).toBe(0.2);
  });
});

describe('example workspace migration', () => {
  it('migrates nested old layers and retains ids and settings through a workspace round trip', async () => {
    const legacy: GISAppConfig = {
      layers: [
        {
          id: 'group',
          type: 'GROUP',
          children: [
            {
              ...sector,
              source: { url: './legacy.json' },
              options: { opacity: 0.7 },
              style: { fillColor: '#ff0000' },
              legends: [
                {
                  id: 'old',
                  type: 'category',
                  items: [{ id: '3500', label: 'Old band', color: '#ff0000' }],
                },
                single,
              ],
              activeLegendId: 'old',
              defaultLegendId: 'single',
            },
          ],
        },
      ],
    };
    const migrated = migrateSectorWorkspace(legacy);
    expect(migrateSectorWorkspace(migrated)).toEqual(migrated);
    const app = createApp();
    await app.init(migrated);
    const saved = captureWorkspaceConfig(app).layers?.[0]?.children?.[0];
    expect(saved).toMatchObject({
      activeLegendId: 'old',
      defaultLegendId: 'single',
      source: { type: 'url', url: './legacy.json' },
      options: {
        opacity: 0.7,
        fields: { azimuth: 'azimuth', frequency: 'frequency', id: 'cellId' },
        geometry: { radius: 100, ringGap: 30, maxRings: 3, angles: [60] },
      },
      style: { fillColor: '#ff0000' },
      legends: [
        { id: 'old', field: 'frequency', items: [{ id: '3500', values: [3500] }] },
        { id: 'single' },
      ],
    });
  });

  it('leaves current configs and their ambiguous legends untouched', async () => {
    const { field: _field, ...legend } = classification;
    const config = { layers: [{ ...sector, legend }] };
    const migrated = migrateSectorWorkspace(config);
    expect(migrated).toEqual(config);
    await expect(createApp().init(migrated)).rejects.toThrow(/category legends on "band"/);
  });
});
describe('sector style and lifecycle', () => {
  it('awaits style commits and rejects a queued stale version', async () => {
    const app = createApp();
    await app.init({ layers: [sector] });
    const layer = await app.layers.add({ ...sector, id: 'dynamic' });
    const pending = deferred();
    const started = deferred();
    native.style.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const version = layer.version;
    const update = layer.update({
      expectedVersion: version,
      style: { fillColor: '#ff0000' },
      legend: classification,
    });
    const stale = expect(
      layer.update({ expectedVersion: version, style: { strokeWidth: 3 } })
    ).rejects.toMatchObject({ code: 'APP_INVALID_STATE', stage: 'layer-update' });
    await started.promise;
    expect(layer.version).toBe(version);
    expect(layer.legendConfig).toBeUndefined();
    pending.resolve();
    await update;
    await stale;
    expect(layer.version).toBe(version + 1);
    expect(layer.legendConfig?.items?.[0]?.id).toBe('primary');
    expect(native.style).toHaveBeenCalledOnce();
    expect(native.style.mock.calls[0]?.[0]).toMatchObject({
      fillColor: '#ff0000',
      legend: {
        type: 'category',
        field: 'band',
        items: [
          { value: 1800, color: '#ff0000' },
          { value: 3500, color: '#ff0000' },
        ],
      },
    });
  });

  it.each([
    { ...classification, field: 'other' },
    ...['3500', true, 0].map((value) => ({
      ...classification,
      items: [{ ...classification.items[0], values: [value] }],
    })),
    {
      id: 'interval',
      type: 'interval' as const,
      field: 'band',
      ranges: [{ id: 'first', min: 0, max: 4000, color: '#ff0000' }],
    },
  ])('rejects unsupported active legends %#', async (legend) => {
    const app = createApp();
    await app.init({ layers: [{ ...sector, legend: classification }] });
    const layer = app.layers.get(sector.id);
    const version = layer?.version;
    await expect(app.layers.update(sector.id, { legend })).rejects.toThrow(/Sector/);
    expect(native.style).not.toHaveBeenCalled();
    expect(layer?.version).toBe(version);
    expect(layer?.legendConfig?.field).toBe('band');
  });

  it('keeps inactive edits in Core and rejects an unsupported activation', async () => {
    const app = createApp();
    await app.init({
      layers: [{ ...sector, legends: [classification, single], activeLegendId: 'bands' }],
    });
    const layer = app.layers.get(sector.id);
    const other = { ...classification, id: 'other', field: 'unknown' };
    await app.layers.update(sector.id, { legends: [classification, single, other] });
    expect(native.style).not.toHaveBeenCalled();
    const version = layer?.version;
    await expect(app.layers.update(sector.id, { activeLegendId: 'other' })).rejects.toThrow(
      /category legends/
    );
    expect(layer?.activeLegendId).toBe('bands');
    expect(layer?.version).toBe(version);
  });

  it('restores omitted style fields and clears palette for single symbol', async () => {
    const app = createApp();
    await app.init({
      layers: [
        { ...sector, style: { fillColor: '#ff0000', strokeWidth: 3 }, legend: classification },
      ],
    });
    await app.layers.update(sector.id, { style: { strokeWidth: 4, fillColor: '#ff0000' } });
    expect(native.style.mock.calls[0]?.[0]).toEqual({ strokeWidth: 4 });
    await app.layers.update(sector.id, { style: {}, legend: single });
    expect(native.style.mock.calls[1]?.[0]).toEqual({
      fillColor: undefined,
      strokeWidth: undefined,
      legend: null,
    });
    expect(app.layers.get(sector.id)?.legend?.items?.[0]?.color).toBe('#2563eb');
    await app.layers.update(sector.id, { legend: null });
    expect(app.layers.get(sector.id)?.legendConfig).toBeUndefined();
    expect(native.style).toHaveBeenCalledTimes(2);
  });

  it('retains style and version on renderer rejection and restores writes on setter failure', async () => {
    const app = createApp();
    await app.init({
      layers: [{ ...sector, style: { fillColor: '#00ff00' }, legend: classification }],
    });
    const state = app.layers.get(sector.id);
    const version = state?.version;
    native.style.mockRejectedValueOnce(new Error('upload failed'));
    await expect(app.layers.update(sector.id, { style: { fillColor: '#0000ff' } })).rejects.toThrow(
      'upload failed'
    );
    const layer = useOLMap(app).getLayers().item(0);
    const originalSetOpacity = layer.setOpacity.bind(layer);
    vi.spyOn(layer, 'setOpacity').mockImplementationOnce((opacity) => {
      originalSetOpacity(opacity);
      throw new Error('setter failed');
    });
    await expect(
      app.layers.update(sector.id, {
        options: { opacity: 0.3 },
        style: { fillColor: '#0000ff' },
        legend: null,
      })
    ).rejects.toThrow('setter failed');
    expect(layer.getOpacity()).toBe(0.8);
    expect(native.style.mock.lastCall?.[0]).toMatchObject({
      fillColor: '#00ff00',
      legend: { field: 'band' },
    });
    expect(state?.style?.fillColor).toBe('#00ff00');
    expect(state?.version).toBe(version);
  });

  it('reports rollback failure with the common setter error as cause', async () => {
    const app = createApp();
    await app.init({ layers: [sector] });
    const layer = useOLMap(app).getLayers().item(0);
    const setterError = new Error('setter failed');
    const rollbackError = new Error('rollback failed');
    vi.spyOn(layer, 'setOpacity').mockImplementationOnce(() => {
      throw setterError;
    });
    native.style.mockResolvedValueOnce(undefined).mockRejectedValueOnce(rollbackError);
    await expect(
      app.layers.update(sector.id, { style: { fillColor: '#ff0000' }, options: { opacity: 0.2 } })
    ).rejects.toMatchObject({ cause: setterError, errors: [rollbackError] });
  });

  it('drops an update when removal aborts between styling and common writes', async () => {
    const app = createApp();
    await app.init({ layers: [sector] });
    const state = app.layers.get(sector.id);
    const version = state?.version;
    const original = useOLMap(app).getLayers().item(0);
    const setOpacity = vi.spyOn(original, 'setOpacity');
    let removal: Promise<void> | undefined;
    native.style.mockImplementationOnce(() => {
      removal = app.layers.remove(sector.id);
    });
    await expect(
      app.layers.update(sector.id, { style: { fillColor: '#ff0000' }, options: { opacity: 0.4 } })
    ).rejects.toMatchObject({ name: 'AbortError' });
    await removal;
    expect(app.layers.has(sector.id)).toBe(false);
    expect(setOpacity).not.toHaveBeenCalled();
    expect(state?.version).toBe(version);
    expect(native.style).toHaveBeenCalledOnce();
    expect(native.dispose).toHaveBeenCalledOnce();
  });

  it('times out and disposes a pending load without exposing a layer', async () => {
    vi.useFakeTimers();
    const app = createApp(createSectorWebGLPlugin({ loadTimeoutMs: 25 }));
    await app.init({});
    const started = deferred();
    const load = deferred();
    native.load.mockImplementationOnce(() => {
      started.resolve();
      return load.promise;
    });
    const result = expect(app.layers.add(sector)).rejects.toThrow('timed out after 25 ms');
    await started.promise;
    await vi.advanceTimersByTimeAsync(25);
    await result;
    load.reject(new Error('late worker error'));
    await app.dispose();
    expect(app.layers.has(sector.id)).toBe(false);
    expect(native.dispose).toHaveBeenCalledOnce();
  });

  it('releases a pending Sector on shutdown before its load timeout', async () => {
    vi.useFakeTimers();
    const app = createApp(createSectorWebGLPlugin({ loadTimeoutMs: 25 }));
    await app.init({});
    const started = deferred();
    const load = deferred();
    native.load.mockImplementationOnce(() => {
      started.resolve();
      return load.promise;
    });
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    const cancelled = expect(app.layers.add(sector)).rejects.toMatchObject({
      code: 'APP_DISPOSED',
    });
    await started.promise;
    await Promise.all([cancelled, app.dispose()]);
    load.reject(new Error('late worker error'));
    const timer = schedule.mock.calls.findIndex(([, delay]) => delay === 25);
    expect(timer).toBeGreaterThanOrEqual(0);
    expect(clear).toHaveBeenCalledWith(schedule.mock.results[timer]?.value);
    expect(app.layers.has(sector.id)).toBe(false);
    expect(native.dispose).toHaveBeenCalledOnce();
  });

  it('cleans prior attachments and failed loads when a group cannot be created', async () => {
    const app = createApp();
    await app.init({});
    native.load.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('load failed'));
    await expect(
      app.layers.add({ id: 'group', type: 'GROUP', children: [sector, { ...sector, id: 'bad' }] })
    ).rejects.toThrow('load failed');
    expect(useOLMap(app).getLayers().getLength()).toBe(0);
    expect(app.layers.list()).toEqual([]);
    expect(native.dispose).toHaveBeenCalledTimes(2);
  });

  it('unsubscribes and disposes when the OL handle constructor cannot finish', async () => {
    const app = createApp();
    await app.init({});
    vi.spyOn(Layer.prototype, 'setOpacity').mockImplementationOnce(() => {
      throw new Error('initial opacity rejected');
    });
    await expect(app.layers.add(sector)).rejects.toThrow('initial opacity rejected');
    expect(native.dispose).toHaveBeenCalledOnce();
    await app.layers.add(sector);
    app.interactions.select({ feature: { layerId: sector.id, id: 'only-current' } });
    expect(native.highlight).toHaveBeenCalledExactlyOnceWith('only-current');
  });

  it('removes earlier and partially attached children on attachment failure', async () => {
    const app = createApp();
    await app.init({});
    const collection = useOLMap(app).getLayers();
    const push = collection.push.bind(collection);
    vi.spyOn(collection, 'push').mockImplementation((layer) => {
      const length = push(layer);
      if (layer.get('gisLayerId') === 'bad') throw new Error('attach failed');
      return length;
    });
    await expect(
      app.layers.add({ id: 'group', type: 'GROUP', children: [sector, { ...sector, id: 'bad' }] })
    ).rejects.toThrow('attach failed');
    expect(collection.getLength()).toBe(0);
    expect(app.layers.list()).toEqual([]);
    expect(native.dispose).toHaveBeenCalledTimes(2);
  });

  it('keeps identify order and id types and removes stale selection listeners', async () => {
    const app = createApp();
    const children = [sector];
    await app.init({ layers: [{ id: 'group', type: 'GROUP', children }] });
    native.pick.mockReturnValue({
      hits: [
        { recordId: 1, properties: { name: 'number' } },
        { recordId: '1', properties: { name: 'string' } },
      ],
    });
    const ctrl = new AbortController();
    await expect(
      app.layers.identify(sector.id, {
        pixel: [15, 20],
        coordinate: [0, 0],
        projection: 'EPSG:3857',
        resolution: 1,
        signal: ctrl.signal,
      })
    ).resolves.toMatchObject([{ id: 1 }, { id: '1' }]);
    expect(native.pick).toHaveBeenCalledWith(useOLMap(app), [15, 20]);
    app.interactions.select({ feature: { layerId: sector.id, id: '1' } });
    expect(native.highlight).toHaveBeenLastCalledWith('1');
    app.interactions.select({ feature: { layerId: sector.id, id: 1, source: 'draw' } });
    expect(native.highlight).toHaveBeenLastCalledWith(null);
    app.interactions.select({ feature: { layerId: sector.id, id: 1 } });
    expect(native.highlight).toHaveBeenLastCalledWith(1);
    app.layers.setVisibility('group', false);
    expect(native.highlight).toHaveBeenLastCalledWith(null);
    await app.layers.remove(sector.id);
    await app.layers.add(sector);
    const callCount = native.highlight.mock.calls.length;
    app.interactions.select({ feature: { layerId: sector.id, id: '1' } });
    expect(native.highlight).toHaveBeenCalledTimes(callCount + 1);
    expect(native.highlight).toHaveBeenLastCalledWith('1');
  });
});

it('changes sector highlight without reloading or repainting the business style', async () => {
  const app = createApp();
  const original = { strokeColor: '#123456' };
  await app.init({ layers: [{ ...sector, highlightStyle: original }] });
  native.style.mockClear();
  native.load.mockClear();
  await app.layers.update('sector', { highlightStyle: { strokeWidth: 7 } });
  expect(native.paintHighlight).toHaveBeenLastCalledWith({ strokeWidth: 7 });
  await app.layers.update('sector', { highlightStyle: null });
  expect(native.paintHighlight).toHaveBeenLastCalledWith(null);
  expect(native.style).not.toHaveBeenCalled();
  expect(native.load).not.toHaveBeenCalled();
  expect(app.layers.get('sector')?.highlightStyle).toBeUndefined();
});
