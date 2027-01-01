/** s、v 和 opacity 使用 0..1，h 使用角度。 */
export interface HSV {
  h: number
  s: number
  v: number
}
export interface ColorValue {
  color: string
  opacity: number
}

export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n))

export function normalizeHex(text: string): string | null {
  let hex = text.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('')
  }
  return /^[0-9a-f]{6}$/i.test(hex) ? '#' + hex.toUpperCase() : null
}

export function hexToHsv(text: string, fallbackHue = 0): HSV {
  const hex = normalizeHex(text)
  if (!hex) throw new TypeError('无效的 HEX 颜色')
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const v = Math.max(r, g, b)
  const d = v - Math.min(r, g, b)
  // 变成灰色时保留最近一次色相，避免再次增加饱和度时跳回红色。
  if (!d) return { h: fallbackHue, s: 0, v }
  const sector = v === r ? (g - b) / d : v === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (sector * 60 + 360) % 360, s: d / v, v }
}

export function hsvToHex({ h, s, v }: HSV): string {
  const sector = (((h % 360) + 360) % 360) / 60
  const c = clamp(v) * clamp(s)
  const x = c * (1 - Math.abs((sector % 2) - 1))
  const rgb = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x]
  ][Math.floor(sector)]
  return (
    '#' +
    rgb
      .map((k) =>
        Math.round(clamp(k + clamp(v) - c) * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
      .toUpperCase()
  )
}
