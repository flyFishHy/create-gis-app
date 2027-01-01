import { TemporalError, type TimeFormat } from './types.js';

const iso =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-](\d{2}):(\d{2}))$/;

function parseIso(input: string): number {
  const parts = iso.exec(input);
  if (!parts) {
    return NaN;
  }
  const [, year, month, day, hour, minute, second, fraction = '', zone, hours, minutes] = parts;
  const date = new Date(0);
  // setUTCFullYear handles 0000–0099 without Date.UTC's 1900 adjustment.
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return NaN;
  }
  date.setUTCHours(Number(hour), Number(minute), Number(second), Number(fraction.padEnd(3, '0')));
  if (zone === 'Z') {
    return date.getTime();
  }
  if (Number(hours) > 23 || Number(minutes) > 59) {
    return NaN;
  }
  const offset = (Number(hours) * 60 + Number(minutes)) * (zone.startsWith('-') ? -1 : 1);
  return date.getTime() - offset * 60000;
}

export function parseTime(
  value: unknown,
  format: TimeFormat = 'epoch-ms',
  field?: string,
  row?: number
): number {
  let millis = NaN;
  if (format === 'iso8601' && typeof value === 'string') {
    millis = parseIso(value);
  } else if (format === 'epoch-ms' && typeof value === 'number') {
    millis = value;
  } else if (format === 'epoch-s' && typeof value === 'number') {
    // Accept 1.001 seconds despite binary rounding, never round a sub-ms input.
    const rounded = Math.round(value * 1000);
    if (rounded / 1000 === value) {
      millis = rounded;
    }
  }
  if (!Number.isInteger(millis) || Math.abs(millis) > 8640000000000000) {
    throw new TemporalError('invalid-time', field, row);
  }
  return millis;
}
