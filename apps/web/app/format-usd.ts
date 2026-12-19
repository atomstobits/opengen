const standardUsdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const standardPriceFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const subCentPriceFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

/**
 * Formats USD micros for pricing display using at most 2 decimal places
 * (e.g. $0.07, $0.17, $0.30, $1.00), preserving extra precision only when
 * a non-zero sub-cent amount has zero in both decimal places (0 < |$amount| < $0.01,
 * e.g. $0.008, $0.0025, $0.00025) so tiny prices never display as $0.00.
 */
export function formatUsdPrice(usdMicros: number, approximate = false): string {
  const prefix = approximate ? '≈' : '';
  if (!Number.isFinite(usdMicros)) return '—';
  if (usdMicros === 0) return `${prefix}$0.00`;
  const sign = usdMicros < 0 ? '-' : '';
  const absMicros = Math.abs(usdMicros);
  const formatted =
    absMicros < 10_000
      ? subCentPriceFormatter.format(absMicros / 1_000_000)
      : standardPriceFormatter.format(absMicros / 1_000_000);
  return `${prefix}${sign}$${formatted}`;
}

/**
 * Formats USD to at most 2 decimal places (e.g. $109.17, $94.26, $0.00),
 * using '<$0.01' / '>-$0.01' for non-zero amounts smaller than one cent so tiny
 * wallet balances never round down to $0.00.
 */
export function formatUsdCents(micros: number | null | undefined): string {
  if (micros == null || !Number.isSafeInteger(micros)) return '—';
  if (micros === 0) return '$0.00';
  const abs = Math.abs(micros);
  if (abs >= 10_000) return standardUsdFormatter.format(micros / 1_000_000);
  return micros > 0 ? '<$0.01' : '>-$0.01';
}
