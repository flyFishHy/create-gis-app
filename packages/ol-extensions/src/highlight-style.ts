/** Selection stroke. Omitted fields retain the renderer's native defaults. */
export interface WebGLHighlightStyle {
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
}

const defaults = {
  grid: { width: 2, color: [0.9843, 0.749, 0.1412, 1] as const },
  sector: { width: 3, color: [1, 0.72, 0.13, 1] as const },
};

function rgba(hex: string): readonly [number, number, number, number] {
  if (typeof hex !== 'string' || !/^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(hex)) {
    throw new RangeError('Highlight strokeColor must be a CSS hex color.');
  }
  const digits = hex.length <= 5 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1);
  const channel = (offset: number) => Number.parseInt(digits.slice(offset, offset + 2), 16) / 255;
  return [channel(0), channel(2), channel(4), digits.length === 8 ? channel(6) : 1];
}

export function highlightPaint(kind: keyof typeof defaults, style?: WebGLHighlightStyle | null) {
  const fallback = defaults[kind];
  const width = style?.strokeWidth ?? fallback.width;
  if (
    typeof width !== 'number' ||
    !Number.isFinite(Math.fround(width)) ||
    Math.fround(width) <= 0
  ) {
    throw new RangeError('Highlight strokeWidth must be positive and finite.');
  }
  return {
    width,
    color: style?.strokeColor === undefined ? fallback.color : rgba(style.strokeColor),
  };
}
