import {
  GenerationValidationError,
  parseGenerationRequest,
  validateRouteInput,
  getGenerationDefinition,
  getGenerationSchema,
  generationOperations,
} from '@media-router/contracts/generation';
import {
  withAudioOperationEvidence,
  audioSearchTerms,
  audioTaskExample,
  isAudioTask,
  spokenText,
  MAX_PRICING_ESTIMATE_BATCH,
  catalogSearchFiltersSchema,
  catalogSearchQuerySchema,
  resolveCatalogSearchTerm,
  canonicalModelId,
  resolveCatalogRoute,
  resolveRouteUpstreamModelId,
  routeDurationsForOperation,
  routePricingSourceForOperation,
  routeResolutionsForOperation,
  routeRetirementNotice,
  closingNotice,
  isRetired,
  lifecycleLabel,
} from '@media-router/contracts';
import type {
  Catalog,
  CatalogSearchFilters,
  GenerationDefinition,
  GenerationPlan,
  GenerationProfile,
  GenerateInput,
  Model,
  ModelLifecycle,
  ModelSeries,
  Operation,
  PricingEstimateBatchResponse,
  PricingEstimateBatchWorkspaceEligibility,
  PricingEstimateResponse,
  ResolvedCatalogRoute,
  Route,
  RouteAlias,
  RouteCandidate,
  RouteMetrics,
  RoutePublishedPricing,
} from '@media-router/contracts';
import { catalog } from './data';
import { groupRoutesByProvider, selectModelRoutes } from './route-order';
import {
  getSeriesForModel,
  listedModels,
  modelProviders,
  modelSeries,
  validateSeriesCatalog,
} from './series';
import {
  DEFAULT_PREVIEW_MEDIA_BASE_URL,
  getModelProviderPreviewSeries,
  getPreviewModelSeries,
  previewModelSeries,
  resolvePreviewMediaUrl,
  validatePreviewModels,
} from './preview-models';
import { generationExamples } from './examples';
import { describeUnsoldModel, findUnsoldModel } from './unsold-models';
import {
  boundedTokenEstimate,
  type BoundedTokenEstimate,
  type InputMediaHints,
  type ManagedQuoteOptions,
} from './token-pricing';
import { atlasCloudFramesCostExtra, boundedManagedRouteQuote } from './managed-pricing';
import { expectedRateUnitsForModality, listRoutePricing, validateCatalogPricing } from './pricing';
import {
  collectionNotFound,
  collectionOperations,
  getCollection,
  getCollectionDetail,
  listCollections,
  validateCollectionsCatalog,
} from './collections';
import {
  getRoutePrivacyDisclosure,
  validatePrivacyDisclosures,
  withRoutePrivacyDisclosure,
} from './privacy';

export { catalog } from './data';
export {
  codeVideoCharge,
  gpuHourComparison,
  GPU_HOUR_USD_MICROS,
  usualCodeVideoMicros,
  type CodeVideoUsageCounts,
} from './code-video';
export { nextScheduledPriceAt, startedScheduledPrices } from './published-pricing';
export { groupRoutesByProvider } from './route-order';
export { expectedRateUnitsForModality, listRoutePricing, validateCatalogPricing };
export {
  listCollections,
  getCollection,
  getCollectionDetail,
  collectionNotFound,
  validateCollectionsCatalog,
};
export { getRoutePrivacyDisclosure, withRoutePrivacyDisclosure, validatePrivacyDisclosures };
export {
  GENIE_MAX_STEERING_INPUT_TOKENS,
  GENIE_MAX_STEERING_MESSAGE_BYTES,
  GENIE_MAX_USER_ACTION_EVENTS,
  GENIE_USER_ACTION_MAX_TOKENS,
  atlasCloudSeedanceTokenRateNano,
  boundedTokenEstimate,
  boundedVideoInputSeconds,
  estimateAwaitsFirstBill,
  maxTextTokens,
  resolveAtlasCloudGptImageSize,
  resolveAtlasCloudMiniMaxImageSize,
  type AtlasCloudGptImageResolvedSize,
  type AtlasCloudMiniMaxImageSizeResult,
  type BoundedTokenEstimate,
  type InputMediaHints,
  type ManagedQuoteOptions,
} from './token-pricing';
export {
  atlasCloudFramesCostExtra,
  boundedManagedRouteQuote,
  resolveAtlasCloudGptImage25DeveloperTier,
  resolveAtlasCloudSeedreamTier,
  runwayGptImageRatio,
} from './managed-pricing';
export {
  DEFAULT_PREVIEW_MEDIA_BASE_URL,
  previewModelSeries,
  getPreviewModelSeries,
  getModelProviderPreviewSeries,
  resolvePreviewMediaUrl,
  validatePreviewModels,
} from './preview-models';
export {
  modelProviders,
  companies,
  modelSeries,
  getModelProvider,
  getCompany,
  getSeries,
  getSeriesForModel,
  isListedSeries,
  listedModels,
  listedSeries,
  getModelProviderSeries,
  getCompanySeries,
  getModelProviderModels,
  getCompanyModels,
  getModelProviderDetail,
  getCompanyDetail,
  getSeriesDetail,
  seriesHref,
  validateSeriesCatalog,
} from './series';

const HAN_CHAR = /\p{Script=Han}/u;
const RUNWAY_CREDIT_MICROS = 10_000;

/**
 * Counts billable TTS characters for a route according to its published provider tariff rules.
 * - BytePlus Voice TTS 3.0, Alibaba Cloud Model Studio speech synthesis (CosyVoice v3,
 *   Qwen3-TTS Flash), and MiniMax Speech (official MiniMax T2A v2 and Replicate, which meters
 *   MiniMax `usage_characters`) count each Han character (Simplified/Traditional Chinese,
 *   Japanese kanji, Korean hanja) as 2 characters and other Unicode code points as 1.
 * - Runway (`runway-undisclosed`) counts each Unicode code point once, including supplementary
 *   emoji characters, rather than UTF-16 code units.
 */
export function billableCharacterCount(
  route: Pick<Route, 'deploymentId' | 'modelId'>,
  prompt: string,
): number {
  const modelId = canonicalModelId(route.modelId);
  const isMiniMaxSpeech =
    modelId === 'minimax/speech-02-hd' ||
    modelId === 'minimax/speech-2.8-hd' ||
    modelId === 'minimax/speech-2.8-turbo';
  const doublesHan =
    (modelId === 'bytedance/seed-tts-3.0' && route.deploymentId.startsWith('byteplus-voice-')) ||
    ((modelId === 'alibaba/cosyvoice-v3-flash' ||
      modelId === 'alibaba/cosyvoice-v3-plus' ||
      modelId === 'qwen/qwen3-tts-flash') &&
      route.deploymentId.startsWith('alibaba-model-studio-')) ||
    (isMiniMaxSpeech &&
      (route.deploymentId === 'minimax-undisclosed' ||
        route.deploymentId === 'replicate-undisclosed'));
  if (doublesHan) {
    let total = 0;
    for (const char of prompt) {
      total += HAN_CHAR.test(char) ? 2 : 1;
    }
    return total;
  }
  if (route.deploymentId === 'runway-undisclosed' || route.deploymentId.startsWith('atlascloud-')) {
    let total = 0;
    for (const _ of prompt) {
      total += 1;
    }
    return total;
  }
  return prompt.length;
}

/**
 * Computes integer micro-USD cost for a character-billed TTS route from its published per-1,000-char tariff.
 * Bills proportionally per character (rounding upward only on the resulting micro-USD), while honoring
 * Runway's published whole-credit ($0.01) ceiling rounding (with 1-credit minimum) across all Runway TTS models.
 */
export function estimateCharacterCostMicros(
  route: Pick<Route, 'deploymentId' | 'modelId'>,
  usdMicrosPer1k: number,
  prompt: string,
): number | null {
  if (prompt.trim().length === 0) return null;
  const chars = billableCharacterCount(route, prompt);
  if (chars <= 0 || !Number.isSafeInteger(usdMicrosPer1k) || usdMicrosPer1k < 0) return null;
  if (route.deploymentId === 'runway-undisclosed') {
    const denominator = BigInt(1000) * BigInt(RUNWAY_CREDIT_MICROS);
    const numerator = BigInt(chars) * BigInt(usdMicrosPer1k);
    const credits = (numerator + denominator - 1n) / denominator;
    const total = credits * BigInt(RUNWAY_CREDIT_MICROS);
    return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
  }
  const total = (BigInt(chars) * BigInt(usdMicrosPer1k) + 999n) / 1000n;
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}

export class CatalogError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}

export function getModel(id: string): Model | undefined {
  const canonicalId = canonicalModelId(id);
  return catalog.models.find((item) => item.id === canonicalId || item.aliases.includes(id));
}

/** All that a customer needs to know about a model that is ending or has ended, in one line. */
export function lifecycleNotice(lifecycle: ModelLifecycle): string {
  const { status, closesAt, recommendation, replacements } = lifecycle;
  return [
    `${lifecycleLabel(lifecycle)}.`,
    ...(closesAt ? [closingNotice(closesAt, status === 'retired')] : []),
    recommendation,
    ...(replacements?.length ? [`On OpenGen, use ${replacements.join(' or ')}.`] : []),
  ].join(' ');
}
/** The same line for a model with a lifecycle entry, where the reader has not given its exact ID. */
export const modelLifecycleNotice = ({ id, name, lifecycle }: Model): string =>
  `${name} (${id}): ${lifecycleNotice(lifecycle!)}`;

