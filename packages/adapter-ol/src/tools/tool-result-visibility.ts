import { unByKey } from 'ol/Observable.js';
import type Geometry from 'ol/geom/Geometry.js';
import type { WritableVectorTarget } from '../layers/common/layer-binding.js';
import { isReplacingVectorData } from '../layers/geojson/vector-data-sync.js';
import type { ToolResultEntry } from './tool-result-index.js';
import type { OLToolResult } from './tool-definitions.js';

export function visibleResult({ target, feature }: ToolResultEntry) {
  const { layer, source } = target;
  return (
    layer.getSource() === source &&
    source.hasFeature(feature) &&
    layer.getVisible() &&
    layer.getOpacity() > 0 &&
    target.matchesFeature(feature)
  );
}

function validMetric({ toolId, unit, value }: OLToolResult) {
  if (!Number.isFinite(value)) {
    return false;
  }
  switch (toolId) {
    case 'measure-distance':
      return unit === 'm';
    case 'measure-area':
      return unit === 'm²';
    case 'measure-angle':
      return unit === '°';
    default:
      return false;
  }
}

export function resultLabels(
  has: (id: string) => boolean,
  paint: (id: string, geometry: Geometry, result: OLToolResult) => void,
  remove: (id: string) => void
) {
  const measurements = new WeakMap<WritableVectorTarget, Map<string, ToolResultEntry>>();
  function show(entry: ToolResultEntry, changed: boolean) {
    const { result, feature } = entry;
    const geometry = feature.getGeometry();
    if (!geometry || !visibleResult(entry)) {
      remove(result.id);
    } else if (changed || !has(result.id)) {
      paint(result.id, geometry, result);
    }
  }
  function discard({ target, result }: ToolResultEntry) {
    measurements.get(target)?.delete(result.id);
    remove(result.id);
  }
  return {
    updated(entry: ToolResultEntry) {
      const { target, result } = entry;
      if (!validMetric(result)) {
        return discard(entry);
      }
      const entries = measurements.get(target) ?? new Map<string, ToolResultEntry>();
      entries.set(result.id, entry);
      measurements.set(target, entries);
      show(entry, true);
    },
    discard,
    refresh(target: WritableVectorTarget) {
      measurements.get(target)?.forEach((entry) => show(entry, false));
    },
  };
}

export function watchResultVisibility(
  target: WritableVectorTarget,
  refresh: () => void,
  detach: () => void
) {
  const { layer, source } = target;
  let opaque = layer.getOpacity() > 0;
  let stopped = false;
  function update() {
    if (stopped) {
      return;
    }
    if (isReplacingVectorData(source)) {
      queueMicrotask(update);
    } else {
      refresh();
    }
  }
  const stopFilter = target.onFilterChange(update);
  const keys = [
    layer.on('change:visible', update),
    layer.on('change:opacity', () => {
      const next = layer.getOpacity() > 0;
      if (next === opaque) {
        return;
      }
      opaque = next;
      update();
    }),
    layer.on('change:source', () => {
      if (layer.getSource() !== source) {
        detach();
      }
    }),
  ];
  return () => {
    stopped = true;
    stopFilter();
    unByKey(keys);
  };
}
