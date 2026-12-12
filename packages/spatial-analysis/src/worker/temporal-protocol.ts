import { record } from '../grid/grid-spec.js';
import { isRange } from '../temporal/time.js';
import type { TemporalDataset } from '../temporal/dataset.js';
import type { TemporalDatasetStats, TemporalGridOptions, TimeRange } from '../temporal/types.js';
import { duration, isWorkerError, resultShape, type SpatialErrorDTO } from './protocol.js';
import type { GridWorkerInput } from './types.js';

export type Request =
  | { type: 'open'; requestId: number; input: GridWorkerInput; options: TemporalGridOptions }
  | { type: 'query'; requestId: number; range: TimeRange };
type Opened = {
  type: 'opened';
  requestId: number;
  stats: TemporalDatasetStats;
  indexMs: number;
  fetchAndParseMs?: number;
};
type Result = { type: 'result'; requestId: number } & ReturnType<TemporalDataset['measure']>;
type Failure = { type: 'error'; requestId: number; error: SpatialErrorDTO };
export type Response = Opened | Result | Failure;

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function metadata(stats: unknown) {
  if (!record(stats)) {
    return false;
  }
  const {
    sourceCount,
    validTimeCount,
    missingTimeCount,
    invalidTimeCount,
    indexBytes,
    timeExtent,
  } = stats;
  return (
    count(sourceCount) &&
    count(validTimeCount) &&
    count(missingTimeCount) &&
    count(invalidTimeCount) &&
    sourceCount === validTimeCount + missingTimeCount + invalidTimeCount &&
    indexBytes === 12 * validTimeCount &&
    (validTimeCount === 0 ? timeExtent === null : isRange(timeExtent))
  );
}
function failure(data: Record<string, unknown>) {
  if (!isWorkerError(data.error)) {
    return false;
  }
  const { field, inputIndex, path, cellId } = data.error.details;
  return (
    (inputIndex === undefined || count(inputIndex)) &&
    [field, path, cellId].every((item) => item === undefined || typeof item === 'string')
  );
}
export function isOpened(data: unknown): data is Opened | Failure {
  if (!record(data) || data.requestId !== 1) {
    return false;
  }
  if (data.type === 'error') {
    return failure(data);
  }
  return (
    data.type === 'opened' &&
    metadata(data.stats) &&
    duration(data.indexMs) &&
    (data.fetchAndParseMs === undefined || duration(data.fetchAndParseMs))
  );
}
function payload(value: unknown, range: TimeRange, stats: TemporalDatasetStats, members: boolean) {
  if (
    !record(value) ||
    !isRange(value.range) ||
    value.range.start !== range.start ||
    value.range.endExclusive !== range.endExclusive ||
    !resultShape(value.result)
  ) {
    return false;
  }
  const { result, sourceRowIndices } = value;
  const size = result.stats.inputCount;
  if (size > stats.validTimeCount || Boolean(result.membership) !== members) {
    return false;
  }
  return members
    ? sourceRowIndices instanceof Uint32Array && sourceRowIndices.length === size
    : sourceRowIndices === undefined;
}
export function isResult(
  data: unknown,
  request: Extract<Request, { type: 'query' }>,
  stats: TemporalDatasetStats,
  members: boolean
): data is Result | Failure {
  if (!record(data) || data.requestId !== request.requestId) {
    return false;
  }
  if (data.type === 'error') {
    return failure(data);
  }
  return (
    data.type === 'result' &&
    duration(data.locateMs) &&
    duration(data.orderMs) &&
    duration(data.aggregateMs) &&
    payload(data.value, request.range, stats, members)
  );
}
