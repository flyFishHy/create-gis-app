// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SpatialAnalysisError } from '@gis-kit/spatial-analysis';
import { grid, oracleGroups, points } from './oracle.js';

describe('spatial SDK entry and reference data', () => {
  it('imports under Node and preserves structured diagnostics', () => {
    const error = new SpatialAnalysisError('INVALID_POINT', 'Invalid coordinates', {
      inputIndex: 5,
    });
    expect(error).toMatchObject({
      name: 'SpatialAnalysisError',
      code: 'INVALID_POINT',
      details: { inputIndex: 5 },
    });
  });

  it('validates empty and hand-calculated oracle groups', () => {
    expect(oracleGroups([], { grid }).size).toBe(0);
    expect(oracleGroups(points, { grid })).toEqual(
      new Map([
        ['0:0', [0, 1, 2, 6]],
        ['1:0', [3]],
        ['-1:0', [4]],
      ])
    );
  });
});
