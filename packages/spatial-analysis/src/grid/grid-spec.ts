import { SpatialAnalysisError } from '../errors.js';
import type { GridBounds, GridCellIndex, GridSpec } from '../types.js';

export const WEB_MERCATOR = 'EPSG:3857';
const RADIUS = 6_378_137;
const RADIANS = Math.PI / 180;
const MAX_LATITUDE = Math.atan(Math.sinh(Math.PI)) / RADIANS;

export function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validOrigin(origin: unknown): origin is readonly [number, number] {
  return (
    Array.isArray(origin) &&
    origin.length === 2 &&
    finiteNumber(origin[0]) &&
    finiteNumber(origin[1])
  );
}

export function normalizeGrid(grid: GridSpec): Required<GridSpec> {
  if (!grid || typeof grid.crs !== 'string' || !grid.crs.trim()) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'A grid CRS is required', {
      path: 'grid.crs',
    });
  }
  if (!finiteNumber(grid.cellSize) || grid.cellSize <= 0) {
    throw new SpatialAnalysisError('INVALID_OPTIONS', 'Cell size must be positive and finite', {
      path: 'grid.cellSize',
    });
  }
  const origin = grid.origin === undefined ? [0, 0] : grid.origin;
  if (!validOrigin(origin)) {
    throw new SpatialAnalysisError(
      'INVALID_OPTIONS',
      'Grid origin must contain two finite numbers',
      { path: 'grid.origin' }
    );
  }
  return { crs: grid.crs, cellSize: grid.cellSize, origin: [origin[0] + 0, origin[1] + 0] };
}

export function normalizeExtent(extent: GridBounds | undefined): GridBounds | undefined {
  if (extent === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(extent) ||
    extent.length !== 4 ||
    !extent.every(finiteNumber) ||
    !(extent[0] < extent[2] && extent[1] < extent[3])
  ) {
    throw new SpatialAnalysisError(
      'INVALID_OPTIONS',
      'Extent must have finite, increasing bounds',
      { path: 'extent' }
    );
  }
  return extent;
}

export function supportsLonLat(lon: unknown, lat: unknown): boolean {
  return (
    finiteNumber(lon) &&
    finiteNumber(lat) &&
    lon >= -180 &&
    lon < 180 &&
    Math.abs(lat) <= MAX_LATITUDE
  );
}

export function mercatorX(lon: number): number {
  return RADIUS * (lon * RADIANS);
}

export function mercatorY(lat: number): number {
  return RADIUS * Math.asinh(Math.tan(lat * RADIANS));
}

export function projectLonLatToWebMercator(
  point: readonly [number, number]
): readonly [number, number] {
  const [lon, lat] = point;
  if (!supportsLonLat(lon, lat)) {
    throw new SpatialAnalysisError(
      'INVALID_POINT',
      'Coordinates are outside the Web Mercator longitude/latitude domain'
    );
  }
  return [mercatorX(lon), mercatorY(lat)];
}

function validInterval(index: number, min: number, max: number): boolean {
  return (
    Number.isSafeInteger(index) &&
    Number.isSafeInteger(index + 1) &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    min < max
  );
}

export function locateAxis(value: number, origin: number, size: number): number {
  const candidate = Math.floor((value - origin) / size);
  const min = origin + candidate * size;
  const max = origin + (candidate + 1) * size;
  if (!validInterval(candidate, min, max)) {
    return NaN;
  }
  if (value >= min && value < max) {
    return candidate + 0;
  }

  // Correct a rounded quotient using the same Float64 edges exposed by getGridCellBounds.
  const adjacent = value < min ? candidate - 1 : candidate + 1;
  const left = origin + adjacent * size;
  const right = origin + (adjacent + 1) * size;
  return validInterval(adjacent, left, right) && value >= left && value < right
    ? adjacent + 0
    : NaN;
}

export function locateGridCell(grid: GridSpec, point: readonly [number, number]): GridCellIndex {
  const { origin, cellSize } = normalizeGrid(grid);
  if (!finiteNumber(point?.[0]) || !finiteNumber(point?.[1])) {
    throw new SpatialAnalysisError('INVALID_POINT', 'Point coordinates must be finite numbers');
  }
  const ix = locateAxis(point[0], origin[0], cellSize);
  const iy = locateAxis(point[1], origin[1], cellSize);
  if (Number.isNaN(ix) || Number.isNaN(iy)) {
    throw new SpatialAnalysisError(
      'GRID_PRECISION',
      'Point cannot be assigned a representable cell'
    );
  }
  return { ix, iy };
}

export function cellBounds(grid: Required<GridSpec>, ix: number, iy: number): GridBounds {
  const [ox, oy] = grid.origin;
  const size = grid.cellSize;
  return [ox + ix * size, oy + iy * size, ox + (ix + 1) * size, oy + (iy + 1) * size];
}

export function getGridCellBounds(grid: GridSpec, cell: GridCellIndex): GridBounds {
  const normalized = normalizeGrid(grid);
  const { ix, iy } = cell;
  const bounds = cellBounds(normalized, ix, iy);
  if (!validInterval(ix, bounds[0], bounds[2]) || !validInterval(iy, bounds[1], bounds[3])) {
    throw new SpatialAnalysisError('GRID_PRECISION', 'Cell bounds cannot be represented');
  }
  return bounds;
}
