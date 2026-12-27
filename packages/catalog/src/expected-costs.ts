import {
  generationRequestDefaults,
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import type { GenerateInput, Operation, Rate, Route } from '@media-router/contracts';
import { sortOperations } from '@media-router/contracts/route-helpers';
import { catalog } from './data';
import {
  expectedCostKey,
  operationResolutions,
  resolveDisplayedRouteRate,
  type PricedRoute,
} from './displayed-price';
import { planGeneration } from './index';
import { expectedRateUnitsForModality } from './rate-units';
import { estimateAwaitsFirstBill } from './token-pricing';

const CLIP_SECONDS = 5;
const WORLD_SESSION_SECONDS = 60;
const IMAGE = { url: 'https://media.example.com/reference.png' };
const VIDEO = { url: 'https://media.example.com/source.mp4' };
const MESH = { url: 'https://media.example.com/source.glb' };
const models = new Map(catalog.models.map((model) => [model.id, model]));

/**
 * The one request every price claim on a page is checked against: a short prompt, one image or
 * one clip, and only the input media the operation cannot run without.
 */
export function standardRequest(
  route: Route,
  operation: Operation,
  resolution: string,
  quality?: string,
  aspectRatio?: string,
): GenerateInput | null {
  const definition = getGenerationDefinition(route.modelId, operation);
  if (!definition) return null;
  const { capabilities, commonArguments, modelSpecificArguments } = definition;
  const accepts = new Set<string>([...commonArguments, ...modelSpecificArguments]);
  const input: Record<string, unknown> = { ...generationRequestDefaults(definition) };
  if (accepts.has('prompt') && (definition.promptRequired || operation !== 'image-upscale'))
    input.prompt = 'A blue ceramic mug on a wooden table.';
  if (resolution && accepts.has('resolution')) input.resolution = resolution;
  if (quality && accepts.has('quality')) input.quality = quality;
  if (aspectRatio) {
    if (!accepts.has('aspectRatio')) return null;
    input.aspectRatio = aspectRatio;
  }
  if (capabilities.duration && accepts.has('duration')) {
    const { minimum, maximum } = capabilities.duration;
    input.duration = Math.min(Math.max(CLIP_SECONDS, minimum), maximum);
    // Some routes take the length from the source video and reject a duration.
    if (route.operationCapabilities?.[operation]?.durations?.length === 0) delete input.duration;
  }
  if (operation === 'code-to-video') {
    if (!definition.promptRequired) input.script = 'import bpy';
  } else if (operation === 'video-edit' || operation === 'video-extend') input.sourceVideo = VIDEO;
  else if (operation === '3d-retexture') {
    input.sourceMesh = MESH;
    if (!accepts.has('prompt') && accepts.has('references'))
      input.references = [{ type: 'image', asset: IMAGE }];
  } else if (operation === '3d-rig') input.sourceMesh = MESH;
  else if (operation === 'world-session') {
    if (accepts.has('maxDurationSeconds') && typeof input.maxDurationSeconds !== 'number')
      input.maxDurationSeconds = WORLD_SESSION_SECONDS;
  } else if (operation === 'image-to-video' && capabilities.frames.first) input.firstFrame = IMAGE;
  else if (!operation.startsWith('text-to-')) input.references = [{ type: 'image', asset: IMAGE }];
  return {
    modelId: route.modelId,
    operation,
    routeId: route.id,
    billing: 'managed',
    input,
  } as GenerateInput;
}

/** The managed estimate for the standard request, per image or per output second. */
export function standardUnitCost(
  route: Route,
  operation: Operation,
  resolution: string,
  quality?: string,
): number | null {
  // GPT Image serves 4K only in widescreen, and some routes cannot follow the source's shape.
  for (const aspectRatio of [undefined, '16:9']) {
    const request = standardRequest(route, operation, resolution, quality, aspectRatio);
    if (!request) continue;
    try {
      const cost = planGeneration(parseGenerationRequest(request), {
        executableRouteIds: [route.id],
        inputMedia: { sourceVideoDurationSeconds: CLIP_SECONDS },
      }).candidates.find(({ routeId }) => routeId === route.id)?.estimatedCostMicros;
      if (!cost) continue;
      const modality = models.get(route.modelId)?.modality;
      if (modality === 'video') {
        const { duration } = request.input as { duration?: unknown };
        const seconds = typeof duration === 'number' ? duration : CLIP_SECONDS;
        return Math.round(cost / seconds);
      }
      if (modality === 'world') {
        const { maxDurationSeconds } = request.input as { maxDurationSeconds?: unknown };
        const seconds =
          typeof maxDurationSeconds === 'number' ? maxDurationSeconds : WORLD_SESSION_SECONDS;
        return Math.round(cost / seconds);
      }
      return cost;
    } catch {
      // The route does not run this shape.
    }
  }
  return null;
}

/**
 * One listed rate as a page should print it: an approximate one at our estimate. Names the
 * operation when the estimate differs between the operations the rate covers.
 */
export function rateAtEstimate<
  T extends Pick<Rate, 'resolution' | 'operation' | 'unit' | 'usdMicros'> & {
    quality?: string;
    approximate?: boolean;
  },
>(route: Route, rate: T): T {
  const modality = models.get(route.modelId)?.modality;
  if (!rate.approximate || rate.unit === 'megapixel' || !route.adapter || modality === 'audio')
    return rate;
  const costs = sortOperations(rate.operation ? [rate.operation] : route.operations).flatMap(
    (operation) => {
      const usdMicros = standardUnitCost(route, operation, rate.resolution, rate.quality);
      return usdMicros ? [{ operation, usdMicros }] : [];
    },
  );
  const [first] = costs;
  if (!first) return rate;
  return costs.some(({ usdMicros }) => usdMicros !== first.usdMicros)
    ? { ...rate, ...first }
    : { ...rate, usdMicros: first.usdMicros };
}

const cache = new WeakMap<Route, PricedRoute>();

/**
 * Attaches the live estimate to catalog routes, so a page's "from" price, "% off" and cheapest
 * supplier follow what a customer is quoted.
 * Audio is left out, because its estimate is a ceiling for an unknown length.
 */
export function withExpectedCosts(routes: readonly Route[]): PricedRoute[] {
  return routes.map((route) => {
    const cached = cache.get(route);
    // A scheduled price can change, and a route can close, while this process runs.
    if (
      cached &&
      cached.publishedPricing === route.publishedPricing &&
      cached.status === route.status
    )
      return cached;
    const model = models.get(route.modelId);
    if (!model || model.modality === 'audio' || !route.adapter || !knownRoutes.has(route))
      return route;
    const expectedCosts: Record<string, number> = {};
    const units = expectedRateUnitsForModality(model.modality);
    for (const operation of route.operations) {
      const resolutions = operationResolutions(route, operation, units);
      // An operation can have one price and no resolution to choose.
      for (const resolution of resolutions.length ? resolutions : ['']) {
        const shown = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (!shown) continue;
        const cost = standardUnitCost(route, operation, resolution, shown.quality);
        if (cost) expectedCosts[expectedCostKey(operation, resolution, shown.quality)] = cost;
      }
    }
    const priced: PricedRoute = {
      ...route,
      expectedCosts,
      ...(estimateAwaitsFirstBill(route) ? { unconfirmed: true } : {}),
    };
    cache.set(route, priced);
    return priced;
  });
}

// Synthetic or already priced routes keep the figures they came with.
const knownRoutes = new WeakSet<Route>(catalog.routes);
