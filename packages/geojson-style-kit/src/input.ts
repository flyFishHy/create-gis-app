import type { GeoJSONFeature, GeoJSONStyleErrorCode } from './types.js';

export class GeoJSONStyleError extends Error {
  constructor(
    readonly code: GeoJSONStyleErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'GeoJSONStyleError';
  }
}

export function invalidOptions(message: string): never {
  throw new GeoJSONStyleError('INVALID_OPTIONS', message);
}

export function isRecord<T>(value: T): value is T & Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function dictionary<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function isFeature(value: unknown): value is GeoJSONFeature {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'type') &&
    value.type === 'Feature' &&
    Object.hasOwn(value, 'geometry') &&
    Object.hasOwn(value, 'properties') &&
    (value.properties === null || isRecord(value.properties))
  );
}

export function readFeatures(input: unknown): readonly GeoJSONFeature[] {
  if (!isRecord(input) || !Object.hasOwn(input, 'type') || typeof input.type !== 'string') {
    throw new GeoJSONStyleError('INVALID_GEOJSON', 'Expected a GeoJSON object with a type.');
  }
  if (input.type === 'Feature') {
    if (isFeature(input)) return [input];
    throw new GeoJSONStyleError('INVALID_GEOJSON', 'Invalid Feature.');
  }
  if (input.type !== 'FeatureCollection') {
    throw new GeoJSONStyleError('UNSUPPORTED_INPUT', 'Expected Feature or FeatureCollection.');
  }
  if (!Object.hasOwn(input, 'features') || !Array.isArray(input.features)) {
    throw new GeoJSONStyleError('INVALID_GEOJSON', 'Expected a features array.');
  }
  for (let index = 0; index < input.features.length; index++) {
    if (!Object.hasOwn(input.features, index) || !isFeature(input.features[index])) {
      throw new GeoJSONStyleError('INVALID_GEOJSON', 'Invalid Feature at index ' + index + '.');
    }
  }
  return input.features;
}
