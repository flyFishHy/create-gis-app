import { expect, it } from 'vitest';
import { compileSeries, sampleAt, type SamplingOptions } from '@gis-kit/temporal-core';
import scene from '../../../examples/basic-vue/src/temporal-scene.json';
import { frames } from '../../../examples/basic-vue/test/temporal-frames.js';

const spec = { recordField: 'id', timeField: 'ts' };
const position = 'coord';

it('reproduces every reference frame and samples the same rows without motion', () => {
  const site = compileSeries(scene.data['site-kpi'].data, {
    ...spec,
    recordField: 'siteId',
  }).entities.get('S1')!;
  const cars = scene.data['vehicle-log'].data;
  const speed = { linearFields: ['speed'] };
  const mapping = { ...spec, recordField: 'vid', fields: ['speed', 'status'], ...speed };
  const vehicle = compileSeries(cars, { ...mapping, position }).entities.get('V1')!;
  const fixed = compileSeries(cars, mapping).entities.get('V1')!;
  const track = compileSeries(scene.data.trace.data, {
    ...spec,
    fields: [],
    position: { x: 'lon', y: 'lat' },
  }).entities.get('T1')!;
  const legend = scene.layers.find((layer) => layer.id === 'sites')!.legend!;
  for (const [ms, rsrp, fill, east, expectedSpeed, status, traceEast] of frames) {
    const value = sampleAt(site, ms).attributes.get('rsrp');
    expect(value).toBe(rsrp);
    const rule =
      typeof value === 'number'
        ? legend.ranges.find((r) => value >= r.min && value < r.max)
        : legend.noData;
    expect(rule?.color).toBe(fill);
    const moving = sampleAt(vehicle, ms, speed);
    const staticPoint = sampleAt(fixed, ms, speed);
    expect(moving.position?.[0]).toBeCloseTo(east, 8);
    expect(moving.position?.[1]).toBe(34.26);
    expect(moving.attributes.get('speed')).toBeCloseTo(expectedSpeed, 8);
    expect(moving.attributes.get('status')).toBe(status);
    expect(staticPoint.attributes).toEqual(moving.attributes);
    expect(staticPoint).not.toHaveProperty('position');
    const trace = sampleAt(track, ms);
    if (traceEast === null) {
      expect(trace.position).toBeUndefined();
    } else {
      expect(trace.position?.[0]).toBeCloseTo(traceEast, 8);
    }
  }
});

it('preserves false, zero, empty strings and null with different first and last times', () => {
  const series = compileSeries(
    [
      { id: 1, ts: 2, flag: false, coord: [1, 2] },
      { id: 1, ts: 5, count: 0, label: '' },
      { id: 1, ts: 6, flag: null, coord: null },
      { id: 1, ts: 8, flag: true, coord: [8, 9] },
      { id: 2, ts: 6, count: 1 },
    ],
    { ...spec, position }
  );
  const entity = series.entities.get(1)!;
  expect(sampleAt(entity, 1).position).toBeUndefined();
  expect(sampleAt(series.entities.get(2)!, 7)).toHaveProperty('position', undefined);
  expect(sampleAt(entity, 3).attributes.get('count')).toBeUndefined();
  expect(Object.fromEntries(sampleAt(entity, 5).attributes)).toEqual({
    flag: false,
    count: 0,
    label: '',
  });
  expect(sampleAt(entity, 5).position).toEqual([1, 2]);
  expect(sampleAt(entity, 7).position).toBeNull();
  expect(sampleAt(entity, 7, { sampling: 'nearest' }).attributes.get('flag')).toBeNull();
  expect(sampleAt(entity, 9).position).toEqual([8, 9]);
  expect(sampleAt(entity, 9, { sampling: 'exact' }).attributes.get('flag')).toBeUndefined();
});

it('handles nearest ties, expiry, re-entry and linear fallback to previous within a large gap', () => {
  const entity = compileSeries(
    [
      { id: 1, ts: 0, v: 0, coord: [0, 0] },
      { id: 1, ts: 10, v: 10, coord: [10, 10] },
    ],
    { ...spec, position }
  ).entities.get(1)!;
  function values(options: SamplingOptions) {
    return [-1, 0, 2, 3, 5, 6, 7, 8, 10, 12, 13].map((time) =>
      sampleAt(entity, time, options).attributes.get('v')
    );
  }
  expect(values({ sampling: 'nearest' })).toEqual([undefined, 0, 0, 0, 0, 10, 10, 10, 10, 10, 10]);
  expect(values({ sampling: 'nearest', maxGapMs: 2 })).toEqual([
    undefined,
    0,
    0,
    null,
    null,
    null,
    null,
    10,
    10,
    10,
    null,
  ]);
  expect(values({ linearFields: ['v'], maxGapMs: 2 })).toEqual([
    undefined,
    0,
    0,
    null,
    null,
    null,
    null,
    null,
    10,
    10,
    null,
  ]);
  expect(values({ sampling: 'exact', linearFields: ['v'], maxGapMs: 10 })).toEqual([
    undefined,
    0,
    2,
    3,
    5,
    6,
    7,
    8,
    10,
    10,
    10,
  ]);
  expect(sampleAt(entity, 3, { maxGapMs: 2 }).position).toBeNull();
  expect(sampleAt(entity, 8, { interpolation: 'previous' }).position).toEqual([0, 0]);
});

it('does not interpolate or anticipate across a null sample', () => {
  const entity = compileSeries(
    [
      { id: 0, ts: 0, v: 1 },
      { id: 0, ts: 5, v: null },
      { id: 0, ts: 10, v: 3 },
    ],
    spec
  ).entities.get(0)!;
  for (const options of [{ sampling: 'nearest' }, { linearFields: ['v'] }] as const) {
    expect(
      [4, 5, 9, 10].map((time) => sampleAt(entity, time, options).attributes.get('v'))
    ).toEqual([1, null, null, 3]);
  }
});

it.each([
  [179, -179, 180, -179.5],
  [-179, 179, -180, 179.5],
  [90, -90, 0, -45],
  [-90, 90, 0, 45],
])('uses the short arc from %d to %d only for geographic coordinates', (start, end, mid, late) => {
  const rows = [
    { id: 1, ts: 0, coord: [start, 0] },
    { id: 1, ts: 4, coord: [end, 4] },
  ];
  const geographic = compileSeries(rows, { ...spec, position }).entities.get(1)!;
  expect(sampleAt(geographic, 2).position).toEqual([mid, 2]);
  expect(sampleAt(geographic, 3).position).toEqual([late, 3]);
  const metric = compileSeries(rows, {
    ...spec,
    position,
    positionProjection: 'EPSG:3857',
  }).entities.get(1)!;
  expect(sampleAt(metric, 2).position).toEqual([(start + end) / 2, 2]);
});
