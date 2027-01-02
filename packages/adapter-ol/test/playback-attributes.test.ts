import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { asArray } from 'ol/color.js';
import type Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import type VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';
import { frames } from '../../../examples/basic-vue/test/temporal-frames.js';
import { createOLAdapter, useOLMap } from '../src/index.js';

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

const sites = scene.layers.find((layer) => layer.id === 'sites')!;
const station = sites.source!.data.features[0];
const rows = scene.data['site-kpi'];
const config = { map: scene.map, time: scene.time, data: { 'site-kpi': rows }, layers: [sites] };
const ref = { type: 'ref', key: 'points' };
const shared = {
  ...config,
  data: { ...config.data, points: sites.source },
  layers: [{ ...sites, source: ref }],
};

function createApp(tools = false) {
  return createGISApp().use(createOLAdapter({ tools }));
}
type App = ReturnType<typeof createApp>;

function vector(app: App, index = 0) {
  return useOLMap(app).getLayers().item(index) as VectorLayer<VectorSource<Feature>>;
}
function fill(layer: VectorLayer<VectorSource<Feature>>, feature: Feature) {
  const styles = layer.getStyleFunction()!(feature, 1);
  const color = (Array.isArray(styles) ? styles[0] : styles)?.getFill()?.getColor();
  const rgba = typeof color === 'string' ? asArray(color) : color;
  return Array.isArray(rgba) ? rgba.slice(0, 3) : undefined;
}

it('renders the seven site frames with one redraw per change, no geometry writes and no source mutations', async () => {
  const app = createApp();
  const copy = structuredClone(config);
  const coordinates = vi.spyOn(Point.prototype, 'setCoordinates');
  try {
    await app.init(parseGISAppConfig(config));
    const layer = vector(app);
    const source = layer.getSource()!;
    const feature = source.getFeatures()[0]!;
    const geometry = feature.getGeometry();
    const instance = app.layers.get('sites')!;
    const version = instance.version;
    const snapshot = app.context.state.snapshot();
    const redraw = vi.spyOn(layer, 'changed');
    const geometryWrite = vi.spyOn(feature, 'setGeometry');
    const sourceChange = vi.fn();
    source.on('change', sourceChange);
    coordinates.mockClear();
    expect(feature.get('rsrp')).toBe(-85);
    for (const [ms, expected, color] of frames) {
      const previous = feature.get('rsrp');
      redraw.mockClear();
      app.time.seek(ms);
      expect(feature.get('rsrp')).toBe(expected);
      expect(fill(layer, feature)).toEqual(asArray(color).slice(0, 3));
      expect(instance.getFieldValues('rsrp')).toEqual(expected === null ? [] : [expected]);
      expect(instance.getFieldObservations('rsrp')).toEqual([expected]);
      expect(instance.getFields().some((field) => field.name === 'rsrp')).toBe(expected !== null);
      expect(redraw).toHaveBeenCalledTimes(previous === expected ? 0 : 1);
      expect(source.getFeatures()[0]).toBe(feature);
      expect(feature.getGeometry()).toBe(geometry);
    }
    expect(coordinates).not.toHaveBeenCalled();
    expect(geometryWrite).not.toHaveBeenCalled();
    expect(sourceChange).not.toHaveBeenCalled();
    expect(instance.version).toBe(version);
    expect(app.context.state.snapshot()).toBe(snapshot);
    expect(app.data.get('layer:sites')?.data).toEqual(copy.layers[0].source!.data);
    expect(app.data.get('site-kpi')?.data).toEqual(copy.data['site-kpi'].data);
    expect(app.config).toEqual(copy);
    expect(config).toEqual(copy);
  } finally {
    await app.dispose();
  }
});

