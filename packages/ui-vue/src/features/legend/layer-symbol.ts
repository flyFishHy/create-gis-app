export function layerSymbol(
  geometry: unknown,
  type?: string
): 'line' | 'circle' | 'fill' | 'sector' {
  if (type === 'sector-webgl') return 'sector';
  if (typeof geometry === 'string') {
    if (/LineString$/.test(geometry)) {
      return 'line';
    }
    if (/Point$/.test(geometry)) {
      return 'circle';
    }
  }
  return 'fill';
}
