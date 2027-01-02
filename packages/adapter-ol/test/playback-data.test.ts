import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import * as temporal from '@gis-kit/temporal-core';
import type Feature from 'ol/Feature.js';
import type Point from 'ol/geom/Point.js';
import type VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import { toLonLat } from 'ol/proj.js';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';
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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const cars = scene.layers.find((layer) => layer.id === 'cars')!;
const trace = scene.layers.find((layer) => layer.id === 'trace-only')!;
const rows = scene.data['vehicle-log'];
const initial = cars.source!.data.features[0]!;
const live = { dataPolicy: 'inline-live' } as const;
const updated = [
  { vid: 'V1', ts: 0, coord: [10, 20], speed: 70 },
  { vid: 'V1', ts: 10000, coord: [30, 40], speed: 90 },
];
const { fields: _fields, ...inferred } = cars.timeAxis;
const shared = {
  map: scene.map,
  data: { log: rows },
  layers: ['a', 'b'].map((id) => ({
    ...cars,
    id,
    timeAxis: { ...inferred, source: { type: 'ref', key: 'log' } },
  })),
};
const featureCollection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });
function createApp(onError = vi.fn()) {
  return createGISApp({ onError }).use(createOLAdapter({ tools: false }));
}
type App = ReturnType<typeof createApp>;
function vector(app: App, id = 'a') {
  return useOLMap(app)
    .getLayers()
    .getArray()
    .find((l) => l.get('gisLayerId') === id) as VectorLayer<VectorSource<Feature<Point>>>;
}
function first(app: App, id = 'a') {
  return vector(app, id).getSource()!.getFeatures()[0]!;
}
function longitude(feature: Feature<Point>) {
  return toLonLat(feature.getGeometry()!.getCoordinates())[0];
}

it('shares one compilation per mapping and generation and discards failed candidates', async () => {
  const compile = vi.spyOn(temporal, 'compileSeries');
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(shared));
    expect(compile).toHaveBeenCalledOnce();
    app.time.seek(5000);
    const layers = ['a', 'b'].map((id) => app.layers.get(id)!);
    const versions = layers.map((l) => l.version);
    const features = [first(app), first(app, 'b')];
    const table = app.data.get('log')!;
    const original = table.data;
    app.interactions.select({ feature: { layerId: 'a', id: 'car-1' } });
    const selected = app.interactions.getSelection();
    const selection = vi.fn();
    app.interactions.onSelect(selection);
    const before = app.time.getState();
    const undo = vi.fn();
    const stop = table.registerUpdateParticipant!(() => ({
      apply() {
        for (const f of features) {
          expect(longitude(f)).toBeCloseTo(20);
          expect(f.get('speed')).toBe(80);
          expect(f.getKeys()).not.toContain('status');
        }
        expect(() => app.exportScene(live)).toThrow(
          expect.objectContaining({ detail: expect.objectContaining({ reason: 'busy' }) })
        );
        expect(() => app.time.seek(10)).toThrow();
        expect(() => app.data.get('layer:a')!.update(cars.source!.data)).toThrow();
      },
      commit() {
        throw new Error('late failure');
      },
      rollback: undo,
    }));
    expect(() => table.update(updated)).toThrow('late failure');
    stop();
    expect(undo).toHaveBeenCalledOnce();
    expect(compile).toHaveBeenCalledTimes(2);
    expect(table.data).toBe(original);
    expect(app.time.getState()).toBe(before);
    expect(app.interactions.getSelection()).toBe(selected);
    expect(selection).not.toHaveBeenCalled();
    expect(layers.map((l) => l.version)).toEqual(versions);
    for (const f of features) {
      expect(longitude(f)).toBeCloseTo(108.95);
      expect(f.get('status')).toBe('moving');
    }
    app.time.seek(4000);
    expect(features[1].get('speed')).toBe(18);
    table.update(updated);
    expect(compile).toHaveBeenCalledTimes(3);
    expect(layers.map((l) => l.version)).toEqual(versions.map((v) => v + 1));
    expect(features[1].get('speed')).toBe(78);
    expect(first(app)).toBe(features[0]);
    expect(first(app, 'b')).toBe(features[1]);
    table.update(updated);
    expect(compile).toHaveBeenCalledTimes(4);
    expect(layers.map((l) => l.version)).toEqual(versions.map((v) => v + 2));
    await app.layers.remove('a');
    table.update([]);
    expect(app.time.getState().currentTime).toBeNull();
    expect(longitude(features[1])).toBeCloseTo(108.93);
    expect(features[1].getKeys()).not.toContain('speed');
    await app.layers.remove('b');
    table.update(updated);
    expect(compile).toHaveBeenCalledTimes(5);
    await app.data.remove('log');
  } finally {
    await app.dispose();
  }
});

