import type {
  MapLocation,
  MapLocateOptions,
  MapStateSnapshot,
  MapViewService,
  Unsubscribe,
} from '@gis-kit/gis-core';
import type OlMap from 'ol/Map.js';
import type View from 'ol/View.js';
import { unByKey } from 'ol/Observable.js';
import { inAndOut } from 'ol/easing.js';
import { getPointResolution, transform, transformExtent } from 'ol/proj.js';

export function locateOLView(
  view: View,
  location: MapLocation,
  { duration = 0 }: MapLocateOptions = {}
): void {
  const projection = view.getProjection();
  const from = location.projection ?? projection;
  if (location.extent) {
    const extent = transformExtent([...location.extent], from, projection);
    view.cancelAnimations();
    view.fit(extent, {
      padding: [24, 24, 24, 24],
      maxZoom: Math.max(view.getZoom() ?? 0, 16),
      ...(duration > 0 ? { duration, easing: inAndOut } : {}),
    });
  } else if (location.coordinate) {
    const center = transform([...location.coordinate], from, projection);
    view.cancelAnimations();
    if (duration > 0) {
      view.animate({ center, duration, easing: inAndOut });
    } else {
      view.setCenter(center);
    }
  }
}

export function getOLView(view: View): MapViewService {
  return {
    getCenter: () => {
      const center = view.getCenter();
      return center ? [center[0], center[1]] : undefined;
    },
    setCenter: (center) => view.setCenter([center[0], center[1]]),
    getZoom: () => view.getZoom(),
    setZoom: (zoom) => view.setZoom(zoom),
    fit: (extent) => view.fit([...extent]),
  };
}

export function getOLViewState(view: View): Omit<MapStateSnapshot, 'ready'> {
  const center = view.getCenter();
  const resolution = view.getResolution();
  const meters =
    center && resolution !== undefined
      ? getPointResolution(view.getProjection(), resolution, center, 'm')
      : NaN;
  return {
    metersPerPixel: Number.isFinite(meters) ? meters : null,
    projection: view.getProjection().getCode(),
    center: center ? [center[0]!, center[1]!] : null,
    zoom: view.getZoom() ?? null,
    resolution: view.getResolution() ?? null,
    rotation: view.getRotation(),
  };
}

export function onOLViewChange(map: OlMap, listener: () => void): Unsubscribe {
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = undefined;
      listener();
    });
  };
  let keys = map.getView().on(['change:center', 'change:resolution', 'change:rotation'], schedule);
  const replacement = map.on('change:view', () => {
    unByKey(keys);
    keys = map.getView().on(['change:center', 'change:resolution', 'change:rotation'], schedule);
    schedule();
  });
  return () => {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
    }
    unByKey(keys);
    unByKey(replacement);
  };
}
