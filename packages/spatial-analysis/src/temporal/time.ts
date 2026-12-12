import { SpatialAnalysisError } from '../errors.js';
import { record } from '../grid/grid-spec.js';
import { packedValue } from '../grid/input-reader.js';
import type { GridInput } from '../types.js';
import type { GridTimeSpec, TimeRange } from './types.js';

const maximum = 8640000000000000;
const iso =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?(Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/;

function instant(value: unknown) {
  const parts = typeof value === 'string' && iso.exec(value);
  if (!parts) {
    return NaN;
  }
  const [, year, month, day, hour, minute, second, fraction = '', zone, sign, hours, minutes] =
    parts;
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (date.getUTCDate() !== Number(day)) {
    return NaN;
  }
  date.setUTCHours(Number(hour), Number(minute), Number(second), Number(fraction.padEnd(3, '0')));
  if (zone === 'Z') {
    return date.getTime();
  }
  return date.getTime() - (sign === '+' ? 1 : -1) * (Number(hours) * 60 + Number(minutes)) * 60000;
}

// Missing and invalid are deliberately distinct (undefined vs NaN).
export function parseTime(value: unknown, format: GridTimeSpec['format']) {
  if (value == null) {
    return undefined;
  }
  if (format === 'iso8601') {
    return instant(value);
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    return NaN;
  }
  const millis = format === 'epoch-s' ? value * 1000 : value;
  return Math.abs(millis) <= maximum ? millis + 0 : NaN;
}

export function isRange(range: unknown): range is TimeRange {
  if (!record(range)) {
    return false;
  }
  const { start, endExclusive } = range;
  return (
    typeof start === 'number' &&
    typeof endExclusive === 'number' &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(endExclusive) &&
    start >= -maximum &&
    endExclusive <= maximum + 1 &&
    start < endExclusive
  );
}
export function checkedRange(range: TimeRange) {
  if (!isRange(range)) {
    throw new SpatialAnalysisError(
      'INVALID_OPTIONS',
      'Expected increasing integer millisecond bounds',
      { path: 'range' }
    );
  }
  return { start: range.start, endExclusive: range.endExclusive };
}

function property(rows: readonly unknown[], index: number, field: string) {
  const row = Object.hasOwn(rows, index) ? rows[index] : undefined;
  const data = record(row) && Object.hasOwn(row, 'properties') ? row.properties : null;
  return record(data) && Object.hasOwn(data, field) ? data[field] : undefined;
}

function valuesOf(input: GridInput, { field, format }: GridTimeSpec) {
  if (input.kind === 'packed-xy') {
    if (format === 'iso8601' || !Object.hasOwn(input.fields, field)) {
      throw new SpatialAnalysisError('INVALID_OPTIONS', 'Expected an epoch column', { field });
    }
    const column = input.fields[field];
    return (index: number) => packedValue(column, index);
  }
  if (input.kind === 'xy') {
    return (index: number) => property(input.points, index, field);
  }
  const rows = record(input.data) ? input.data.features : null;
  if (!Array.isArray(rows)) {
    throw new SpatialAnalysisError('INVALID_INPUT', 'Expected features');
  }
  return (index: number) => property(rows, index, field);
}

export function timeSource(input: GridInput, spec: GridTimeSpec) {
  if (
    !spec ||
    typeof spec.field !== 'string' ||
    !spec.field.length ||
    !['epoch-ms', 'epoch-s', 'iso8601'].includes(spec.format)
  ) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Expected time field and format', {
      path: 'time',
    });
  }
  const { field, format, invalidTimePolicy = 'skip' } = spec;
  if (invalidTimePolicy !== 'skip' && invalidTimePolicy !== 'error') {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Invalid time policy', {
      path: 'time.invalidTimePolicy',
    });
  }
  const read = valuesOf(input, spec);
  return (inputIndex: number) => {
    const value = parseTime(read(inputIndex), format);
    if (invalidTimePolicy === 'error' && !Number.isFinite(value)) {
      throw new SpatialAnalysisError('INVALID_TIME', 'Missing or invalid timestamp', {
        field,
        inputIndex,
      });
    }
    return value;
  };
}
