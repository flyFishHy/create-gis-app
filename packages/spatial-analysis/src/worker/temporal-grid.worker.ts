import { SpatialAnalysisError } from '../errors.js';
import { TemporalDataset } from '../temporal/dataset.js';
import { fetchGeoJSON } from './fetch.js';
import { errorDTO } from './protocol.js';
import type { Request, Response } from './temporal-protocol.js';
import { resultBuffers } from './transfer.js';

const now = () => performance.now();
let dataset: TemporalDataset | undefined;
let lastId = 0;
async function handle(message: Request) {
  const requestId = message?.requestId;
  try {
    if (!Number.isSafeInteger(requestId) || requestId <= lastId) {
      throw invalid();
    }
    if (message.type === 'open' && lastId === 0 && requestId === 1) {
      lastId = requestId;
      await openSource(message);
      return;
    }
    if (message.type !== 'query' || !dataset) {
      throw invalid();
    }
    lastId = requestId;
    const result: Response = { type: 'result', requestId, ...dataset.measure(message.range, now) };
    sendResult(result);
  } catch (error) {
    const response: Response = { type: 'error', requestId, error: errorDTO(error) };
    postMessage(response);
  }
}
function invalid() {
  return new SpatialAnalysisError('WORKER_FAILED', 'Invalid temporal worker protocol');
}
addEventListener('message', (event: MessageEvent<Request>) => {
  void handle(event.data);
});
async function openSource(message: Extract<Request, { type: 'open' }>) {
  const { requestId } = message;
  const { input, options } = message;
  const start = now();
  const source =
    input.kind === 'geojson-url'
      ? { kind: 'geojson' as const, data: await fetchGeoJSON(input.url) }
      : input;
  const before = now();
  dataset = new TemporalDataset(source, options);
  const response: Response = {
    type: 'opened',
    requestId,
    stats: dataset.getStats(),
    indexMs: now() - before,
    ...(input.kind === 'geojson-url' ? { fetchAndParseMs: before - start } : {}),
  };
  postMessage(response);
}
function sendResult(result: Extract<Response, { type: 'result' }>) {
  const transfer = resultBuffers(result.value.result);
  const rows = result.value.sourceRowIndices;
  if (rows) {
    if (!(rows.buffer instanceof ArrayBuffer) || rows.byteLength !== rows.buffer.byteLength) {
      throw invalid();
    }
    transfer.push(rows.buffer);
  }
  postMessage(result, { transfer });
}
