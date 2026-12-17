import {
  catalog,
  buildPricingEstimate,
  estimateGenerationPricing,
  planGeneration,
  seriesHref,
} from '@media-router/catalog';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { homePriceInput, priceSampleId, type SampleSettings } from './home-price-input';
import type { GenerateInput, Operation } from '@media-router/contracts';
import type { PlaygroundPromptPrefill } from './playground-prefill';
import { formatDisclosedRegion } from './route-identity';
import { resolveDisplayedRouteRate } from './route-pricing-comparison';

// A bounded set of text-only examples for the public home page. Model pages
// remain the source for every operation, resolution and regional deployment.
const featured = [
  'bytedance/seedance-2.5',
  'meta/muse-video-2',
  'google/nano-banana-3',
  'bytedance/seedance-2.5-flash',
  'kling/kling-4.5-preview',
  'kling/kling-image-4.0',
  'alibaba/happy-wan-prime',
  'bytedance/seedream-5.5',
  'minimax/h3-lite',
  'bfl/flux-3-klein',
  'bytedance/seedance-2.0',
  'bytedance/seedance-2.0-fast',
  'bytedance/seedance-2.0-mini',
  'kling/kling-4.0',
  'kling/kling-4.0-flash',
  'alibaba/wan-3.0',
  'alibaba/wan-3.0-prime',
  'alibaba/happy-wan',
  'minimax/h3',
  'minimax/h3-highspeed',
  'minimax/h3-max',
  'fal/h3-max-turbo',
  'pika/h3-flex',
  'google/gemini-omni-1.2-flash',
  'bfl/flux-3-video',
  'fal/flux-3-max-video',
  'bfl/flux-3-image',
  // Lead with a model offered by multiple providers, then include every speech variant.
  ...new Set([
    'elevenlabs/eleven-v4',
    ...catalog.models.filter((m) => m.modality === 'audio').map((m) => m.id),
  ]),
];

const routes = new Map(catalog.routes.map((r) => [r.id, r]));
const providers = new Map(catalog.providers.map((p) => [p.id, p.name]));

export interface HomeRate {
  id: string;
  provider: string;
  label: string;
  official: boolean;
  list: number | null;
  approximate: boolean;
  source: string;
  checked: string;
}
export interface HomePreset extends SampleSettings {
  pinFirst?: boolean;
  quotes: [rateIndex: number, estimate: number | null, recommendedMaxCostMicros?: number | null][];
}
export interface HomeModel {
  id: string;
  name: string;
  href: string;
  operation: 'text-to-image' | 'text-to-video' | 'text-to-speech';
  unit: 'character-1k' | 'output-second' | 'image';
  sample: GenerateInput['input'] & { prompt: string };
  rates: HomeRate[];
  presets: HomePreset[];
}

// Only this projection crosses the server/client boundary. Do not ship the
// planner, the full catalog, or operator credentials to the marketing page.
export function homePriceModels(): HomeModel[] {
  return buildSampleModels(featured, false);
}

// Model pages can afford the complete duration grid for one family. The
// homepage keeps its smaller, curated grid across the whole catalog.
export function seriesPriceModels(ids: readonly string[]): HomeModel[] {
  return buildSampleModels(ids, true);
}

// Resolve only presets that this exact operation and regional route can quote.
// A URL can select a public sample but cannot supply arbitrary Playground inputs.
export function resolvePriceSample(
  modelId: string,
  operation: Operation,
  routeId: string,
  sampleId: string,
): PlaygroundPromptPrefill | undefined {
  const [model] = buildSampleModels([modelId], true, sampleId);
  const preset = model?.presets[0];
  if (
    !model ||
    model.operation !== operation ||
    !preset ||
    !preset.quotes.some(([i, price]) => model.rates[i]?.id === routeId && price !== null)
  )
    return;
  const input = homePriceInput(model.sample, preset);
  return {
    modelId,
    operation,
    prompt: input.prompt,
    settings: {
      routeId,
      resolution: input.resolution,
      duration: preset.duration,
      audio: input.audio,
      quality: input.quality,
    },
  };
}

export function docsPriceModels(ids: readonly string[] = catalog.models.map((model) => model.id)) {
  return buildSampleModels(ids, true, undefined, true);
}

