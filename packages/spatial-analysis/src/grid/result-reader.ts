import { SpatialAnalysisError } from '../errors.js';
import type { GridCell, GridCellIndex, GridResult } from '../types.js';
import { cellBounds } from './grid-spec.js';

function assertRow(result: GridResult, row: number): void {
  if (!Number.isSafeInteger(row) || row < 0 || row >= result.stats.cellCount) {
    throw new SpatialAnalysisError('INVALID_CELL', 'Cell row is outside the result');
  }
}

function observation(value: number): number | null {
  return Number.isNaN(value) ? null : value;
}

export function findGridCell(result: GridResult, cell: GridCellIndex): number | undefined {
  if (!Number.isSafeInteger(cell?.ix) || !Number.isSafeInteger(cell?.iy)) {
    throw new SpatialAnalysisError('INVALID_CELL', 'Cell indices must be safe integers');
  }
  let left = 0;
  let right = result.stats.cellCount;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    const delta = result.iy[middle] - cell.iy || result.ix[middle] - cell.ix;
    if (delta < 0) {
      left = middle + 1;
    } else if (delta > 0) {
      right = middle;
    } else {
      return middle;
    }
  }
  return undefined;
}

export function readGridCell(result: GridResult, row: number): GridCell {
  assertRow(result, row);
  const ix = result.ix[row];
  const iy = result.iy[row];
  const metrics = Object.fromEntries(
    result.metrics.map((column) => [
      column.metric.id,
      {
        value: observation(column.values[row]),
        validCount: column.validCounts[row],
        missingCount: column.missingCounts[row],
        invalidCount: column.invalidCounts[row],
      },
    ])
  );
  return {
    id: `${ix}:${iy}`,
    ix,
    iy,
    bounds: cellBounds(result.grid, ix, iy),
    pointCount: result.pointCounts[row],
    metrics,
  };
}

export function getGridMetricObservations(result: GridResult, metricId: string): (number | null)[] {
  const column = result.metrics.find(({ metric }) => metric.id === metricId);
  if (!column) {
    throw new SpatialAnalysisError('UNKNOWN_METRIC', 'Metric is not present in the result', {
      field: metricId,
    });
  }
  return Array.from(column.values, observation);
}

export function getGridCellMembers(result: GridResult, row: number): Uint32Array | undefined {
  assertRow(result, row);
  const membership = result.membership;
  return membership?.indices.subarray(membership.offsets[row], membership.offsets[row + 1]);
}
