// @vitest-environment node
import { expect, it } from 'vitest';
import { buildIndex, locate, selectRows } from '../src/temporal/time-index.js';
it('orders duplicates, accounts for missing values and owns exact-sized columns', () => {
  const times = [1, -1, NaN, undefined, 1, 0];
  const { rows, stats, timestamps } = buildIndex(times.length, (row) => times[row]);
  expect(stats).toEqual({
    sourceCount: 6,
    validTimeCount: 4,
    invalidTimeCount: 1,
    missingTimeCount: 1,
    indexBytes: 48,
    timeExtent: { start: -1, endExclusive: 2 },
  });
  expect(rows.buffer.byteLength).toBe(16);
  expect([...timestamps]).toEqual([-1, 0, 1, 1]);
  const query = (start: number, endExclusive: number) => [
    ...selectRows(rows, locate(timestamps, { start, endExclusive })),
  ];
  expect(query(-1, 1)).toEqual([1, 5]);
  expect(query(1, 2)).toEqual([0, 4]);
  expect(query(-9, 9)).toEqual([0, 1, 4, 5]);
  expect(query(2, 9)).toEqual([]);
  expect([...rows]).toEqual([1, 5, 0, 4]);
});
it('checks peak before reading and handles empty and equal timestamps', () => {
  expect(() =>
    buildIndex(2796203, () => {
      throw Error('read');
    })
  ).toThrow(/budget/);
  expect(buildIndex(0, () => 0).stats.timeExtent).toBeNull();
  const { timestamps } = buildIndex(500000, () => 1);
  expect(locate(timestamps, { start: 1, endExclusive: 2 })).toEqual({ begin: 0, end: 500000 });
});
it('matches independent seeded filters without revisiting input', () => {
  let seed = 42;
  const next = () => ((seed = (seed * 16807) % 2147483647) % 80) - 40;
  const times = Array.from({ length: 300 }, next);
  let reads = 0;
  const { timestamps, rows } = buildIndex(times.length, (row) => {
    reads++;
    return times[row];
  });
  for (let i = 0; i < 240; i++) {
    const start = next(),
      endExclusive = start + 1 + Math.abs(next());
    const expected = times.flatMap((time, row) =>
      time >= start && time < endExclusive ? [row] : []
    );
    expect([...selectRows(rows, locate(timestamps, { start, endExclusive }))]).toEqual(expected);
  }
  expect(reads).toBe(times.length);
});
it('orders large windows including high row bits without changing the index', () => {
  const rows = Uint32Array.from({ length: 20001 }, (_, i) => 2796201 - i * 137);
  const saved = rows.slice();
  for (const end of [8191, 8192, 8193, 20001]) {
    expect(selectRows(rows, { begin: 1, end })).toEqual(saved.slice(1, end).sort());
  }
  expect(rows).toEqual(saved);
});