it('disposes earlier preparations when another mapping fails, then accepts the next update', async () => {
  const app = createApp();
  const { position: _position, ...attributes } = shared.layers[0].timeAxis;
  try {
    await app.init(
      parseGISAppConfig({
        ...shared,
        layers: [{ ...shared.layers[0], timeAxis: attributes }, shared.layers[1]],
      })
    );
    const data = app.data.get('log')!;
    const layer = app.layers.get('a')!;
    const version = layer.version;
    expect(() => data.update([{ vid: 'V1', ts: 0, speed: 11, coord: [1, 95] }])).toThrow(
      expect.objectContaining({ detail: expect.objectContaining({ layerId: 'b', row: 0 }) })
    );
    expect(layer.version).toBe(version);
    expect(first(app).get('speed')).toBe(10);
    data.update(updated);
    expect(first(app).get('speed')).toBe(70);
    expect(longitude(first(app))).toBeCloseTo(108.93);
    expect(longitude(first(app, 'b'))).toBeCloseTo(10);
    expect(layer.version).toBe(version + 1);
  } finally {
    await app.dispose();
  }
});

it('restores attempted layers once on a partial write and preserves the previous cursor', async () => {
  const app = createApp();
  try {
    await app.init(parseGISAppConfig(shared));
    const firstWrite = vi.spyOn(first(app).getGeometry()!, 'setCoordinates');
    vi.spyOn(first(app, 'b'), 'set').mockImplementationOnce(() => {
      throw new Error('partial');
    });
    const table = app.data.get('log')!;
    expect(() => table.update(updated)).toThrow('partial');
    expect(firstWrite).toHaveBeenCalledTimes(2);
    expect(longitude(first(app, 'b'))).toBeCloseTo(108.94);
    expect(first(app).get('speed')).toBe(10);
    app.time.seek(5000);
    expect(longitude(first(app))).toBeCloseTo(108.95);
    table.update(updated);
    expect(first(app, 'b').get('speed')).toBe(80);
  } finally {
    await app.dispose();
  }
});

it('keeps a committed table when range clamping fails, then retries without a second version change', async () => {
  const errors = vi.fn();
  const app = createApp(errors);
  try {
    await app.init(parseGISAppConfig(shared));
    const data = app.data.get('log')!;
    const version = app.layers.get('a')!.version;
    const next = updated.map((row) => ({ ...row, ts: row.ts + 20000 }));
    const stop = data.registerUpdateParticipant!(() => ({
      apply() {},
      rollback() {},
      afterCommit() {
        vi.spyOn(first(app, 'b').getGeometry()!, 'setCoordinates').mockImplementationOnce(() => {
          throw new Error('clamp failed');
        });
      },
    }));
    app.time.play();
    data.update(next);
    stop();
    expect(data.data).toBe(next);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(app.time.getState()).toMatchObject({ playing: false, currentTime: 0 });
    expect(longitude(first(app))).toBeCloseTo(108.93);
    expect(app.layers.get('a')!.version).toBe(version + 1);
    app.time.seek(0);
    expect(app.time.getState()).toMatchObject({
      currentTime: 20000,
      range: { start: 20000, end: 30000 },
    });
    expect(longitude(first(app))).toBeCloseTo(10);
    expect(first(app, 'b').get('speed')).toBe(70);
    expect(app.layers.get('a')!.version).toBe(version + 1);
  } finally {
    await app.dispose();
  }
});

