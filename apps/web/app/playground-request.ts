import { groupRoutesByProvider } from '@media-router/catalog';
import {
  resolveCatalogRoute,
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type AssetRef,
  type Catalog,
  unreleasedOperations,
  type GenerateInput,
  type GenerationArguments,
  type GenerationElement,
  type GenerationShot,
  type Keyframe,
  type Model,
  type Operation,
  type Route,
} from '@media-router/contracts';
import {
  generationArgumentSchema,
  routingSchema,
  generationRequestDefaults,
  getGenerationDefinition,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';

function hasNonEmptyAssetRef(asset: AssetRef | undefined | null): asset is AssetRef {
  if (!asset || typeof asset !== 'object') return false;
  return Boolean(
    ('assetKey' in asset && typeof asset.assetKey === 'string' && asset.assetKey.trim()) ||
    ('url' in asset && typeof asset.url === 'string' && asset.url.trim()),
  );
}

/**
 * Prunes empty/incomplete structured arguments and enforces `size` mutual exclusivity with
 * `resolution`/`aspectRatio` before submission or serialization.
 */
export function pruneGenerationInput(
  input: GenerationArguments,
  options?: { supportsAutoDuration?: boolean },
): GenerationArguments {
  const next: GenerationArguments = { ...input };

  if (next.size !== undefined) {
    const validSize =
      typeof next.size === 'object' &&
      next.size !== null &&
      typeof next.size.width === 'number' &&
      Number.isFinite(next.size.width) &&
      next.size.width > 0 &&
      typeof next.size.height === 'number' &&
      Number.isFinite(next.size.height) &&
      next.size.height > 0;
    if (validSize) {
      next.size = { width: Math.round(next.size.width), height: Math.round(next.size.height) };
      delete next.resolution;
      delete next.aspectRatio;
    } else {
      delete next.size;
    }
  }

  if (Array.isArray(next.shots)) {
    const validShots: GenerationShot[] = next.shots
      .filter((shot) => shot && typeof shot.prompt === 'string' && shot.prompt.trim().length > 0)
      .map((shot) => ({
        prompt: shot.prompt,
        duration:
          typeof shot.duration === 'number' && Number.isFinite(shot.duration) && shot.duration > 0
            ? Math.min(300, shot.duration)
            : 5,
      }));
    if (validShots.length > 0) next.shots = validShots;
    else delete next.shots;
  }

  if (Array.isArray(next.elements)) {
    const validElements: GenerationElement[] = [];
    for (const element of next.elements) {
      if (!element || typeof element !== 'object') continue;
      const id = typeof element.id === 'string' ? element.id.trim() : '';
      if (!id) continue;
      const description =
        typeof element.description === 'string' && element.description.trim()
          ? element.description
          : undefined;
      const voice = hasNonEmptyAssetRef(element.voice) ? element.voice : undefined;
      if ('video' in element && element.video !== undefined) {
        if (!hasNonEmptyAssetRef(element.video)) continue;
        validElements.push({
          id,
          ...(description ? { description } : {}),
          video: element.video,
          ...(voice ? { voice } : {}),
        });
      } else if ('images' in element && Array.isArray(element.images)) {
        const images = element.images.filter(hasNonEmptyAssetRef);
        if (!images.length) continue;
        validElements.push({
          id,
          ...(description ? { description } : {}),
          images,
          ...(voice ? { voice } : {}),
        });
      }
    }
    if (validElements.length > 0) next.elements = validElements;
    else delete next.elements;
  }

  if (Array.isArray(next.keyframes)) {
    const validKeyframes: Keyframe[] = next.keyframes
      .filter((frame) => frame && hasNonEmptyAssetRef(frame.image))
      .map((frame) => ({
        image: frame.image,
        ...(frame.at !== undefined ? { at: frame.at } : {}),
      }));
    if (validKeyframes.length > 0) next.keyframes = validKeyframes;
    else delete next.keyframes;
  }

  if (next.duration === 'auto' && options?.supportsAutoDuration === false) {
    delete next.duration;
  }

  return next;
}

export function initialPlaygroundRequest(
  model: Model,
  routes: Route[],
  initialRouteId?: string,
  initialOperation?: Operation,
  initialRegion?: string,
): GenerateInput {
  const pinned = routes.find((route) => route.id === initialRouteId);
  const operation = (initialOperation ??
    pinned?.operations[0] ??
    routes[0]?.operations[0] ??
    (model.modality === 'image'
      ? 'text-to-image'
      : model.modality === 'audio'
        ? 'text-to-speech'
        : 'text-to-video')) as Operation;
  const definition = getGenerationDefinition(model.id, operation);
  const input = generationRequestDefaults(definition);
  const pinnedResolutions = pinned ? routeResolutionsForOperation(pinned, operation) : [];
  const pinnedDurations = pinned ? routeDurationsForOperation(pinned, operation) : [];
  // Choose a documented initial configuration only before the user edits anything.
  if (pinned && input.resolution && !pinnedResolutions.includes(input.resolution))
    input.resolution = pinnedResolutions[0];
  if (pinned && typeof input.duration === 'number' && !pinnedDurations.includes(input.duration))
    input.duration = pinnedDurations[0];
  return {
    modelId: model.id,
    operation,
    input,
    ...(pinned ? { routeId: pinned.id } : {}),
    routing: {
      preference: 'cost',
      fallback: false,
      ...(initialRegion ? { endpointRegions: [initialRegion] } : {}),
      deploymentIds: [...new Set(routes.map((route) => route.deploymentId))],
    },
    billing: 'managed',
  };
}

export interface OperationRouteSwitch {
  routeId?: string;
  outcome: 'kept' | 'switched-sibling' | 'ambiguous-sibling' | 'cleared-unsupported' | 'none';
  switchedRoute?: Route;
}

/**
 * When changing operation while pinned to a feature-split route, preserve the deployment pin only
 * when a single unambiguous sibling route on that exact deployment supports the new operation.
 */
export function resolveOperationRouteSwitch(
  routes: readonly Route[],
  previousRouteId: string | undefined,
  nextOperation: Operation,
): OperationRouteSwitch {
  if (!previousRouteId) return { outcome: 'none' };
  const previous = routes.find((route) => route.id === previousRouteId);
  if (!previous) return { outcome: 'none' };
  const available = routes.filter((route) => route.operations.includes(nextOperation));
  if (available.some((route) => route.id === previousRouteId)) {
    return { routeId: previousRouteId, outcome: 'kept' };
  }
  const sameDeployment = available.filter((route) => route.deploymentId === previous.deploymentId);
  if (sameDeployment.length === 1) {
    return {
      routeId: sameDeployment[0]!.id,
      outcome: 'switched-sibling',
      switchedRoute: sameDeployment[0]!,
    };
  }
  if (sameDeployment.length > 1) return { outcome: 'ambiguous-sibling' };
  return { outcome: 'cleared-unsupported' };
}

/** A new model changes its inputs, never the caller's routing restrictions. */
export function eligibleReuseRoutes(
  model: Catalog['models'][number],
  routes: Route[],
  deployments: Catalog['deployments'],
  draft: GenerateInput,
  operation: Operation,
): Route[] {
  const policy = draft.routing ?? {};
  const providers =
    policy.modelProviderExceptions?.find((item) => item.modelId === model.id)?.providerIds ??
    policy.providerIds;
  const deploymentMap = new Map(deployments.map((deployment) => [deployment.id, deployment]));
  return groupRoutesByProvider(
    routes.filter((route) => {
      const deployment = deploymentMap.get(route.deploymentId);
      return (
        !!deployment &&
        route.operations.includes(operation) &&
        (!policy.modelIds || policy.modelIds.includes(model.id)) &&
        (!providers || providers.includes(deployment.providerId)) &&
        (!policy.authorOnly || model.authorProviderIds.includes(deployment.providerId)) &&
        (!policy.deploymentIds || policy.deploymentIds.includes(deployment.id)) &&
        (!policy.endpointRegions || policy.endpointRegions.includes(deployment.endpointRegion)) &&
        (!policy.processingRegions ||
          (!!deployment.processingRegions?.length &&
            deployment.processingRegions.every((region) =>
              policy.processingRegions!.includes(region),
            ))) &&
        (!policy.processingScopes || policy.processingScopes.includes(deployment.scope)) &&
        (policy.fidelity !== 'native' || route.fidelity === 'native')
      );
    }),
    deploymentMap,
    model.authorProviderIds,
  );
}

function isEmptyAssetPlaceholder(asset: unknown): boolean {
  if (!asset || typeof asset !== 'object') return false;
  const keys = Object.keys(asset as Record<string, unknown>);
  if (keys.length === 0) return true;
  if (keys.length !== 1) return false;
  const record = asset as { assetKey?: unknown; url?: unknown };
  return (
    (keys[0] === 'assetKey' && record.assetKey === '') || (keys[0] === 'url' && record.url === '')
  );
}

function sanitizeEmptyStructuredPlaceholders(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!record.input || typeof record.input !== 'object' || Array.isArray(record.input)) {
    return value;
  }
  const input = { ...(record.input as Record<string, unknown>) };
  let changed = false;

  if (Array.isArray(input.shots)) {
    const kept = input.shots.filter((shot) => {
      if (!shot || typeof shot !== 'object' || Array.isArray(shot)) return true;
      const keys = Object.keys(shot as Record<string, unknown>);
      const s = shot as { prompt?: unknown };
      if (
        keys.every((k) => k === 'prompt' || k === 'duration') &&
        typeof s.prompt === 'string' &&
        s.prompt.trim() === ''
      ) {
        return false;
      }
      return true;
    });
    if (kept.length !== input.shots.length || kept.length === 0) {
      changed = true;
      if (kept.length === 0) delete input.shots;
      else input.shots = kept;
    }
  }

  if (Array.isArray(input.keyframes)) {
    const kept = input.keyframes.filter((frame) => {
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return true;
      const keys = Object.keys(frame as Record<string, unknown>);
      const f = frame as { image?: unknown };
      if (keys.every((k) => k === 'image' || k === 'at') && isEmptyAssetPlaceholder(f.image)) {
        return false;
      }
      return true;
    });
    if (kept.length !== input.keyframes.length || kept.length === 0) {
      changed = true;
      if (kept.length === 0) delete input.keyframes;
      else input.keyframes = kept;
    }
  }

  if (Array.isArray(input.elements)) {
    const kept = input.elements
      .map((el) => {
        if (!el || typeof el !== 'object' || Array.isArray(el)) return el;
        const keys = Object.keys(el as Record<string, unknown>);
        if (!keys.every((k) => ['id', 'description', 'images', 'video', 'voice'].includes(k))) {
          return el;
        }
        const entry = el as {
          id?: unknown;
          description?: unknown;
          images?: unknown;
          video?: unknown;
          voice?: unknown;
        };
        const cleanVoice =
          entry.voice !== undefined && isEmptyAssetPlaceholder(entry.voice)
            ? undefined
            : entry.voice;
        const cleanDesc =
          typeof entry.description === 'string' && entry.description.trim() === ''
            ? undefined
            : entry.description;
        if ('video' in entry && entry.video !== undefined) {
          if (isEmptyAssetPlaceholder(entry.video)) return null;
          return {
            id: entry.id,
            ...(cleanDesc !== undefined ? { description: cleanDesc } : {}),
            video: entry.video,
            ...(cleanVoice !== undefined ? { voice: cleanVoice } : {}),
          };
        }
        if (Array.isArray(entry.images)) {
          const images = entry.images.filter((img) => !isEmptyAssetPlaceholder(img));
          if (images.length === 0) return null;
          return {
            id: entry.id,
            ...(cleanDesc !== undefined ? { description: cleanDesc } : {}),
            images,
            ...(cleanVoice !== undefined ? { voice: cleanVoice } : {}),
          };
        }
        return el;
      })
      .filter((el) => el !== null);
    if (
      kept.length !== input.elements.length ||
      kept.length === 0 ||
      JSON.stringify(kept) !== JSON.stringify(input.elements)
    ) {
      changed = true;
      if (kept.length === 0) delete input.elements;
      else input.elements = kept;
    }
  }

  return changed ? { ...record, input } : value;
}

