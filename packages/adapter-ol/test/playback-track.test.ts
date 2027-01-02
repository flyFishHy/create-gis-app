import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp, parseGISAppConfig, type FeaturePickCandidate } from '@gis-kit/gis-core';
import { asArray } from 'ol/color.js';
import type Feature from 'ol/Feature.js';
import type Point from 'ol/geom/Point.js';
import VectorLayer from 'ol/layer/Vector.js';
import { fromLonLat, toLonLat } from 'ol/proj.js';
import type VectorSource from 'ol/source/Vector.js';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';
import { frames } from '../../../examples/basic-vue/test/temporal-frames.js';
import { createOLAdapter, useOLMap } from '../src/index.js';

const cars = scene.layers.find((layer) => layer.id === 'cars')!;
const { position: _position, ...attributes } = cars.timeAxis;
const sharedScene = {
  ...scene,
  layers: [cars, { ...cars, id: 'cars-kpi', timeAxis: attributes }],
};

function createApp() {
  return createGISApp().use(createOLAdapter({ tools: false }));
}

type App = ReturnType<typeof createApp>;

function pointLayer(app: App, id: string) {
  const layer = useOLMap(app)
    .getLayers()
    .getArray()
    .find((item) => item.get('gisLayerId') === id) as VectorLayer<VectorSource<Feature<Point>>>;
  const source = layer.getSource()!;
  const [feature] = source.getFeatures();
  expect(source.getFeatures()).toHaveLength(1);
  return { layer, source, feature };
}

function longitude(feature: Feature<Point>) {
  const geometry = feature.getGeometry();
  return geometry && toLonLat(geometry.getCoordinates())[0];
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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('round-trips the data dictionary and preserves every layer reference', () => {
  const parsed = parseGISAppConfig(scene);
  expect(parseGISAppConfig(parsed)).toEqual(parsed);
  expect(parsed.data).toEqual(scene.data);
  expect(scene.layers.map((layer) => layer.timeAxis.source.key).sort()).toEqual(
    Object.keys(scene.data).sort()
  );
  expect(parsed.layers).toMatchObject(scene.layers);
});

// Cross-check the fixture independently of the future sampler. Only the two
// endpoints carry position and speed, so the intermediate rows only affect status.
it('matches the seven reference frames against the sparse input and legend', () => {
  const sites = scene.data['site-kpi'].data;
  const vehicles = scene.data['vehicle-log'].data;
  const endpoints = vehicles.filter((row) => row.coord);
  expect(endpoints).toHaveLength(2);
  const [start, end] = endpoints;
  const [first, last] = scene.data.trace.data;
  const legend = scene.layers.find((layer) => layer.id === 'sites')!.legend!;
  for (const [ms, rsrp, fill, x, speed, status, traceX] of frames) {
    const value = sites.filter((row) => row.ts <= ms).at(-1)!.rsrp;
    expect(value).toBe(rsrp);
    const rule =
      value === null ? legend.noData : legend.ranges.find((r) => r.min <= value && value < r.max);
    expect(rule?.color).toBe(fill);
    const ratio = (ms - start.ts) / (end.ts - start.ts);
    expect(start.coord![0] + (end.coord![0] - start.coord![0]) * ratio).toBeCloseTo(x, 8);
    expect(start.speed! + (end.speed! - start.speed!) * ratio).toBeCloseTo(speed, 8);
    expect(vehicles.filter((row) => row.ts <= ms).at(-1)?.status).toBe(status);
    if (ms < first.ts) {
      expect(traceX).toBeNull();
    } else {
      const fraction = Math.min(1, (ms - first.ts) / (last.ts - first.ts));
      expect(first.lon + (last.lon - first.lon) * fraction).toBeCloseTo(traceX!, 8);
    }
  }
});

it('preserves ordinary layers and named data ownership without playback', async () => {
  const app = createApp();
  try {
    // Ordinary layers must not require a playback port.
    const layers = sharedScene.layers.map(({ timeAxis: _axis, ...layer }) => layer);
    await app.init(parseGISAppConfig({ ...sharedScene, layers }));
    const table = app.data.get('vehicle-log');
    expect(table?.data).toEqual(scene.data['vehicle-log'].data);
    const car = pointLayer(app, 'cars').feature;
    const fixed = pointLayer(app, 'cars-kpi').feature;
    expect(fixed).not.toBe(car);
    expect(longitude(fixed)).toBeCloseTo(108.93, 8);
    await app.layers.remove('cars');
    expect(app.data.get('vehicle-log')).toBe(table);
    expect(table?.status).toBe('ready');
    expect(pointLayer(app, 'cars-kpi').feature).toBe(fixed);
  } finally {
    await app.dispose();
  }
});

it('samples all seven frames on the same features, including rewind', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(scene));
    const site = pointLayer(app, 'sites');
    const car = pointLayer(app, 'cars');
    const trace = pointLayer(app, 'trace-only');
    expect(app.data.get('layer:trace-only')).toBeUndefined();
    expect(trace.feature.getId()).toBe('T1');
    expect(trace.feature.get('id')).toBe('T1');
    expect(car.feature.getId()).toBe('car-1');
    const carPoint = car.feature.getGeometry()!;
    const carVersion = app.layers.get('cars')!.version;
    const dimensions = app.layers.get('cars')!.getTimeDimensions();
    const table = app.data.get('vehicle-log');
    for (const [ms, rsrp, fill, x, speed, status, traceX] of frames) {
      app.time.seek(ms);
      expect(site.feature.get('rsrp')).toBe(rsrp);
      expect(longitude(site.feature)).toBeCloseTo(108.95, 8);
      const styles = site.layer.getStyleFunction()!(site.feature, 1);
      const color = (Array.isArray(styles) ? styles[0] : styles)?.getFill()?.getColor();
      const rgba = typeof color === 'string' ? asArray(color) : color;
      expect(Array.isArray(rgba) && rgba.slice(0, 3)).toEqual(asArray(fill).slice(0, 3));
      expect(longitude(car.feature)).toBeCloseTo(x, 8);
      expect(car.feature.getGeometry()).toBe(carPoint);
      expect(app.layers.get('cars')!.version).toBe(carVersion);
      expect(app.layers.get('cars')!.getTimeDimensions()).toBe(dimensions);
      expect(car.feature.get('name')).toBe('巡检车');
      expect(car.feature.get('speed')).toBeCloseTo(speed, 8);
      expect(car.feature.get('status')).toBe(status);
      if (traceX === null) {
        expect(trace.feature.getGeometry()).toBeUndefined();
        expect(trace.layer.getStyleFunction()!(trace.feature, 1)).toBeUndefined();
        expect(app.layers.getDataLocation('trace-only')).toBeUndefined();
        expect(await app.search.search({ keyword: 'T1', layerId: 'trace-only' })).toEqual([]);
        expect(
          app.layers.canSelectFeature({ layerId: 'trace-only', id: trace.feature.getId() })
        ).toBe(false);
      } else {
        expect(longitude(trace.feature)).toBeCloseTo(traceX, 8);
        expect(trace.layer.getStyleFunction()!(trace.feature, 1)).toBeDefined();
        const [result] = await app.search.search({ keyword: 'T1', layerId: 'trace-only' });
        expect(result.coordinate).toEqual(trace.feature.getGeometry()!.getCoordinates());
      }
      expect(app.data.get('vehicle-log')).toBe(table);
      for (const current of [site, car, trace]) {
        expect(current.source.getFeatures()[0]).toBe(current.feature);
      }
    }
  } finally {
    await app.dispose();
  }
});