it('rolls back a replaced shared collection, static date filter and selection, then samples the new baseline', async () => {
  const app = createApp();
  const old = { ...initial, properties: { ...initial.properties, date: '2020-01-01' } };
  const config = {
    ...shared,
    data: { ...shared.data, base: { type: 'inline', data: featureCollection(old) } },
    layers: shared.layers.map((layer) => ({ ...layer, source: { type: 'ref', key: 'base' } })),
  };
  try {
    await app.init(parseGISAppConfig(config));
    app.time.seek(5000);
    const a = app.layers.get('a')!;
    const b = app.layers.get('b')!;
    const date = Date.parse('2020-01-01');
    const filter = { field: 'date', start: date, end: date };
    a.setTimeFilter(filter);
    const source = app.data.get('base')!;
    const version = [a.version, b.version];
    const before = [first(app), first(app, 'b')];
    app.interactions.select({ feature: { layerId: 'a', id: 'car-1' } });
    const selection = vi.fn();
    app.interactions.onSelect(selection);
    const next = featureCollection({
      ...initial,
      id: 'new',
      geometry: { type: 'Point', coordinates: [80, 20] },
      properties: { vehicleId: 'V1', speed: 9 },
    });
    const stop = source.registerUpdateParticipant!(() => ({
      apply() {
        expect(a.getTimeFilter()).toBeUndefined();
        expect(first(app).getId()).toBe('new');
        expect(first(app).get('speed')).toBe(20);
        throw new Error('cancel spatial');
      },
      rollback() {},
    }));
    expect(() => source.update(next)).toThrow('cancel spatial');
    stop();
    expect(a.getTimeFilter()).toEqual(filter);
    expect(first(app)).toBe(before[0]);
    expect(first(app, 'b')).toBe(before[1]);
    expect([a.version, b.version]).toEqual(version);
    expect(selection).not.toHaveBeenCalled();
    expect(app.interactions.getSelection()?.id).toBe('car-1');
    expect(() => source.update(featureCollection(initial, initial))).toThrow();
    source.update(next);
    expect([a.version, b.version]).toEqual(version.map((v) => v + 1));
    expect(a.getTimeFilter()).toBeUndefined();
    expect(selection).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(first(app).getId()).toBe('new');
    expect(longitude(first(app))).toBeCloseTo(108.95);
    app.data.get('log')!.update([]);
    expect(longitude(first(app))).toBeCloseTo(80);
    expect(first(app).get('speed')).toBe(9);
    expect(first(app).getKeys()).not.toContain('status');
    source.update(featureCollection());
    expect(app.layers.getDataLocation('a')).toBeUndefined();
    app.data.get('log')!.update(updated);
    source.update(featureCollection({ ...initial, properties: { vehicleId: 'other' } }));
    expect(longitude(first(app))).toBeCloseTo(108.93);
    source.update(next);
    expect(longitude(first(app))).toBeCloseTo(10);
  } finally {
    await app.dispose();
  }
});

