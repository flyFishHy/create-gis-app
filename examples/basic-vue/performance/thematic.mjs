/* global performance, setTimeout, clearTimeout, Worker, URL */
import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter } from '@gis-kit/adapter-ol';
import { createSectorWebGLPlugin } from '@gis-kit/ol-extensions-plugins';
import { generateLegendFromValues } from '@gis-kit/thematic';
import {
  convertForProbe,
  generateThematicRules,
} from '../../../packages/ui-vue/src/components/thematic-legend-rules.ts';
import { frame, geojson, longs, measureCounters, stopCounters, track } from './metrics.mjs';

const colors = [
  '#2563eb',
  '#16a34a',
  '#ca8a04',
  '#9333ea',
  '#dc2626',
  '#0891b2',
  '#db2777',
  '#4f46e5',
];
const scenarios = [
  { field: 'bucket', type: 'category', method: 'equal-interval' },
  { field: 'value', type: 'interval', method: 'equal-interval' },
  { field: 'value', type: 'interval', method: 'quantile' },
];

function parameters({ field, type, method }) {
  return {
    field,
    role: type === 'interval' ? 'numeric' : 'category',
    maxCategories: 12,
    ...(type === 'interval' ? { classification: { method, classCount: 5 } } : {}),
    data: { emptyStringAsNull: false, parseNumericStrings: false, invalidValues: [] },
    colors,
  };
}
function callWorker(worker, observations, options, transfer) {
  return new Promise((resolve, reject) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = (event) => reject(new Error(event.message));
    worker.onmessageerror = () => reject(new Error('Could not decode Worker output.'));
    track('postMessage', () => worker.postMessage({ observations, options }, transfer));
  });
}

function convertWorkerResult(result, scenario, nextId) {
  if (result.status === 'skipped') {
    const messages = {
      'too-many-categories': 'generationLimit',
      'non-numeric-values': 'generationNumeric',
    };
    return { message: messages[result.reason] ?? 'generationEmpty' };
  }
  if (scenario.type === 'interval' && result.legend.type === 'enum') {
    return { message: 'generationConstant' };
  }
  const draft = { field: scenario.field, type: scenario.type };
  return { legend: convertForProbe(result.legend, draft, [], nextId) };
}

async function measure(layer, scenario, worker, kind, startWorker) {
  const counters = measureCounters();
  await frame();
  const start = performance.now();
  const activeWorker = startWorker ? track('workerStart', startWorker) : worker;
  const observations = track('observations', () => layer.getFieldObservations(scenario.field));
  let next = 0;
  let result;
  let workerMs;
  let responseMs;
  let matched = true;
  let rulesMatched;
  let respondedDuringWork = false;
  const response = setTimeout(() => {
    respondedDuringWork = true;
    responseMs = performance.now() - start;
  });
  const heapStart = performance.memory?.usedJSHeapSize;
  let roundTripMs;
  let rules;
  if (activeWorker) {
    const options = parameters(scenario);
    const input = scenario.transfer
      ? track('pack', () => Float64Array.from(observations))
      : observations;
    const transfer = scenario.transfer ? [input.buffer] : [];
    const sent = performance.now();
    const received = await callWorker(activeWorker, input, options, transfer);
    roundTripMs = performance.now() - sent;
    workerMs = received.milliseconds;
    result = received.result;
    rules = track('conversion', () => convertWorkerResult(result, scenario, () => String(++next)));
  } else {
    result = generateThematicRules(
      observations,
      { field: scenario.field, type: scenario.type },
      [],
      colors,
      () => String(++next),
      scenario.method
    );
  }
  const end = performance.now();
  const respondedBeforeDone = respondedDuringWork;
  await frame();
  const firstFrame = performance.now() - start;
  await frame();
  clearTimeout(response);
  stopCounters();
  if (activeWorker && kind === 'cold') {
    matched =
      JSON.stringify(result) ===
      JSON.stringify(generateLegendFromValues(observations, parameters(scenario)));
    next = 0;
    const expected = generateThematicRules(
      observations,
      { field: scenario.field, type: scenario.type },
      [],
      colors,
      () => String(++next),
      scenario.method
    );
    rulesMatched = JSON.stringify(rules) === JSON.stringify(expected);
    if (!matched || !rulesMatched)
      throw new Error('Worker output differs from the synchronous output.');
  }
  return {
    ...scenario,
    kind,
    counters,
    workerMs,
    roundTripMs,
    heapStart,
    heapAfter: performance.memory?.usedJSHeapSize,
    totalMs: end - start,
    firstFrame,
    respondedBeforeDone,
    responseMs,
    matched,
    rulesMatched,
    longTasks: longs(start, end),
  };
}

function source(size, sector) {
  const data = geojson(size);
  for (const { id, properties } of data.features) {
    if (sector) {
      properties.bucket = 700 + (id % 8) * 100;
      properties.bearing = id % 360;
    } else {
      properties.repeated = id % 5;
      properties.constant = 10;
      properties.outlier = id % 257 === 0 ? 1000000 : id % 17;
      if (id % 6 !== 1) properties.mixed = [null, null, '', 'invalid', '42', 42][id % 6];
    }
  }
  return data;
}

export async function thematic(withWorker, sector = false, transfer = false) {
  const results = [];
  const sizes = transfer ? [100000, 500000] : sector ? [10000, 100000] : [10000, 100000, 500000];
  for (const size of sizes) {
    const app = createGISApp().use(createOLAdapter({ tools: false }));
    if (sector) app.use(createSectorWebGLPlugin());
    try {
      await app.init({
        layers: [
          {
            id: 'records',
            type: sector ? 'sector-webgl' : 'geojson',
            source: { type: 'inline', data: source(size, sector) },
            ...(sector ? { options: { fields: { azimuth: 'bearing', frequency: 'bucket' } } } : {}),
          },
        ],
      });
      const layer = app.layers.get('records');
      const cases = transfer
        ? scenarios
            .filter(({ type }) => type === 'interval')
            .map((scenario) => ({ ...scenario, transfer }))
        : sector
          ? scenarios.slice(0, 1)
          : [...scenarios];
      if (!sector && size === 10000) {
        for (const field of ['repeated', 'constant', 'outlier', 'mixed']) {
          cases.push({ field, type: 'interval', method: 'quantile' });
        }
        cases.push({ field: 'value', type: 'category', method: 'equal-interval' });
      }
      for (const scenario of cases) {
        let worker;
        try {
          if (withWorker) {
            const launch = () => {
              worker = new Worker(new URL('./thematic.worker.mjs', import.meta.url), {
                type: 'module',
              });
              return worker;
            };
            results.push({ size, ...(await measure(layer, scenario, undefined, 'cold', launch)) });
          }
          for (let sample = -3; sample < (size === 500000 ? 5 : 10); sample++) {
            const measured = await measure(layer, scenario, worker, worker ? 'hot' : 'sync');
            if (sample >= 0) results.push({ size, sample, ...measured });
          }
        } finally {
          worker?.terminate();
        }
      }
    } finally {
      await app.dispose();
    }
  }
  return results;
}
