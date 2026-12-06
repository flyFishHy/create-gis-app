import { describe, expect, it } from 'vitest';
import { normalizeConfig, normalizeFilter } from '../src/sector/config.js';
import { prepareSectors, recolorSectors } from '../src/sector/data/prepare.js';
import { sectorGeometryStride } from '../src/sector/geometry.js';
import { locateSector } from '../src/sector/picking.js';
import {
  frequencyInputs,
  frequencyObservations,
  intervalCases,
} from '../../geojson-style-kit/test/matching-cases.js';
import { readFrequency } from '../src/sector/data/values.js';

const fields = { id: 'id', azimuth: 'heading', frequency: 'freq' };
const cell = (id: string, freq: unknown, heading: unknown, metric?: unknown) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [108.95, 34.26] },
  properties: { id, freq, heading, metric },
});
const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });

describe('prepareSectors', () => {
  it('uses the frequency observations for layout and recolor without creating invalid frequency instances', () => {
    const config = normalizeConfig({ fields });
    const input = collection(
      ...frequencyInputs.map((value, index) => cell(String(index), value, 0))
    );
    const snapshot = prepareSectors(input, config);
    expect(snapshot.records.map(({ properties }) => readFrequency(properties.freq))).toEqual(
      frequencyObservations
    );
    expect(snapshot.stats).toMatchObject({ valid: 3, skipped: 4, merged: 1, instances: 2 });
    expect([...snapshot.frequency]).toEqual([1800, 3500]);
    const recolored = recolorSectors(
      snapshot.records,
      { recordOffsets: snapshot.recordOffsets, recordRows: snapshot.recordRows, chunkCounts: [2] },
      normalizeConfig({
        fields,
        style: {
          fillColor: '#0000ff',
          legend: {
            type: 'category',
            field: 'freq',
            items: [{ value: 3500, color: '#ff0000' }],
            noData: { color: '#00ff00' },
          },
        },
      })
    );
    expect([...recolored.colors[0]]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
    expect(recolored.representativeRow).toEqual(snapshot.representativeRow);
  });

  it('keeps the native range upper endpoint open', () => {
    const endpoint = intervalCases.find(({ name }) => name === 'final endpoint')!.value;
    const config = normalizeConfig({
      fields,
      style: {
        fillColor: '#0000ff',
        legend: { type: 'range', field: 'metric', items: [{ min: 2, max: 4, color: '#ff0000' }] },
      },
    });
    const snapshot = prepareSectors(collection(cell('edge', 3500, 0, endpoint)), config);
    expect([...snapshot.chunks[0].colors]).toEqual([0, 0, 255, 255]);
  });
  it('uses identical quantization for angles offset by full turns near half steps', () => {
    const config = normalizeConfig({ fields });
    for (const [a, b] of [
      [0.15, 360.15],
      [-0.05, -360.05],
    ]) {
      const snapshot = prepareSectors(collection(cell('a', 3500, a), cell('b', 3500, b)), config);
      expect(snapshot.stats).toMatchObject({ instances: 1, merged: 1 });
    }
  });

  it('uses Unicode code points for tied IDs and counts skipped rows beyond the sample cap', () => {
    const invalidGeometry = Array.from({ length: 8 }, () => ({ type: 'Feature' }));
    const snapshot = prepareSectors(
      collection(
        cell('\u{10000}', 1, 90),
        cell('\uE000', 1, 90),
        ...invalidGeometry,
        cell('bad', 1, null)
      ),
      normalizeConfig({ fields })
    );
    expect(snapshot.records[snapshot.representativeRow[0]].id).toBe('\uE000');
    expect(snapshot.stats.skippedByReason).toEqual({ geometry: 8, fields: 1, properties: 0 });
    expect(snapshot.stats.samples).toHaveLength(8);
  });

  it('draws outer-first, merges normalized directions, and preserves all record associations', () => {
    const config = normalizeConfig({
      fields,
      style: {
        legend: {
          type: 'range',
          field: 'metric',
          items: [
            { min: -95, max: -65, color: '#f00' },
            { min: -120, max: -95, color: '#0f0' },
          ],
        },
      },
    });
    const input = collection(
      cell('z', '3500', 360, -95),
      cell('b', 3500, -360, '-95'),
      cell('a', 3500, 0, -110),
      cell('mid', 2600, 0),
      cell('outer', 1800, 0),
      cell('extra', 900, 0),
      cell('invalid', 3500, null)
    );
    const snapshot = prepareSectors(input, config);
    expect(snapshot.stats).toMatchObject({
      input: 7,
      valid: 6,
      instances: 3,
      merged: 2,
      overLimit: 1,
      skipped: 1,
    });
    expect(Array.from(snapshot.frequency)).toEqual([1800, 2600, 3500]);
    expect(Array.from(snapshot.ringIndex)).toEqual([2, 1, 0]);
    expect(Array.from(snapshot.recordOffsets)).toEqual([0, 1, 2, 5]);
    expect(Array.from(snapshot.recordRows, (row) => snapshot.records[row].id)).toEqual([
      'outer',
      'mid',
      'a',
      'b',
      'z',
    ]);
    expect(snapshot.records[snapshot.representativeRow[2]].id).toBe('b');
    expect(snapshot.records.some(({ id }) => id === 'extra')).toBe(true);
    expect(Array.from(snapshot.chunks[0].colors.slice(-4))).toEqual([255, 0, 0, 255]);
    expect(snapshot.chunks[0].geometry[2]).toBeCloseTo(160 / Math.cos((34.26 * Math.PI) / 180), 3);
  });

  it('applies the ring cap, last-angle fallback and strict categorical matching', () => {
    const snapshot = prepareSectors(
      collection(cell('a', 3500, 90, '1'), cell('b', 2600, 90, 1), cell('c', 1800, 90, 1)),
      normalizeConfig({
        fields,
        geometry: { maxRings: 2, angles: [60] },
        style: {
          legend: {
            type: 'category',
            field: 'metric',
            defaultColor: '#00f',
            items: [{ value: 1, color: '#f00' }],
          },
        },
      })
    );
    expect(Array.from(snapshot.frequency)).toEqual([2600, 3500]);
    expect(Array.from(snapshot.chunks[0].colors)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    expect(snapshot.chunks[0].geometry[5]).toBeCloseTo(Math.PI / 6);
    expect(snapshot.chunks[0].geometry[sectorGeometryStride + 5]).toBeCloseTo(Math.PI / 6);
  });

  it('uses base paint for unmatched values and separate no-data paint for missing values', () => {
    const snapshot = prepareSectors(
      collection(cell('missing', 1, 0, null), cell('unknown', 2, 0, 'other')),
      normalizeConfig({
        fields,
        style: {
          fillColor: '#00f',
          legend: {
            type: 'category',
            field: 'metric',
            noData: { color: '#f00' },
            defaultColor: '#0f0',
            items: [{ value: 'known', color: '#fff' }],
          },
        },
      })
    );
    expect(Array.from(snapshot.frequency)).toEqual([1, 2]);
    expect(Array.from(snapshot.chunks[0].colors)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  });

  it('filters before ranking and retains filtered records with stable row references', () => {
    const config = normalizeConfig({ fields });
    const records = collection(
      cell('high', 3500, 0, 7),
      cell('middle', 2600, 0, 5),
      cell('low', 1800, 0, '1'),
      cell('promoted', 900, 0, 5),
      cell('excluded', 900, 0, 99)
    );
    const filter = normalizeFilter({
      frequencies: [2600, 1800, 900],
      conditions: [
        { field: 'metric', op: 'in', values: [5, '1'] },
        { field: 'metric', op: 'range', min: 1, max: 5 },
      ],
    });
    const filtered = prepareSectors(records, config, filter);
    expect(Array.from(filtered.frequency)).toEqual([900, 1800, 2600]);
    expect(Array.from(filtered.ringIndex)).toEqual([2, 1, 0]);
    expect(Array.from(filtered.recordInstances)).toEqual([-1, 2, 1, 0, -1]);
    expect(filtered.stats).toMatchObject({ valid: 5, filtered: 2, overLimit: 0, instances: 3 });
    expect(filtered.records[0].id).toBe('high');
    expect(
      prepareSectors(records, config, normalizeFilter({ frequencies: [] })).indexBuffer
    ).toBeNull();
  });

  it('recolors existing associations and can select a different representative', () => {
    const input = collection(cell('first', 3500, 0, 20), cell('second', 3500, 0, 90));
    const original = prepareSectors(input, normalizeConfig({ fields }));
    const recolor = recolorSectors(
      original.records,
      { recordOffsets: original.recordOffsets, recordRows: original.recordRows, chunkCounts: [1] },
      normalizeConfig({
        fields,
        style: {
          legend: { type: 'range', field: 'metric', items: [{ min: 80, max: 100, color: '#f00' }] },
        },
      })
    );
    expect(original.representativeRow[0]).toBe(0);
    expect(recolor.representativeRow[0]).toBe(1);
    expect(Array.from(recolor.colors[0])).toEqual([255, 0, 0, 255]);
    expect(Array.from(original.recordRows)).toEqual([0, 1]);
  });

  it('keeps deterministic spatial chunk order and bounded local coordinates', () => {
    const config = normalizeConfig({ fields });
    const east = cell('east', 3500, 0);
    east.geometry.coordinates[0] += 2;
    const west = cell('west', 3500, 0);
    const middle = cell('middle', 3500, 0);
    middle.geometry.coordinates[0] += 1;
    const snapshot = prepareSectors(collection(east, west, middle), config);
    const reversed = prepareSectors(collection(middle, west, east), config);
    expect(snapshot.chunks).toEqual(reversed.chunks);
    expect(snapshot.chunks).toHaveLength(2);
    expect(snapshot.chunks.map(({ start }) => start)).toEqual([0, 2]);
    expect(snapshot.chunks[0].origin[0]).toBeLessThan(snapshot.chunks[1].origin[0]);
    expect(Math.abs(snapshot.chunks[0].geometry[0])).toBeLessThanOrEqual(100_000);
    expect(snapshot.chunks[0].geometry[0]).toBe(-snapshot.chunks[0].geometry[sectorGeometryStride]);
  });

  it('merges legacy grid cells without changing their relative draw order', () => {
    const south = cell('south', 3500, 0);
    south.geometry.coordinates = [0.02, 0.01];
    const north = cell('north', 3500, 0);
    north.geometry.coordinates = [0.01, 0.19];

    const snapshot = prepareSectors(collection(north, south), normalizeConfig({ fields }));
    expect(snapshot.chunks).toHaveLength(1);
    expect(Array.from(snapshot.recordInstances)).toEqual([1, 0]);
  });

  it('keeps coincident direction groups intact at the instance limit', () => {
    const features = Array.from({ length: 1667 }, (_, direction) =>
      [3500, 2600, 1800].map((frequency) =>
        cell(`${direction}-${frequency}`, frequency, direction / 10)
      )
    ).flat();
    const snapshot = prepareSectors(collection(...features), normalizeConfig({ fields }));

    expect(snapshot.chunks.map(({ start }) => start)).toEqual([0, 4998]);
    expect(snapshot.chunks.map(({ colors }) => colors.length / 4)).toEqual([4998, 3]);
    expect(snapshot.ringIndex.slice(4995)).toEqual(Uint8Array.of(2, 1, 0, 2, 1, 0));
    expect(locateSector(snapshot, 4997)).toMatchObject({ chunkIndex: 0, localIndex: 4997 });
    expect(locateSector(snapshot, 4998)).toMatchObject({ chunkIndex: 1, localIndex: 0 });
    expect(snapshot.recordInstances.slice(4998)).toEqual(Int32Array.of(5000, 4999, 4998));
  });

  it('rejects duplicate explicit IDs and overlapping legend intervals', () => {
    expect(() =>
      prepareSectors(
        collection(cell('same', 1, 0), cell('same', 2, 0)),
        normalizeConfig({ fields })
      )
    ).toThrow('Duplicate sector record ID');
    expect(() =>
      normalizeConfig({
        fields,
        style: {
          legend: {
            type: 'range',
            field: 'metric',
            items: [
              { min: 0, max: 2, color: '#000' },
              { min: 1, max: 3, color: '#fff' },
            ],
          },
        },
      })
    ).toThrow('disjoint');
  });
});
