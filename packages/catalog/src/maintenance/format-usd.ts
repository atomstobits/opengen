/** At least two decimals from one cent up, and as many as the price needs: `$0.40`, `$0.0133`. */
export function formatMicrosUsd(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars >= 0.01) {
    const fixed = dollars.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    const [, dec = ''] = fixed.split('.');
    return `$${dec.length < 2 ? dollars.toFixed(2) : fixed}`;
  }
  return `$${dollars.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
}
