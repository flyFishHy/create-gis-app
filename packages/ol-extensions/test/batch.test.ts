import { describe, expect, it } from 'vitest';
import { packSectors } from '../src/sector/batch.js';
import { sectorGeometryStride } from '../src/sector/geometry.js';
import type { SectorInstance } from '../src/sector/types.js';

const instance: SectorInstance = {
  center: [12_127_000.25, 4_066_000.5],
  radius: 120,
  azimuth: 0,
  angle: 60,
  color: [1, 0.5, 0, 0.75],
};

describe('packSectors', () => {
  it('retains sub-meter offsets and input order with north and east headings', () => {
    const { geometry, colors } = packSectors(
      [instance, { ...instance, azimuth: 90, radius: 85 }],
      [12_127_000, 4_066_000]
    );
    expect(Array.from(geometry.slice(0, 5))).toEqual([0.25, 0.5, 120, 0, 1]);
    expect(geometry[5]).toBeCloseTo(Math.PI / 6);
    expect(Array.from(colors.slice(0, 4))).toEqual([255, 128, 0, 191]);
    expect(Array.from(geometry.slice(sectorGeometryStride, sectorGeometryStride + 4))).toEqual([
      0.25, 0.5, 85, 1,
    ]);
    expect(geometry[sectorGeometryStride + 4]).toBeCloseTo(0);
  });

  it('rejects invalid apertures and radii before upload', () => {
    expect(() => packSectors([{ ...instance, angle: 181 }], instance.center)).toThrow(RangeError);
    expect(() => packSectors([{ ...instance, radius: 0 }], instance.center)).toThrow(RangeError);
  });
});
