import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp, GISRuntimeError, parseGISAppConfig } from '@gis-kit/gis-core';
import { asArray } from 'ol/color.js';
import type Feature from 'ol/Feature.js';
import type Point from 'ol/geom/Point.js';
import type VectorLayer from 'ol/layer/Vector.js';
import { toLonLat } from 'ol/proj.js';
import type VectorSource from 'ol/source/Vector.js';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';
import { createOLAdapter, useOLMap } from '../src/index.js';

// Design §2.1. The last seek must undo every override from the end of playback.
const frames = [
  // ms, rsrp, fill, car longitude, speed, status, trace longitude
  [0, -85, '#198754', 108.94, 10, 'moving', null],
  [2000, -85, '#198754', 108.944, 14, 'moving', 108.94],
  [4000, -102, '#D64545', 108.948, 18, 'slow', 108.946666667],
  [5000, -102, '#D64545', 108.95, 20, 'moving', 108.95],
  [8000, null, '#94A3B8', 108.956, 26, 'moving', 108.96],
  [10000, null, '#94A3B8', 108.96, 30, 'arrived', 108.96],
  [0, -85, '#198754', 108.94, 10, 'moving', null],
] as const;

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

// Remove the runtime guard when T3 exposes the clock on the factory return type.
function seek(app: App, ms: number) {
  const time = 'time' in app ? app.time : undefined;
  if (!time || typeof time !== 'object' || !('seek' in time) || typeof time.seek !== 'function') {
    throw new Error('Missing app.time.seek');
  }
  time.seek(ms);
}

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
afterEach(() => vi.unstubAllGlobals());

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

it('loads one vehicle table for two independent layers and retains it after removal', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(sharedScene));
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

it('samples all seven frames on the same features, including rewind', async ({ skip }) => {
  const app = createApp();
  try {
    try {
      await app.init(parseGISAppConfig(scene));
    } catch (error) {
      // T5 removes this exception for the current adapter's source requirement.
      if (
        error instanceof GISRuntimeError &&
        error.code === 'CONFIG_INVALID' &&
        error.message === 'Layer "trace-only" requires a URL or inline data source.'
      ) {
        skip(error.message);
      }
      throw error;
    }
    const site = pointLayer(app, 'sites');
    const car = pointLayer(app, 'cars');
    const trace = pointLayer(app, 'trace-only');
    const table = app.data.get('vehicle-log');
    for (const [ms, rsrp, fill, x, speed, status, traceX] of frames) {
      seek(app, ms);
      expect(site.feature.get('rsrp')).toBe(rsrp);
      expect(longitude(site.feature)).toBeCloseTo(108.95, 8);
      const styles = site.layer.getStyleFunction()!(site.feature, 1);
      const color = (Array.isArray(styles) ? styles[0] : styles)?.getFill()?.getColor();
      const rgba = typeof color === 'string' ? asArray(color) : color;
      expect(Array.isArray(rgba) && rgba.slice(0, 3)).toEqual(asArray(fill).slice(0, 3));
      expect(longitude(car.feature)).toBeCloseTo(x, 8);
      expect(car.feature.get('speed')).toBeCloseTo(speed, 8);
      expect(car.feature.get('status')).toBe(status);
      if (traceX === null) {
        expect(trace.feature.getGeometry()).toBeUndefined();
        expect(
          app.layers.canSelectFeature({ layerId: 'trace-only', id: trace.feature.getId() })
        ).toBe(false);
      } else {
        expect(longitude(trace.feature)).toBeCloseTo(traceX, 8);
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

it('moves only the layer with position while both layers sample the same sparse rows', async ({
  skip,
}) => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(sharedScene));
    const moving = pointLayer(app, 'cars').feature;
    const fixed = pointLayer(app, 'cars-kpi').feature;
    // T3 exposes the clock. A present but broken clock must fail the test.
    if (!('time' in app)) skip('Missing app.time.seek');
    seek(app, 5000);
    for (const feature of [moving, fixed]) {
      expect(feature.get('speed')).toBe(20);
      expect(feature.get('status')).toBe('moving');
    }
    expect(longitude(moving)).toBeCloseTo(108.95, 8);
    expect(longitude(fixed)).toBeCloseTo(108.93, 8);
    await app.layers.remove('cars');
    seek(app, 4000);
    expect(fixed.get('speed')).toBe(18);
    expect(fixed.get('status')).toBe('slow');
    expect(longitude(fixed)).toBeCloseTo(108.93, 8);
  } finally {
    await app.dispose();
  }
});
