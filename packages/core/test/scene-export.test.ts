import { readFile } from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import { expect, it, vi } from 'vitest';
import { exportLayerSources } from '../src/layers/layer-config-export.js';
import { createGISApp, parseGISAppConfig, type JsonValue } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';

const vector = createFakeLayerDefinition((config) => {
  let opacity = Number(config.options?.opacity ?? 1);
  return {
    setVisible() {},
    setZIndex() {},
    dispose() {},
    commitUpdate(patch) {
      if (patch.options?.mode === 'bad') {
        throw new Error('invalid mode');
      }
    },
    capabilities: {
      opacity: {
        getOpacity: () => opacity,
        setOpacity(value) {
          opacity = value;
        },
      },
    },
    configExport: {
      projectOptions: (previous, patch) => ({ ...previous, mode: patch.mode ?? 'default' }),
    },
  };
});

it('round trips the committed tree, own visibility, projection, options and schemes', async () => {
  const build = () => createGISApp().use(createFakeMapPlugin(undefined, { vector }));
  const app = build();
  const restored = build();
  try {
    await app.init({
      map: { center: [2, 3], zoom: 4, projection: 'EPSG:3857' },
      layers: [
        {
          id: 'group',
          type: 'GROUP',
          visible: false,
          children: [
            { id: 'a', type: 'vector', options: { mode: 'default' } },
            { id: 'b', type: 'vector', visible: false, zIndex: 4 },
          ],
        },
        { id: 'empty', type: 'GROUP', children: [{ id: 'gone', type: 'vector' }] },
        { id: 'replace', type: 'vector', title: 'Old' },
      ],
    });
    await app.layers.remove('gone');
    await app.layers.remove('replace');
    await app.layers.add({ id: 'replace', type: 'vector', title: 'New', zIndex: -2 });
    await app.layers.add({ id: 'temporary', type: 'vector' }, { transient: true });
    await app.layers.addChild('group', { id: 'c', type: 'vector' });
    await app.layers.setOpacity('group', 0.35);
    app.layers.move('a', { targetId: 'b', position: 'after' });
    await app.layers.update('a', {
      style: { fillColor: '#556677' },
      legends: [
        {
          id: 'scheme',
          type: 'category',
          field: 'value',
          items: [{ id: 'rule', label: 'One', values: [1] }],
        },
      ],
      activeLegendId: 'scheme',
      options: { mode: 'latest', ignored: true },
    });
    await expect(app.layers.update('a', { options: { mode: 'bad' } })).rejects.toThrow(
      'invalid mode'
    );
    app.map.getView().setCenter([25, 30]);
    const scene = app.exportScene();
    expect(scene.map?.center).toEqual([25, 30]);
    expect(scene.layers?.map(({ id }) => id)).toEqual(['replace', 'group']);
    expect(scene.layers?.[1]?.children?.map(({ id }) => id)).toEqual(['c', 'b', 'a']);
    expect(scene.layers?.[1]?.children?.[2]).toMatchObject({
      visible: true,
      options: { opacity: 0.35, mode: 'latest' },
      activeLegendId: 'scheme',
    });
    expect(scene.layers?.[1]?.children?.[2]?.options).not.toHaveProperty('ignored');
    const copied = JSON.parse(JSON.stringify(scene));
    const schema = JSON.parse(await readFile('schemas/gis-app-config.schema.json', 'utf8'));
    expect(new Ajv2020().compile(schema)(copied)).toBe(true);
    const parsed = parseGISAppConfig(copied);
    app.layers.validateConfig(parsed.layers!);
    await restored.init(parsed);
    expect(restored.layers.get('a')?.ownVisible).toBe(true);
    expect(restored.layers.get('a')?.visible).toBe(false);
    expect(restored.layers.get('replace')?.title).toBe('New');
    expect(restored.exportScene()).toEqual(app.exportScene());
  } finally {
    await Promise.all([app.dispose(), restored.dispose()]);
  }
});

it('checks credentials and preserves URL templates during export', async () => {
  const app = createGISApp().use(createFakeMapPlugin(undefined, { vector }));
  try {
    await app.init({
      layers: [{ id: 'tile', type: 'vector', source: { url: './tiles/{z}/{x}.png' } }],
    });
    expect(app.exportScene().layers?.[0]?.source).toEqual({ url: './tiles/{z}/{x}.png' });
    expect(
      app.exportScene({ baseUrl: 'https://example.test/app/index.html' }).layers?.[0]?.source
    ).toEqual({ url: 'https://example.test/app/tiles/{z}/{x}.png' });
    const unsafe = await app.layers.add({
      id: 'unsafe',
      type: 'vector',
      source: { url: 'https://example.test/tiles?authToken=synthetic' },
    });
    expect(() => app.exportScene()).toThrow(
      expect.objectContaining({
        detail: { reason: 'credentials', path: 'layers.unsafe.source.url' },
      })
    );
    await unsafe.dispose();
    expect(() => app.exportScene({ dataPolicy: 'inline-live' })).toThrow(
      expect.objectContaining({
        detail: { reason: 'inline-source-unavailable', path: 'layers.tile' },
      })
    );
  } finally {
    await app.dispose();
  }
});

