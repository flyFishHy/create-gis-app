import type { LegendItem, LegendRange } from '@gis-kit/gis-core';

export function legendItemName(item: LegendItem, fallback = ''): string {
  const values = item.values ?? (item.value === undefined ? [] : [item.value]);
  return item.label || values.map((value) => String(value) || '""').join(', ') || fallback;
}

export function legendRangeText(range: LegendRange): string {
  return `[${range.min}, ${range.max}${range.includeMax ? ']' : ')'}`;
}
