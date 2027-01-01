export type EntityId = string | number;
export type Scalar = string | number | boolean | null;
export type XY = readonly [number, number];
export type TimeFormat = 'epoch-ms' | 'epoch-s' | 'iso8601';
export type PositionProjection = 'EPSG:4326' | 'EPSG:3857';

export interface SeriesSpec {
  readonly recordField: string;
  readonly timeField: string;
  readonly timeFormat?: TimeFormat;
  readonly position?: string | { readonly x: string; readonly y: string };
  readonly positionProjection?: PositionProjection;
  readonly fields?: readonly string[];
  /** Validate numeric fields before any duplicate samples are collapsed. */
  readonly linearFields?: readonly string[];
}

export interface SamplingOptions {
  readonly sampling?: 'previous' | 'nearest' | 'exact';
  readonly interpolation?: 'linear' | 'previous';
  readonly linearFields?: readonly string[];
  readonly maxGapMs?: number;
}

export interface Channel<Value> {
  readonly times: Float64Array;
  readonly values: readonly Value[];
}

export interface EntitySeries {
  readonly position?: Channel<XY | null>;
  /** Present even when this entity has no position samples. */
  readonly positionProjection?: PositionProjection;
  readonly attributes: ReadonlyMap<string, Channel<Scalar>>;
}

export interface CompiledSeries {
  readonly entities: ReadonlyMap<EntityId, EntitySeries>;
  readonly extent: { readonly start: number; readonly end: number } | null;
  readonly fields: readonly string[];
  readonly diagnostics: {
    readonly inputRows: number;
    readonly skippedRows: number;
    readonly duplicateOverrides: number;
  };
}

/** In a delta, absence means unchanged, undefined restores the base and null clears it. */
export interface EntitySample {
  readonly position?: XY | null;
  readonly attributes: ReadonlyMap<string, Scalar | undefined>;
}

export interface CursorChange {
  readonly changes: ReadonlyMap<EntityId, EntitySample>;
  commit(): void;
  rollback(): void;
  dispose(): void;
}

export interface SeriesCursor {
  prepare(time: number | null, force?: boolean): CursorChange;
}

export class TemporalError extends Error {
  constructor(
    readonly reason: string,
    readonly field?: string,
    readonly row?: number
  ) {
    super(reason);
    this.name = 'TemporalError';
  }
}