it('moves only the layer with position while both layers sample the same sparse rows', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(sharedScene));
    const moving = pointLayer(app, 'cars').feature;
    const fixed = pointLayer(app, 'cars-kpi').feature;
    const table = app.data.get('vehicle-log');
    expect(table?.data).toEqual(scene.data['vehicle-log'].data);
    expect(fixed).not.toBe(moving);
    app.time.seek(5000);
    for (const feature of [moving, fixed]) {
      expect(feature.get('speed')).toBe(20);
      expect(feature.get('status')).toBe('moving');
    }
    expect(longitude(moving)).toBeCloseTo(108.95, 8);
    expect(longitude(fixed)).toBeCloseTo(108.93, 8);
    await app.layers.remove('cars');
    expect(app.data.get('vehicle-log')).toBe(table);
    expect(table?.status).toBe('ready');
    expect(pointLayer(app, 'cars-kpi').feature).toBe(fixed);
    app.time.seek(4000);
    expect(fixed.get('speed')).toBe(18);
    expect(fixed.get('status')).toBe('slow');
    expect(longitude(fixed)).toBeCloseTo(108.93, 8);
  } finally {
    await app.dispose();
  }
});

it('discards moved choices while retaining choices on an independent fixed layer', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(sharedScene));
    const map = useOLMap(app);
    const moving = pointLayer(app, 'cars');
    const fixed = pointLayer(app, 'cars-kpi');
    let choices: readonly FeaturePickCandidate[] = [];
    app.interactions.registerFeaturePicker((pick) => {
      choices = pick?.status === 'choices' ? pick.candidates : [];
    });
    vi.spyOn(map, 'forEachFeatureAtPixel').mockImplementation((_pixel, callback) => {
      for (const { feature, layer } of [moving, fixed]) {
        callback(feature, layer, feature.getGeometry()!);
      }
      return undefined;
    });
    const pick = () => map.dispatchEvent({ type: 'singleclick', pixel: [1, 1] } as never);
    pick();
    expect(choices.map((c) => c.layerId)).toEqual(['cars', 'cars-kpi']);
    const [pending, stationary] = choices;
    app.time.seek(5000);
    expect(app.layers.canSelectFeature(stationary)).toBe(true);
    expect(app.layers.canSelectFeature(pending)).toBe(false);
    app.interactions.select({ feature: { ...pending } });
    expect(app.interactions.getSelection()).toBeUndefined();
    pick();
    app.interactions.select({ feature: { ...choices[0] } });
    expect(app.interactions.getSelection()?.properties?.speed).toBe(20);
    app.time.seek(8000);
    expect(app.interactions.getSelection()?.properties?.speed).toBe(20);
    expect(moving.feature.get('speed')).toBe(26);
  } finally {
    await app.dispose();
  }
});

