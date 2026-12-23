import type { GridResult } from '@gis-kit/spatial-analysis';
import { gridTimeSlice } from './time-slice.js';
import {
  EDGE_BOTTOM,
  EDGE_FLAGS_WORD,
  EDGE_LEFT,
  EDGE_LB,
  EDGE_LT,
  EDGE_RB,
  EDGE_RT,
  EDGE_MASK,
  EDGE_RIGHT,
  EDGE_TOP,
  PALETTE_WORDS,
  RULE_WORD,
  SAME_RULE_SHIFT,
} from './grid-palette-format.js';

interface EdgeColumns {
  readonly ix: GridResult['ix'];
  readonly iy: GridResult['iy'];
  readonly instances: Uint32Array;
  readonly words: Uint32Array;
}

function flag(side: number, sameRule: boolean): number {
  return sameRule ? side | (side << SAME_RULE_SHIFT) : side;
}

function linkEdge(
  { instances, words }: EdgeColumns,
  first: number,
  second: number,
  [side, opposite]: readonly [number, number]
): void {
  const from = instances[first] * PALETTE_WORDS;
  const to = instances[second] * PALETTE_WORDS;
  const same = words[from + RULE_WORD] === words[to + RULE_WORD];
  words[from + EDGE_FLAGS_WORD] |= flag(side, same);
  words[to + EDGE_FLAGS_WORD] |= flag(opposite, same);
}

const horizontal = [EDGE_RIGHT, EDGE_LEFT] as const;
const northLinks = [
  [0, [EDGE_TOP, EDGE_BOTTOM]],
  [1, [EDGE_RT, EDGE_LB]],
  [-1, [EDGE_LT, EDGE_RB]],
] as const;

async function linkHorizontal(columns: EdgeColumns, signal?: AbortSignal): Promise<void> {
  const { ix, iy } = columns;
  const slice = gridTimeSlice(signal);
  for (let row = 1; row < ix.length; row++) {
    const pause = slice.pause(row);
    if (pause) {
      await pause;
    }
    const left = row - 1;
    if (iy[row] === iy[left] && ix[row] === ix[left] + 1) {
      linkEdge(columns, left, row, horizontal);
    }
  }
}

async function linkNorth(
  columns: EdgeColumns,
  [dx, pair]: (typeof northLinks)[number],
  signal?: AbortSignal
): Promise<void> {
  const { ix, iy } = columns;
  const slice = gridTimeSlice(signal);
  let lower = 0;
  let upper = 0;
  let step = 0;
  // Translating the lower stream one row north preserves its sorted order.
  while (lower < ix.length && upper < ix.length) {
    const pause = slice.pause(step++);
    if (pause) {
      await pause;
    }
    const order = iy[upper] - (iy[lower] + 1) || ix[upper] - (ix[lower] + dx);
    if (order === 0) {
      linkEdge(columns, lower++, upper++, pair);
    } else if (order < 0) {
      upper++;
    } else {
      lower++;
    }
  }
}

/** Write both masks into a fresh palette with zeroed flags and complete rule words. */
export async function buildGridEdgeFlags(
  result: Pick<GridResult, 'ix' | 'iy'>,
  instances: Uint32Array,
  words: Uint32Array,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  const { ix, iy } = result;
  const columns = { ix, iy, instances, words };
  await linkHorizontal(columns, signal);
  for (const link of northLinks) {
    signal?.throwIfAborted();
    await linkNorth(columns, link, signal);
  }
  signal?.throwIfAborted();
}

export function sharedEdgeMask(flags: number, filter: number): number {
  return (filter === 0 ? flags : flags >>> SAME_RULE_SHIFT) & EDGE_MASK;
}
