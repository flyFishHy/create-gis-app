import { expect, it, vi } from 'vitest';
import {
  createGISApp,
  parseGISAppConfig,
  type LayerConfig,
  type LayerLegendEntry,
} from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';

const primary = { id: 'primary', type: 'category', title: 'Primary' } satisfies LayerLegendEntry;
const backup = { id: 'backup', type: 'category', title: 'Backup' } satisfies LayerLegendEntry;

it('projects only the active definition across creation and queued updates', async () => {
  const commit = vi.fn(() => undefined);
  const create = vi.fn((_config: LayerConfig) => ({
    commitUpdate: commit,
    setVisible() {},
    setZIndex() {},
    dispose() {},
  }));
  const app = createGISApp().use(
    createFakeMapPlugin(undefined, { test: createFakeLayerDefinition(create) })
  );
  await app.init({ layers: [{ id: 'layer', type: 'test', legend: primary }] });
  try {
    const layer = app.layers.get('layer')!;
    expect(layer.legends).toEqual([primary]);
    expect(layer.activeLegendId).toBe('primary');
    expect(create.mock.calls[0]?.[0]).toMatchObject({ legend: { ...primary, layerId: 'layer' } });
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('legends');
    const version = layer.version;
    await layer.update({ legends: [primary, backup], expectedVersion: version });
    await layer.update({ legends: [primary, { ...backup, title: 'Edited' }] });
    await layer.update({ legends: [{ ...backup, title: 'Edited' }, primary] });
    expect(commit).not.toHaveBeenCalled();
    expect(app.context.state.snapshot().layers[0]).toMatchObject({
      legend: primary,
      activeLegendId: 'primary',
      legends: [{ title: 'Edited' }, primary],
    });
    await expect(
      layer.update({ activeLegendId: 'backup', expectedVersion: version })
    ).rejects.toThrow('Reload');
    await expect(layer.update({ activeLegendId: 'missing' })).rejects.toThrow('reference');
    await expect(layer.update({ legend: primary, activeLegendId: null })).rejects.toThrow('either');
    expect(commit).not.toHaveBeenCalled();
    await layer.update({ activeLegendId: 'backup' });
    expect(commit).toHaveBeenLastCalledWith({
      legend: { ...backup, title: 'Edited', layerId: 'layer' },
    });
    await layer.update({ legend: { ...primary, title: 'Legacy reset' } });
    expect(layer.legends).toEqual([{ ...backup, title: 'Legacy reset' }, primary]);
    expect(layer.activeLegendId).toBe('backup');
    await layer.update({ legend: { type: 'category', title: 'Legacy replacement' } });
    expect(layer.legends).toEqual([{ ...backup, title: 'Legacy replacement' }, primary]);
    await layer.update({ legend: null });
    expect(layer.legends).toEqual([primary]);
    expect(layer.activeLegendId).toBeNull();
    expect(commit).toHaveBeenLastCalledWith({ legend: null });
  } finally {
    await app.dispose();
  }
});

it('validates list identity independently per layer', () => {
  const config = (fields: object) => ({ layers: [{ id: 'layer', type: 'test', ...fields }] });
  expect(() => parseGISAppConfig(config({ legends: [primary, primary] }))).toThrow('unique');
  expect(() => parseGISAppConfig(config({ legend: primary, legends: [] }))).toThrow('either');
  expect(() =>
    parseGISAppConfig(config({ legends: [primary], activeLegendId: 'unknown' }))
  ).toThrow('reference');
  expect(parseGISAppConfig(config({ legends: [primary] })).layers?.[0]?.activeLegendId).toBeNull();
});

it('projects the default legend only when a thematic scheme is not selected', async () => {
  const fallback = {
    id: 'default',
    type: 'category',
    useLayerStyle: true,
    items: [{ id: 'symbol', label: 'Base symbol' }],
  } satisfies LayerLegendEntry;
  const commit = vi.fn(() => undefined);
  const app = createGISApp().use(
    createFakeMapPlugin(undefined, {
      test: createFakeLayerDefinition(() => ({
        commitUpdate: commit,
        setVisible() {},
        setZIndex() {},
        dispose() {},
      })),
    })
  );
  await app.init({ layers: [{ id: 'layer', type: 'test', legend: fallback }] });
  try {
    const layer = app.layers.get('layer')!;
    expect(layer.activeLegendId).toBeNull();
    expect(layer.defaultLegendId).toBe('default');
    expect(layer.legend?.id).toBe('default');
    await layer.update({ legends: [fallback, primary], activeLegendId: 'primary' });
    await layer.update({ legends: [{ ...fallback, title: 'Edited fallback' }, primary] });
    expect(commit).toHaveBeenCalledTimes(1);
    await expect(layer.update({ activeLegendId: 'default' })).rejects.toThrow('Default legend');
    await layer.update({ activeLegendId: null });
    expect(commit).toHaveBeenLastCalledWith({
      legend: { ...fallback, title: 'Edited fallback', layerId: 'layer' },
    });
    expect(app.context.state.snapshot().layers[0]).toMatchObject({
      defaultLegendId: 'default',
      activeLegendId: null,
      legend: { id: 'default' },
    });
    await layer.update({ legend: null });
    expect(layer.defaultLegendId).toBeNull();
    expect(layer.legend).toBeUndefined();
    expect(layer.legends).toEqual([primary]);
  } finally {
    await app.dispose();
  }
});

it('migrates only unambiguous linked defaults without displaying a previously disabled legend', () => {
  const linked = {
    id: 'base',
    type: 'category',
    useLayerStyle: true,
    items: [{ id: 'symbol', label: 'Base' }],
  } satisfies LayerLegendEntry;
  const parse = (properties: Partial<LayerConfig>) =>
    parseGISAppConfig({
      layers: [{ id: 'layer', type: 'test', ...properties }],
    }).layers?.[0];
  expect(parse({ legends: [linked], activeLegendId: 'base' })).toMatchObject({
    activeLegendId: null,
    defaultLegendId: 'base',
  });
  expect(parse({ legends: [linked], activeLegendId: null })).toMatchObject({
    activeLegendId: null,
    defaultLegendId: null,
  });
  expect(
    parse({ legends: [linked, { ...linked, id: 'other' }], activeLegendId: 'base' })
  ).toMatchObject({
    activeLegendId: 'base',
    defaultLegendId: null,
  });
  expect(() => parse({ legends: [primary], defaultLegendId: 'primary' })).toThrow('Default legend');
});
