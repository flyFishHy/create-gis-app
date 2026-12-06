import { aggregateGrid, projectLonLatToWebMercator } from '@gis-kit/spatial-analysis';
import { packFixture } from '../../../packages/spatial-analysis/test/fixture.mjs';

export function datasetURL(size, distribution) {
  return './fixture.geojson?size=' + size + '&distribution=' + distribution;
}

export function preparePacked(input) {
  return packFixture(input, projectLonLatToWebMercator);
}

export async function execute(client, mode, input, settings) {
  if (mode === 'sync') {
    const now = performance.now();
    const result = aggregateGrid(input, settings);
    return { result, timings: { aggregateMs: performance.now() - now } };
  }
  if (mode.startsWith('packed') && input.kind !== 'packed-xy') input = preparePacked(input);
  return client.aggregate(input, settings, { transferInput: mode === 'packed-transfer' });
}
