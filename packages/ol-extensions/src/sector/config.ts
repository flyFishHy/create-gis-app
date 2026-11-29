import { fromString } from 'ol/color.js';
import type {
  PrepareConfig,
  PreparedFilter,
  PreparedLegend,
  SectorPaint,
} from './data/snapshot.js';
import type { Rgba, SectorFilter, SectorLayerOptions, SectorStyle } from './types.js';

export const defaultSectorPaint = {
  fillColor: '#2563eb',
  fillOpacity: 0.8,
  strokeColor: '#334155',
  strokeOpacity: 1,
  strokeWidth: 1,
} as const;

function color(value: string, opacity = 1): Rgba {
  const rgba = fromString(value);
  if (!rgba.every(Number.isFinite)) throw new TypeError(`Invalid sector color: ${value}`);
  return [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, rgba[3] * opacity];
}

function unitInterval(value: number): boolean {
  return value >= 0 && value <= 1;
}
export function resolveSectorFillColor(style?: SectorStyle): string {
  return style?.fillColor ?? style?.legend?.defaultColor ?? defaultSectorPaint.fillColor;
}

export function normalizePaint(style: SectorStyle = {}): SectorPaint {
  const width = style.strokeWidth ?? defaultSectorPaint.strokeWidth;
  const opacity = style.strokeOpacity ?? defaultSectorPaint.strokeOpacity;
  const fillOpacity = style.fillOpacity ?? defaultSectorPaint.fillOpacity;
  if (
    !Number.isFinite(Math.fround(width)) ||
    width < 0 ||
    !unitInterval(opacity) ||
    !unitInterval(fillOpacity)
  ) {
    throw new RangeError('Invalid sector stroke width or opacity.');
  }
  return {
    width,
    color: color(style.strokeColor ?? defaultSectorPaint.strokeColor, opacity),
    fillOpacity,
  };
}

export function normalizeConfig(options: SectorLayerOptions): PrepareConfig {
  const { fields, geometry = {}, style = {} } = options;
  const { radius = 100, ringGap = 30, maxRings = 3, angles = [60, 45, 30] } = geometry;
  if (
    !fields.azimuth.trim() ||
    !fields.frequency.trim() ||
    (fields.id !== undefined && !fields.id.trim())
  ) {
    throw new TypeError('Sector field names must be non-empty.');
  }
  // Bound symbol scale to keep projected radii finite and appropriate for local approximation.
  if (
    !(Math.fround(radius) > 0) ||
    !(ringGap >= 0) ||
    !Number.isInteger(maxRings) ||
    maxRings < 1 ||
    maxRings > 3 ||
    !(radius + (maxRings - 1) * ringGap <= 100_000) ||
    angles.length < 1 ||
    angles.length > 3 ||
    angles.some((angle) => !(Math.fround(angle * (Math.PI / 360)) > 0 && angle <= 180))
  ) {
    throw new RangeError('Invalid sector geometry or fill opacity.');
  }

  const source = style.legend;
  const fill = color(resolveSectorFillColor(style));
  let legend: PreparedLegend | null = null;
  if (source) {
    if (!source.field.trim()) throw new TypeError('Sector legend field must be non-empty.');
    const noData = source.noData?.color === undefined ? undefined : color(source.noData.color);
    if (source.type === 'range') {
      const ranges = source.items
        .map(({ min, max, color: css }) => ({ min, max, color: color(css) }))
        .sort((a, b) => a.min - b.min);
      ranges.forEach(({ min, max }, index) => {
        if (
          !Number.isFinite(min) ||
          !Number.isFinite(max) ||
          min >= max ||
          (index > 0 && min < ranges[index - 1].max)
        ) {
          throw new RangeError('Sector legend ranges must be finite, increasing, and disjoint.');
        }
      });
      legend = { type: 'range', field: source.field, ranges, noData };
    } else {
      const colors = new Map<string | number, Rgba>();
      for (const item of source.items) {
        if (
          (typeof item.value !== 'string' && !Number.isFinite(item.value)) ||
          colors.has(item.value)
        ) {
          throw new TypeError('Sector legend categories must be unique strings or finite numbers.');
        }
        colors.set(item.value, color(item.color));
      }
      legend = {
        type: 'category',
        field: source.field,
        numericFrequency: source.field === fields.frequency,
        colors,
        noData,
      };
    }
  }
  return { fields: { ...fields }, radius, ringGap, maxRings, angles: [...angles], fill, legend };
}

export function normalizeFilter(filter: SectorFilter | null): PreparedFilter | null {
  if (!filter) return null;
  const { frequencies, conditions } = filter;
  if (frequencies?.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError('Sector filter frequencies must be finite and positive.');
  }
  return {
    frequencies: frequencies && new Set(frequencies),
    conditions: conditions?.map((condition) => {
      if (!condition.field.trim()) throw new TypeError('Sector filter field must be non-empty.');
      if (condition.op === 'in') {
        if (
          condition.values.some((value) => typeof value !== 'string' && !Number.isFinite(value))
        ) {
          throw new TypeError('Invalid sector filter value.');
        }
        return { ...condition, values: new Set(condition.values) };
      }
      if (
        condition.op !== 'range' ||
        !Number.isFinite(condition.min) ||
        !Number.isFinite(condition.max) ||
        condition.min > condition.max
      ) {
        throw new RangeError('Invalid sector filter range.');
      }
      return { ...condition };
    }),
  };
}
