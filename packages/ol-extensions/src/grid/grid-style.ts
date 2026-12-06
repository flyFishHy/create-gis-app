import { asArray } from 'ol/color.js';
import { GridRenderError } from './types.js';
import type { GridLegend, GridStyle } from './types.js';

type BaseStyle = Required<Omit<GridStyle, 'legend'>>;
export type Rgba8 = readonly [number, number, number, number];

const defaults: BaseStyle = {
  fillColor: '#2563eb',
  fillOpacity: 0.8,
  strokeColor: '#334155',
  strokeOpacity: 0,
  strokeWidth: 1,
};

export interface NormalGridStyle {
  readonly base: Readonly<BaseStyle>;
  readonly legend: GridLegend | null;
  readonly fill: Rgba8;
  readonly stroke: Rgba8;
}

function invalidStyle(message: string, cause?: unknown): never {
  throw new GridRenderError('GRID_INVALID_STYLE', message, { cause });
}

export function colorBytes(color: string): Rgba8 {
  if (typeof color !== 'string') {
    invalidStyle('Expected a CSS color string');
  }
  try {
    const rgb = asArray(color);
    if (rgb.length !== 4 || !rgb.every(Number.isFinite)) {
      invalidStyle('Invalid CSS color');
    }
    return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), Math.round(rgb[3] * 255)];
  } catch (cause) {
    invalidStyle('Invalid CSS color', cause);
  }
}

function opacity(value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    invalidStyle('Style opacity must be between 0 and 1');
  }
  return value;
}

function strokeWidth(value: number | undefined): number {
  if (value === undefined) {
    return defaults.strokeWidth;
  }
  if (!Number.isFinite(value) || value < 0) {
    invalidStyle('Stroke width must be a finite non-negative number');
  }
  return value;
}

function copyLegend(legend: GridLegend, previous?: NormalGridStyle): GridLegend {
  if (legend === previous?.legend) {
    return legend;
  }
  if (typeof legend.field !== 'string' || !legend.field.trim()) {
    invalidStyle('A thematic style requires a numeric grid field');
  }
  const header = { field: legend.field, noData: legend.noData && { ...legend.noData } };
  if (legend.type === 'interval' && Array.isArray(legend.ranges)) {
    return { ...header, type: legend.type, ranges: legend.ranges.map((rule) => ({ ...rule })) };
  }
  if (legend.type === 'category' && Array.isArray(legend.items)) {
    return {
      ...header,
      type: legend.type,
      items: legend.items.map((rule) => ({
        ...rule,
        values: Array.isArray(rule?.values) ? [...rule.values] : [],
      })),
    };
  }
  invalidStyle('Unsupported grid classification');
}

function resolveBase(patch: GridStyle, previous?: NormalGridStyle): BaseStyle {
  const merged = { ...previous?.base, ...patch };
  return Object.freeze({
    fillColor: merged.fillColor ?? defaults.fillColor,
    strokeColor: merged.strokeColor ?? defaults.strokeColor,
    fillOpacity: opacity(merged.fillOpacity, defaults.fillOpacity),
    strokeOpacity: opacity(merged.strokeOpacity, defaults.strokeOpacity),
    strokeWidth: strokeWidth(merged.strokeWidth),
  });
}

export function normalizeGridStyle(
  patch: GridStyle = {},
  previous?: NormalGridStyle
): NormalGridStyle {
  const base = resolveBase(patch, previous);
  const legend = patch.legend === undefined ? previous?.legend : patch.legend;
  return {
    base,
    fill: colorBytes(base.fillColor),
    stroke: colorBytes(base.strokeColor),
    legend: legend ? copyLegend(legend, previous) : null,
  };
}
