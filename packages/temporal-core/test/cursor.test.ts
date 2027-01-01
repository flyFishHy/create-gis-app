import { expect, it, vi } from 'vitest';
import {
  compileSeries,
  createCursor,
  sampleAt,
  type SamplingOptions,
  type EntitySample,
} from '@gis-kit/temporal-core';

const spec = { recordField: 'id', timeField: 'ts' };
type Row = {
  id: number;
  ts: number;
  speed?: number | null;
  state?: number | null;
  coord?: [number, number] | null;
};
type Mode = 'previous' | 'nearest' | 'exact' | 'linear';

// Independent oracle: scan raw rows in timestamp order, including null breaks.
// The generated longitude range never crosses the date line.
function slow(samples: [number, number | null][], time: number, mode: Mode, gap: number) {
  const previous = samples.filter(([ms]) => ms <= time).at(-1);
  if (!previous) return undefined;
  const [start, first] = previous;
  if (time === start) return first;
  if (mode === 'exact') return undefined;
  if (first === null) return null;
  const next = samples.find(([ms]) => ms > time);
  if (next && next[1] !== null) {
    const [end, second] = next;
    if (mode === 'nearest' && end - time < time - start) {
      return end - time <= gap ? second : null;
    }
    if (mode === 'linear' && end - start <= gap) {
      return first + (second - first) * ((time - start) / (end - start));
    }
  }
  return time - start <= gap ? first : null;
}

function reference(
  rows: Row[],
  field: 'state' | 'speed' | 'coord',
  time: number,
  mode: Mode,
  gap: number
) {
  const samples: [number, number | null][] = [];
  for (const row of rows) {
    const value = row[field];
    if (value !== undefined) samples.push([row.ts, Array.isArray(value) ? value[0] : value]);
  }
  return slow(samples, time, mode, gap);
}

function randomNumbers(seed: number) {
  let current = seed;
  return (limit: number) => {
    current = (Math.imul(current, 1664525) + 1013904223) >>> 0;
    return Math.floor((current / 2 ** 32) * limit);
  };
}

function generate() {
  const random = randomNumbers(687);
  const rows: Row[] = [];
  for (let id = 0; id < 5; id++) {
    for (let time = id; time < 140; time += random(10) + 1) {
      const row: Row = { id, ts: time };
      if (random(3)) row.speed = random(6) ? random(90) : null;
      if (random(2)) row.state = random(5) ? random(4) : null;
      if (random(3)) row.coord = random(5) ? [random(50), 0] : null;
      rows.push(row);
    }
  }
  rows.push({ id: 5, ts: 50, speed: 0, state: 0, coord: [0, 0] });
  return rows;
}

function applyDelta(
  previous: EntitySample | undefined,
  delta: EntitySample | undefined
): EntitySample {
  const attributes = new Map(previous?.attributes);
  for (const [key, value] of delta?.attributes ?? []) attributes.set(key, value);
  const position = delta && Object.hasOwn(delta, 'position') ? delta.position : previous?.position;
  return { position, attributes };
}

function snapshot(sample: EntitySample) {
  return [sample.attributes.get('state'), sample.attributes.get('speed'), sample.position];
}

it.each(['nearest', 'previous', 'exact'] as const)(
  'matches a seeded slow scan for %s, mixed sparse updates and discontinuous seeks',
  (sampling) => {
    const rows = generate();
    const series = compileSeries(rows, { ...spec, position: 'coord', linearFields: ['speed'] });
    const options: SamplingOptions = { sampling, maxGapMs: 9, linearFields: ['speed'] };
    const cursor = createCursor(series, options);
    const random = randomNumbers(315);
    const times = [
      ...Array.from({ length: 170 }, (_, index) => index - 5),
      1e15,
      1e15,
      50,
      50,
      -1e15,
      ...Array.from({ length: 325 }, () => random(180) - 10),
    ];
    const state = new Map<number, EntitySample>();
    const byId = Array.from({ length: 6 }, (_, id) => rows.filter((row) => row.id === id));
    for (const time of times) {
      const transaction = cursor.prepare(time);
      const expected = [];
      const actual = [];
      const direct = [];
      for (const [id, records] of byId.entries()) {
        const delta = transaction.changes.get(id);
        const next = applyDelta(state.get(id), delta);
        state.set(id, next);
        const east = reference(records, 'coord', time, 'linear', 9);
        expected.push([
          reference(records, 'state', time, sampling, 9),
          reference(records, 'speed', time, 'linear', 9),
          east == null ? east : [east, 0],
        ]);
        actual.push(snapshot(next));
        direct.push(snapshot(sampleAt(series.entities.get(id)!, time, options)));
      }
      expect(actual, 'cursor at ' + time).toEqual(expected);
      expect(direct, 'sampleAt at ' + time).toEqual(expected);
      transaction.commit();
      transaction.dispose();
    }
  }
);