it('preserves ties between rendered leaves under different parents', async () => {
  const build = () => createGISApp().use(createFakeMapPlugin(undefined, { vector }));
  const app = build();
  const restored = build();
  try {
    await app.init({
      layers: [
        {
          id: 'group',
          type: 'GROUP',
          children: [
            { id: 'a', type: 'vector', zIndex: 0 },
            { id: 'top', type: 'vector', zIndex: 10 },
          ],
        },
        { id: 'b', type: 'vector', zIndex: 0 },
      ],
    });
    await app.layers.addChild('group', { id: 'later', type: 'vector', zIndex: 0 });
    await restored.init(app.exportScene());
    const order = (runtime: typeof app) =>
      runtime.layers
        .list()
        .filter(({ type }) => type !== 'GROUP')
        .sort((first, second) => first.zIndex - second.zIndex)
        .map(({ id }) => id);
    expect(order(app)).toEqual(['a', 'b', 'later', 'top']);
    expect(order(restored)).toEqual(order(app));
  } finally {
    await Promise.all([app.dispose(), restored.dispose()]);
  }
});

const temporalLayer = {
  type: 'geojson',
  id: 'track',
  source: { type: 'ref', key: 'base' },
  timeAxis: {
    source: { type: 'ref', key: 'log' },
    position: 'xy',
    timeField: 'ts',
    joinField: 'id',
  },
} as const;

it('allows exact refs only in the two playback source slots', () => {
  const project = (layer: Parameters<typeof exportLayerSources>[0]) =>
    exportLayerSources(layer, 'layers.track', {}, () => undefined);
  const result = project(temporalLayer);
  expect(result.source).toEqual(temporalLayer.source);
  expect(result.timeAxis).toEqual(temporalLayer.timeAxis);
  expect(Object.isFrozen(result.source)).toBe(true);
  expect(Object.isFrozen(result.timeAxis!.source)).toBe(true);
  const invalid = expect.objectContaining({
    detail: expect.objectContaining({ reason: 'invalid-ref' }),
  });
  const extras: Record<string, JsonValue>[] = [
    { headers: {} },
    { extra: 1 },
    { key: ' ' },
    { key: 'layer:a' },
  ];
  for (const extra of extras) {
    expect(() =>
      project({ ...temporalLayer, source: { ...temporalLayer.source, ...extra } })
    ).toThrow(invalid);
    const axis = {
      ...temporalLayer.timeAxis,
      source: { ...temporalLayer.timeAxis.source, ...extra },
    };
    expect(() => project({ ...temporalLayer, timeAxis: axis })).toThrow(invalid);
  }
  const unsafe = expect.objectContaining({
    detail: expect.objectContaining({ reason: 'credentials' }),
  });
  const unsafeSources: JsonValue[] = [
    temporalLayer.source,
    { type: 'custom', nested: temporalLayer.source },
    { headers: {} },
    { key: 'value' },
  ];
  for (const source of unsafeSources) {
    expect(() => project({ type: 'vector', id: 'ordinary', source })).toThrow(unsafe);
  }
  expect(() =>
    project({ ...temporalLayer, source: { type: 'inline', data: [], headers: {} } })
  ).toThrow(unsafe);
});

it('rejects credential-shaped dictionary keys without treating inline payload keys as secrets', async () => {
  const app = createGISApp();
  try {
    await app.init({ data: { key: { type: 'inline', data: [{ key: 1 }] } } });
    expect(() => app.exportScene()).toThrow(
      expect.objectContaining({ detail: { reason: 'credentials', path: '$.data.key' } })
    );
  } finally {
    await app.dispose();
  }
});

it('retains relative declarations, resolves URLs and exports only ready snapshots with autoplay off', async () => {
  const geojson = createFakeLayerDefinition(() => ({
    setVisible() {},
    setZIndex() {},
    dispose() {},
    playback: { getExtent: () => ({ start: 1, end: 50 }), prepareFrame: () => undefined },
  }));
  const app = createGISApp().use(createFakeMapPlugin(undefined, { geojson }));
  const payload = [{ id: 1, ts: 1, xy: [0, 1], key: 'business' }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => payload }))
  );
  try {
    await app.init({
      data: { base: { type: 'inline', data: [] }, log: { type: 'url', url: './log.json' } },
      time: { autoPlay: true, currentTime: 12 },
      layers: [temporalLayer],
    });
    app.time.pause();
    const reference = app.exportScene({ baseUrl: 'https://example.test/path/' });
    expect(reference.data?.log.url).toBe('https://example.test/path/log.json');
    expect(reference.time).toEqual({ currentTime: 12, speed: 1, loop: false, autoPlay: false });
    expect(app.exportScene().data?.log.url).toBe('./log.json');
    const live = app.exportScene({ dataPolicy: 'inline-live' });
    expect(live.data?.log).toEqual({ type: 'inline', data: payload });
    expect(live.data?.log.data).not.toBe(payload);
    expect(Object.isFrozen((live.data?.log.data as unknown[])[0])).toBe(true);
    await app.data.remove('log');
    expect(() => app.exportScene({ dataPolicy: 'inline-live' })).toThrow(
      expect.objectContaining({
        detail: { reason: 'inline-source-unavailable', path: 'layers.track.timeAxis.source.key' },
      })
    );
  } finally {
    vi.unstubAllGlobals();
    await app.dispose();
  }
});
