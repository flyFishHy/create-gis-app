import type { FeatureReference, GISApp, LayerCapabilities, LayerStyle } from '@gis-kit/gis-core';
import type { GridWebGLLayer } from '@gis-kit/ol-extensions';
import type { GridCellIndex } from '@gis-kit/spatial-analysis';
import type OlMap from 'ol/Map.js';
import { isUniformGridLegend } from './grid-style.js';

function cellIndex(id: FeatureReference['id']): GridCellIndex | undefined {
  if (typeof id !== 'string') {
    return undefined;
  }
  const [ix, iy] = id.split(':').map(Number);
  if (Number.isSafeInteger(ix) && Number.isSafeInteger(iy) && id === `${ix}:${iy}`) {
    return { ix, iy };
  }
  return undefined;
}

function ownCell(feature: FeatureReference, layer: GridWebGLLayer, id: string) {
  const index = cellIndex(feature.id);
  if (feature.layerId === id && index && layer.canSelectCell(index, feature.featureKey)) {
    return index;
  }
  return undefined;
}

export function bindGridSelection(app: GISApp, id: string, layer: GridWebGLLayer) {
  return app.interactions.onSelect((feature) => {
    const business = feature && (!feature.source || feature.source === 'layer');
    layer.setHighlight(business ? (ownCell(feature, layer, id) ?? null) : null);
  });
}

function featureCapability(
  layer: GridWebGLLayer,
  map: OlMap,
  id: string
): LayerCapabilities['feature'] {
  return {
    identify({ pixel, projection, signal }) {
      if (signal.aborted || projection !== 'EPSG:3857') {
        return [];
      }
      return layer.pick(map, [pixel[0], pixel[1]]).hits.map(({ cell, properties, featureKey }) => ({
        id: cell.id,
        title: cell.id,
        geometryType: 'Polygon',
        properties,
        featureKey,
      }));
    },
    canSelectFeature: (feature) => !!ownCell(feature, layer, id),
  };
}

interface CapabilityOptions {
  readonly layer: GridWebGLLayer;
  readonly map: OlMap;
  readonly id: string;
  readonly getStyle: () => LayerStyle;
  readonly supportsFilter: () => boolean;
}

export function gridCapabilities({
  layer,
  map,
  id,
  getStyle,
  supportsFilter,
}: CapabilityOptions): Partial<LayerCapabilities> {
  return {
    styling: {
      highlight: ['strokeColor', 'strokeWidth'],
      getStyle,
      editable: true,
      thematic: ['category', 'interval'],
      getStyleDescriptor: () => ({
        symbol: 'fill',
        editableProperties: [
          'fillColor',
          'fillOpacity',
          'strokeColor',
          'strokeOpacity',
          'strokeWidth',
        ],
      }),
    },
    attributes: {
      getFields: () => layer.getMetricFields().map((name) => ({ name, type: 'number' })),
      getFieldValues: (field) => layer.getFieldValues(field),
      getFieldObservations: (field) => layer.getFieldObservations(field),
    },
    feature: featureCapability(layer, map, id),
    location: {
      getDataLocation() {
        const extent = layer.getGridBounds();
        return extent ? { extent, projection: 'EPSG:3857' } : undefined;
      },
    },
    legend: {
      resolveLegend(legend) {
        return isUniformGridLegend(legend)
          ? {
              ...legend,
              items: legend.items?.map((item) => ({ ...item, color: getStyle().fillColor })),
            }
          : legend;
      },
      supportsLegendFilter: supportsFilter,
      getLegendFilter: () => layer.getLegendFilter(),
      setLegendFilter: (ruleId) => layer.setLegendFilter(ruleId),
    },
  };
}