/** Validation and export use exactly the same canonical parser as admission. */
export function validatePlaygroundRequest(
  value: unknown,
  catalog: Catalog,
  modelId: string,
): GenerateInput {
  const request = parseGenerationRequest(sanitizeEmptyStructuredPlaceholders(value));
  if (request.modelId !== modelId)
    throw new Error(
      'Choose that exact model in the model picker before applying its settings. Your current form is unchanged.',
    );
  if (
    request.maxCostMicros !== undefined &&
    (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros <= 0)
  )
    throw new Error('Enter a positive spending limit or leave it blank.');
  if (request.routeId) {
    const resolved = resolveCatalogRoute(catalog, request.routeId);
    if (!resolved) throw new Error('The selected exact regional route is not in this catalog.');
    if (resolved.alias?.operation && resolved.alias.operation !== request.operation) {
      throw new Error(
        `operation: Route alias ${resolved.alias.id} is bound to ${resolved.alias.operation} and cannot execute ${request.operation}.`,
      );
    }
    const route = resolved.route;
    const issues = validateRouteInput({ ...request, routeId: route.id }, route);
    if (issues.length)
      throw new Error(issues.map((issue) => `${issue.field}: ${issue.message}`).join('; '));
    if (request.routing?.fallback)
      throw new Error('A pinned regional route cannot enable provider fallback.');
    return { ...request, routeId: route.id };
  }
  return request;
}

