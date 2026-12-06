import { generateLegendFromValues } from '@gis-kit/thematic';

self.addEventListener('message', ({ data: { observations, options } }) => {
  const started = performance.now();
  const values = observations instanceof Float64Array ? Array.from(observations) : observations;
  const result = generateLegendFromValues(values, options);
  self.postMessage({ result, milliseconds: performance.now() - started });
});
/* global self, performance */
