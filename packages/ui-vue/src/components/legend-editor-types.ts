import { parseGISAppConfig, type LayerLegend, type LayerStyle } from '@gis-kit/gis-core';

export interface UniformLayerStyle {
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  pointRadius?: number;
  fillOpacity?: LayerStyle['fillOpacity'];
  lineDash?: LayerStyle['lineDash'];
  lineCap?: LayerStyle['lineCap'];
}
export interface LegendEditValue {
  legend: LayerLegend | null;
  style?: UniformLayerStyle;
}

export interface LegendEditorDraft {
  legend?: LayerLegend | null;
  style?: Partial<UniformLayerStyle>;
}

export function normalizeLegendDraft(
  legend: LayerLegend,
  id = 'draft',
  style?: UniformLayerStyle
): LayerLegend {
  const candidate = legend.ranges
    ? { ...legend, ranges: [...legend.ranges].sort((left, right) => left.min - right.min) }
    : legend;
  const probe = document.createElement('span').style;
  for (const color of [
    style?.fillColor,
    style?.strokeColor,
    candidate.noData?.color,
    ...(candidate.items ?? []).map((item) => item.color),
    ...(candidate.ranges ?? []).map((range) => range.color),
    ...(candidate.stops ?? []).map((stop) => stop.color),
  ]) {
    if (color === undefined) continue;
    probe.color = '';
    probe.color = color;
    if (!probe.color) throw new Error('Invalid legend color.');
  }
  return parseGISAppConfig({
    layers: [
      {
        id,
        type: 'geojson',
        legend: JSON.parse(JSON.stringify(candidate)),
        ...(style && { style }),
      },
    ],
  }).layers![0]!.legend!;
}
