const standardUsdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats USD to at most 2 decimal places (e.g. $109.17, $94.26, $0.00),
 * using '<$0.01' / '>-$0.01' for non-zero amounts smaller than one cent so tiny
 * prices never round down to $0.00.
 */
export function formatUsdCents(micros: number | null | undefined): string {
  if (micros == null || !Number.isSafeInteger(micros)) return '—';
  if (micros === 0) return '$0.00';
  const abs = Math.abs(micros);
  if (abs >= 10_000) return standardUsdFormatter.format(micros / 1_000_000);
  return micros > 0 ? '<$0.01' : '>-$0.01';
}
