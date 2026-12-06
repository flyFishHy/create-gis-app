import { getGridMetricObservations } from '@gis-kit/spatial-analysis';
import { generateLegendFromValues } from '@gis-kit/thematic';

export function legendFor(result, metric, method) {
  return generateLegendFromValues(getGridMetricObservations(result, metric), {
    field: metric,
    role: 'numeric',
    classification: { method, classCount: 5 },
    data: { parseNumericStrings: false, emptyStringAsNull: false, invalidValues: [] },
    noData: { label: '无有效样本', color: '#94a3b8' },
  });
}
