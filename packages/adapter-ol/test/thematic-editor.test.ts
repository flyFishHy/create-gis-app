import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createGISApp,
  parseGISAppConfig,
  type LayerLegend,
  type LegendValue,
} from '@gis-kit/gis-core';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import type VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import type Style from 'ol/style/Style.js';
import { createVueUI } from '../../ui-vue/src/vue-ui.js';
import {
  baseColor,
  categoryCases,
  categoryItems,
  intervalCases,
  intervalItems,
  missingColor,
} from '../../geojson-style-kit/test/matching-cases.js';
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

async function startEditor() {
  const app = createGISApp()
    .use(createOLAdapter({ tools: false, controls: false, interactions: false }))
    .use(createVueUI({ config: { locale: 'en' } }));
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await app.init({
      layers: [
        {
          id: 'observations',
          type: 'geojson',
          style: { fillColor: '#aaaaaa' },
          source: { type: 'inline', data: { type: 'FeatureCollection', features: [] } },
          legend: {
            type: 'category',
            field: 'value',
            title: 'Saved scheme',
            noData: { id: 'missing', label: 'Missing', color: '#bbbbbb' },
            items: [
              { id: 'one', label: 'One', values: [1], color: '#bbbbff' },
              { id: 'group', label: 'Other', values: ['1', ''], color: '#00ff00' },
            ],
          },
        },
      ],
    });
    const mapLayer = useOLMap(app).getLayers().item(0) as VectorLayer<VectorSource>;
    return {
      app,
      host,
      mapLayer,
      source: mapLayer.getSource()!,
      layer: app.layers.get('observations')!,
    };
  } catch (error) {
    host.remove();
    await app.dispose();
    throw error;
  }
}

function makeFeature(value: unknown, index: number) {
  const feature = new Feature(new Point([index, index]));
  if (value !== undefined) feature.set('value', value);
  feature.set('stamp', index + 100);
  return feature;
}

function clickText(host: ParentNode, label: string) {
  [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent?.trim() === label)!
    .click();
}

async function openRuleEditor(host: HTMLElement, editQuickDraft?: (editor: HTMLElement) => void) {
  host.querySelector<HTMLButtonElement>('.gis-ui-legend-edit')!.click();
  await flushPromises();
  const editor = host.querySelector<HTMLElement>('.gis-ui-layer-editor')!;
  editQuickDraft?.(editor);
  clickText(editor, 'Style settings');
  await flushPromises();
  const dialog = host.querySelector<HTMLDialogElement>('.gis-ui-layer-style-dialog')!;
  clickText(dialog, 'Rendering & legends');
  await flushPromises();
  dialog.querySelector<HTMLButtonElement>('tbody [aria-label="Edit"]')!.click();
  await flushPromises();
  return dialog;
}

function save(dialog: HTMLDialogElement) {
  dialog
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return flushPromises();
}

it('renders the shared matching cases and filters only ordinary rule matches', async () => {
  const { app, host, mapLayer, layer, source } = await startEditor();
  const examples = [
    {
      scheme: {
        type: 'category',
        field: 'value',
        items: categoryItems.map(({ value, count: _count, ...item }) => ({
          ...item,
          values: [value],
        })),
      },
      cases: categoryCases,
      filter: 'number',
    },
    {
      scheme: {
        type: 'interval',
        field: 'value',
        ranges: intervalItems.map(({ count: _count, ...item }) => item),
      },
      cases: intervalCases,
      filter: 'high',
    },
  ] as const satisfies readonly {
    scheme: LayerLegend;
    cases: typeof categoryCases;
    filter: string;
  }[];
  try {
    for (const { scheme, cases, filter } of examples) {
      await layer.update({
        style: { fillColor: baseColor },
        legend: { ...scheme, noData: { id: filter, label: 'Missing', color: missingColor } },
      });
      const samples = cases.map((example, index) => {
        const feature = makeFeature(example.value, index);
        feature.setId(index);
        return { ...example, feature };
      });
      source.clear();
      source.addFeatures(samples.map(({ feature }) => feature));
      const styleFor = (feature: Feature) =>
        mapLayer.getStyleFunction()?.(feature, 1) as Style | undefined;
      for (const example of samples) {
        expect(styleFor(example.feature)?.getFill()?.getColor(), example.name).toBe(example.color);
      }
      layer.setLegendFilter(filter);
      for (const example of samples) {
        const included = example.ruleId === filter;
        expect(Boolean(styleFor(example.feature)), example.name).toBe(included);
        expect(
          app.layers.canSelectFeature({ layerId: 'observations', id: example.feature.getId() }),
          example.name
        ).toBe(included);
      }
      layer.setLegendFilter(undefined);
    }
  } finally {
    await app.dispose();
    host.remove();
  }
});

