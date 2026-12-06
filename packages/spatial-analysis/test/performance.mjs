import { execFileSync } from 'node:child_process';
import { cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import { summarize, verifyResult } from './benchmark-result.mjs';
import { distributions, fixture, grid, options, seed, sizes } from './fixture.mjs';

const scenarios = sizes.flatMap((size) => [
  ...distributions.flatMap((distribution) =>
    [1, 6].map((metricCount) => ({ size, distribution, metricCount }))
  ),
  { size, distribution: 'uniform', metricCount: 6, membership: true },
  { size, distribution: 'uniform', metricCount: 6, geographic: true },
  ...(size === 500_000
    ? ['clustered', 'unique'].map((distribution) => ({
        size,
        distribution,
        metricCount: 6,
        membership: true,
      }))
    : []),
]);

function measure(scenario) {
  const { size, distribution, metricCount, membership = false, geographic = false } = scenario;
  const start = performance.now();
  const { input, cellCount } = fixture(size, distribution, geographic);
  const fixtureBuildMs = performance.now() - start;
  const settings = options(metricCount, membership ? 'indices' : 'none');
  const repeat = size === 500_000 ? 10 : 5;
  const samples = [];
  let verification;
  for (let index = -1; index < repeat; index++) {
    const begin = performance.now();
    const result = aggregateGrid(input, settings);
    const elapsed = performance.now() - begin;
    const checked = verifyResult(result, { size, cellCount, membership });
    if (verification && verification.checksum !== checked.checksum)
      throw new Error('Output changed between repetitions');
    verification = checked;
    if (index >= 0) samples.push(elapsed);
  }
  return {
    size,
    distribution,
    metricCount,
    fields: metricCount === 1 ? 1 : 4,
    membership,
    geographic,
    seed,
    grid,
    mode: 'sync',
    repeat,
    warmups: 1,
    fixtureBuildMs,
    samples,
    aggregateMs: summarize(samples),
    peakRssMiB: process.resourceUsage().maxRSS / 1024,
    ...verification,
  };
}

const scenario = process.argv[2];
if (scenario !== undefined) {
  console.log(JSON.stringify(measure(scenarios[Number(scenario)])));
} else {
  const environment = {
    os: platform(),
    release: release(),
    cpu: cpus()[0]?.model,
    logicalCpu: cpus().length,
    totalRamMiB: totalmem() / 2 ** 20,
    node: process.version,
    memory: 'maxRSS in KiB, including fixture and runtime',
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  };
  console.log(JSON.stringify({ environment, grid, seed, cases: scenarios.length }));
  for (const index of scenarios.keys()) {
    const line = execFileSync(process.execPath, [fileURLToPath(import.meta.url), String(index)], {
      encoding: 'utf8',
    });
    process.stdout.write(line);
  }
}
