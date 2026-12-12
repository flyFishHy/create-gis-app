import { SpatialAnalysisError } from '../errors.js';
import type { TemporalDatasetStats, TimeRange } from './types.js';

export function buildIndex(length: number, read: (row: number) => number | undefined) {
  if (!Number.isSafeInteger(length) || length < 0 || length > Math.floor((64 * 1024 * 1024) / 24)) {
    throw new SpatialAnalysisError('LIMIT_EXCEEDED', 'Time index exceeds 64 MiB working budget', {
      path: 'time',
    });
  }
  const times = new Float64Array(length);
  const order = new Uint32Array(length);
  let valid = 0;
  let missing = 0;
  for (let row = 0; row < length; row++) {
    const value = read(row);
    if (value === undefined) {
      missing++;
    } else if (Number.isFinite(value)) {
      times[row] = value;
      order[valid++] = row;
    }
  }
  const rows = order.slice(0, valid);
  rows.sort((left, right) => times[left] - times[right] || left - right);
  const timestamps = new Float64Array(valid);
  for (let index = 0; index < valid; index++) {
    timestamps[index] = times[rows[index]];
  }
  const stats: TemporalDatasetStats = Object.freeze({
    sourceCount: length,
    validTimeCount: valid,
    missingTimeCount: missing,
    invalidTimeCount: length - valid - missing,
    indexBytes: timestamps.byteLength + rows.byteLength,
    timeExtent: valid
      ? Object.freeze({ start: timestamps[0], endExclusive: timestamps[valid - 1] + 1 })
      : null,
  });
  return { timestamps, rows, stats };
}
function lowerBound(values: Float64Array, target: number) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
export function locate(values: Float64Array, range: TimeRange) {
  return { begin: lowerBound(values, range.start), end: lowerBound(values, range.endExclusive) };
}
export function selectRows(rows: Uint32Array, { begin, end }: ReturnType<typeof locate>) {
  const selected = rows.slice(begin, end);
  if (selected.length < 8192) {
    return selected.sort();
  }
  // The 24N budget bounds row numbers to 22 bits. Two stable 11-bit passes
  // restore input order without a comparison sort on larger selections.
  const scratch = new Uint32Array(selected.length);
  const counts = new Uint32Array(2048);
  radixPass(selected, scratch, counts, 0);
  counts.fill(0);
  radixPass(scratch, selected, counts, 11);
  return selected;
}
function radixPass(input: Uint32Array, output: Uint32Array, counts: Uint32Array, shift: number) {
  for (let index = 0; index < input.length; index++) {
    counts[(input[index] >>> shift) & 2047]++;
  }
  let offset = 0;
  for (let digit = 0; digit < counts.length; digit++) {
    const frequency = counts[digit];
    counts[digit] = offset;
    offset += frequency;
  }
  for (let index = 0; index < input.length; index++) {
    const row = input[index];
    output[counts[(row >>> shift) & 2047]++] = row;
  }
}
