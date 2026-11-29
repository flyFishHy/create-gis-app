import { expect, expectTypeOf, it } from 'vitest';
import { layerCapability } from '../src/layers/layer-capabilities.js';
import type { LayerCapabilities, MapLayerHandle } from '../src/types.js';

function baseHandle(): MapLayerHandle {
  return { setVisible() {}, setZIndex() {}, dispose() {} };
}

it('represents missing capabilities without exposing the engine handle', () => {
  const handle = baseHandle();
  expect(layerCapability(handle, 'attributes')).toBeUndefined();
  expect(layerCapability(handle, 'temporal')).toBeUndefined();
  expectTypeOf<Record<never, never>>().not.toMatchTypeOf<LayerCapabilities['temporal']>();
  expectTypeOf<Record<never, never>>().not.toMatchTypeOf<LayerCapabilities['attributes']>();
  // Untyped plugins can still supply an empty group at runtime.
  const emptyGroup = { ...handle, capabilities: { temporal: {} } } as unknown as MapLayerHandle;
  expect(layerCapability(emptyGroup, 'temporal')).toBeUndefined();
});

it('preserves receiver binding for partial legacy and grouped capability methods', () => {
  const legacy = {
    ...baseHandle(),
    values: ['legacy'],
    getFieldValues() {
      return this.values;
    },
  };
  const attributes = layerCapability(legacy, 'attributes')!;
  expect(attributes.getFieldValues?.('value')).toEqual(['legacy']);
  expect(attributes.getFields).toBeUndefined();
  expect(attributes).not.toBe(legacy);

  const modern = {
    values: ['modern'],
    getFieldValues() {
      return this.values;
    },
  };
  const observationOnly: MapLayerHandle = {
    ...baseHandle(),
    capabilities: { attributes: { getFieldObservations: () => Object.freeze([1, 1, null]) } },
  };
  expect(layerCapability(observationOnly, 'attributes')?.getFieldObservations?.('value')).toEqual([
    1,
    1,
    null,
  ]);
  const mixed: MapLayerHandle = { ...legacy, capabilities: { attributes: modern } };
  expect(layerCapability(mixed, 'attributes')?.getFieldValues?.('value')).toEqual(['modern']);
});