const nameText = (value: string) => {
  const spaced = value.toLowerCase().replace(/([a-z])(?=\d)/g, '$1 ');
  return ` ${(spaced.match(/[a-z0-9]+(?:\.\d+)*/g) ?? []).join(' ')} `;
};
/**
 * The retired model that a search or a model ID names in full. The longest name wins, so that a
 * model is not taken for another one whose name only starts the same.
 */
export function findRetiredModel(query: string): Model | undefined {
  const text = nameText(query);
  let found: { model: Model; length: number } | undefined;
  for (const model of catalog.models)
    for (const value of [model.id.split('/').at(-1)!, model.name, ...model.aliases]) {
      const name = nameText(value);
      const start = text.indexOf(name);
      if (start < 0 || name.length <= (found?.length ?? 2)) continue;
      // "gpt-image-2-5" is 2.5, not 2.
      if (/^\d+ /.test(text.slice(start + name.length))) continue;
      found = { model, length: name.length };
    }
  return found && isRetired(found.model) ? found.model : undefined;
}

/** Exact IDs for an ID that does not exist: a model series, or the start of a model's name. */
export function closestModelIds(id: string): string[] {
  const open = listedModels();
  const series = modelSeries.find((entry) => entry.id === id.toLowerCase());
  if (series)
    return series.modelIds.filter((entry) => open.some((model) => model.id === entry)).slice(0, 5);
  const words = (value: string) =>
    ` ${value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()} `;
  const parts = id.split('/');
  const name = words(parts.at(-1)!);
  // Longer addresses belong to a provider and often end in the name of a job.
  if (parts.length > 2 || !name.trim()) return [];
  const maker = parts.length === 2 ? words(parts[0]!) : undefined;
  const named = open
    .filter((model) => !maker || words(model.id.split('/')[0]!) === maker)
    .map((model) => ({
      id: model.id,
      names: [model.id, ...model.aliases].map((value) => words(value.split('/').at(-1)!)),
      title: words(model.name),
    }));
  const same = named.filter((model) => model.names.includes(name) || model.title === name);
  const close = same.length
    ? same
    : named.filter(({ names, title }) => [...names, title].some((value) => value.startsWith(name)));
  return close.slice(0, 5).map((model) => model.id);
}
export function modelNotFound(id: string): string {
  const retired = findRetiredModel(id);
  if (retired) return `Model "${id}" was not found. ${modelLifecycleNotice(retired)}`;
  const closest = closestModelIds(id);
  const unsold = closest.length ? undefined : findUnsoldModel(id);
  return `Model "${id}" was not found.${closest.length ? ` Closest: ${closest.join(', ')}.` : ''}${unsold ? ` ${describeUnsoldModel(unsold)}` : ''}`;
}
export function getModelDetail(
  id: string,
  operation?: Operation,
  sourceCatalog: Catalog = catalog,
) {
  const canonicalId = canonicalModelId(id);
  const model = sourceCatalog.models.find(
    (item) => item.id === canonicalId || item.aliases.includes(id),
  );
  if (!model) return undefined;
  const allProfiles = generationProfiles(model.id);
  const profiles = operation
    ? allProfiles.filter((profile) => profile.operation === operation)
    : allProfiles;
  const routes = getModelRoutes(model.id, sourceCatalog)
    .filter((route) => !operation || route.operations.includes(operation))
    .map((route) =>
      withRoutePrivacyDisclosure(withAudioOperationEvidence(route, operation), sourceCatalog),
    );
  const deploymentIds = new Set(routes.map((route) => route.deploymentId));
  return {
    model: { ...model, generationProfiles: profiles },
    series: getSeriesForModel(model.id),
    routes,
    pricing: listRoutePricing(
      { modelId: model.id, ...(operation ? { operation } : {}) },
      sourceCatalog,
    ),
    deployments: sourceCatalog.deployments.filter((item) => deploymentIds.has(item.id)),
  };
}
export function getRouteAlias(
  id: string,
  sourceCatalog: Pick<Catalog, 'routeAliases'> = catalog,
): RouteAlias | undefined {
  return sourceCatalog.routeAliases?.find((entry) => entry.id === id);
}
export function canonicalRouteId(
  id: string,
  sourceCatalog: Pick<Catalog, 'routeAliases'> = catalog,
): string {
  return getRouteAlias(id, sourceCatalog)?.routeId ?? id;
}
export function resolveRoute(
  id: string,
  sourceCatalog: Pick<Catalog, 'routes' | 'routeAliases'> = catalog,
): ResolvedCatalogRoute | undefined {
  return resolveCatalogRoute(sourceCatalog, id);
}
export function getRoute(
  id: string,
  sourceCatalog: Pick<Catalog, 'routes' | 'routeAliases'> = catalog,
): Route | undefined {
  return resolveRoute(id, sourceCatalog)?.route;
}
export function getModelRoutes(
  id: string,
  sourceCatalog: Pick<Catalog, 'models' | 'deployments' | 'routes'> = catalog,
): Route[] {
  return selectModelRoutes(id, sourceCatalog);
}

export { catalogSearchFiltersSchema, catalogSearchQuerySchema, resolveCatalogSearchTerm };

function profileAcceptsRole(profile: GenerationDefinition, role: string) {
  const [field, type] = role.split('.');
  if (
    ![...profile.commonArguments, ...profile.modelSpecificArguments].includes(
      field as keyof typeof profile.defaults,
    )
  )
    return false;
  if (field === 'references')
    return profile.capabilities.references.types.includes(
      type as 'image' | 'video' | 'audio' | 'document' | 'mesh',
    );
  if (field === 'keyframes') return profile.capabilities.frames.keyframesMaximum > 0;
  if (field === 'firstFrame') return profile.capabilities.frames.first;
  if (field === 'lastFrame') return profile.capabilities.frames.last;
  return true;
}

/** What one model can do that fits the search, before asking which provider offers it. */
function searchedProfiles(model: Model, filters: CatalogSearchFilters): GenerationDefinition[] {
  // Match roles within the requested operation.
  return generationOperations
    .flatMap((operation) => {
      const definition = getGenerationDefinition(model.id, operation);
      return definition ? [definition] : [];
    })
    .filter(
      (profile) =>
        (!filters.operation || profile.operation === filters.operation) &&
        (!filters.capability || profile.capabilities.audioTasks?.includes(filters.capability)) &&
        (!filters.inputRole || profileAcceptsRole(profile, filters.inputRole)),
    );
}

/** The searched profiles that a route offers, with provider and region matched on that same route. */
function matchingProfiles(model: Model, filters: CatalogSearchFilters): GenerationDefinition[] {
  const profiles = searchedProfiles(model, filters);
  return filters.providerId || filters.region || filters.capability
    ? profiles.filter((profile) =>
        catalog.routes.some((route) => {
          if (
            route.modelId !== model.id ||
            route.status === 'retired' ||
            (filters.capability === 'custom-voice-id' && route.adapter !== 'xai') ||
            !route.operations.includes(profile.operation)
          )
            return false;
          const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
          return (
            !!deployment &&
            (!filters.providerId || filters.providerId === deployment.providerId) &&
            (!filters.region || filters.region === deployment.endpointRegion)
          );
        }),
      )
    : profiles;
}

/**
 * The operations a search is about for one model. Provider and region do not narrow this: when they
 * offer none of these operations, the answer is "no route", not the price of some other operation.
 */
export function searchedOperations(model: Model, filters: CatalogSearchFilters = {}): Operation[] {
  const operations = searchedProfiles(model, filters).map((profile) => profile.operation);
  if (!filters.collection) return operations;
  const about = collectionOperations(filters.collection, model.id);
  const both = operations.filter((operation) => about.includes(operation));
  // An explicit filter, such as operation, wins over the collection.
  return both.length ? both : operations;
}

export function searchCatalog(query = '', filters: CatalogSearchFilters = {}) {
  const term = query.trim().toLocaleLowerCase();
  const normalized = (value: string) => value.toLocaleLowerCase().replace(/[-_.]/g, ' ');
  const collectionModelIds = filters.collection
    ? (() => {
        const entry = getCollection(filters.collection, catalog);
        return entry ? new Set(entry.modelIds) : new Set<string>();
      })()
    : null;
  return catalog.models.filter((model) => {
    if (isRetired(model)) return false;
    if (collectionModelIds && !collectionModelIds.has(model.id)) return false;
    if (filters.modality && model.modality !== filters.modality) return false;
    if (filters.familyId && model.familyId !== filters.familyId) return false;
    const eligible = matchingProfiles(model, filters);
    if (!eligible.length) return false;
    const searchable = [
      model.id,
      model.name,
      model.creator,
      model.familyId,
      ...model.aliases,
      ...eligible.flatMap((profile) => [
        profile.operation,
        ...(profile.capabilities.audioTasks ?? [])
          .filter(
            (c) =>
              c !== 'custom-voice-id' ||
              ((!filters.providerId || filters.providerId === 'xai') &&
                (!filters.region ||
                  catalog.deployments.some(
                    (d) => d.providerId === 'xai' && d.endpointRegion === filters.region,
                  ))),
          )
          .flatMap(audioSearchTerms),
        ...profile.commonArguments,
        ...profile.modelSpecificArguments,
        ...profile.capabilities.references.types.map((type) => `references.${type}`),
      ]),
    ];
    return (
      !term ||
      searchable.some(
        (value) =>
          value.toLocaleLowerCase().includes(term) || normalized(value).includes(normalized(term)),
      )
    );
  });
}

