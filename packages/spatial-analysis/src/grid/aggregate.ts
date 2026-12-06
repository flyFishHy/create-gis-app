import type { GridAggregateOptions, GridInput, GridResult } from '../types.js';
import { finalizeGrid } from './finalize.js';
import { compileGridPlan } from './metric-plan.js';
import { scanPoints } from './scan.js';

export function aggregateGrid(input: GridInput, options: GridAggregateOptions): GridResult {
  const { accumulator, outsideExtentCount } = scanPoints(input, compileGridPlan(options));
  return finalizeGrid(accumulator, outsideExtentCount);
}
