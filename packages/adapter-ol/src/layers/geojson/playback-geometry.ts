import type Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import type VectorSource from 'ol/source/Vector.js';
import type { XY } from '@gis-kit/temporal-core';
import type { PlaybackBinding } from './playback-binding.js';
import { invalidateTrackHits } from '../../interactions/feature-reference.js';

const writing = new WeakSet<VectorSource>();
const highlights = new WeakMap<Feature, () => void>();

export function isPlaybackWrite(source: VectorSource) {
  return writing.has(source);
}

export function watchPlaybackPosition(feature: Feature, sync: () => void) {
  highlights.set(feature, sync);
  return () => highlights.delete(feature);
}

export interface PointChange {
  feature: Feature;
  point?: Point;
  before?: number[];
  after?: number[];
}

export function preparePoint(
  binding: PlaybackBinding,
  feature: Feature,
  position: XY | null | undefined
): PointChange | undefined {
  const point = feature.getGeometry();
  if (point && !(point instanceof Point)) {
    throw new Error('Playback requires a Point');
  }
  const before = point?.getCoordinates();
  const after =
    position === undefined
      ? binding.coordinates.get(feature)
      : position && binding.project(position);
  if (before?.[0] === after?.[0] && before?.[1] === after?.[1]) {
    return;
  }
  return { feature, point, before, after: after ?? undefined };
}

// OL updates its spatial index synchronously. Only selection observers wait for commit.
export function writePoint(source: VectorSource, change: PointChange, undo: boolean) {
  const { feature, point, before, after } = change;
  writing.add(source);
  try {
    if (point && before && after) {
      point.setCoordinates(undo ? before : after);
    } else {
      feature.setGeometry(undo ? point : after && new Point(after));
    }
  } finally {
    writing.delete(source);
  }
}

export function commitPoints(changes: readonly PointChange[]) {
  let sync: (() => void) | undefined;
  for (const { feature } of changes) {
    invalidateTrackHits(feature);
    sync ??= highlights.get(feature);
  }
  sync?.();
}
