import type { GridCell } from '@gis-kit/spatial-analysis';
import type { GridWorkerTimings } from '@gis-kit/spatial-analysis/worker';

export interface GridLoadTimings {
  readonly worker?: GridWorkerTimings;
  readonly validationMs: number;
  readonly layoutMs: number;
  readonly paletteMs: number;
  readonly uploadMs: number;
}

export interface GridDiagnostics {
  readonly load?: GridLoadTimings;
  readonly firstDrawMs?: number;
  readonly renderMs?: number;
  readonly drawCalls: number;
  readonly submittedInstances: number;
  readonly geometryBytes: number;
  readonly paletteBytes: number;
}

export interface GridLayerOptions {
  readonly highlightStyle?: import('../highlight-style.js').WebGLHighlightStyle;
  readonly visible?: boolean;
  readonly opacity?: number;
  readonly zIndex?: number;
  readonly style?: GridStyle;
  readonly render?: GridRenderOptions;
}

export interface GridRenderOptions {
  readonly maxPixelRatio?: number;
}

export interface GridStyle {
  readonly fillColor?: string;
  readonly fillOpacity?: number;
  readonly strokeColor?: string;
  readonly strokeOpacity?: number;
  readonly strokeWidth?: number;
  readonly legend?: GridLegend | null;
}

export type GridLegend = {
  readonly field: string;
  readonly noData?: { readonly color?: string };
} & (
  | { readonly type: 'category'; readonly items: readonly GridCategoryRule[] }
  | { readonly type: 'interval'; readonly ranges: readonly GridIntervalRule[] }
);

export interface GridCategoryRule {
  readonly id: string;
  readonly values: readonly number[];
  readonly color?: string;
}

export interface GridIntervalRule {
  readonly id: string;
  readonly min: number;
  readonly max: number;
  readonly includeMax?: boolean;
  readonly color: string;
}

export interface GridPickHit {
  readonly row: number;
  readonly cell: GridCell;
  readonly featureKey: string;
  readonly properties: Readonly<Record<string, number | string | null>>;
}

export interface GridPickResult {
  readonly version: number;
  readonly hits: readonly GridPickHit[];
}

export type GridRenderErrorCode =
  | 'GRID_INVALID_RESULT'
  | 'GRID_RENDER_PRECISION'
  | 'GRID_INVALID_STYLE'
  | 'GRID_LIMIT'
  | 'GRID_BUSY'
  | 'GRID_CONTEXT_LOST'
  | 'GRID_WEBGL'
  | 'GRID_DISPOSED';

export class GridRenderError extends Error {
  constructor(
    readonly code: GridRenderErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = 'GridRenderError';
  }
}
