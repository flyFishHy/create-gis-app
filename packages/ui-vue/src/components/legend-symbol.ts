export function legendItemSymbol(layerSymbol?: string, itemSymbol?: string): string | undefined {
  if (layerSymbol === 'fill' && itemSymbol === 'line') return itemSymbol;
  return layerSymbol ?? itemSymbol;
}
