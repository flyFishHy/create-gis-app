import { GISRuntimeError } from '@gis-kit/gis-core';
import type { JsonValue, LayerConfig } from '@gis-kit/gis-core';
import type {
  GridAggregateOptions,
  GridMetric,
  GridOperation,
  GridSpec,
} from '@gis-kit/spatial-analysis';
import type { GridWorkerInput } from '@gis-kit/spatial-analysis/worker';

const crs = 'EPSG:3857';
const base = 'layer.options';
const reserved = new Set(['pointCount', '__proto__', 'constructor', 'prototype']);
const operations = new Set(['count', 'sum', 'avg', 'min', 'max']);

export type GridSourceConfig =
  | { readonly type: 'url'; readonly url: string }
  | { readonly type: 'inline'; readonly data: JsonValue };

type GridJSONOptions = Omit<GridAggregateOptions, 'grid' | 'metrics' | 'extent'> & {
  readonly grid: Omit<GridSpec, 'crs' | 'origin'> & {
    readonly crs: 'EPSG:3857';
    readonly origin?: [number, number];
  };
  readonly metrics?: Pick<GridMetric, keyof GridMetric>[];
  readonly extent?: [number, number, number, number];
  readonly opacity?: number;
};

export interface GridLayerConfig extends LayerConfig {
  readonly type: 'grid-webgl';
  readonly source: GridSourceConfig;
  readonly options: GridJSONOptions;
  readonly children?: never;
}

export function invalidGridConfig(path: string, message: string, cause?: unknown): never {
  throw new GISRuntimeError({
    code: 'CONFIG_INVALID',
    stage: 'layer:normalize',
    message,
    detail: { path },
    cause,
  });
}

export function gridObject(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    invalidGridConfig(path, 'Expected a JSON object.');
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function allowGridKeys(
  value: Record<string, unknown>,
  path: string,
  allowed: readonly string[]
) {
  const unexpected = Object.keys(value).find((key) => !allowed.includes(key));
  if (unexpected) {
    invalidGridConfig(path + '.' + unexpected, 'Unsupported grid option.');
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function label(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    invalidGridConfig(path, 'Expected a non-empty string.');
  }
  return value;
}

function url(raw: unknown): string {
  const path = 'layer.source.url';
  const text = label(raw, path);
  let parsed: URL;
  try {
    parsed = new URL(
      text,
      typeof document === 'undefined' ? 'https://grid.local/' : document.baseURI
    );
  } catch {
    invalidGridConfig(path, 'Expected a valid HTTP(S) URL or relative path.');
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username ||
    parsed.password
  ) {
    invalidGridConfig(path, 'Grid URLs must use HTTP(S) without embedded credentials.');
  }
  return text;
}

function readSource(input: LayerConfig['source']): GridWorkerInput {
  const path = 'layer.source';
  const source = gridObject(input, path);
  if (source.type === 'url') {
    allowGridKeys(source, path, ['type', 'url']);
    return { kind: 'geojson-url', url: url(source.url) };
  }
  if (source.type !== 'inline') {
    invalidGridConfig(path + '.type', 'Expected url or inline.');
  }
  allowGridKeys(source, path, ['type', 'data']);
  const data = gridObject(source.data, path + '.data');
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || data.crs != null) {
    invalidGridConfig(path + '.data', 'Expected an RFC 7946 GeoJSON FeatureCollection.');
  }
  return { kind: 'geojson', data };
}

function tuple(value: unknown, length: number, path: string): number[] {
  if (!Array.isArray(value) || value.length !== length) {
    invalidGridConfig(path, 'Unexpected coordinate length.');
  }
  const numbers: unknown[] = Array.from(value);
  if (!numbers.every(finite)) {
    invalidGridConfig(path, 'Coordinates must be finite numbers.');
  }
  return numbers;
}

function readGrid(input: unknown): GridAggregateOptions['grid'] {
  const path = base + '.grid';
  const grid = gridObject(input, path);
  allowGridKeys(grid, path, ['crs', 'cellSize', 'origin']);
  if (grid.crs !== crs) {
    invalidGridConfig(path + '.crs', 'Grid rendering requires EPSG:3857.');
  }
  if (!finite(grid.cellSize) || grid.cellSize <= 0) {
    invalidGridConfig(path + '.cellSize', 'Cell size must be positive.');
  }
  const origin = grid.origin === undefined ? [0, 0] : tuple(grid.origin, 2, path + '.origin');
  return { crs, cellSize: grid.cellSize, origin: [origin[0], origin[1]] };
}

function extent(input: unknown): GridAggregateOptions['extent'] {
  if (input === undefined) {
    return undefined;
  }
  const path = base + '.extent';
  const [west, south, east, north] = tuple(input, 4, path);
  if (west >= east || south >= north) {
    invalidGridConfig(path, 'Grid extent must have increasing bounds.');
  }
  return [west, south, east, north];
}

function operation(value: unknown): value is GridOperation {
  return typeof value === 'string' && operations.has(value);
}

function metric(value: unknown, index: number, ids: Set<string>): GridMetric {
  const path = base + '.metrics[' + index + ']';
  const item = gridObject(value, path);
  allowGridKeys(item, path, ['id', 'field', 'operation']);
  const id = label(item.id, path + '.id');
  if (reserved.has(id) || ids.has(id)) {
    invalidGridConfig(path + '.id', 'Invalid or duplicate grid metric ID.');
  }
  ids.add(id);
  if (!operation(item.operation)) {
    invalidGridConfig(path + '.operation', 'Unknown grid aggregation operation.');
  }
  return { id, operation: item.operation, field: label(item.field, path + '.field') };
}

function readMetrics(input: unknown): readonly GridMetric[] {
  if (input === undefined) {
    return [];
  }
  if (!Array.isArray(input) || input.length > 16) {
    invalidGridConfig(base + '.metrics', 'Expected at most 16 grid metrics.');
  }
  const ids = new Set<string>();
  return Array.from(input, (item, index) => metric(item, index, ids));
}

function positiveInteger(value: unknown, path: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!finite(value) || !Number.isSafeInteger(value) || value <= 0 || value > 0xffff_ffff) {
    invalidGridConfig(path, 'Expected a positive 32-bit unsigned integer.');
  }
  return value;
}