it('generates draft rules from full observations, preserves equivalent rule IDs and applies map colors and filters', async () => {
  const { app, host, mapLayer, source, layer } = await startEditor();
  try {
    expect(layer.getFieldObservations('value')).toEqual([]);
    const values = ['1', '', 1, 1, 1, null, undefined, Infinity, { nested: true }, []];
    const features = values.map(makeFeature);
    const noGeometry = new Feature({ value: null });
    source.addFeatures([...features, noGeometry]);
    const snapshot = layer.getFieldObservations('value')!;
    expect(snapshot).toEqual(
      expect.arrayContaining([1, '1', '', null, undefined, { kind: 'invalid' }])
    );
    expect(snapshot).toHaveLength(11);
    expect(snapshot.filter((value) => value === 1)).toHaveLength(3);
    expect(Object.isFrozen(snapshot)).toBe(true);
    const invalid = snapshot.filter((value) => value && typeof value === 'object');
    expect(invalid).toHaveLength(3);
    expect(invalid.every((value) => value === invalid[0] && Object.isFrozen(value))).toBe(true);
    layer.setLegendFilter('one');
    expect(layer.getFieldObservations('value')).toEqual(snapshot);
    await app.mount(host);
    let dialog = await openRuleEditor(host);
    clickText(dialog, 'Generate rules');
    await flushPromises();
    expect(layer.legend?.items?.map(({ id }) => id)).toEqual(['one', 'group']);
    clickText(dialog, 'Cancel');
    await flushPromises();
    host
      .querySelector<HTMLButtonElement>('.gis-ui-legend-editor button[aria-label="Close"]')!
      .click();
    await flushPromises();
    expect(layer.legend?.items?.map(({ id }) => id)).toEqual(['one', 'group']);
    dialog = await openRuleEditor(host);
    clickText(dialog, 'Generate rules');
    await save(dialog);

    const items = layer.legend!.items!;
    expect(items.map(({ values }) => values)).toEqual([[1], [''], ['1']]);
    expect(items[0]?.id).toBe('one');
    expect(items.some(({ id }) => id === 'group')).toBe(false);
    expect(layer.getLegendFilter()).toBe('one');
    const styleFor = (feature: Feature) =>
      mapLayer.getStyleFunction()!(feature, 1) as Style | undefined;
    expect(styleFor(features[0]!)).toBeUndefined();
    expect(styleFor(features[2]!)?.getFill()?.getColor()).toBe(items[0]?.color);
    layer.setLegendFilter(undefined);
    for (const [index, value] of values.entries()) {
      const rule = items.find((item) => item.values?.includes(value as LegendValue));
      const fallback = value == null ? '#bbbbbb' : '#aaaaaa';
      expect(styleFor(features[index]!)?.getFill()?.getColor()).toBe(rule?.color ?? fallback);
    }
    expect(
      parseGISAppConfig({
        layers: [
          {
            id: 'roundtrip',
            type: 'geojson',
            legend: JSON.parse(JSON.stringify(layer.legendConfig)),
          },
        ],
      }).layers?.[0]?.legend
    ).toEqual(layer.legendConfig);

    layer.setLegendFilter(items[1]!.id);
    features[1]!.set('value', 'replacement');
    expect(layer.getFieldObservations('value')).toContain('replacement');
    expect(snapshot).toContain('');
    dialog = await openRuleEditor(host);
    clickText(dialog, 'Generate rules');
    await save(dialog);
    expect(layer.getLegendFilter()).toBeUndefined();
    expect(layer.legend?.items?.some(({ values }) => values?.includes('replacement'))).toBe(true);
    await layer.update({
      legend: {
        type: 'interval',
        field: 'value',
        ranges: [
          { id: 'first', min: 0, max: 2, color: '#ff0000' },
          { id: 'changed', min: 3, max: 5, color: '#00ff00' },
        ],
      },
    });
    source.clear();
    source.addFeatures([makeFeature(0, 0), makeFeature(10, 1)]);
    layer.setLegendFilter('changed');
    dialog = await openRuleEditor(host, (editor) => {
      for (const [name, value] of [
        ['rangeMin-1', '2'],
        ['rangeMax-1', '4'],
      ]) {
        const input = editor.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    clickText(dialog, 'Generate rules');
    await save(dialog);
    const ranges = layer.legend!.ranges!;
    expect(ranges.map(({ min, max, includeMax }) => [min, max, includeMax])).toEqual([
      [0, 2, false],
      [2, 4, false],
      [4, 6, false],
      [6, 8, false],
      [8, 10, true],
    ]);
    expect(ranges[0]?.id).toBe('first');
    expect(ranges[1]?.id).not.toBe('changed');
    expect(layer.getLegendFilter()).toBeUndefined();
    for (const [value, ruleIndex] of [
      [0, 0],
      [2, 1],
      [4, 2],
      [6, 3],
      [8, 4],
      [10, 4],
    ]) {
      expect(styleFor(makeFeature(value, 0))?.getFill()?.getColor()).toBe(ranges[ruleIndex]?.color);
    }
    expect(styleFor(makeFeature(11, 0))?.getFill()?.getColor()).toBe('#aaaaaa');
    source.clear();
    source.addFeatures([1, 1, 1, 10].map(makeFeature));
    dialog = await openRuleEditor(host);
    dialog
      .querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Classification method"]')!
      .click();
    await flushPromises();
    [...dialog.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.trim() === 'Quantile')!
      .click();
    await flushPromises();
    clickText(dialog, 'Generate rules');
    await save(dialog);
    const quantiles = layer.legend!.ranges!;
    expect(quantiles).toHaveLength(2);
    expect(quantiles[0]?.min).toBe(1);
    expect(quantiles[0]?.max).toBeCloseTo(4.6);
    expect(quantiles[1]?.max).toBe(10);
    await app.layers.remove('observations');
    expect(layer.getFieldObservations('value')).toBeUndefined();
  } finally {
    await app.dispose();
    host.remove();
  }
});

it('reports deterministic mixed field types and invalidates them when source attributes change', async () => {
  const { app, host, source, layer } = await startEditor();
  try {
    const observations = ['1', 1, 1, true, null, Infinity, { nested: true }];
    const expected = [
      { name: 'stamp', type: 'number' },
      { name: 'value', type: 'string', valueTypes: ['string', 'number', 'boolean'] },
    ];
    for (const values of [observations, [...observations].reverse()]) {
      source.clear();
      source.addFeatures(values.map(makeFeature));
      expect(layer.getFields()).toEqual(expected);
      expect(layer.getFieldObservations('value')?.filter((value) => value === 1)).toHaveLength(2);
    }
    const last = source.getFeatures().find((feature) => feature.get('value') === '1')!;
    last.set('value', 7);
    expect(layer.getFields()).toEqual([
      expected[0],
      { name: 'value', type: 'number', valueTypes: ['number', 'boolean'] },
    ]);
  } finally {
    await app.dispose();
    host.remove();
  }
});

it.runIf(process.env.GIS_THEMATIC_PERF === '1').each([10_000, 100_000, 500_000])(
  'measures full-source snapshot and Generate rules click for %i features',
  async (size) => {
    const { app, host, source, layer } = await startEditor();
    try {
      await layer.update({
        legend: {
          type: 'interval',
          field: 'value',
          ranges: [{ id: 'existing', min: 0, max: 1, color: '#102030' }],
        },
      });
      source.addFeatures(Array.from({ length: size }, (_, index) => makeFeature(index, index)));
      const fieldsStart = performance.now();
      const fields = layer.getFields();
      const fieldsMs = performance.now() - fieldsStart;
      expect(fields).toEqual([
        { name: 'stamp', type: 'number' },
        { name: 'value', type: 'number' },
      ]);
      expect(layer.getFields()).toBe(fields);
      await app.mount(host);
      const dialog = await openRuleEditor(host);
      const original = layer.getFieldObservations.bind(layer);
      let snapshotMs = 0;
      const observed = vi.spyOn(layer, 'getFieldObservations').mockImplementation((field) => {
        const start = performance.now();
        const values = original(field);
        snapshotMs = performance.now() - start;
        expect(values).toHaveLength(size);
        return values;
      });
      const start = performance.now();
      clickText(dialog, 'Generate rules');
      await flushPromises();
      const clickMs = performance.now() - start;
      expect(observed).toHaveBeenCalledOnce();
      expect(dialog.querySelectorAll('input[name^="rangeMin-"]')).toHaveLength(5);
      console.info(
        JSON.stringify({
          size,
          fieldsMs: +fieldsMs.toFixed(1),
          snapshotMs: +snapshotMs.toFixed(1),
          clickMs: +clickMs.toFixed(1),
        })
      );
    } finally {
      await app.dispose();
      host.remove();
    }
  },
  120_000
);
