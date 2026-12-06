import { SpatialAnalysisError } from '../errors.js';
import type { FieldPlan, GridPlan } from './metric-plan.js';
import type { InputReader } from './input-reader.js';

const BUFFER_BUDGET = 256 * 1024 * 1024;

type NumericColumn = Float64Array | Uint32Array;

export interface FieldColumns {
  valid: Uint32Array;
  missing: Uint32Array;
  invalid: Uint32Array;
  sum?: Float64Array;
  compensation?: Float64Array;
  min?: Float64Array;
  max?: Float64Array;
}

function growFloat(previous: Float64Array | undefined, length: number): Float64Array<ArrayBuffer> {
  const column = new Float64Array(length);
  if (previous) {
    column.set(previous);
  }
  return column;
}

function growCount(previous: Uint32Array | undefined, length: number): Uint32Array<ArrayBuffer> {
  const column = new Uint32Array(length);
  if (previous) {
    column.set(previous);
  }
  return column;
}

function growOptional(
  enabled: boolean,
  previous: Float64Array | undefined,
  length: number
): Float64Array | undefined {
  return enabled ? growFloat(previous, length) : undefined;
}

function growField(plan: FieldPlan, length: number, previous?: FieldColumns): FieldColumns {
  return {
    valid: growCount(previous?.valid, length),
    missing: growCount(previous?.missing, length),
    invalid: growCount(previous?.invalid, length),
    sum: growOptional(plan.sum, previous?.sum, length),
    compensation: growOptional(plan.sum, previous?.compensation, length),
    min: growOptional(plan.min, previous?.min, length),
    max: growOptional(plan.max, previous?.max, length),
  };
}

function addSum(
  sum: Float64Array,
  compensation: Float64Array,
  row: number,
  value: number
): boolean {
  const prior = sum[row];
  const next = prior + value;
  compensation[row] +=
    Math.abs(prior) >= Math.abs(value) ? prior - next + value : value - next + prior;
  sum[row] = next;
  return (
    Number.isFinite(next) &&
    Number.isFinite(compensation[row]) &&
    Number.isFinite(next + compensation[row])
  );
}

function updateField(column: FieldColumns, row: number, value: unknown): boolean {
  if (value == null) {
    column.missing[row]++;
    return true;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    column.invalid[row]++;
    return true;
  }
  const first = column.valid[row]++ === 0;
  if (column.min) {
    column.min[row] = first ? value : Math.min(column.min[row], value);
  }
  if (column.max) {
    column.max[row] = first ? value : Math.max(column.max[row], value);
  }
  return !column.sum || !column.compensation || addSum(column.sum, column.compensation, row, value);
}

function fieldBytes(plan: FieldPlan): number {
  return 12 + (plan.sum ? 16 : 0) + (plan.min ? 8 : 0) + (plan.max ? 8 : 0);
}

function checkBudget(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes > BUFFER_BUDGET) {
    throw new SpatialAnalysisError(
      'LIMIT_EXCEEDED',
      'Aggregation exceeds the 256 MiB working column budget'
    );
  }
}

export class Accumulator {
  readonly #keys = new Map<string, number>();
  readonly #bytesPerCell: number;
  readonly #outputBytesPerCell: number;
  readonly #maxRows: number;

  ix = new Float64Array(0);
  iy = new Float64Array(0);
  points = new Uint32Array(0);
  fields: FieldColumns[] = [];
  readonly memberRows: Uint32Array | undefined;
  accepted = 0;

  constructor(
    readonly plan: GridPlan,
    readonly inputCount: number
  ) {
    this.#maxRows = Math.min(inputCount, plan.maxCells);
    this.#bytesPerCell = 20 + plan.fields.reduce((bytes, field) => bytes + fieldBytes(field), 0);
    // Output columns plus the typed sort order and, if enabled, two CSR tables.
    this.#outputBytesPerCell =
      24 + 12 * plan.fields.length + 8 * plan.columns.length + (plan.members ? 8 : 0);
    const memberBytes = plan.members ? 4 * inputCount : 0;
    checkBudget(memberBytes);
    this.memberRows = plan.members ? new Uint32Array(inputCount) : undefined;
    this.fields = plan.fields.map((field) => growField(field, 0));
  }

  get size(): number {
    return this.#keys.size;
  }

  #grow(): void {
    const previous = this.points.length;
    const capacity = Math.min(this.#maxRows, previous ? 2 * previous : 256);
    checkBudget(this.#bytesPerCell * (previous + capacity) + (this.memberRows?.byteLength ?? 0));
    this.ix = growFloat(this.ix, capacity);
    this.iy = growFloat(this.iy, capacity);
    this.points = growCount(this.points, capacity);
    this.fields = this.plan.fields.map((field, index) =>
      growField(field, capacity, this.fields[index])
    );
  }

  addPoint(ix: number, iy: number, inputIndex: number, input: InputReader): void {
    const key = `${ix}:${iy}`;
    let row = this.#keys.get(key);
    if (row === undefined) {
      row = this.#insert(key, ix, iy);
    }
    this.points[row]++;
    this.accepted++;
    if (this.memberRows) {
      this.memberRows[inputIndex] = row + 1;
    }
    this.#accumulateFields(row, input, key);
  }

  #insert(key: string, ix: number, iy: number): number {
    const row = this.size;
    if (row >= this.#maxRows) {
      throw new SpatialAnalysisError('LIMIT_EXCEEDED', 'Grid exceeds maxCells', {
        path: 'limits.maxCells',
      });
    }
    if (row === this.points.length) {
      this.#grow();
    }
    this.#keys.set(key, row);
    this.ix[row] = ix;
    this.iy[row] = iy;
    return row;
  }

  #accumulateFields(row: number, input: InputReader, cellId: string): void {
    const plans = this.plan.fields;
    for (let index = 0; index < plans.length; index++) {
      const { field } = plans[index];
      if (!updateField(this.fields[index], row, input.value(field))) {
        throw new SpatialAnalysisError('NUMERIC_OVERFLOW', 'Numeric accumulation overflowed', {
          field,
          cellId,
        });
      }
    }
  }

  prepareOutput(): void {
    const memberBytes = this.memberRows ? this.memberRows.byteLength + 4 * this.accepted + 4 : 0;
    checkBudget(
      this.points.length * this.#bytesPerCell + this.size * this.#outputBytesPerCell + memberBytes
    );
  }
}

export function gather<T extends NumericColumn>(order: Uint32Array, source: T, output: T): T {
  for (let row = 0; row < order.length; row++) {
    output[row] = source[order[row]];
  }
  return output;
}
