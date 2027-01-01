/** Closed interval in Unix milliseconds. */
export interface PlaybackRange {
  readonly start: number;
  readonly end: number;
}

export interface TimeConfig {
  readonly range?: PlaybackRange;
  readonly currentTime?: number;
  readonly speed?: number;
  readonly loop?: boolean;
  readonly autoPlay?: boolean;
}

export type PlaybackRef = { readonly type: 'ref'; readonly key: string };
export type PlaybackJoin = string | { readonly featureField: string; readonly recordField: string };
export type PositionFields = string | { readonly x: string; readonly y: string };

/** Position and attribute channels are sampled independently from the same rows. */
export interface LayerTimeAxis {
  readonly source: PlaybackRef;
  readonly joinField: PlaybackJoin;
  readonly timeField: string;
  readonly timeFormat?: 'epoch-ms' | 'epoch-s' | 'iso8601';
  readonly position?: PositionFields;
  readonly positionProjection?: 'EPSG:4326' | 'EPSG:3857';
  readonly interpolation?: 'linear' | 'previous';
  readonly fields?: readonly string[];
  readonly sampling?: 'previous' | 'nearest' | 'exact';
  readonly linearFields?: readonly string[];
  readonly maxGapMs?: number;
}
