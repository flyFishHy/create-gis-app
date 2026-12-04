import type {
  SectorDataInput,
  CellId,
  CellProperties,
  Rgba,
  SectorDataStats,
  SectorFields,
} from '../types.js';

export type PreparedLegend =
  | {
      type: 'range';
      field: string;
      ranges: readonly { min: number; max: number; color: Rgba }[];
      noData?: Rgba;
    }
  | {
      type: 'category';
      field: string;
      numericFrequency: boolean;
      colors: ReadonlyMap<CellId, Rgba>;
      noData?: Rgba;
    };

export interface SectorPalette {
  fill: Rgba;
  legend: PreparedLegend | null;
}

export interface PrepareConfig extends SectorPalette {
  fields: SectorFields;
  radius: number;
  ringGap: number;
  maxRings: number;
  angles: readonly number[];
}

export interface PreparedFilter {
  frequencies?: ReadonlySet<number>;
  conditions?: readonly (
    | { field: string; op: 'in'; values: ReadonlySet<CellId> }
    | { field: string; op: 'range'; min: number; max: number }
  )[];
}

export interface SectorPaint {
  fillOpacity: number;
  width: number;
  color: Rgba;
}

export interface SectorChunk {
  origin: readonly [number, number];
  extent: readonly [number, number, number, number];
  start: number;
  geometry: Float32Array;
  colors: Uint8Array;
}

export interface SectorSnapshot {
  chunks: readonly SectorChunk[];
  frequency: Float64Array;
  azimuth: Float32Array;
  ringIndex: Uint8Array;
  representativeRow: Uint32Array;
  recordOffsets: Uint32Array;
  recordRows: Uint32Array;
  recordInstances: Int32Array;
  records: readonly { id: CellId; properties: CellProperties; stableId: boolean }[];
  indexBuffer: ArrayBuffer | null;
  stats: SectorDataStats;
}

export interface SectorColors {
  colors: readonly Uint8Array[];
  representativeRow: Uint32Array;
}

export type PrepareRequest =
  | {
      type: 'prepare';
      id: number;
      source: number;
      data?: SectorDataInput;
      config: PrepareConfig;
      filter: PreparedFilter | null;
    }
  | { type: 'recolor'; id: number; base: number; palette: SectorPalette }
  | { type: 'commit'; id: number }
  | { type: 'cancel'; id: number };

export interface PrepareTimings {
  fetchMs?: number;
  parseMs?: number;
  fetchAndParseMs?: number;
  validationMs?: number;
  prepareMs?: number;
  indexFinalizeMs?: number;
  recolorMs?: number;
  sentAt: number;
}

export type PrepareResponse = { id: number; timings?: PrepareTimings } & (
  | { snapshot: Omit<SectorSnapshot, 'records'>; records?: SectorSnapshot['records'] }
  | { recolor: SectorColors }
  | { error: string }
);
