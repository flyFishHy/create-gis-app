// @vitest-environment node
import { expect, it } from 'vitest';
import { compileGridPlan } from '../src/grid/metric-plan.js';
import { scanPoints } from '../src/grid/scan.js';
import { grid, metrics, oracleGroups, oracleMetric, points } from './oracle.js';

it('scans the hand-calculated oracle with a single field lookup per accepted point', () => {
  let reads = 0;
  const tracked = points.map((point) => ({
    ...point,
    properties: {
      ...point.properties,
      get rsrp() {
        reads++;
        return point.properties?.rsrp;
      },
    },
  }));
  const options = { grid, metrics };
  const { accumulator } = scanPoints(
    { kind: 'xy', crs: grid.crs, points: tracked },
    compileGridPlan(options)
  );
  expect(reads).toBe(6);
  expect(accumulator.accepted).toBe(6);
  expect(accumulator.size).toBe(3);
  expect(Array.from(accumulator.points.slice(0, 3))).toEqual([4, 1, 1]);
  const oracle = oracleMetric(
    oracleGroups(points, options)
      .get('0:0')
      ?.map((row) => points[row].properties?.rsrp) ?? [],
    'avg'
  );
  const [rsrp, sinr, traffic] = accumulator.fields;
  expect([rsrp.valid[0], rsrp.missing[0], rsrp.invalid[0]]).toEqual([
    oracle.validCount,
    oracle.missingCount,
    oracle.invalidCount,
  ]);
  expect((rsrp.sum?.[0] ?? NaN) / rsrp.valid[0]).toBe(oracle.value);
  expect([rsrp.min?.[0], rsrp.max?.[0], sinr.sum?.[0], traffic.sum?.[0]]).toEqual([
    -110, -90, 30, 3,
  ]);
});

it('compensates cancellation and diagnoses sum overflow without affecting count-only metrics', () => {
  const input = (values: number[]) =>
    ({
      kind: 'xy',
      crs: grid.crs,
      points: values.map((v) => ({ x: 0, y: 0, properties: { v } })),
    }) as const;
  const plan = (operation: 'sum' | 'count') =>
    compileGridPlan({ grid, metrics: [{ id: 'value', field: 'v', operation }] });
  const [{ sum, compensation }] = scanPoints(input([1e16, 1, -1e16]), plan('sum')).accumulator
    .fields;
  expect((sum?.[0] ?? NaN) + (compensation?.[0] ?? NaN)).toBe(1);
  expect(() => scanPoints(input([1e308, 1e308]), plan('sum'))).toThrow(
    expect.objectContaining({ code: 'NUMERIC_OVERFLOW', details: { cellId: '0:0', field: 'v' } })
  );
  expect(scanPoints(input([1e308, 1e308]), plan('count')).accumulator.fields[0].valid[0]).toBe(2);
});

it('validates metrics, enforces cell limits, and keeps extent and invalid records distinct', () => {
  const input = { kind: 'xy', crs: grid.crs, points } as const;
  expect(() => compileGridPlan({ grid, metrics: [metrics[0], metrics[0]] })).toThrow(
    expect.objectContaining({ code: 'INVALID_OPTIONS' })
  );
  expect(() => scanPoints(input, compileGridPlan({ grid, limits: { maxCells: 1 } }))).toThrow(
    expect.objectContaining({ code: 'LIMIT_EXCEEDED' })
  );
  expect(() => scanPoints(input, compileGridPlan({ grid, invalidPointPolicy: 'error' }))).toThrow(
    expect.objectContaining({ code: 'INVALID_POINT', details: { inputIndex: 5 } })
  );
  const filtered = scanPoints(input, compileGridPlan({ grid, extent: [0, 0, 100, 100] }));
  expect(filtered.accumulator.accepted).toBe(4);
  expect(filtered.outsideExtentCount).toBe(2);
});

it('skips summation for min-only and rejects reserved ids and unknown operations', () => {
  const points = [
    { x: 0, y: 0, properties: { v: 1e308 } },
    { x: 0, y: 0, properties: { v: 1e308 } },
  ];
  const input = { kind: 'xy', crs: grid.crs, points } as const;
  const metric = { id: 'value', field: 'v', operation: 'min' } as const;
  const { accumulator } = scanPoints(input, compileGridPlan({ grid, metrics: [metric] }));
  expect(accumulator.fields[0].min?.[0]).toBe(1e308);
  expect(accumulator.fields[0].sum).toBeUndefined();
  expect(() => compileGridPlan({ grid, metrics: [{ ...metric, id: 'pointCount' }] })).toThrow(
    expect.objectContaining({ code: 'INVALID_OPTIONS' })
  );
  const invalidOptions = { grid, metrics: [{ ...metric }] };
  Reflect.set(invalidOptions.metrics[0], 'operation', 'median');
  expect(() => compileGridPlan(invalidOptions)).toThrow(
    expect.objectContaining({ code: 'INVALID_OPTIONS' })
  );
});
