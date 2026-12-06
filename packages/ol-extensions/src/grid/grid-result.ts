import {
  findGridCell,
  getGridCellBounds,
  getGridCellMembers,
  getGridMetricObservations,
  readGridCell,
} from '@gis-kit/spatial-analysis';
import type {
  GridBounds,
  GridCellIndex,
  GridMetricColumn,
  GridResult,
} from '@gis-kit/spatial-analysis';
import { gridTimeSlice } from './time-slice.js';
import type { GridTimeSlice } from './time-slice.js';
import { GridRenderError } from './types.js';

const MAX_CELLS = 1_000_000;
const MAX_VALIDATION_BYTES = 64 * 1024 * 1024;
const OPS = new Set(['avg', 'count', 'max', 'min', 'sum']);
const RESERVED = new Set(['pointCount', '__proto__', 'constructor', 'prototype']);

function invalid(message: string): never {
  throw new GridRenderError('GRID_INVALID_RESULT', message);
}

function natural(count: number): boolean {
  return Number.isSafeInteger(count) && count >= 0 && count <= 0xffff_ffff;
}

function validBounds(bounds: GridBounds | null): bounds is GridBounds {
  return (
    Array.isArray(bounds) &&
    bounds.length === 4 &&
    Array.from(bounds).every(Number.isFinite) &&
    bounds[0] < bounds[2] &&
    bounds[1] < bounds[3]
  );
}

function validateHeader(result: GridResult): void {
  if (!result?.grid || !result.stats || result.grid.crs !== 'EPSG:3857') {
    invalid('Grid results must use EPSG:3857 and include grid and stats');
  }
  const { grid, stats, bounds } = result;
  validateGridSpec(grid);
  validateStats(stats);
  if (stats.cellCount ? !validBounds(bounds) : bounds !== null) {
    invalid('Grid bounds do not match the result');
  }
}

function validateGridSpec(grid: GridResult['grid']): void {
  if (
    !Number.isFinite(grid.cellSize) ||
    grid.cellSize <= 0 ||
    !Array.isArray(grid.origin) ||
    grid.origin.length !== 2 ||
    !Array.from(grid.origin).every(Number.isFinite)
  ) {
    invalid('Invalid grid size or origin');
  }
}

function validateStats(stats: GridResult['stats']): void {
  const { cellCount, inputCount, acceptedCount, invalidPointCount, outsideExtentCount } = stats;
  if (
    ![cellCount, inputCount, acceptedCount, invalidPointCount, outsideExtentCount].every(natural) ||
    inputCount !== acceptedCount + invalidPointCount + outsideExtentCount
  ) {
    invalid('Grid counts do not agree');
  }
  if (cellCount > MAX_CELLS) {
    throw new GridRenderError('GRID_LIMIT', 'Grid contains more than 1,000,000 cells');
  }
}

function validateColumns(result: GridResult): void {
  const {
    ix,
    iy,
    pointCounts,
    metrics,
    stats: { cellCount },
  } = result;
  if (
    !(ix instanceof Float64Array) ||
    !(iy instanceof Float64Array) ||
    !(pointCounts instanceof Uint32Array)
  ) {
    invalid('Invalid coordinate or count columns');
  }
  columnsHaveLength([ix, iy, pointCounts], cellCount);
  validateMetrics(metrics, cellCount);
}

function validateMetrics(metrics: readonly GridMetricColumn[], cellCount: number): void {
  if (!Array.isArray(metrics) || metrics.length > 16) {
    invalid('Expected at most 16 grid metrics');
  }
  const ids = new Set<string>();
  for (const column of metrics) {
    const metric = column?.metric;
    if (
      !metric ||
      !validMetricName(metric.id, ids) ||
      typeof metric.field !== 'string' ||
      metric.field.length === 0 ||
      !OPS.has(metric.operation)
    ) {
      invalid('Invalid or duplicate grid metric metadata');
    }
    ids.add(metric.id);
    validateMetricColumns(column, cellCount);
  }
}

function validMetricName(id: string, used: Set<string>): boolean {
  return typeof id === 'string' && id.trim().length > 0 && !RESERVED.has(id) && !used.has(id);
}

function columnsHaveLength(columns: readonly (Float64Array | Uint32Array)[], length: number): void {
  for (const column of columns) {
    if (column.length !== length) {
      invalid('Grid column length does not match cell count');
    }
    try {
      // Creating the iterator checks the backing store even for a zero-length view.
      column.values();
    } catch {
      invalid('Grid result contains a detached column');
    }
  }
}

function validateMetricColumns(column: GridMetricColumn, length: number): void {
  if (
    !(column.values instanceof Float64Array) ||
    !(column.validCounts instanceof Uint32Array) ||
    !(column.missingCounts instanceof Uint32Array) ||
    !(column.invalidCounts instanceof Uint32Array)
  ) {
    invalid('Invalid typed metric columns');
  }
  columnsHaveLength(
    [column.values, column.validCounts, column.missingCounts, column.invalidCounts],
    length
  );
}

