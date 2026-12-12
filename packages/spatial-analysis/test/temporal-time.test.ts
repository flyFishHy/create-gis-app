// @vitest-environment node
import { expect, it } from 'vitest';
import { parseTime, checkedRange, timeSource } from '../src/temporal/time.js';
const iso = (value: unknown) => parseTime(value, 'iso8601');
const max = 8640000000000000;
it('resolves exact instants including early years, fractions and DST', () => {
  for (const value of [
    '0000-02-29T00:00:00Z',
    '0099-12-31T00:00:00.12Z',
    '2000-02-29T01:02:03.123+23:59',
  ]) {
    expect(iso(value)).toBe(Date.parse(value));
  }
  expect(iso('1970-01-01T08:00:00.1+08:00')).toBe(100);
  expect(iso('1969-12-31T19:00:00-05:00')).toBe(0);
  expect(iso('2024-11-03T01:30:00-05:00')).not.toBe(iso('2024-11-03T01:30:00-04:00'));
});
it('rejects normalization and implicit conversion', () => {
  for (const value of [
    '',
    '0',
    {},
    '2020-01-01',
    '1900-02-29T00:00:00Z',
    '2024-02-30T00:00:00Z',
    ...['24:00:00Z', '00:00:00', '01:60:00Z', '01:01:60Z', '01:01:01.1234Z', '00:00:00+24:00'].map(
      (v) => '2020-01-01T' + v
    ),
  ]) {
    expect(iso(value)).toBeNaN();
  }
  expect(iso(null)).toBeUndefined();
  expect(iso(undefined)).toBeUndefined();
});
it('bounds epochs and half-open ranges', () => {
  expect(parseTime(-1, 'epoch-s')).toBe(-1000);
  expect(parseTime(-0, 'epoch-ms')).toBe(0);
  expect(parseTime(-max, 'epoch-ms')).toBe(-max);
  expect(parseTime(max, 'epoch-ms')).toBe(max);
  expect(parseTime(max, 'epoch-s')).toBeNaN();
  expect(checkedRange({ start: max, endExclusive: max + 1 }).start).toBe(max);
  for (const value of ['1', NaN, Infinity, 0.5, max + 1]) {
    expect(parseTime(value, 'epoch-ms')).toBeNaN();
  }
  for (const start of [1, 2, NaN, Infinity, -max - 1, 0.1]) {
    expect(() => checkedRange({ start, endExclusive: 1 })).toThrow();
  }
});
it('reads own properties independently of geometry and honors packed validity', () => {
  const spec = { field: 'at', format: 'epoch-ms' } as const;
  const read = timeSource(
    {
      kind: 'geojson',
      data: { features: [{ properties: { at: 2 } }, { properties: Object.create({ at: 1 }) }] },
    },
    spec
  );
  expect(read(0)).toBe(2);
  expect(read(1)).toBeUndefined();
  const values = new Float64Array([1, 2, 3, NaN]);
  const input = {
    kind: 'packed-xy',
    x: values,
    y: values,
    crs: 'm',
    fields: { at: { values } },
  } as const;
  expect(timeSource(input, spec)(3)).toBeUndefined();
  const masked = timeSource(
    { ...input, fields: { at: { values, validity: new Uint8Array([0, 1, 2, 1]) } } },
    spec
  );
  expect([0, 1, 2, 3].map(masked)).toEqual([undefined, 2, NaN, NaN]);
  expect(() => timeSource(input, { ...spec, field: 'absent' })).toThrow();
  expect(() => timeSource(input, { ...spec, format: 'iso8601' })).toThrow();
  expect(() => timeSource(input, { ...spec, invalidTimePolicy: 'error' })(3)).toThrow(
    expect.objectContaining({ code: 'INVALID_TIME', details: { field: 'at', inputIndex: 3 } })
  );
});