it('updates joined points, lines, polygons and Multi geometries while preserving typed joins, literal keys and static fallbacks', async () => {
  const point = [108, 34],
    line = [point, [109, 34]],
    polygon = [[point, [109, 34], [109, 35], point]];
  const geometries = [
    { type: 'Point', coordinates: point },
    { type: 'LineString', coordinates: line },
    { type: 'Polygon', coordinates: polygon },
    { type: 'MultiPoint', coordinates: [point] },
    { type: 'MultiLineString', coordinates: [line] },
    { type: 'MultiPolygon', coordinates: [polygon] },
  ];
  const features = geometries.map((geometry, index) => ({
    type: 'Feature',
    id: 'id-' + index,
    geometry,
    properties: { siteId: index, score: 7 },
  }));
  features.push({ ...features[0], id: 'unmatched', properties: { siteId: 6, score: 7 } });
  const records = geometries.map((_, id) => ({
    id,
    ts: 5,
    score: 0,
    'metric.a': false,
    coord: [0, 0],
  }));
  const app = createApp();
  try {
    await app.init(
      parseGISAppConfig({
        time: { range: { start: 0, end: 10 } },
        data: { values: { type: 'inline', data: [...records, { id: '6', ts: 5, score: 100 }] } },
        layers: [
          {
            id: 'all',
            type: 'geojson',
            source: { type: 'inline', data: { type: 'FeatureCollection', features } },
            timeAxis: {
              source: { type: 'ref', key: 'values' },
              joinField: { featureField: 'siteId', recordField: 'id' },
              timeField: 'ts',
              sampling: 'exact',
            },
          },
        ],
      })
    );
    const source = vector(app).getSource()!;
    const originals = source.getFeatures().map((feature) => ({
      feature,
      geometry: feature.getGeometry(),
      revision: feature.getGeometry()!.getRevision(),
    }));
    for (const ms of [0, 5, 6, 5, 0]) {
      app.time.seek(ms);
      for (const { feature, geometry, revision } of originals) {
        const matched = ms === 5 && feature.getId() !== 'unmatched';
        expect(feature.get('score')).toBe(matched ? 0 : 7);
        expect(feature.get('metric.a')).toBe(matched ? false : undefined);
        expect(feature.getKeys().includes('metric.a')).toBe(matched);
        expect(feature.getGeometry()).toBe(geometry);
        expect(feature.getGeometry()!.getRevision()).toBe(revision);
        expect(feature.getKeys()).not.toContain('coord');
      }
    }
  } finally {
    await app.dispose();
  }
});

