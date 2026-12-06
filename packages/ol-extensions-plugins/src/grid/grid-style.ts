import type { LayerLegend, LayerStyle } from '@gis-kit/gis-core';
import type { GridLegend, GridStyle } from '@gis-kit/ol-extensions';
import { verifyGridStyle } from '@gis-kit/ol-extensions';
import { invalidGridConfig } from './grid-config.js';

export function isUniformGridLegend(legend: LayerLegend): boolean {
  return (
    legend.type === 'category' &&
    legend.useLayerStyle === true &&
    !legend.field &&
    legend.items?.length === 1
  );
}

export function runtimeGridBase(input?: LayerStyle): GridStyle {
  const { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth, ...extra } = input ?? {};
  const [key] = Object.keys(extra);
  if (key) {
    invalidGridConfig('layer.style.' + key, 'Unsupported grid style property.');
  }
  const style = { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth };
  assertStyle(style, 'layer.style');
  return style;
}

function numericValue(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalidGridConfig(path, 'Grid legend values must be finite numbers.');
  }
  return value;
}

function categories(legend: LayerLegend) {
  return Array.from(legend.items ?? [], (item, index) => {
    const source = item.values ?? (item.value === undefined ? [] : [item.value]);
    return {
      id: item.id,
      color: item.color,
      values: source.map((value) =>
        numericValue(value, 'layer.legend.items[' + index + '].values')
      ),
    };
  });
}

export function runtimeGridLegend(
  legend: LayerLegend | null | undefined,
  fields: readonly string[]
): GridLegend | null {
  if (!legend || isUniformGridLegend(legend)) {
    return null;
  }
  const { field, type } = legend;
  if (!field || !fields.includes(field)) {
    invalidGridConfig(
      'layer.legend.field',
      'Grid legends must use pointCount or a configured metric ID.'
    );
  }
  if (type !== 'category' && type !== 'interval') {
    invalidGridConfig('layer.legend.type', 'Grid supports numeric category and interval legends.');
  }
  const noData = legend.noData && { color: legend.noData.color };
  const style: GridLegend =
    type === 'interval'
      ? {
          type,
          field,
          noData,
          ranges: Array.from(legend.ranges ?? [], ({ id, min, max, color, includeMax }) => ({
            id,
            min,
            max,
            color,
            includeMax,
          })),
        }
      : { type, field, noData, items: categories(legend) };
  assertStyle({ legend: style }, 'layer.legend');
  return style;
}

function assertStyle(style: GridStyle, path: string): void {
  try {
    verifyGridStyle(style);
  } catch (error) {
    invalidGridConfig(path, error instanceof Error ? error.message : 'Invalid grid style.', error);
  }
}
