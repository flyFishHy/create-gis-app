import type { LayerHighlightStyle } from '@gis-kit/gis-core';

interface HighlightTarget {
  setHighlightStyle(style: LayerHighlightStyle | null): void;
}

/** Core validates the full replacement before the async business update begins. */
export function prepareHighlight(target: HighlightTarget, initial?: LayerHighlightStyle) {
  let current = initial ?? null;
  return (next: LayerHighlightStyle | null) => {
    const previous = current;
    return {
      apply() {
        target.setHighlightStyle(next);
        current = next;
      },
      rollback() {
        target.setHighlightStyle(previous);
        current = previous;
      },
    };
  };
}
