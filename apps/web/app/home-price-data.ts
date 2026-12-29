import {
  catalog,
  buildPricingEstimate,
  estimateGenerationPricing,
  listedModels,
  planGeneration,
  seriesHref,
} from '@media-router/catalog';
import {
  generationRequestDefaults,
  getGenerationDefinition,
} from '@media-router/contracts/generation';
import { homePriceInput, priceSampleId, type SampleSettings } from './home-price-input';
import { lifecycleLabel } from '@media-router/contracts/route-helpers';
import type { GenerateInput, Model, Operation } from '@media-router/contracts';
import type { PlaygroundPromptPrefill } from './playground-prefill';
import { formatDeploymentLabel, formatDisclosedRegion } from './route-identity';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { preferredDisplayQuality, resolveDisplayedRouteRate } from './route-pricing-comparison';

// Preserve the featured ordering when browsing, then include every other model
// that can quote one of the comparator's text-only presets.
const featured = [
  'bytedance/seedance-2.5',
  'meta/muse-video-2',
  'google/nano-banana-3',
  'bytedance/seedance-2.6',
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
  'elevenlabs/eleven-v4',
  // Multi-provider & flagship text-to-3D variants.
  'tencent/hunyuan-3d-3.1-pro',
  'hyper3d/rodin-2',
  'tripo/tripo-h3.1',
  'tripo/tripo-h3.5',
  'meshy/meshy-7.5',
  'tencent/hunyuan-3d-3.6',
  // Interactive streaming world models.
  'google/genie-4',
  'alibaba/abot-world-0',
  'minimax/h3-max-director',
];

const routes = new Map(catalog.routes.map((r) => [r.id, r]));
const providers = new Map(catalog.providers.map((p) => [p.id, p.name]));
const deployments = new Map(catalog.deployments.map((d) => [d.id, d]));

export interface SearchModel {
  id: string;
  name: string;
  creator: string;
  aliases: readonly string[];
  modality: Model['modality'];
  href: string;
  /** Set when the maker is withdrawing the model. */
  lifecycleLabel?: string;
}

export interface HomeRate {
  id: string;
  provider: string;
  /** Model pages only: lets a running offer find its route. */
  deployment?: string;
  label: string;
  official: boolean;
  list: number | null;
  approximate: boolean;
  /** Show this price, but leave it out of savings. */
  unconfirmed?: true;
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
  operation:
    | 'text-to-image'
    | 'text-to-video'
    | 'text-to-speech'
    | 'text-to-audio'
    | 'text-to-3d'
    | 'world-session';
  unit: 'character-1k' | 'output-second' | 'image' | 'model' | 'session-second';
  sample: GenerateInput['input'] & { prompt: string };
  rates: HomeRate[];
  presets: HomePreset[];
}

export function homePriceModels(): HomeModel[] {
  return buildSampleModels([...new Set([...featured, ...catalog.models.map((m) => m.id)])], false);
}

type RouteDetails = Omit<HomeRate, 'list' | 'approximate'>;
export type ComparisonModel = SearchModel &
  Omit<HomeModel, 'rates'> & {
    rates: { route: RouteDetails; list: number | null; approximate: boolean }[];
  };
export type SearchResult = SearchModel | ComparisonModel;

// Only send public price samples and search labels. Reuse the same route evidence
// across resolutions so React can serialize it once in the homepage payload.
export function comparisonDirectory(): SearchResult[] {
  const entries: SearchResult[] = [];
  const remaining = new Map(listedModels().map((model) => [model.id, model]));
  for (const { rates, ...model } of homePriceModels()) {
    const { aliases, creator, modality, lifecycle } = remaining.get(model.id)!;
    remaining.delete(model.id);
    const routes = new Map<string, RouteDetails>();
    entries.push({
      ...model,
      aliases,
      creator,
      modality,
      ...(lifecycle ? { lifecycleLabel: lifecycleLabel(lifecycle) } : {}),
      rates: rates.map(({ list, approximate, ...details }) => {
        const key = JSON.stringify(details);
        const route = routes.get(key) ?? details;
        routes.set(key, route);
        return { route, list, approximate };
      }),
    });
  }
  // Edit-only or otherwise unquotable models still have an exact model page.
  for (const { id, name, aliases, creator, modality, lifecycle } of remaining.values()) {
    const href = seriesHref(id);
    if (href)
      entries.push({
        id,
        name,
        aliases,
        creator,
        modality,
        href,
        ...(lifecycle ? { lifecycleLabel: lifecycleLabel(lifecycle) } : {}),
      });
  }
  return entries;
}

