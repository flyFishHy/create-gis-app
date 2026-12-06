import type {
  GridBounds,
  GridMembership,
  GridMetricColumn,
  GridOperation,
  GridResult,
} from '../types.js';
import { gather } from './accumulator.js';
import type { Accumulator, FieldColumns } from './accumulator.js';
import { cellBounds } from './grid-spec.js';

function sortedOrder(accumulator: Accumulator): Uint32Array {
  const order = new Uint32Array(accumulator.size);
  for (let row = 0; row < order.length; row++) {
    order[row] = row;
  }
  const { ix, iy } = accumulator;
  return order.sort((left, right) => iy[left] - iy[right] || ix[left] - ix[right]);
}

function buildBounds(result: Pick<GridResult, 'grid' | 'ix' | 'iy'>): GridBounds | null {
  const { grid, ix, iy } = result;
  if (ix.length === 0) {
    return null;
  }
  let min = ix[0];
  let max = ix[0];
  for (const index of ix) {
    min = Math.min(index, min);
    max = Math.max(index, max);
  }
  const lower = cellBounds(grid, min, iy[0]);
  const upper = cellBounds(grid, max, iy[iy.length - 1]);
  return [lower[0], lower[1], upper[2], upper[3]];
}

function metricValue(field: FieldColumns, operation: GridOperation, row: number): number {
  const count = field.valid[row];
  if (operation === 'count') {
    return count;
  }
  if (!count) {
    return NaN;
  }
  if (operation === 'min') {
    return field.min?.[row] ?? NaN;
  }
  if (operation === 'max') {
    return field.max?.[row] ?? NaN;
  }
  const total = compensatedTotal(field, row);
  return operation === 'avg' ? total / count : total;
}

function compensatedTotal(field: FieldColumns, row: number): number {
  return (field.sum?.[row] ?? 0) + (field.compensation?.[row] ?? 0);
}

function buildMetrics(accumulator: Accumulator, order: Uint32Array): GridMetricColumn[] {
  const size = order.length;
  const counts = accumulator.fields.map((field) => ({
    validCounts: gather(order, field.valid, new Uint32Array(size)),
    missingCounts: gather(order, field.missing, new Uint32Array(size)),
    invalidCounts: gather(order, field.invalid, new Uint32Array(size)),
  }));
  return accumulator.plan.columns.map(({ metric, fieldIndex }) => {
    const values = new Float64Array(size);
    const field = accumulator.fields[fieldIndex];
    for (let row = 0; row < size; row++) {
      values[row] = metricValue(field, metric.operation, order[row]);
    }
    return { metric, values, ...counts[fieldIndex] };
  });
}

function buildMembership(
  accumulator: Accumulator,
  order: Uint32Array,
  pointCounts: Uint32Array
): GridMembership | undefined {
  const rows = accumulator.memberRows;
  if (!rows) {
    return undefined;
  }
  const offsets = new Uint32Array(order.length + 1);
  const cursor = new Uint32Array(order.length);
  const indices = new Uint32Array(accumulator.accepted);
  for (let row = 0; row < order.length; row++) {
    cursor[order[row]] = offsets[row];
    offsets[row + 1] = offsets[row] + pointCounts[row];
  }
  for (let source = 0; source < rows.length; source++) {
    const inserted = rows[source];
    if (inserted !== 0) {
      indices[cursor[inserted - 1]++] = source;
    }
  }
  return { offsets, indices };
}

export function finalizeGrid(accumulator: Accumulator, outsideExtentCount: number): GridResult {
  accumulator.prepareOutput();
  const order = sortedOrder(accumulator);
  const grid = accumulator.plan.grid;
  const size = order.length;
  const ix = gather(order, accumulator.ix, new Float64Array(size));
  const iy = gather(order, accumulator.iy, new Float64Array(size));
  const pointCounts = gather(order, accumulator.points, new Uint32Array(size));
  const { accepted, inputCount } = accumulator;
  const membership = buildMembership(accumulator, order, pointCounts);
  return {
    grid,
    ix,
    iy,
    pointCounts,
    bounds: buildBounds({ grid, ix, iy }),
    metrics: buildMetrics(accumulator, order),
    stats: {
      inputCount,
      acceptedCount: accepted,
      outsideExtentCount,
      invalidPointCount: inputCount - accepted - outsideExtentCount,
      cellCount: size,
    },
    ...(membership ? { membership } : {}),
  };
}
