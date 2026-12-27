import type {
  CatalogSearchFilters,
  GenerateInput,
  Model,
  Operation,
  Rate,
  RoutePricing,
} from '@media-router/contracts';
import { catalog } from './data';
import {
  estimateGenerationPricing,
  generationProfiles,
  listRoutePricing,
  searchedOperations,
} from './index';
import { expectedRateUnitsForModality } from './rate-units';

/** A share off the list price that everyone gets on some routes. */
export interface RouteDiscount {
  readonly routeIds: readonly string[];
  /** The operations it covers. Omitted: all of them. */
  readonly operations?: readonly Operation[];
  /** 5000 = 50%. */
  readonly discountBps?: number;
}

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
  // A closed route has no estimate any more, also when one was made while it was open.
  if (route.status === 'retired') return null;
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
  offers: readonly RouteDiscount[] = [],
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

export interface ModelStartingPrices {
  /** The lowest price in each unit. Prices in different units cannot be compared. */
  prices: Array<StartingRate & { operations: Operation[]; routeId: string; status: string }>;
  /** Every operation that a matching route offers, searched for or not. */
  operations: Operation[];
  /** False when the catalog knows the operation, but no matching route offers it. */
  routed: boolean;
  /** Searched operations that a matching route offers without a known price. */
  unlisted: Operation[];
}

/**
 * The lowest starting prices of each model, for the work that a search is about.
 *
 * A model can cost several times more for one operation than for another, so a price is always for
 * an operation the search is about, on a route that offers it.
 */
export function startingPrices(
  models: readonly Model[],
  filters: CatalogSearchFilters = {},
  offers: readonly RouteDiscount[] = [],
): Map<string, ModelStartingPrices> {
  const routesById = new Map(catalog.routes.map((route) => [route.id, route]));
  const pricingFor = (operation?: Operation) => {
    const byModel = new Map<string, RoutePricing[]>();
    for (const entry of listRoutePricing(
      {
        ...(filters.providerId ? { providerId: filters.providerId } : {}),
        ...(filters.region ? { endpointRegion: filters.region } : {}),
        ...(operation ? { operation } : {}),
      },
      catalog,
    )) {
      if (entry.status === 'retired') continue;
      // A custom voice ID only works on xAI's own route.
      if (
        filters.capability === 'custom-voice-id' &&
        routesById.get(entry.routeId)?.adapter !== 'xai'
      )
        continue;
      const entries = byModel.get(entry.modelId);
      if (entries) entries.push(entry);
      else byModel.set(entry.modelId, [entry]);
    }
    return byModel;
  };
  const allPricing = pricingFor();
  const pricingByOperation = new Map<Operation, ReturnType<typeof pricingFor>>();
  return new Map(
    models.map((model) => {
      const lowestByUnit = new Map<string, ModelStartingPrices['prices'][number]>();
      let routed = false;
      const unlisted: Operation[] = [];
      for (const operation of searchedOperations(model, filters)) {
        let pricing = pricingByOperation.get(operation);
        if (!pricing) pricingByOperation.set(operation, (pricing = pricingFor(operation)));
        for (const entry of pricing.get(model.id) ?? []) {
          routed = true;
          const rates = startingRates(entry, operation, offers);
          if (!rates.length && !unlisted.includes(operation)) unlisted.push(operation);
          for (const rate of rates) {
            const current = lowestByUnit.get(rate.unit);
            if (current && current.usdMicros <= rate.usdMicros) {
              // The same route at the same price: one price for both operations.
              if (
                current.usdMicros === rate.usdMicros &&
                current.routeId === entry.routeId &&
                !current.operations.includes(operation)
              )
                current.operations.push(operation);
              continue;
            }
            lowestByUnit.set(rate.unit, {
              ...rate,
              operations: [operation],
              routeId: entry.routeId,
              status: entry.status,
            });
          }
        }
      }
      const operations = [
        ...new Set((allPricing.get(model.id) ?? []).flatMap((entry) => entry.operations)),
      ];
      return [model.id, { prices: [...lowestByUnit.values()], operations, routed, unlisted }];
    }),
  );
}

const priceGroups = (['image', 'video', 'audio'] as const).flatMap((modality) =>
  expectedRateUnitsForModality(modality).map((unit) => ({ modality, unit })),
);

/**
 * Lowest starting price first, in one group for each media type and unit, because a price per image
 * and a price per second do not compare. Models with no known price come last.
 */
export function sortByStartingPrice(
  models: readonly Model[],
  filters: CatalogSearchFilters = {},
  offers: readonly RouteDiscount[] = [],
): Model[] {
  const found = startingPrices(models, filters, offers);
  const place = (model: Model): [group: number, usdMicros: number] => {
    for (const [group, { modality, unit }] of priceGroups.entries()) {
      const price =
        model.modality === modality &&
        found.get(model.id)?.prices.find((entry) => entry.unit === unit);
      if (price) return [group, price.usdMicros];
    }
    return [priceGroups.length, 0];
  };
  return models
    .map((model) => ({ model, place: place(model) }))
    .sort((a, b) => a.place[0] - b.place[0] || a.place[1] - b.place[1])
    .map(({ model }) => model);
}
