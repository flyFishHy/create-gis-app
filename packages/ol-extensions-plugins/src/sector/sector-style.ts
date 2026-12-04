import type { LayerLegend, LayerStyle } from '@gis-kit/gis-core';
import type { SectorLegend, SectorStyle } from '@gis-kit/ol-extensions';
import { fromString } from 'ol/color.js';
import { invalidConfig } from './sector-config.js';

function validateColor(value: string | undefined, path: string): void {
  if (value === undefined) {
    return;
  }
  try {
    if (!fromString(value).every(Number.isFinite)) {
      throw new TypeError('Non-finite color.');
    }
  } catch (cause) {
    invalidConfig(path, 'Expected a valid CSS color.', cause);
  }
}

export function toSectorBaseStyle(style?: LayerStyle): Omit<SectorStyle, 'legend'> {
  const { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth, ...extra } = style ?? {};
  const [unsupported] = Object.keys(extra);
  if (unsupported) {
    invalidConfig(`layer.style.${unsupported}`, 'Unsupported Sector style property.');
  }
  validateColor(fillColor, 'layer.style.fillColor');
  validateColor(strokeColor, 'layer.style.strokeColor');
  if (strokeWidth !== undefined && !Number.isFinite(Math.fround(strokeWidth))) {
    invalidConfig('layer.style.strokeWidth', 'Expected a stroke width representable in Float32.');
  }
  return { fillColor, fillOpacity, strokeColor, strokeOpacity, strokeWidth };
}

export function isSingleSymbol(legend: LayerLegend): boolean {
  return (
    legend.type === 'category' &&
    legend.useLayerStyle === true &&
    !legend.field &&
    legend.items?.length === 1
  );
}

function frequencyValue(value: unknown, path: string, seen: Set<number>): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return invalidConfig(path, 'Sector legend frequencies must be finite positive numbers.');
  }
  if (seen.has(value)) {
    return invalidConfig(path, 'Sector legend frequencies must be unique.');
  }
  seen.add(value);
  return value;
}

function readCategories(rules: NonNullable<LayerLegend['items']>) {
  const seen = new Set<number>();
  const items = rules.flatMap(({ values, color }, index) => {
    const path = `layer.legend.items[${index}]`;
    validateColor(color, `${path}.color`);
    const frequencies = (values ?? []).map((value, position) =>
      frequencyValue(value, `${path}.values[${position}]`, seen)
    );
    return color ? frequencies.map((value) => ({ value, color })) : [];
  });
  return items.sort((left, right) => left.value - right.value);
}

export function toSectorLegend(
  legend: LayerLegend | null | undefined,
  field: string
): SectorLegend | null {
  if (!legend || isSingleSymbol(legend)) {
    return null;
  }
  if (legend.type !== 'category' || legend.field !== field) {
    return invalidConfig('layer.legend', `Sector supports category legends on "${field}" only.`);
  }
  const items = readCategories(legend.items ?? []);
  const { color } = legend.noData ?? {};
  validateColor(color, 'layer.legend.noData.color');
  const noData = color ? { color } : undefined;
  return items.length || noData ? { type: 'category', field, items, noData } : null;
}
