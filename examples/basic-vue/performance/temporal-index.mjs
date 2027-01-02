/* global performance */
// Only the benchmark build redirects the adapter's temporal-core import here.
import * as core from '../../../packages/temporal-core/dist/index.js';
export * from '../../../packages/temporal-core/dist/index.js';

export const stats = { compileMs: [], indexBytes: 0, cursors: 0 };
export function compileSeries(...args) {
  const start = performance.now();
  const series = core.compileSeries(...args);
  stats.compileMs.push(performance.now() - start);
  for (const entity of series.entities.values()) {
    stats.indexBytes += entity.position?.times.byteLength ?? 0;
    for (const channel of entity.attributes.values()) stats.indexBytes += channel.times.byteLength;
  }
  return series;
}

export function createCursor(...args) {
  stats.cursors++;
  return core.createCursor(...args);
}
