import type { GISAppConfig, LayerConfig, LayerLegend, LayerStyle } from '@gis-kit/gis-core';
import type { SectorLegend, SectorStyle } from '@gis-kit/ol-extensions';

export const frequencyField = 'frequency';

export function migrateSectorLegend<Legend extends LayerLegend>(legend: Legend): Legend {
  if (
    legend.type !== 'category' ||
    legend.field ||
    legend.useLayerStyle ||
    !legend.items?.length ||
    !legend.items.every(({ id, values }) => {
      const frequency = Number(id);
      return !values && Number.isFinite(frequency) && frequency > 0;
    })
  ) {
    return legend;
  }
  return {
    ...legend,
    field: frequencyField,
    items: legend.items.map((item) => ({ ...item, values: [Number(item.id)] })),
  };
}

export function migrateSectorWorkspace(config: Readonly<GISAppConfig>): GISAppConfig {
  function migrateLayer(layer: LayerConfig): LayerConfig {
    if (layer.children) return { ...layer, children: layer.children.map(migrateLayer) };
    if (layer.type !== 'sector-webgl') return layer;
    if (layer.legends) return { ...layer, legends: layer.legends.map(migrateSectorLegend) };
    if (layer.legend) return { ...layer, legend: migrateSectorLegend(layer.legend) };
    return layer;
  }
  return { ...config, ...(config.layers && { layers: config.layers.map(migrateLayer) }) };
}

export function toSectorLegend(legend: LayerLegend | null | undefined): SectorLegend | null {
  if (!legend?.field) return null;
  if (legend.type !== 'category' || legend.field !== frequencyField) {
    throw new Error('扇区图层仅支持按 frequency 分类。');
  }
  const items = (legend.items ?? []).flatMap(({ values, color }) =>
    (values ?? []).flatMap((value) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new Error('扇区图例的频点必须是有限的正数。');
      }
      return color ? [{ value, color }] : [];
    })
  );
  const noData = legend.noData?.color ? { color: legend.noData.color } : undefined;
  return items.length || noData ? { type: 'category', field: frequencyField, items, noData } : null;
}

export function toSectorBaseStyle(style: LayerStyle | undefined): Omit<SectorStyle, 'legend'> {
  const { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth, ...extra } = style ?? {};
  if (Object.keys(extra).length) {
    throw new Error('扇区图层样式只支持填充、描边及其透明度。');
  }
  // An omitted property resets to the renderer default when Runtime replaces the style.
  return { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth };
}
