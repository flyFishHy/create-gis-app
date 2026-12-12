import { fetchGeoJSON } from './fetch.js';
import { aggregateGrid } from '../index.js';
import { errorDTO } from './protocol.js';
import type { AggregateRequest, AggregateResponse } from './protocol.js';
import { resultBuffers } from './transfer.js';

async function run({ input, options, requestId }: AggregateRequest): Promise<void> {
  try {
    const begin = performance.now();
    const source =
      input.kind === 'geojson-url'
        ? { kind: 'geojson' as const, data: await fetchGeoJSON(input.url) }
        : input;
    const computeStart = performance.now();
    const result = aggregateGrid(source, options);
    const response: AggregateResponse = {
      type: 'result',
      requestId,
      result,
      computeMs: performance.now() - computeStart,
      ...(input.kind === 'geojson-url' ? { fetchAndParseMs: computeStart - begin } : {}),
    };
    postMessage(response, { transfer: resultBuffers(result) });
  } catch (error) {
    const response: AggregateResponse = { type: 'error', requestId, error: errorDTO(error) };
    postMessage(response);
  }
}

addEventListener('message', (event: MessageEvent<AggregateRequest>) => {
  if (event.data?.type === 'aggregate') {
    void run(event.data);
  }
});