it('combines static time and live legend filters and rechecks clicks, searches and selection snapshots', async () => {
  const app = createApp();
  const oldDate = '2020-01-01';
  const newDate = '2021-01-01';
  const features = [{ ...station, properties: { ...station.properties, date: oldDate } }];
  const input = {
    ...config,
    data: {
      'site-kpi': { type: 'inline', data: rows.data.map((row) => ({ ...row, date: newDate })) },
    },
    layers: [
      {
        ...sites,
        source: { type: 'inline', data: { type: 'FeatureCollection', features } },
        timeAxis: { ...sites.timeAxis, fields: ['rsrp', 'date'] },
      },
    ],
  };
  try {
    await app.init(parseGISAppConfig(input));
    const instance = app.layers.get('sites')!;
    const map = useOLMap(app);
    const layer = vector(app);
    const feature = layer.getSource()!.getFeatures()[0]!;
    const date = Date.parse(oldDate);
    expect(instance.getTimeDimensions()).toEqual([{ field: 'date', values: [date] }]);
    expect(instance.getFieldValues('date')).toEqual([newDate]);
    instance.setTimeFilter({ field: 'date', start: date, end: date });
    instance.setLegendFilter('good');
    const search = (keyword: string) => app.search.search({ keyword, layerId: 'sites' });
    const [original] = await search('-85');
    expect(original.feature?.properties?.rsrp).toBe(-85);
    const geometry = feature.getGeometry();
    if (!(geometry instanceof Point)) {
      throw new Error('Expected the station to be a point');
    }
    vi.spyOn(map, 'forEachFeatureAtPixel').mockImplementation((_pixel, callback) =>
      callback(feature, layer, geometry)
    );
    const click = () => map.dispatchEvent({ type: 'singleclick', pixel: [1, 1] } as never);
    click();
    expect(app.interactions.getSelection()).toEqual(original.feature);
    const selected = vi.fn();
    app.interactions.onSelect(selected);
    app.time.seek(2000);
    expect(selected).not.toHaveBeenCalled();
    app.time.seek(4000);
    expect(selected).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(app.interactions.getSelection()).toBeUndefined();
    expect(fill(layer, feature)).toBeUndefined();
    expect(await search('-102')).toEqual([]);
    expect(instance.getFieldObservations('rsrp')).toEqual([-102]);
    expect(original.feature?.properties?.rsrp).toBe(-85);
    click();
    expect(app.interactions.getSelection()).toBeUndefined();
    instance.setLegendFilter('weak');
    expect(fill(layer, feature)).toEqual(asArray('#D64545').slice(0, 3));
    const [updated] = await search('-102');
    click();
    expect(app.interactions.getSelection()).toEqual(updated.feature);
    expect(updated.feature?.properties?.rsrp).toBe(-102);
    instance.setLegendFilter(undefined);
    app.time.seek(8000);
    expect(app.interactions.getSelection()?.properties?.rsrp).toBe(-102);
    expect(feature.get('rsrp')).toBeNull();
    instance.setTimeFilter({ field: 'date', start: date + 1, end: Date.parse(newDate) });
    expect(await search('站点')).toEqual([]);
    expect(fill(layer, feature)).toBeUndefined();
    instance.setTimeFilter(undefined);
    app.layers.setVisibility('sites', false);
    expect(await search('站点')).toEqual([]);
    app.time.seek(0);
    expect(feature.get('rsrp')).toBeNull();
    app.layers.setVisibility('sites', true);
    expect(feature.get('rsrp')).toBe(-85);
  } finally {
    await app.dispose();
  }
});

it('leases both named sources independently and preflights clear before touching other data', async () => {
  const app = createApp();
  try {
    await app.init(
      parseGISAppConfig({
        ...shared,
        layers: [...shared.layers, { ...shared.layers[0], id: 'copy' }],
      })
    );
    const spare = await app.data.load({ type: 'inline', data: [] }, { id: 'spare' });
    const points = app.data.get('points')!;
    const table = app.data.get('site-kpi')!;
    const busy = { code: 'APP_INVALID_STATE', detail: { reason: 'dataset-in-use' } };
    expect(app.data.get('layer:sites')).toBeUndefined();
    expect(vector(app).getSource()!.getFeatures()[0]).not.toBe(
      vector(app, 1).getSource()!.getFeatures()[0]
    );
    await expect(app.data.remove('points')).rejects.toMatchObject(busy);
    await expect(table.dispose()).rejects.toMatchObject(busy);
    await expect(app.data.clear()).rejects.toMatchObject(busy);
    expect(spare.status).toBe('ready');
    await app.layers.remove('sites');
    await expect(points.dispose()).rejects.toMatchObject(busy);
    app.time.seek(4000);
    expect(vector(app).getSource()!.getFeatures()[0].get('rsrp')).toBe(-102);
    await app.layers.remove('copy');
    expect(table.status).toBe('ready');
    expect(points.status).toBe('ready');
    await app.data.clear();
    expect(table.status).toBe('disposed');
    expect(points.status).toBe('disposed');
  } finally {
    await app.dispose();
  }
});

