// Use the original prices in micros. Display rounding can hide a small but real saving.
export function percentOff(price: number | null, highest: number | null | undefined): number {
  if (
    price == null ||
    highest == null ||
    !Number.isSafeInteger(price) ||
    !Number.isSafeInteger(highest) ||
    price <= 0 ||
    highest <= price
  )
    return 0;
  const pct = ((highest - price) * 100) / highest;
  return pct < 1 ? pct : Math.min(99, Math.round(pct));
}

export function discountLabel(percent: number): string {
  return percent < 1 ? '<1% off' : percent + '% off';
}

// The hero manifest stores signed labels. Use the same wording as provider prices.
export function heroDiscountLabel(label: string): string {
  const percent = Number.parseFloat(label);
  return Number.isFinite(percent) && percent < 0 ? discountLabel(Math.abs(percent)) : label;
}

// One palette for offer and comparison badges, from violet through aqua to lime and gold.
export function discountColor(discount: number | string): string {
  // Hero prices arrive as signed labels, e.g. "-50%".
  const percent = typeof discount === 'string' ? Math.abs(Number.parseFloat(discount)) : discount;
  if (!Number.isFinite(percent)) return 'var(--panel-stat)';
  const value = percent < 1 ? 0 : Math.min(100, percent);
  const hue = value < 50 ? 270 - 200 * (value / 50) ** 2.5 : 70 - (value - 50) * 0.6;
  return `hsl(${hue} 82% 78%)`;
}