function validatePublishedPricingEvidence(
  published: RoutePublishedPricing,
  route: Route,
  label: string,
  errors: string[],
): void {
  const { summary, source, conditions, outputRates } = published;
  let validSource = false;
  try {
    const url = new URL(source.url);
    validSource = url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    /* Invalid catalog evidence is reported below. */
  }
  if (
    !summary.trim() ||
    !conditions.length ||
    conditions.some((condition) => !condition.trim()) ||
    outputRates?.some((rate) => !Number.isSafeInteger(rate.usdMicros) || rate.usdMicros <= 0) ||
    !validSource ||
    !/^\d{4}-\d{2}-\d{2}$/.test(source.checkedAt) ||
    !Number.isFinite(Date.parse(source.checkedAt))
  )
    errors.push(`Invalid published tariff evidence for ${label}`);
  if (outputRates?.some((rate) => rate.operation && !route.operations.includes(rate.operation)))
    errors.push(`Published tariff output rate lists unsupported operation for ${label}`);
}

export const MIN_SERIES_DESCRIPTION_LENGTH = 80;

/**
 * Enforces that every public ModelSeries declares a unique, informative description
 * of at least MIN_SERIES_DESCRIPTION_LENGTH normalized characters.
 */
export function validateSeriesDescriptions(
  seriesList: readonly Pick<ModelSeries, 'id' | 'description'>[] = modelSeries,
): string[] {
  const errors: string[] = [];
  const seenDescriptions = new Map<string, string>();
  for (const series of seriesList) {
    const normalized = series.description.trim().replace(/\s+/g, ' ');
    if (normalized.length < MIN_SERIES_DESCRIPTION_LENGTH) {
      errors.push(
        `Series ${series.id} description is too short (${normalized.length} chars; minimum ${MIN_SERIES_DESCRIPTION_LENGTH}).`,
      );
    }
    const dedupeKey = normalized.toLowerCase();
    const existing = seenDescriptions.get(dedupeKey);
    if (existing) {
      errors.push(
        `Series ${series.id} duplicates description of ${existing}; every ModelSeries must have a unique description.`,
      );
    } else if (dedupeKey.length > 0) {
      seenDescriptions.set(dedupeKey, series.id);
    }
  }
  return errors;
}

/** Such as "2027-02-10", but not "2027-02-30". */
function isCalendarDay(value: string): boolean {
  const day = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function validateCatalog(): string[] {
  const errors: string[] = [...validateSeriesCatalog(), ...validateSeriesDescriptions(modelSeries)];
  const providerIds = new Set(catalog.providers.map((provider) => provider.id));
  for (const [name, items] of Object.entries(catalog)) {
    if (!Array.isArray(items)) continue;
    const ids = new Set<string>();
    for (const item of items) {
      if (ids.has(item.id)) errors.push(`${name}: duplicate ID ${item.id}`);
      ids.add(item.id);
    }
  }
  const deploymentsById = new Map(
    catalog.deployments.map((deployment) => [deployment.id, deployment]),
  );
  for (const model of catalog.models) {
    if (new Set(model.authorProviderIds).size !== model.authorProviderIds.length)
      errors.push(`Duplicate author provider for ${model.id}`);
    for (const id of model.authorProviderIds)
      if (!providerIds.has(id)) errors.push(`Unknown author provider ${id} for ${model.id}`);
    const modelRoutes = catalog.routes.filter((route) => route.modelId === model.id);
    const orderedRoutes = groupRoutesByProvider(
      modelRoutes,
      deploymentsById,
      model.authorProviderIds,
    );
    if (modelRoutes.some((route, index) => route.id !== orderedRoutes[index]?.id))
      errors.push(`Official routes must precede third-party routes for ${model.id}`);
    const { shutdownOn, replacements = [] } = model.lifecycle ?? {};
    if (shutdownOn !== undefined && !isCalendarDay(shutdownOn))
      errors.push(`Invalid shutdown day ${shutdownOn} for ${model.id}`);
    for (const id of replacements) {
      const next = catalog.models.find((entry) => entry.id === id);
      if (!next) errors.push(`Unknown replacement ${id} for ${model.id}`);
      else if (next.lifecycle)
        errors.push(`Replacement ${id} for ${model.id} is being withdrawn itself`);
    }
  }
  for (const deployment of catalog.deployments) {
    if (!providerIds.has(deployment.providerId))
      errors.push(`Unknown provider for ${deployment.id}`);
  }
  const activeDeploymentRoutes = new Map<string, string>();
  const routesById = new Map(catalog.routes.map((route) => [route.id, route]));
  for (const route of catalog.routes) {
    if (!getModel(route.modelId)) errors.push(`Unknown model for ${route.id}`);
    else if (canonicalModelId(route.modelId) !== route.modelId)
      errors.push(`Noncanonical model reference for ${route.id}`);
    if (!catalog.deployments.some((deployment) => deployment.id === route.deploymentId))
      errors.push(`Unknown deployment for ${route.id}`);
    if (!route.operations.length) errors.push(`Missing operations for ${route.id}`);
    if (new Set(route.operations).size !== route.operations.length)
      errors.push(`Duplicate operations for ${route.id}`);
    if (route.feature) {
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(route.feature.id) ||
        !route.feature.label.trim() ||
        (route.feature.summary !== undefined && !route.feature.summary.trim())
      )
        errors.push(`Invalid route feature metadata for ${route.id}`);
    }
    if (route.status !== 'retired') {
      const deploymentKey = `${route.modelId}|${route.deploymentId}`;
      const existing = activeDeploymentRoutes.get(deploymentKey);
      if (existing)
        errors.push(
          `Duplicate active routes for ${route.modelId} on ${route.deploymentId}: ${existing} and ${route.id} must be unified into one canonical route`,
        );
      else activeDeploymentRoutes.set(deploymentKey, route.id);
    }
    if (route.upstreamEndpoints) {
      for (const [operation, endpoint] of Object.entries(route.upstreamEndpoints)) {
        if (!route.operations.includes(operation as Operation))
          errors.push(`Upstream endpoint lists unsupported operation ${operation} for ${route.id}`);
        if (!endpoint?.trim())
          errors.push(`Empty upstream endpoint for ${route.id} (${operation})`);
      }
    }
    if (route.operationCapabilities) {
      for (const [operation, cap] of Object.entries(route.operationCapabilities)) {
        if (!route.operations.includes(operation as Operation))
          errors.push(
            `Operation capability override lists unsupported operation ${operation} for ${route.id}`,
          );
        if (!cap) continue;
        if (cap.resolutions?.some((res) => !route.resolutions.includes(res)))
          errors.push(
            `Operation capability resolution outside route resolutions for ${route.id} (${operation})`,
          );
        if (cap.durations?.some((duration) => !route.durations.includes(duration)))
          errors.push(
            `Operation capability duration outside route durations for ${route.id} (${operation})`,
          );
        if (cap.source && !cap.source.url.startsWith('https://'))
          errors.push(`Invalid operation capability source for ${route.id} (${operation})`);
        if (cap.pricingSource && !cap.pricingSource.url.startsWith('https://'))
          errors.push(`Invalid operation capability pricingSource for ${route.id} (${operation})`);
        if (cap.publishedPricing)
          validatePublishedPricingEvidence(
            cap.publishedPricing,
            route,
            `${route.id} (${operation})`,
            errors,
          );
      }
    }
    if (route.liveVerification) {
      const verifiedOps = route.liveVerification.operations ?? [route.liveVerification.operation];
      if (
        !route.operations.includes(route.liveVerification.operation) ||
        verifiedOps.some((operation) => !route.operations.includes(operation))
      )
        errors.push(`Live verification lists unsupported operation for ${route.id}`);
      if (
        route.liveVerification.duration !== undefined &&
        (!Number.isFinite(route.liveVerification.duration) || route.liveVerification.duration <= 0)
      )
        errors.push(`Live verification lists invalid duration for ${route.id}`);
    }
    if (!route.source.url.startsWith('https://') || !route.pricingSource.url.startsWith('https://'))
      errors.push(`Missing source for ${route.id}`);
    if (route.rates.some((rate) => !Number.isSafeInteger(rate.usdMicros) || rate.usdMicros <= 0))
      errors.push(`Invalid rate for ${route.id}`);
    if (route.rates.some((rate) => rate.operation && !route.operations.includes(rate.operation)))
      errors.push(`Rate lists unsupported operation for ${route.id}`);
    if (route.publishedPricing)
      validatePublishedPricingEvidence(route.publishedPricing, route, route.id, errors);
  }
  for (const alias of catalog.routeAliases ?? []) {
    if (routesById.has(alias.id))
      errors.push(`Route alias collides with canonical route ID ${alias.id}`);
    const target = routesById.get(alias.routeId);
    if (!target) errors.push(`Route alias ${alias.id} references unknown route ${alias.routeId}`);
    else if (alias.operation && !target.operations.includes(alias.operation))
      errors.push(
        `Route alias ${alias.id} lists unsupported operation ${alias.operation} for ${alias.routeId}`,
      );
  }
  errors.push(...validateCatalogPricing(catalog));
  errors.push(...validateManagedBillingCoverage(catalog));
  errors.push(...validateCollectionsCatalog(catalog));
  errors.push(...validatePrivacyDisclosures(catalog));
  errors.push(...validatePreviewModels(modelProviders, modelSeries, catalog.models));
  return errors;
}