it('protects the owned source, prohibits tool writes and releases the source on layer removal', async () => {
  const app = createApp(true);
  try {
    await app.init(
      parseGISAppConfig({
        ...config,
        tools: { draw: { targets: { point: 'sites' } }, measure: { targets: { area: 'sites' } } },
      })
    );
    const owned = app.data.get('layer:sites')!;
    await expect(app.data.remove(owned.id)).rejects.toMatchObject({
      detail: { reason: 'dataset-in-use' },
    });
    await expect(app.interactions.activateTool('draw-point')).rejects.toThrow(
      'writable inline GeoJSON'
    );
    await expect(app.interactions.activateTool('measure-area')).rejects.toThrow(
      'writable inline GeoJSON'
    );
    await app.layers.remove('sites');
    expect(owned.status).toBe('disposed');
    expect(app.data.get('layer:sites')).toBeUndefined();
    await app.data.remove('site-kpi');
  } finally {
    await app.dispose();
  }
});

it('restores working attributes and caches if the second layer fails after writing', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig({ ...config, layers: [sites, { ...sites, id: 'copy' }] }));
    const first = app.layers.get('sites')!;
    const second = vector(app, 1);
    const feature = second.getSource()!.getFeatures()[0];
    expect(first.getFieldValues('rsrp')).toEqual([-85]);
    vi.spyOn(second, 'changed').mockImplementationOnce(() => {
      throw new Error('draw failed');
    });
    expect(() => app.time.seek(4000)).toThrow(expect.objectContaining({ stage: 'time-frame' }));
    expect(app.time.getState().currentTime).toBe(0);
    expect(first.getFieldValues('rsrp')).toEqual([-85]);
    expect(feature.get('rsrp')).toBe(-85);
    app.time.seek(4000);
    expect(first.getFieldValues('rsrp')).toEqual([-102]);
    expect(feature.get('rsrp')).toBe(-102);
  } finally {
    await app.dispose();
  }
});

it.each([
  ['duplicate-join', [station, { ...station, id: 'new' }]],
  [
    'duplicate-feature-id',
    [
      { ...station, id: 1 },
      { ...station, id: '1', properties: { siteId: 'S2' } },
    ],
  ],
  ['invalid-join', [{ ...station, properties: {} }]],
  [
    'unsupported-geometry',
    [{ ...station, geometry: { type: 'GeometryCollection', geometries: [] } }],
  ],
] as const)(
  'detects %s before VectorSource indexing and releases leases on failure',
  async (reason, features) => {
    const app = createApp();
    try {
      await app.init(parseGISAppConfig({ map: scene.map, data: config.data }));
      const layer = parseGISAppConfig({
        data: config.data,
        layers: [
          { ...sites, source: { type: 'inline', data: { type: 'FeatureCollection', features } } },
        ],
      }).layers![0];
      await expect(app.layers.add(layer)).rejects.toMatchObject({
        code: 'CONFIG_INVALID',
        stage: 'time-bind',
        detail: { reason, layerId: 'sites' },
      });
      expect(app.data.get('layer:sites')).toBeUndefined();
      await app.data.remove('site-kpi');
    } finally {
      await app.dispose();
    }
  }
);

it('binds URL data once, preserves date and row diagnostics and releases after invalid samples', async () => {
  const app = createApp();
  const fetch = vi.fn(async () => ({ ok: true, json: async () => sites.source!.data }));
  vi.stubGlobal('fetch', fetch);
  try {
    await app.init(
      parseGISAppConfig({
        ...config,
        layers: [{ ...sites, source: { type: 'url', url: 'stations.geojson' } }],
      })
    );
    app.time.seek(4000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await app.layers.remove('sites');
    app.data.get('site-kpi')!.update([{ siteId: 'S1', ts: 'bad', rsrp: 2 }]);
    await expect(app.layers.add(parseGISAppConfig(config).layers![0])).rejects.toMatchObject({
      code: 'CONFIG_INVALID',
      stage: 'time-bind',
      detail: { reason: 'invalid-time', row: 0, field: 'ts', dataSetId: 'site-kpi' },
    });
    await app.data.remove('site-kpi');
  } finally {
    await app.dispose();
  }
});