it('keeps synthetic identities across intersections, drops obsolete entities and refills after empty', async () => {
  const app = createApp();
  try {
    await app.init(
      parseGISAppConfig({ map: scene.map, data: { trace: scene.data.trace }, layers: [trace] })
    );
    const source = vector(app, 'trace-only').getSource()!;
    const data = app.data.get('trace')!;
    const one = first(app, 'trace-only');
    const next = [
      { id: 'T1', ts: 0, lon: 10, lat: 1 },
      { id: 'T2', ts: 5000, lon: 20, lat: 2 },
    ];
    data.update(next);
    expect(source.getFeatureById('T1')).toBe(one);
    app.time.seek(5000);
    const two = source.getFeatureById('T2')!;
    app.interactions.select({ feature: { layerId: 'trace-only', id: 'T1' } });
    const stop = data.registerUpdateParticipant!(() => ({
      apply() {
        throw new Error('fail');
      },
      rollback() {},
    }));
    expect(() => data.update([{ id: 'T3', ts: 0, lon: 0, lat: 0 }])).toThrow('fail');
    stop();
    expect(source.getFeatureById('T1')).toBe(one);
    expect(source.getFeatureById('T2')).toBe(two);
    expect(source.getFeatureById('T3')).toBeNull();
    expect(app.interactions.getSelection()?.id).toBe('T1');
    data.update([next[1]]);
    expect(app.interactions.getSelection()).toBeUndefined();
    expect(first(app, 'trace-only')).toBe(two);
    data.update([]);
    expect(source.isEmpty()).toBe(true);
    expect(app.time.getState().range).toBeNull();
    expect(app.exportScene().time).toEqual({ speed: 1, loop: false, autoPlay: false });
    data.update(next);
    expect(source.getFeatures()).toHaveLength(2);
    expect(app.time.getState().currentTime).toBe(0);
  } finally {
    await app.dispose();
  }
});

it.each(['reference', 'inline-live'] as const)(
  'round trips %s through a fresh app at the current time and both endpoints',
  async (dataPolicy) => {
    const app = createApp();
    const restored = createApp();
    const config = {
      map: scene.map,
      time: scene.time,
      data: {
        ...shared.data,
        trace: scene.data.trace,
        points: cars.source,
        unused: { type: 'inline', data: [0] },
      },
      layers: [
        {
          id: 'fleet',
          type: 'GROUP',
          children: [
            shared.layers[0],
            { ...shared.layers[1], source: { type: 'ref', key: 'points' } },
            trace,
          ],
        },
      ],
    };
    try {
      await app.init(parseGISAppConfig(config));
      app.time.seek(5000);
      app.time.setSpeed(3);
      app.time.setLoop(true);
      const replacement = featureCollection({
        ...initial,
        geometry: { type: 'Point', coordinates: [50, 1] },
      });
      const publicBase = featureCollection({
        ...initial,
        geometry: { type: 'Point', coordinates: [60, 2] },
      });
      if (dataPolicy === 'inline-live') {
        app.data.get('layer:a')!.update(replacement);
        app.data.get('points')!.update(publicBase);
        app.data
          .get('log')!
          .update(updated.map((row, i) => ({ ...row, ts: i === 0 ? 2000 : 10000 })));
        app.data.get('unused')!.update([1]);
      }
      const exported = app.exportScene({ dataPolicy });
      expect(exported.time).toEqual({
        ...scene.time,
        currentTime: 5000,
        speed: 3,
        loop: true,
        autoPlay: false,
      });
      expect(exported.data?.unused.data).toEqual([0]);
      const [a, b, synthetic] = exported.layers![0].children!;
      expect(a.source).toEqual(
        dataPolicy === 'inline-live' ? { type: 'inline', data: replacement } : cars.source
      );
      expect(b.source).toEqual({ type: 'ref', key: 'points' });
      expect(b.timeAxis?.source).toEqual(a.timeAxis?.source);
      expect(synthetic).not.toHaveProperty('source');
      expect(exported.data?.points.data).toEqual(
        dataPolicy === 'inline-live' ? publicBase : cars.source!.data
      );
      expect(Object.isFrozen(exported.data?.log.data)).toBe(true);
      if (dataPolicy === 'inline-live') {
        expect(exported.data?.log.data).not.toBe(app.data.get('log')!.data);
        expect(app.exportScene().data?.log).toEqual(rows);
        expect(app.exportScene().layers![0].children![0].source).toEqual(cars.source);
      }
      await restored.init(parseGISAppConfig(JSON.parse(JSON.stringify(exported))));
      expect(restored.time.getState()).toEqual(app.time.getState());
      for (const time of [5000, 0, 10000]) {
        app.time.seek(time);
        restored.time.seek(time);
        for (const id of ['a', 'b', 'trace-only']) {
          const original = first(app, id);
          const copy = first(restored, id);
          expect(copy.getGeometry()?.getCoordinates()).toEqual(
            original.getGeometry()?.getCoordinates()
          );
          expect(copy.get('speed')).toBe(original.get('speed'));
          expect(copy.get('status')).toBe(original.get('status'));
        }
        if (time === 0 && dataPolicy === 'inline-live') {
          expect(longitude(first(restored))).toBeCloseTo(50);
          expect(longitude(first(restored, 'b'))).toBeCloseTo(60);
        }
      }
    } finally {
      await restored.dispose();
      await app.dispose();
    }
  }
);

