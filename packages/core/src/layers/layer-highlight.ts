import { configError, isPlainObject } from '../config/json.js';
import type { LayerHighlightStyle } from '../types.js';

export function normalizeHighlight(value: unknown, path = 'highlightStyle'): LayerHighlightStyle {
  if (!isPlainObject(value) || !Object.keys(value).length) {
    throw configError('Provide at least one highlight property.', path);
  }
  for (const [key, item] of Object.entries(value)) {
    if (
      key === 'strokeColor' &&
      typeof item === 'string' &&
      /^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(item)
    ) {
      continue;
    }
    if (
      key === 'strokeWidth' &&
      typeof item === 'number' &&
      Math.fround(item) > 0 &&
      Number.isFinite(Math.fround(item))
    ) {
      continue;
    }
    throw configError('Expected a hex strokeColor or a positive strokeWidth.', path + '.' + key);
  }
  return Object.freeze({ ...value });
}

export function checkHighlightSupport(
  value: LayerHighlightStyle | null,
  properties: readonly (keyof LayerHighlightStyle)[]
): void {
  if (
    !properties.length ||
    Object.keys(value ?? {}).some((key) => !properties.some((prop) => prop === key))
  ) {
    throw configError('Layer does not support this highlight style.', 'highlightStyle');
  }
}
