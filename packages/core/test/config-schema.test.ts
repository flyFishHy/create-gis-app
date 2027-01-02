import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createGISApp, parseGISAppConfig, type LayerTimeAxis } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';

const schemaPath = resolve(process.cwd(), 'schemas/gis-app-config.schema.json');

describe('playback configuration', () => {
  let validate: (config: unknown) => boolean;
  beforeAll(async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    validate = new Ajv2020({ allErrors: true }).compile(schema);
  });

  const data = {
    rows: { type: 'inline', data: [] },
    shapes: { type: 'url', url: './points.json', format: 'json' },
  } as const;
  const axis: LayerTimeAxis = {
    source: { type: 'ref', key: 'rows' },
    joinField: 'id',
    timeField: 'ts',
  };
  const base = {
    id: 'points',
    type: 'geojson',
    source: { type: 'ref', key: 'shapes' },
    timeAxis: axis,
  } as const;
  const layer = (patch: object) => ({ data, layers: [{ ...base, ...patch }] });
  const withAxis = (patch: object) => layer({ timeAxis: { ...axis, ...patch } });
  const synthetic = {
    id: 'track',
    type: 'geojson',
    timeAxis: { ...axis, position: 'coord' },
  } as const;
  const group = (child: unknown) => ({ id: 'group', type: 'GROUP', children: [child] });

  it('validates the example and nested configurations without rewriting or loading the sources', () => {
    for (const config of [
      scene,
      {
        data,
        layers: [group(base), synthetic],
        time: { range: { start: 0, end: 0 }, currentTime: -1, speed: 0.5 },
      },
      withAxis({
        timeFormat: 'epoch-s',
        fields: ['kpi'],
        linearFields: ['kpi'],
        sampling: 'exact',
      }),
      withAxis({
        position: 'lon.lat',
        positionProjection: 'EPSG:3857',
        interpolation: 'previous',
        sampling: 'nearest',
        maxGapMs: 1,
      }),
      layer({
        source: { type: 'url', url: 'shapes.json' },
        timeAxis: { ...axis, timeFormat: 'iso8601' },
      }),
      {
        layers: [{ id: 'custom', type: 'ext', source: { type: 'custom' }, extra: 1 }],
        extension: { active: true },
      },
    ]) {
      expect(validate(config)).toBe(true);
      const parsed = parseGISAppConfig(config);
      expect(parsed).toEqual(config);
      expect(validate(parsed)).toBe(true);
      expect(parseGISAppConfig(parsed)).toEqual(parsed);
    }
    const parsed = parseGISAppConfig(scene);
    expect(Object.isFrozen(parsed.time?.range)).toBe(true);
    expect(Object.isFrozen(parsed.layers?.[1]?.timeAxis?.source)).toBe(true);
  });

  function invalid(input: unknown, path: string) {
    expect(() => parseGISAppConfig(input)).toThrow(
      expect.objectContaining({
        code: 'CONFIG_INVALID',
        stage: 'config-validation',
        detail: { path },
      })
    );
  }

  it.each([
    ['time.speed', { time: { speed: -1 } }],
    ['time.currentTime', { time: { currentTime: 0.5 } }],
    ['time.range.end', { time: { range: { start: 1 } } }],
    ['time.loop', { time: { loop: 0 } }],
    ['time.autoPlay', { time: { autoPlay: 'true' } }],
    ['time.unknown', { time: { unknown: 0 } }],
    ['layers[0].timeAxis', layer({ type: 'xyz' })],
    ['layers[0].timeAxis', { data, layers: [{ ...group(base), timeAxis: axis }] }],
    ['layers[0].options.timeAxis', layer({ options: { timeAxis: axis } })],
    ['layers[0].source', { data, layers: [{ id: 'p', type: 'geojson', timeAxis: axis }] }],
    ['layers[0].source.other', layer({ source: { ...base.source, other: 1 } })],
    [
      'layers[0].timeAxis.joinField',
      {
        data,
        layers: [
          {
            ...synthetic,
            timeAxis: { ...synthetic.timeAxis, joinField: { featureField: 'a', recordField: 'b' } },
          },
        ],
      },
    ],
    [
      'layers[0].children[0].timeAxis.position.y',
      { data, layers: [group({ ...base, timeAxis: { ...axis, position: { x: 'lon' } } })] },
    ],
  ] as const)('rejects malformed configuration at %s in Schema and Runtime', (path, config) => {
    expect(validate(config)).toBe(false);
    invalid(config, path);
  });

  it.each([
    ['type', { type: 'track' }],
    ['mode', { mode: 'position' }],
    ['source.key', { source: { type: 'ref', key: 'layer:private' } }],
    ['source.type', { source: { type: 'url', key: 'rows' } }],
    ['source.extra', { source: { ...axis.source, extra: true } }],
    ['position', { position: null }],
    ['position', { position: ' ' }],
    ['position.x', { position: {} }],
    ['position.y', { position: { x: 'x' } }],
    ['joinField.recordField', { joinField: { featureField: 'id' } }],
    ['timeField', { timeField: ' ts' }],
    ['timeFormat', { timeFormat: 'utc' }],
    ['fields', { fields: [] }],
    ['fields[1]', { fields: ['a', 'a'] }],
    ['linearFields[0]', { linearFields: [''] }],
    ['sampling', { sampling: 'linear' }],
    ['interpolation', { interpolation: 'linear' }],
    ['positionProjection', { positionProjection: 'EPSG:3857' }],
    ['maxGapMs', { maxGapMs: 0 }],
    ['maxGapMs', { maxGapMs: 2 ** 53 }],
  ] as const)('rejects malformed timeAxis.%s in Schema and Runtime', (field, patch) => {
    const config = withAxis(patch);
    expect(validate(config)).toBe(false);
    invalid(config, `layers[0].timeAxis.${field}`);
  });

  it.each([
    ['time.range.end', { time: { range: { start: 1, end: 0 } } }],
    ['layers[0].source.key', layer({ source: axis.source })],
    ['layers[0].source.key', { data: { rows: data.rows }, layers: [base] }],
    ['layers[0].timeAxis.source.key', { layers: [synthetic] }],
    ['layers[0].timeAxis.source.key', withAxis({ source: { type: 'ref', key: 'toString' } })],
    [
      'layers[0].timeAxis.source.key',
      { data: { rows: { type: 'url', url: 'r', format: 'text' } }, layers: [synthetic] },
    ],
    ['layers[0].timeAxis.position.y', withAxis({ position: { x: 'x', y: 'x' } })],
    ['layers[0].timeAxis.timeField', withAxis({ timeField: 'id' })],
    ['layers[0].timeAxis.fields[0]', withAxis({ position: 'lon', fields: ['lon'] })],
    [
      'layers[0].timeAxis.fields[0]',
      withAxis({ joinField: { featureField: 'key', recordField: 'id' }, fields: ['key'] }),
    ],
    [
      'layers[0].timeAxis.linearFields[0]',
      withAxis({ fields: ['speed'], linearFields: ['other'] }),
    ],
  ] as const)('reserves semantic checks at %s for Runtime', (path, config) => {
    expect(validate(config)).toBe(true);
    invalid(config, path);
  });

  it('protects reserved attributes and preserves the original recursive path before loading data', async () => {
    for (const field of [
      'id',
      'ts',
      'geometry',
      'gisToolId',
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      invalid(withAxis({ fields: [field] }), 'layers[0].timeAxis.fields[0]');
    }
    const app = createGISApp();
    const load = vi.spyOn(app.data, 'load');
    try {
      await expect(
        app.init({
          data: { shapes: data.shapes },
          layers: [{ id: 'root', type: 'GROUP', children: [base] }],
        })
      ).rejects.toMatchObject({
        code: 'CONFIG_INVALID',
        detail: { path: 'layers[0].children[0].timeAxis.source.key' },
      });
      expect(load).not.toHaveBeenCalled();
    } finally {
      await app.dispose();
    }
  });

  it('checks runtime data for add and addChild, and rejects retargeting via update', async () => {
    const app = createGISApp().use(
      createFakeMapPlugin(undefined, {
        geojson: createFakeLayerDefinition(({ timeAxis }) => ({
          setVisible() {},
          setZIndex() {},
          dispose() {},
          playback: timeAxis && { getExtent: () => null, prepareFrame: () => undefined },
        })),
      })
    );
    try {
      await app.init({
        layers: [{ id: 'root', type: 'GROUP', children: [{ id: 'ordinary', type: 'geojson' }] }],
      });
      await expect(app.layers.add(base)).rejects.toMatchObject({
        code: 'DATASET_NOT_FOUND',
        stage: 'time-bind',
        detail: { dataSetId: 'rows' },
      });
      const rows = await app.data.load({ type: 'inline', data: [] }, { id: 'rows' });
      await expect(app.layers.addChild('root', base)).rejects.toMatchObject({
        code: 'DATASET_NOT_FOUND',
        detail: { dataSetId: 'shapes' },
      });
      await app.data.load(
        { type: 'inline', data: { type: 'FeatureCollection', features: [] } },
        { id: 'shapes' }
      );
      const load = vi.spyOn(app.data, 'load');
      const added = await app.layers.addChild('root', base);
      expect(load).not.toHaveBeenCalled();
      expect(app.data.get('rows')).toBe(rows);
      const version = added.version;
      const change = { visible: false, timeAxis: axis };
      await expect(added.update(change)).rejects.toMatchObject({
        code: 'CONFIG_INVALID',
        detail: { path: 'layer.update.timeAxis' },
      });
      await expect(
        app.layers.update(added.id, { options: { timeAxis: {} } })
      ).rejects.toMatchObject({
        code: 'CONFIG_INVALID',
        detail: { path: 'layer.update.options.timeAxis' },
      });
      expect(added.version).toBe(version);
      expect(added.visible).toBe(true);
      await app.layers.remove(added.id);
      await rows.dispose();
      await expect(app.layers.add(base)).rejects.toMatchObject({
        code: 'APP_INVALID_STATE',
        stage: 'time-bind',
      });
    } finally {
      await app.dispose();
    }
  });
});