it('exports only persistent runtime references, infers time and releases failed group children', async () => {
  const app = createApp();
  const restored = createApp();
  try {
    await app.init({ map: { projection: 'EPSG:3857' } });
    const data = await app.data.load(
      { type: 'inline', data: scene.data.trace.data },
      { id: 'trace' }
    );
    const runtime = parseGISAppConfig({ data: { trace: scene.data.trace }, layers: [trace] })
      .layers![0];
    const temp = await app.layers.add({ ...runtime, id: 'temp' }, { transient: true });
    expect(app.exportScene(live)).not.toHaveProperty('time');
    expect(app.exportScene(live)).not.toHaveProperty('data');
    await temp.dispose();
    await expect(
      app.layers.add({
        id: 'broken',
        type: 'GROUP',
        children: [
          runtime,
          {
            ...runtime,
            id: 'absent',
            timeAxis: { ...runtime.timeAxis!, source: { type: 'ref', key: 'unknown' } },
          },
        ],
      })
    ).rejects.toThrow();
    await app.data.remove('trace');
    expect(data.status).toBe('disposed');
    await app.data.load(
      { type: 'inline', data: [{ id: 'new', ts: 40, lon: 3, lat: 2 }] },
      { id: 'trace' }
    );
    await app.layers.add(runtime);
    expect(first(app, 'trace-only').getId()).toBe('new');
    expect(app.layers.exportConfig()[0].timeAxis).toEqual(runtime.timeAxis);
    expect(() => app.exportScene()).toThrow(
      expect.objectContaining({
        detail: { reason: 'undeclared-ref', path: 'layers.trace-only.timeAxis.source.key' },
      })
    );
    const snapshot = app.exportScene(live);
    expect(snapshot.time).toEqual({ currentTime: 40, speed: 1, autoPlay: false, loop: false });
    await restored.init(snapshot);
    expect(first(restored, 'trace-only').getId()).toBe('new');
    await app.layers.remove('trace-only');
    await app.data.clear();
  } finally {
    await restored.dispose();
    await app.dispose();
  }
});

it('binds the latest rows after a pending URL resolves and preserves the reference URL', async () => {
  const app = createApp();
  let finish!: (value: unknown) => void;
  const json = new Promise((resolve) => {
    finish = resolve;
  });
  const fetch = vi.fn(async () => ({ ok: true, json: () => json }));
  vi.stubGlobal('fetch', fetch);
  try {
    const layer = parseGISAppConfig({
      ...shared,
      layers: [{ ...shared.layers[0], source: { type: 'url', url: './cars.json' } }],
    }).layers![0];
    await app.init(parseGISAppConfig({ map: scene.map, data: shared.data }));
    const pending = app.layers.add(layer);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    app.data.get('log')!.update(updated);
    finish(cars.source!.data);
    await pending;
    expect(first(app).get('speed')).toBe(70);
    expect(app.exportScene({ baseUrl: 'https://example.test/app/' }).layers![0].source).toEqual({
      type: 'url',
      url: 'https://example.test/app/cars.json',
    });
    expect(app.exportScene(live).layers![0].source).toEqual(cars.source);
  } finally {
    await app.dispose();
  }
});

