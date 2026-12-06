import type { GridAggregateOptions, PackedXYInput } from '@gis-kit/spatial-analysis';

export const gridSizes = [10_000, 100_000, 500_000];
export const gridDistributions = ['uniform', 'clustered', 'unique', 'wide-sparse'];
export const gridSeed = 42;
export const origin = [11900000, 4000000] as const;
const crs = 'EPSG:3857';
const radius = 6378137;
const rad = 180 / Math.PI;
const fields = ['rsrp', 'sinr', 'traffic'] as const;
export const metrics: GridAggregateOptions['metrics'] = [
  { id: 'meanRsrp', field: 'rsrp', operation: 'avg' },
  { id: 'meanSinr', field: 'sinr', operation: 'avg' },
  { id: 'totalTraffic', field: 'traffic', operation: 'sum' },
];

export function gridOptions(cellSize = 50, membership = false): GridAggregateOptions {
  return { grid: { crs, cellSize, origin }, metrics, membership: membership ? 'indices' : 'none' };
}

function lcg() {
  let value = gridSeed;
  return (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor((value / 2 ** 32) * limit);
  };
}

function tile(
  index: number,
  distribution: string,
  random: (max: number) => number
): readonly [number, number] {
  if (distribution === 'clustered') {
    const hotspot = index % 32;
    return [(hotspot % 8) * 60 - 240 + random(10), Math.floor(hotspot / 8) * 60 - 120 + random(10)];
  }
  if (distribution === 'unique' || distribution === 'wide-sparse') {
    const gap = distribution === 'unique' ? 1 : 109;
    return [((index % 1000) - 500) * gap, (Math.floor(index / 1000) - 250) * gap];
  }
  return [random(1000) - 500, random(1000) - 500];
}

export function rows(size: number, distribution: string, step = 50) {
  const random = lcg();
  return Array.from({ length: size }, (_, index) => {
    const [ix, iy] = tile(index, distribution, random);
    return {
      x: origin[0] + (ix + 0.5) * step,
      y: origin[1] + (iy + 0.5) * step,
      properties: {
        rsrp: observation(index, 0),
        sinr: observation(index, 1),
        traffic: observation(index, 2),
      },
    };
  });
}

function observation(row: number, field: number): number | string | null {
  const quality = (row + field * 11) % 100;
  if (quality < 5) return null;
  if (quality < 7) return 'invalid';
  const value = (row * (field + 7)) % 211;
  return field < 2 ? value - 105 : value;
}

export function geoJSON(points: ReturnType<typeof rows>) {
  return {
    type: 'FeatureCollection',
    features: points.map(({ x, y, properties }) => ({
      type: 'Feature',
      properties,
      geometry: {
        type: 'Point',
        coordinates: [(x / radius) * rad, Math.atan(Math.sinh(y / radius)) * rad],
      },
    })),
  };
}

export function packedXY(points: ReturnType<typeof rows>): PackedXYInput {
  const columns = fields.map((field) => {
    const values = new Float64Array(points.length);
    const validity = new Uint8Array(points.length);
    points.forEach(({ properties }, index) => {
      const value = properties[field];
      validity[index] = value === null ? 0 : typeof value === 'number' ? 1 : 2;
      if (typeof value === 'number') values[index] = value;
    });
    return [field, { values, validity }];
  });
  return {
    kind: 'packed-xy',
    crs,
    x: Float64Array.from(points, (row) => row.x),
    y: Float64Array.from(points, (row) => row.y),
    fields: Object.fromEntries(columns),
  };
}

export function fixtureURL(size: number, distribution: string, cellSize = 50): string {
  return './grid-data.geojson?size=' + size + '&distribution=' + distribution + '&step=' + cellSize;
}
