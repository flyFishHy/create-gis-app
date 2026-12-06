import type { GridAggregateOptions, GridMetric, XYPoint } from '../src/index.js';

export const grid = { crs: 'fixture', cellSize: 100 };
export const points: readonly XYPoint[] = [
  { x: 10, y: 10, properties: { rsrp: -90, sinr: 10, traffic: 2 } },
  { x: 90, y: 90, properties: { rsrp: -110, sinr: 20, traffic: 3 } },
  { x: 50, y: 50, properties: { rsrp: null, sinr: 0, traffic: null } },
  { x: 100, y: 20, properties: { rsrp: -80, sinr: '12', traffic: 5 } },
  { x: -1, y: 0, properties: { rsrp: -100, sinr: 5, traffic: 0 } },
  { x: NaN, y: 0, properties: { rsrp: -70, sinr: 6, traffic: 1 } },
  { x: 30, y: 30, properties: { rsrp: '-85', traffic: -2 } },
];
export const metrics: readonly GridMetric[] = [
  { id: 'meanRsrp', field: 'rsrp', operation: 'avg' },
  { id: 'minRsrp', field: 'rsrp', operation: 'min' },
  { id: 'maxRsrp', field: 'rsrp', operation: 'max' },
  { id: 'validRsrp', field: 'rsrp', operation: 'count' },
  { id: 'meanSinr', field: 'sinr', operation: 'avg' },
  { id: 'totalTraffic', field: 'traffic', operation: 'sum' },
];

export function oracleGroups(points: readonly XYPoint[], options: GridAggregateOptions) {
  const groups = new Map<string, number[]>();
  const { cellSize, origin = [0, 0] } = options.grid;
  points.forEach(({ x, y }, index) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const area = options.extent;
    if (area && (x < area[0] || x >= area[2] || y < area[1] || y >= area[3])) return;
    const id = `${Math.floor((x - origin[0]) / cellSize)}:${Math.floor((y - origin[1]) / cellSize)}`;
    const rows = groups.get(id);
    if (rows) rows.push(index);
    else groups.set(id, [index]);
  });
  return groups;
}

export function oracleMetric(values: readonly unknown[], operation: GridMetric['operation']) {
  const valid = values.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value)
  );
  const missingCount = values.filter((value) => value == null).length;
  const sum = valid.reduce((total, value) => total + value, 0);
  const results = {
    count: valid.length,
    sum,
    avg: sum / valid.length,
    min: Math.min(...valid),
    max: Math.max(...valid),
  };
  return {
    value: valid.length || operation === 'count' ? results[operation] : null,
    validCount: valid.length,
    missingCount,
    invalidCount: values.length - valid.length - missingCount,
  };
}
