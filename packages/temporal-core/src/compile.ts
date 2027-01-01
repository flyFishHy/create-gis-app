import { parseTime } from './time.js';
import { TemporalError } from './types.js';
import type {
  Channel,
  CompiledSeries,
  EntityId,
  EntitySeries,
  Scalar,
  SeriesSpec,
  XY,
} from './types.js';

type Row = Record<string, unknown>;
type Samples<Value> = [time: number, value: Value][];
interface Pending {
  position: Samples<XY | null>;
  attributes: Map<string, Samples<Scalar>>;
}

function read(row: Row, key: string): unknown {
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

function checkRow(value: unknown, index: number): asserts value is Row {
  if (
    value === null ||
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TemporalError('invalid-row', undefined, index);
  }
}

function entityId(row: Row, field: string, index: number): EntityId {
  const value = read(row, field);
  if (
    (typeof value === 'string' && value.trim()) ||
    (typeof value === 'number' && Number.isSafeInteger(value))
  ) {
    return value;
  }
  throw new TemporalError('invalid-id', field, index);
}

function coordinate(value: unknown, limit: number, key: string, index: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new TemporalError('invalid-coordinate', key, index);
  }
  return value;
}

function readPosition(row: Row, spec: SeriesSpec, index: number): XY | null | undefined {
  const key = spec.position;
  if (key === undefined) {
    return undefined;
  }
  const projected = spec.positionProjection === 'EPSG:3857';
  const maxX = projected ? 20037508.343 : 180;
  const maxY = projected ? 20037508.343 : 90;
  if (typeof key === 'string') {
    if (!Object.hasOwn(row, key)) {
      return undefined;
    }
    const value = row[key];
    if (value === null) {
      return null;
    }
    if (!Array.isArray(value) || value.length !== 2) {
      throw new TemporalError('invalid-position', key, index);
    }
    return Object.freeze([
      coordinate(value[0], maxX, key, index),
      coordinate(value[1], maxY, key, index),
    ]);
  }
  if (!Object.hasOwn(row, key.x) && !Object.hasOwn(row, key.y)) {
    return undefined;
  }
  const east = read(row, key.x);
  const north = read(row, key.y);
  if (east === null && north === null) {
    return null;
  }
  return Object.freeze([
    coordinate(east, maxX, key.x, index),
    coordinate(north, maxY, key.y, index),
  ]);
}

function outputFields(rows: readonly unknown[], spec: SeriesSpec): Set<string> {
  const blocked = new Set([
    spec.recordField,
    spec.timeField,
    'geometry',
    '__proto__',
    'constructor',
    'prototype',
    'gisToolId',
  ]);
  if (typeof spec.position === 'string') {
    blocked.add(spec.position);
  } else if (spec.position) {
    blocked.add(spec.position.x);
    blocked.add(spec.position.y);
  }
  const selected = new Set(spec.fields);
  for (const key of selected) {
    if (blocked.has(key)) {
      throw new TemporalError('reserved-field', key);
    }
  }
  if (spec.fields === undefined) {
    rows.forEach((row, index) => {
      checkRow(row, index);
      for (const key of Object.keys(row)) {
        const value = row[key];
        if (!blocked.has(key) && ['number', 'string', 'boolean'].includes(typeof value)) {
          selected.add(key);
        }
      }
    });
  }
  return selected;
}

function readScalar(
  value: unknown,
  field: string,
  index: number,
  numeric: boolean,
  explicit: boolean
): Scalar | undefined {
  if (value === null || (typeof value === 'number' && Number.isFinite(value))) {
    return value;
  }
  if (!numeric && (typeof value === 'string' || typeof value === 'boolean')) {
    return value;
  }
  // A nested payload is not an update to an inferred scalar channel.
  if (!explicit && !numeric && typeof value === 'object') {
    return undefined;
  }
  throw new TemporalError(numeric ? 'invalid-linear-value' : 'invalid-scalar', field, index);
}