function validateCoordinates(result: GridResult, row: number): void {
  const { ix, iy, grid, bounds } = result;
  if (row > 0 && (iy[row] < iy[row - 1] || (iy[row] === iy[row - 1] && ix[row] <= ix[row - 1]))) {
    invalid('Grid cells must be unique and ordered by y, then x');
  }
  let cell: GridBounds;
  try {
    cell = getGridCellBounds(grid, { ix: ix[row], iy: iy[row] });
  } catch (cause) {
    throw new GridRenderError('GRID_INVALID_RESULT', 'Invalid cell bounds or index', { cause });
  }
  if (!bounds || !contains(bounds, cell)) {
    invalid('A grid cell exceeds the stated bounds');
  }
}

function contains(outer: GridBounds, inner: GridBounds): boolean {
  return (
    inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]
  );
}

function validateMetricValue(column: GridMetricColumn, row: number, count: number): void {
  const validCount = column.validCounts[row];
  if (validCount + column.missingCounts[row] + column.invalidCounts[row] !== count) {
    invalid('Metric counts do not match the cell point count');
  }
  const value = column.values[row];
  if (column.metric.operation === 'count') {
    if (value !== validCount) {
      invalid('Count metric must equal the valid count');
    }
    return;
  }
  if (validCount ? !Number.isFinite(value) : !Number.isNaN(value)) {
    invalid('Invalid metric observation');
  }
}

async function validateRows(result: GridResult, slice: GridTimeSlice): Promise<void> {
  let sum = 0;
  for (let row = 0; row < result.stats.cellCount; row++) {
    const pause = slice.pause(row);
    if (pause) {
      await pause;
    }
    validateCoordinates(result, row);
    const count = result.pointCounts[row];
    if (!count) {
      invalid('A sparse grid cannot contain an empty cell');
    }
    sum += count;
    for (const column of result.metrics) {
      validateMetricValue(column, row, count);
    }
  }
  if (sum !== result.stats.acceptedCount) {
    invalid('Accepted point count does not match the cells');
  }
}

async function validateMembership(result: GridResult, slice: GridTimeSlice): Promise<void> {
  const { pointCounts, membership, stats } = result;
  if (!membership) {
    if (membership !== undefined) {
      invalid('Invalid membership object');
    }
    return;
  }
  const { offsets, indices } = membership;
  if (!(offsets instanceof Uint32Array) || !(indices instanceof Uint32Array)) {
    invalid('Invalid membership columns');
  }
  columnsHaveLength([offsets], stats.cellCount + 1);
  columnsHaveLength([indices], stats.acceptedCount);
  if (offsets[0] !== 0 || offsets[stats.cellCount] !== indices.length) {
    invalid('Invalid membership offsets');
  }
  for (let row = 0; row < stats.cellCount; row++) {
    const pause = slice.pause(row);
    if (pause) {
      await pause;
    }
    if (offsets[row + 1] - offsets[row] !== pointCounts[row]) {
      invalid('Membership offsets do not match cell counts');
    }
  }
  await validateUniqueMembers(indices, stats.inputCount, slice);
}

async function validateUniqueMembers(
  indices: Uint32Array,
  size: number,
  slice: GridTimeSlice
): Promise<void> {
  if (!indices.length) {
    return;
  }
  const bytes = Math.ceil(size / 8);
  if (bytes > MAX_VALIDATION_BYTES) {
    throw new GridRenderError('GRID_LIMIT', 'Membership validation exceeds its scratch budget');
  }
  const found = new Uint8Array(bytes);
  for (let row = 0; row < indices.length; row++) {
    const pause = slice.pause(row);
    if (pause) {
      await pause;
    }
    const member = indices[row];
    const byte = Math.floor(member / 8);
    const mask = 1 << (member % 8);
    if (member >= size || (found[byte] & mask) !== 0) {
      invalid('Duplicate or out-of-bounds source row in membership');
    }
    found[byte] |= mask;
  }
}

export async function validateGridResult(result: GridResult, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  validateHeader(result);
  validateColumns(result);
  const slice = gridTimeSlice(signal);
  await validateRows(result, slice);
  await validateMembership(result, slice);
  signal?.throwIfAborted();
}

export function metricFields(result?: GridResult): readonly string[] {
  return ['pointCount', ...(result?.metrics.map(({ metric }) => metric.id) ?? [])];
}

export function observations(
  result: GridResult | undefined,
  field: string
): (number | null)[] | undefined {
  if (!result) {
    return undefined;
  }
  if (field === 'pointCount') {
    return Array.from(result.pointCounts);
  }
  if (result.metrics.some(({ metric }) => metric.id === field)) {
    return getGridMetricObservations(result, field);
  }
  return undefined;
}

export function gridCell(result: GridResult | undefined, index: GridCellIndex) {
  const row = result && findGridCell(result, index);
  return result && row !== undefined ? readGridCell(result, row) : undefined;
}

export function gridCellMembers(
  result: GridResult | undefined,
  index: GridCellIndex
): Uint32Array | undefined {
  const row = result && findGridCell(result, index);
  return result && row !== undefined ? getGridCellMembers(result, row)?.slice() : undefined;
}
