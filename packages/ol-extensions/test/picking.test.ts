import Flatbush from 'flatbush';
import { describe, expect, it } from 'vitest';
import { packSectors } from '../src/sector/batch.js';
import { normalizeConfig } from '../src/sector/config.js';
import { prepareSectors } from '../src/sector/data/prepare.js';
import { intersectsViewport, sectorDistance } from '../src/sector/geometry.js';
import { pickSectors } from '../src/sector/picking.js';
import type { DrawnFrame } from '../src/sector/picking.js';

function cell(id: string, frequency: number, metric: number, longitude = 0) {
  return {
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [longitude, 0] },
    properties: { heading: 0, frequency, metric },
  };
}

function setup() {
  const config = normalizeConfig({
    fields: { azimuth: 'heading', frequency: 'frequency' },
    style: {
      legend: { type: 'range', field: 'metric', items: [{ min: 0, max: 100, color: '#f00' }] },
    },
  });
  const snapshot = prepareSectors(
    {
      type: 'FeatureCollection',
      features: [
        cell('inner-other', 3500, 20),
        cell('inner-representative', 3500, 90),
        cell('middle', 2600, 10),
        cell('outer', 1800, 10),
        cell('extra', 900, 10),
        cell('far', 3500, 10, 2),
      ],
    },
    config
  );
  const index = Flatbush.from(snapshot.indexBuffer!);
  const frame: DrawnFrame = {
    view: {
      width: 400,
      height: 400,
      pixelRatio: 2,
      mapId: 'fixture',
      resolution: 1,
      opacity: 1,
      linear: [1, 0, 0, -1],
      translate: [200, 200],
      extent: [-200, -200, 200, 200],
      clip: undefined,
      emptyClip: false,
    },
    visibleChunks: Uint8Array.of(1, 0),
  };
  return { snapshot, index, frame };
}

