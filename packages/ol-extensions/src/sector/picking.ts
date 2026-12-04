import type Flatbush from 'flatbush';
import type { Pixel } from 'ol/pixel.js';
import type { SectorSnapshot } from './data/snapshot.js';
import { sectorDistance, sectorGeometryStride } from './geometry.js';
import type { readSectorFrame } from './ol-frame.js';
import type { SectorPickHit, SectorPickOptions } from './types.js';

export interface DrawnFrame {
  view: ReturnType<typeof readSectorFrame>;
  visibleChunks: Uint8Array;
}

export function locateSector(snapshot: SectorSnapshot, instanceId: number) {
  const { chunks } = snapshot;
  let left = 0;
  let right = chunks.length;
  while (right - left > 1) {
    const middle = Math.floor((left + right) / 2);
    if (chunks[middle].start <= instanceId) left = middle;
    else right = middle;
  }
  const chunk = chunks[left];
  return { chunkIndex: left, chunk, localIndex: instanceId - chunk.start };
}

export function pickSectors(
  snapshot: SectorSnapshot,
  index: Flatbush,
  frame: DrawnFrame,
  pixel: Pixel,
  tolerance: number,
  strokeWidth: number,
  overlap: SectorPickOptions['overlap'],
  fillOpacity = 1
): SectorPickHit[] {
  const { view, visibleChunks } = frame;
  const [px, py] = pixel;
  if (!(px >= 0 && px < view.width && py >= 0 && py < view.height)) return [];

  const [a, b, c, d] = view.linear;
  const [e, f] = view.translate;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || det === 0) return [];
  const x = (d * (px - e) - c * (py - f)) / det;
  const y = (a * (py - f) - b * (px - e)) / det;
  const clip = view.clip;
  if (clip && (x < clip[0] || x > clip[2] || y < clip[1] || y > clip[3])) return [];

  const strokeHalf = strokeWidth / 2;
  const pad = (tolerance + strokeHalf) * view.resolution;
  const strokePad = strokeHalf * view.resolution;
  const candidates = clip
    ? index.search(
        Math.max(x - pad, clip[0] - strokePad),
        Math.max(y - pad, clip[1] - strokePad),
        Math.min(x + pad, clip[2] + strokePad),
        Math.min(y + pad, clip[3] + strokePad)
      )
    : index.search(x - pad, y - pad, x + pad, y + pad);
  // The insertion/array index is also the ordinary GPU draw order.
  candidates.sort((left, right) => right - left);
  const hits: SectorPickHit[] = [];
  for (const instanceId of candidates) {
    const { chunkIndex, chunk, localIndex } = locateSector(snapshot, instanceId);
    if (!visibleChunks[chunkIndex]) continue;
    const fillVisible = fillOpacity > 0 && chunk.colors[localIndex * 4 + 3] > 0;
    if (!fillVisible && strokeHalf === 0) continue;

    const offset = localIndex * sectorGeometryStride;
    const { geometry, origin } = chunk;
    const dx = x - origin[0] - geometry[offset] - geometry[offset + 6];
    const dy = y - origin[1] - geometry[offset + 1] - geometry[offset + 7];
    const sine = geometry[offset + 3];
    const cosine = geometry[offset + 4];
    const headingScale = (sine * sine + cosine * cosine) * view.resolution;
    const distance = sectorDistance(
      (dx * cosine - dy * sine) / headingScale,
      (dx * sine + dy * cosine) / headingScale,
      geometry[offset + 2] / view.resolution,
      geometry[offset + 5]
    );
    if (
      !(fillVisible && distance <= tolerance) &&
      !(strokeHalf > 0 && Math.abs(distance) <= strokeHalf + tolerance)
    )
      continue;

    const representative = snapshot.representativeRow[instanceId];
    const hit = (row: number): SectorPickHit => ({
      instanceId,
      recordId: snapshot.records[row].id,
      frequency: snapshot.frequency[instanceId],
      ringIndex: snapshot.ringIndex[instanceId],
      azimuth: snapshot.azimuth[instanceId],
      properties: snapshot.records[row].properties,
      representative: row === representative,
    });
    hits.push(hit(representative));
    if (overlap === 'topmost') break;
    for (
      let i = snapshot.recordOffsets[instanceId];
      i < snapshot.recordOffsets[instanceId + 1];
      i++
    ) {
      const row = snapshot.recordRows[i];
      if (row !== representative) hits.push(hit(row));
    }
  }
  return hits;
}
