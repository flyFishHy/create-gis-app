import { buildSectorSnapshot, readSectorRecords, recolorSectors } from './prepare.js';
import type { RecolorLayout } from './prepare.js';
import type { SectorDataInput, SectorFields } from '../types.js';
import type { PrepareRequest, PrepareResponse, PrepareTimings } from './snapshot.js';

interface DataSource {
  version: number;
  controller: AbortController;
  records: Promise<ReturnType<typeof readSectorRecords>>;
  timings: PrepareTimings;
}

interface DatasetLayout {
  id: number;
  source: DataSource;
  layout: RecolorLayout;
}

let latest = 0;
let candidate: DataSource | undefined;
let staged: DatasetLayout | undefined;
let committed: DatasetLayout | undefined;

async function loadRecords(
  data: SectorDataInput,
  fields: SectorFields,
  signal: AbortSignal,
  timings: PrepareTimings
) {
  let input: unknown = data;
  if (typeof data === 'string') {
    const start = performance.now();
    const response = await fetch(data, { signal });
    if (!response.ok) throw new Error(`Sector data request failed: HTTP ${response.status}.`);
    input = await response.json();
    const end = performance.now();
    timings.fetchAndParseMs = end - start;
    const resource = performance.getEntriesByName(response.url, 'resource').at(-1) as
      PerformanceResourceTiming | undefined;
    if (resource && resource.responseEnd >= start && resource.responseEnd <= end) {
      timings.fetchMs = resource.responseEnd - start;
      timings.parseMs = end - resource.responseEnd;
    }
  }
  const start = performance.now();
  const records = readSectorRecords(input, fields);
  timings.validationMs = performance.now() - start;
  return records;
}

self.addEventListener('message', async (event: MessageEvent<PrepareRequest>) => {
  const request = event.data;
  const { id } = request;
  if (request.type === 'commit') {
    if (staged?.id === id) {
      committed = staged;
      if (candidate === staged.source) candidate = undefined;
      staged = undefined;
    }
    return;
  }
  if (request.type === 'cancel') {
    if (id === latest) {
      latest = 0;
      staged = undefined;
      candidate?.controller.abort();
      candidate = undefined;
    }
    return;
  }

  latest = id;
  staged = undefined;
  try {
    if (request.type === 'recolor') {
      candidate?.controller.abort();
      candidate = undefined;
      if (!committed || committed.id !== request.base)
        throw new Error('Sector color base is unavailable.');
      const { records } = await committed.source.records;
      if (id !== latest) return;
      const start = performance.now();
      const recolor = recolorSectors(records, committed.layout, request.palette);
      const transfer = [
        recolor.representativeRow.buffer,
        ...recolor.colors.map((colors) => colors.buffer),
      ];
      self.postMessage(
        {
          id,
          recolor,
          timings: {
            recolorMs: performance.now() - start,
            sentAt: performance.timeOrigin + performance.now(),
          },
        } satisfies PrepareResponse,
        { transfer }
      );
      return;
    }

    if (request.data !== undefined) {
      candidate?.controller.abort();
      const controller = new AbortController();
      const timings = { sentAt: 0 };
      candidate = {
        version: request.source,
        controller,
        records: loadRecords(request.data, request.config.fields, controller.signal, timings),
        timings,
      };
    } else if (candidate && candidate.version !== request.source) {
      candidate.controller.abort();
      candidate = undefined;
    }
    const source = candidate?.version === request.source ? candidate : committed?.source;
    if (!source || source.version !== request.source)
      throw new Error('Sector data source is unavailable.');
    const dataset = await source.records;
    if (id !== latest) return;
    const isNewSource = source !== committed?.source;
    const timings: PrepareTimings = isNewSource ? { ...source.timings } : { sentAt: 0 };
    const start = performance.now();
    const { records, ...snapshot } = buildSectorSnapshot(
      dataset,
      request.config,
      request.filter,
      timings
    );
    timings.prepareMs = performance.now() - start - (timings.indexFinalizeMs ?? 0);
    staged = {
      id,
      source,
      layout: {
        recordOffsets: snapshot.recordOffsets.slice(),
        recordRows: snapshot.recordRows.slice(),
        chunkCounts: snapshot.chunks.map(({ colors }) => colors.length / 4),
      },
    };
    const transfer = [
      snapshot.frequency.buffer,
      snapshot.azimuth.buffer,
      snapshot.ringIndex.buffer,
      snapshot.representativeRow.buffer,
      snapshot.recordOffsets.buffer,
      snapshot.recordRows.buffer,
      snapshot.recordInstances.buffer,
      ...snapshot.chunks.flatMap(({ geometry, colors }) => [geometry.buffer, colors.buffer]),
    ];
    if (snapshot.indexBuffer) transfer.push(snapshot.indexBuffer);
    timings.sentAt = performance.timeOrigin + performance.now();
    self.postMessage(
      {
        id,
        snapshot,
        records: isNewSource ? records : undefined,
        timings,
      } satisfies PrepareResponse,
      { transfer }
    );
  } catch (error) {
    if (id === latest) {
      self.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
      } satisfies PrepareResponse);
    }
  }
});
