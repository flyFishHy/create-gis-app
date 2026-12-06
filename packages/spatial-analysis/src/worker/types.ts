import type { GridAggregateOptions, GridInput, GridResult } from '../types.js';

export type GridWorkerInput = GridInput | { readonly kind: 'geojson-url'; readonly url: string };

export interface GridWorkerRunOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly transferInput?: boolean;
}

export interface GridWorkerTimings {
  readonly totalMs: number;
  readonly postMessageMs: number;
  readonly fetchAndParseMs?: number;
  readonly computeMs: number;
}

export interface GridWorkerResponse {
  readonly result: GridResult;
  readonly timings: GridWorkerTimings;
}

export interface GridWorkerClient {
  aggregate(
    input: GridWorkerInput,
    options: GridAggregateOptions,
    runOptions?: GridWorkerRunOptions
  ): Promise<GridWorkerResponse>;
  cancel(): void;
  dispose(): void;
}
