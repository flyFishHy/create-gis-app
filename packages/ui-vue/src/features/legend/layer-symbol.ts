import type {
  LayerInstance,
  LayerStyle,
  LayerStyleDescriptor,
  LayerStyleSymbol,
} from '@gis-kit/gis-core';

const fill = ['fillColor', 'fillOpacity'] as const;
const stroke = ['strokeColor', 'strokeOpacity', 'strokeWidth'] as const;
const legacyFields = {
  fill: [...fill, ...stroke, 'lineDash'],
  line: [...stroke, 'lineDash', 'lineCap'],
  circle: [...fill, ...stroke, 'pointRadius'],
  sector: [...fill, ...stroke],
} as const satisfies Record<LayerStyleSymbol, readonly (keyof LayerStyle)[]>;

function metadataSymbol(metadata: Readonly<Record<string, unknown>>): LayerStyleSymbol | undefined {
  switch (metadata.styleGeometry) {
    case 'point':
      return 'circle';
    case 'line':
      return 'line';
    case 'area':
      return 'fill';
    case 'sector':
      return 'sector';
  }
}

export function layerSymbol(
  layer: Pick<LayerInstance, 'getMetadata' | 'getStyleDescriptor'>,
  metadata: Readonly<Record<string, unknown>> = layer.getMetadata()
): LayerStyleSymbol {
  const symbol = layer.getStyleDescriptor?.()?.symbol ?? metadataSymbol(metadata);
  if (symbol) {
    return symbol;
  }
  const { geometryType } = metadata;
  if (typeof geometryType === 'string') {
    if (/LineString$/.test(geometryType)) {
      return 'line';
    }
    if (/Point$/.test(geometryType)) {
      return 'circle';
    }
  }
  return 'fill';
}

export function editableLayerStyle(
  layer: LayerInstance
): LayerStyleDescriptor & { preview: boolean } {
  const descriptor = layer.getStyleDescriptor?.();
  if (descriptor) {
    return { ...descriptor, preview: true };
  }
  const symbol = metadataSymbol(layer.getMetadata());
  return {
    symbol: symbol ?? 'fill',
    editableProperties: legacyFields[symbol ?? 'fill'],
    preview: symbol !== undefined,
  };
}
