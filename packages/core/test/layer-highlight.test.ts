import { expect, it, vi } from 'vitest';
import { createGISApp, parseGISAppConfig, type EngineLayerPatch } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';

const original = { strokeColor: '#0123', strokeWidth: 3 };
const config = { id: 'roads', type: 'test', highlightStyle: original, style: { strokeWidth: 1 } };

function setup() {
  const commitUpdate = vi.fn((_patch: EngineLayerPatch) => undefined);
  const test = createFakeLayerDefinition(() => ({
    setVisible() {},
    setZIndex() {},
    dispose() {},
    commitUpdate,
    capabilities: {
      styling: { getStyle: () => undefined, highlight: ['strokeColor', 'strokeWidth'] },
    },
  }));
  return {
    app: createGISApp().use(
      createFakeMapPlugin(undefined, { test, old: createFakeLayerDefinition() })
    ),
    commitUpdate,
  };
}

it('preserves replaces and clears layer highlight overrides', async () => {
  const { app, commitUpdate } = setup();
  await app.init({ layers: [config] });
  try {
    const layer = app.layers.get('roads');
    if (!layer) {
      throw new Error('Missing roads');
    }
    await layer.update({ title: 'changed' });
    expect(commitUpdate.mock.calls.at(-1)?.[0]).not.toHaveProperty('highlightStyle');
    expect(layer.highlightStyle).toEqual(original);
    const override = { strokeWidth: 6 };
    const operation = layer.update({ highlightStyle: override });
    override.strokeWidth = 7;
    await operation;
    expect(layer.highlightStyle).toEqual({ strokeWidth: 6 });
    expect(Object.isFrozen(layer.highlightStyle)).toBe(true);
    expect(app.context.state.snapshot().layers[0].highlightStyle).toEqual({ strokeWidth: 6 });
    expect(app.exportScene().layers?.[0].highlightStyle).toEqual({ strokeWidth: 6 });
    await layer.update({ highlightStyle: null });
    expect(commitUpdate).toHaveBeenLastCalledWith({ highlightStyle: null });
    expect(app.context.state.snapshot().layers[0].highlightStyle).toBeNull();
    expect(app.exportScene().layers?.[0]).not.toHaveProperty('highlightStyle');
    expect(layer.getInitialAppearance().highlightStyle).toEqual(original);
    expect(layer.style).toEqual({ strokeWidth: 1 });
  } finally {
    await app.dispose();
  }
});

it('rejects unsupported, invalid and failed updates without publishing state', async () => {
  const { app, commitUpdate } = setup();
  await app.init({ layers: [config, { id: 'legacy', type: 'old' }] });
  try {
    await expect(app.layers.update('legacy', { highlightStyle: original })).rejects.toThrow();
    await expect(
      app.layers.update('roads', { highlightStyle: { strokeWidth: 0 } })
    ).rejects.toThrow();
    expect(commitUpdate).not.toHaveBeenCalled();
    commitUpdate.mockImplementationOnce(() => {
      throw new Error('rollback');
    });
    await expect(app.layers.update('roads', { highlightStyle: null })).rejects.toThrow();
    expect(app.layers.get('roads')?.highlightStyle).toEqual(original);
    expect(app.layers.get('roads')?.version).toBe(0);
  } finally {
    await app.dispose();
  }
});

it.each([
  {},
  { strokeColor: 'bad' },
  { strokeWidth: 1e100 },
  { strokeWidth: -1 },
  { strokeColor: '#123', fill: true },
])('rejects bad highlight %j', (highlightStyle) => {
  expect(() => parseGISAppConfig({ layers: [{ ...config, highlightStyle }] })).toThrow();
});
