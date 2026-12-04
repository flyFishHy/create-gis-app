import { GISRuntimeError } from '@gis-kit/gis-core';
import type { JsonValue, LayerConfig, MapLocation } from '@gis-kit/gis-core';
import type { SectorDataInput, SectorFields, SectorGeometryOptions } from '@gis-kit/ol-extensions';

type SectorExtent = [number, number, number, number];
export type SectorSourceConfig =
  | { type: 'url'; url: string; extent?: SectorExtent }
  | { type: 'inline'; data: JsonValue; extent?: SectorExtent };

type SectorFieldsConfig = { id?: string; azimuth: string; frequency: string };
type SectorGeometryConfig = {
  radius?: number;
  ringGap?: number;
  maxRings?: 1 | 2 | 3;
  angles?: number[];
};

export type SectorLayerConfig = Omit<LayerConfig, 'type' | 'source' | 'options' | 'children'> & {
  readonly type: 'sector-webgl';
  readonly source: SectorSourceConfig;
  readonly options: {
    opacity?: number;
    fields: SectorFieldsConfig;
    geometry?: SectorGeometryConfig;
  };
  readonly children?: never;
};

export function invalidConfig(path: string, message: string, cause?: unknown): never {
  throw new GISRuntimeError({
    code: 'CONFIG_INVALID',
    stage: 'layer:normalize',
    message,
    detail: { path },
    cause,
  });
}

function objectAt(
  value: JsonValue | Readonly<Record<string, JsonValue>> | undefined,
  path: string
) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return invalidConfig(path, 'Expected an object.');
  }
  return value;
}

function allowKeys(
  value: Readonly<Record<string, JsonValue>>,
  path: string,
  keys: readonly string[]
) {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      invalidConfig(`${path}.${key}`, 'Unsupported Sector configuration property.');
    }
  }
}

function textAt(value: JsonValue | undefined, path: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    return invalidConfig(path, 'Expected a non-empty string.');
  }
  return value;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isExtent(value: JsonValue): value is SectorExtent {
  return Array.isArray(value) && value.length === 4 && value.every(finite);
}

function readLocation(value: JsonValue | undefined): MapLocation | undefined {
  if (value === undefined) {
    return undefined;
  }
  const path = 'layer.source.extent';
  if (!isExtent(value)) {
    return invalidConfig(path, 'Expected four finite WGS84 coordinates.');
  }
  const [west, south, east, north] = value;
  if (
    west < -180 ||
    east > 180 ||
    south < -85.051129 ||
    north > 85.051129 ||
    west >= east ||
    south >= north
  ) {
    return invalidConfig(path, 'Expected an increasing WGS84 extent inside Web Mercator bounds.');
  }
  return { extent: value, projection: 'EPSG:4326' };
}

function readSource(value: LayerConfig['source']): {
  data: SectorDataInput;
  location?: MapLocation;
} {
  const source = objectAt(value, 'layer.source');
  if (source.type === 'url') {
    allowKeys(source, 'layer.source', ['type', 'url', 'extent']);
    return { data: textAt(source.url, 'layer.source.url'), location: readLocation(source.extent) };
  }
  if (source.type !== 'inline') {
    return invalidConfig('layer.source.type', 'Expected url or inline.');
  }
  allowKeys(source, 'layer.source', ['type', 'data', 'extent']);
  const data = objectAt(source.data, 'layer.source.data');
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    return invalidConfig('layer.source.data', 'Expected a GeoJSON FeatureCollection.');
  }
  return {
    data: { type: 'FeatureCollection', features: data.features },
    location: readLocation(source.extent),
  };
}

function readFields(value: JsonValue | undefined): SectorFields {
  const fields = objectAt(value, 'layer.options.fields');
  allowKeys(fields, 'layer.options.fields', ['id', 'azimuth', 'frequency']);
  const id = fields.id === undefined ? undefined : textAt(fields.id, 'layer.options.fields.id');
  return {
    id,
    azimuth: textAt(fields.azimuth, 'layer.options.fields.azimuth'),
    frequency: textAt(fields.frequency, 'layer.options.fields.frequency'),
  };
}

function validAngle(value: unknown): value is number {
  return finite(value) && value <= 180 && Math.fround(value * (Math.PI / 360)) > 0;
}

function validateScale(radius: number, ringGap: number, maxRings: number): void {
  if (radius + (maxRings - 1) * ringGap > 100_000) {
    invalidConfig(
      'layer.options.geometry',
      'Maximum Sector radius including rings is 100000 meters.'
    );
  }
}

function readRadius(radius: JsonValue): number {
  if (!finite(radius) || !Number.isFinite(Math.fround(radius)) || Math.fround(radius) <= 0) {
    return invalidConfig(
      'layer.options.geometry.radius',
      'Expected a positive radius representable in Float32.'
    );
  }
  return radius;
}

function readRingGap(ringGap: JsonValue): number {
  if (!finite(ringGap) || ringGap < 0) {
    return invalidConfig('layer.options.geometry.ringGap', 'Expected a finite non-negative gap.');
  }
  return ringGap;
}

function readAngles(angles: JsonValue): number[] {
  if (
    !Array.isArray(angles) ||
    angles.length < 1 ||
    angles.length > 3 ||
    !angles.every(validAngle)
  ) {
    return invalidConfig(
      'layer.options.geometry.angles',
      'Expected 1 to 3 representable angles in (0, 180].'
    );
  }
  return angles;
}

function readGeometry(value: JsonValue | undefined): SectorGeometryOptions {
  const path = 'layer.options.geometry';
  const geometry = value === undefined ? {} : objectAt(value, path);
  allowKeys(geometry, path, ['radius', 'ringGap', 'maxRings', 'angles']);
  const { radius = 100, ringGap = 30, maxRings = 3, angles = [60] } = geometry;
  if (maxRings !== 1 && maxRings !== 2 && maxRings !== 3) {
    return invalidConfig(`${path}.maxRings`, 'Expected 1, 2, or 3.');
  }
  const meters = readRadius(radius);
  const gap = readRingGap(ringGap);
  validateScale(meters, gap, maxRings);
  return { radius: meters, ringGap: gap, maxRings, angles: readAngles(angles) };
}

export function readSectorConfig(config: LayerConfig) {
  const options = objectAt(config.options, 'layer.options');
  allowKeys(options, 'layer.options', ['opacity', 'fields', 'geometry']);
  const { opacity } = options;
  if (opacity !== undefined && (!finite(opacity) || opacity < 0 || opacity > 1)) {
    return invalidConfig('layer.options.opacity', 'Expected an opacity between 0 and 1.');
  }
  return {
    ...readSource(config.source),
    fields: readFields(options.fields),
    geometry: readGeometry(options.geometry),
    opacity,
  };
}
