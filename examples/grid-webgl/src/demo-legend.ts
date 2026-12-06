import { generateLegendFromValues } from '@gis-kit/thematic';
import type { GridLegend } from '@gis-kit/ol-extensions';

export function demoLegend(
  values: readonly (number | null)[],
  field: string,
  method: string
): GridLegend | null {
  if (method === 'single') return null;
  if (method === 'fixed')
    return {
      type: 'interval',
      field,
      noData: { color: '#adb9ae' },
      ranges: [
        { id: field + '-negative', min: -1e8, max: 0, color: '#b66427' },
        { id: field + '-middle', min: 0, max: 50, color: '#68a98e' },
        { id: field + '-high', min: 50, max: 1e12, includeMax: true, color: '#0c655a' },
      ],
    };
  const generated = generateLegendFromValues(values, {
    field,
    role: 'numeric',
    classification: {
      method: method === 'quantile' ? 'quantile' : 'equal-interval',
      classCount: 5,
    },
    noData: { label: '无有效样本', color: '#adb9ae' },
  });
  if (generated.status !== 'generated') return null;
  const { legend } = generated;
  const noData = legend.noData && { color: legend.noData.color };
  if (legend.type === 'range')
    return {
      type: 'interval',
      field,
      noData,
      ranges: legend.items.map((item, index) => ({
        id: field + '-' + index,
        min: item.min,
        max: item.max,
        includeMax: item.includeMax,
        color: item.color,
      })),
    };
  return {
    type: 'category',
    field,
    noData,
    items: legend.items.flatMap((item, index) =>
      typeof item.value === 'number'
        ? [{ id: field + '-' + index, color: item.color, values: [item.value] }]
        : []
    ),
  };
}
