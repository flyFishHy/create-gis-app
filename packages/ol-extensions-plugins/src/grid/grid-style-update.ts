import type { OLLayerHandleOptions } from '@gis-kit/adapter-ol';
import type { LayerLegend, LayerStyle } from '@gis-kit/gis-core';
import type { GridLegend, GridWebGLLayer } from '@gis-kit/ol-extensions';
import { runtimeGridBase, runtimeGridLegend } from './grid-style.js';

interface StyleOptions {
  readonly fields: readonly string[];
  readonly style?: LayerStyle;
  readonly legend?: LayerLegend;
}

function ordinaryRules(legend: GridLegend | null): boolean {
  if (!legend) {
    return false;
  }
  return (legend.type === 'category' ? legend.items : legend.ranges).length > 0;
}

export function createGridStyleUpdate(layer: GridWebGLLayer, config: StyleOptions) {
  let inputs = runtimeGridBase(config.style);
  let legend = runtimeGridLegend(config.legend, config.fields);
  let style = layer.getBaseStyle();
  const applyStyleAsync: NonNullable<OLLayerHandleOptions['applyStyleAsync']> = async (
    patch,
    signal
  ) => {
    const nextInputs = patch.style === undefined ? inputs : runtimeGridBase(patch.style);
    const nextLegend =
      patch.legend === undefined ? legend : runtimeGridLegend(patch.legend, config.fields);
    const paletteChanged = JSON.stringify(legend) !== JSON.stringify(nextLegend);
    const beforeFilter = layer.getLegendFilter();
    if (!paletteChanged && JSON.stringify(inputs) === JSON.stringify(nextInputs)) {
      return;
    }
    await layer.setStyle({ ...nextInputs, ...(paletteChanged && { legend: nextLegend }) }, signal);
    const nextStyle = layer.getBaseStyle();
    return {
      commit() {
        inputs = nextInputs;
        legend = nextLegend;
        style = nextStyle;
      },
      async rollback() {
        if (!signal.aborted) {
          await layer.setStyle({ ...inputs, legend });
          layer.setLegendFilter(beforeFilter);
        }
      },
    };
  };
  return { applyStyleAsync, getStyle: () => style, supportsFilter: () => ordinaryRules(legend) };
}
