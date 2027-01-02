import type {
  EngineLayerPatch,
  LayerCapabilities,
  LayerConfig,
  LegendItem,
  LegendValue,
} from '@gis-kit/gis-core';
import Feature from 'ol/Feature.js';
import type VectorLayer from 'ol/layer/Vector.js';
import Style from 'ol/style/Style.js';
import Stroke from 'ol/style/Stroke.js';
import Fill from 'ol/style/Fill.js';
import CircleStyle from 'ol/style/Circle.js';
import { asArray as parseColor } from 'ol/color.js';
import { findVectorFeature, isCurrentHit } from '../../interactions/feature-reference.js';
import type { PreparedLayerUpdate } from '../common/create-layer-handle.js';
import {
  defaultVectorStyle,
  resolveSingleSymbolLegend,
  validateLegendColors,
} from '../common/layer-legend.js';

type StyleOptions = typeof defaultVectorStyle & NonNullable<LayerConfig['style']>;
type VectorLegend = LayerConfig['legend'];

interface VectorStyling {
  readonly styling: LayerCapabilities['styling'];
  readonly legend: LayerCapabilities['legend'];
  readonly feature: LayerCapabilities['feature'];
  onFilterChange(listener: () => void): () => void;
  getStyleWriteEpoch(): number;
  matchesFeature(feature: Feature): boolean;
  apply(): void;
  prepareUpdate(patch: EngineLayerPatch): PreparedLayerUpdate | undefined;
  setTimePredicate(filter: ((feature: Feature) => boolean) | undefined): void;
}

const lineDashes = { dashed: [8, 5], dotted: [1, 4] };

export function validateVectorStyle(style: LayerConfig['style']): void {
  const options = { ...defaultVectorStyle, ...style };
  parseColor(options.fillColor);
  parseColor(options.strokeColor);
  if (
    !Number.isFinite(options.strokeWidth) ||
    options.strokeWidth <= 0 ||
    !Number.isFinite(options.pointRadius) ||
    options.pointRadius <= 0
  ) {
    throw new Error('Style sizes must be positive.');
  }
}

function applyOpacity(color: string, opacity = 1) {
  if (opacity === 1) {
    return color;
  }
  const rgba = [...parseColor(color)];
  rgba[3] = (rgba[3] ?? 1) * opacity;
  return rgba;
}

function makeStyle(options: StyleOptions): Style {
  const { fillOpacity, strokeOpacity, lineDash = 'solid', lineCap } = options;
  const fill = new Fill({ color: applyOpacity(options.fillColor, fillOpacity) });
  const stroke = new Stroke({
    color: applyOpacity(options.strokeColor, strokeOpacity),
    width: options.strokeWidth,
    lineCap,
    lineDash: lineDash === 'solid' ? undefined : [...lineDashes[lineDash]],
  });
  return new Style({
    fill,
    stroke,
    image: new CircleStyle({ radius: options.pointRadius, fill, stroke }),
  });
}

function createLegendRules(legend: VectorLegend) {
  const categories = new Map<LegendValue, LegendItem>();
  if (legend?.type === 'category') {
    for (const item of legend.items ?? []) {
      for (const value of item.values ?? []) {
        categories.set(value, item);
      }
    }
  }
  function rules() {
    if (legend?.field && legend.type === 'category') {
      return legend.items ?? [];
    }
    if (legend?.field && legend.type === 'interval') {
      return legend.ranges ?? [];
    }
    return [];
  }
  function ruleFor(feature: Feature) {
    if (!legend?.field) {
      return undefined;
    }
    const value: unknown = feature.get(legend.field);
    if (value === null || value === undefined) {
      return legend.noData;
    }
    if (legend.type === 'category') {
      return categories.get(value as LegendValue);
    }
    if (legend.type === 'interval' && typeof value === 'number' && Number.isFinite(value)) {
      return legend.ranges?.find(
        (range) =>
          value >= range.min && (value < range.max || (range.includeMax && value === range.max))
      );
    }
  }
  return { rules: rules(), ruleFor };
}

function prepareVectorStyle(style: StyleOptions, legend: VectorLegend) {
  validateVectorStyle(style);
  validateLegendColors(legend);
  const baseStyle = makeStyle(style);
  const colors = new Map<string, Style>();
  const { ruleFor, rules } = createLegendRules(legend);
  return {
    style,
    legend,
    baseStyle,
    ruleFor,
    rules,
    styleFor(feature: Feature, color: string | undefined) {
      if (!color) {
        return baseStyle;
      }
      const line = /LineString$/.test(feature.getGeometry()?.getType() ?? '');
      const key = (line ? 'line:' : 'fill:') + color;
      let cached = colors.get(key);
      if (!cached) {
        cached = makeStyle({ ...style, [line ? 'strokeColor' : 'fillColor']: color });
        colors.set(key, cached);
      }
      return cached;
    },
  };
}