/** Returns true when a draft's routing restrictions exclude a candidate sibling route. */
export function siblingRouteRoutingConflict(
  model: Catalog['models'][number],
  route: Route,
  deployments: Catalog['deployments'],
  draft: GenerateInput,
): boolean {
  if (!draft.routing) return false;
  return eligibleReuseRoutes(model, [route], deployments, draft, draft.operation).length === 0;
}

/** Removes only the routing restrictions that conflict with a chosen route, keeping compatible preferences. */
export function clearConflictingRoutingFilters(
  model: Catalog['models'][number],
  route: Route,
  deployments: Catalog['deployments'],
  routing?: GenerateInput['routing'],
): NonNullable<GenerateInput['routing']> {
  if (!routing) return {};
  const deployment = deployments.find((entry) => entry.id === route.deploymentId);
  const next: NonNullable<GenerateInput['routing']> = { ...routing };
  if (next.modelIds && !next.modelIds.includes(model.id)) delete next.modelIds;
  if (deployment) {
    if (next.deploymentIds && !next.deploymentIds.includes(deployment.id))
      delete next.deploymentIds;
    if (next.modelProviderExceptions) {
      const exception = next.modelProviderExceptions.find((item) => item.modelId === model.id);
      if (exception && !exception.providerIds.includes(deployment.providerId)) {
        const remaining = next.modelProviderExceptions.filter((item) => item.modelId !== model.id);
        if (remaining.length) next.modelProviderExceptions = remaining;
        else delete next.modelProviderExceptions;
      }
    }
    const effectiveProviders =
      next.modelProviderExceptions?.find((item) => item.modelId === model.id)?.providerIds ??
      next.providerIds;
    if (effectiveProviders && !effectiveProviders.includes(deployment.providerId))
      delete next.providerIds;
    if (next.authorOnly && !model.authorProviderIds.includes(deployment.providerId))
      delete next.authorOnly;
    if (next.endpointRegions && !next.endpointRegions.includes(deployment.endpointRegion))
      delete next.endpointRegions;
    if (
      next.processingRegions &&
      (!deployment.processingRegions?.length ||
        !deployment.processingRegions.every((region) => next.processingRegions!.includes(region)))
    )
      delete next.processingRegions;
    if (next.processingScopes && !next.processingScopes.includes(deployment.scope))
      delete next.processingScopes;
  }
  if (next.fidelity === 'native' && route.fidelity !== 'native') delete next.fidelity;
  return next;
}

