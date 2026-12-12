import type {
  TemporalDatasetStats,
  TemporalGridQueryResult,
  TimeRange,
} from '../temporal/types.js';
export interface TemporalWorkerOpenOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly transferInput?: boolean; // 仅 packed-xy；默认 false
}
export interface TemporalWorkerQueryOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}
export interface TemporalWorkerOpenTimings {
  readonly totalMs: number;
  readonly postMessageMs: number;
  readonly fetchAndParseMs?: number;
  readonly indexMs: number; // 含源校验、时间解析及索引建立
}
export interface TemporalWorkerQueryTimings {
  readonly totalMs: number; // enqueue 到实际返回
  readonly queueMs: number;
  readonly locateMs: number;
  readonly orderMs: number;
  readonly aggregateMs: number; // reader scan + finalize
}
export interface TemporalWorkerQueryResponse extends TemporalGridQueryResult {
  readonly timings: TemporalWorkerQueryTimings;
}
export interface TemporalGridWorkerDataset {
  getStats(): TemporalDatasetStats;
  readonly openTimings: TemporalWorkerOpenTimings;
  query(range: TimeRange, run?: TemporalWorkerQueryOptions): Promise<TemporalWorkerQueryResponse>;
  cancel(): void;
  dispose(): void;
}