it('skips idle channels and writes only the final value after a large jump', () => {
  const series = compileSeries(
    [0, 10, 20, 30].map((ts) => ({ id: 1, ts, v: ts })),
    spec
  );
  const entity = series.entities.get(1)!;
  const read = vi.fn(() => entity.attributes.get('v')!.values);
  const channel = {
    times: entity.attributes.get('v')!.times,
    get values() {
      return read();
    },
  };
  const cursor = createCursor({
    ...series,
    entities: new Map([[1, { attributes: new Map([['v', channel]]) }]]),
  });
  cursor.prepare(0).commit();
  read.mockClear();
  for (let time = 0; time < 10; time++) {
    const next = cursor.prepare(time);
    expect(next.changes.size).toBe(0);
    next.commit();
  }
  expect(read).not.toHaveBeenCalled();
  const jump = cursor.prepare(1000);
  expect(jump.changes.get(1)?.attributes).toEqual(new Map([['v', 30]]));
  jump.commit();
  expect(cursor.prepare(1000, true).changes.size).toBe(0);
});

it('emits explicit restoration for exact and for null time, not an absent delta', () => {
  const series = compileSeries([{ id: 1, ts: 3, v: null, coord: [0, 1] }], {
    ...spec,
    position: 'coord',
    fields: ['v'],
  });
  const cursor = createCursor(series, { sampling: 'exact' });
  const first = cursor.prepare(3);
  expect(first.changes.get(1)?.attributes.get('v')).toBeNull();
  first.commit();
  const after = cursor.prepare(4);
  const delta = after.changes.get(1)!;
  expect(delta.attributes.has('v')).toBe(true);
  expect(delta.attributes.get('v')).toBeUndefined();
  expect(delta).not.toHaveProperty('position');
  after.commit();
  const reset = cursor.prepare(null, true);
  expect(reset.changes.get(1)).toHaveProperty('position', undefined);
  reset.commit();
  expect(cursor.prepare(3).changes.get(1)?.position).toEqual([0, 1]);
});

it('keeps the last committed frame when a prepared seek is discarded or superseded', () => {
  const series = compileSeries(
    [
      { id: 1, ts: 0, coord: [3, 4], v: 2 },
      { id: 1, ts: 3, coord: [3, 4], v: 2 },
      { id: 1, ts: 5, coord: [6, 7], v: 3 },
    ],
    { ...spec, position: 'coord' }
  );
  const cursor = createCursor(series, { interpolation: 'previous' });
  cursor.prepare(0).commit();
  const stale = cursor.prepare(5);
  const unchanged = cursor.prepare(3);
  expect(unchanged.changes.size).toBe(0);
  unchanged.commit();
  expect(() => stale.commit()).toThrow('Stale');
  expect(cursor.prepare(4).changes.size).toBe(0);
  const move = cursor.prepare(5);
  expect(move.changes.get(1)?.position).toEqual([6, 7]);
  expect(move.changes.get(1)?.attributes.get('v')).toBe(3);
  move.commit();
  move.rollback();
  expect(cursor.prepare(5).changes).toEqual(move.changes);
});

it('rolls back committed readings and their schedule, discards unused candidates and isolates sibling cursors', () => {
  const series = compileSeries(
    [
      { id: 1, ts: 0, v: 0 },
      { id: 1, ts: 10, v: 10 },
    ],
    spec
  );
  const options = { sampling: 'nearest', maxGapMs: 2 } as const;
  const cursor = createCursor(series, options);
  const sibling = createCursor(series, options);
  cursor.prepare(0).commit();
  const discarded = cursor.prepare(10);
  discarded.dispose();
  expect(() => discarded.commit()).toThrow();
  const read = (time: number) => cursor.prepare(time).changes.get(1)?.attributes.get('v');
  const expired = cursor.prepare(3);
  expect(read(3)).toBeNull();
  expired.commit();
  expect(cursor.prepare(3).changes.size).toBe(0);
  expired.rollback();
  expired.rollback();
  expired.dispose();
  expect(read(3)).toBeNull();
  cursor.prepare(3).commit();
  cursor.prepare(6).commit();
  expect(read(8)).toBe(10);
  cursor.prepare(8).commit();
  expect(cursor.prepare(8).changes.size).toBe(0);
  expect(sibling.prepare(8).changes.get(1)?.attributes.get('v')).toBe(10);
  const back = cursor.prepare(1);
  back.commit();
  back.rollback();
  expect(cursor.prepare(8).changes.size).toBe(0);
  expect(read(13)).toBeNull();
});
