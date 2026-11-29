import type { FieldObservation, LayerLegend } from '@gis-kit/gis-core';
import { generateLegendFromValues, type LegendConfig, type NumericMethod } from '@gis-kit/thematic';

type GenerationMessage =
  'generationEmpty' | 'generationLimit' | 'generationNumeric' | 'generationConstant';

function convertRules(
  result: LegendConfig,
  draft: LayerLegend,
  prior: readonly LayerLegend[],
  nextId: () => string
): LayerLegend {
  const { normalization } = result;
  if (
    normalization.emptyStringAsNull ||
    normalization.parseNumericStrings ||
    normalization.invalidValues.length > 0
  ) {
    throw new Error('Generated rules require Runtime-compatible normalization.');
  }

  const matching = prior.filter(
    (legend) => legend.field === draft.field && legend.type === draft.type
  );
  const reserved = new Set<string>();
  for (const legend of [draft, ...prior]) {
    for (const item of legend.items ?? []) reserved.add(item.id);
    for (const range of legend.ranges ?? []) reserved.add(range.id);
    if (legend.noData) reserved.add(legend.noData.id);
  }
  const used = new Set<string>(draft.noData ? [draft.noData.id] : []);
  function ruleId(preferred: string | undefined): string {
    let id = preferred;
    if (id === undefined || used.has(id)) {
      do id = nextId();
      while (reserved.has(id) || used.has(id));
    }
    used.add(id);
    return id;
  }

  const { items: _items, ranges: _ranges, useLayerStyle: _useLayerStyle, ...rest } = draft;
  if (result.type === 'enum') {
    const existing = matching.flatMap((legend) => legend.items ?? []);
    return {
      ...rest,
      type: 'category',
      useLayerStyle: false,
      items: result.items.map(({ value, label, color }) => ({
        id: ruleId(
          existing.find((item) => item.values?.length === 1 && item.values[0] === value)?.id
        ),
        values: [value],
        label: label || '""',
        color,
      })),
    };
  }
  const existing = matching.flatMap((legend) => legend.ranges ?? []);
  return {
    ...rest,
    type: 'interval',
    ranges: result.items.map(({ min, max, includeMax, label, color }) => ({
      id: ruleId(
        existing.find(
          (range) => range.min === min && range.max === max && !!range.includeMax === includeMax
        )?.id
      ),
      min,
      max,
      includeMax,
      label,
      color,
    })),
  };
}

export function generateThematicRules(
  observations: readonly FieldObservation[],
  draft: LayerLegend,
  prior: readonly LayerLegend[],
  colors: readonly string[],
  nextId: () => string,
  method: Extract<NumericMethod, 'equal-interval' | 'quantile'>
): { legend: LayerLegend } | { message: GenerationMessage } {
  const interval = draft.type === 'interval';
  const result = generateLegendFromValues(observations, {
    field: draft.field,
    role: interval ? 'numeric' : 'category',
    maxCategories: 12,
    ...(interval ? { classification: { method, classCount: 5 } } : {}),
    data: { emptyStringAsNull: false, parseNumericStrings: false, invalidValues: [] },
    colors,
  });
  if (result.status === 'skipped') {
    if (result.reason === 'too-many-categories') return { message: 'generationLimit' };
    if (result.reason === 'non-numeric-values') return { message: 'generationNumeric' };
    return { message: 'generationEmpty' };
  }
  if (interval && result.legend.type === 'enum') return { message: 'generationConstant' };
  return { legend: convertRules(result.legend, draft, prior, nextId) };
}