// Model pages can afford the complete duration grid for one family. The
// homepage keeps its smaller, curated grid across the whole catalog.
export function seriesPriceModels(ids: readonly string[]): HomeModel[] {
  return buildSampleModels(ids, true, undefined, false, 'text-to-audio');
}

// Resolve only presets that this exact operation and regional route can quote.
// A URL can select a public sample but cannot supply arbitrary Playground inputs.
export function resolvePriceSample(
  modelId: string,
  operation: Operation,
  routeId: string,
  sampleId: string,
): PlaygroundPromptPrefill | undefined {
  const [model] = buildSampleModels([modelId], true, sampleId, false, operation);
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
      maxDurationSeconds: preset.maxDurationSeconds,
      audio: input.audio,
      quality: input.quality,
    },
  };
}

export const DOCS_PRICE_LAB_DEFAULTS = [
  ['text-to-image', 'openai/gpt-image-2.5-flare'],
  ['text-to-video', 'bytedance/seedance-2.5'],
  ['text-to-audio', 'bytedance/seed-audio-1.5'],
  ['text-to-speech', 'elevenlabs/eleven-v4'],
  ['text-to-3d', 'tencent/hunyuan-3d-3.1-pro'],
  ['world-session', 'google/genie-4'],
] as const;

export function docsPriceModels(
  ids: readonly string[] = catalog.models.map((model) => model.id),
  operation?: Operation,
) {
  return buildSampleModels(ids, true, undefined, true, operation ?? 'text-to-audio');
}

/**
 * Compact SSR slice for the docs PriceLab comparator: one representative default model per
 * supported media tab so SSR HTML avoids serializing the entire 400KB+ catalog upfront while
 * the full list loads asynchronously from `/docs/price-models.json`.
 */
export function docsInitialPriceModels(): HomeModel[] {
  const initial: HomeModel[] = [];
  const seenOps = new Set<HomeModel['operation']>();
  for (const [op, defaultId] of DOCS_PRICE_LAB_DEFAULTS) {
    const [model] = docsPriceModels([defaultId], op);
    if (model && model.operation === op) {
      initial.push(model);
      seenOps.add(op);
    }
  }
  if (seenOps.size < DOCS_PRICE_LAB_DEFAULTS.length) {
    for (const model of docsPriceModels()) {
      if (!seenOps.has(model.operation)) {
        initial.push(model);
        seenOps.add(model.operation);
      }
      if (seenOps.size >= DOCS_PRICE_LAB_DEFAULTS.length) break;
    }
  }
  return initial;
}