it('publishes highlights only on successful moves and clears once on losing the point', async () => {
  const attached = vi.spyOn(VectorLayer.prototype, 'setMap');
  const app = createApp();
  try {
    await app.init(parseGISAppConfig({ ...scene, layers: [traceLayer, cars] }));
    const trace = pointLayer(app, 'trace-only');
    const car = pointLayer(app, 'cars');
    const highlight = attached.mock.contexts.find(
      (item) => item !== trace.layer && item !== car.layer
    ) as VectorLayer<VectorSource<Feature<Point>>>;
    const marker = highlight.getSource()!.getFeatures()[0]!;
    app.time.seek(2000);
    app.interactions.select({ feature: { layerId: 'trace-only', id: 'T1' } });
    const selected = vi.fn();
    app.interactions.onSelect(selected);
    const changes = vi.spyOn(marker, 'setGeometry');
    const point = trace.feature.getGeometry()!;
    const start = point.getCoordinates();
    expect(marker.getGeometry()!.getCoordinates()).toEqual(start);
    const failNext = () =>
      vi.spyOn(car.layer, 'changed').mockImplementationOnce(() => {
        throw new Error('failed second layer');
      });
    for (const ms of [5000, 0]) {
      failNext();
      expect(() => app.time.seek(ms)).toThrow(expect.objectContaining({ stage: 'time-frame' }));
      expect(app.time.getState().currentTime).toBe(2000);
      expect(trace.feature.getGeometry()).toBe(point);
      expect(point.getCoordinates()).toEqual(start);
      expect(trace.source.getFeaturesAtCoordinate(start)).toEqual([trace.feature]);
      expect(changes).not.toHaveBeenCalled();
      expect(selected).not.toHaveBeenCalled();
      expect(longitude(car.feature)).toBeCloseTo(108.944);
      expect(car.feature.get('speed')).toBe(14);
    }
    app.time.seek(5000);
    expect(selected).not.toHaveBeenCalled();
    expect(changes).toHaveBeenCalledOnce();
    expect(longitude(marker)).toBeCloseTo(108.95, 8);
    expect(trace.source.getFeaturesAtCoordinate(start)).toEqual([]);
    app.time.seek(0);
    expect(selected).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(marker.getGeometry()).toBeUndefined();
    expect(app.layers.getDataLocation('trace-only')).toBeUndefined();
    app.time.seek(5000);
    expect(selected).toHaveBeenCalledTimes(1);
    expect(marker.getGeometry()).toBeUndefined();
  } finally {
    await app.dispose();
  }
});

const traceLayer = scene.layers.find((layer) => layer.id === 'trace-only')!;

function traceScene(data: unknown[], axis = {}, projection = 'EPSG:3857') {
  return parseGISAppConfig({
    map: { projection, center: [0, 0], zoom: 3 },
    time: scene.time,
    data: { trace: { type: 'inline', data } },
    layers: [{ ...traceLayer, timeAxis: { ...traceLayer.timeAxis, ...axis } }],
  });
}

it('interpolates in the declared units before projecting into the actual view', async () => {
  const app = createApp();
  try {
    const [x, y] = fromLonLat([20, 60]);
    await app.init(
      traceScene(
        [
          { id: 0, ts: 0, lon: 0, lat: 0 },
          { id: 0, ts: 10000, lon: x, lat: y },
        ],
        { positionProjection: 'EPSG:3857' },
        'EPSG:4326'
      )
    );
    const { feature } = pointLayer(app, 'trace-only');
    expect(feature.getId()).toBe(0);
    app.time.seek(5000);
    const point = feature.getGeometry()!;
    expect(point.getCoordinates()[0]).toBeCloseTo(10, 8);
    expect(point.getCoordinates()[1]).toBeCloseTo(35.26438968, 7);
    expect(app.layers.getDataLocation('trace-only')?.projection).toBe('EPSG:4326');
  } finally {
    await app.dispose();
  }
});

