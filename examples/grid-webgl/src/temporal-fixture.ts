import type { TemporalGridOptions, PackedXYInput } from '@gis-kit/spatial-analysis';
export const hour = 3600000;
export const epoch = Date.UTC(2026, 10, 18, 15);
export const config: TemporalGridOptions = {
  grid: { crs: 'EPSG:3857', cellSize: 100 },
  metrics: [
    { id: 'meanRsrp', field: 'rsrpDbm', operation: 'avg' },
    { id: 'minRsrp', field: 'rsrpDbm', operation: 'min' },
    { id: 'meanSinr', field: 'sinrDb', operation: 'avg' },
    { id: 'meanDownlinkMbps', field: 'downlinkMbps', operation: 'avg' },
  ],
  membership: 'indices',
  time: { field: 'measuredAt', format: 'epoch-ms' },
};

function random(seed: number) {
  let state = seed;
  return (bound: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * bound) / 4294967296);
  };
}
export function generate(n: number, time: string, space: string): PackedXYInput {
  const clock = random(42),
    location = random(179);
  const x = new Float64Array(n),
    y = new Float64Array(n);
  const measuredAt = new Float64Array(n),
    rsrpDbm = new Float64Array(n),
    sinrDb = new Float64Array(n),
    downlinkMbps = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let cell = i;
    if (space === 'clustered') cell = (i % 32) * 10000 + location(100);
    if (space === 'uniform') cell = location(500000);
    x[i] = i % 997 === 0 ? NaN : -11737000 + (cell % 1000) * 100 + 50;
    y[i] = 4803000 + Math.floor(cell / 1000) * 100 + 50;
    measuredAt[i] = sampleTime(time, i, clock);
    rsrpDbm[i] = -125 + (i % 60);
    sinrDb[i] = (i % 32) - 6;
    downlinkMbps[i] = i % 17 === 0 ? NaN : i % 200;
  }
  return {
    kind: 'packed-xy',
    crs: config.grid.crs,
    x,
    y,
    fields: {
      measuredAt: { values: measuredAt },
      rsrpDbm: { values: rsrpDbm },
      sinrDb: { values: sinrDb },
      downlinkMbps: { values: downlinkMbps },
    },
  };
}
export function geographic(source: PackedXYInput) {
  const { x, y, fields } = source;
  return {
    type: 'FeatureCollection',
    features: Array.from(x, (xx, i) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [
          (xx * 180) / (Math.PI * 6378137),
          (Math.atan(Math.sinh(y[i] / 6378137)) * 180) / Math.PI,
        ],
      },
      properties: {
        measuredAt: Number.isNaN(fields.measuredAt.values[i]) ? null : fields.measuredAt.values[i],
        rsrpDbm: fields.rsrpDbm.values[i],
        sinrDb: fields.sinrDb.values[i],
        downlinkMbps: Number.isNaN(fields.downlinkMbps.values[i])
          ? null
          : fields.downlinkMbps.values[i],
      },
    })),
  };
}
function sampleTime(time: string, i: number, clock: (limit: number) => number) {
  const value = epoch + clock(time === 'skewed' && i % 5 ? hour : 24 * hour);
  if (i % 991 === 0 || time === 'missing') return NaN;
  return i % 983 === 0 ? 0.5 : value;
}
