import { getGridCellBounds } from '@gis-kit/spatial-analysis';
import type { GridBounds, GridResult } from '@gis-kit/spatial-analysis';
import { gridTimeSlice } from './time-slice.js';
import type { GridTimeSlice } from './time-slice.js';
import { GridRenderError } from './types.js';

export const GEOMETRY_STRIDE = 32;
export const CHUNK_CAPACITY = 8192;
const TILE_SIDE = 128;
const SORT_RUN = 8192;

export interface GridChunk {
  readonly first: number;
  readonly count: number;
  readonly bounds: GridBounds;
}

export interface GridLayout {
  readonly cellSize: number;
  readonly rows: Uint32Array;
  readonly instances: Uint32Array;
  readonly geometry: Float32Array;
  readonly chunks: readonly GridChunk[];
}

export function splitPosition(value: number): [number, number] {
  const high = Math.fround(value);
  return [high, Math.fround(value - high)];
}

function splitBound(target: Float32Array, offset: number, value: number, side: number): void {
  const [high, low] = splitPosition(value);
  if (!(Math.abs(high + low - value) <= 1e-4 * side)) {
    throw new GridRenderError(
      'GRID_RENDER_PRECISION',
      'Grid edge cannot be represented at this cell size'
    );
  }
  target[offset] = high;
  target[offset + 4] = low;
}

export function packGridBounds(target: Float32Array, offset: number, bounds: GridBounds): void {
  const width = bounds[2] - bounds[0];
  const height = bounds[3] - bounds[1];
  splitBound(target, offset, bounds[0], width);
  splitBound(target, offset + 1, bounds[1], height);
  splitBound(target, offset + 2, bounds[2], width);
  splitBound(target, offset + 3, bounds[3], height);
}

export function rowBounds(result: GridResult, row: number): GridBounds {
  const { grid, ix, iy } = result;
  return getGridCellBounds(grid, { ix: ix[row], iy: iy[row] });
}

interface TileOrder {
  readonly length: number;
  readonly compare: (left: number, right: number) => number;
  readonly slice: GridTimeSlice;
}

async function sortRuns({ length, compare, slice }: TileOrder): Promise<Uint32Array> {
  const rows = new Uint32Array(length);
  for (let first = 0; first < length; first += SORT_RUN) {
    const pause = slice.pause(first);
    if (pause) {
      await pause;
    }
    const end = Math.min(first + SORT_RUN, length);
    for (let row = first; row < end; row++) {
      rows[row] = row;
    }
    rows.subarray(first, end).sort(compare);
  }
  return rows;
}

async function mergeRuns(
  rows: Uint32Array,
  target: Uint32Array,
  width: number,
  { compare, slice }: TileOrder
): Promise<void> {
  for (let first = 0; first < rows.length; first += 2 * width) {
    const middle = Math.min(first + width, rows.length);
    const end = Math.min(middle + width, rows.length);
    let left = first;
    let right = middle;
    for (let index = first; index < end; index++) {
      const pause = slice.pause(index);
      if (pause) {
        await pause;
      }
      if (right === end || (left < middle && compare(rows[left], rows[right]) <= 0)) {
        target[index] = rows[left++];
      } else {
        target[index] = rows[right++];
      }
    }
  }
}

async function tileOrder(result: GridResult, slice: GridTimeSlice): Promise<Uint32Array> {
  const { ix, iy } = result;
  const order: TileOrder = {
    length: ix.length,
    slice,
    compare: (left, right) =>
      Math.floor(iy[left] / TILE_SIDE) - Math.floor(iy[right] / TILE_SIDE) ||
      Math.floor(ix[left] / TILE_SIDE) - Math.floor(ix[right] / TILE_SIDE),
  };
  let rows = await sortRuns(order);
  if (rows.length <= SORT_RUN) {
    return rows;
  }
  let target: Uint32Array = new Uint32Array(rows.length);
  for (let width = SORT_RUN; width < rows.length; width *= 2) {
    await mergeRuns(rows, target, width, order);
    [rows, target] = [target, rows];
  }
  return rows;
}

function widen(target: [number, number, number, number], cell: GridBounds): void {
  target[0] = Math.min(target[0], cell[0]);
  target[1] = Math.min(target[1], cell[1]);
  target[2] = Math.max(target[2], cell[2]);
  target[3] = Math.max(target[3], cell[3]);
}

export async function layoutGrid(result: GridResult, signal?: AbortSignal): Promise<GridLayout> {
  signal?.throwIfAborted();
  const slice = gridTimeSlice(signal);
  const rows = await tileOrder(result, slice);
  const instances = new Uint32Array(rows.length);
  const geometry = new Float32Array((rows.length * GEOMETRY_STRIDE) / 4);
  const chunks: GridChunk[] = [];
  for (let first = 0; first < rows.length; first += CHUNK_CAPACITY) {
    const count = Math.min(CHUNK_CAPACITY, rows.length - first);
    const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let instance = first; instance < first + count; instance++) {
      const pause = slice.pause(instance);
      if (pause) {
        await pause;
      }
      const row = rows[instance];
      const cell = rowBounds(result, row);
      widen(bounds, cell);
      packGridBounds(geometry, (instance * GEOMETRY_STRIDE) / 4, cell);
      instances[row] = instance;
    }
    chunks.push({ first, count, bounds });
  }
  return { rows, instances, chunks, geometry, cellSize: result.grid.cellSize };
}