const MANAGED_CHECK_IMAGE_ASSET = {
  assetKey: 'inputs/catalog-check/00000000-0000-4000-8000-000000000001.png',
} as const;
const MANAGED_CHECK_VIDEO_ASSET = {
  assetKey: 'inputs/catalog-check/00000000-0000-4000-8000-000000000002.mp4',
} as const;
const MANAGED_CHECK_AUDIO_ASSET = {
  assetKey: 'inputs/catalog-check/00000000-0000-4000-8000-000000000003.mp3',
} as const;
const MANAGED_CHECK_MESH_ASSET = {
  assetKey: 'inputs/catalog-check/00000000-0000-4000-8000-000000000004.glb',
} as const;

function buildCanonicalManagedCheckRequest(
  route: Route,
  operation: Operation,
  definition: GenerationDefinition,
  options: {
    resolution?: string;
    aspectRatioOverride?: string;
    useVideoReference?: boolean;
    useAudioReference?: boolean;
    useImageReference?: boolean;
    useAutoDuration?: boolean;
    includeMask?: boolean;
    extraInput?: Record<string, unknown>;
  } = {},
): GenerateInput {
  const allowed = new Set<string>([
    ...definition.commonArguments,
    ...definition.modelSpecificArguments,
  ]);
  const input: Record<string, unknown> = {};

  if (allowed.has('prompt') && (definition.promptRequired || operation !== 'image-upscale')) {
    input.prompt = 'Canonical managed billing coverage check prompt';
  }
  if (operation === 'image-to-video') {
    if (definition.capabilities.frames.first && allowed.has('firstFrame')) {
      input.firstFrame = MANAGED_CHECK_IMAGE_ASSET;
    } else if (allowed.has('references') && definition.capabilities.references.types.length > 0) {
      input.references = [{ type: 'image', asset: MANAGED_CHECK_IMAGE_ASSET }];
    }
  } else if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'background-remove' ||
    operation === 'reference-to-video' ||
    operation === 'image-to-3d'
  ) {
    if (allowed.has('references') && definition.capabilities.references.types.length > 0) {
      const refType =
        options.useVideoReference && definition.capabilities.references.types.includes('video')
          ? 'video'
          : definition.capabilities.references.types.includes('image')
            ? 'image'
            : definition.capabilities.references.types[0]!;
      const asset =
        refType === 'video'
          ? MANAGED_CHECK_VIDEO_ASSET
          : refType === 'audio'
            ? MANAGED_CHECK_AUDIO_ASSET
            : refType === 'mesh'
              ? MANAGED_CHECK_MESH_ASSET
              : MANAGED_CHECK_IMAGE_ASSET;
      input.references = [{ type: refType, asset }];
    }
    if (options.includeMask && allowed.has('mask')) {
      input.mask = MANAGED_CHECK_IMAGE_ASSET;
    }
  } else if (operation === '3d-retexture') {
    if (allowed.has('sourceMesh')) {
      input.sourceMesh = MANAGED_CHECK_MESH_ASSET;
    }
    if (
      allowed.has('references') &&
      definition.capabilities.references.types.includes('image') &&
      (!allowed.has('prompt') || options.useImageReference)
    ) {
      input.references = [{ type: 'image', asset: MANAGED_CHECK_IMAGE_ASSET }];
    }
  } else if (operation === '3d-rig') {
    if (allowed.has('sourceMesh')) {
      input.sourceMesh = MANAGED_CHECK_MESH_ASSET;
    }
  } else if (operation === 'world-session') {
    if (allowed.has('maxDurationSeconds') && definition.capabilities.session) {
      input.maxDurationSeconds =
        definition.defaults.maxDurationSeconds ??
        definition.capabilities.session.defaultMaxDurationSeconds;
    }
    if (
      options.useImageReference &&
      allowed.has('firstFrame') &&
      definition.capabilities.frames.first
    ) {
      input.firstFrame = MANAGED_CHECK_IMAGE_ASSET;
    }
  } else if (operation === 'video-edit' || operation === 'video-extend') {
    if (allowed.has('sourceVideo')) {
      input.sourceVideo = MANAGED_CHECK_VIDEO_ASSET;
    }
  } else if (
    (operation === 'text-to-audio' || operation === 'text-to-speech') &&
    allowed.has('references')
  ) {
    if (options.useAudioReference && definition.capabilities.references.types.includes('audio')) {
      input.references = [{ type: 'audio', asset: MANAGED_CHECK_AUDIO_ASSET }];
    } else if (
      options.useImageReference &&
      definition.capabilities.references.types.includes('image')
    ) {
      input.references = [{ type: 'image', asset: MANAGED_CHECK_IMAGE_ASSET }];
    }
  }

  if (isAudioTask(operation)) Object.assign(input, audioTaskExample(operation));
  if (operation === 'code-to-video' && !definition.promptRequired) input.script = 'import bpy';
  if (options.resolution && allowed.has('resolution')) {
    input.resolution = options.resolution;
  }
  if (allowed.has('duration')) {
    const opDurations = routeDurationsForOperation(route, operation);
    const durationSuppressed =
      route.operationCapabilities?.[operation]?.durations !== undefined && opDurations.length === 0;
    const defaultDur = definition.defaults.duration;
    if (durationSuppressed) {
      // Operation derives duration from source video and rejects explicit duration on this route.
    } else if (options.useAutoDuration && definition.capabilities.duration?.auto) {
      input.duration = 'auto';
    } else if (
      typeof defaultDur === 'number' &&
      (!opDurations.length || opDurations.includes(defaultDur))
    ) {
      input.duration = defaultDur;
    } else if (opDurations.length > 0) {
      input.duration = opDurations[0];
    } else if (defaultDur !== undefined) {
      input.duration = defaultDur;
    }
  }
  if (allowed.has('aspectRatio') && options.aspectRatioOverride) {
    input.aspectRatio = options.aspectRatioOverride;
  }
  if (allowed.has('audio') && definition.defaults.audio !== undefined) {
    input.audio = definition.defaults.audio;
  }
  if (options.extraInput) {
    Object.assign(input, options.extraInput);
  }

  return {
    modelId: route.modelId,
    operation,
    routeId: route.id,
    billing: 'managed',
    input,
  } as GenerateInput;
}

/**
 * Enforces the platform invariant that EVERY active catalog route backed by an execution
 * adapter supports `billing: "managed"` across every registered generation operation,
 * supported resolution, and key variable-billing modes (video references, auto duration,
 * inpainting masks, 3D option tiers, and world session duration/seed modes) — never silently
 * degrading an executable API/MCP operation to BYOK-only.
 */
