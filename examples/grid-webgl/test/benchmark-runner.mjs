import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { cpus, totalmem, platform, release } from 'node:os';
import { parseArgs } from 'node:util';
import { gridDistributions, gridSizes, gridSeed } from '../src/fixture.ts';
import { awaitBrowser, serveGridDist, withChrome } from './chromium.mjs';
import { gridFixtureRoute } from './fixture-route.mjs';

const { values } = parseArgs({
  options: {
    chrome: { type: 'string' },
    size: { type: 'string' },
    distribution: { type: 'string' },
    dpr: { type: 'string' },
    'stroke-matrix': { type: 'boolean' },
    'stroke-width': { type: 'string' },
  },
});
const strokeMatrix = values['stroke-matrix'];
const widths = strokeMatrix ? [1, 2] : [Number(values['stroke-width'] ?? 0)];
const defaultSizes = strokeMatrix ? [500_000] : gridSizes;
const defaultDistributions = strokeMatrix
  ? gridDistributions.filter((item) => item !== 'clustered')
  : gridDistributions;
const sizes = values.size === undefined ? defaultSizes : [Number(values.size)];
const distributions =
  values.distribution === undefined ? defaultDistributions : [values.distribution];
const ratios = values.dpr === undefined ? [1, 2] : [Number(values.dpr)];
if (
  !sizes.every((n) => gridSizes.includes(n)) ||
  !distributions.every((n) => gridDistributions.includes(n)) ||
  !widths.every((n) => [0, 1, 2].includes(n)) ||
  !ratios.every((n) => [1, 2].includes(n))
)
  throw new Error('Unsupported benchmark case filter');
const limited = Boolean(values.size || values.distribution || values.dpr || strokeMatrix);
const modes = ratios.flatMap((dpr) => widths.map((strokeWidth) => ({ dpr, strokeWidth })));
const service = await serveGridDist(gridFixtureRoute);
try {
  await withChrome(service.origin + '/preview/benchmark.html', values, async (client) => {
    await awaitBrowser(client, 'runGridBenchmark');
    const environment = {
      browser: await client.send('Browser.getVersion'),
      cpu: cpus()[0]?.model,
      logicalCpu: cpus().length,
      ramBytes: totalmem(),
      os: platform(),
      release: release(),
      node: process.version,
      seed: gridSeed,
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      viewport: [1280, 720],
      warmupFrames: 30,
      sampleFrames: 120,
      repeat: 3,
      gridCellSize: 50,
    };
    console.log(JSON.stringify({ environment }));
    for (const size of sizes) {
      for (const distribution of distributions) {
        if (!limited && size === 10_000 && distribution === 'wide-sparse') continue;
        for (const mode of modes) {
          const args = JSON.stringify({ size, distribution, ...mode });
          const row = await client.evaluate('runGridBenchmark(' + args + ')');
          console.log(JSON.stringify(row));
          process.stderr.write('Finished ' + args + '\n');
        }
      }
    }
    const cycles = limited ? undefined : await client.evaluate('runGridResourceCycles()');
    if (client.exceptions.length) throw new Error(client.exceptions.join('\n'));
    if (cycles) console.log(JSON.stringify({ cycles }));
  });
} finally {
  service.close();
}
