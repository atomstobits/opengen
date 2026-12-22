import type { GenerateInput, Operation, Rate, RoutePricing } from '@media-router/contracts';
import { estimateGenerationPricing, generationProfiles } from '@media-router/catalog';
import type { ServerRouteOffer } from './extensions.js';

export interface StartingRate {
  usdMicros: number;
  unit: Rate['unit'];
  resolution?: string;
  /** Set when the route charges by quality. The lowest price is then far below a default request. */
  quality?: ListedRate['quality'];
  approximate?: true;
  /** Percent off the list price, already taken off usdMicros. */
  discountPercent?: number;
}

type ListedRate = NonNullable<NonNullable<RoutePricing['publishedPricing']>['outputRates']>[number];

// These make a file of a size the request sets, so one small request can be priced. The others are
// billed on the length or size of a file the user has not named yet.
const unitMade: Partial<Record<Operation, Rate['unit']>> = {
  'text-to-image': 'image',
  'image-edit': 'image',
  'text-to-video': 'output-second',
  'image-to-video': 'output-second',
  'reference-to-video': 'output-second',
};

// The catalog never changes while the server runs, and search repeats the same few requests.
const examples = new Map<string, Map<Operation, GenerateInput['input']>>();
const estimates = new Map<string, number | null>();

function exampleInput(modelId: string, operation: Operation): GenerateInput['input'] | undefined {
  let inputs = examples.get(modelId);
  if (!inputs) {
    inputs = new Map(
      generationProfiles(modelId).map((entry) => [entry.operation, entry.examples.request.input]),
    );
    examples.set(modelId, inputs);
  }
  return inputs.get(operation);
}

/** What estimate_cost gives for the model's example request: one image, or one second of its clip. */
function estimatedMicros(
  route: RoutePricing,
  operation: Operation,
  rate: Pick<ListedRate, 'resolution' | 'quality'>,
): number | null {
  const key = [route.routeId, operation, rate.resolution, rate.quality].join(' ');
  const known = estimates.get(key);
  if (known !== undefined) return known;
  const example = exampleInput(route.modelId, operation);
  let micros: number | null = null;
  // Some routes need an aspect ratio, and others refuse one, so try the plain request first.
  for (const extra of example ? [{}, { aspectRatio: '16:9' }] : []) {
    const input = {
      prompt: 'A quiet shore',
      ...example,
      ...(rate.resolution ? { resolution: rate.resolution } : {}),
      ...(rate.quality ? { quality: rate.quality } : {}),
      ...(typeof example?.duration === 'number' &&
      route.durations.length &&
      !route.durations.includes(example.duration)
        ? { duration: route.durations[0] }
        : {}),
      ...extra,
    };
    try {
      const candidate = estimateGenerationPricing({
        modelId: route.modelId,
        operation,
        input,
        billing: 'managed',
        routeId: route.routeId,
      } as GenerateInput).candidates.find((entry) => entry.routeId === route.routeId);
      if (!candidate || candidate.issues?.length || candidate.estimatedCostMicros === null)
        continue;
      const units = unitMade[operation] === 'output-second' ? Number(input.duration) : 1;
      const perUnit = Math.round(candidate.estimatedCostMicros / units);
      if (!Number.isFinite(perUnit)) continue;
      micros = perUnit;
      break;
    } catch {
      // The route does not sell this combination, so its listed price stays.
    }
  }
  estimates.set(key, micros);
  return micros;
}

/**
 * The prices to compare for one operation on one route, as estimate_cost would give them. A listed
 * price alone can be wrong: a token price is an average, an edit adds a fee for the image it reads,
 * and some routes list no price at all. A clip's fixed fee for an input image is not a price per
 * second, so an exact price per second stays as listed.
 */
export function startingRates(
  route: RoutePricing,
  operation: Operation,
  offers: readonly ServerRouteOffer[] = [],
): StartingRate[] {
  // A route can sell one operation at fewer resolutions than its rate card lists.
  const offered = route.resolutions.map((resolution) => resolution.toLowerCase());
  const listed: ListedRate[] = [
    ...route.rates,
    ...(route.publishedPricing?.outputRates ?? []),
  ].filter(
    ({ resolution }) =>
      !resolution || !offered.length || offered.includes(resolution.toLowerCase()),
  );
  const made = unitMade[operation];
  const rates: StartingRate[] = listed.map((rate) => {
    const estimated =
      rate.unit === made && (made === 'image' || rate.approximate)
        ? estimatedMicros(route, operation, rate)
        : null;
    return {
      usdMicros: estimated ?? rate.usdMicros,
      unit: rate.unit,
      ...(rate.resolution ? { resolution: rate.resolution } : {}),
      ...(rate.quality ? { quality: rate.quality } : {}),
      ...(rate.approximate ? { approximate: true as const } : {}),
    };
  });
  if (!listed.length && made)
    for (const resolution of route.resolutions.length ? route.resolutions : ['']) {
      const usdMicros = estimatedMicros(route, operation, { resolution });
      if (usdMicros !== null)
        rates.push({
          usdMicros,
          unit: made,
          ...(resolution ? { resolution } : {}),
          approximate: true,
        });
    }
  const discounts = offers
    .filter(
      (offer) =>
        offer.routeIds.includes(route.routeId) &&
        (!offer.operations || offer.operations.includes(operation)),
    )
    .map((offer) => offer.discountBps ?? 0);
  const discountBps = Math.min(10_000, Math.max(0, ...discounts));
  if (!discountBps) return rates;
  return rates.map((rate) => ({
    ...rate,
    usdMicros: Math.floor((rate.usdMicros * (10_000 - discountBps)) / 10_000),
    discountPercent: discountBps / 100,
  }));
}
