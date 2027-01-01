import { configError, isPlainObject } from './json.js';

type ConfigObject = Record<string, unknown>;

function closed(value: unknown, path: string, keys: readonly string[]): ConfigObject {
  if (!isPlainObject(value)) {
    throw configError('Expected a configuration object.', path);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      throw configError('Unknown playback property.', `${path}.${key}`);
    }
  }
  return value;
}

function timestamp(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > 8640000000000000) {
    throw configError('Expected an integer Unix timestamp in milliseconds.', path);
  }
  return value;
}

export function validateTimeConfig(value: unknown): void {
  const time = closed(value, 'time', ['range', 'currentTime', 'speed', 'loop', 'autoPlay']);
  if (time.range !== undefined) {
    const range = closed(time.range, 'time.range', ['start', 'end']);
    const start = timestamp(range.start, 'time.range.start');
    const end = timestamp(range.end, 'time.range.end');
    if (end < start || !Number.isSafeInteger(end - start)) {
      throw configError('Expected an ordered range with a safe duration.', 'time.range.end');
    }
  }
  if (time.currentTime !== undefined) {
    timestamp(time.currentTime, 'time.currentTime');
  }
  if (
    time.speed !== undefined &&
    (typeof time.speed !== 'number' || !Number.isFinite(time.speed) || time.speed <= 0)
  ) {
    throw configError('Playback speed must be finite and positive.', 'time.speed');
  }
  for (const key of ['loop', 'autoPlay']) {
    if (time[key] !== undefined && typeof time[key] !== 'boolean') {
      throw configError('Expected a boolean.', `time.${key}`);
    }
  }
}

function name(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value || value.trim() !== value) {
    throw configError('Expected a non-empty name without surrounding whitespace.', path);
  }
  return value;
}

function reference(value: unknown, path: string, declarations?: ConfigObject): string {
  const source = closed(value, path, ['type', 'key']);
  if (source.type !== 'ref') {
    throw configError('Expected a named data reference.', `${path}.type`);
  }
  const key = name(source.key, `${path}.key`);
  if (key.startsWith('layer:')) {
    throw configError('Cannot reference a private layer data source.', `${path}.key`);
  }
  // Only initial configuration has a dictionary. Dynamic layers resolve at creation.
  if (declarations) {
    const entry = declarations[key];
    if (!Object.hasOwn(declarations, key) || !isPlainObject(entry) || entry.format === 'text') {
      throw configError('Expected a declared JSON data source.', `${path}.key`);
    }
  }
  return key;
}

function validateSpatialSource(
  source: unknown,
  path: string,
  rows: string,
  declarations?: ConfigObject
): void {
  if (!isPlainObject(source)) {
    throw configError('Expected a GeoJSON source.', path);
  }
  if (source.type === 'ref') {
    if (reference(source, path, declarations) === rows) {
      throw configError('Spatial data and playback rows must use distinct sources.', `${path}.key`);
    }
  } else if (source.type === 'inline') {
    if (source.data === undefined) {
      throw configError('Inline data source requires data.', `${path}.data`);
    }
  } else if (source.type === 'url') {
    if (typeof source.url !== 'string' || !source.url.trim()) {
      throw configError('Expected a non-empty URL.', `${path}.url`);
    }
  } else {
    throw configError('Expected an inline, URL or ref source.', `${path}.type`);
  }
}

function joinFields(value: unknown, path: string, synthetic: boolean) {
  if (typeof value === 'string' || synthetic) {
    const field = name(value, path);
    return { featureField: field, recordField: field };
  }
  const join = closed(value, path, ['featureField', 'recordField']);
  return {
    featureField: name(join.featureField, `${path}.featureField`),
    recordField: name(join.recordField, `${path}.recordField`),
  };
}

function claim(used: Set<string>, value: unknown, path: string): string {
  const field = name(value, path);
  if (used.has(field)) {
    throw configError('Duplicate, reserved or conflicting field.', path);
  }
  used.add(field);
  return field;
}

function positionFields(axis: ConfigObject, path: string, used: Set<string>): void {
  const position = axis.position;
  if (position === undefined) {
    for (const key of ['positionProjection', 'interpolation']) {
      if (axis[key] !== undefined) {
        throw configError('This option requires position.', `${path}.${key}`);
      }
    }
  } else if (typeof position === 'string') {
    claim(used, position, `${path}.position`);
  } else {
    const pair = closed(position, `${path}.position`, ['x', 'y']);
    claim(used, pair.x, `${path}.position.x`);
    claim(used, pair.y, `${path}.position.y`);
  }
}

function fieldList(
  value: unknown,
  path: string,
  reserved: Set<string>,
  allowed?: Set<string>
): Set<string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw configError('Expected an array of fields.', path);
  }
  const fields = new Set<string>();
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    const field = claim(fields, entry, itemPath);
    if (reserved.has(field)) {
      throw configError('Reserved or conflicting attribute.', itemPath);
    }
    if (allowed && !allowed.has(field)) {
      throw configError('Linear fields must be included in fields.', itemPath);
    }
  });
  return fields;
}

function validateChannels(axis: ConfigObject, path: string, synthetic: boolean): void {
  const join = joinFields(axis.joinField, `${path}.joinField`, synthetic);
  const used = new Set([join.recordField]);
  claim(used, axis.timeField, `${path}.timeField`);
  positionFields(axis, path, used);
  const reserved = new Set([
    ...used,
    join.featureField,
    'geometry',
    '__proto__',
    'constructor',
    'prototype',
    'gisToolId',
  ]);
  const fields = fieldList(axis.fields, `${path}.fields`, reserved);
  if (axis.position === undefined && fields?.size === 0) {
    throw configError('An attribute layer needs at least one field.', `${path}.fields`);
  }
  fieldList(axis.linearFields, `${path}.linearFields`, reserved, fields);
}

const choices = {
  timeFormat: ['epoch-ms', 'epoch-s', 'iso8601'],
  positionProjection: ['EPSG:4326', 'EPSG:3857'],
  interpolation: ['linear', 'previous'],
  sampling: ['previous', 'nearest', 'exact'],
};
const axisKeys = [
  'source',
  'joinField',
  'timeField',
  'position',
  'fields',
  'linearFields',
  'maxGapMs',
  ...Object.keys(choices),
];

export function validateLayerTimeAxis(
  layer: ConfigObject,
  layerPath: string,
  declarations?: ConfigObject
): void {
  const path = `${layerPath}.timeAxis`;
  if (layer.type !== 'geojson') {
    throw configError('Only GeoJSON layers support playback.', path);
  }
  const axis = closed(layer.timeAxis, path, axisKeys);
  const rows = reference(axis.source, `${path}.source`, declarations);
  if (layer.source !== undefined || axis.position === undefined) {
    validateSpatialSource(layer.source, `${layerPath}.source`, rows, declarations);
  }
  validateChannels(axis, path, layer.source === undefined);
  for (const [key, values] of Object.entries(choices)) {
    const option = axis[key];
    if (option !== undefined && (typeof option !== 'string' || !values.includes(option))) {
      throw configError('Unsupported playback option.', `${path}.${key}`);
    }
  }
  const gap = axis.maxGapMs;
  if (gap !== undefined && (typeof gap !== 'number' || !Number.isSafeInteger(gap) || gap <= 0)) {
    throw configError('Expected a positive safe integer in milliseconds.', `${path}.maxGapMs`);
  }
}