export function validateManagedBillingCoverage(sourceCatalog: Catalog = catalog): string[] {
  const errors: string[] = [];

  const checkManagedVariant = (
    route: Route,
    operation: Operation,
    definition: GenerationDefinition,
    label: string,
    opts: {
      resolution?: string;
      aspectRatioOverride?: string;
      useVideoReference?: boolean;
      useAudioReference?: boolean;
      useImageReference?: boolean;
      useAutoDuration?: boolean;
      includeMask?: boolean;
      extraInput?: Record<string, unknown>;
    },
  ): { status: 'valid' | 'invalid-input' | 'failed'; issues?: RouteCandidate['issues'] } => {
    const rawRequest = buildCanonicalManagedCheckRequest(route, operation, definition, opts);
    let parsed: GenerateInput;
    try {
      parsed = parseGenerationRequest(rawRequest);
    } catch {
      return { status: 'invalid-input' };
    }
    let plan: GenerationPlan;
    try {
      plan = planGeneration(parsed, { executableRouteIds: [route.id], sourceCatalog });
    } catch (error) {
      errors.push(
        `Managed billing invariant violated: ${route.id} (${label}) threw during planGeneration (${error instanceof Error ? error.message : String(error)}).`,
      );
      return { status: 'failed' };
    }
    const candidate = plan.candidates.find((item) => item.routeId === route.id);
    if (!candidate) {
      errors.push(
        `Managed billing invariant violated: ${route.id} (${label}) missing from planGeneration candidates.`,
      );
      return { status: 'failed' };
    }
    if ((candidate.issues?.length ?? 0) > 0) {
      return { status: 'invalid-input', issues: candidate.issues };
    }
    const candidateReserve =
      plan.candidateReservationMicros?.[route.id] ?? candidate.estimatedCostMicros;
    if (
      candidate.estimatedCostMicros === null ||
      !Number.isSafeInteger(candidate.estimatedCostMicros) ||
      candidate.estimatedCostMicros <= 0 ||
      candidateReserve === null ||
      !Number.isSafeInteger(candidateReserve) ||
      candidateReserve < candidate.estimatedCostMicros ||
      !candidate.executable ||
      plan.selectedRouteId !== route.id ||
      plan.reservationMicros !== candidateReserve
    ) {
      errors.push(
        `Managed billing invariant violated: ${route.id} (${label}) has active adapter "${route.adapter}" but failed managed quoting (${candidate.reason ?? 'estimatedCostMicros is null'}). Add a fixed tariff in route.rates or an explicit conservative upper bound in boundedTokenEstimate/boundedManagedRouteQuote.`,
      );
      return { status: 'failed' };
    }
    return { status: 'valid' };
  };

  const isDocumentedAdapterUnsupportedResolution = (
    route: Route,
    operation: Operation,
    resolution: string | undefined,
  ): boolean => {
    const res = resolution?.toUpperCase();
    // Explicitly documented comparison-only resolutions rejected by their adapter/profile:
    // 1. xAI direct grok-imagine-image-2.0 publishes 1.5K in pricing comparisons while xai.ts supports 1K/2K only.
    if (
      route.modelId === 'xai/grok-imagine-image-2.0' &&
      route.adapter === 'xai' &&
      res === '1.5K'
    ) {
      return true;
    }
    // 2. xAI grok-imagine-video-1.5 caps reference-to-video at 720p (1080p is t2v/i2v only).
    if (
      route.modelId === 'xai/grok-imagine-video-1.5' &&
      operation === 'reference-to-video' &&
      res === '1080P'
    ) {
      return true;
    }
    return false;
  };

  for (const route of sourceCatalog.routes) {
    if (route.status === 'retired' || route.adapter === null) continue;
    const model = sourceCatalog.models.find(
      (item) => item.id === canonicalModelId(route.modelId) || item.aliases.includes(route.modelId),
    );
    if (!model || canonicalModelId(route.modelId) !== route.modelId) continue;

    for (const operation of route.operations) {
      const definition = getGenerationDefinition(route.modelId, operation);
      if (!definition) {
        errors.push(
          `Catalog invariant violated: ${route.id} advertises operation "${operation}" for "${route.modelId}", but no generation schema is registered for that model/operation.`,
        );
        continue;
      }

      const allowed = new Set<string>([
        ...definition.commonArguments,
        ...definition.modelSpecificArguments,
      ]);
      const opResolutions = routeResolutionsForOperation(route, operation);
      const allowsResolution = allowed.has('resolution');
      const resolutionTargets: Array<string | undefined> =
        allowsResolution && opResolutions.length > 0 ? opResolutions : [undefined];

      const validTargets: Array<{ resolution?: string; aspectRatioOverride?: string }> = [];
      for (const resolution of resolutionTargets) {
        if (isDocumentedAdapterUnsupportedResolution(route, operation, resolution)) continue;
        const aspectRatioCandidates: Array<string | undefined> =
          definition.capabilities.aspectRatios.includes('16:9') ? [undefined, '16:9'] : [undefined];

        let outcome: 'valid' | 'invalid-input' | 'failed' = 'invalid-input';
        let matchedAspectRatio: string | undefined;
        for (const aspectRatioOverride of aspectRatioCandidates) {
          const result = checkManagedVariant(
            route,
            operation,
            definition,
            `${operation}${resolution ? `, ${resolution}` : ''}`,
            { resolution, aspectRatioOverride },
          );
          outcome = result.status;
          if (outcome !== 'invalid-input') {
            matchedAspectRatio = aspectRatioOverride;
            break;
          }
        }
        if (outcome === 'valid') {
          validTargets.push({ resolution, aspectRatioOverride: matchedAspectRatio });
        } else if (outcome === 'invalid-input') {
          errors.push(
            `Managed billing invariant violated: advertised target ${route.id} (${operation}${resolution ? `, ${resolution}` : ''}) was rejected instead of producing a managed quote.`,
          );
        }
      }

      if (validTargets.length === 0) {
        errors.push(
          `Managed billing invariant violated: no valid canonical managed target executed for ${route.id} (${operation}).`,
        );
        continue;
      }

      const firstValid = validTargets[0]!;
      // Also verify high-risk variable-billing modes supported by the operation profile.
      if (
        operation === 'reference-to-video' &&
        definition.capabilities.references.types.includes('video')
      ) {
        const res = checkManagedVariant(route, operation, definition, `${operation}, video-ref`, {
          resolution: firstValid.resolution,
          aspectRatioOverride: firstValid.aspectRatioOverride,
          useVideoReference: true,
        });
        if (
          res.status === 'invalid-input' &&
          !res.issues?.every((i) => i.code === 'unsupported_reference_type')
        ) {
          errors.push(
            `Managed billing invariant violated: ${route.id} (${operation}, video-ref) was rejected instead of producing a managed quote.`,
          );
        }
      }
      if (
        (operation === 'text-to-audio' || operation === 'text-to-speech') &&
        definition.capabilities.references.types.includes('audio')
      ) {
        const res = checkManagedVariant(route, operation, definition, `${operation}, audio-ref`, {
          useAudioReference: true,
        });
        if (
          res.status === 'invalid-input' &&
          !res.issues?.every((i) => i.code === 'unsupported_reference_type')
        ) {
          errors.push(
            `Managed billing invariant violated: ${route.id} (${operation}, audio-ref) was rejected instead of producing a managed quote.`,
          );
        }
      }
      if (
        (operation === 'text-to-audio' || operation === 'text-to-speech') &&
        definition.capabilities.references.types.includes('image')
      ) {
        const res = checkManagedVariant(route, operation, definition, `${operation}, image-ref`, {
          useImageReference: true,
        });
        if (
          res.status === 'invalid-input' &&
          !res.issues?.every((i) => i.code === 'unsupported_reference_type')
        ) {
          errors.push(
            `Managed billing invariant violated: ${route.id} (${operation}, image-ref) was rejected instead of producing a managed quote.`,
          );
        }
      }
      if (allowed.has('duration') && definition.capabilities.duration?.auto) {
        const res = checkManagedVariant(
          route,
          operation,
          definition,
          `${operation}, duration=auto`,
          {
            resolution: firstValid.resolution,
            aspectRatioOverride: firstValid.aspectRatioOverride,
            useAutoDuration: true,
          },
        );
        if (
          res.status === 'invalid-input' &&
          !res.issues?.every(
            (i) => i.code === 'unsupported_duration' && i.field === 'input.duration',
          )
        ) {
          errors.push(
            `Managed billing invariant violated: ${route.id} (${operation}, duration=auto) was rejected instead of producing a managed quote.`,
          );
        }
      }
      if (operation === 'image-edit' && allowed.has('mask')) {
        for (const target of validTargets) {
          const res = checkManagedVariant(
            route,
            operation,
            definition,
            `${operation}${target.resolution ? `, ${target.resolution}` : ''}, mask`,
            {
              resolution: target.resolution,
              aspectRatioOverride: target.aspectRatioOverride,
              includeMask: true,
            },
          );
          if (
            res.status === 'invalid-input' &&
            !res.issues?.every((i) => i.code === 'unsupported_argument' && i.field === 'input.mask')
          ) {
            errors.push(
              `Managed billing invariant violated: ${route.id} (${operation}${target.resolution ? `, ${target.resolution}` : ''}, mask) was rejected instead of producing a managed quote.`,
            );
          }
        }
      }
      if (model.modality === '3d') {
        const optionChecks: Array<[string, Record<string, unknown>]> = [];
        if (allowed.has('pbr') && definition.capabilities.pbr) {
          optionChecks.push(['pbr=true', { pbr: true }]);
        }
        if (allowed.has('texture') && definition.capabilities.texture) {
          optionChecks.push([
            'texture=false',
            { texture: false, ...(allowed.has('pbr') ? { pbr: false } : {}) },
          ]);
        }
        for (const gq of definition.capabilities.geometryQuality ?? []) {
          optionChecks.push([`geometryQuality=${gq}`, { geometryQuality: gq }]);
        }
        for (const tr of definition.capabilities.textureResolution ?? []) {
          optionChecks.push([`textureResolution=${tr}`, { textureResolution: tr }]);
        }
        if (
          operation === 'image-to-3d' &&
          (definition.capabilities.references.maximum.image ?? 1) > 1
        ) {
          optionChecks.push([
            'multi-view',
            {
              references: [
                { type: 'image', asset: MANAGED_CHECK_IMAGE_ASSET },
                { type: 'image', asset: MANAGED_CHECK_IMAGE_ASSET },
              ],
            },
          ]);
        }
        for (const [optLabel, extraInput] of optionChecks) {
          checkManagedVariant(route, operation, definition, `${operation}, ${optLabel}`, {
            resolution: firstValid.resolution,
            extraInput,
          });
        }
      }
      if (operation === 'world-session' && definition.capabilities.session) {
        checkManagedVariant(route, operation, definition, `${operation}, maxDuration`, {
          resolution: firstValid.resolution,
          extraInput: { maxDurationSeconds: definition.capabilities.session.maxDurationSeconds },
        });
        if (definition.capabilities.frames.first) {
          checkManagedVariant(route, operation, definition, `${operation}, seedImage`, {
            resolution: firstValid.resolution,
            useImageReference: true,
          });
        }
      }
    }
  }

  return errors;
}

function validateInput(input: GenerateInput, sourceCatalog: Catalog = catalog): Model {
  const canonicalId = canonicalModelId(input.modelId);
  const model = sourceCatalog.models.find(
    (item) => item.id === canonicalId || item.aliases.includes(input.modelId),
  );
  if (!model)
    throw new CatalogError('model_not_found', 'The requested exact model is not in the catalog.');
  return model;
}

export function generationProfiles(modelId: string): GenerationProfile[] {
  return generationOperations.flatMap((operation) => {
    const definition = getGenerationDefinition(modelId, operation);
    return definition
      ? [
          {
            ...definition,
            inputSchema: getGenerationSchema(modelId, operation)!,
            examples: generationExamples(definition),
          },
        ]
      : [];
  });
}

export function getPublishedRate(route: Route, operation: Operation, resolution?: string) {
  const target = resolution ?? '';
  return (
    route.rates.find((rate) => rate.resolution === target && rate.operation === operation) ??
    route.rates.find((rate) => rate.resolution === target && rate.operation === undefined)
  );
}

const estimateOverBudget = 'Estimated cost exceeds the request budget.';
const holdOverBudget =
  'Maximum spend ceiling exceeds the request budget; raise maxCostMicros to cover this variable-billed route.';

