import { percentOff } from './price-discount';
import type { HomeModel, HomePreset, HomeRate } from './home-price-data';
import { homePriceInput, priceSampleId } from './home-price-input';
import { formatUsdMicros } from './route-pricing-comparison';

export type Estimate = { model: HomeModel; preset: HomePreset; rate: HomeRate; cost: number };
export type Saving = {
  model: HomeModel;
  preset: HomePreset;
  low: HomeRate;
  high: HomeRate;
  percent: number;
  listOnly: boolean;
};

export function settingsLabel(p: HomePreset) {
  return (
    [
      p.resolution,
      p.duration && p.duration + 's',
      p.quality,
      p.characters && p.characters.toLocaleString('en-US') + ' chars',
    ]
      .filter(Boolean)
      .join(' · ') || 'Per output second'
  );
}
export function unitLabel(model: HomeModel) {
  return model.operation === 'text-to-video'
    ? 'clip'
    : model.unit === 'image'
      ? 'image'
      : model.unit === 'character-1k'
        ? 'sample'
        : 'output second';
}
export function quoteLabel(q: Estimate) {
  return formatUsdMicros(
    q.cost,
    (q.model.operation === 'text-to-speech' || q.model.operation === 'text-to-audio') &&
      q.model.unit === 'output-second' &&
      q.rate.approximate,
  );
}
export function requestFor({ model, preset, rate }: Estimate) {
  return {
    modelId: model.id,
    operation: model.operation,
    routeId: rate.id,
    billing: 'managed' as const,
    input: homePriceInput(model.sample, preset),
  };
}

export function generationLimit({ model, preset, rate }: Estimate) {
  return preset.quotes.find(([i]) => model.rates[i]?.id === rate.id)?.[2] ?? null;
}

// Each preset is already ordered by the managed plan, with unquotable routes last.
export function cheapest(model: HomeModel, presets = model.presets): Estimate | undefined {
  let best: Estimate | undefined;
  for (const preset of presets) {
    const first = preset.quotes[0];
    if (!first || first[1] === null || first[1] <= 0 || (best && first[1] >= best.cost)) continue;
    best = { model, preset, rate: model.rates[first[0]]!, cost: first[1] };
  }
  return best;
}

// Compare published unit prices only within one exact input. An estimate
// can include other costs, and the largest spread may use a different size.
export function savings(
  model: HomeModel,
  presets = model.presets,
  routeId?: string,
): Saving | undefined {
  let best: Saving | undefined;
  for (const preset of presets) {
    for (const [i, cost] of preset.quotes) {
      const low = model.rates[i]!;
      if (!low.list || low.list <= 0 || (routeId && low.id !== routeId)) continue;
      for (const [j] of preset.quotes) {
        const high = model.rates[j]!;
        if (low.provider === high.provider || !high.list || high.list <= low.list) continue;
        const percent = percentOff(low.list, high.list);
        const listOnly = cost === null;
        if (!percent || (best && (best.listOnly === listOnly ? best.percent >= percent : listOnly)))
          continue;
        best = { model, preset, low, high, percent, listOnly };
      }
    }
  }
  return best;
}

export function seriesEstimates(models: HomeModel[]) {
  const starts = new Map<string, Estimate>();
  const discounts = new Map<string, Saving>();
  let lowest: Estimate | undefined;
  let biggest: Saving | undefined;
  for (const model of models) {
    const start = cheapest(model);
    if (!start) continue;
    starts.set(model.id, start);
    if (!lowest || start.cost < lowest.cost) lowest = start;
    const diff = savings(model);
    if (!diff) continue;
    discounts.set(model.id, diff);
    if (!diff.listOnly && (!biggest || diff.percent > biggest.percent)) biggest = diff;
  }
  return { starts, discounts, lowest, biggest };
}

/** Resolve only a catalog-owned preset. No prompt, price or spending limit comes from the URL. */
export function resolveSampleQuote(
  model: HomeModel | undefined,
  query: URLSearchParams,
): Estimate | undefined {
  if (!model || query.get('variant') !== model.id || query.get('operation') !== model.operation)
    return;
  const key = query.get('sample'),
    route = query.get('route');
  if (!key || !route) return;
  const preset = model.presets.find((p) => priceSampleId(p) === key);
  const match = preset?.quotes.find(([i]) => model.rates[i]?.id === route);
  if (!preset || !match || !match[1] || !match[2]) return;
  return { model, preset, rate: model.rates[match[0]]!, cost: match[1] };
}
