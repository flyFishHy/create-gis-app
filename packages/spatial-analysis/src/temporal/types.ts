import type { GridAggregateOptions, GridResult } from '../types.js';
export interface TimeRange {
  readonly start: number;
  readonly endExclusive: number;
}
export interface GridTimeSpec {
  readonly field: string;
  readonly format: 'iso8601' | 'epoch-ms' | 'epoch-s';
  readonly invalidTimePolicy?: 'skip' | 'error'; // 默认 skip
}
export interface TemporalGridOptions extends GridAggregateOptions {
  readonly time: GridTimeSpec;
}
export interface TemporalDatasetStats {
  readonly sourceCount: number;
  readonly validTimeCount: number;
  readonly missingTimeCount: number;
  readonly invalidTimeCount: number;
  readonly indexBytes: number;
  readonly timeExtent: TimeRange | null;
}
export interface TemporalGridQueryResult {
  readonly range: TimeRange;
  readonly result: GridResult;
  // 只有 options.membership === 'indices' 时存在；长度 = result.stats.inputCount
  readonly sourceRowIndices?: Uint32Array;
}
export interface TemporalGridDataset {
  getStats(): TemporalDatasetStats;
  query(range: TimeRange): TemporalGridQueryResult;
  dispose(): void;
}