// A priced comparison-only route may also exceed the budget. Only report a
// budget blocker for a configured route and its final (possibly discounted) hold.
export function minimumBlockedHold(
  plan: GenerationPlan,
  executableRouteIds: readonly string[],
  input: GenerateInput,
): number | null {
  const limit = input.maxCostMicros;
  if (input.billing === 'byok' || limit === undefined || plan.selectedRouteId !== null) return null;
  let required: number | null = null;
  for (const candidate of plan.candidates) {
    if (
      (input.routeId && input.routeId !== candidate.routeId) ||
      !executableRouteIds.includes(candidate.routeId) ||
      (candidate.reason !== estimateOverBudget && candidate.reason !== holdOverBudget)
    )
      continue;
    const hold =
      plan.candidateReservationMicros?.[candidate.routeId] ?? candidate.estimatedCostMicros;
    if (hold !== null && Number.isSafeInteger(hold) && hold > limit)
      required = required === null ? hold : Math.min(required, hold);
  }
  return required;
}

/**
 * Why a request finds no route: the named one is closed, or every route of the model is. It starts
 * with the ID, because a batch or a comparison names more than one.
 */
export function closedRouteNotice(
  modelId: string,
  sourceCatalog: Pick<Catalog, 'routes'> = catalog,
  routeId?: string,
): string | undefined {
  const routes = sourceCatalog.routes.filter(
    (route) => route.modelId === modelId && (!routeId || route.id === routeId),
  );
  const retirement = routes[0]?.retirement;
  return retirement && routes.every((route) => route.status === 'retired')
    ? `${routeId ?? modelId}: ${routeRetirementNotice(retirement)}`
    : undefined;
}