it('aborts a pending spatial request and releases a staged sibling on disposal', async () => {
  const app = createApp();
  const abort = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => {
            abort();
            reject(new Error('cancelled'));
          });
        })
    )
  );
  await app.init(parseGISAppConfig({ map: scene.map, data: shared.data }));
  const group = parseGISAppConfig({
    ...shared,
    layers: [
      {
        id: 'pending',
        type: 'GROUP',
        children: [
          shared.layers[0],
          { ...shared.layers[1], source: { type: 'url', url: 'pending.json' } },
        ],
      },
    ],
  }).layers![0];
  const table = app.data.get('log')!;
  const pending = expect(app.layers.add(group)).rejects.toThrow();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  await app.dispose();
  await pending;
  expect(abort).toHaveBeenCalledOnce();
  expect(table.status).toBe('disposed');
  expect(app.data.get('layer:a')).toBeUndefined();
  expect(app.data.get('layer:b')).toBeUndefined();
});

it('synchronizes an unaffected source after clamping without changing its version and rejects frame exports', async () => {
  const app = createApp();
  try {
    const config = {
      map: scene.map,
      data: { ...shared.data, trace: scene.data.trace },
      layers: [shared.layers[0], trace],
    };
    await app.init(parseGISAppConfig(config));
    const vehicle = app.layers.get('a')!;
    const other = app.layers.get('trace-only')!;
    const versions = [vehicle.version, other.version];
    const car = first(app);
    const previous = app.time.getState();
    const checks: unknown[] = [];
    car.getGeometry()!.once('change', () => {
      for (const get of [() => app.layers.exportConfig(), () => app.exportScene(live)]) {
        try {
          get();
        } catch (error) {
          checks.push(error);
        }
      }
    });
    app.time.seek(1000);
    expect(previous.currentTime).toBe(0);
    const busy = expect.objectContaining({ detail: expect.objectContaining({ reason: 'busy' }) });
    expect(checks).toEqual([busy, busy]);
    app.data.get('log')!.update([]);
    expect(app.time.getState()).toMatchObject({
      range: { start: 2000, end: 8000 },
      currentTime: 2000,
    });
    expect(longitude(first(app, 'trace-only'))).toBeCloseTo(108.94);
    expect(vehicle.version).toBe(versions[0] + 1);
    expect(other.version).toBe(versions[1]);
    expect(longitude(car)).toBeCloseTo(108.93);
    expect(app.exportScene().time).not.toHaveProperty('range');
  } finally {
    await app.dispose();
  }
});

it('separates inferred fields from position-only indexes and isolates app instances', async () => {
  const compile = vi.spyOn(temporal, 'compileSeries');
  const app = createApp();
  const other = createApp();
  const { linearFields: _linear, ...axis } = shared.layers[0].timeAxis;
  const layers = [
    { ...shared.layers[0], timeAxis: axis },
    { ...shared.layers[1], timeAxis: { ...axis, fields: [] } },
  ];
  try {
    await app.init(parseGISAppConfig({ ...shared, layers }));
    await other.init(parseGISAppConfig({ ...shared, layers: [layers[0]] }));
    expect(compile).toHaveBeenCalledTimes(3);
    app.data.get('log')!.update(updated);
    expect(compile).toHaveBeenCalledTimes(5);
    expect(first(app).get('speed')).toBe(70);
    expect(first(app, 'b').get('speed')).toBeUndefined();
    expect(longitude(first(app, 'b'))).toBeCloseTo(10);
    expect(first(other).get('speed')).toBe(10);
    expect(longitude(first(other))).toBeCloseTo(108.94);
    await app.layers.remove('b');
    app.data.get('log')!.update(updated);
    expect(compile).toHaveBeenCalledTimes(6);
    await app.layers.add(
      parseGISAppConfig({ ...shared, layers: [{ ...layers[0], id: 'copy' }] }).layers![0]
    );
    expect(compile).toHaveBeenCalledTimes(6);
    expect(first(app, 'copy').get('speed')).toBe(70);
  } finally {
    await other.dispose();
    await app.dispose();
  }
});
