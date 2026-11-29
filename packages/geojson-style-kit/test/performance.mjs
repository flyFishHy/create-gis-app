import { spawnSync } from 'node:child_process';
import { log } from 'node:console';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  extractDataRecords,
  generateLegend,
  generateLegendFromRecords,
  generateLegends,
} from '@gis-kit/thematic';

const sizes = [10_000, 100_000, 500_000];
const scenarios = [
  'single',
  'batch',
  'high-cardinality',
  'nested-low-filter',
  'nested-high-filter',
];

function flatFixture(size, highCardinality) {
  return {
    type: 'FeatureCollection',
    features: Array.from({ length: size }, (_, index) => ({
      type: 'Feature',
      geometry: null,
      properties: {
        id: index,
        value: highCardinality ? index : index % 256,
        status: index % 4,
        score: index % 30,
      },
    })),
  };
}

function nestedFixture(size) {
  return {
    type: 'FeatureCollection',
    features: Array.from({ length: size / 10 }, (_, index) => ({
      type: 'Feature',
      geometry: null,
      properties: {
        series: Object.fromEntries(
          Array.from({ length: 10 }, (_, time) => [
            String(time),
            { [time === 9 ? 'other' : 'value']: index * 10 + time },
          ])
        ),
      },
    })),
  };
}

function runScenario(scenario, size) {
  const nested = scenario.startsWith('nested');
  const start = performance.now();
  const fixture = nested ? nestedFixture(size) : flatFixture(size, scenario === 'high-cardinality');
  const buildDone = performance.now();
  let extraction;
  if (nested) {
    const where = { metric: { eq: 'value' } };
    if (scenario === 'nested-high-filter') where.time = { eq: '0' };
    extraction = extractDataRecords(fixture, {
      name: 'value',
      path: ['properties', 'series'],
      iterate: [
        { over: 'entries', keyAs: 'time' },
        { over: 'entries', keyAs: 'metric' },
      ],
      metricKey: 'metric',
      where,
    });
  }
  const extractDone = performance.now();
  const result = extraction
    ? generateLegendFromRecords(extraction)
    : scenario === 'batch'
      ? generateLegends(fixture)
      : generateLegend(fixture, 'value');
  const finish = performance.now();
  const generated =
    'legends' in result ? Object.keys(result.legends).length > 0 : result.status === 'generated';
  if (
    !generated ||
    (extraction &&
      extraction.statistics.recordCount + extraction.statistics.filteredRecordCount !== size)
  ) {
    throw new Error('Unexpected benchmark result for ' + scenario);
  }
  log(
    JSON.stringify({
      scenario,
      size,
      features: fixture.features.length,
      candidates: nested ? size : null,
      records: extraction?.statistics.recordCount ?? null,
      filtered: extraction?.statistics.filteredRecordCount ?? null,
      buildMs: Math.round(buildDone - start),
      extractMs: extraction ? Math.round(extractDone - buildDone) : null,
      analyzeMs: Math.round(finish - extractDone),
      peakRssMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
    })
  );
}

const [scenario, requestedSize] = process.argv.slice(2);
if (scenario) {
  runScenario(scenario, Number(requestedSize));
} else {
  for (const count of sizes) {
    for (const name of scenarios) {
      const result = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), name, String(count)],
        { encoding: 'utf8' }
      );
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || 'Benchmark process failed.');
      log(result.stdout.trimEnd());
    }
  }
}
