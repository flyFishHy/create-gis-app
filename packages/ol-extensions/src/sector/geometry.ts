export type SectorExtent = [number, number, number, number];

export const sectorGeometryStride = 8;

export function writeSectorCenter(
  geometry: Float32Array,
  offset: number,
  localX: number,
  localY: number
): void {
  geometry[offset] = localX;
  geometry[offset + 1] = localY;
  geometry[offset + 6] = localX - geometry[offset];
  geometry[offset + 7] = localY - geometry[offset + 1];
}

export function emptySectorExtent(): SectorExtent {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

export function extendExtent(target: SectorExtent, source: readonly number[]): void {
  target[0] = Math.min(target[0], source[0]);
  target[1] = Math.min(target[1], source[1]);
  target[2] = Math.max(target[2], source[2]);
  target[3] = Math.max(target[3], source[3]);
}

export function writeSectorExtent(
  target: SectorExtent,
  origin: readonly [number, number],
  geometry: Float32Array,
  offset: number
): void {
  const localX = geometry[offset] + geometry[offset + 6];
  const localY = geometry[offset + 1] + geometry[offset + 7];
  const radius = geometry[offset + 2];
  const sin = geometry[offset + 3];
  const cos = geometry[offset + 4];
  const halfAngle = geometry[offset + 5];
  const edgeX = radius * Math.sin(halfAngle);
  const edgeY = radius * Math.max(0, Math.cos(halfAngle));
  const x = origin[0] + localX;
  const y = origin[1] + localY;
  const x1 = edgeY * sin - edgeX * cos;
  const x2 = edgeY * sin + edgeX * cos;
  const y1 = edgeY * cos + edgeX * sin;
  const y2 = edgeY * cos - edgeX * sin;
  const headingLength = Math.hypot(sin, cos);
  const axisThreshold = (edgeY / radius) * headingLength;
  const axisRadius = radius * headingLength;
  // Cover Float32 rounding when the shader adds a local center and its radial offset.
  const pad = Math.max(
    0.002,
    Math.abs(localX) * 2 ** -22,
    Math.abs(localY) * 2 ** -22,
    radius * 2 ** -22
  );
  target[0] = x + (-sin >= axisThreshold ? -axisRadius : Math.min(0, x1, x2)) - pad;
  target[1] = y + (-cos >= axisThreshold ? -axisRadius : Math.min(0, y1, y2)) - pad;
  target[2] = x + (sin >= axisThreshold ? axisRadius : Math.max(0, x1, x2)) + pad;
  target[3] = y + (cos >= axisThreshold ? axisRadius : Math.max(0, y1, y2)) + pad;
}

export function intersectsViewport(
  extent: readonly number[],
  viewport: readonly number[],
  padding: number
): boolean {
  return (
    extent[0] <= viewport[2] + padding &&
    extent[2] >= viewport[0] - padding &&
    extent[1] <= viewport[3] + padding &&
    extent[3] >= viewport[1] - padding
  );
}

function segmentDistance(x: number, y: number, ex: number, ey: number): number {
  const t = Math.max(0, Math.min(1, (x * ex + y * ey) / Math.max(ex * ex + ey * ey, 1e-20)));
  return Math.hypot(x - ex * t, y - ey * t);
}

export function sectorDistance(x: number, y: number, radius: number, halfAngle: number): number {
  const sine = Math.sin(halfAngle);
  const cosine = Math.max(0, Math.cos(halfAngle));
  const edgeX = radius * sine;
  const edgeY = radius * cosine;
  const radial = Math.hypot(x, y);
  const inAngle = y * sine >= Math.abs(x) * cosine;
  const arc = inAngle
    ? Math.abs(radial - radius)
    : Math.min(Math.hypot(x - edgeX, y - edgeY), Math.hypot(x + edgeX, y - edgeY));
  const boundary = Math.min(
    arc,
    segmentDistance(x, y, edgeX, edgeY),
    segmentDistance(x, y, -edgeX, edgeY)
  );
  return inAngle && radial <= radius ? -boundary : boundary;
}
