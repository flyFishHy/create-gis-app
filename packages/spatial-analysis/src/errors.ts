export type SpatialErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_OPTIONS'
  | 'UNSUPPORTED_CRS'
  | 'INVALID_TIME'
  | 'INVALID_POINT'
  | 'GRID_PRECISION'
  | 'LIMIT_EXCEEDED'
  | 'NUMERIC_OVERFLOW'
  | 'UNKNOWN_METRIC'
  | 'INVALID_CELL'
  | 'WORKER_UNAVAILABLE'
  | 'WORKER_FAILED'
  | 'FETCH_FAILED'
  | 'PARSE_FAILED'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'DISPOSED';

export interface SpatialErrorDetails {
  readonly inputIndex?: number;
  readonly field?: string;
  readonly cellId?: string;
  readonly path?: string;
}

export class SpatialAnalysisError extends Error {
  constructor(
    readonly code: SpatialErrorCode,
    message: string,
    readonly details: SpatialErrorDetails = {}
  ) {
    super(message);
    this.name = 'SpatialAnalysisError';
  }
}
