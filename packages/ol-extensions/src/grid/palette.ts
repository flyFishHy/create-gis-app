import type { GridResult } from '@gis-kit/spatial-analysis';
import { buildGridEdgeFlags } from './grid-edges.js';
import { COLOR_OFFSET, PALETTE_STRIDE, PALETTE_WORDS, RULE_WORD } from './grid-palette-format.js';
import { colorBytes, normalizeGridStyle } from './grid-style.js';
import type { NormalGridStyle, Rgba8 } from './grid-style.js';
import type { GridCategoryRule, GridIntervalRule, GridStyle } from './types.js';
import { GridRenderError } from './types.js';
import type { GridLayout } from './layout.js';
import { gridTimeSlice } from './time-slice.js';

export { PALETTE_STRIDE } from './grid-palette-format.js';

interface PaletteEntry {
  readonly id: number;
  readonly color: Rgba8;
}

export interface CompiledGridPalette {
  readonly ruleIds: ReadonlyMap<string, number>;
  readonly field: string;
  match(value: number): PaletteEntry;
}

interface Interval extends PaletteEntry {
  readonly min: number;
  readonly max: number;
  readonly includeMax: boolean;
}

function invalidPalette(message: string): never {
  throw new GridRenderError('GRID_INVALID_STYLE', message);
}

function registerRule(registry: Map<string, number>, id: string): number {
  if (typeof id !== 'string' || !id.trim() || registry.has(id)) {
    invalidPalette('Grid legend rule IDs must be non-empty and unique');
  }
  const index = registry.size + 1;
  registry.set(id, index);
  return index;
}

function compileCategory(
  items: readonly GridCategoryRule[],
  registry: Map<string, number>,
  fill: Rgba8
) {
  const lookup = new Map<number, PaletteEntry>();
  for (const rule of items) {
    const id = registerRule(registry, rule?.id);
    const color = rule.color === undefined ? fill : colorBytes(rule.color);
    if (!Array.isArray(rule.values) || rule.values.length === 0) {
      invalidPalette('Each category needs numeric values');
    }
    for (const value of rule.values) {
      if (!Number.isFinite(value) || lookup.has(value)) {
        invalidPalette('Grid category values must be finite and distinct');
      }
      lookup.set(value, { id, color });
    }
  }
  return (value: number) => lookup.get(value);
}

function interval(rule: GridIntervalRule, registry: Map<string, number>): Interval {
  const id = registerRule(registry, rule?.id);
  const { min, max, color, includeMax = false } = rule;
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min >= max ||
    typeof includeMax !== 'boolean'
  ) {
    invalidPalette('Each grid interval must have finite, increasing limits');
  }
  return { id, min, max, includeMax, color: colorBytes(color) };
}

function matchInterval(sorted: readonly Interval[], value: number): Interval | undefined {
  let lower = 0;
  let upper = sorted.length;
  while (lower < upper) {
    const mid = Math.floor((lower + upper) / 2);
    if (value < sorted[mid].min) {
      upper = mid;
    } else {
      lower = mid + 1;
    }
  }
  const match = sorted[lower - 1];
  return match && (value < match.max || (value === match.max && match.includeMax))
    ? match
    : undefined;
}

function compileIntervals(ranges: readonly GridIntervalRule[], registry: Map<string, number>) {
  const sorted = Array.from(ranges, (rule) => interval(rule, registry)).sort(
    (left, right) => left.min - right.min
  );
  for (let index = 1; index < sorted.length; index++) {
    const before = sorted[index - 1];
    const next = sorted[index];
    if (before.max > next.min || (before.max === next.min && before.includeMax)) {
      invalidPalette('Grid intervals must not overlap');
    }
  }
  return (value: number) => matchInterval(sorted, value);
}

export function compileGridPalette(style: NormalGridStyle): CompiledGridPalette {
  const { legend, fill } = style;
  const ruleIds = new Map<string, number>();
  const unmatched = { color: fill, id: 0 };
  if (!legend) {
    return { field: 'pointCount', ruleIds, match: () => unmatched };
  }
  const lookup =
    legend.type === 'category'
      ? compileCategory(legend.items, ruleIds, fill)
      : compileIntervals(legend.ranges, ruleIds);
  const noData = {
    id: ruleIds.size + 1,
    color: legend.noData?.color === undefined ? fill : colorBytes(legend.noData.color),
  };
  return {
    field: legend.field,
    ruleIds,
    match(value) {
      return Number.isNaN(value) ? noData : (lookup(value) ?? unmatched);
    },
  };
}

function selectColumn(result: GridResult, field: string): Uint32Array | Float64Array {
  if (field === 'pointCount') {
    return result.pointCounts;
  }
  const column = result.metrics.find(({ metric }) => metric.id === field);
  if (!column) {
    invalidPalette('The legend field is not in the grid result');
  }
  return column.values;
}

/** Check style and legend rules without creating a Worker or WebGL context. */
export function verifyGridStyle(style: GridStyle): void {
  compileGridPalette(normalizeGridStyle(style));
}

export async function packPalette(
  result: GridResult,
  layout: GridLayout,
  palette: CompiledGridPalette,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const column = selectColumn(result, palette.field);
  const data = new ArrayBuffer(layout.rows.length * PALETTE_STRIDE);
  const rgba = new Uint8Array(data);
  const rules = new Uint32Array(data);
  const slice = gridTimeSlice(signal);
  for (let index = 0; index < layout.rows.length; index++) {
    const pause = slice.pause(index);
    if (pause) {
      await pause;
    }
    const entry = palette.match(column[layout.rows[index]]);
    rgba.set(entry.color, index * PALETTE_STRIDE + COLOR_OFFSET);
    rules[index * PALETTE_WORDS + RULE_WORD] = entry.id;
  }
  await buildGridEdgeFlags(result, layout.instances, rules, signal);
  return data;
}
