import type { LayerCapabilities, MapLayerHandle } from '../types.js';

type LegacyCapability = Exclude<keyof LayerCapabilities, 'opacity'>;

const legacyMethods = {
  feature: ['identify', 'canSelectFeature'],
  attributes: ['getFields', 'getFieldValues', 'getFieldObservations'],
  temporal: ['getTimeDimensions', 'getTimeFilter', 'setTimeFilter'],
  location: ['getDataLocation'],
  styling: ['getStyle'],
  legend: ['resolveLegend', 'supportsLegendFilter', 'getLegendFilter', 'setLegendFilter'],
} as const satisfies {
  [Key in LegacyCapability]: readonly (keyof LayerCapabilities[Key] & keyof MapLayerHandle)[];
};

/** Resolve the grouped contract first, then bind any legacy methods to their receiver. */
export function layerCapability<Key extends LegacyCapability>(
  handle: MapLayerHandle | undefined,
  key: Key
): LayerCapabilities[Key] | undefined {
  if (!handle) {
    return undefined;
  }
  const modern = handle.capabilities?.[key];
  if (modern) {
    return legacyMethods[key].some((name) => typeof Reflect.get(modern, name) === 'function')
      ? modern
      : undefined;
  }
  const methods = Object.fromEntries(
    legacyMethods[key].flatMap((name) => {
      const method = handle[name];
      return typeof method === 'function' ? [[name, method.bind(handle)]] : [];
    })
  );
  return Object.keys(methods).length ? (methods as LayerCapabilities[Key]) : undefined;
}