export function planGeneration(
  input: GenerateInput,
  options: {
    executableRouteIds?: string[];
    /** Why a configured adapter cannot run this exact request, by canonical route ID. */
    refusalReasons?: ReadonlyMap<string, string>;
    deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
    metrics?: RouteMetrics[];
    inputMedia?: InputMediaHints;
    sourceCatalog?: Catalog;
  } = {},
): GenerationPlan {
  const activeCatalog = options.sourceCatalog ?? catalog;
  input = parseGenerationRequest(input);
  const args = input.input;
  const model = validateInput(input, activeCatalog);
  const policy = input.routing ?? {};
  const resolvedPin = input.routeId ? resolveRoute(input.routeId, activeCatalog) : undefined;
  const pinnedRouteId = resolvedPin?.route.id ?? input.routeId;
  const pinnedAlias = resolvedPin?.alias;
  if (input.routeId && resolvedPin?.route.modelId !== model.id) {
    const activeModelRoutes = activeCatalog.routes.filter(
      (route) => route.modelId === model.id && route.status !== 'retired',
    );
    const opRoutes = activeModelRoutes.filter((route) =>
      route.operations.includes(input.operation),
    );
    const validRouteIds = (opRoutes.length > 0 ? opRoutes : activeModelRoutes).map(
      (route) => route.id,
    );
    const validRoutesNote = validRouteIds.length
      ? ` Valid routes for "${model.id}" (${input.operation}): ${validRouteIds.join(', ')}. Omit routeId to compare all routes.`
      : ` Omit routeId to compare all routes for "${model.id}".`;
    const message = resolvedPin
      ? `The pinned route "${input.routeId}" does not serve this exact model ("${model.id}"); it serves "${resolvedPin.route.modelId}".${validRoutesNote}`
      : `The pinned route "${input.routeId}" does not serve this exact model ("${model.id}") and was not found in the catalog.${validRoutesNote}`;
    throw new CatalogError('route_model_mismatch', message, {
      ...(resolvedPin ? { routeModelId: resolvedPin.route.modelId } : {}),
      ...(validRouteIds.length ? { validRouteIds } : {}),
    });
  }
  const eligible = activeCatalog.routes.filter((route) => {
    if (
      route.modelId !== model.id ||
      route.status === 'retired' ||
      (pinnedRouteId && route.id !== pinnedRouteId)
    )
      return false;
    const deployment = activeCatalog.deployments.find((item) => item.id === route.deploymentId)!;
    if (policy.providerIds && !policy.providerIds.includes(deployment.providerId)) return false;
    if (policy.deploymentIds && !policy.deploymentIds.includes(deployment.id)) return false;
    if (policy.endpointRegions && !policy.endpointRegions.includes(deployment.endpointRegion))
      return false;
    // An endpoint region cannot satisfy an inference-region constraint. All known processing regions must fit.
    if (
      policy.processingRegions &&
      (!deployment.processingRegions?.length ||
        !deployment.processingRegions.every((region) => policy.processingRegions!.includes(region)))
    )
      return false;
    if (policy.fidelity === 'native' && route.fidelity !== 'native') return false;
    return true;
  });
  if (!eligible.length) {
    const closed = closedRouteNotice(model.id, activeCatalog, pinnedRouteId);
    throw new CatalogError(
      'no_matching_route',
      closed ?? 'No route satisfies the exact model and regional/fidelity restrictions.',
    );
  }
  // When routing automatically on a deployment that splits operations into separate routes,
  // omit sibling routes for other operations once that deployment has a matching operation route.
  const deploymentsSupportingOperation = new Set(
    eligible
      .filter((route) => route.operations.includes(input.operation))
      .map((route) => route.deploymentId),
  );
  const evaluated = pinnedRouteId
    ? eligible
    : eligible.filter(
        (route) =>
          route.operations.includes(input.operation) ||
          !deploymentsSupportingOperation.has(route.deploymentId),
      );
  const executableIds = new Set(
    (options.executableRouteIds ?? []).flatMap((id) => {
      const resolved = resolveRoute(id, activeCatalog);
      if (resolved?.alias?.operation && resolved.alias.operation !== input.operation) return [];
      return [resolved?.route.id ?? id];
    }),
  );
  const deprioritizedIds =
    input.billing === 'byok'
      ? new Set<string>()
      : new Set(
          [...(options.deprioritizedRouteIds ?? [])].flatMap((id) => {
            const resolved = resolveRoute(id, activeCatalog);
            if (resolved?.alias?.operation && resolved.alias.operation !== input.operation)
              return [];
            return [resolved?.route.id ?? id];
          }),
        );
  const candidateReservationMicros: Record<string, number> = {};
  const candidates: RouteCandidate[] = evaluated
    .map((route) => {
      const deployment = activeCatalog.deployments.find((item) => item.id === route.deploymentId)!;
      const inputIssues = validateRouteInput(input, route);
      if (pinnedAlias?.operation && pinnedAlias.operation !== input.operation) {
        inputIssues.push({
          code: 'unsupported_operation',
          field: 'operation',
          message: `Route alias ${pinnedAlias.id} is bound to ${pinnedAlias.operation} and cannot execute ${input.operation}.`,
        });
      }
      const rate = getPublishedRate(route, input.operation, args.resolution);
      const upstream = resolveRouteUpstreamModelId(route, input.operation);
      const singleUtilityImageInput =
        (input.operation === 'background-remove' || input.operation === 'image-upscale') &&
        args.references?.length === 1 &&
        args.references[0]?.type === 'image';
      const freeVoiceCloneAudioInput =
        (input.operation === 'text-to-speech' || input.operation === 'voice-cloning') &&
        (route.modelId === 'alibaba/cosyvoice-v3-flash' ||
          route.modelId === 'alibaba/cosyvoice-v3-plus' ||
          route.modelId === 'qwen/qwen3-tts') &&
        args.references?.length === 1 &&
        args.references[0]?.type === 'audio';
      const is3dOp =
        input.operation === 'text-to-3d' ||
        input.operation === 'image-to-3d' ||
        input.operation === '3d-retexture' ||
        input.operation === '3d-rig';
      const isOptionTiered3dRoute =
        is3dOp &&
        (route.modelId === 'tripo/tripo-h3.5' ||
          route.modelId === 'tripo/tripo-h3.1' ||
          route.modelId === 'meshy/meshy-7.5' ||
          route.modelId === 'meshy/meshy-7-retexture' ||
          route.modelId === 'bytedance/seed3d-3.0' ||
          route.modelId === 'tencent/hunyuan-3d-3.6' ||
          route.modelId === 'tencent/hunyuan-3d-3.1-pro' ||
          route.modelId === 'tencent/hunyuan-3d-3.1-rapid' ||
          route.modelId === 'hyper3d/rodin-2.5' ||
          route.modelId === 'hyper3d/rodin-2' ||
          route.modelId === 'speridlabs/idol-max');
      const standard3dInput =
        is3dOp &&
        !isOptionTiered3dRoute &&
        (input.operation === 'image-to-3d' ||
          input.operation === '3d-retexture' ||
          input.operation === '3d-rig');
      // Reference media can incur additional input billing. No partial output-only estimate is used for admission.
      const extraInputs = Boolean(
        (args.references?.length &&
          !singleUtilityImageInput &&
          !freeVoiceCloneAudioInput &&
          !standard3dInput) ||
        args.sourceVideo ||
        (args.sourceMesh && !standard3dInput) ||
        args.mask ||
        args.elements?.length ||
        args.keyframes?.length ||
        input.previousJobId,
      );
      const count = args.count ?? 1;
      // Only complete, fixed-quantity tariffs qualify. Auto duration, exact sizes and special model modes need a qualified price first.
      const modelExtras = Boolean(
        isOptionTiered3dRoute ||
        args.draft ||
        args.draftJobId ||
        args.targetAudio ||
        args.layers ||
        args.thinking ||
        args.grounding ||
        args.shots?.length ||
        args.codec ||
        args.bitrateMode ||
        ((upstream === 'grok-imagine-image-2.0' ||
          upstream === 'xai/grok-imagine-image/v2.0/text-to-image') &&
          (count !== 1 || ![undefined, 'low'].includes(args.quality))) ||
        (route.adapter === 'minimax' &&
          !upstream.startsWith('MiniMax-H3-Image') &&
          args.promptExpansion !== undefined &&
          (upstream !== 'MiniMax-H3-Max' ||
            ![false, 'none', 'disabled'].includes(args.promptExpansion))) ||
        ((upstream === 'minimax/h3-max/text-to-video' ||
          upstream === 'minimax/h3-max-turbo/text-to-video' ||
          upstream === 'minimax/h3/text-to-video' ||
          upstream === 'minimax/h3/image-to-video') &&
          ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion)) ||
        (route.adapter === 'fal' &&
          route.modelId === 'google/nano-banana-2' &&
          args.thinkingLevel === 'high') ||
        (route.adapter === 'fal' &&
          route.modelId === 'bfl/flux-3-klein' &&
          args.aspectRatio !== undefined &&
          args.aspectRatio !== 'auto' &&
          args.aspectRatio !== '1:1') ||
        atlasCloudFramesCostExtra(route, input.operation) ||
        (route.adapter === 'atlascloud' && route.modelId === 'google/nano-banana-3') ||
        (route.adapter === 'atlascloud' &&
          route.modelId === 'xai/grok-imagine-image-2.0' &&
          ![undefined, 'low'].includes(args.quality)) ||
        (route.adapter === 'atlascloud' &&
          (route.modelId === 'minimax/h3' || route.modelId === 'minimax/h3-max') &&
          ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion)) ||
        (route.adapter === 'atlascloud' &&
          route.deploymentId === 'atlascloud-developer-undisclosed' &&
          (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
            route.modelId === 'openai/gpt-image-2.5-flare') &&
          (![undefined, 'auto', 'medium'].includes(args.quality) ||
            args.aspectRatio === 'auto' ||
            args.aspectRatio === 'source' ||
            (args.resolution?.toUpperCase() === '2K' &&
              (args.aspectRatio === '4:3' || args.aspectRatio === '3:4')))),
      );
      const characterEstimate =
        rate?.unit === 'character-1k' && typeof args.prompt === 'string'
          ? estimateCharacterCostMicros(
              route,
              rate.usdMicros,
              spokenText(input.operation, args.prompt),
            )
          : null;
      const quantity =
        rate?.unit === 'output-second'
          ? typeof args.duration === 'number'
            ? args.duration
            : null
          : rate?.unit === 'session-second'
            ? null
            : rate?.unit === 'character-1k'
              ? characterEstimate !== null
                ? 1
                : null
              : rate?.unit === 'megapixel'
                ? null
                : count;
      const canPrice =
        rate &&
        !inputIssues.length &&
        !extraInputs &&
        !modelExtras &&
        !args.size &&
        quantity !== null;
      const value = canPrice
        ? rate.unit === 'character-1k'
          ? characterEstimate
          : rate.usdMicros * quantity!
        : null;
      const rateEstimate = value !== null && Number.isSafeInteger(value) ? value : null;
      const quoteOptions: ManagedQuoteOptions | undefined = options.inputMedia
        ? { inputMedia: options.inputMedia }
        : undefined;
      const boundedQuote =
        rateEstimate === null && !inputIssues.length
          ? (boundedTokenEstimate(route, input, quoteOptions) ??
            boundedManagedRouteQuote(route, input, quoteOptions))
          : null;
      const estimate = rateEstimate ?? boundedQuote?.estimatedCostMicros ?? null;
      const reserve =
        rateEstimate ??
        (boundedQuote
          ? (boundedQuote.reservationMicros ?? boundedQuote.estimatedCostMicros)
          : null);
      if (reserve !== null) {
        candidateReservationMicros[route.id] = reserve;
      }
      const withinBudget =
        reserve === null || input.maxCostMicros === undefined || reserve <= input.maxCostMicros;
      const estimateExceedsBudget =
        estimate !== null && input.maxCostMicros !== undefined && estimate > input.maxCostMicros;
      const configured = executableIds.has(route.id) && route.adapter !== null;
      const refusal = configured ? undefined : options.refusalReasons?.get(route.id);
      const directBilling = input.billing === 'byok';
      const unboundedDirectBilling = directBilling && input.maxCostMicros === undefined;
      const executable =
        configured &&
        inputIssues.length === 0 &&
        ((estimate !== null && reserve !== null) || unboundedDirectBilling) &&
        withinBudget;
      const reason = inputIssues.length
        ? inputIssues[0]!.message
        : refusal !== undefined
          ? refusal
          : estimate === null && !unboundedDirectBilling
            ? 'Request price is not qualified; comparison only.'
            : !withinBudget
              ? estimateExceedsBudget
                ? estimateOverBudget
                : holdOverBudget
              : !configured
                ? 'No qualified adapter and regional credentials are configured.'
                : null;
      return {
        routeId: route.id,
        deploymentId: deployment.id,
        providerId: deployment.providerId,
        endpointRegion: deployment.endpointRegion,
        scope: deployment.scope,
        operations: [...route.operations],
        ...(route.feature ? { feature: route.feature } : {}),
        estimatedCostMicros: estimate,
        currency: 'USD' as const,
        executable,
        reason,
        source: boundedQuote?.source ?? routePricingSourceForOperation(route, input.operation),
        issues: inputIssues,
        notices: [
          ...(directBilling
            ? [
                'Your provider account is billed directly. OpenGen does not debit managed credit. Unknown provider charges cannot be capped by the gateway.',
              ]
            : []),
          ...(boundedQuote
            ? boundedQuote.notices
            : ['Published list-price estimate; not a guaranteed settled provider charge.']),
          ...(route.liveVerification
            ? [
                `Live verification covered ${(route.liveVerification.operations ?? [route.liveVerification.operation]).join(', ')}${route.liveVerification.resolution ? ` at ${route.liveVerification.resolution}` : ''}${route.liveVerification.duration === undefined ? '' : ` for ${route.liveVerification.duration}s`}.`,
              ]
            : route.status !== 'live-verified'
              ? ['This route has not been live-verified by this installation.']
              : []),
          ...(deployment.processingRegions === null
            ? ['Inference location is undisclosed; endpoint region does not establish residency.']
            : []),
          ...(deprioritizedIds.has(route.id)
            ? [
                'This managed route is temporarily deprioritized due to recent upstream rate-limit, overload, quota, or authentication rejections; healthy routes are preferred while cooldown is active.',
              ]
            : []),
          ...(rate?.note ? [rate.note] : []),
          ...(route.retirement ? [routeRetirementNotice(route.retirement)] : []),
        ],
      };
    })
    .sort(
      (a, b) =>
        (pinnedRouteId
          ? 0
          : Number(deprioritizedIds.has(a.routeId)) - Number(deprioritizedIds.has(b.routeId))) ||
        (a.estimatedCostMicros ?? Infinity) - (b.estimatedCostMicros ?? Infinity) ||
        a.routeId.localeCompare(b.routeId),
    );
  const notices = ['Estimates use published provider rates and do not call upstream providers.'];
  const metricsPreference = policy.preference && policy.preference !== 'cost';
  const evidence = new Map(
    (options.metrics ?? [])
      .filter(
        (metric) =>
          metric.configuration?.operation === input.operation &&
          metric.configuration.resolution === args.resolution &&
          metric.configuration.duration === args.duration,
      )
      .map((metric) => [metric.routeId, metric]),
  );
  const measured = candidates
    .filter((candidate) => {
      if (!candidate.executable) return false;
      const metric = evidence.get(candidate.routeId);
      return (
        metric &&
        (policy.preference === 'speed'
          ? metric.succeeded >= 5 && metric.p50CompletionMs !== null
          : (metric.technicalOutcomeCount ?? 0) >= 10 && metric.technicalSuccessRate !== null)
      );
    })
    .sort((a, b) => {
      if (!pinnedRouteId) {
        const healthCmp =
          Number(deprioritizedIds.has(a.routeId)) - Number(deprioritizedIds.has(b.routeId));
        if (healthCmp !== 0) return healthCmp;
      }
      const x = evidence.get(a.routeId)!,
        y = evidence.get(b.routeId)!;
      return policy.preference === 'speed'
        ? x.p50CompletionMs! - y.p50CompletionMs!
        : y.technicalSuccessRate! - x.technicalSuccessRate!;
    });
  if (metricsPreference && !measured.length)
    notices.push(
      'No executable route has enough matching observations: speed requires five completed successes; reliability requires ten classified technical outcomes. Pin a route or choose cost.',
    );
  const selectedRouteId = metricsPreference
    ? (measured[0]?.routeId ?? null)
    : (candidates.find((candidate) => candidate.executable)?.routeId ?? null);
  if (metricsPreference) {
    const qualified = new Set(measured.map((candidate) => candidate.routeId));
    for (const candidate of candidates)
      if (candidate.executable && !qualified.has(candidate.routeId)) {
        candidate.executable = false;
        candidate.reason =
          'Insufficient matching observations for the requested performance preference.';
      }
  }
  const selected = candidates.find((candidate) => candidate.routeId === selectedRouteId);
  const candidateReserve = (candidate: RouteCandidate) =>
    candidateReservationMicros[candidate.routeId] ?? candidate.estimatedCostMicros!;
  const reservationMicros =
    input.billing === 'byok'
      ? 0
      : !selected
        ? null
        : input.routing?.fallback
          ? Math.max(
              ...[
                selected,
                ...candidates
                  .filter(
                    (candidate) =>
                      candidate.routeId !== selectedRouteId &&
                      candidate.executable &&
                      candidate.reason === null,
                  )
                  .slice(0, 3),
              ].map(candidateReserve),
            )
          : candidateReserve(selected);
  if (input.routing?.fallback)
    notices.push(
      'Fallback is limited to explicit submission rejections before acceptance. Ambiguous outcomes are held and never automatically retried. Managed credit reserves the largest estimate among at most four eligible attempts.',
    );
  return {
    reservationMicros,
    candidateReservationMicros,
    modelId: model.id,
    operation: input.operation,
    candidates,
    selectedRouteId,
    estimateOnly: true,
    notices,
  };
}

