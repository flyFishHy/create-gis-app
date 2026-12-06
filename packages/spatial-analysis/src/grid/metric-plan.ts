import { SpatialAnalysisError } from '../errors.js';
import type { GridAggregateOptions, GridBounds, GridMetric, GridSpec } from '../types.js';
import { normalizeExtent, normalizeGrid, record } from './grid-spec.js';
import { limit } from './input-reader.js';

const OPERATIONS = new Set(['count', 'sum', 'avg', 'min', 'max']);
const RESERVED_IDS = new Set(['pointCount', '__proto__', 'prototype', 'constructor']);
export const MAX_METRICS = 16;

export interface FieldPlan {
  readonly field: string;
  sum: boolean;
  min: boolean;
  max: boolean;
}

export interface GridPlan {
  readonly grid: Required<GridSpec>;
  readonly extent: GridBounds | undefined;
  readonly invalidPointPolicy: 'skip' | 'error';
  readonly members: boolean;
  readonly maxPoints: number;
  readonly maxCells: number;
  readonly fields: readonly FieldPlan[];
  readonly columns: readonly { readonly metric: GridMetric; readonly fieldIndex: number }[];
}

export function isGridMetric(metric: unknown, ids: ReadonlySet<string>): metric is GridMetric {
  return (
    record(metric) &&
    typeof metric.id === 'string' &&
    Boolean(metric.id.trim()) &&
    !ids.has(metric.id) &&
    !RESERVED_IDS.has(metric.id) &&
    typeof metric.field === 'string' &&
    metric.field.length > 0 &&
    typeof metric.operation === 'string' &&
    OPERATIONS.has(metric.operation)
  );
}

function requireMetricList(metrics: readonly GridMetric[]): void {
  if (!Array.isArray(metrics)) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Metrics must be an array', {
      path: 'metrics',
    });
  }
  if (metrics.length > MAX_METRICS) {
    throw new SpatialAnalysisError('LIMIT_EXCEEDED', 'At most 16 metrics are supported', {
      path: 'metrics',
    });
  }
}

function compileMetrics(metrics: readonly GridMetric[] = []) {
  requireMetricList(metrics);
  const ids = new Set<string>();
  const fieldIndices = new Map<string, number>();
  const fields: FieldPlan[] = [];
  const columns = [];
  for (const metric of metrics) {
    if (!isGridMetric(metric, ids)) {
      throw new SpatialAnalysisError(
        'INVALID_OPTIONS',
        'Metric must have a unique, non-reserved id, field and supported operation',
        { path: 'metrics' }
      );
    }
    ids.add(metric.id);
    const fieldIndex = fieldIndices.get(metric.field) ?? fields.length;
    const field = fields[fieldIndex] ?? { field: metric.field, sum: false, min: false, max: false };
    fields[fieldIndex] = field;
    fieldIndices.set(metric.field, fieldIndex);
    field.sum ||= metric.operation === 'sum' || metric.operation === 'avg';
    field.min ||= metric.operation === 'min';
    field.max ||= metric.operation === 'max';
    columns.push({
      metric: { id: metric.id, field: metric.field, operation: metric.operation },
      fieldIndex,
    });
  }
  return { fields, columns };
}

function modes(options: GridAggregateOptions) {
  const { membership = 'none', invalidPointPolicy = 'skip' } = options;
  if (membership !== 'none' && membership !== 'indices') {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Unsupported membership mode', {
      path: 'membership',
    });
  }
  if (invalidPointPolicy !== 'skip' && invalidPointPolicy !== 'error') {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Unsupported invalid point policy', {
      path: 'invalidPointPolicy',
    });
  }
  return { members: membership === 'indices', invalidPointPolicy };
}

export function compileGridPlan(options: GridAggregateOptions): GridPlan {
  if (!options || typeof options !== 'object') {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Grid options are required');
  }
  const { limits } = options;
  if (limits !== undefined && !record(limits)) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Limits must be an object', {
      path: 'limits',
    });
  }
  return {
    grid: normalizeGrid(options.grid),
    extent: normalizeExtent(options.extent),
    ...modes(options),
    maxPoints: limit('limits.maxPoints', limits?.maxPoints),
    maxCells: limit('limits.maxCells', limits?.maxCells),
    ...compileMetrics(options.metrics),
  };
}
