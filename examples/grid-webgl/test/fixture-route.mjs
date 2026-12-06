import { Buffer } from 'node:buffer';
import { geoJSON, gridDistributions, gridSizes, rows } from '../src/fixture.ts';

let cached;
export function gridFixtureRoute(url, request, response) {
  if (url.pathname !== '/preview/grid-data.geojson') return false;
  const size = Number(url.searchParams.get('size'));
  const distribution = url.searchParams.get('distribution');
  const step = Number(url.searchParams.get('step'));
  if (
    !gridSizes.includes(size) ||
    !gridDistributions.includes(distribution) ||
    ![25, 50, 100, 200].includes(step)
  ) {
    response.writeHead(400).end('Invalid grid fixture settings');
    return true;
  }
  const key = [size, distribution, step].join(':');
  if (cached?.key !== key) {
    cached = { key, body: Buffer.from(JSON.stringify(geoJSON(rows(size, distribution, step)))) };
  }
  response
    .writeHead(200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'no-store' })
    .end(cached.body);
  return true;
}
