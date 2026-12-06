// @vitest-environment node
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import type { GridResult } from '@gis-kit/spatial-analysis';
import { expect, it } from 'vitest';
import {
  gridCell,
  gridCellMembers,
  metricFields,
  observations,
  validateGridResult,
} from '../src/grid/grid-result.js';

function grid() {
  const crs = 'EPSG:3857';
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: [
        { x: -10, y: 0, properties: { load: 0 } },
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    },
    {
      grid: { crs, cellSize: 10 },
      membership: 'indices',
      metrics: [{ id: 'load', field: 'load', operation: 'avg' }],
    }
  );
}

it('validates the SDK result and exposes read-only queries including a member copy', async () => {
  const result = grid();
  await validateGridResult(result);
  expect(metricFields(result)).toEqual(['pointCount', 'load']);
  expect(observations(result, 'load')).toEqual([0, null, null]);
  expect(observations(result, 'invalid')).toBeUndefined();
  expect(gridCell(result, { ix: -1, iy: 0 })?.bounds).toEqual([-10, 0, 0, 10]);
  const members = gridCellMembers(result, { ix: -1, iy: 0 });
  expect(members).toEqual(Uint32Array.of(0));
  members?.fill(100);
  expect(result.membership?.indices[0]).toBe(0);
});

it.each<(result: GridResult) => GridResult>([
  (result) => ({ ...result, bounds: [0, 0, 20, 10] }),
  (result) => ({ ...result, ix: Float64Array.of(-1, -1, 1) }),
  (result) => ({ ...result, iy: Float64Array.of(0, 0) }),
  (result) => ({ ...result, pointCounts: Uint32Array.of(0, 1, 1) }),
  (result) => ({
    ...result,
    metrics: [{ ...result.metrics[0], values: Float64Array.of(0, Infinity, NaN) }],
  }),
  (result) => ({ ...result, metrics: [result.metrics[0], result.metrics[0]] }),
  (result) => ({
    ...result,
    membership: { offsets: Uint32Array.of(0, 1, 2, 3), indices: Uint32Array.of(0, 0, 2) },
  }),
])('rejects corrupted result variant %#', async (corrupt) => {
  await expect(validateGridResult(corrupt(grid()))).rejects.toMatchObject({
    code: 'GRID_INVALID_RESULT',
  });
});

it('rejects an already aborted operation and detached empty columns', async () => {
  const crs = 'EPSG:3857';
  const empty = aggregateGrid({ kind: 'xy', crs, points: [] }, { grid: { crs, cellSize: 10 } });
  await validateGridResult(empty);
  const controller = new AbortController();
  controller.abort();
  await expect(validateGridResult(empty, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  const detached = new Float64Array(0);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  await expect(validateGridResult({ ...empty, ix: detached })).rejects.toMatchObject({
    code: 'GRID_INVALID_RESULT',
  });
});
