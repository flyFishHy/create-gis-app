import { findGridCell, locateGridCell, readGridCell } from '@gis-kit/spatial-analysis';
import type { GridBounds, GridCellIndex, GridResult } from '@gis-kit/spatial-analysis';
import type { Pixel } from 'ol/pixel.js';
import { edgeWidth, sharedEdgeMask } from './grid-edges.js';
import { containsWorld, gridWorldPoint, strokeVisible } from './grid-frame.js';
import type { GridFrame } from './grid-frame.js';
import {
  ALPHA_OFFSET,
  EDGE_BOTTOM,
  EDGE_FLAGS_WORD,
  EDGE_LEFT,
  EDGE_RIGHT,
  EDGE_TOP,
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

function locateInResult(
  result: GridResult,
  point: readonly [number, number]
): GridCellIndex | undefined {
  try {
    return locateGridCell(result.grid, point);
  } catch {
    // A valid frame can still point outside the representable grid.
    return undefined;
  }
}

function pickRow(state: PickGridState, frame: GridFrame, pixel: Pixel): number | undefined {
  const point = gridWorldPoint(frame, pixel);
  const { result } = state;
  if (!point || !result.bounds || !containsWorld(result.bounds, point)) {
    return undefined;
  }
  if (frame.clip && !containsWorld(frame.clip, point)) {
    return undefined;
  }
  const index = locateInResult(result, point);
  const row = index && findGridCell(result, index);
  if (row === undefined) {
    return undefined;
  }
  return hitPaint(state, row, frame, point) ? row : undefined;
}

function hitPaint(
  state: PickGridState,
  row: number,
  frame: GridFrame,
  point: readonly [number, number]
): boolean {
  const color = cellPaint(state, row);
  if (color.fill) {
    return true;
  }
  if (!color.stroke) {
    return false;
  }
  const bounds = rowBounds(state.result, row);
  const width = state.style.base.strokeWidth;
  if (!strokeVisible(bounds, frame.cssUnits, width)) {
    return false;
  }
  const instance = state.layout.instances[row];
  const flags = new Uint32Array(state.palette)[instance * PALETTE_WORDS + EDGE_FLAGS_WORD];
  return hitStroke(bounds, point, frame.cssUnits, {
    width,
    mask: sharedEdgeMask(flags, state.filter),
  });
}

function hitStroke(
  [left, bottom, right, top]: GridBounds,
  [xx, yy]: readonly [number, number],
  [sx, sy]: readonly [number, number],
  { width, mask }: { width: number; mask: number }
): boolean {
  return (
    (xx - left) * sx <= edgeWidth(width, mask, EDGE_LEFT) ||
    (yy - bottom) * sy <= edgeWidth(width, mask, EDGE_BOTTOM) ||
    (right - xx) * sx <= edgeWidth(width, mask, EDGE_RIGHT) ||
    (top - yy) * sy <= edgeWidth(width, mask, EDGE_TOP)
  );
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
