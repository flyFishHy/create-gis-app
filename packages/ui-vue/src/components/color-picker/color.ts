/** s、v 使用 0..1，h 使用角度。 */
export interface HSV {
  h: number;
  s: number;
  v: number;
}

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

export function normalizeHex(text: string): string | null {
  let hex = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  return /^[0-9a-f]{6}$/i.test(hex) ? '#' + hex.toUpperCase() : null;
}

export function hexToHsv(text: string, fallbackHue = 0): HSV {
  const hex = normalizeHex(text);
  if (!hex) {
    throw new TypeError('无效的 HEX 颜色');
  }
  const [red, green, blue] = [1, 3, 5].map(
    (index) => parseInt(hex.slice(index, index + 2), 16) / 255
  );
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  // Preserve the last hue when moving through gray.
  if (!delta) {
    return { h: fallbackHue, s: 0, v: max };
  }
  let sector = (red - green) / delta + 4;
  if (max === red) {
    sector = (green - blue) / delta;
  } else if (max === green) {
    sector = (blue - red) / delta + 2;
  }
  return { h: (sector * 60 + 360) % 360, s: delta / max, v: max };
}

export function hsvToHex({ h: hue, s: saturation, v: brightness }: HSV): string {
  const sector = (((hue % 360) + 360) % 360) / 60;
  const chroma = clamp(brightness) * clamp(saturation);
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const rgb = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ][Math.floor(sector)];
  return (
    '#' +
    rgb
      .map((channel) =>
        Math.round(clamp(channel + clamp(brightness) - chroma) * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
      .toUpperCase()
  );
}

export function parsePickerColor(input: string) {
  const text = input.trim();
  const normalized = normalizeHex(text);
  if (normalized) {
    return { hex: normalized, alpha: 1 };
  }
  const match = /^#([\da-f]{4}|[\da-f]{8})$/i.exec(text);
  if (match) {
    const digits =
      match[1].length === 4 ? match[1].replace(/./g, (digit) => digit + digit) : match[1];
    return {
      hex: '#' + digits.slice(0, 6).toUpperCase(),
      alpha: parseInt(digits.slice(6), 16) / 255,
    };
  }
  if (text.toLowerCase() === 'transparent') {
    return { hex: '#000000', alpha: 0 };
  }
  if (typeof document !== 'undefined') {
    const style = document.createElement('span').style;
    style.color = text;
    const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(style.color);
    if (rgb) {
      const channels = rgb
        .slice(1, 4)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('');
      return { hex: '#' + channels.toUpperCase(), alpha: Number(rgb[4] ?? 1) };
    }
  }
  return { hex: '#3399CC', alpha: 1 };
}

export function colorWithAlpha(hex: string, alpha: number) {
  const byte = Math.round(clamp(alpha) * 255);
  const suffix = byte === 255 ? '' : byte.toString(16).padStart(2, '0');
  return hex.toLowerCase() + suffix;
}
export const defaultPresets = [
  '#EF4444',
  '#FF822E',
  '#F7BF15',
  '#24BD72',
  '#06B6BC',
  '#329AF5',
  '#3265F5',
  '#8757ED',
  '#ED4899',
  '#334155',
] as const;