function append<Value>(
  channels: Map<string, Samples<Value>>,
  key: string,
  time: number,
  value: Value
) {
  const samples = channels.get(key);
  if (samples) {
    samples.push([time, value]);
  } else {
    channels.set(key, [[time, value]]);
  }
}

// Samples enter each channel in input order. Stable sorting preserves last-write wins.
function pack<Value>(samples: Samples<Value>): Channel<Value> {
  samples.sort((left, right) => left[0] - right[0]);
  const times: number[] = [];
  const values: Value[] = [];
  for (const [time, value] of samples) {
    if (times.at(-1) !== time) {
      times.push(time);
    }
    values[times.length - 1] = value;
  }
  return { times: Float64Array.from(times), values: Object.freeze(values) };
}

function finish(pending: Map<EntityId, Pending>, spec: SeriesSpec) {
  const entities = new Map<EntityId, EntitySeries>();
  let duplicateOverrides = 0;
  for (const [id, entry] of pending) {
    const attributes = new Map<string, Channel<Scalar>>();
    for (const [key, samples] of entry.attributes) {
      const channel = pack(samples);
      duplicateOverrides += samples.length - channel.times.length;
      attributes.set(key, channel);
    }
    const position = entry.position.length ? pack(entry.position) : undefined;
    duplicateOverrides += entry.position.length - (position?.times.length ?? 0);
    entities.set(id, {
      attributes,
      ...(spec.position === undefined
        ? {}
        : { positionProjection: spec.positionProjection ?? 'EPSG:4326' }),
      ...(position ? { position } : {}),
    });
  }
  return { entities, duplicateOverrides };
}

function checkCoverage(spec: SeriesSpec, missing: Set<string>, hasPosition: boolean): void {
  if (spec.position && !hasPosition) {
    const key = typeof spec.position === 'string' ? spec.position : spec.position.x;
    throw new TemporalError('missing-position', key);
  }
  if (missing.size) {
    throw new TemporalError('missing-field', missing.values().next().value);
  }
}

export function compileSeries(rows: unknown, spec: SeriesSpec): CompiledSeries {
  if (!Array.isArray(rows)) {
    throw new TemporalError('expected-table');
  }
  const fields = outputFields(rows, spec);
  const numeric = new Set(spec.linearFields);
  const missing = new Set([...fields, ...numeric]);
  if (rows.length && !spec.position && !fields.size) {
    throw new TemporalError('missing-attributes');
  }
  const pending = new Map<EntityId, Pending>();
  let start = Infinity;
  let end = -Infinity;
  let hasPosition = false;
  let skippedRows = 0;
  for (let index = 0; index < rows.length; index++) {
    const row: unknown = rows[index];
    checkRow(row, index);
    const id = entityId(row, spec.recordField, index);
    const time = parseTime(read(row, spec.timeField), spec.timeFormat, spec.timeField, index);
    const position = readPosition(row, spec, index);
    const entity: Pending = pending.get(id) ?? {
      position: [],
      attributes: new Map<string, Samples<Scalar>>(),
    };
    let changed = false;
    if (position !== undefined) {
      entity.position.push([time, position]);
      hasPosition ||= position !== null;
      changed = true;
    }
    for (const field of Object.keys(row)) {
      if (!fields.has(field)) {
        continue;
      }
      const value = readScalar(
        row[field],
        field,
        index,
        numeric.has(field),
        spec.fields !== undefined
      );
      if (value === undefined) {
        continue;
      }
      append(entity.attributes, field, time, value);
      missing.delete(field);
      changed = true;
    }
    if (!changed) {
      skippedRows++;
      continue;
    }
    pending.set(id, entity);
    start = Math.min(start, time);
    end = Math.max(end, time);
  }
  if (rows.length) {
    checkCoverage(spec, missing, hasPosition);
  }
  const { entities, duplicateOverrides } = finish(pending, spec);
  return {
    entities,
    fields: Object.freeze([...fields]),
    extent: start <= end ? { start, end } : null,
    diagnostics: { inputRows: rows.length, skippedRows, duplicateOverrides },
  };
}
