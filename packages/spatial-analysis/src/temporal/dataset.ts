import { SpatialAnalysisError } from '../errors.js';
import { finalizeGrid } from '../grid/finalize.js';
import { createInputReader, type InputReader } from '../grid/input-reader.js';
import { compileGridPlan, type GridPlan } from '../grid/metric-plan.js';
import { scanReader } from '../grid/scan.js';
import type { GridInput, GridResult } from '../types.js';
import { buildIndex, locate, selectRows } from './time-index.js';
import { checkedRange, timeSource } from './time.js';
import type {
  TemporalGridDataset,
  TemporalGridOptions,
  TimeRange,
  TemporalGridQueryResult,
} from './types.js';

function indexedReader(source: InputReader, rows: Uint32Array): InputReader {
  return {
    length: rows.length,
    x: 0,
    y: 0,
    read(local) {
      if (!source.read(rows[local])) {
        return false;
      }
      this.x = source.x;
      this.y = source.y;
      return true;
    },
    value(field) {
      return source.value(field);
    },
  };
}

function aggregate(source: InputReader, rows: Uint32Array, plan: GridPlan): GridResult {
  try {
    const { accumulator, outsideExtentCount } = scanReader(indexedReader(source, rows), plan);
    const result = finalizeGrid(accumulator, outsideExtentCount);
    // finalizeGrid exposes plan metadata. Only the typed columns are already query-owned.
    return {
      ...result,
      grid: { ...result.grid, origin: [...result.grid.origin] },
      metrics: result.metrics.map((column) => ({ ...column, metric: { ...column.metric } })),
    };
  } catch (error) {
    if (error instanceof SpatialAnalysisError && error.details.inputIndex !== undefined) {
      throw new SpatialAnalysisError(error.code, error.message, {
        ...error.details,
        inputIndex: rows[error.details.inputIndex],
      });
    }
    throw error;
  }
}

function prepare(input: GridInput, options: TemporalGridOptions) {
  const compiled = compileGridPlan(options);
  const plan: GridPlan = { ...compiled, extent: compiled.extent && [...compiled.extent] };
  const reader = createInputReader(input, plan.grid.crs, plan.maxPoints);
  const index = buildIndex(reader.length, timeSource(input, options.time));
  return { plan, reader, index };
}

export class TemporalDataset implements TemporalGridDataset {
  #source?: ReturnType<typeof prepare>;
  constructor(input: GridInput, options: TemporalGridOptions) {
    this.#source = prepare(input, options);
  }
  #current() {
    if (!this.#source) {
      throw new SpatialAnalysisError('DISPOSED', 'Temporal dataset disposed');
    }
    return this.#source;
  }
  getStats() {
    return this.#current().index.stats;
  }
  dispose() {
    this.#source = undefined;
  }
  query(range: TimeRange) {
    return this.measure(range, () => 0).value;
  }

  // The worker and benchmark inject a monotonic clock without adding DOM types to core.
  measure(request: TimeRange, now: () => number) {
    const { plan, reader, index } = this.#current();
    const range = checkedRange(request);
    const start = now();
    const slice = locate(index.timestamps, range);
    const located = now();
    const rows = selectRows(index.rows, slice);
    const ordered = now();
    const result = aggregate(reader, rows, plan);
    const value: TemporalGridQueryResult = {
      range,
      result,
      ...(plan.members ? { sourceRowIndices: rows } : {}),
    };
    return {
      value,
      locateMs: located - start,
      orderMs: ordered - located,
      aggregateMs: now() - ordered,
    };
  }
}
export function createTemporalGridDataset(
  input: GridInput,
  options: TemporalGridOptions
): TemporalGridDataset {
  return new TemporalDataset(input, options);
}