it('keeps numeric and string entities separate even when OL normalizes IDs', async () => {
  const app = createApp();
  try {
    await app.init(
      traceScene(
        [
          { id: 1, ts: 0, lon: 1, lat: 2 },
          { id: '1', ts: 0, lon: 3, lat: 4 },
          { id: 's:1', ts: 0, lon: 5, lat: 6 },
          { id: 'none', ts: 0, label: 'pending' },
        ],
        { fields: ['label'] },
        'EPSG:4326'
      )
    );
    const layer = useOLMap(app).getLayers().item(0) as VectorLayer<VectorSource<Feature<Point>>>;
    const features = layer.getSource()!.getFeatures();
    expect(features).toHaveLength(4);
    const coords = new Map(features.map((f) => [f.get('id'), f.getGeometry()?.getCoordinates()]));
    expect(coords).toEqual(
      new Map<unknown, number[] | undefined>([
        [1, [1, 2]],
        ['1', [3, 4]],
        ['s:1', [5, 6]],
        ['none', undefined],
      ])
    );
    expect(await app.search.search({ keyword: 'pending' })).toEqual([]);
    expect(app.layers.getDataLocation('trace-only')?.extent).toEqual([1, 2, 5, 6]);
  } finally {
    await app.dispose();
  }
});

it('uses previous coordinates independently of speed, with baseline, explicit gaps and expiry', async () => {
  const app = createApp();
  const data = [
    { vid: 'V1', ts: 1000, coord: [1, 2], speed: 10 },
    { vid: 'V1', ts: 2000, status: 'ready' },
    { vid: 'V1', ts: 3000, coord: [4, 5], speed: 30 },
    { vid: 'V1', ts: 4000, coord: null },
    { vid: 'V1', ts: 5000, coord: [6, 7] },
  ];
  try {
    await app.init(
      parseGISAppConfig({
        map: scene.map,
        time: scene.time,
        data: { 'vehicle-log': { type: 'inline', data } },
        layers: [
          { ...cars, timeAxis: { ...cars.timeAxis, interpolation: 'previous', maxGapMs: 2500 } },
        ],
      })
    );
    const { feature, source } = pointLayer(app, 'cars');
    const identity = feature.getGeometry()!;
    const original = identity.getCoordinates();
    app.time.seek(1000);
    const write = vi.spyOn(identity, 'setCoordinates');
    app.time.seek(2000);
    expect(feature.get('speed')).toBe(20);
    expect(feature.get('status')).toBe('ready');
    expect(longitude(feature)).toBeCloseTo(1);
    expect(write).not.toHaveBeenCalled();
    app.time.seek(3000);
    expect(write).toHaveBeenCalledOnce();
    expect(source.getFeaturesAtCoordinate(original)).toEqual([]);
    expect(source.getFeaturesAtCoordinate(identity.getCoordinates())).toEqual([feature]);
    app.time.seek(4000);
    expect(feature.getGeometry()).toBeUndefined();
    expect(feature.get('speed')).toBe(30);
    expect(source.getFeaturesAtCoordinate(identity.getCoordinates())).toEqual([]);
    app.time.seek(5000);
    expect(longitude(feature)).toBeCloseTo(6);
    app.time.seek(7501);
    expect(feature.getGeometry()).toBeUndefined();
    app.time.seek(0);
    expect(feature.getGeometry()!.getCoordinates()).toEqual(original);
    expect(feature.getKeys()).not.toContain('speed');
    expect(app.data.get('vehicle-log')!.data).toEqual(data);
  } finally {
    await app.dispose();
  }
});

it.each([
  { type: 'Point', coordinates: [1, 2, 3] },
  { type: 'MultiPoint', coordinates: [[1, 2]] },
  {
    type: 'LineString',
    coordinates: [
      [1, 2],
      [3, 4],
    ],
  },
])('rejects a non-2D point baseline ($type) before activation', async (geometry) => {
  const app = createApp();
  try {
    const features = [{ ...cars.source!.data.features[0], geometry }];
    const layer = {
      ...cars,
      source: { type: 'inline', data: { type: 'FeatureCollection', features } },
    };
    await expect(app.init(parseGISAppConfig({ ...scene, layers: [layer] }))).rejects.toMatchObject({
      stage: 'time-bind',
      detail: { layerId: 'cars', reason: 'invalid-track-point', row: 0 },
    });
  } finally {
    await app.dispose();
  }
});

it('rejects a future latitude outside the target Mercator range at bind time', async () => {
  const app = createApp();
  try {
    const data = [
      { id: 'a', ts: 0, lon: 0, lat: 0 },
      { id: 'a', ts: 9000, lon: 1, lat: -85.06 },
    ];
    await expect(app.init(traceScene(data))).rejects.toMatchObject({
      stage: 'time-bind',
      detail: { dataSetId: 'trace', reason: 'latitude-out-of-range', field: 'lat', row: 1 },
    });
  } finally {
    await app.dispose();
  }
});
