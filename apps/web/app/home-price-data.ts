import { catalog, planGeneration, seriesHref } from '@media-router/catalog';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import type { GenerateInput } from '@media-router/contracts';
import { formatDisclosedRegion } from './route-identity';
import { resolveDisplayedRouteRate } from './route-pricing-comparison';

// A bounded set of text-only examples for the public home page. Model pages
// remain the source for every operation, resolution and regional deployment.
const featured = [
  'bytedance/seedance-2.5',
  'google/nano-banana-3',
  'bytedance/seedance-2.5-flash',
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
export interface HomePreset {
  resolution: string;
  duration?: number;
  quotes: [rateIndex: number, hold: number | null][];
}
export interface HomeModel {
  id: string;
  name: string;
  icon: string;
  href: string;
  operation: 'text-to-image' | 'text-to-video';
  sample: GenerateInput['input'] & { prompt: string };
  rates: HomeRate[];
  presets: HomePreset[];
}

// Only this projection crosses the server/client boundary. Do not ship the
// planner, the full catalog, or operator credentials to the marketing page.
export function homePriceModels(): HomeModel[] {
  const result: HomeModel[] = [];
  for (const id of featured) {
    const model = catalog.models.find((m) => m.id === id);
    const href = seriesHref(id);
    if (!model || !href || model.modality === 'audio') continue;
    const video = model.modality === 'video';
    const operation = video ? 'text-to-video' : 'text-to-image';
    const definition = getGenerationDefinition(id, operation);
    if (!definition) continue;
    const { defaults, capabilities } = definition;
    const resolutions = new Set([defaults.resolution, ...capabilities.resolutions]);
    const durations = video
      ? new Set([defaults.duration, 5, 10, 15, capabilities.duration?.minimum])
      : [undefined];
    const sample = {
      ...defaults,
      ...(id === 'bytedance/seedance-2.5' ? { audio: true } : {}),
      prompt: video
        ? 'A blue ceramic mug turns slowly on a wooden table. Soft window light and quiet room tone.'
        : 'A blue ceramic mug on a wooden table.',
    };
    const presets: HomePreset[] = [];
    const rates: HomeRate[] = [];
    for (const resolution of resolutions) {
      if (!resolution) continue;
      // List rates and evidence are shared across durations. Keep the page payload
      // small by sending them once per route and resolution.
      const indices = new Map<string, number>();
      for (const duration of durations) {
        if (
          video &&
          (typeof duration !== 'number' ||
            !capabilities.duration ||
            duration < capabilities.duration.minimum ||
            duration > capabilities.duration.maximum)
        )
          continue;
        const input = {
          ...sample,
          resolution,
          duration: typeof duration === 'number' ? duration : undefined,
        };
        const plan = planGeneration({ modelId: id, operation, billing: 'managed', input });
        const quotes: HomePreset['quotes'] = [];
        for (const candidate of plan.candidates) {
          const route = routes.get(candidate.routeId);
          if (!route || !route.operations.includes(operation) || candidate.issues?.length) continue;
          const hold = route.adapter === null ? null : candidate.estimatedCostMicros;
          const existing = indices.get(route.id);
          if (existing !== undefined) {
            quotes.push([existing, hold]);
            continue;
          }
          const display = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
          if (!display && hold === null) continue;
          const provider = providers.get(candidate.providerId) ?? candidate.providerId;
          const region = formatDisclosedRegion(candidate.endpointRegion);
          const source = display?.source ?? candidate.source;
          indices.set(route.id, rates.length);
          quotes.push([rates.length, hold]);
          rates.push({
            id: route.id,
            provider: candidate.providerId,
            label: region ? provider + ' · ' + region : provider,
            official: model.authorProviderIds.includes(candidate.providerId),
            list:
              display?.rate.unit === (video ? 'output-second' : 'image')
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
        if (quotes.some(([, hold]) => hold !== null))
          presets.push({ resolution, duration: input.duration, quotes });
      }
    }
    if (presets.length)
      result.push({
        id,
        name: id === 'bytedance/seedance-2.5' ? 'Seedance 2.5 Standard' : model.name,
        icon: id.split('/')[0]!,
        href,
        operation,
        sample,
        rates,
        presets,
      });
  }
  return result;
}
