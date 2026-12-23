import { findGridCell, locateGridCell, readGridCell } from '@gis-kit/spatial-analysis';
import type { GridCellIndex, GridResult } from '@gis-kit/spatial-analysis';
import type { Pixel } from 'ol/pixel.js';
import { ownsSample } from './grid-stroke.js';
import { containsWorld, gridWorldPoint, gridStroke, edgeDistance } from './grid-frame.js';
import type { GridFrame } from './grid-frame.js';
import {
  ALPHA_OFFSET,
  EDGE_FLAGS_WORD,
  PALETTE_STRIDE,
  PALETTE_WORDS,
  RULE_WORD,
} from './grid-palette-format.js';
import { CHUNK_CAPACITY, rowBounds } from './layout.js';
import type { GridLayout } from './layout.js';
import type { NormalGridStyle } from './grid-style.js';
import type { GridPickHit } from './types.js';

export interface PickGridState {
  readonly result: GridResult;
  readonly layout: GridLayout;
  readonly palette: ArrayBuffer;
  readonly style: NormalGridStyle;
  readonly filter: number;
  readonly ownerId: string;
  readonly resultVersion: number;
}

export function gridFeatureKey(state: PickGridState, { ix, iy }: GridCellIndex): string {
  return `${state.ownerId}/${state.resultVersion}/${ix}:${iy}`;
}

export function gridHit(state: PickGridState, row: number): GridPickHit {
  const cell = readGridCell(state.result, row);
  return {
    row,
    cell,
    featureKey: gridFeatureKey(state, cell),
    properties: Object.fromEntries([
      ['pointCount', cell.pointCount],
      ...Object.entries(cell.metrics).map(([id, metric]) => [id, metric.value]),
    ]),
  };
}

export function cellPaint(state: PickGridState, row: number): { fill: boolean; stroke: boolean } {
  const instance = state.layout.instances[row];
  const id = new Uint32Array(state.palette)[instance * PALETTE_WORDS + RULE_WORD];
  const { base, stroke } = state.style;
  if (state.filter && id !== state.filter) {
    return { fill: false, stroke: false };
  }
  return {
    fill:
      new Uint8Array(state.palette)[instance * PALETTE_STRIDE + ALPHA_OFFSET] * base.fillOpacity >
      0,
    stroke: stroke[3] * base.strokeOpacity > 0 && base.strokeWidth > 0,
  };
}

type Point = readonly [number, number];

function locateInResult(result: GridResult, point: Point): GridCellIndex {
  try {
    return locateGridCell(result.grid, point);
  } catch {
    // At an outermost representable boundary only the search seed may need clamping.
    const { origin, cellSize } = result.grid;
    const seed = (axis: number) =>
      Math.min(
        Number.MAX_SAFE_INTEGER - 1,
        Math.max(Number.MIN_SAFE_INTEGER, Math.floor((point[axis] - origin[axis]) / cellSize))
      );
    return { ix: seed(0), iy: seed(1) };
  }
}

interface Sample {
  point: Point;
  scale: Point;
  half: number;
}

function hitStroke(
  state: PickGridState,
  row: number,
  { scale: [sx, sy], point: [xx, yy], half }: Sample
) {
  const [left, bottom, right, top] = rowBounds(state.result, row);
  const edges = [(xx - left) * sx, (yy - bottom) * sy, (right - xx) * sx, (top - yy) * sy] as const;
  if (Math.abs(Math.min(...edges)) > half) {
    return false;
  }
  const instance = state.layout.instances[row];
  const flags = new Uint32Array(state.palette)[instance * PALETTE_WORDS + EDGE_FLAGS_WORD];
  return ownsSample(edges, flags, state.filter);
}

function neighborRow(state: PickGridState, { ix, iy }: GridCellIndex, sample: Sample) {
  for (let dy = -1; dy <= 1; dy++) {
    if (!Number.isSafeInteger(iy + dy)) {
      continue;
    }
    for (let dx = -1; dx <= 1; dx++) {
      if (!(dx || dy) || !Number.isSafeInteger(ix + dx)) {
        continue;
      }
      const row = findGridCell(state.result, { ix: ix + dx, iy: iy + dy });
      if (row === undefined || !cellPaint(state, row).stroke) {
        continue;
      }
      if (hitStroke(state, row, sample)) {
        return row;
      }
    }
  }
  return undefined;
}

function ownerRow(state: PickGridState, sample: Sample) {
  const index = locateInResult(state.result, sample.point);
  const row = findGridCell(state.result, index);
  if (row !== undefined) {
    const paint = cellPaint(state, row);
    if (paint.fill && containsWorld(rowBounds(state.result, row), sample.point)) {
      return row;
    }
    if (paint.stroke && sample.half > 0) {
      return hitStroke(state, row, sample) ? row : undefined;
    }
  }
  return sample.half > 0 ? neighborRow(state, index, sample) : undefined;
}

function pickRow(state: PickGridState, frame: GridFrame, pixel: Pixel) {
  const point = gridWorldPoint(frame, pixel);
  const { bounds } = state.result;
  if (!point || !bounds || !point.every(Number.isFinite)) {
    return undefined;
  }
  if (frame.clip && !containsWorld(frame.clip, point)) {
    return undefined;
  }
  const { half, radius } = gridStroke(state.layout.cellSize, frame, state.style);
  if (edgeDistance(bounds, point, frame.cssUnits) < -radius) {
    return undefined;
  }
  return ownerRow(state, { point, scale: frame.cssUnits, half });
}

export function pickGrid(
  state: PickGridState,
  frame: GridFrame,
  drawn: Uint8Array,
  pixel: Pixel
): GridPickHit | undefined {
  const row = pickRow(state, frame, pixel);
  if (row === undefined || !drawn[Math.floor(state.layout.instances[row] / CHUNK_CAPACITY)]) {
    return undefined;
  }
  return gridHit(state, row);
}
