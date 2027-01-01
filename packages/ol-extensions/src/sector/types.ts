export type CellId = string | number;
export type CellProperties = Record<string, unknown>;
export interface CellGeoJSON {
  type: 'FeatureCollection';
  features: readonly {
    type: 'Feature';
    id?: CellId;
    geometry: { type: 'Point'; coordinates: readonly number[] };
    properties: CellProperties | null;
  }[];
}

export type CellData = CellGeoJSON | string;

/** Inline envelope whose individual records are validated by the Sector worker. */
export type SectorDataInput = { type: 'FeatureCollection'; features: readonly unknown[] } | string;
export type Rgba = readonly [number, number, number, number];

export interface SectorFields {
  id?: string;
  azimuth: string;
  frequency: string;
}

export interface SectorGeometryOptions {
  radius?: number;
  ringGap?: number;
  maxRings?: 1 | 2 | 3;
  angles?: readonly number[];
}

export type SectorLegend =
  | {
      type: 'range';
      field: string;
      items: readonly { min: number; max: number; color: string }[];
      noData?: { color?: string };
      /** @deprecated Set SectorStyle.fillColor. Used only when base fill is omitted. */
      defaultColor?: string;
    }
  | {
      type: 'category';
      field: string;
      items: readonly { value: CellId; color: string }[];
      noData?: { color?: string };
      /** @deprecated Set SectorStyle.fillColor. Used only when base fill is omitted. */
      defaultColor?: string;
    };

export interface SectorStyle {
  fillColor?: string;
  fillOpacity?: number;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  legend?: SectorLegend | null;
}

export interface SectorFilter {
  frequencies?: readonly number[];
  conditions?: readonly (
    | { field: string; op: 'in'; values: readonly CellId[] }
    | { field: string; op: 'range'; min: number; max: number }
  )[];
}

interface BaseSectorOptions {
  readonly highlightStyle?: import('../highlight-style.js').WebGLHighlightStyle;
  opacity?: number;
  visible?: boolean;
  zIndex?: number;
}

export interface SectorLayerOptions extends BaseSectorOptions {
  fields: SectorFields;
  geometry?: SectorGeometryOptions;
  style?: SectorStyle;
}

export interface SectorInstance {
  /** EPSG:3857 coordinates and projected meters. */
  readonly center: readonly [number, number];
  readonly radius: number;
  readonly azimuth: number;
  readonly angle: number;
  readonly color: Rgba;
}

export interface SectorPrototypeOptions extends BaseSectorOptions {
  readonly instances: readonly SectorInstance[];
  readonly strokeWidth?: number;
  readonly strokeColor?: Rgba;
}

export interface SectorDataStats {
  input: number;
  valid: number;
  skipped: number;
  filtered: number;
  merged: number;
  overLimit: number;
  instances: number;
  chunks: number;
  skippedByReason: Readonly<Record<SectorSkipReason, number>>;
  samples: readonly { index: number; reason: SectorSkipReason }[];
}

export type SectorSkipReason = 'geometry' | 'fields' | 'properties';

export interface SectorPickOptions {
  hitTolerance?: number;
  overlap?: 'all' | 'topmost';
}

export interface SectorPickHit {
  instanceId: number;
  recordId: CellId;
  frequency: number;
  ringIndex: number;
  azimuth: number;
  properties: Readonly<CellProperties>;
  representative: boolean;
}

export interface SectorPickResult {
  version: number;
  hits: readonly SectorPickHit[];
}
