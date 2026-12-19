import { discountColor, discountLabel } from './price-discount';

export function DiscountBadge({
  percent,
  className,
  upTo,
}: {
  percent: number;
  className?: string;
  upTo?: boolean;
}) {
  if (!(percent > 0 && percent < 100)) return null;
  return (
    <span
      className={className ? 'discount-badge ' + className : 'discount-badge'}
      style={{ color: discountColor(percent) }}
    >
      {upTo && percent >= 1 ? 'Up to ' : ''}
      {discountLabel(percent)}
    </span>
  );
}
