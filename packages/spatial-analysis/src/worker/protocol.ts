import { SpatialAnalysisError } from '../errors.js';
import type { SpatialErrorCode, SpatialErrorDetails } from '../errors.js';
import { finiteNumber, record } from '../grid/grid-spec.js';
import { isGridMetric, MAX_METRICS } from '../grid/metric-plan.js';
import type { GridAggregateOptions, GridResult } from '../types.js';
import type { GridWorkerInput } from './types.js';

export interface AggregateRequest {
  readonly type: 'aggregate';
  readonly requestId: number;
  readonly input: GridWorkerInput;
  readonly options: GridAggregateOptions;
}

export interface SpatialErrorDTO {
  readonly code: SpatialErrorCode;
  readonly message: string;
  readonly details: SpatialErrorDetails;
}

export type AggregateResponse =
  | {
      readonly type: 'result';
      readonly requestId: number;
      readonly result: GridResult;
      readonly computeMs: number;
      readonly fetchAndParseMs?: number;
    }
  | { readonly type: 'error'; readonly requestId: number; readonly error: SpatialErrorDTO };

export function errorDTO(error: unknown): SpatialErrorDTO {
  if (error instanceof SpatialAnalysisError) {
    return { code: error.code, message: error.message, details: error.details };
  }
  return { code: 'WORKER_FAILED', message: 'Grid computation failed in the Worker', details: {} };
}

const codes = new Set<string>([
  'INVALID_INPUT',
  'INVALID_OPTIONS',
  'UNSUPPORTED_CRS',
  'INVALID_TIME',
  'INVALID_POINT',
  'GRID_PRECISION',
  'LIMIT_EXCEEDED',
  'NUMERIC_OVERFLOW',
  'UNKNOWN_METRIC',
  'INVALID_CELL',
  'WORKER_UNAVAILABLE',
  'WORKER_FAILED',
  'FETCH_FAILED',
  'PARSE_FAILED',
  'TIMEOUT',
  'ABORTED',
  'DISPOSED',
]);

export function isWorkerError(value: unknown): value is SpatialErrorDTO {
  return (
    record(value) &&
    typeof value.code === 'string' &&
    codes.has(value.code) &&
    typeof value.message === 'string' &&
    record(value.details)
  );
}

export function duration(value: unknown): boolean {
  return finiteNumber(value) && value >= 0;
}

function numericTuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && Array.from(value).every(finiteNumber);
}

function gridShape(value: unknown): boolean {
  return (
    record(value) &&
    typeof value.crs === 'string' &&
    Boolean(value.crs.trim()) &&
    finiteNumber(value.cellSize) &&
    value.cellSize > 0 &&
    numericTuple(value.origin, 2)
  );
}

function boundsShape(value: unknown, rows: unknown): boolean {
  if (rows === 0) {
    return value === null;
  }
  return numericTuple(value, 4) && value[0] < value[2] && value[1] < value[3];
}

function countsShape(stats: Record<string, unknown>): boolean {
  const counts = [
    stats.inputCount,
    stats.acceptedCount,
    stats.invalidPointCount,
    stats.outsideExtentCount,
    stats.cellCount,
  ];
  if (
    !counts.every(
      (value): value is number => finiteNumber(value) && Number.isSafeInteger(value) && value >= 0
    )
  ) {
    return false;
  }
  const [input, accepted, invalid, outside, cells] = counts;
  return (
    input === accepted + invalid + outside &&
    cells <= accepted &&
    (cells === 0) === (accepted === 0)
  );
}

function resultHeader(value: Record<string, unknown>): value is Record<string, unknown> & {
  stats: Record<string, unknown>;
} {
  return (
    record(value.stats) &&
    gridShape(value.grid) &&
    countsShape(value.stats) &&
    boundsShape(value.bounds, value.stats.cellCount)
  );
}

export function resultShape(value: unknown): value is GridResult {
  if (!record(value) || !resultHeader(value)) {
    return false;
  }
  const rows = value.stats.cellCount;
  return (
    floatLength(value.ix, rows) &&
    floatLength(value.iy, rows) &&
    countLength(value.pointCounts, rows) &&
    metricColumnsShape(value.metrics, rows) &&
    membershipShape(value.membership, rows, value.stats.acceptedCount)
  );
}

function floatLength(value: unknown, length: unknown): boolean {
  return value instanceof Float64Array && value.length === length;
}

function metricColumnsShape(columns: unknown, rows: unknown): boolean {
  if (!Array.isArray(columns) || columns.length > MAX_METRICS) {
    return false;
  }
  const ids = new Set<string>();
  for (const column of columns) {
    if (!metricShape(column, rows, ids)) {
      return false;
    }
  }
  return true;
}

function metricShape(value: unknown, rows: unknown, ids: Set<string>): boolean {
  if (!record(value) || !isGridMetric(value.metric, ids)) {
    return false;
  }
  ids.add(value.metric.id);
  return (
    floatLength(value.values, rows) &&
    countLength(value.validCounts, rows) &&
    countLength(value.missingCounts, rows) &&
    countLength(value.invalidCounts, rows)
  );
}

function countLength(value: unknown, length: unknown): boolean {
  return value instanceof Uint32Array && value.length === length;
}

function membershipShape(value: unknown, rows: unknown, accepted: unknown): boolean {
  return (
    value === undefined ||
    (record(value) &&
      typeof rows === 'number' &&
      countLength(value.offsets, rows + 1) &&
      countLength(value.indices, accepted))
  );
}

export function isResponse(value: unknown, requestId: number): value is AggregateResponse {
  if (!record(value) || value.requestId !== requestId) {
    return false;
  }
  if (value.type === 'error') {
    return isWorkerError(value.error);
  }
  return (
    value.type === 'result' &&
    duration(value.computeMs) &&
    (value.fetchAndParseMs === undefined || duration(value.fetchAndParseMs)) &&
    resultShape(value.result)
  );
}
