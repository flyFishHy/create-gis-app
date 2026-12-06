import { log } from 'node:console';
import { aggregateGrid, getGridCellMembers, readGridCell } from '@gis-kit/spatial-analysis';

const result = aggregateGrid(
  {
    kind: 'xy',
    crs: 'example:metres',
    points: [
      { x: 12, y: 8, properties: { signal: -90 } },
      { x: 84, y: 21, properties: { signal: -110 } },
      { x: -7, y: 21, properties: { signal: null } },
    ],
  },
  {
    grid: { crs: 'example:metres', cellSize: 100 },
    metrics: [{ id: 'meanSignal', field: 'signal', operation: 'avg' }],
    membership: 'indices',
  }
);
log(result.stats);
for (let row = 0; row < result.stats.cellCount; row++) {
  log(readGridCell(result, row), Array.from(getGridCellMembers(result, row) ?? []));
}
