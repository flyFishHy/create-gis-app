import { parseTime } from './time.js';
import { TemporalError } from './types.js';
import type { Channel, EntitySample, EntitySeries, SamplingOptions, Scalar, XY } from './types.js';

export type Value = Scalar | XY;
export interface Track {
  readonly field?: string;
  readonly channel: Channel<Value>;
  readonly mode: 'linear' | 'previous' | 'nearest' | 'exact';
  readonly geographic?: boolean;
  readonly gap: number;
}

export interface Reading {
  readonly left: number;
  readonly value: Value | undefined;
  /** Earliest integer millisecond that can change this channel. */
  readonly next: number;
}

export function samplingRules(options: SamplingOptions) {
  const gap = options.maxGapMs ?? Infinity;
  if (options.maxGapMs !== undefined && (!Number.isSafeInteger(gap) || gap <= 0)) {
    throw new TemporalError('invalid-gap', 'maxGapMs');
  }
  const linear = new Set(options.linearFields);
  const sampling = options.sampling ?? 'previous';
  const interpolation = options.interpolation ?? 'linear';
  return function* tracks(entity: EntitySeries): Generator<Track> {
    if (entity.position) {
      yield {
        channel: entity.position,
        mode: interpolation,
        geographic: entity.positionProjection !== 'EPSG:3857',
        gap,
      };
    }
    for (const [field, channel] of entity.attributes) {
      yield { field, channel, mode: linear.has(field) ? 'linear' : sampling, gap };
    }
  };
}

function leftIndex(times: Float64Array, time: number, hint: number): number {
  if (times[hint] <= time && (hint === times.length - 1 || times[hint + 1] > time)) {
    return hint;
  }
  if (times[hint + 1] <= time && (hint + 2 === times.length || times[hint + 2] > time)) {
    return hint + 1;
  }
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (times[middle] <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

function mix(start: number, end: number, ratio: number): number {
  const difference = end - start;
  return Number.isFinite(difference)
    ? start + difference * ratio
    : start * (1 - ratio) + end * ratio;
}

function interpolate(first: Value, second: Value, ratio: number, track: Track): Value {
  if (typeof first === 'number' && typeof second === 'number') {
    return mix(first, second, ratio);
  }
  if (typeof first !== 'object' || typeof second !== 'object' || !first || !second) {
    throw new TemporalError('invalid-linear-value', track.field);
  }
  let delta = second[0] - first[0];
  if (track.geographic && Math.abs(delta) > 180) {
    delta -= Math.sign(delta) * 360;
  }
  let east = first[0] + delta * ratio;
  if (track.geographic && Math.abs(east) > 180) {
    east -= Math.sign(east) * 360;
  }
  return Object.freeze([east, mix(first[1], second[1], ratio)] as const);
}

function nearest(track: Track, time: number, left: number): Reading {
  const { times, values } = track.channel;
  const start = times[left];
  const end = times[left + 1];
  // Avoid losing a millisecond at the extremes of the supported date range.
  const middle =
    start < 0 && end > 0 ? Math.floor((start + end) / 2) : start + Math.floor((end - start) / 2);
  if (time <= middle) {
    return {
      left,
      value: time - start > track.gap ? null : values[left],
      next: Math.min(middle + 1, time - start > track.gap ? Infinity : start + track.gap + 1),
    };
  }
  // A gap can expire the left sample, then admit the right one before its timestamp.
  if (end - time > track.gap) {
    return { left, value: null, next: end - track.gap };
  }
  return { left, value: values[left + 1], next: end };
}

export function evaluate(track: Track, time: number, hint = -1): Reading {
  const { times, values } = track.channel;
  const left = leftIndex(times, time, hint);
  const end = times[left + 1] ?? Infinity;
  if (left < 0) {
    return { left, value: undefined, next: end };
  }
  const start = times[left];
  const first = values[left];
  if (track.mode === 'exact') {
    const hit = time === start;
    return { left, value: hit ? first : undefined, next: hit ? time + 1 : end };
  }
  const second = values[left + 1];
  if (first !== null && second != null) {
    if (track.mode === 'nearest') {
      return nearest(track, time, left);
    }
    if (track.mode === 'linear' && end - start <= track.gap && first !== second) {
      const value =
        time === start ? first : interpolate(first, second, (time - start) / (end - start), track);
      return { left, value, next: time + 1 };
    }
  }
  if (first === null || time - start > track.gap) {
    return { left, value: null, next: end };
  }
  return { left, value: first, next: Math.min(end, start + track.gap + 1) };
}

export function sampleAt(
  entity: EntitySeries,
  time: number,
  options: SamplingOptions = {}
): EntitySample {
  parseTime(time);
  const attributes = new Map<string, Scalar | undefined>();
  let position: XY | null | undefined;
  for (const track of samplingRules(options)(entity)) {
    const { value } = evaluate(track, time);
    if (track.field === undefined) {
      position = value as XY | null | undefined;
    } else {
      attributes.set(track.field, value as Scalar | undefined);
    }
  }
  return entity.positionProjection || entity.position ? { position, attributes } : { attributes };
}
