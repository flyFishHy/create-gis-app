import { normalizeHighlight } from './layer-highlight.js';
import { normalizeLayerStyle } from '../config/layer-config.js';
import type { EngineLayerPatch, LayerStyle, LayerUpdate } from '../types.js';
import {
  effectiveLegend,
  planLegendState,
  sameLegend,
  type LayerLegendState,
} from './layer-legend-state.js';

interface CurrentLayerAppearance {
  readonly id: string;
  readonly legend: LayerLegendState;
  readonly style: LayerStyle | undefined;
  readonly inheritedVisible: boolean;
}

export function planLayerUpdate(current: CurrentLayerAppearance, patch: LayerUpdate) {
  const legend = planLegendState(current.legend, patch, current.id);
  const next = effectiveLegend(legend);
  const legendChanged = !sameLegend(effectiveLegend(current.legend), next);
  const style = patch.style === undefined ? current.style : normalizeLayerStyle(patch.style);
  const {
    highlightStyle,
    expectedVersion: _expectedVersion,
    legend: _legend,
    legends: _legends,
    activeLegendId: _activeLegendId,
    defaultLegendId: _defaultLegendId,
    ...rest
  } = patch;
  const highlight = highlightStyle == null ? highlightStyle : normalizeHighlight(highlightStyle);
  const enginePatch: EngineLayerPatch = {
    ...rest,
    ...(highlight === undefined ? {} : { highlightStyle: highlight }),
    ...(patch.visible !== undefined ? { visible: patch.visible && current.inheritedVisible } : {}),
    ...(legendChanged
      ? { legend: next ? Object.freeze({ ...next, layerId: current.id }) : null }
      : {}),
    ...(patch.style !== undefined ? { style } : {}),
  };
  return { legend, enginePatch, style };
}