function buildSampleModels(
  ids: readonly string[],
  series: boolean,
  sampleId?: string,
  docs = false,
  requestedOperation?: Operation,
) {
  const result: HomeModel[] = [];
  for (const id of ids) {
    const model = catalog.models.find((m) => m.id === id);
    const href = seriesHref(id);
    if (!model || !href) continue;
    const video = model.modality === 'video';
    const audio = model.modality === 'audio';
    const threeD = model.modality === '3d';
    const world = model.modality === 'world';
    const operation: HomeModel['operation'] = audio
      ? requestedOperation === 'text-to-audio' && getGenerationDefinition(id, 'text-to-audio')
        ? 'text-to-audio'
        : 'text-to-speech'
      : video
        ? 'text-to-video'
        : threeD
          ? 'text-to-3d'
          : world
            ? 'world-session'
            : 'text-to-image';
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
    const unit: HomeModel['unit'] = byCharacter
      ? 'character-1k'
      : model.modality === 'image'
        ? 'image'
        : threeD
          ? 'model'
          : world
            ? 'session-second'
            : 'output-second';
    const sample = {
      ...generationRequestDefaults(definition),
      ...(id === 'bytedance/seedance-2.5' || id === 'bytedance/seedance-2.6'
        ? { audio: true }
        : {}),
      prompt:
        operation === 'text-to-audio'
          ? '[A mellow piano over rain on glass. No vocals.]'
          : audio
            ? 'A warm, clear voice welcomes travelers aboard the morning ferry.'
            : video
              ? 'A blue ceramic mug turns slowly on a wooden table. Soft window light and quiet room tone.'
              : threeD
                ? 'A blue ceramic mug with a curved handle, clean studio product asset.'
                : world
                  ? 'An open coastal village with stone paths, gentle ocean breeze, and warm afternoon sun.'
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
    } else if (threeD) {
      const resolutions = [...new Set(capabilities.resolutions)];
      if (resolutions.length > 0) {
        for (const resolution of resolutions) settings.push({ resolution });
      } else {
        settings.push({});
      }
    } else if (world) {
      const sessionCaps = capabilities.session;
      const minSec = sessionCaps?.minBillableSeconds ?? 1;
      const maxSec = sessionCaps?.maxDurationSeconds ?? 120;
      const defSec = defaults.maxDurationSeconds ?? sessionCaps?.defaultMaxDurationSeconds ?? 60;
      const durations = [...new Set([minSec, 30, defSec, 60, 120])]
        .filter((d) => typeof d === 'number' && d >= minSec && d <= maxSec)
        .sort((a, b) => a - b);
      const resolutions = capabilities.resolutions.length
        ? [
            ...new Set(
              series
                ? capabilities.resolutions
                : [defaults.resolution, ...capabilities.resolutions],
            ),
          ].filter((r): r is string => Boolean(r))
        : [undefined];
      for (const resolution of resolutions) {
        for (const maxDurationSeconds of durations.length ? durations : [defSec]) {
          settings.push({ ...(resolution ? { resolution } : {}), maxDurationSeconds });
        }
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
        } else if (!video) {
          const quality = preferredDisplayQuality(id);
          settings.push(
            quality && capabilities.quality?.includes(quality)
              ? { resolution, quality }
              : { resolution },
          );
        } else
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
    const openRoutes = catalog.routes.filter(
      (r) => r.modelId === id && r.status !== 'retired' && r.operations.includes(operation),
    );
    const executableRouteIds = openRoutes.filter((r) => r.adapter !== null).map((r) => r.id);
    // The planner refuses a model without an open route. Audio can also be list-only.
    if (!openRoutes.length || ((series || !audio) && !executableRouteIds.length)) continue;
    const pricedRoutes = new Map(
      withExpectedCosts(catalog.routes.filter((r) => r.modelId === id)).map((r) => [r.id, r]),
    );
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
        const route = pricedRoutes.get(candidate.routeId);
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
          ...(series ? { deployment: route.deploymentId } : {}),
          label: region ? provider + ' · ' + region : provider,
          official: model.authorProviderIds.includes(candidate.providerId),
          list:
            display?.rate.unit === unit && (!setting.quality || display.quality === setting.quality)
              ? display.rate.usdMicros
              : null,
          approximate: display?.approximate ?? false,
          ...(route.unconfirmed ? { unconfirmed: true } : {}),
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
          (a.duration ?? 0) - (b.duration ?? 0) ||
          (a.maxDurationSeconds ?? 0) - (b.maxDurationSeconds ?? 0) ||
          (a.characters ?? 0) - (b.characters ?? 0),
      );
    // Give distinct deployments of the same provider distinct labels, without
    // turning a processing region into an inferred endpoint location.
    if (!series) {
      for (const rate of rates) {
        const route = routes.get(rate.id)!;
        const deployment = deployments.get(route.deploymentId);
        if (!deployment || formatDisclosedRegion(deployment.endpointRegion)) continue;
        const provider = providers.get(rate.provider) ?? rate.provider;
        const label = formatDeploymentLabel(deployment);
        if (
          label !== provider &&
          rates.some((other) => other.provider === rate.provider && other.id !== rate.id)
        ) {
          rate.label = label.startsWith(provider + ' · ') ? label : provider + ' · ' + label;
        }
      }
    }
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
