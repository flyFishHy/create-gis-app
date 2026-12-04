import Flatbush from 'flatbush';
import {
  emptySectorExtent,
  extendExtent,
  sectorGeometryStride,
  writeSectorCenter,
  writeSectorExtent,
} from '../geometry.js';
import type { CellId, CellProperties, Rgba, SectorDataStats, SectorFields } from '../types.js';
import { finiteNumber, readFrequency } from './values.js';
import type {
  PrepareConfig,
  PreparedFilter,
  PrepareTimings,
  SectorChunk,
  SectorColors,
  SectorPalette,
  SectorSnapshot,
} from './snapshot.js';

const earthRadius = 6_378_137;
const radians = Math.PI / 180;
const maxLatitude = Math.atan(Math.sinh(Math.PI)) / radians;
const drawOrderGridSize = 20_000;
const maxChunkInstances = 5_000;
// With a midpoint origin this bounds center offsets to 100 km in projected units.
const maxChunkCenterSpan = 200_000;

interface DirectionGroup {
  x: number;
  y: number;
  azimuth: number;
  scale: number;
  buckets: Map<number, number[]>;
}

interface GridBucket {
  x: number;
  y: number;
  groups: DirectionGroup[];
}

function* partitionGroups(groups: readonly DirectionGroup[], maxRings: number) {
  let start = 0;
  while (start < groups.length) {
    const first = groups[start];
    let minX = first.x;
    let minY = first.y;
    let maxX = first.x;
    let maxY = first.y;
    let count = Math.min(first.buckets.size, maxRings);
    let end = start + 1;
    for (; end < groups.length; end++) {
      const group = groups[end];
      const next = Math.min(group.buckets.size, maxRings);
      const nextMinX = Math.min(minX, group.x);
      const nextMinY = Math.min(minY, group.y);
      const nextMaxX = Math.max(maxX, group.x);
      const nextMaxY = Math.max(maxY, group.y);
      if (
        count + next > maxChunkInstances ||
        nextMaxX - nextMinX > maxChunkCenterSpan ||
        nextMaxY - nextMinY > maxChunkCenterSpan
      )
        break;
      minX = nextMinX;
      minY = nextMinY;
      maxX = nextMaxX;
      maxY = nextMaxY;
      count += next;
    }

    const origin = [(minX + maxX) / 2, (minY + maxY) / 2] as const;
    yield { start, end, count, origin };
    start = end;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cellId(value: unknown): CellId | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
}

function compareIds(a: CellId, b: CellId): number {
  if (typeof a !== typeof b) return typeof a === 'number' ? -1 : 1;
  if (typeof a === 'number' || typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  let offset = 0;
  while (offset < a.length && offset < b.length) {
    const left = a.codePointAt(offset)!;
    const right = b.codePointAt(offset)!;
    if (left !== right) return left - right;
    offset += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

function normalizeAzimuth(heading: number): number {
  const scaled = Math.round(heading * 10);
  // Quantize before reducing the period to avoid cancellation near half steps.
  const tenths = Number.isSafeInteger(scaled) ? scaled : Math.round((heading % 360) * 10);
  return (((tenths % 3600) + 3600) % 3600) / 10;
}

function pointCoordinates(feature: unknown): [number, number] | undefined {
  if (!isObject(feature) || feature.type !== 'Feature' || !isObject(feature.geometry)) return;
  const { type, coordinates } = feature.geometry;
  if (type !== 'Point' || !Array.isArray(coordinates)) return;
  const [lon, lat] = coordinates;
  if (
    typeof lon !== 'number' ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180 ||
    typeof lat !== 'number' ||
    !Number.isFinite(lat) ||
    Math.abs(lat) > maxLatitude
  )
    return;
  return [lon, lat];
}

function styleBucket(
  rows: ArrayLike<number>,
  start: number,
  end: number,
  records: SectorSnapshot['records'],
  config: SectorPalette
): { row: number; color: Rgba } {
  let row = rows[start];
  const legend = config.legend;
  if (!legend) return { row, color: config.fill };
  if (legend.type === 'category') {
    const raw = records[row].properties[legend.field];
    if (raw == null) return { row, color: legend.noData ?? config.fill };
    const value = cellId(raw);
    const frequency = legend.numericFrequency ? readFrequency(raw) : undefined;
    const color =
      (value === undefined ? undefined : legend.colors.get(value)) ??
      (frequency === undefined ? undefined : legend.colors.get(frequency));
    return { row, color: color ?? config.fill };
  }

  let maxValue = -Infinity;
  for (let i = start; i < end; i++) {
    const candidate = rows[i];
    const value = finiteNumber(records[candidate].properties[legend.field]);
    if (value !== undefined && value > maxValue) {
      row = candidate;
      maxValue = value;
    }
  }
  const range = legend.ranges.find(({ min, max }) => maxValue >= min && maxValue < max);
  const noData = maxValue === -Infinity && records[row].properties[legend.field] == null;
  return { row, color: range?.color ?? (noData ? legend.noData : undefined) ?? config.fill };
}

interface SectorRecords {
  records: SectorSnapshot['records'];
  points: Float64Array;
  stats: SectorDataStats;
}

export function readSectorRecords(input: unknown, fields: SectorFields): SectorRecords {
  if (!isObject(input) || input.type !== 'FeatureCollection' || !Array.isArray(input.features)) {
    throw new TypeError('Sector data must be a GeoJSON FeatureCollection.');
  }

  const samples: SectorDataStats['samples'][number][] = [];
  const skippedByReason = { geometry: 0, fields: 0, properties: 0 };
  const stats: SectorDataStats = {
    input: input.features.length,
    valid: 0,
    skipped: 0,
    filtered: 0,
    merged: 0,
    overLimit: 0,
    instances: 0,
    chunks: 0,
    skippedByReason,
    samples,
  };
  const skip = (index: number, reason: SectorDataStats['samples'][number]['reason']) => {
    stats.skipped++;
    skippedByReason[reason]++;
    if (samples.length < 8) samples.push({ index, reason });
  };
  const records: { id: CellId; properties: CellProperties; stableId: boolean }[] = [];
  const points = new Float64Array(input.features.length * 4);
  const generated: number[] = [];
  const explicitIds = new Set<CellId>();

  for (let index = 0; index < input.features.length; index++) {
    const feature: unknown = input.features[index];
    const coordinates = pointCoordinates(feature);
    if (!coordinates || !isObject(feature)) {
      skip(index, 'geometry');
      continue;
    }
    const properties = feature.properties;
    if (!isObject(properties)) {
      skip(index, 'properties');
      continue;
    }
    const heading = finiteNumber(properties[fields.azimuth]);
    const frequency = readFrequency(properties[fields.frequency]);
    if (heading === undefined || frequency === undefined) {
      skip(index, 'fields');
      continue;
    }

    const id =
      (fields.id !== undefined ? cellId(properties[fields.id]) : undefined) ?? cellId(feature.id);
    if (id === undefined) {
      generated.push(records.length);
    } else {
      if (explicitIds.has(id)) throw new TypeError(`Duplicate sector record ID: ${id}`);
      explicitIds.add(id);
    }
    const offset = records.length * 4;
    records.push({ id: id ?? index, properties, stableId: id !== undefined });

    const lon = Math.round(coordinates[0] * 1e6) / 1e6;
    const lat = Math.max(
      -maxLatitude,
      Math.min(maxLatitude, Math.round(coordinates[1] * 1e6) / 1e6)
    );
    const azimuth = normalizeAzimuth(heading);
    points[offset] = lon;
    points[offset + 1] = lat;
    points[offset + 2] = azimuth;
    points[offset + 3] = frequency;
  }
  for (const row of generated) {
    const index = records[row].id;
    if (!explicitIds.has(index)) continue;
    let key = `@sector-row:${index}`;
    while (explicitIds.has(key)) key = `@${key}`;
    records[row].id = key;
  }
  stats.valid = records.length;
  return { records, points, stats };
}

function matchesFilter(
  frequency: number,
  properties: CellProperties,
  filter: PreparedFilter | null
) {
  if (!filter) return true;
  if (filter.frequencies && !filter.frequencies.has(frequency)) return false;
  return (
    filter.conditions?.every((condition) => {
      const value = properties[condition.field];
      if (condition.op === 'in') {
        const key = cellId(value);
        return key !== undefined && condition.values.has(key);
      }
      const number = finiteNumber(value);
      return number !== undefined && number >= condition.min && number <= condition.max;
    }) ?? true
  );
}

function writeColor(colors: Uint8Array, offset: number, color: Rgba): void {
  for (let channel = 0; channel < 4; channel++) {
    colors[offset + channel] = Math.round(color[channel] * 255);
  }
}

export function buildSectorSnapshot(
  source: SectorRecords,
  config: PrepareConfig,
  filter: PreparedFilter | null,
  timings?: PrepareTimings
): SectorSnapshot {
  const { points, records } = source;
  const stats = { ...source.stats };
  const groups = new Map<string, DirectionGroup>();
  const grids = new Map<string, GridBucket>();
  for (let row = 0; row < records.length; row++) {
    const offset = row * 4;
    const lon = points[offset];
    const lat = points[offset + 1];
    const azimuth = points[offset + 2];
    const frequency = points[offset + 3];
    if (!matchesFilter(frequency, records[row].properties, filter)) {
      stats.filtered++;
      continue;
    }
    const key = `${lon},${lat},${azimuth}`;
    let group = groups.get(key);
    if (!group) {
      const x = earthRadius * lon * radians;
      const y = earthRadius * Math.log(Math.tan(Math.PI / 4 + (lat * radians) / 2));
      group = { x, y, azimuth, scale: 1 / Math.cos(lat * radians), buckets: new Map() };
      groups.set(key, group);
      const gx = Math.floor(x / drawOrderGridSize);
      const gy = Math.floor(y / drawOrderGridSize);
      const gridKey = `${gx},${gy}`;
      const grid = grids.get(gridKey);
      if (grid) grid.groups.push(group);
      else grids.set(gridKey, { x: gx, y: gy, groups: [group] });
    }
    const rows = group.buckets.get(frequency);
    if (rows) rows.push(row);
    else group.buckets.set(frequency, [row]);
  }
  // Preserve the legacy blend and picking order while allowing chunks to span grid cells.
  const orderedGroups = [...grids.values()]
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .flatMap((grid) => grid.groups.sort((a, b) => a.x - b.x || a.y - b.y || a.azimuth - b.azimuth));
  for (const group of orderedGroups)
    stats.instances += Math.min(group.buckets.size, config.maxRings);

  const frequency = new Float64Array(stats.instances);
  const azimuth = new Float32Array(stats.instances);
  const ringIndex = new Uint8Array(stats.instances);
  const representativeRow = new Uint32Array(stats.instances);
  const recordOffsets = new Uint32Array(stats.instances + 1);
  const recordRows = new Uint32Array(stats.valid - stats.filtered);
  const recordInstances = new Int32Array(stats.valid).fill(-1);
  const index = stats.instances ? new Flatbush(stats.instances) : undefined;
  const instanceExtent = emptySectorExtent();
  const chunks: SectorChunk[] = [];
  let instance = 0;
  let recordCursor = 0;

  for (const { start, end, count, origin } of partitionGroups(orderedGroups, config.maxRings)) {
    const geometry = new Float32Array(count * sectorGeometryStride);
    const colors = new Uint8Array(count * 4);
    const extent = emptySectorExtent();
    const firstInstance = instance;
    let local = 0;
    for (let groupIndex = start; groupIndex < end; groupIndex++) {
      const group = orderedGroups[groupIndex];
      const frequencies = [...group.buckets.keys()].sort((a, b) => b - a);
      const rings = Math.min(frequencies.length, config.maxRings);
      for (let i = rings; i < frequencies.length; i++) {
        stats.overLimit += group.buckets.get(frequencies[i])!.length;
      }
      const sin = Math.sin(group.azimuth * radians);
      const cos = Math.cos(group.azimuth * radians);
      for (let ring = rings - 1; ring >= 0; ring--) {
        const rows = group.buckets.get(frequencies[ring])!;
        rows.sort((a, b) => compareIds(records[a].id, records[b].id));
        const styled = styleBucket(rows, 0, rows.length, records, config);
        const base = local * sectorGeometryStride;
        writeSectorCenter(geometry, base, group.x - origin[0], group.y - origin[1]);
        geometry[base + 2] = (config.radius + ring * config.ringGap) * group.scale;
        geometry[base + 3] = sin;
        geometry[base + 4] = cos;
        geometry[base + 5] =
          (config.angles[Math.min(ring, config.angles.length - 1)] * radians) / 2;
        writeSectorExtent(instanceExtent, origin, geometry, base);
        extendExtent(extent, instanceExtent);
        index!.add(...instanceExtent);
        writeColor(colors, local * 4, styled.color);

        stats.merged += rows.length - 1;
        frequency[instance] = frequencies[ring];
        azimuth[instance] = group.azimuth;
        ringIndex[instance] = ring;
        representativeRow[instance] = styled.row;
        recordRows.set(rows, recordCursor);
        for (const row of rows) recordInstances[row] = instance;
        recordCursor += rows.length;
        recordOffsets[++instance] = recordCursor;
        local++;
      }
    }
    chunks.push({ origin, extent, start: firstInstance, geometry, colors });
  }
  stats.chunks = chunks.length;
  if (index) {
    const start = timings ? performance.now() : 0;
    index.finish();
    if (timings) timings.indexFinalizeMs = performance.now() - start;
  }
  return {
    chunks,
    frequency,
    azimuth,
    ringIndex,
    representativeRow,
    recordOffsets,
    recordRows: recordRows.subarray(0, recordCursor),
    recordInstances,
    records,
    indexBuffer: (index?.data as ArrayBuffer | undefined) ?? null,
    stats,
  };
}

export function prepareSectors(
  input: unknown,
  config: PrepareConfig,
  filter: PreparedFilter | null = null
) {
  return buildSectorSnapshot(readSectorRecords(input, config.fields), config, filter);
}

export interface RecolorLayout {
  recordOffsets: Uint32Array;
  recordRows: Uint32Array;
  chunkCounts: readonly number[];
}

export function recolorSectors(
  records: SectorSnapshot['records'],
  layout: RecolorLayout,
  palette: SectorPalette
): SectorColors {
  const { recordOffsets, recordRows, chunkCounts } = layout;
  const representativeRow = new Uint32Array(recordOffsets.length - 1);
  let instance = 0;
  const colors = chunkCounts.map((count) => {
    const rgba = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++, instance++) {
      const styled = styleBucket(
        recordRows,
        recordOffsets[instance],
        recordOffsets[instance + 1],
        records,
        palette
      );
      representativeRow[instance] = styled.row;
      writeColor(rgba, i * 4, styled.color);
    }
    return rgba;
  });
  return { colors, representativeRow };
}
