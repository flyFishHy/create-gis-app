import { createHash } from 'node:crypto';
import { aggregateGrid, getGridCellBounds } from '@gis-kit/spatial-analysis';
import { layoutGrid } from '../dist/grid/layout.js';

function fixture(size, gap) {
  const crs = 'EPSG:3857';
  const x = new Float64Array(size);
  const y = new Float64Array(size);
  for (let row = 0; row < size; row++) {
    x[row] = 50 * (((row % 1000) - 500) * gap) + 10;
    y[row] = 50 * ((Math.floor(row / 1000) - 250) * gap) + 10;
  }
  return aggregateGrid(
    { kind: 'packed-xy', crs, x, y, fields: {} },
    { grid: { crs, cellSize: 50 } }
  );
}

function checkLayout(result, layout, size) {
  if (result.stats.cellCount !== size || layout.chunks.length !== Math.ceil(size / 8192)) {
    throw new Error('Layout changed counts');
  }
  for (let index = 0; index < size; index++) {
    if (layout.rows[layout.instances[index]] !== index)
      throw new Error('Incorrect reverse row mapping');
  }
  for (const pos of [0, Math.floor(size / 2), size - 1]) {
    const row = layout.rows[pos];
    const bounds = getGridCellBounds(result.grid, { ix: result.ix[row], iy: result.iy[row] });
    if (
      !bounds.every(
        (value, col) =>
          value === layout.geometry[pos * 8 + col] + layout.geometry[pos * 8 + 4 + col]
      )
    ) {
      throw new Error('Incorrect stored bounds');
    }
  }
}

for (const size of [10000, 100000, 500000]) {
  for (const gap of [1, 500]) {
    const result = fixture(size, gap);
    const time = performance.now();
    const layout = await layoutGrid(result);
    const layoutMs = performance.now() - time;
    checkLayout(result, layout, size);
    const checksum = createHash('sha256')
      .update(new Uint8Array(layout.geometry.buffer))
      .digest('hex');
    console.log(
      JSON.stringify({
        size,
        gap,
        layoutMs,
        cellCount: result.stats.cellCount,
        chunkCount: layout.chunks.length,
        geometryBytes: layout.geometry.byteLength,
        rowMappingBytes: layout.rows.byteLength + layout.instances.byteLength,
        checksum,
      })
    );
  }
}
