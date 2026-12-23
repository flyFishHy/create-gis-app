import type { FrameState } from 'ol/Map.js';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import type { Pixel } from 'ol/pixel.js';
import type { NormalGridStyle } from './grid-style.js';

type Point = readonly [number, number];
type Linear = readonly [number, number, number, number];
type Transform = readonly [number, number, number, number, number, number];

export interface GridFrame {
  readonly mapId: string;
  readonly size: Point;
  readonly center: Point;
  readonly pixelRatio: number;
  readonly rotation: number;
  readonly resolution: number;
  readonly opacity: number;
  readonly linear: Linear;
  readonly anchorPixel: Point;
  readonly inverse: Linear;
  readonly cssUnits: Point;
  readonly extent: GridBounds;
  readonly clip: GridBounds | undefined;
}

export function affineInverse([aa, bb, cc, dd]: Linear): Linear | undefined {
  const determinant = aa * dd - bb * cc;
  if (!Number.isFinite(determinant) || determinant === 0) {
    return undefined;
  }
  return [dd / determinant, -bb / determinant, -cc / determinant, aa / determinant];
}

function affineApply([aa, bb, cc, dd, ee, ff]: Transform, [xx, yy]: Point): Point {
  return [aa * xx + cc * yy + ee, bb * xx + dd * yy + ff];
}

function rectangle(extent: readonly number[]): GridBounds {
  return [extent[0], extent[1], extent[2], extent[3]];
}

export function readGridFrame(frame: FrameState, maxPixelRatio: number): GridFrame | undefined {
  const { projection, center, rotation, resolution } = frame.viewState;
  const state = frame.layerStatesArray[frame.layerIndex];
  if (
    !frame.extent ||
    projection.getCode() !== 'EPSG:3857' ||
    !state ||
    !state.visible ||
    state.opacity <= 0
  ) {
    return undefined;
  }
  const [aa, bb, cc, dd, ee, ff] = frame.coordinateToPixelTransform;
  const linear: Linear = [aa, bb, cc, dd];
  const inverse = affineInverse(linear);
  if (!inverse) {
    return undefined;
  }
  const anchor: Point = [center[0], center[1]];
  return {
    mapId: frame.mapId,
    center: anchor,
    rotation,
    resolution,
    opacity: state.opacity,
    size: [frame.size[0], frame.size[1]],
    pixelRatio: Math.min(frame.pixelRatio, maxPixelRatio),
    linear,
    inverse,
    anchorPixel: affineApply([aa, bb, cc, dd, ee, ff], anchor),
    cssUnits: [1 / Math.hypot(inverse[0], inverse[2]), 1 / Math.hypot(inverse[1], inverse[3])],
    extent: rectangle(frame.extent),
    clip: state.extent && rectangle(state.extent),
  };
}

export function gridWorldPoint(frame: GridFrame, pixel: Pixel): Point | undefined {
  const [xx, yy] = pixel;
  if (
    !Number.isFinite(xx) ||
    !Number.isFinite(yy) ||
    xx < 0 ||
    yy < 0 ||
    xx >= frame.size[0] ||
    yy >= frame.size[1]
  ) {
    return undefined;
  }
  const [aa, bb, cc, dd] = frame.inverse;
  const px = xx - frame.anchorPixel[0];
  const py = yy - frame.anchorPixel[1];
  return [frame.center[0] + aa * px + cc * py, frame.center[1] + bb * px + dd * py];
}

export function containsWorld(extent: GridBounds, point: Point): boolean {
  return (
    point[0] >= extent[0] && point[0] < extent[2] && point[1] >= extent[1] && point[1] < extent[3]
  );
}

export function intersectsWorld(left: GridBounds, right: GridBounds): boolean {
  return left[0] < right[2] && left[2] > right[0] && left[1] < right[3] && left[3] > right[1];
}

export function gridStroke(
  cellSize: number,
  { cssUnits, pixelRatio }: Pick<GridFrame, 'cssUnits' | 'pixelRatio'>,
  { base, stroke }: NormalGridStyle
) {
  const size = cellSize * Math.min(...cssUnits);
  const width = base.strokeWidth;
  if (stroke[3] * base.strokeOpacity === 0 || width === 0 || size <= Math.max(3, 2 * width + 1)) {
    return { half: 0, soft: 0, radius: 0 };
  }
  // Bound the AA tail even when maxPixelRatio is below one. Only adjacent cells can compete.
  const soft = Math.min(0.5 / pixelRatio, size / 4);
  return { half: width / 2, soft, radius: width / 2 + soft };
}

export function expandBounds(bounds: GridBounds, [sx, sy]: Point, radius: number): GridBounds {
  if (!radius) {
    return bounds;
  }
  const dx = radius / sx,
    dy = radius / sy;
  return [bounds[0] - dx, bounds[1] - dy, bounds[2] + dx, bounds[3] + dy];
}

export function edgeDistance(bounds: GridBounds, point: Point, scale: Point): number {
  return Math.min(
    Math.min(point[0] - bounds[0], bounds[2] - point[0]) * scale[0],
    Math.min(point[1] - bounds[1], bounds[3] - point[1]) * scale[1]
  );
}