/**
 * Pure helper attaching stateless pricing-estimate summary fields onto a GenerationPlan.
 * Strips internal reservation ceilings so external REST/MCP responses expose only user-facing estimates.
 */
export function buildPricingEstimate(
  plan: GenerationPlan,
  input: Pick<GenerateInput, 'billing' | 'routeId'>,
): PricingEstimateResponse {
  const validPriced = plan.candidates.filter(
    (candidate) => candidate.estimatedCostMicros !== null && (candidate.issues?.length ?? 0) === 0,
  );
  const lowestEstimatedCostMicros = validPriced.length
    ? Math.min(...validPriced.map((candidate) => candidate.estimatedCostMicros!))
    : null;
  let recommendedMaxCostMicros: number | null = null;
  if (input.billing !== 'byok') {
    if (input.routeId) {
      // A published price for a pinned route remains useful for comparison
      // even when this gateway cannot select that route for execution.
      const pinnedId = canonicalRouteId(input.routeId);
      const pinned = validPriced.find(
        (candidate) =>
          candidate.routeId === pinnedId &&
          candidate.executable &&
          plan.selectedRouteId === pinnedId,
      );
      if (pinned)
        recommendedMaxCostMicros =
          plan.reservationMicros ??
          plan.candidateReservationMicros?.[pinnedId] ??
          pinned.estimatedCostMicros;
    } else if (typeof plan.reservationMicros === 'number') {
      recommendedMaxCostMicros = plan.reservationMicros;
    } else if (validPriced.length > 0) {
      const best = validPriced[0]!;
      recommendedMaxCostMicros =
        plan.candidateReservationMicros?.[best.routeId] ?? best.estimatedCostMicros;
    }
  }
  const {
    reservationMicros: _internalReservation,
    candidateReservationMicros: _internalCandidateReservations,
    ...publicPlan
  } = plan;
  return {
    ...publicPlan,
    lowestEstimatedCostMicros,
    recommendedMaxCostMicros,
  };
}

/**
 * Stateless, side-effect-free dry-run cost estimate backed strictly by @media-router/catalog.
 */
export function estimateGenerationPricing(
  input: GenerateInput,
  options: {
    executableRouteIds?: string[];
    deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
    metrics?: RouteMetrics[];
    inputMedia?: InputMediaHints;
  } = {},
): PricingEstimateResponse {
  const parsed = parseGenerationRequest(input);
  const plan = planGeneration(parsed, options);
  return buildPricingEstimate(plan, parsed);
}

function selectedEstimatedMicros(estimate: PricingEstimateResponse): number | null {
  if (!estimate.selectedRouteId) return null;
  const match = estimate.candidates.find(
    (candidate) => candidate.routeId === estimate.selectedRouteId,
  );
  return match?.estimatedCostMicros ?? null;
}

/**
 * Pure aggregate rollup over 1..20 single-request pricing estimates.
 * Unknown prices stay null (never zero/free): any item missing an estimate or ceiling
 * yields null for the corresponding aggregate total while keeping known subtotals explicit.
 */
export function buildPricingEstimateBatch(
  estimates: readonly PricingEstimateResponse[],
  options: { availableMicros?: number } = {},
): PricingEstimateBatchResponse {
  let knownEstimatedCostMicros = 0;
  let unknownEstimateCount = 0;
  let knownLowestCostMicros = 0;
  let unknownLowestCount = 0;
  let knownRecommendedMaxCostMicros = 0;
  let unknownRecommendedMaxCount = 0;

  for (const item of estimates) {
    const selectedCost = selectedEstimatedMicros(item);
    if (typeof selectedCost === 'number') {
      knownEstimatedCostMicros += selectedCost;
    } else {
      unknownEstimateCount += 1;
    }
    if (typeof item.lowestEstimatedCostMicros === 'number') {
      knownLowestCostMicros += item.lowestEstimatedCostMicros;
    } else {
      unknownLowestCount += 1;
    }
    if (typeof item.recommendedMaxCostMicros === 'number') {
      knownRecommendedMaxCostMicros += item.recommendedMaxCostMicros;
    } else {
      unknownRecommendedMaxCount += 1;
    }
  }

  let workspaceEligibility: PricingEstimateBatchWorkspaceEligibility | undefined;
  if (estimates.length > 0 && estimates.every((item) => item.workspaceEligibility !== undefined)) {
    const itemEligibilities = estimates.map((item) => item.workspaceEligibility!);
    const hasActiveBillingHold = itemEligibilities.some((entry) => entry.hasActiveBillingHold);
    const allPolicyAllowed = itemEligibilities.every((entry) => entry.policyAllowed);
    const allExecutable = itemEligibilities.every((entry) => entry.executableCandidateCount > 0);
    const blockerSet = new Set<string>();
    for (const entry of itemEligibilities) {
      for (const blocker of entry.blockers) blockerSet.add(blocker);
    }

    const managedPairs = estimates
      .map((item, idx) => ({ item, eligibility: itemEligibilities[idx]! }))
      .filter(({ eligibility }) => eligibility.billingMode === 'managed');

    let sufficientBalance: boolean | null = null;
    if (managedPairs.length > 0) {
      const allManagedKnown = managedPairs.every(
        ({ item, eligibility }) =>
          typeof item.recommendedMaxCostMicros === 'number' &&
          eligibility.sufficientBalance !== null,
      );
      if (allManagedKnown) {
        const managedAggregateRequired = managedPairs.reduce(
          (sum, { item }) => sum + item.recommendedMaxCostMicros!,
          0,
        );
        sufficientBalance =
          options.availableMicros !== undefined
            ? options.availableMicros >= managedAggregateRequired
            : managedPairs.every(({ eligibility }) => eligibility.sufficientBalance === true);
        if (!sufficientBalance) {
          blockerSet.add(
            'Workspace available balance is below the aggregate batch recommended spend ceiling.',
          );
        }
      }
    }

    workspaceEligibility = {
      sufficientBalance,
      hasActiveBillingHold,
      allPolicyAllowed,
      allExecutable,
      blockers: [...blockerSet],
    };
  }

  return {
    estimateOnly: true,
    currency: 'USD',
    count: estimates.length,
    estimates: [...estimates],
    totalEstimatedCostMicros: unknownEstimateCount === 0 ? knownEstimatedCostMicros : null,
    totalLowestEstimatedCostMicros: unknownLowestCount === 0 ? knownLowestCostMicros : null,
    totalRecommendedMaxCostMicros:
      unknownRecommendedMaxCount === 0 ? knownRecommendedMaxCostMicros : null,
    knownEstimatedCostMicros,
    knownRecommendedMaxCostMicros,
    unknownEstimateCount,
    unknownRecommendedMaxCount,
    ...(workspaceEligibility ? { workspaceEligibility } : {}),
  };
}

/**
 * Says which request of a batch a refusal is about. It stands at the end, because some messages
 * start with a model ID.
 */
export function inBatchRequest(error: unknown, index: number): unknown {
  if (!(error instanceof Error)) return error;
  const { statusCode } = error as { statusCode?: unknown };
  const refused = typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500;
  if (error instanceof CatalogError || refused)
    error.message = `${error.message} (requests[${index}])`;
  return error;
}

/**
 * Stateless, side-effect-free batch dry-run cost estimator (1–20 requests).
 */
export function estimateGenerationPricingBatch(
  inputs: readonly GenerateInput[],
  options: {
    executableRouteIdsFor?: (input: GenerateInput, index: number) => string[];
    executableRouteIds?: string[];
    deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
    metrics?: RouteMetrics[];
    inputMedia?: InputMediaHints;
  } = {},
): PricingEstimateBatchResponse {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_PRICING_ESTIMATE_BATCH) {
    throw new CatalogError(
      'invalid_batch_estimate',
      `Batch cost estimation accepts between 1 and ${MAX_PRICING_ESTIMATE_BATCH} requests.`,
    );
  }
  const parsedInputs = inputs.map((raw, index) => {
    try {
      return parseGenerationRequest(raw);
    } catch (error) {
      if (error instanceof GenerationValidationError) {
        throw new GenerationValidationError(
          error.issues.map((issue) => ({
            ...issue,
            field: issue.field ? `requests[${index}].${issue.field}` : `requests[${index}]`,
          })),
        );
      }
      throw error;
    }
  });
  const estimates = parsedInputs.map((parsed, index) => {
    try {
      return estimateGenerationPricing(parsed, {
        executableRouteIds: options.executableRouteIdsFor
          ? options.executableRouteIdsFor(parsed, index)
          : options.executableRouteIds,
        deprioritizedRouteIds: options.deprioritizedRouteIds,
        metrics: options.metrics,
        inputMedia: options.inputMedia,
      });
    } catch (error) {
      throw inBatchRequest(error, index);
    }
  });
  return buildPricingEstimateBatch(estimates);
}