// Re-read the committed predicates once, even after a synchronous rollback.
function filterChanges() {
  const listeners = new Set<() => void>();
  let pending = false;
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      if (pending || !listeners.size) {
        return;
      }
      pending = true;
      queueMicrotask(() => {
        pending = false;
        for (const listener of listeners) {
          listener();
        }
      });
    },
  };
}
function filteredSymbol(
  render: ReturnType<typeof prepareVectorStyle>,
  matchesTime: (feature: Feature) => boolean,
  matchesLegend: (rule: ReturnType<typeof render.ruleFor>) => boolean
): import('ol/style/Style.js').StyleFunction {
  return (feature) => {
    if (!(feature instanceof Feature) || !matchesTime(feature)) {
      return undefined;
    }
    const rule = render.ruleFor(feature);
    return matchesLegend(rule) ? render.styleFor(feature, rule?.color) : undefined;
  };
}

function selectionCapability(
  layer: VectorLayer,
  matches: (feature: Feature) => boolean,
  playback: boolean
): LayerCapabilities['feature'] {
  return {
    canSelectFeature(reference) {
      const feature = findVectorFeature(layer.getSource(), reference);
      return feature
        ? matches(feature) && (!playback || isCurrentHit(feature, reference))
        : !playback && reference.featureKey === undefined;
    },
  };
}

export function createVectorStyling(layer: VectorLayer, config: LayerConfig): VectorStyling {
  let render = prepareVectorStyle(
    { ...defaultVectorStyle, ...config.style },
    config.legend ? JSON.parse(JSON.stringify(config.legend)) : undefined
  );
  const filters = filterChanges();
  let styleWriteEpoch = 0;
  let legendFilter: string | undefined;
  let featureFilter: ((feature: Feature) => boolean) | undefined;

  const moving = config.timeAxis?.position !== undefined;
  const matchesTime = (feature: Feature) =>
    (!moving || !!feature.getGeometry()) && (!featureFilter || featureFilter(feature));
  const matchesLegendFilter = (rule: ReturnType<typeof render.ruleFor>) =>
    legendFilter === undefined || (rule?.id === legendFilter && rule !== render.legend?.noData);
  const matchesFeature = (feature: Feature) =>
    matchesTime(feature) &&
    (legendFilter === undefined || matchesLegendFilter(render.ruleFor(feature)));
  const applyVectorStyle = () => {
    if (legendFilter !== undefined && !render.rules.some(({ id }) => id === legendFilter)) {
      legendFilter = undefined;
    }
    if (moving || render.legend?.field || featureFilter) {
      layer.setStyle(filteredSymbol(render, matchesTime, matchesLegendFilter));
    } else {
      layer.setStyle(render.baseStyle);
    }
  };

  const legendCapability: LayerCapabilities['legend'] = {
    supportsLegendFilter: () => render.rules.length > 0,
    getLegendFilter: () => legendFilter,
    setLegendFilter: (ruleId) => {
      if (ruleId !== undefined && !render.rules.some(({ id }) => id === ruleId)) {
        throw new Error(`Unknown legend rule "${ruleId}".`);
      }
      legendFilter = ruleId;
      filters.notify();
      layer.changed();
    },
    resolveLegend: (value) => resolveSingleSymbolLegend(value, render.style),
  };

  return {
    styling: {
      editable: true,
      highlight: ['strokeColor', 'strokeWidth'],
      getStyle: () => Object.freeze({ ...render.style }),
    },
    legend: legendCapability,
    feature: selectionCapability(layer, matchesFeature, !!config.timeAxis),
    onFilterChange: filters.subscribe,
    getStyleWriteEpoch: () => styleWriteEpoch,
    matchesFeature,
    apply: applyVectorStyle,
    prepareUpdate(patch: EngineLayerPatch) {
      if (patch.style === undefined && patch.legend === undefined) {
        return undefined;
      }
      const previous = render;
      const epoch = styleWriteEpoch;
      const next = prepareVectorStyle(
        patch.style === undefined ? previous.style : { ...defaultVectorStyle, ...patch.style },
        patch.legend === undefined ? previous.legend : (patch.legend ?? undefined)
      );
      const previousFilter = legendFilter;
      const previousLayerStyle = layer.getStyle();
      return {
        apply() {
          render = next;
          if (patch.style !== undefined) {
            styleWriteEpoch++;
          }
          if (previous.legend?.id !== next.legend?.id) {
            legendFilter = undefined;
          }
          applyVectorStyle();
          if (patch.legend !== undefined) {
            filters.notify();
          }
        },
        rollback() {
          render = previous;
          styleWriteEpoch = epoch;
          legendFilter = previousFilter;
          layer.setStyle(previousLayerStyle);
          if (patch.legend !== undefined) {
            filters.notify();
          }
        },
      };
    },
    setTimePredicate(filter: ((feature: Feature) => boolean) | undefined) {
      featureFilter = filter;
      filters.notify();
      applyVectorStyle();
      layer.changed();
    },
  };
}