function readLimits(value: unknown): GridAggregateOptions['limits'] {
  if (value === undefined) {
    return undefined;
  }
  const path = base + '.limits';
  const limits = gridObject(value, path);
  allowGridKeys(limits, path, ['maxPoints', 'maxCells']);
  return {
    maxPoints: positiveInteger(limits.maxPoints, path + '.maxPoints'),
    maxCells: positiveInteger(limits.maxCells, path + '.maxCells'),
  };
}

function readModes(
  config: Record<string, unknown>
): Pick<GridAggregateOptions, 'invalidPointPolicy' | 'membership'> {
  const { invalidPointPolicy = 'skip', membership = 'none' } = config;
  if (invalidPointPolicy !== 'skip' && invalidPointPolicy !== 'error') {
    invalidGridConfig(base + '.invalidPointPolicy', 'Expected skip or error.');
  }
  if (membership !== 'none' && membership !== 'indices') {
    invalidGridConfig(base + '.membership', 'Expected none or indices.');
  }
  return { invalidPointPolicy, membership };
}

function readCommonOptions(value: unknown): LayerConfig['options'] {
  if (value === undefined) {
    return undefined;
  }
  if (!finite(value) || value < 0 || value > 1) {
    invalidGridConfig(base + '.opacity', 'Expected opacity from 0 to 1.');
  }
  return { opacity: value };
}

export function readGridConfig(config: LayerConfig) {
  if (config.children !== undefined) {
    invalidGridConfig('layer.children', 'Grid layers cannot be layer groups.');
  }
  const values = gridObject(config.options, base);
  allowGridKeys(values, base, [
    'opacity',
    'grid',
    'metrics',
    'extent',
    'limits',
    'invalidPointPolicy',
    'membership',
  ]);
  const settings: GridAggregateOptions = {
    grid: readGrid(values.grid),
    metrics: readMetrics(values.metrics),
    extent: extent(values.extent),
    limits: readLimits(values.limits),
    ...readModes(values),
  };
  return {
    input: readSource(config.source),
    settings,
    commonOptions: readCommonOptions(values.opacity),
  };
}
