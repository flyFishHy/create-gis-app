import {
  aggregateGrid,
  type GridInput,
  type GridResult,
  type GridAggregateOptions,
} from '@gis-kit/spatial-analysis';
import { createGridWorkerClient, type GridWorkerClient } from '@gis-kit/spatial-analysis/worker';

export function validatePackageDeclarations(
  input: GridInput,
  options: GridAggregateOptions
): GridResult {
  return aggregateGrid(input, options);
}

export const workerFactory: () => GridWorkerClient = createGridWorkerClient;
