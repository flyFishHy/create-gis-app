import type { OLLayerHandleOptions } from '@gis-kit/adapter-ol';
import type { SectorLegend, SectorStyle, SectorWebGLLayer } from '@gis-kit/ol-extensions';
import type { LayerStyle } from '@gis-kit/gis-core';
import { toSectorBaseStyle, toSectorLegend } from './sector-style.js';

type BaseStyle = Omit<SectorStyle, 'legend'>;

function styleDelta(previous: BaseStyle, next: BaseStyle): BaseStyle {
  return {
    ...(previous.fillColor !== next.fillColor && { fillColor: next.fillColor }),
    ...(previous.fillOpacity !== next.fillOpacity && { fillOpacity: next.fillOpacity }),
    ...(previous.strokeColor !== next.strokeColor && { strokeColor: next.strokeColor }),
    ...(previous.strokeOpacity !== next.strokeOpacity && { strokeOpacity: next.strokeOpacity }),
    ...(previous.strokeWidth !== next.strokeWidth && { strokeWidth: next.strokeWidth }),
  };
}

export function createSectorStyleUpdate(
  layer: SectorWebGLLayer,
  field: string,
  style: LayerStyle | undefined,
  initialPalette: SectorLegend | null
) {
  let palette = initialPalette;
  let inputs = toSectorBaseStyle(style);
  let baseStyle = layer.getBaseStyle();
  const applyStyleAsync: NonNullable<OLLayerHandleOptions['applyStyleAsync']> = async (
    patch,
    signal
  ) => {
    const nextPalette = patch.legend === undefined ? palette : toSectorLegend(patch.legend, field);
    const nextInputs = patch.style === undefined ? inputs : toSectorBaseStyle(patch.style);
    const paletteChanged = JSON.stringify(nextPalette) !== JSON.stringify(palette);
    const palettePatch = paletteChanged ? { legend: nextPalette } : {};
    const changes = { ...styleDelta(inputs, nextInputs), ...palettePatch };
    if (!Object.keys(changes).length) {
      return;
    }
    const restore = {
      ...styleDelta(nextInputs, inputs),
      ...(paletteChanged && { legend: palette }),
    };
    await layer.setStyle(changes, signal);
    const nextBaseStyle = layer.getBaseStyle();
    return {
      commit() {
        palette = nextPalette;
        inputs = nextInputs;
        baseStyle = nextBaseStyle;
      },
      async rollback() {
        if (!signal.aborted) {
          await layer.setStyle(restore);
        }
      },
    };
  };
  return { applyStyleAsync, getStyle: () => baseStyle };
}
