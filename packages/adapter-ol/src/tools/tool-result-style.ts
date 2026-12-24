import type Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import CircleStyle from 'ol/style/Circle.js';
import Fill from 'ol/style/Fill.js';
import Stroke from 'ol/style/Stroke.js';
import Style, { type StyleFunction } from 'ol/style/Style.js';
import { angleArc, vertexGeometry } from './measurement-display.js';
import type { ToolResultEntry } from './tool-result-index.js';

function vertexStyle(stroke: Stroke) {
  const color = stroke.getColor();
  if (!color) {
    return;
  }
  const image = new CircleStyle({
    radius: 4,
    fill: new Fill({ color }),
    stroke: new Stroke({ color, width: 2 }),
  });
  return new Style({ geometry: vertexGeometry, image, zIndex: 3 });
}

function lastStroke(styles: Style[]) {
  for (let index = styles.length - 1; index >= 0; index--) {
    const stroke = styles[index]?.getStroke();
    if (stroke) {
      return stroke;
    }
  }
}
function angleStyle(
  feature: import('ol/Feature.js').FeatureLike,
  resolution: number,
  stroke: Stroke
) {
  const geometry = feature.getGeometry();
  if (!(geometry instanceof LineString)) {
    return;
  }
  const arc = angleArc(geometry, resolution);
  if (arc) {
    return new Style({ geometry: arc.geometry(), stroke, zIndex: 2 });
  }
}
export function measurementStyle({ target, result }: ToolResultEntry): StyleFunction {
  const markers = new WeakMap<Stroke, Style>();
  return (feature, resolution) => {
    const value = target.layer.getStyleFunction()?.(feature, resolution);
    if (!value) {
      return;
    }
    const primary = Array.isArray(value) ? value : [value];
    if (!primary.length) {
      return;
    }
    const stroke = lastStroke(primary);
    if (!stroke) {
      return value;
    }
    const vertex = markers.get(stroke) ?? vertexStyle(stroke);
    if (!vertex) {
      return value;
    }
    markers.set(stroke, vertex);
    if (result.toolId === 'measure-angle') {
      const arc = angleStyle(feature, resolution, stroke);
      if (arc) {
        return [...primary, vertex, arc];
      }
    }
    return [...primary, vertex];
  };
}

export function resultStyles() {
  const bindings = new WeakMap<Feature, () => void>();
  function release({ feature }: ToolResultEntry) {
    const restore = bindings.get(feature);
    bindings.delete(feature);
    restore?.();
  }
  function bind(entry: ToolResultEntry, previous?: ToolResultEntry) {
    const { feature, result } = entry;
    if (previous?.feature === feature && previous.result.toolId === result.toolId) {
      return;
    }
    if (previous) {
      release(previous);
    }
    if (!result.toolId.startsWith('measure-')) {
      return;
    }
    const original = feature.getStyle();
    const style = measurementStyle(entry);
    bindings.set(feature, () => {
      if (feature.getStyle() === style) {
        feature.setStyle(original);
      }
    });
    feature.setStyle(style);
  }
  return { bind, release };
}
