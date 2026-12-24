import { catalog, getModelRoutes, startedScheduledPrices } from '@media-router/catalog';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import type { Model } from '@media-router/contracts';
import { formatRouteUnitPrice, summarizeVariantCardPricing } from '../route-pricing-comparison';

const labels = new Map<string, string | null>();

/** The lowest price of a model for the dashboard search, kept until a scheduled price starts. */
export function modelPriceLabel(model: Model): string | null {
  const key = `${startedScheduledPrices()}:${model.id}`;
  const known = labels.get(key);
  if (known !== undefined) return known;
  const routes = getModelRoutes(model.id, catalog).filter((route) => route.status !== 'retired');
  const { lowest } = summarizeVariantCardPricing(model, withExpectedCosts(routes), catalog);
  const label = lowest
    ? formatRouteUnitPrice(lowest.usdMicros, lowest.unit, lowest.approximate)
    : null;
  labels.set(key, label);
  return label;
}