/** Drafts may be incomplete, but are never restored under another namespace. */
export function isPlaygroundDraft(value: unknown): value is GenerateInput {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<GenerateInput>;
  const allowed = new Set([
    'modelId',
    'operation',
    'input',
    'routeId',
    'routing',
    'billing',
    'maxCostMicros',
    'previousJobId',
  ]);
  return (
    Object.keys(candidate).every((key) => allowed.has(key)) &&
    typeof candidate.modelId === 'string' &&
    [
      'text-to-image',
      'image-edit',
      'image-upscale',
      'background-remove',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-audio',
      'text-to-speech',
      'voice-cloning',
      'voice-design',
      'image-to-audio',
      'video-dubbing',
      'video-translation',
      'audio-separation',
      'text-to-dialogue',
      ...unreleasedOperations,
    ].includes(candidate.operation ?? '') &&
    generationArgumentSchema.safeParse(candidate.input).success &&
    (candidate.routing === undefined || routingSchema.safeParse(candidate.routing).success) &&
    (candidate.routeId === undefined || typeof candidate.routeId === 'string') &&
    (candidate.previousJobId === undefined || typeof candidate.previousJobId === 'string') &&
    (candidate.billing === undefined ||
      candidate.billing === 'byok' ||
      candidate.billing === 'managed') &&
    (candidate.maxCostMicros === undefined ||
      (Number.isSafeInteger(candidate.maxCostMicros) && candidate.maxCostMicros >= 0))
  );
}
