import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SectorWebGLLayer } from '../src/sector/SectorWebGLLayer.js';
import { normalizeConfig } from '../src/sector/config.js';
import { prepareSectors } from '../src/sector/data/prepare.js';
import type { PrepareRequest, PrepareResponse } from '../src/sector/data/snapshot.js';
import type { CellGeoJSON, SectorDataInput } from '../src/sector/types.js';

const renderer = vi.hoisted(() => ({
  stageGeometry: vi.fn(async () => undefined),
  stageColors: vi.fn(async () => undefined),
  replace: vi.fn(),
  replaceColors: vi.fn(),
  setPaint: vi.fn(),
  clearDrawnFrame: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('../src/sector/renderer.js', () => ({
  SectorRenderer: class {
    constructor() {
      Object.assign(this, renderer);
    }
  },
  highlightForRecord: () => undefined,
}));

class WorkerDouble {
  static current: WorkerDouble;
  readonly messages: PrepareRequest[] = [];
  readonly terminate = vi.fn();
  onmessage?: (event: MessageEvent<PrepareResponse>) => void;

  constructor() {
    WorkerDouble.current = this;
  }

  postMessage(message: PrepareRequest): void {
    this.messages.push(message);
  }

  respond(response: PrepareResponse): void {
    this.onmessage?.(new MessageEvent('message', { data: response }));
  }

  snapshot(id: number, receiveRecords = true, data: SectorDataInput = sample): void {
    const { records, ...snapshot } = prepareSectors(data, normalizeConfig(options));
    this.respond({ id, snapshot, records: receiveRecords ? records : undefined });
  }
}

const options = { fields: { azimuth: 'heading', frequency: 'freq' } };
const sample: CellGeoJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'active',
      geometry: { type: 'Point', coordinates: [108.95, 34.26] },
      properties: { heading: 0, freq: 3500 },
    },
  ],
};

describe('sector update sequencing', () => {
  let layer: SectorWebGLLayer;

  beforeEach(() => {
    vi.stubGlobal('Worker', WorkerDouble);
    layer = new SectorWebGLLayer(options);
  });

  afterEach(() => {
    layer.dispose();
    vi.unstubAllGlobals();
  });

  it('carries the pending dataset and geometry through a newer style request', async () => {
    const load = layer.setData(sample).catch((error: DOMException) => error.name);
    const geometry = layer.setGeometry({ radius: 140 }).catch((error: DOMException) => error.name);
    const style = layer.setStyle({ fillColor: '#f00', fillOpacity: 0.5 });
    const worker = WorkerDouble.current;
    expect(await load).toBe('AbortError');
    expect(await geometry).toBe('AbortError');
    expect(worker.messages).toMatchObject([
      { type: 'prepare', id: 1, source: 1, data: sample },
      { type: 'prepare', id: 2, source: 1, data: undefined, config: { radius: 140 } },
      {
        type: 'prepare',
        id: 3,
        source: 1,
        data: undefined,
        config: { radius: 140, fill: [1, 0, 0, 1] },
      },
    ]);
    worker.snapshot(1);
    expect(layer.getDataStats()).toBeUndefined();
    worker.snapshot(3);
    await style;
    expect(worker.messages.at(-1)).toEqual({ type: 'commit', id: 3 });
    expect(layer.getRecord('active')).toEqual({ heading: 0, freq: 3500 });
    expect(renderer.setPaint).toHaveBeenLastCalledWith(
      expect.objectContaining({ fillOpacity: 0.5 })
    );
  });

  it('rolls configuration back after an upload failure and separates Uniform and color updates', async () => {
    const load = layer.setData(sample);
    const worker = WorkerDouble.current;
    worker.snapshot(1);
    await load;
    renderer.stageGeometry.mockRejectedValueOnce(new Error('upload failure'));
    const failed = layer.setGeometry({ radius: 300 });
    worker.snapshot(2, false);
    await expect(failed).rejects.toThrow('upload failure');
    expect(layer.getDataStats()?.instances).toBe(1);
    await layer.setStyle({ strokeWidth: 2, fillColor: 'rgb(37, 99, 235)' });
    expect(worker.messages.at(-1)).toEqual({ type: 'cancel', id: 2 });
    expect(renderer.setPaint).toHaveBeenLastCalledWith(expect.objectContaining({ width: 2 }));
    const recolor = layer.setStyle({ fillColor: '#0f0' });
    expect(worker.messages.at(-1)).toMatchObject({ type: 'recolor', id: 3, base: 1 });
    worker.respond({
      id: 3,
      recolor: { colors: [Uint8Array.of(0, 255, 0, 255)], representativeRow: Uint32Array.of(0) },
    });
    await recolor;
    expect(renderer.stageGeometry).toHaveBeenCalledTimes(2);
    expect(renderer.stageColors).toHaveBeenCalledTimes(1);
    expect(renderer.replaceColors).toHaveBeenCalledTimes(1);
    const filtered = layer.setFilter({ frequencies: [] });
    expect(worker.messages.at(-1)).toMatchObject({
      type: 'prepare',
      id: 4,
      config: { radius: 100 },
    });
    const abort = expect(filtered).rejects.toMatchObject({ name: 'AbortError' });
    layer.dispose();
    await abort;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('reports one normalized observation per accepted record regardless of render layout', async () => {
    const data = {
      type: 'FeatureCollection' as const,
      features: [
        ...[3500, '3500', 1800, 900, 600, 'invalid'].map((freq, id) => ({
          type: 'Feature',
          id,
          geometry: { type: 'Point', coordinates: [108.95, 34.26] },
          properties: { heading: 0, freq },
        })),
        null,
      ],
    };
    expect(layer.getFrequencyObservations()).toBeUndefined();
    const loading = layer.setData(data);
    const worker = WorkerDouble.current;
    worker.snapshot(1, true, data);
    await loading;
    const observations = layer.getFrequencyObservations();
    expect(observations).toEqual([3500, 3500, 1800, 900, 600]);
    expect(Object.isFrozen(observations)).toBe(true);
    expect(layer.getFrequencyValues()).toEqual([600, 900, 1800, 3500]);
    expect(layer.getDataStats()).toMatchObject({
      valid: 5,
      skipped: 2,
      merged: 1,
      overLimit: 1,
      instances: 3,
    });
    const recolor = layer.setStyle({ fillColor: '#0f0' });
    worker.respond({
      id: 2,
      recolor: { colors: [new Uint8Array(12)], representativeRow: Uint32Array.of(0, 2, 3) },
    });
    await recolor;
    expect(layer.getFrequencyObservations()).toBe(observations);
    const failed = expect(layer.setData(sample)).rejects.toThrow('load failure');
    worker.respond({ id: 3, error: 'load failure' });
    await failed;
    expect(layer.getFrequencyObservations()).toBe(observations);
  });

  it('invalidates observations after a successful replacement and releases them on disposal', async () => {
    const loading = layer.setData(sample);
    const worker = WorkerDouble.current;
    worker.snapshot(1);
    await loading;
    const original = layer.getFrequencyObservations();
    expect(original).toEqual([3500]);

    const empty = { type: 'FeatureCollection' as const, features: [] };
    const replacement = layer.setData(empty);
    expect(layer.getFrequencyObservations()).toBe(original);
    worker.snapshot(2, true, empty);
    await replacement;
    expect(layer.getFrequencyObservations()).toEqual([]);
    expect(Object.isFrozen(layer.getFrequencyObservations())).toBe(true);
    layer.dispose();
    expect(layer.getFrequencyObservations()).toBeUndefined();
  });
});