describe('sector clipping and picking', () => {
  it('keeps a visible arc with its center off-screen and accounts for stroke padding', () => {
    const instance = {
      center: [-25, 0] as const,
      radius: 50,
      angle: 30,
      azimuth: 90,
      color: [1, 1, 1, 1] as const,
    };
    const east = packSectors([instance], [0, 0]);
    const west = packSectors([{ ...instance, azimuth: 270 }], [0, 0]);
    expect(intersectsViewport(east.extent, [0, -10, 40, 10], 0)).toBe(true);
    expect(intersectsViewport(west.extent, [0, -10, 40, 10], 0)).toBe(false);
    expect(intersectsViewport(east.extent, [26, -10, 40, 10], 0)).toBe(false);
    expect(intersectsViewport(east.extent, [26, -10, 40, 10], 2)).toBe(true);
  });

  it('returns overlap in reverse draw order, with the representative and grouped records first', () => {
    const { snapshot, index, frame } = setup();
    const all = pickSectors(snapshot, index, frame, [200, 160], 0, 1, 'all');
    expect(all.map(({ recordId }) => recordId)).toEqual([
      'inner-representative',
      'inner-other',
      'middle',
      'outer',
    ]);
    expect(all.map(({ instanceId }) => instanceId)).toEqual([2, 2, 1, 0]);
    expect(all.map(({ representative }) => representative)).toEqual([true, false, true, true]);
    expect(pickSectors(snapshot, index, frame, [200, 160], 0, 1, 'topmost')).toEqual(
      all.slice(0, 1)
    );
    expect(snapshot.recordInstances[0]).toBe(snapshot.recordInstances[1]);
    expect(snapshot.recordInstances[4]).toBe(-1);
  });

  it('keeps visible geometry and topmost order across a chunk boundary', () => {
    const { frame } = setup();
    const snapshot = prepareSectors(
      {
        type: 'FeatureCollection',
        features: [
          cell('east', 3500, 10, 0.004),
          cell('anchor', 3500, 10, -1.8),
          cell('west', 3500, 10, -0.004),
        ],
      },
      normalizeConfig({
        fields: { azimuth: 'heading', frequency: 'frequency' },
        geometry: { radius: 2000 },
      })
    );
    const index = Flatbush.from(snapshot.indexBuffer!);
    const viewport = [-200, 800, 200, 1200];
    frame.view.extent = viewport;
    frame.view.translate = [200, 1200];
    expect(snapshot.chunks.map(({ start }) => start)).toEqual([0, 2]);
    frame.visibleChunks = Uint8Array.from(snapshot.chunks, ({ extent }) =>
      Number(intersectsViewport(extent, viewport, 0))
    );
    expect(frame.visibleChunks).toEqual(Uint8Array.of(1, 1));
    const hits = pickSectors(snapshot, index, frame, [200, 200], 0, 0, 'all');
    expect(hits.map(({ recordId }) => recordId)).toEqual(['east', 'west']);
    expect(pickSectors(snapshot, index, frame, [200, 200], 0, 0, 'topmost')).toEqual(
      hits.slice(0, 1)
    );
    frame.visibleChunks[1] = 0;
    expect(pickSectors(snapshot, index, frame, [200, 200], 0, 0, 'topmost')).toEqual(hits.slice(1));
  });

  it('picks the tip of a distant-in-chunk sector at high zoom', () => {
    const east = cell('east', 3500, 10, 108.939813);
    const west = cell('west', 3500, 10, 107.191543);
    const snapshot = prepareSectors(
      { type: 'FeatureCollection', features: [west, east] },
      normalizeConfig({ fields: { azimuth: 'heading', frequency: 'frequency' } })
    );
    expect(snapshot.chunks).toHaveLength(1);
    const index = Flatbush.from(snapshot.indexBuffer!);
    const { frame } = setup();
    const centerX = (6_378_137 * east.geometry.coordinates[0] * Math.PI) / 180;
    const resolution = 0.001;
    frame.view.resolution = resolution;
    frame.view.linear = [1 / resolution, 0, 0, -1 / resolution];
    frame.view.translate = [200 - centerX / resolution, 200];
    frame.visibleChunks = Uint8Array.of(1);
    const hits = pickSectors(snapshot, index, frame, [200, 199], 0, 0, 'topmost');
    expect(hits.map(({ recordId }) => recordId)).toEqual(['east']);
  });

  it('uses CSS pixels after rotation and honors clipping and visible chunks', () => {
    const { snapshot, index, frame } = setup();
    frame.view.linear = [0, 1, 1, 0];
    expect(pickSectors(snapshot, index, frame, [240, 200], 0, 1, 'all')).toHaveLength(4);
    frame.view.clip = [-10, -10, 10, 30];
    expect(pickSectors(snapshot, index, frame, [240, 200], 20, 1, 'all')).toEqual([]);
    frame.view.clip = [-10, -20, 10, -1];
    expect(pickSectors(snapshot, index, frame, [199, 200], 3, 1, 'all')).toEqual([]);
    frame.view.clip = undefined;
    frame.visibleChunks.fill(0);
    expect(pickSectors(snapshot, index, frame, [240, 200], 0, 1, 'all')).toEqual([]);
  });

  it('picks only the stroke of transparent instances and handles tangent geometry', () => {
    const { snapshot, index, frame } = setup();
    expect(pickSectors(snapshot, index, frame, [200, 160], 0, 1, 'all', 0)).toEqual([]);
    expect(pickSectors(snapshot, index, frame, [200, 100], 0, 1, 'all', 0)).toHaveLength(2);
    expect(pickSectors(snapshot, index, frame, [200, 100], 0, 0, 'all', 0)).toEqual([]);
    expect(sectorDistance(25, 0, 50, Math.PI / 2)).toBeCloseTo(0);
    expect(sectorDistance(0, 20, 50, 1e-6)).toBeLessThan(0);
    expect(sectorDistance(0, 50, 50, Math.PI / 6)).toBeCloseTo(0);
  });
});
