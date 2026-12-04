import { parseGISAppConfig } from '@gis-kit/gis-core';
import type { GISAppConfig, LayerConfig, LayerLegend } from '@gis-kit/gis-core';

function migrateSectorLegend<Legend extends LayerLegend>(legend: Legend): Legend {
  if (
    legend.type !== 'category' ||
    legend.field ||
    legend.useLayerStyle ||
    !legend.items?.length ||
    !legend.items.every(
      ({ id, values }) => !values && Number.isFinite(Number(id)) && Number(id) > 0
    )
  ) {
    return legend;
  }
  return {
    ...legend,
    field: 'frequency',
    items: legend.items.map((item) => ({ ...item, values: [Number(item.id)] })),
  };
}

function migrateLayer(layer: LayerConfig): LayerConfig {
  if (layer.children) return { ...layer, children: layer.children.map(migrateLayer) };
  if (layer.type !== 'sector-webgl') return layer;
  const { source, options } = layer;
  if (
    !source ||
    typeof source !== 'object' ||
    Array.isArray(source) ||
    'type' in source ||
    typeof source.url !== 'string'
  ) {
    return layer;
  }
  const normalized = {
    ...layer,
    source: { ...source, type: 'url' },
    options: {
      ...options,
      geometry: options?.geometry ?? { radius: 100, ringGap: 30, maxRings: 3, angles: [60] },
    },
  };
  if (options?.fields !== undefined) return normalized;
  return {
    ...normalized,
    options: {
      ...normalized.options,
      fields: { id: 'cellId', azimuth: 'azimuth', frequency: 'frequency' },
    },
    ...(layer.legends
      ? { legends: layer.legends.map(migrateSectorLegend) }
      : layer.legend && { legend: migrateSectorLegend(layer.legend) }),
  };
}

export function migrateSectorWorkspace(config: Readonly<GISAppConfig>): GISAppConfig {
  return parseGISAppConfig({
    ...config,
    ...(config.layers && { layers: config.layers.map(migrateLayer) }),
  });
}
