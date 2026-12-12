import { SpatialAnalysisError } from '../errors.js';
import type { GridBounds, GridInput } from '../types.js';
import { Accumulator } from './accumulator.js';
import { locateAxis } from './grid-spec.js';
import { createInputReader, type InputReader } from './input-reader.js';
import type { GridPlan } from './metric-plan.js';

function outside(px: number, py: number, extent: GridBounds | undefined): boolean {
  return (
    extent !== undefined && (px < extent[0] || px >= extent[2] || py < extent[1] || py >= extent[3])
  );
}

function invalid(
  plan: GridPlan,
  inputIndex: number,
  code: 'INVALID_POINT' | 'GRID_PRECISION'
): void {
  if (plan.invalidPointPolicy === 'error') {
    const message =
      code === 'INVALID_POINT'
        ? 'Invalid point coordinates'
        : 'Point cannot be assigned a representable cell';
    throw new SpatialAnalysisError(code, message, { inputIndex });
  }
}

export function scanPoints(input: GridInput, plan: GridPlan) {
  return scanReader(createInputReader(input, plan.grid.crs, plan.maxPoints), plan);
}
export function scanReader(reader: InputReader, plan: GridPlan) {
  const accumulator = new Accumulator(plan, reader.length);
  const { origin, cellSize } = plan.grid;
  let outsideExtentCount = 0;
  for (let index = 0; index < reader.length; index++) {
    if (!reader.read(index)) {
      invalid(plan, index, 'INVALID_POINT');
      continue;
    }
    if (outside(reader.x, reader.y, plan.extent)) {
      outsideExtentCount++;
      continue;
    }
    const ix = locateAxis(reader.x, origin[0], cellSize);
    const iy = locateAxis(reader.y, origin[1], cellSize);
    if (Number.isNaN(ix) || Number.isNaN(iy)) {
      invalid(plan, index, 'GRID_PRECISION');
      continue;
    }
    accumulator.addPoint(ix, iy, index, reader);
  }
  return { accumulator, outsideExtentCount };
}
