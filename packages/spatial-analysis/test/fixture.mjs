export const seed = 42;
export const sizes = [10_000, 100_000, 500_000];
export const distributions = ['uniform', 'clustered', 'unique'];
export const grid = { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] };
export const fields = ['rsrp', 'sinr', 'traffic', 'load'];
const sixMetrics = [
  { id: 'meanRsrp', field: 'rsrp', operation: 'avg' },
  { id: 'minRsrp', field: 'rsrp', operation: 'min' },
  { id: 'maxRsrp', field: 'rsrp', operation: 'max' },
  { id: 'meanSinr', field: 'sinr', operation: 'avg' },
  { id: 'totalTraffic', field: 'traffic', operation: 'sum' },
  { id: 'validLoad', field: 'load', operation: 'count' },
];

export function options(metricCount, membership = 'none') {
  return { grid, metrics: sixMetrics.slice(0, metricCount), membership };
}

function randomSource() {
  let state = seed;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * bound);
  };
}

function locate(index, distribution, random) {
  if (distribution === 'unique') {
    return [(index % 1000) - 500, Math.floor(index / 1000) - 250];
  }
  if (distribution === 'clustered') {
    const hotspot = index % 32;
    return [(hotspot % 8) * 60 - 240 + random(10), Math.floor(hotspot / 8) * 60 - 120 + random(10)];
  }
  return [random(1000) - 500, random(1000) - 500];
}

function sample(index, field) {
  const quality = (index + field * 11) % 100;
  if (quality < 5) return null;
  if (quality < 7) return 'invalid';
  const value = (index * (field + 7)) % 211;
  return field < 2 ? value - 105 : value;
}

export function fixture(size, distribution, geographic = false) {
  const random = randomSource();
  const degreesPerMeter = 180 / (Math.PI * 6_378_137);
  const cells = new Set();
  const rows = Array.from({ length: size }, (_, index) => {
    const [ix, iy] = locate(index, distribution, random);
    cells.add(ix * 1000 + iy);
    const x = ix * 100 + 25;
    const y = iy * 100 + 25;
    const properties = {
      rsrp: sample(index, 0),
      sinr: sample(index, 1),
      traffic: sample(index, 2),
      load: sample(index, 3),
    };
    if (!geographic) return { x, y, properties };
    const coordinates = [
      x * degreesPerMeter,
      (Math.atan(Math.sinh(y / 6_378_137)) * 180) / Math.PI,
    ];
    return { type: 'Feature', geometry: { type: 'Point', coordinates }, properties };
  });
  const input = geographic
    ? { kind: 'geojson', data: { type: 'FeatureCollection', features: rows } }
    : { kind: 'xy', crs: grid.crs, points: rows };
  return { input, cellCount: cells.size };
}

export function packFixture(input, project) {
  const features = input.data.features;
  const x = new Float64Array(features.length);
  const y = new Float64Array(features.length);
  const columns = Object.fromEntries(
    fields.map((field) => [
      field,
      {
        values: new Float64Array(features.length),
        validity: new Uint8Array(features.length),
      },
    ])
  );
  for (let row = 0; row < features.length; row++) {
    const { geometry, properties } = features[row];
    const [px, py] = project(geometry.coordinates);
    x[row] = px;
    y[row] = py;
    for (const field of fields) {
      const value = properties[field];
      const column = columns[field];
      column.validity[row] = value === null ? 0 : Number.isFinite(value) ? 1 : 2;
      if (typeof value === 'number') column.values[row] = value;
    }
  }
  return { kind: 'packed-xy', crs: grid.crs, x, y, fields: columns };
}