function buildSampleModels(
  ids: readonly string[],
  series: boolean,
  sampleId?: string,
  docs = false,
) {
  const result: HomeModel[] = [];
  for (const id of ids) {
    const model = catalog.models.find((m) => m.id === id);
    const href = seriesHref(id);
    if (!model || !href) continue;
    const video = model.modality === 'video';
    const audio = model.modality === 'audio';
    const operation = audio ? 'text-to-speech' : video ? 'text-to-video' : 'text-to-image';
    const definition = getGenerationDefinition(id, operation);
    if (!definition) continue;
    const { defaults, capabilities } = definition;
    const byCharacter =
      audio &&
      catalog.routes.some(
        (route) =>
          route.modelId === id &&
          route.status !== 'retired' &&
          resolveDisplayedRouteRate(route, '', 'audio', operation)?.rate.unit === 'character-1k',
      );
    const unit = byCharacter
      ? 'character-1k'
      : model.modality === 'image'
        ? 'image'
        : 'output-second';
    const sample = {
      ...defaults,
      ...(id === 'bytedance/seedance-2.5' ? { audio: true } : {}),
      prompt: audio
        ? 'A warm, clear voice welcomes travelers aboard the morning ferry.'
        : video
          ? 'A blue ceramic mug turns slowly on a wooden table. Soft window light and quiet room tone.'
          : 'A blue ceramic mug on a wooden table.',
    };
    const settings: SampleSettings[] = [];
    if (audio) {
      if (byCharacter) {
        for (const characters of [1000, 500, 100]) {
          if (characters <= (definition.promptMaximum ?? Infinity)) settings.push({ characters });
        }
      } else {
        // The output length of generated speech is not an input parameter.
        settings.push({});
      }
    } else {
      const durations = new Set([defaults.duration, 5, 10, 15, capabilities.duration?.minimum]);
      if (series && !docs && capabilities.duration) {
        const { minimum, maximum } = capabilities.duration;
        for (let i = Math.ceil(minimum); i <= maximum; i++) durations.add(i);
      }
      for (const resolution of new Set(
        series ? capabilities.resolutions : [defaults.resolution, ...capabilities.resolutions],
      )) {
        if (!resolution) continue;
        if (!video && series && capabilities.quality?.length) {
          for (const quality of capabilities.quality) settings.push({ resolution, quality });
        } else if (!video) settings.push({ resolution });
        else
          for (const duration of durations) {
            if (
              typeof duration === 'number' &&
              capabilities.duration &&
              duration >= capabilities.duration.minimum &&
              duration <= capabilities.duration.maximum
            )
              settings.push({ resolution, duration });
          }
      }
    }
    const executableRouteIds = catalog.routes
      .filter(
        (r) =>
          r.modelId === id &&
          r.status !== 'retired' &&
          r.adapter !== null &&
          r.operations.includes(operation),
      )
      .map((r) => r.id);
    if (series && executableRouteIds.length === 0) continue;
    const presets: HomePreset[] = [];
    const rates: HomeRate[] = [];
    // Send rate metadata once per route and resolution, even for multiple text lengths.
    const indices = new Map<string, number>();
    for (const setting of settings) {
      if (sampleId !== undefined && priceSampleId(setting) !== sampleId) continue;
      const resolution = setting.resolution ?? '';
      const input = homePriceInput(sample, setting);
      const plan = planGeneration(
        { modelId: id, operation, billing: 'managed', input },
        { executableRouteIds },
      );
      const quotes: HomePreset['quotes'] = [];
      for (const candidate of plan.candidates) {
        const route = routes.get(candidate.routeId);
        if (!route || !route.operations.includes(operation) || candidate.issues?.length) continue;
        const display = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        // For variable-duration audio, compare published units. The planner's
        // conservative maximum is not a sample clip cost.
        const estimate =
          !candidate.executable || candidate.estimatedCostMicros === null
            ? null
            : audio && unit === 'output-second'
              ? (display?.rate.usdMicros ?? null)
              : candidate.estimatedCostMicros;
        if (!display && estimate === null) continue;
        const key = [route.id, resolution, setting.quality].join('|');
        const existing = indices.get(key);
        const index = existing ?? rates.length;
        // Limit the public generation sample to the planner's recommendation for
        // this exact route. The displayed estimate can be lower, or a unit rate.
        if (series && sampleId === undefined && estimate !== null) {
          const pinned = estimateGenerationPricing(
            { modelId: id, operation, billing: 'managed', input, routeId: route.id },
            { executableRouteIds: [route.id] },
          );
          quotes.push([index, estimate, pinned.recommendedMaxCostMicros]);
        } else quotes.push([index, estimate]);
        if (existing !== undefined) continue;
        const provider = providers.get(candidate.providerId) ?? candidate.providerId;
        const region = formatDisclosedRegion(candidate.endpointRegion);
        const source = display?.source ?? candidate.source;
        indices.set(key, rates.length);
        rates.push({
          id: route.id,
          provider: candidate.providerId,
          label: region ? provider + ' · ' + region : provider,
          official: model.authorProviderIds.includes(candidate.providerId),
          list:
            display?.rate.unit === unit && (!setting.quality || display.quality === setting.quality)
              ? display.rate.usdMicros
              : null,
          approximate: display?.approximate ?? false,
          source: source.url,
          checked: source.checkedAt,
        });
      }
      quotes.sort(
        ([a, left], [b, right]) =>
          (left ?? Infinity) - (right ?? Infinity) ||
          Number(rates[b]!.official) - Number(rates[a]!.official),
      );
      // Keep catalog-only audio visible without offering execution.
      if (
        quotes.some(([, estimate]) => estimate !== null) ||
        (!series && audio && quotes.length > 0)
      ) {
        const first = quotes[0]!;
        // The UI breaks price ties in favor of official routes. Pin when the planner would
        // otherwise choose a different deployment or cap for the same input.
        const pinFirst =
          docs &&
          (plan.selectedRouteId !== rates[first[0]]!.id ||
            buildPricingEstimate(plan, { billing: 'managed' }).recommendedMaxCostMicros !==
              first[2]);
        presets.push({ ...setting, quotes, ...(pinFirst ? { pinFirst } : {}) });
      }
    }
    if (series)
      presets.sort(
        (a, b) =>
          (a.duration ?? 0) - (b.duration ?? 0) || (a.characters ?? 0) - (b.characters ?? 0),
      );
    if (presets.length)
      result.push({
        id,
        name: model.name,
        href,
        operation,
        unit,
        sample,
        rates,
        presets,
      });
  }
  return result;
}
