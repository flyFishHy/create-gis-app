import { SpatialAnalysisError } from '../errors.js';
import type { GridInput, PackedNumericColumn, PackedXYInput, Properties } from '../types.js';
import {
  finiteNumber,
  mercatorX,
  mercatorY,
  record,
  supportsLonLat,
  WEB_MERCATOR,
} from './grid-spec.js';

export const DEFAULT_LIMIT = 1_000_000;
export const UINT32_MAX = 0xffff_ffff;
export const INVALID_VALUE = Symbol('invalid numeric value');

export function limit(name: string, value: number = DEFAULT_LIMIT): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > UINT32_MAX) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Limit must be a positive Uint32 integer', {
      path: name,
    });
  }
  return value;
}

export interface InputReader {
  readonly length: number;
  x: number;
  y: number;
  read(index: number): boolean;
  value(field: string): unknown;
}

function geoFeatures(data: unknown, crs: string): readonly unknown[] {
  if (crs !== WEB_MERCATOR || (record(data) && data.crs != null)) {
    throw new SpatialAnalysisError(
      'UNSUPPORTED_CRS',
      'GeoJSON requires RFC 7946 coordinates and an EPSG:3857 grid'
    );
  }
  if (!record(data) || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new SpatialAnalysisError('INVALID_INPUT', 'Expected a GeoJSON FeatureCollection');
  }
  return data.features;
}

function requireCRS(input: { readonly crs: string }, crs: string): void {
  if (input.crs !== crs) {
    throw new SpatialAnalysisError('UNSUPPORTED_CRS', 'Planar input CRS must match the grid CRS');
  }
}

export function packedColumnValid(column: unknown, length: number): column is PackedNumericColumn {
  return (
    record(column) &&
    column.values instanceof Float64Array &&
    column.values.length === length &&
    (column.validity === undefined ||
      (column.validity instanceof Uint8Array && column.validity.length === length))
  );
}

function packedLength(input: PackedXYInput): number {
  if (
    !(input.x instanceof Float64Array) ||
    !(input.y instanceof Float64Array) ||
    input.x.length !== input.y.length ||
    !record(input.fields)
  ) {
    throw new SpatialAnalysisError(
      'INVALID_INPUT',
      'Packed input requires matching Float64 coordinates and a column record'
    );
  }
  return input.x.length;
}

export function validatePacked(input: PackedXYInput, scanMask: boolean): void {
  const length = packedLength(input);
  for (const [field, column] of Object.entries(input.fields)) {
    if (!packedColumnValid(column, length)) {
      throw new SpatialAnalysisError(
        'INVALID_INPUT',
        'Packed column must match input length and typed array types',
        { field }
      );
    }
    if (scanMask && column.validity?.some((value) => value > 2)) {
      throw new SpatialAnalysisError(
        'INVALID_INPUT',
        'Packed validity must contain only 0, 1 or 2',
        { field }
      );
    }
  }
}

export function validateInput(input: GridInput, crs: string, maxPoints: number): number {
  if (!input || typeof input !== 'object') {
    throw new SpatialAnalysisError('INVALID_INPUT', 'An input object is required');
  }
  let length: number;
  switch (input.kind) {
    case 'geojson':
      length = geoFeatures(input.data, crs).length;
      break;
    case 'xy':
      requireCRS(input, crs);
      if (!Array.isArray(input.points)) {
        throw new SpatialAnalysisError('INVALID_INPUT', 'Expected an XY points array');
      }
      length = input.points.length;
      break;
    case 'packed-xy':
      requireCRS(input, crs);
      length = packedLength(input);
      break;
    default:
      throw new SpatialAnalysisError('INVALID_INPUT', 'Unsupported input kind');
  }
  if (length > maxPoints) {
    throw new SpatialAnalysisError('LIMIT_EXCEEDED', 'Input exceeds maxPoints', {
      path: 'limits.maxPoints',
    });
  }
  return length;
}

function pointPosition(feature: Record<string, unknown>): unknown[] | undefined {
  const geometry = feature.geometry;
  if (
    feature.type === 'Feature' &&
    record(geometry) &&
    geometry.type === 'Point' &&
    Array.isArray(geometry.coordinates)
  ) {
    return geometry.coordinates;
  }
  return undefined;
}

function readXY(row: Record<string, unknown>, reader: InputReader): boolean {
  const { x: px, y: py } = row;
  if (!finiteNumber(px) || !finiteNumber(py)) {
    return false;
  }
  reader.x = px;
  reader.y = py;
  return true;
}

function readGeoPoint(row: Record<string, unknown>, reader: InputReader): boolean {
  const position = pointPosition(row);
  if (!position) {
    return false;
  }
  const [lon, lat] = position;
  if (!finiteNumber(lon) || !finiteNumber(lat) || !supportsLonLat(lon, lat)) {
    return false;
  }
  reader.x = mercatorX(lon);
  reader.y = mercatorY(lat);
  return true;
}

function objectReader(rows: readonly unknown[], readPoint: typeof readXY): InputReader {
  let properties: Properties | undefined;
  return {
    length: rows.length,
    x: 0,
    y: 0,
    read(index) {
      if (!Object.hasOwn(rows, index)) {
        return false;
      }
      const row = rows[index];
      if (!record(row) || !readPoint(row, this)) {
        return false;
      }
      const candidate = Object.hasOwn(row, 'properties') ? row.properties : undefined;
      properties = record(candidate) ? candidate : undefined;
      return true;
    },
    value(field) {
      return properties && Object.hasOwn(properties, field) ? properties[field] : undefined;
    },
  };
}

export function packedValue(column: PackedNumericColumn | undefined, row: number): unknown {
  if (!column) {
    return undefined;
  }
  const status = column.validity?.[row];
  if (status === 0) {
    return undefined;
  }
  if (status === 2) {
    return INVALID_VALUE;
  }
  const value = column.values[row];
  return status === undefined && Number.isNaN(value) ? undefined : value;
}

export function createInputReader(input: GridInput, crs: string, maxPoints: number): InputReader {
  const length = validateInput(input, crs, maxPoints);
  if (input.kind === 'geojson') {
    return objectReader(geoFeatures(input.data, crs), readGeoPoint);
  }
  if (input.kind === 'xy') {
    return objectReader(input.points, readXY);
  }

  validatePacked(input, true);
  const fields = new Map(Object.entries(input.fields));
  let row = 0;
  return {
    length,
    x: 0,
    y: 0,
    read(index) {
      row = index;
      this.x = input.x[index];
      this.y = input.y[index];
      return Number.isFinite(this.x) && Number.isFinite(this.y);
    },
    value(field) {
      return packedValue(fields.get(field), row);
    },
  };
}