describe('GIS app config JSON Schema', () => {
  it('validates the actual Basic Vue configuration', async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    const config = JSON.parse(
      await readFile(resolve(process.cwd(), 'examples/basic-vue/src/appConfig.json'), 'utf8')
    );
    const validate = new Ajv2020({ allErrors: true }).compile(schema);
    expect(validate(config), JSON.stringify(validate.errors)).toBe(true);
  });
  it('accepts a valid serializable GIS app config', async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    const ajv = new Ajv2020({ allErrors: true });
    const validate = ajv.compile(schema);
    expect(
      validate({
        map: { center: [0, 0], zoom: 3 },
        layers: [{ id: 'cities', type: 'geojson', source: { type: 'url', url: '/cities.json' } }],
        tools: {
          draw: { targets: { point: 'locations' } },
          measure: { targets: { area: 'plots' } },
        },
        ui: {
          layout: 'docked-dashboard',
          theme: {
            mode: 'dark',
            tokens: {
              colorPrimary: '#3b82f6',
              panelStyle: 'liquid',
              panelOpacity: '72%',
              panelBlur: '16px',
              panelSpecular: '35%',
            },
          },
          panels: [{ id: 'legend', visible: true, position: 'right' }],
          timePicker: {
            granularities: ['hour', 'week'],
            defaultMode: 'range',
            defaultTimeZone: 'UTC',
            minTime: 0,
          },
        },
      })
    ).toBe(true);
  });

  it('rejects unknown properties and malformed values', async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    const validate = new Ajv2020({ allErrors: true }).compile(schema);
    expect(validate({ map: { zoom: 'far' }, surprise: true })).toBe(false);
    expect(validate.errors?.length).toBeGreaterThan(0);
    const badSubtitle = { title: { content: 'Dashboard', subtitle: 42 } };
    expect(validate(badSubtitle)).toBe(false);
    expect(() => parseGISAppConfig(badSubtitle)).toThrow('title.subtitle must be a string');
    const badTargets = { tools: { draw: { targets: { point: ' ' } } } };
    expect(validate(badTargets)).toBe(false);
    expect(() => parseGISAppConfig(badTargets)).toThrow('non-empty layer ID');
    const badGranularities = { ui: { timePicker: { granularities: ['hour', 'hour'] } } };
    expect(validate(badGranularities)).toBe(false);
    expect(() => parseGISAppConfig(badGranularities)).toThrow('unique supported units');
    expect(() =>
      parseGISAppConfig({ ui: { timePicker: { defaultTimeZone: 'Invalid/Zone' } } })
    ).toThrow('IANA time zone');
    const config = (item: unknown) => ({
      layers: [
        { id: 'data', type: 'geojson', legend: { type: 'category', field: 'kind', items: [item] } },
      ],
    });
    expect(validate(config({ id: 'a', label: 'A', values: [1, '1', false] }))).toBe(true);
    expect(validate(config({ id: 'a', label: 'A', values: [] }))).toBe(false);
    expect(validate(config({ id: 'a', label: 'A', values: [1, 1] }))).toBe(false);
    expect(validate(config({ id: 'a', label: 'A', values: [1], value: 1 }))).toBe(false);
    expect(validate(config({ id: 'a', label: 'A' }))).toBe(false);
  });

  it('validates stroke opacity in the schema and Runtime', async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    const validate = new Ajv2020({ allErrors: true }).compile(schema);
    const config = (strokeOpacity: number) => ({
      layers: [{ id: 'data', type: 'geojson', style: { strokeOpacity } }],
    });
    expect(validate(config(0))).toBe(true);
    expect(parseGISAppConfig(config(0)).layers?.[0]?.style?.strokeOpacity).toBe(0);
    expect(validate(config(1.25))).toBe(false);
    expect(() => parseGISAppConfig(config(1.25))).toThrow(
      'Stroke opacity must be between 0 and 1.'
    );
  });

  it('accepts named legend entries and rejects mixed legacy and list configuration', async () => {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    const validate = new Ajv2020({ allErrors: true }).compile(schema);
    const legend = { id: 'kind', type: 'category' };
    const layer = { id: 'layer', type: 'geojson', legends: [legend], activeLegendId: 'kind' };
    expect(validate({ layers: [layer] })).toBe(true);
    expect(validate({ layers: [{ ...layer, legends: [{ type: 'category' }] }] })).toBe(false);
    expect(validate({ layers: [{ ...layer, legend }] })).toBe(false);
  });
});
