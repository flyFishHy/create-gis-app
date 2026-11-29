export function finiteNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function readFrequency(value: unknown): number | undefined {
  const frequency = finiteNumber(value);
  return frequency !== undefined && frequency > 0 ? frequency : undefined;
}
