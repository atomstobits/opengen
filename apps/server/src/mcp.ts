import {
  isJobReadyForSyncReturn,
  jobStatusQuerySchema,
  readJobStatus,
  waitForGenerationReady,
} from './job-status.js';
import { buildGenerationValidationHint } from './validation-hints.js';
import {
  extractBatchItemIndex,
  safeCatalogOperation,
  safeGenerationIssueCode,
  safeGenerationIssueField,
} from './validation-diagnostics.js';
import { formatGenerationValidationMessage } from '@media-router/contracts/generation';
import {
  codeVideoFiles,
  MCP_URL_RESCUE_VARY_HEADER,
  agentEntry,
  agentSkill,
  canonicalModelId,
  generationWebhookEvents,
  hasMcpClientRequestHeaders,
  inferModalityFromOperation,
  isBrowserHtmlNavigation,
  legacySseGonePayload,
  mcpAcceptsEventStream,
  mcpAcceptsJson,
  normalizeMcpAcceptHeader,
  skillBySlug,
  skillCatalog,
  typicalDurationForOperation,
  worldSessionStatuses,
  type ActiveJobPollGuidance,
  catalogModelsSortSchema,
  type CatalogModelsSort,
  type CheckScriptResult,
  type GenerateInput,
  type GenerationIssue,
  type GenerationProfile,
  type Job,
  type MediaTask,
  type Operation,
  type OperationId,
  type PricingEstimateBatchResponse,
  type PricingEstimateResponse,
  type PublicPrivacyDisclosure,
  type Route,
  type RoutePricing,
  OWN_SCRIPT_MODEL,
  withAudioOperationEvidence,
  blenderVideoPrompt,
  codeVideoRatios,
  codeVideoResolutions,
  reverseVideoInstructions,
  routeRetirementNotice,
  isRetired,
  lifecycleLabel,
  type ModelLifecycle,
} from '@media-router/contracts';
export { normalizeMcpAcceptHeader } from '@media-router/contracts';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  ResourceTemplate,
  SUPPORTED_PROTOCOL_VERSIONS,
  WebStandardStreamableHTTPServerTransport,
  type CallToolResult,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  catalog,
  catalogSearchFiltersSchema,
  collectionNotFound,
  findRetiredModel,
  generationProfiles,
  getCollection,
  getModelRoutes,
  getSeriesDetail,
  getSeriesForModel,
  lifecycleNotice,
  listCollections,
  listedModels,
  listRoutePricing,
  modelLifecycleNotice,
  resolveRoute,
  searchedOperations,
  searchCatalog,
  withRoutePrivacyDisclosure,
} from '@media-router/catalog';
import {
  startingPrices,
  startingRates,
  type StartingRate,
} from '@media-router/catalog/starting-prices';
import { findCatalogModels, type ModelSuggestion } from '@media-router/catalog/model-search';
import { describeUnsoldModel, findUnsoldModel } from '@media-router/catalog/unsold-models';
import type { EngineLike } from './app.js';
import {
  INLINE_UPLOAD_MAX_BYTES,
  MAX_JOB_STATUS_WAIT_MS,
  parseMediaCapabilityUrl,
  resolveMediaCapabilityOrigin,
  resolveMediaCapabilitySecret,
  type ExecutionStatusView,
  type KeyScope,
  type Principal,
} from '@media-router/engine';
import {
  activityQuerySchema,
  composeCallSchema,
  readOnlyCallOperationSet,
  resolveOperationRequest,
} from './operations.js';
import { resolveTrustedClientIp } from './client-ip.js';
import {
  collectExtensionMcpInstructions,
  collectExtensionRouteOffers,
  emitTelemetryEvent,
  enabledExtensionOperations,
  findWorkspaceFreeOffer,
  formatFreeImageUploadTip,
  formatFreeOfferInsteadText,
  formatFreeOfferUseText,
  mergeExtensionBalanceExtras,
  mergeExtensionInsufficientBalanceExtras,
  mergeExtensionUploadExtras,
  type ServerExtension,
  type ServerFreeOffer,
  type ServerRouteOffer,
} from './extensions.js';
import { withinTime } from './within-time.js';
import {
  acceptedJobMessage,
  canonicalizeGenerationOperation,
  generationSchema,
  normalizeGenerationInputRaw,
} from './validation.js';
import {
  mediaCheckScriptSchema,
  mediaDiffSchema,
  mediaInspectSchema,
  mediaPrepareClipSchema,
  mediaRenderSchema,
} from './media-tasks.js';
import { jobResultHtml } from './mcp-job-preview.js';
import { DOC_TOPICS, searchOpenGenDocs } from './mcp-docs.js';
import { publicCorsHeaders } from './public-http.js';
import {
  missingCredentialMessage,
  rejectedCredentialMessage,
  type unauthorizedLinks,
} from './unauthorized.js';

interface Context {
  oauthEnabled?: boolean;
  signInEnabled?: boolean;
  unauthorizedLinks?: ReturnType<typeof unauthorizedLinks>;
  billingAvailable?: boolean;
  paymentsAvailable?: boolean;
  minTopUpUsd?: number;
  publicUrl?: string;
  env: Readonly<Record<string, string | undefined>>;
  extensions?: readonly ServerExtension[];
  authenticate(header: string | undefined, scope?: KeyScope | null): Promise<Principal>;
  readSubmittedJob?(
    header: string | undefined,
    workspaceId: string,
    jobId: string,
  ): Promise<Job | null>;
  parseInput(input: unknown): GenerateInput;
  requireEngine(): EngineLike;
}

/** The x-opengen-client header on the calls MCP makes to this server's own REST routes. */
export const MCP_CLIENT = 'opengen-mcp';

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const readOnlyTool = (title: string) => ({
  title,
  annotations: { title, ...readOnly },
});

const writeTool = (
  title: string,
  hints: {
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  },
) => ({
  title,
  annotations: {
    title,
    readOnlyHint: false,
    ...hints,
  },
});

const result = (value: unknown) => ({
  structuredContent:
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { data: value },
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});

/** A job's script can have 200,000 characters. Assistants get its length, not the text, in every reply. */
function withoutScript<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutScript) as T;
  const request = (value as { input?: { input?: { script?: unknown } } } | null)?.input;
  if (typeof request?.input?.script !== 'string') return value;
  const { script, ...input } = request.input;
  return {
    ...value,
    input: { ...request, input },
    scriptOmitted: `The script has ${(script as string).length} characters. A finished job has it as a file in outputs. GET /v1/generations/{id} returns it for every job.`,
  };
}

type ScriptCheckView = Record<string, unknown> & { next: string; contactSheetUrl?: string };

function describeScriptCheck(task: MediaTask): ScriptCheckView {
  const check = task.result as CheckScriptResult | null;
  if (!check)
    return task.error
      ? { error: task.error, next: 'Call check_blender_script again with a new idempotencyKey.' }
      : {
          next: 'A check takes two to three minutes. Call media_task_get with this id and waitMs 25000.',
        };
  const { passed, video, problem, notes, contactSheetAssetIndex } = check;
  const sheet = contactSheetAssetIndex === null ? undefined : task.outputs[contactSheetAssetIndex];
  return {
    passed,
    video,
    problem,
    notes,
    pictures: check.pictures.map(({ assetIndex, ...picture }) => ({
      ...picture,
      url: task.outputs[assetIndex]?.url,
    })),
    ...(sheet ? { contactSheetUrl: sheet.url, linksExpireAt: sheet.expiresAt } : {}),
    next: passed
      ? `Look at every picture: they come in the order of the list, row by row. Change the script and check it again, with a new idempotencyKey, until it shows what the user asked for. Then call estimate_cost, confirm the price with the user and call generate with modelId "${OWN_SCRIPT_MODEL}", operation "code-to-video" and the same script, duration, resolution and aspectRatio.`
      : 'Repair the script and call check_blender_script again with a new idempotencyKey. A render would fail in the same way and cost money.',
  };
}

/** The same for people and for assistants that show only text: one plain line per fact. */
function scriptCheckLines({ id, status, result: check, error }: MediaTask, reply: ScriptCheckView) {
  const { problem, notes = [] } = (check as CheckScriptResult | null) ?? {};
  return [
    problem
      ? `Script check ${id}: the script needs a repair.`
      : `Script check ${id} ${check ? 'passed' : error ? status : `is ${status}`}.`,
    ...(error ? [`${error.code}: ${error.message}`] : []),
    ...(problem ? [`${problem.code}: ${problem.message}`, problem.detail, problem.advice] : []),
    ...notes.map((note) => `- ${note}`),
    ...(reply.contactSheetUrl ? [`Pictures: ${reply.contactSheetUrl}`] : []),
    reply.next,
  ]
    .filter(Boolean)
    .join('\n');
}

const compactResult = (value: Record<string, unknown>, text: string) => ({
  structuredContent: value,
  content: [{ type: 'text' as const, text }],
});

const MODERN_PROTOCOL_VERSION = '2026-07-28';
const ALL_SUPPORTED_PROTOCOL_VERSIONS = [
  MODERN_PROTOCOL_VERSION,
  ...SUPPORTED_PROTOCOL_VERSIONS.filter((version) => version !== MODERN_PROTOCOL_VERSION),
];

const mcpUsdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

/** What the refusal of a $0 request says first, over MCP and REST: nothing was charged, and the price. */
export function priceOfRefusedFreeRequest(estimate: PricingEstimateResponse | undefined) {
  const routeId = estimate?.selectedRouteId;
  const cap = routeId ? estimate.recommendedMaxCostMicros : null;
  const refused = 'This request is not free, so OpenGen made no job and charged nothing.';
  if (!routeId || cap === null) return { message: refused };
  const cost =
    estimate.candidates.find((item) => item.routeId === routeId)?.estimatedCostMicros ?? cap;
  const price =
    cost < cap
      ? `about ${formatMcpMicros(cost)}, and at most ${formatMcpMicros(cap)},`
      : formatMcpMicros(cap);
  return {
    message: `${refused} It costs ${price} on route ${routeId}.`,
    price: { routeId, estimatedCostMicros: cost, recommendedMaxCostMicros: cap },
  };
}

function formatMcpMicros(microsValue: number): string {
  return `$${mcpUsdFormatter.format(microsValue / 1_000_000)}`;
}

function compactPrivacyDisclosure(disclosure: PublicPrivacyDisclosure | undefined) {
  if (!disclosure) return undefined;
  return {
    endpointRegion: disclosure.endpointRegion.value,
    inferenceScope: disclosure.inferenceScope.value,
    processingRegions: disclosure.processingRegions.value,
    storageRegions: disclosure.storageRegions.value,
    payloadHistory: disclosure.payloadHistory.value,
    deploymentLogs: disclosure.deploymentLogs.value,
    maxDataRetentionSeconds: disclosure.maxDataRetentionSeconds.value,
    zeroDataRetention: disclosure.zeroDataRetention.value,
  };
}

function compactRouteSummary(route: Route & { privacyDisclosure?: PublicPrivacyDisclosure }) {
  const deployment = catalog.deployments.find((item) => item.id === route.deploymentId);
  return {
    id: route.id,
    modelId: route.modelId,
    deploymentId: route.deploymentId,
    providerId: deployment?.providerId ?? null,
    endpointRegion: deployment?.endpointRegion ?? null,
    processingScope: deployment?.scope ?? null,
    adapter: route.adapter,
    status: route.status,
    ...(route.retirement ? { retirement: route.retirement } : {}),
    operations: route.operations,
    resolutions: route.resolutions,
    durations: route.durations,
    fidelity: route.fidelity,
    ...(route.privacyDisclosure
      ? { privacyDisclosure: compactPrivacyDisclosure(route.privacyDisclosure) }
      : {}),
  };
}

/** One estimate in a line, for the text beside the full data. */
function estimateLine(estimate: PricingEstimateResponse): string {
  const selected = estimate.candidates.find((item) => item.routeId === estimate.selectedRouteId);
  const costMicros = selected?.estimatedCostMicros ?? estimate.lowestEstimatedCostMicros;
  return (
    `${estimate.modelId} ${estimate.operation}: ` +
    (estimate.selectedRouteId ? `route ${estimate.selectedRouteId}` : 'no route selected') +
    (costMicros === null ? ', cost unknown' : `, estimated ${formatMcpMicros(costMicros)}`) +
    `, maxCostMicros ${estimate.recommendedMaxCostMicros ?? 'unknown'}.`
  );
}

/** One price in words, the same in a search and in get_model. */
function priceText(rate: StartingRate & { operations?: readonly Operation[] }): string {
  return (
    `${rate.approximate ? 'about ' : ''}${formatMcpMicros(rate.usdMicros)} per ${rate.unit}` +
    (rate.resolution ? ` at ${rate.resolution}` : '') +
    (rate.quality ? `, ${rate.quality} quality` : '') +
    (rate.discountPercent ? `, ${rate.discountPercent}% off list` : '') +
    (rate.operations ? ` (${rate.operations.join(', ')})` : '')
  );
}

function compactPricingSummary(entry: RoutePricing, offers: readonly ServerRouteOffer[]) {
  // The prices a search compares, so that get_model never shows another one for the same route.
  let lowest: (StartingRate & { operations: Operation[] }) | null = null;
  for (const operation of entry.operations)
    for (const priced of listRoutePricing({ routeId: entry.routeId, operation }, catalog))
      for (const rate of startingRates(priced, operation, offers)) {
        if (!lowest || rate.usdMicros < lowest.usdMicros)
          lowest = { ...rate, operations: [operation] };
        else if (
          rate.usdMicros === lowest.usdMicros &&
          rate.unit === lowest.unit &&
          !lowest.operations.includes(operation)
        )
          lowest.operations.push(operation);
      }
  return {
    routeId: entry.routeId,
    modelId: entry.modelId,
    providerId: entry.providerId,
    providerName: entry.providerName,
    official: entry.official,
    endpointRegion: entry.endpointRegion,
    processingScope: entry.processingScope,
    status: entry.status,
    operations: entry.operations,
    currency: entry.currency,
    startingRateMicros: lowest?.usdMicros ?? null,
    startingRateUnit: lowest?.unit ?? null,
    ...(lowest?.resolution ? { startingRateResolution: lowest.resolution } : {}),
    ...(lowest?.quality ? { startingRateQuality: lowest.quality } : {}),
    ...(lowest?.approximate ? { startingRateApproximate: true as const } : {}),
    ...(lowest?.discountPercent ? { startingRateDiscountPercent: lowest.discountPercent } : {}),
    ...(lowest && lowest.operations.length < entry.operations.length
      ? { startingRateOperations: lowest.operations }
      : {}),
    summary: entry.publishedPricing?.summary ?? null,
    ...(entry.rates.length ? { rates: entry.rates } : {}),
    sourceUrl: entry.pricingSource.url,
    checkedAt: entry.pricingSource.checkedAt,
  };
}

const modelSearchNext =
  'Call get_model with one id for its inputs, routes and privacy facts. Call estimate_cost for the price of an exact request.';

type ModelSearchFilters = Parameters<typeof searchCatalog>[1] & object;

/**
 * One short row per match: name, operations and the lowest starting price. Schemas, routes and
 * full tariffs stay in get_model, so a broad search never outgrows what an assistant can read.
 * A price names its operations when it does not cover all those listed.
 */
function compactModelMatches(
  models: ReturnType<typeof searchCatalog>,
  filters: ModelSearchFilters = {},
  offers: readonly ServerRouteOffer[] = [],
) {
  const found = startingPrices(models, filters, offers);
  return models.map((model) => {
    const { prices, operations, routed, unlisted } = found.get(model.id)!;
    return {
      id: model.id,
      name: model.name,
      creator: model.creator,
      modality: model.modality,
      operations,
      ...(model.lifecycle ? { lifecycle: model.lifecycle } : {}),
      startingPrices: prices.map(({ operations: priced, ...rate }) => ({
        ...rate,
        ...(priced.length < operations.length ? { operations: priced } : {}),
      })),
      // The catalog knows the operation, but no matching route offers it.
      ...(routed ? {} : { noMatchingRoute: true as const }),
      // A route with no known price can be the cheapest one. Only an exact estimate shows it.
      ...(unlisted.length ? { unlistedPrices: unlisted } : {}),
    };
  });
}

// Offers come from the operator, so a reply takes only this much of them.
const offerNoteLimit = 2;
const offerNoteBytes = 500;
const offerModelLimit = 10;
const longOfferNote =
  'Some requests on these models may be free. Run estimate_cost with maxCostMicros 0 to check before any payment.';

type FreeOffer = { modelIds: string[]; note: string };

/**
 * Free offers that cover what a search is about, with the models they cover and the operator's own
 * words on who gets them. A note that is too long is replaced, because half of it could hide a
 * condition.
 */
function freeOffersFor(
  offers: readonly ServerRouteOffer[],
  filters: ModelSearchFilters = {},
  inspected?: readonly RoutePricing[],
): FreeOffer[] {
  if (!offers.some((offer) => offer.freeNote)) return [];
  const routes =
    inspected ??
    listRoutePricing(
      {
        ...(filters.providerId ? { providerId: filters.providerId } : {}),
        ...(filters.region ? { endpointRegion: filters.region } : {}),
      },
      catalog,
    );
  const searched = new Map(
    catalog.models.map((model) => [model.id, searchedOperations(model, filters)]),
  );
  const modelIdsByNote = new Map<string, Set<string>>();
  for (const { routeIds, operations, freeNote } of offers) {
    if (!freeNote) continue;
    const note = Buffer.byteLength(freeNote) > offerNoteBytes ? longOfferNote : freeNote;
    for (const route of routes) {
      const covers = searched
        .get(route.modelId)
        ?.some(
          (operation) =>
            route.operations.includes(operation) && (operations?.includes(operation) ?? true),
        );
      if (!covers || route.status === 'retired' || !routeIds.includes(route.routeId)) continue;
      modelIdsByNote.set(note, (modelIdsByNote.get(note) ?? new Set()).add(route.modelId));
    }
  }
  return [...modelIdsByNote].map(([note, modelIds]) => ({ modelIds: [...modelIds], note }));
}

/** The offers on these models, cut to what a reply has room for. */
function offersInReply(free: readonly FreeOffer[], modelIds: ReadonlySet<string>) {
  return free
    .map(({ modelIds: covered, note }) => ({
      covered: covered.filter((id) => modelIds.has(id)),
      note,
    }))
    .filter(({ covered }) => covered.length)
    .slice(0, offerNoteLimit)
    .map(({ covered, note }) => ({
      modelIds: covered.slice(0, offerModelLimit),
      ...(covered.length > offerModelLimit ? { modelCount: covered.length } : {}),
      note,
    }));
}

/** The offers on the routes that get_model shows, for the operation it was asked about. */
function offersOnRoutes(
  offers: readonly ServerRouteOffer[],
  routes: readonly RoutePricing[],
  operation?: Operation,
) {
  return offersInReply(
    freeOffersFor(offers, operation ? { operation } : {}, routes),
    new Set(routes.map((route) => route.modelId)),
  );
}

/**
 * Search the catalog for MCP and REST. No model has "free" in its name, so that word finds the free
 * offers.
 */
export function findModels(
  query: string,
  filters: ModelSearchFilters,
  offers: readonly ServerRouteOffer[],
  sort?: CatalogModelsSort,
) {
  const options = { sort, discounts: offers };
  let found = findCatalogModels(query, filters, options);
  let notes: string[] = [];
  const rest = query
    .replace(/(?<![\w-])free(?![\w-])/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const asksFree =
    rest !== query.replace(/\s+/g, ' ').trim() && !searchCatalog(query, filters).length;
  if (asksFree) {
    // The other words count when they mean something. Words such as "stuff" do not.
    const others = findCatalogModels(rest, filters, options);
    const meant =
      others.models.length ||
      searchCatalog(rest).length ||
      findUnsoldModel(rest) ||
      findRetiredModel(rest)
        ? others
        : findCatalogModels('', filters, options);
    const covered = new Set(
      freeOffersFor(offers, meant.filters).flatMap((offer) => offer.modelIds),
    );
    const models = meant.models.filter((model) => covered.has(model.id));
    // The search asked what is free, so it still says so when the filters leave nothing.
    if (models.length) found = { models, filters: meant.filters };
    else
      notes = freeOffersFor(offers)
        .slice(0, offerNoteLimit)
        .map((offer) => `Outside this search: ${offer.note}`);
  }
  // The words may have named an operation that an offer does not cover.
  const shown = offersInReply(
    freeOffersFor(offers, found.filters),
    new Set(found.models.map((model) => model.id)),
  );
  return {
    ...found,
    asksFree,
    offers: shown,
    notes: [...shown.map((offer) => offer.note), ...notes],
  };
}

function renderModelMatchesText(
  heading: string,
  models: ReturnType<typeof compactModelMatches>,
  notes: readonly string[] = [],
  suggestion?: Pick<ModelSuggestion, 'message' | 'source'>,
): string {
  if (!models.length && !suggestion)
    return [
      `# ${heading}`,
      '',
      'No models match. Remove a filter or try find_models with listCollections=true.',
      ...notes,
    ].join('\n');
  return [
    `# ${heading}`,
    '',
    ...(suggestion
      ? [
          `No models match. ${suggestion.message}`,
          ...(suggestion.source
            ? [`Source: ${suggestion.source.url} (checked ${suggestion.source.checkedAt})`]
            : []),
          '',
        ]
      : []),
    ...models.map((model) => {
      const price = model.startingPrices.map((rate) => `From ${priceText(rate)}`).join(' or ');
      const summary = model.operations.length
        ? `${model.operations.join(', ')}. ${price || (model.noMatchingRoute ? 'no route for this search' : 'price unknown')}`
        : 'no route available';
      const { lifecycle } = model;
      return [
        `- \`${model.id}\` ${model.name} (${model.modality}): ${summary}`,
        ...(model.unlistedPrices
          ? [`${model.unlistedPrices.join(', ')} has unlisted prices, check estimate_cost`]
          : []),
        ...(lifecycle
          ? [
              `${lifecycleLabel(lifecycle)}${lifecycle.replacements ? `, use ${lifecycle.replacements.join(' or ')} instead` : ''}`,
            ]
          : []),
      ].join('; ');
    }),
    '',
    ...notes,
    `Next: ${modelSearchNext}`,
  ].join('\n');
}

function compactGenerationProfile(profile: GenerationProfile) {
  return {
    modelId: profile.modelId,
    operation: profile.operation,
    modality: profile.modality,
    commonArguments: profile.commonArguments,
    modelSpecificArguments: profile.modelSpecificArguments,
    defaults: profile.defaults,
    capabilities: profile.capabilities,
    promptRequired: profile.promptRequired,
    promptMaximum: profile.promptMaximum,
    verification: profile.verification,
    example: profile.examples.request,
  };
}

/** What to use when every one of these models is retired. */
const replacementFor = (models: ReadonlyArray<{ lifecycle?: ModelLifecycle }>) =>
  models.every(isRetired) ? models[0]?.lifecycle?.replacements?.[0] : undefined;

function renderCompactModelText(params: {
  heading: string;
  modelId?: string;
  models?: Array<{ id: string; name: string; modality: string; operations?: string[] }>;
  profiles: Array<ReturnType<typeof compactGenerationProfile>>;
  pricing: Array<ReturnType<typeof compactPricingSummary>>;
  routes: Array<ReturnType<typeof compactRouteSummary>>;
  resourceHint?: string;
  notes?: readonly string[];
  /** Set when no new job can start on what was asked for. */
  useInstead?: string;
}): string {
  const lines: string[] = [`# ${params.heading}`, ...(params.notes ?? [])];
  if (params.models && params.models.length > 1) {
    lines.push(
      `Variants: ${params.models.map((item) => `\`${item.id}\` (${item.modality})`).join(', ')}`,
    );
  }
  if (params.profiles.length > 0) {
    lines.push('', '## Operations & Inputs');
    for (const profile of params.profiles.slice(0, 6)) {
      const args = [...profile.commonArguments, ...profile.modelSpecificArguments];
      const capParts: string[] = [];
      if (profile.capabilities.resolutions?.length) {
        capParts.push(`resolutions: ${profile.capabilities.resolutions.join('/')}`);
      }
      if (profile.capabilities.duration) {
        capParts.push(
          `duration: ${profile.capabilities.duration.minimum}–${profile.capabilities.duration.maximum}s`,
        );
      }
      if (profile.capabilities.aspectRatios?.length) {
        capParts.push(`aspectRatios: ${profile.capabilities.aspectRatios.slice(0, 6).join('/')}`);
      }
      lines.push(
        `- **${profile.operation}** (\`${profile.modelId}\`): fields \`${args.join(', ')}\`${capParts.length ? ` | ${capParts.join(' | ')}` : ''}`,
      );
      if (profile.example) {
        lines.push(`  Example: \`${JSON.stringify(profile.example)}\``);
      }
    }
  }
  if (params.pricing.length > 0) {
    lines.push('', '## Routes & Starting Prices');
    const routesById = new Map(params.routes.map((route) => [route.id, route]));
    const showModelId = Boolean(params.models && params.models.length > 1);
    for (const entry of params.pricing.slice(0, 12)) {
      const priceLabel =
        entry.startingRateMicros !== null && entry.startingRateUnit !== null
          ? `from ${priceText({
              usdMicros: entry.startingRateMicros,
              unit: entry.startingRateUnit,
              resolution: entry.startingRateResolution,
              quality: entry.startingRateQuality,
              approximate: entry.startingRateApproximate,
              discountPercent: entry.startingRateDiscountPercent,
              operations: entry.startingRateOperations,
            })}`
          : entry.summary
            ? entry.summary.slice(0, 120)
            : 'unknown';
      const { privacyDisclosure: priv, retirement } = routesById.get(entry.routeId) ?? {};
      const zdr = priv ? `ZDR=${priv.zeroDataRetention ?? 'unknown'}` : '';
      const routeMeta = [
        ...(showModelId ? [`\`${entry.modelId}\``] : []),
        entry.providerName,
        entry.endpointRegion,
        entry.status,
      ].join(', ');
      lines.push(`- \`${entry.routeId}\` (${routeMeta}): ${priceLabel}${zdr ? ` · ${zdr}` : ''}`);
      // The end of the whole model is in the notes at the top.
      if (retirement?.scope === 'route') lines.push(`  ${routeRetirementNotice(retirement)}`);
    }
    if (params.pricing.length > 12) {
      lines.push(`- … ${params.pricing.length - 12} more routes in structuredContent`);
    }
  }
  lines.push(
    '',
    `Next: ${params.useInstead ? `call \`get_model\` with \`${params.useInstead}\` and use that model instead` : 'call `estimate_cost` before `generate`'}. Pass \`detail: "full"\`${params.resourceHint ? ` or read \`${params.resourceHint}\`` : ''} for complete raw JSON Schemas and full publishedPricing matrices.`,
  );
  return lines.join('\n');
}

function renderCompactDocsText(
  searchResult: ReturnType<typeof searchOpenGenDocs>,
  fullContent: boolean,
): string {
  const lines: string[] = [
    `# Documentation Search: "${searchResult.query}" (${searchResult.docs.length} of ${searchResult.totalMatches} matches)`,
  ];
  if (searchResult.docs.length === 0) {
    lines.push('', 'No matching documentation pages found. Try broader keywords or omit topic.');
    return lines.join('\n');
  }
  for (const doc of searchResult.docs) {
    lines.push(
      '',
      `## ${doc.title} (${doc.topic})`,
      `URL: ${doc.url} | Markdown: ${doc.markdownUrl}`,
    );
    lines.push(doc.summary);
    const preview = fullContent ? doc.content.slice(0, 1200) : doc.content.slice(0, 700);
    if (preview) {
      lines.push('', preview + (doc.content.length > preview.length ? '…' : ''));
    }
  }
  if (!fullContent) {
    lines.push(
      '',
      'Full structured excerpts are in structuredContent. Pass `fullContent: true` or open any `markdownUrl` for complete pages.',
    );
  }
  return lines.join('\n');
}

const previewUri = 'ui://opengen/job-result';
const previewMimeType = 'text/html;profile=mcp-app';
const previewToolMeta = {
  ui: { resourceUri: previewUri, preferredModelDisplayMode: 'inline' },
  // Match the MCP Apps SDK's compatibility metadata for older hosts.
  'ui/resourceUri': previewUri,
};
// Claude Code hides most tools behind a search. This loads the two that a first image needs at once.
// https://code.claude.com/docs/en/mcp#for-mcp-server-authors
function formatWorldMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(micros % 10_000 === 0 ? 2 : 4)}`;
}

function formatWorldSessionPlainLine(session: Record<string, unknown>): string {
  const id = typeof session.id === 'string' ? session.id : 'unknown';
  const modelId = typeof session.modelId === 'string' ? session.modelId : 'world-session';
  const status = typeof session.status === 'string' ? session.status : 'unknown';
  const maxDur =
    typeof session.maxDurationSeconds === 'number' ? `${session.maxDurationSeconds}s max` : null;
  const reserved =
    typeof session.reservedMicros === 'number'
      ? `hold ${formatWorldMicros(session.reservedMicros)}`
      : null;
  const settled =
    typeof session.settledMicros === 'number'
      ? `settled ${formatWorldMicros(session.settledMicros)}`
      : null;
  const endReason = typeof session.endReason === 'string' ? `reason ${session.endReason}` : null;
  const details = [modelId, status, maxDur, reserved, settled, endReason]
    .filter(Boolean)
    .join(', ');
  const playground =
    typeof session.playgroundUrl === 'string' && session.playgroundUrl
      ? ` Open: ${session.playgroundUrl}`
      : '';
  return `World session ${id} (${details}).${playground}`;
}

const WORLD_SESSION_LIST_MAX_LIMIT = 25;
const WORLD_SESSION_LIST_DEFAULT_LIMIT = 20;
const WORLD_PROMPT_PREVIEW_MAX_BYTES = 256;
const WORLD_ERROR_MAX_BYTES = 512;

function truncateUtf8Bytes(value: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return { text: value, truncated: false };
  let bytes = 0;
  let out = '';
  for (const ch of value) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return { text: out, truncated: true };
}

function projectWorldSessionInput(rawInput: unknown): Record<string, unknown> | undefined {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) return undefined;
  const input = rawInput as Record<string, unknown>;
  const projected: Record<string, unknown> = {};
  if (typeof input.prompt === 'string' && input.prompt.length > 0) {
    const { text, truncated } = truncateUtf8Bytes(input.prompt, WORLD_PROMPT_PREVIEW_MAX_BYTES);
    projected.prompt = text;
    if (truncated) {
      projected.promptLength = input.prompt.length;
      projected.promptTruncated = true;
    }
  }
  if (typeof input.maxDurationSeconds === 'number') {
    projected.maxDurationSeconds = input.maxDurationSeconds;
  }
  if (typeof input.resolution === 'string') projected.resolution = input.resolution;
  if (typeof input.aspectRatio === 'string') projected.aspectRatio = input.aspectRatio;
  if (typeof input.seed === 'number') projected.seed = input.seed;
  if (typeof input.worldPreset === 'string') {
    projected.worldPreset = truncateUtf8Bytes(input.worldPreset, 128).text;
  }
  if (input.firstFrame !== undefined && input.firstFrame !== null) {
    projected.hasFirstFrame = true;
  }
  if (Array.isArray(input.references) && input.references.length > 0) {
    projected.referenceCount = input.references.length;
  }
  return projected;
}

function projectWorldSessionMetadata(rawMetadata: unknown): Record<string, unknown> | undefined {
  if (!rawMetadata || typeof rawMetadata !== 'object' || Array.isArray(rawMetadata)) {
    return undefined;
  }
  const meta = rawMetadata as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof meta.project === 'string' && meta.project) {
    out.project = truncateUtf8Bytes(meta.project, 80).text;
  }
  if (meta.tags && typeof meta.tags === 'object' && !Array.isArray(meta.tags)) {
    out.tagCount = Object.keys(meta.tags as Record<string, unknown>).length;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function projectWorldSessionDetail(data: Record<string, unknown>): Record<string, unknown> {
  const projectedInput = projectWorldSessionInput(data.input);
  const projectedMeta = projectWorldSessionMetadata(data.metadata);
  const error =
    typeof data.error === 'string'
      ? truncateUtf8Bytes(data.error, WORLD_ERROR_MAX_BYTES).text
      : data.error;
  const structuredError =
    data.structuredError && typeof data.structuredError === 'object'
      ? {
          code: (data.structuredError as Record<string, unknown>).code,
          category: (data.structuredError as Record<string, unknown>).category,
          ...(typeof (data.structuredError as Record<string, unknown>).reason === 'string'
            ? { reason: (data.structuredError as Record<string, unknown>).reason }
            : {}),
          ...(typeof (data.structuredError as Record<string, unknown>).billingStatus === 'string'
            ? { billingStatus: (data.structuredError as Record<string, unknown>).billingStatus }
            : {}),
          message:
            typeof (data.structuredError as Record<string, unknown>).message === 'string'
              ? truncateUtf8Bytes(
                  (data.structuredError as Record<string, unknown>).message as string,
                  WORLD_ERROR_MAX_BYTES,
                ).text
              : undefined,
        }
      : data.structuredError;
  return {
    id: data.id,
    ...(typeof data.workspaceId === 'string' ? { workspaceId: data.workspaceId } : {}),
    ...(typeof data.modelId === 'string' ? { modelId: data.modelId } : {}),
    ...(typeof data.operation === 'string' ? { operation: data.operation } : {}),
    ...(typeof data.routeId === 'string' ? { routeId: data.routeId } : {}),
    ...(typeof data.deploymentId === 'string' ? { deploymentId: data.deploymentId } : {}),
    ...(typeof data.providerId === 'string' ? { providerId: data.providerId } : {}),
    status: data.status,
    ...(typeof data.protocol === 'string' ? { protocol: data.protocol } : {}),
    ...(typeof data.maxDurationSeconds === 'number'
      ? { maxDurationSeconds: data.maxDurationSeconds }
      : {}),
    ...(typeof data.minBillableSeconds === 'number'
      ? { minBillableSeconds: data.minBillableSeconds }
      : {}),
    ...(data.heartbeatTimeoutSeconds !== undefined
      ? { heartbeatTimeoutSeconds: data.heartbeatTimeoutSeconds }
      : {}),
    ...(typeof data.creatingExpiresAt === 'string'
      ? { creatingExpiresAt: data.creatingExpiresAt }
      : {}),
    ...(data.activatedAt !== undefined ? { activatedAt: data.activatedAt } : {}),
    ...(data.deadlineAt !== undefined ? { deadlineAt: data.deadlineAt } : {}),
    ...(data.lastHeartbeatAt !== undefined ? { lastHeartbeatAt: data.lastHeartbeatAt } : {}),
    ...(data.endedAt !== undefined ? { endedAt: data.endedAt } : {}),
    ...(data.closedAt !== undefined ? { closedAt: data.closedAt } : {}),
    ...(data.settledAt !== undefined ? { settledAt: data.settledAt } : {}),
    ...(data.endReason !== undefined ? { endReason: data.endReason } : {}),
    ...(typeof data.reservedMicros === 'number' ? { reservedMicros: data.reservedMicros } : {}),
    ...(data.settledMicros !== undefined ? { settledMicros: data.settledMicros } : {}),
    ...(data.billing !== undefined ? { billing: data.billing } : {}),
    ...(typeof data.playgroundUrl === 'string' ? { playgroundUrl: data.playgroundUrl } : {}),
    ...(data.capabilities !== undefined ? { capabilities: data.capabilities } : {}),
    ...(projectedInput !== undefined ? { input: projectedInput } : {}),
    ...(projectedMeta !== undefined ? { metadata: projectedMeta } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(structuredError !== undefined ? { structuredError } : {}),
    ...(typeof data.createdAt === 'string' ? { createdAt: data.createdAt } : {}),
    ...(typeof data.updatedAt === 'string' ? { updatedAt: data.updatedAt } : {}),
  };
}

const worldSessionListNext =
  'Call world_session_get with id for session summary, capabilities, and error details.';

function compactWorldSessionRow(item: Record<string, unknown>) {
  return {
    id: item.id,
    modelId: item.modelId,
    ...(typeof item.routeId === 'string' ? { routeId: item.routeId } : {}),
    ...(typeof item.providerId === 'string' ? { providerId: item.providerId } : {}),
    status: item.status,
    ...(typeof item.protocol === 'string' ? { protocol: item.protocol } : {}),
    ...(typeof item.maxDurationSeconds === 'number'
      ? { maxDurationSeconds: item.maxDurationSeconds }
      : {}),
    ...(typeof item.reservedMicros === 'number' ? { reservedMicros: item.reservedMicros } : {}),
    ...(item.settledMicros !== undefined ? { settledMicros: item.settledMicros } : {}),
    ...(item.endReason !== undefined ? { endReason: item.endReason } : {}),
    ...(typeof item.playgroundUrl === 'string' ? { playgroundUrl: item.playgroundUrl } : {}),
    ...(typeof item.createdAt === 'string' ? { createdAt: item.createdAt } : {}),
    ...(typeof item.creatingExpiresAt === 'string'
      ? { creatingExpiresAt: item.creatingExpiresAt }
      : {}),
    ...(item.activatedAt !== undefined ? { activatedAt: item.activatedAt } : {}),
    ...(item.deadlineAt !== undefined ? { deadlineAt: item.deadlineAt } : {}),
    ...(item.endedAt !== undefined ? { endedAt: item.endedAt } : {}),
    ...(item.settledAt !== undefined ? { settledAt: item.settledAt } : {}),
  };
}

function formatWorldToolReply(
  reply: CallToolResult,
  format: (data: Record<string, unknown>) => string,
  project?: (data: Record<string, unknown>) => Record<string, unknown>,
): CallToolResult {
  const data = reply.structuredContent as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return reply;
  if (reply.isError) {
    const err = data.error as { message?: unknown } | undefined;
    const message =
      typeof err?.message === 'string' ? err.message : 'World session request failed.';
    return { ...compactResult(data, message), isError: true };
  }
  const structured = project ? project(data) : data;
  return compactResult(structured, format(structured));
}

const loadUpfront = { 'anthropic/alwaysLoad': true };

// Some clients cut this text at 2,048 characters, and an operator's own lines come before it. Keep
// what an assistant must know before it calls anything, and put the rest in each tool's description.
function formatTopUpToolDirective(topUpTool: string, topUpUsd: number): string {
  return `Call ${topUpTool} with amountUsd ${topUpUsd} directly (never charges; reuses any open $${topUpUsd} link) and share the options or link it returns — Pay $${topUpUsd} directly on Stripe via checkoutUrl and Choose another amount via chooseOtherAmountUrl, or its handoff/status reply (do not link raw /billing).`;
}

const fullInstructions = [
  'Find a model with find_models, read inputs and routes with get_model, and price the request with estimate_cost.',
  'Unless billing is managed and maxCostMicros is 0, confirm the route, price and maxCostMicros with the user before generate; use recommendedMaxCostMicros, not estimatedCostMicros.',
  'If the user asked to generate and estimate_cost returns selectedRouteId with recommendedMaxCostMicros 0, submit managed with maxCostMicros 0: no credit needed. Otherwise, when balance is $0 or low for a paid request, or a tool returns fundingRequired, insufficient_balance, budget_exceeded (without credit/BYOK), or funded_workspace_required, call the tool named in topUpTool directly (never charges) and share what it returns instead of /billing. Use billingUrl only without a topUpTool.',
  'Save one idempotencyKey per generate call. To wait, call job_get with id. If the reply was lost, pass idempotencyKey. If it finds no job, repeat the same generate call with the same key. Never recover with a new key. On structuredError.alternativeRoute, confirm its cap and use a new key.',
  'For world-session use world_session_create and share playgroundUrl. Give the user every output link in your reply. See upload_asset for inputs.',
].join('\n');

function buildReadOnlyInstructions(publicUrl?: string, signInEnabled = false): string {
  const cleanOrigin = publicUrl?.replace(/\/$/, '');
  const mcpUrl = cleanOrigin ? `${cleanOrigin}/mcp` : '/mcp';
  const clientsUrl = cleanOrigin ? `${cleanOrigin}/docs/clients` : '/docs/clients';
  const keysUrl = cleanOrigin ? `${cleanOrigin}/app/keys` : '/app/keys';
  const credit =
    'A request that estimate_cost prices at $0 needs no credit. For paid requests, add prepaid credit or configure BYOK at 0% markup.';
  const upgradeGuidance = signInEnabled
    ? `Ready to generate media, start interactive world sessions, upload files, or use a workspace? Connect your client to ${mcpUrl} (supports automatic OAuth 2.1 DCR + PKCE browser sign-in — creates a free workspace with no manual API key; setup guides at ${clientsUrl}) or create a scoped workspace API key at ${keysUrl}. ${credit}`
    : `Ready to generate media, start interactive world sessions, upload files, or use a workspace? Connect your client to ${mcpUrl} with a scoped workspace API key from ${keysUrl} (setup guides at ${clientsUrl}). ${credit}`;
  return (
    'Read-only OpenGen MCP server — helps you compare available published prices to find the cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Seedream, FLUX, Tripo, Meshy, Hunyuan 3D, Genie 4, and other supported exact image, video, audio, 3D, and world models across official and partner providers (keeping unknown or usage-dependent rates explicit; purely pay-as-you-go, no subscription, 0% direct markup). Public catalog discovery (find_models, get_model, estimate_cost, search_docs, and opengen:// resources) works with zero authentication — unauthenticated tools/list advertises only those 4 public tools. Supply an OpenGen Bearer token or OAuth grant with read scope to unlock all 13 read-only tools (adding balance, analytics, job_get, job_preview, jobs_list, assets_list, media_task_get, world_session_get, and world_session_list); unauthenticated calls to workspace-private tools return HTTP 401 with RFC 9728 WWW-Authenticate metadata. ' +
    upgradeGuidance
  );
}

const workspaceReadOnlyToolNames = new Set([
  'balance',
  'analytics',
  'job_get',
  'job_preview',
  'jobs_list',
  'assets_list',
  'media_task_get',
  'world_session_get',
  'world_session_list',
]);

function hasUnsupportedMcpProtocolVersion(header: string | string[] | undefined): boolean {
  if (header === undefined) return false;
  const value = Array.isArray(header) ? header.join(', ') : header;
  return !ALL_SUPPORTED_PROTOCOL_VERSIONS.includes(value);
}

function isJsonRpcId(value: unknown): value is string | number | null {
  return typeof value === 'string' || typeof value === 'number' || value === null;
}

function unknownToolErrorForMessage(
  message: unknown,
  registeredToolNames: ReadonlySet<string>,
): { jsonrpc: '2.0'; id: string | number | null; error: { code: -32602; message: string } } | null {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const record = message as {
    jsonrpc?: unknown;
    id?: unknown;
    method?: unknown;
    params?: unknown;
  };
  if (record.jsonrpc !== '2.0' || record.method !== 'tools/call') return null;
  if (!('id' in record) || !isJsonRpcId(record.id)) return null;
  const rawName =
    record.params && typeof record.params === 'object' && !Array.isArray(record.params)
      ? (record.params as { name?: unknown }).name
      : undefined;
  if (typeof rawName === 'string' && registeredToolNames.has(rawName)) return null;
  const safeName =
    typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim().slice(0, 128) : null;
  return {
    jsonrpc: '2.0',
    id: record.id,
    error: {
      code: -32602,
      message: safeName ? `Unknown tool: ${safeName}` : 'Invalid params: tool name is required.',
    },
  };
}

function buildUnknownToolJsonRpcError(
  body: unknown,
  registeredToolNames: ReadonlySet<string>,
):
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: -32602; message: string } }
  | Array<{ jsonrpc: '2.0'; id: string | number | null; error: { code: -32602; message: string } }>
  | null {
  if (Array.isArray(body)) {
    if (body.length === 0) return null;
    const errors = body.map((entry) => unknownToolErrorForMessage(entry, registeredToolNames));
    if (errors.every((entry): entry is NonNullable<typeof entry> => entry !== null)) {
      return errors;
    }
    return null;
  }
  return unknownToolErrorForMessage(body, registeredToolNames);
}

function requestInvokesWorkspaceReadOnlyTool(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const record = message as { method?: unknown; params?: unknown };
    if (record.method !== 'tools/call') continue;
    const toolName =
      record.params && typeof record.params === 'object'
        ? (record.params as { name?: unknown }).name
        : undefined;
    if (typeof toolName === 'string' && workspaceReadOnlyToolNames.has(toolName)) {
      return true;
    }
  }
  return false;
}

const supportedAssetMediaTypes = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
  'audio/webm',
  'application/pdf',
  'model/gltf-binary',
] as const;

function storagePreviewOrigins(env: Readonly<Record<string, string | undefined>>): string[] {
  if (env.S3_ENDPOINT) {
    try {
      const url = new URL(env.S3_ENDPOINT);
      return url.protocol === 'https:' && !url.username && !url.password ? [url.origin] : [];
    } catch {
      return [];
    }
  }
  const { S3_BUCKET: bucket, S3_REGION: region } = env;
  if (!bucket || !region || !/^[a-z0-9.-]+$/.test(bucket) || !/^[a-z0-9-]+$/.test(region))
    return [];
  const host = `s3.${region}.${region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'}`;
  return [`https://${bucket}.${host}`, `https://${host}`];
}

const DEFAULT_MANAGED_CANCEL_ADAPTERS = new Set(['fal', 'opengen']);
const DEFAULT_BYOK_CANCEL_ADAPTERS = new Set(['fal', 'opengen', 'replicate']);
const ACTIVE_JOB_STATUSES = new Set(['queued', 'submitting', 'running']);

export type NormalizedInlineBase64Result =
  | { ok: true; bytes: Buffer }
  | { ok: false; code: 'upload_too_large' | 'invalid_base64' | 'invalid_upload' };

/**
 * Normalizes and validates inline MCP base64 uploads:
 * - Strips an optional leading `data:<mime>;base64,` URI prefix
 * - Removes whitespace
 * - Converts URL-safe base64 (`-`/`_`) to standard (`+`/`/`)
 * - Auto-pads missing `=` when unpadded length % 4 is 2 or 3
 * - Strictly enforces `maxBytes` (default 64 KiB) and rejects genuinely corrupt base64.
 */
export function normalizeInlineBase64Upload(
  raw: string,
  maxBytes = INLINE_UPLOAD_MAX_BYTES,
): NormalizedInlineBase64Result {
  const maxBase64Chars = Math.ceil(maxBytes / 3) * 4;
  if (raw.length > maxBase64Chars * 2 + 256) {
    return { ok: false, code: 'upload_too_large' };
  }
  const trimmed = raw.trim();
  let payload = trimmed;
  if (trimmed.slice(0, 5).toLowerCase() === 'data:') {
    const commaIdx = trimmed.indexOf(',');
    if (
      commaIdx > 0 &&
      commaIdx <= 256 &&
      /^data:[^,]{0,200};base64$/i.test(trimmed.slice(0, commaIdx))
    ) {
      payload = trimmed.slice(commaIdx + 1);
    }
  }
  let cleaned = payload.replace(/\s+/g, '');
  if (!cleaned.length) {
    return { ok: false, code: 'invalid_base64' };
  }
  if (cleaned.length > maxBase64Chars) {
    return { ok: false, code: 'upload_too_large' };
  }
  cleaned = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const rem = cleaned.length % 4;
  if (rem === 1) {
    return { ok: false, code: 'invalid_base64' };
  }
  if ((rem === 2 || rem === 3) && /^[A-Za-z0-9+/]+$/.test(cleaned)) {
    cleaned += rem === 2 ? '==' : '=';
  }
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return { ok: false, code: 'invalid_base64' };
  }
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const decodedLength = (cleaned.length / 4) * 3 - padding;
  if (decodedLength < 1) {
    return { ok: false, code: 'invalid_upload' };
  }
  if (decodedLength > maxBytes) {
    return { ok: false, code: 'upload_too_large' };
  }
  const bytes = Buffer.from(cleaned, 'base64');
  if (bytes.byteLength !== decodedLength || bytes.byteLength > maxBytes) {
    return { ok: false, code: 'invalid_base64' };
  }
  return { ok: true, bytes };
}

function buildActiveJobPollGuidance(
  jobRecord: Record<string, unknown>,
  engine?: EngineLike,
  runningCancelOverride?: boolean,
): ActiveJobPollGuidance | null {
  const status = typeof jobRecord.status === 'string' ? jobRecord.status : undefined;
  if (!status || !ACTIVE_JOB_STATUSES.has(status)) return null;
  const nestedJob =
    jobRecord.job && typeof jobRecord.job === 'object' && !Array.isArray(jobRecord.job)
      ? (jobRecord.job as Record<string, unknown>)
      : undefined;
  const routeId =
    typeof jobRecord.routeId === 'string'
      ? jobRecord.routeId
      : typeof nestedJob?.routeId === 'string'
        ? nestedJob.routeId
        : undefined;
  const rawInput =
    jobRecord.input && typeof jobRecord.input === 'object' && !Array.isArray(jobRecord.input)
      ? (jobRecord.input as Record<string, unknown>)
      : undefined;
  const operation = typeof rawInput?.operation === 'string' ? rawInput.operation : undefined;
  const resolvedRoute = routeId ? resolveRoute(routeId)?.route : undefined;
  const modelId =
    typeof rawInput?.modelId === 'string'
      ? rawInput.modelId
      : typeof jobRecord.modelId === 'string'
        ? jobRecord.modelId
        : resolvedRoute?.modelId;
  const catalogModel = modelId
    ? catalog.models.find((item) => item.id === canonicalModelId(modelId))
    : undefined;
  const modality = catalogModel?.modality ?? inferModalityFromOperation(operation);
  // A short status has the route but not the request. A route with one operation still tells it.
  const routeOperation =
    resolvedRoute?.operations.length === 1 ? resolvedRoute.operations[0] : undefined;
  const { typicalDurationSeconds, recommendedWaitMs } = typicalDurationForOperation(
    operation ?? routeOperation,
    modality,
  );
  const createdAtRaw =
    typeof jobRecord.createdAt === 'string'
      ? jobRecord.createdAt
      : typeof nestedJob?.createdAt === 'string'
        ? nestedJob.createdAt
        : undefined;
  const createdAtMs = createdAtRaw ? Date.parse(createdAtRaw) : NaN;
  const elapsedSeconds = Number.isFinite(createdAtMs)
    ? Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000))
    : 0;
  const cancellationState =
    typeof jobRecord.cancellationState === 'string'
      ? jobRecord.cancellationState
      : typeof nestedJob?.cancellationState === 'string'
        ? nestedJob.cancellationState
        : 'none';
  const nestedInput =
    nestedJob?.input && typeof nestedJob.input === 'object' && !Array.isArray(nestedJob.input)
      ? (nestedJob.input as Record<string, unknown>)
      : undefined;
  const rawBilling =
    rawInput?.billing === 'byok' ||
    nestedInput?.billing === 'byok' ||
    jobRecord.billing === 'byok' ||
    nestedJob?.billing === 'byok'
      ? 'byok'
      : 'managed';
  const supportsAdapterCancel =
    runningCancelOverride !== undefined
      ? runningCancelOverride
      : routeId
        ? engine?.supportsRouteCancellation
          ? engine.supportsRouteCancellation(routeId, rawBilling)
          : Boolean(
              resolvedRoute?.adapter &&
              (rawBilling === 'byok'
                ? DEFAULT_BYOK_CANCEL_ADAPTERS
                : DEFAULT_MANAGED_CANCEL_ADAPTERS
              ).has(resolvedRoute.adapter),
            )
        : false;
  const cancellable =
    status === 'queued' ||
    (status === 'running' &&
      cancellationState !== 'unsupported' &&
      cancellationState !== 'rejected' &&
      supportsAdapterCancel);
  const revision =
    typeof jobRecord.revision === 'string' && /^[a-f0-9]{64}$/.test(jobRecord.revision)
      ? jobRecord.revision
      : typeof nestedJob?.revision === 'string' && /^[a-f0-9]{64}$/.test(nestedJob.revision)
        ? nestedJob.revision
        : undefined;
  const afterRevHint = revision ? ` and afterRevision="${revision}"` : '';
  const { min, max } = typicalDurationSeconds;
  const pollGuidance =
    cancellationState === 'requested'
      ? `Cancellation was already requested (${elapsedSeconds}s elapsed) and is awaiting provider confirmation. Continue polling job_get with waitMs=${recommendedWaitMs}${afterRevHint} until terminal — reserved funds are only released if cancellation is confirmed non-billable.`
      : !cancellable
        ? elapsedSeconds <= max
          ? `Still ${status} (${elapsedSeconds}s elapsed; ${modality} generations typically take ${min}–${max}s). Do NOT call job_cancel while within typical duration — this ${status} provider task is not cancellable and will keep processing. Poll job_get again with waitMs=${recommendedWaitMs}${afterRevHint}.`
          : `Still ${status} (${elapsedSeconds}s elapsed; longer than typical ${min}–${max}s). This ${status} provider task is not cancellable — continue polling job_get with waitMs=${recommendedWaitMs}${afterRevHint} until terminal.`
        : elapsedSeconds <= max
          ? `Still ${status} (${elapsedSeconds}s elapsed; ${modality} generations typically take ${min}–${max}s). Do NOT call job_cancel while within typical duration. Poll job_get again with waitMs=${recommendedWaitMs}${afterRevHint}.`
          : `Still ${status} (${elapsedSeconds}s elapsed; longer than typical ${min}–${max}s). Continue polling job_get with waitMs=${recommendedWaitMs}${afterRevHint}, or call job_cancel if you no longer want this job (refunds are only released if cancellation is confirmed non-billable).`;
  return {
    elapsedSeconds,
    typicalDurationSeconds,
    recommendedWaitMs,
    cancellable,
    pollGuidance,
  };
}

function applyActiveJobPollGuidance(
  response: CallToolResult,
  engine?: EngineLike,
  runningCancelOverride?: boolean,
): CallToolResult {
  if (response.isError || !response.structuredContent) return response;
  const record = response.structuredContent as Record<string, unknown>;
  const guidance = buildActiveJobPollGuidance(record, engine, runningCancelOverride);
  if (!guidance) return response;
  const merged = {
    ...record,
    ...guidance,
  };
  return {
    ...response,
    structuredContent: merged,
    content: [{ type: 'text' as const, text: JSON.stringify(merged) }],
  };
}

async function withActiveJobPollGuidance(
  response: CallToolResult,
  engine?: EngineLike,
  workspaceId?: string,
): Promise<CallToolResult> {
  if (response.isError || !response.structuredContent) return response;
  const record = response.structuredContent as Record<string, unknown>;
  let runningCancelOverride: boolean | undefined;
  if (record.status === 'running' && engine?.supportsRunningJobCancellation) {
    const nestedJob =
      record.job && typeof record.job === 'object' && !Array.isArray(record.job)
        ? (record.job as Record<string, unknown>)
        : undefined;
    const jobId =
      typeof record.id === 'string'
        ? record.id
        : typeof nestedJob?.id === 'string'
          ? nestedJob.id
          : undefined;
    const resolvedWorkspaceId =
      workspaceId ??
      (typeof record.workspaceId === 'string'
        ? record.workspaceId
        : typeof nestedJob?.workspaceId === 'string'
          ? nestedJob.workspaceId
          : undefined);
    if (jobId && resolvedWorkspaceId) {
      try {
        runningCancelOverride = await engine.supportsRunningJobCancellation(
          resolvedWorkspaceId,
          jobId,
        );
      } catch {
        runningCancelOverride = undefined;
      }
    }
  }
  return applyActiveJobPollGuidance(response, engine, runningCancelOverride);
}

const unknownOutcomeAdvice =
  'OpenGen does not know whether the provider finished this. The provider may have made it and charged the user for it. Tell the user to check the provider’s dashboard before trying again. Trying again may cost a second time, so do it only after a clear yes, with a new idempotencyKey.';

/** The person's own provider may have made this and charged for it, but never confirmed it. */
function hasUnknownOutcome(job: Partial<Job> | undefined): boolean {
  return job?.structuredError?.code === 'byok_submission_unknown';
}

/** Finished, and OpenGen charged nothing. With their own provider key the provider sets the price. */
function wasFree(job: Partial<Job>): boolean {
  return (
    job.status === 'succeeded' &&
    (job.deliveryStatus === 'available' || job.deliveryStatus === 'partial') &&
    job.input !== undefined &&
    job.input.billing !== 'byok' &&
    job.reservedMicros === 0 &&
    !job.settledMicros
  );
}

/** Which model and route made a job, in words: nobody was asked about them before a free one. */
function madeBy(job: Partial<Job>): string {
  const [route] = job.routeId ? listRoutePricing({ routeId: job.routeId }, catalog) : [];
  const modelId = canonicalModelId(route?.modelId ?? job.input?.modelId ?? '');
  const name = catalog.models.find((model) => model.id === modelId)?.name ?? 'the model';
  return route
    ? `${name} made it on the ${route.official ? 'official ' : ''}${route.providerName} route`
    : `${name} made it`;
}

type PreviewJobLike = Partial<
  Pick<
    Job,
    | 'id'
    | 'status'
    | 'deliveryStatus'
    | 'routeId'
    | 'input'
    | 'outputs'
    | 'progress'
    | 'createdAt'
    | 'reservedMicros'
    | 'settledMicros'
    | 'structuredError'
  >
> & {
  modelId?: unknown;
};

function resolvePreviewModelId(job: PreviewJobLike): string | undefined {
  const direct =
    typeof job.input?.modelId === 'string' && job.input.modelId.trim()
      ? job.input.modelId.trim()
      : typeof job.modelId === 'string' && job.modelId.trim()
        ? job.modelId.trim()
        : undefined;
  if (direct) return direct;
  if (typeof job.routeId === 'string' && job.routeId.trim()) {
    return resolveRoute(job.routeId.trim())?.route.modelId;
  }
  return undefined;
}

/** The request's settings that the card shows. The prompt stays in the chat. */
function previewSettings(job: PreviewJobLike) {
  const input: Partial<Job['input']['input']> = job.input?.input ?? {};
  const { duration, resolution, aspectRatio } = input;
  const settings = {
    ...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? { duration }
      : {}),
    ...(typeof resolution === 'string' && /^[a-z0-9][a-z0-9:.x-]{0,19}$/i.test(resolution)
      ? { resolution }
      : {}),
    ...(typeof aspectRatio === 'string' && /^\d{1,4}:\d{1,4}$/.test(aspectRatio)
      ? { aspectRatio }
      : {}),
  };
  return Object.keys(settings).length > 0 ? settings : undefined;
}

/**
 * What the person pays OpenGen: the final charge once it is settled, else the most it can be. With
 * their own provider key the provider bills them, so OpenGen has no price to give. A compact status
 * has no input to say which it is.
 */
function previewCharge(job: PreviewJobLike) {
  if (!job.input || job.input.billing === 'byok') return undefined;
  const known = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (known(job.settledMicros)) return { finalMicros: job.settledMicros };
  return known(job.reservedMicros) ? { upToMicros: job.reservedMicros } : undefined;
}

function collectVerifiedJobOutputs(
  job: PreviewJobLike,
  storageOrigins: string[],
  firstParty?: { publicOrigin: string; secret: string },
): Array<{
  url: string;
  downloadUrl?: string;
  mediaType: string;
  expiresAt: string;
  byteLength?: number;
}> {
  if (typeof job.id !== 'string') return [];
  const rawOutputs = Array.isArray(job.outputs) ? job.outputs : [];
  const outputs: Array<{
    url: string;
    downloadUrl?: string;
    mediaType: string;
    expiresAt: string;
    byteLength?: number;
  }> = [];
  const delivered = job.deliveryStatus === 'available' || job.deliveryStatus === 'partial';
  for (const output of delivered ? rawOutputs : []) {
    if (
      ![
        'video/mp4',
        'video/webm',
        'image/jpeg',
        'image/png',
        'image/webp',
        'audio/mpeg',
        'audio/wav',
        ...Object.keys(codeVideoFiles),
        'model/gltf-binary',
      ].includes(output.mediaType) ||
      !output.expiresAt ||
      !(Date.parse(output.expiresAt) > Date.now())
    )
      continue;
    const byteLength =
      typeof output.byteLength === 'number' &&
      Number.isSafeInteger(output.byteLength) &&
      output.byteLength > 0
        ? output.byteLength
        : undefined;
    try {
      const verifiedFirstParty = firstParty
        ? parseMediaCapabilityUrl(output.url, firstParty.publicOrigin, firstParty.secret)
        : null;
      if (
        verifiedFirstParty &&
        verifiedFirstParty.jobId === job.id.toLowerCase() &&
        verifiedFirstParty.mediaType === output.mediaType
      ) {
        outputs.push({
          url: new URL(output.url).href,
          downloadUrl: `${new URL(output.url).href}/download`,
          mediaType: output.mediaType,
          expiresAt: new Date(
            Math.min(Date.parse(output.expiresAt), verifiedFirstParty.expiresAtMs),
          ).toISOString(),
          ...(byteLength !== undefined ? { byteLength } : {}),
        });
        continue;
      }
      const url = new URL(output.url);
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        storageOrigins.includes(url.origin) &&
        url.pathname.includes(`/outputs/${job.id}/`) &&
        url.searchParams.has('X-Amz-Signature')
      )
        outputs.push({
          url: url.href,
          mediaType: output.mediaType,
          expiresAt: output.expiresAt,
          ...(byteLength !== undefined ? { byteLength } : {}),
        });
    } catch {
      // An invalid capability is never promoted to a link or preview.
    }
  }
  return outputs;
}

function jobResult(
  jobId: string,
  response: CallToolResult,
  storageOrigins: string[],
  firstParty?: { publicOrigin: string; secret: string },
  options: { attachUi?: boolean; publicOrigin?: string } = {},
): CallToolResult {
  if (response.isError) return response;
  const job = response.structuredContent as PreviewJobLike | undefined;
  if (typeof job?.id !== 'string' || job.id.toLowerCase() !== jobId.toLowerCase()) return response;
  const attachUi = options.attachUi ?? true;
  const delivered = job.deliveryStatus === 'available' || job.deliveryStatus === 'partial';
  const status = delivered
    ? job.deliveryStatus!
    : job.status === 'queued' ||
        job.status === 'submitting' ||
        job.status === 'running' ||
        job.status === 'submission-unknown' ||
        job.status === 'cancelled' ||
        job.status === 'failed'
      ? job.status
      : (job.deliveryStatus ?? job.status ?? 'unavailable');
  const outputs = collectVerifiedJobOutputs(job, storageOrigins, firstParty);
  const modelId = resolvePreviewModelId(job);
  const model = modelId
    ? catalog.models.find((item) => item.id === canonicalModelId(modelId))
    : undefined;
  const settings = previewSettings(job);
  const charge = previewCharge(job);
  const inProgress = ACTIVE_JOB_STATUSES.has(status) || status === 'pending';
  const createdAtMs = inProgress ? Date.parse(job.createdAt ?? '') : NaN;
  const routeId =
    typeof job.routeId === 'string' && job.routeId.trim().length > 0
      ? job.routeId.trim()
      : undefined;
  const providerPhase =
    typeof job.progress?.providerPhase === 'string' && job.progress.providerPhase.trim().length > 0
      ? job.progress.providerPhase.trim()
      : undefined;
  const percent =
    typeof job.progress?.percent === 'number' &&
    Number.isFinite(job.progress.percent) &&
    job.progress.percent >= 0 &&
    job.progress.percent <= 100
      ? Math.round(job.progress.percent)
      : undefined;
  let playgroundUrl: string | undefined;
  if (outputs.some((item) => item.mediaType === 'model/gltf-binary') && options.publicOrigin) {
    try {
      const parsedOrigin = new URL(options.publicOrigin);
      if (parsedOrigin.protocol === 'https:' && !parsedOrigin.username && !parsedOrigin.password) {
        const target = new URL('/playground', parsedOrigin.origin);
        if (modelId) target.searchParams.set('model', modelId);
        playgroundUrl = target.href;
      }
    } catch {
      playgroundUrl = undefined;
    }
  }
  return {
    ...response,
    content: [
      ...response.content,
      ...outputs.map(({ url, mediaType }, index) => ({
        type: 'resource_link' as const,
        uri: url,
        name: `Open private ${codeVideoFiles[mediaType]?.name ?? (mediaType.startsWith('video/') ? 'video' : mediaType.startsWith('audio/') ? 'audio' : mediaType === 'model/gltf-binary' ? '3D model' : 'image')} ${index + 1}`,
        mimeType: mediaType,
      })),
    ],
    _meta: {
      ...(attachUi ? previewToolMeta : {}),
      openGenPreview: {
        jobId: job.id,
        ...(modelId ? { modelId } : {}),
        ...(model ? { modelName: model.name, modality: model.modality } : {}),
        ...(routeId ? { routeId } : {}),
        ...(settings ? { settings } : {}),
        ...(charge ? { charge } : {}),
        ...(Number.isFinite(createdAtMs)
          ? { elapsedSeconds: Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000)) }
          : {}),
        status,
        ...(hasUnknownOutcome(job) ? { outcomeUnknown: true } : {}),
        ...(providerPhase ? { providerPhase } : {}),
        ...(percent !== undefined ? { percent } : {}),
        ...(playgroundUrl ? { playgroundUrl } : {}),
        // The card plays media. Files stay links in the answer.
        media: outputs.filter(({ mediaType }) => !codeVideoFiles[mediaType]),
      },
    },
  };
}

function formatStatusError(error: unknown): CallToolResult {
  const failure = error as {
    code?: string;
    statusCode?: number;
    message?: string;
    quota?: unknown;
  };
  if (failure.code === 'status_wait_aborted') throw error;
  const status = failure.statusCode ?? 500;
  return {
    ...result({
      error: {
        code: failure.code ?? 'invalid_request',
        message:
          status >= 500 &&
          !['database_not_configured', 'authentication_not_configured'].includes(failure.code ?? '')
            ? 'Service could not complete this request.'
            : (failure.message ?? 'Service could not complete this request.'),
        ...(status < 500 && failure.quota && typeof failure.quota === 'object'
          ? { quota: failure.quota }
          : {}),
      },
    }),
    isError: true,
  };
}

function invalidArgsError(message: string, issues?: readonly GenerationIssue[]): CallToolResult {
  return {
    ...compactResult(
      {
        error: {
          code: 'invalid_request',
          message,
          ...(issues && issues.length > 0 ? { issues } : {}),
        },
      },
      message,
    ),
    isError: true,
  };
}

function acceptsEventStream(acceptHeader: string | string[] | undefined): boolean {
  return mcpAcceptsEventStream(acceptHeader);
}

function buildMcpWebRequest(
  request: FastifyRequest,
  publicOrigin: string,
  mcpPath: '/mcp' | '/mcp/readonly',
  normalizedAccept: string,
  signal: AbortSignal,
): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'connection' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding'
    ) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  headers.set('accept', normalizedAccept);
  const url = new URL(request.url, publicOrigin);
  url.pathname = mcpPath;
  return new Request(url.href, {
    method: request.method,
    headers,
    signal,
  });
}

const MCP_SSE_MAX_DURATION_MS = 45_000;
// An answer is lost once the stream has closed, so generate gives one two seconds earlier. Its wait
// ends a second before that, to leave time for reading the finished job.
const GENERATE_ANSWER_WITHIN_MS = MCP_SSE_MAX_DURATION_MS - 2_000;
const GENERATE_WAIT_WITHIN_MS = GENERATE_ANSWER_WITHIN_MS - 1_000;
const MAX_GENERATE_WAIT_MS = 40_000;
/** How long a reply that is ready waits for a sentence about the free offer. */
const FREE_OFFER_NOTE_WITHIN_MS = 1_500;

async function sendMcpWebResponse(
  reply: FastifyReply,
  response: Response,
  options: {
    sse: boolean;
    pathname: '/mcp' | '/mcp/readonly';
    extraHeaders?: Record<string, string>;
    onComplete?: () => void;
    onAbort?: () => void;
    maxSseMs?: number;
  },
): Promise<void> {
  const contentType = response.headers.get('content-type') ?? '';
  const isSse = /^text\/event-stream\b/i.test(contentType);
  const sseMode = isSse || options.sse;
  const cacheControl = sseMode ? 'private, no-store, no-transform' : 'no-store';
  const corsHeaders = publicCorsHeaders(options.pathname) ?? {};
  const extraHeaders = options.extraHeaders ?? {};
  const managedLower = new Set<string>([
    'cache-control',
    'vary',
    'access-control-allow-credentials',
    'content-length',
    'transfer-encoding',
    ...(sseMode ? ['x-accel-buffering'] : []),
    ...Object.keys(corsHeaders).map((key) => key.toLowerCase()),
    ...Object.keys(extraHeaders).map((key) => key.toLowerCase()),
  ]);
  const outHeaders: Record<string, string | string[] | number> = {};
  response.headers.forEach((value, key) => {
    if (managedLower.has(key.toLowerCase())) return;
    const existing = outHeaders[key];
    outHeaders[key] =
      existing === undefined
        ? value
        : Array.isArray(existing)
          ? [...existing, value]
          : [String(existing), value];
  });
  outHeaders['Cache-Control'] = cacheControl;
  outHeaders['Vary'] = 'Authorization';
  if (sseMode) outHeaders['X-Accel-Buffering'] = 'no';
  for (const [key, value] of Object.entries(corsHeaders)) {
    outHeaders[key] = value;
  }
  for (const [key, value] of Object.entries(extraHeaders)) {
    outHeaders[key] = value;
  }

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    options.onComplete?.();
  };

  if (isSse && response.body) {
    reply.hijack();
    reply.raw.writeHead(response.status, outHeaders);
    reply.raw.flushHeaders?.();
    const reader = response.body.getReader();
    const stopStream = () => {
      options.onAbort?.();
      void reader.cancel().catch(() => {});
      cleanup();
    };
    reply.raw.once('close', stopStream);
    const maxSseMs = options.maxSseMs ?? MCP_SSE_MAX_DURATION_MS;
    const sseTimer =
      maxSseMs > 0
        ? setTimeout(() => {
            stopStream();
            if (!reply.raw.writableEnded) {
              reply.raw.end();
            }
          }, maxSseMs)
        : undefined;
    sseTimer?.unref?.();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (reply.raw.destroyed || reply.raw.writableEnded) break;
        if (value && value.byteLength > 0) {
          reply.raw.write(value);
        }
      }
    } catch {
      // Stream terminated or client disconnected.
    } finally {
      if (sseTimer) clearTimeout(sseTimer);
      reply.raw.off('close', stopStream);
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
      cleanup();
    }
    return;
  }

  try {
    const rawBytes = response.body ? Buffer.from(await response.arrayBuffer()) : null;
    if (rawBytes && rawBytes.byteLength > 0) {
      outHeaders['Content-Length'] = rawBytes.byteLength;
    }
    reply.hijack();
    reply.raw.writeHead(response.status, outHeaders);
    reply.raw.end(rawBytes && rawBytes.byteLength > 0 ? rawBytes : undefined);
  } finally {
    cleanup();
  }
}

function validProgressToken(value: unknown): string | number | undefined {
  if (typeof value === 'string' && value.length > 0 && value.length <= 200) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

function requestWantsProgressSse(
  acceptHeader: string | string[] | undefined,
  body: unknown,
): boolean {
  if (!acceptsEventStream(acceptHeader)) return false;
  const messages = Array.isArray(body) ? body : [body];
  return messages.some((message) => {
    if (!message || typeof message !== 'object') return false;
    const record = message as Record<string, unknown>;
    if (record.method !== 'tools/call') return false;
    const params = record.params;
    if (!params || typeof params !== 'object') return false;
    const callParams = params as Record<string, unknown>;
    const meta = callParams._meta;
    if (!meta || typeof meta !== 'object') return false;
    if (validProgressToken((meta as Record<string, unknown>).progressToken) === undefined)
      return false;
    const args = callParams.arguments;
    if (!args || typeof args !== 'object') return false;
    const argRecord = args as Record<string, unknown>;
    if (callParams.name === 'job_get') {
      const waitMs = argRecord.waitMs;
      return (
        (typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs > 0) ||
        typeof argRecord.afterRevision === 'string'
      );
    }
    if (callParams.name === 'generate') {
      const waitMs = argRecord.waitMs;
      return typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs > 0;
    }
    return false;
  });
}

function formatProgressMessage(snapshot: ExecutionStatusView): string {
  const parts = [`status=${snapshot.status}`];
  if (snapshot.progress?.providerPhase) {
    parts.push(`providerPhase=${snapshot.progress.providerPhase}`);
  }
  if (snapshot.progress?.queuePosition !== null && snapshot.progress?.queuePosition !== undefined) {
    parts.push(`queuePosition=${snapshot.progress.queuePosition}`);
  }
  if (snapshot.progress?.percent !== null && snapshot.progress?.percent !== undefined) {
    parts.push(`percent=${snapshot.progress.percent}`);
  }
  parts.push(`deliveryStatus=${snapshot.deliveryStatus}`);
  if (snapshot.cancellationState && snapshot.cancellationState !== 'none') {
    parts.push(`cancellationState=${snapshot.cancellationState}`);
  }
  return parts.join(' ');
}

export async function registerMcp(app: FastifyInstance, context: Context) {
  const storageOrigins = storagePreviewOrigins(context.env);
  const mediaSecret = resolveMediaCapabilitySecret(context.env);
  const firstPartyOrigin = mediaSecret
    ? resolveMediaCapabilityOrigin(context.publicUrl)
    : undefined;
  const firstParty =
    firstPartyOrigin && mediaSecret
      ? { publicOrigin: firstPartyOrigin, secret: mediaSecret }
      : undefined;
  const origins = firstPartyOrigin
    ? [...new Set([firstPartyOrigin, ...storageOrigins])]
    : storageOrigins;
  const publicOrigin = context.publicUrl ?? 'https://opengen.dev';

  const handleMcp =
    (mode: 'full' | 'readonly', options: { aliasPath?: '/mpc' } = {}) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const startedAt = Date.now();
      const mcpPath = mode === 'readonly' ? '/mcp/readonly' : '/mcp';
      const requestPath = options.aliasPath ?? mcpPath;
      const metadataPath =
        requestPath === '/mpc'
          ? '/.well-known/oauth-protected-resource/mpc'
          : mode === 'readonly'
            ? '/.well-known/oauth-protected-resource/mcp/readonly'
            : '/.well-known/oauth-protected-resource/mcp';
      const metadataUrl = new URL(metadataPath, publicOrigin).href;
      const expectedResource = new URL(mcpPath, publicOrigin).href;
      const acceptedResources =
        requestPath === '/mpc'
          ? new Set([new URL('/mpc', publicOrigin).href, expectedResource])
          : new Set([expectedResource]);
      const isAcceptedResource = (resource: string | undefined) =>
        !resource || acceptedResources.has(resource);
      const canonicalLinkHeader =
        requestPath === '/mpc' ? `<${expectedResource}>; rel="canonical"` : undefined;
      const aliasResponseHeaders = canonicalLinkHeader ? { Link: canonicalLinkHeader } : undefined;
      const useSseProgress = requestWantsProgressSse(request.headers.accept, request.body);
      let authenticatedPrincipal: Principal | undefined;
      const unauthorizedChallenge = () => {
        if (canonicalLinkHeader) {
          reply.header('Link', canonicalLinkHeader);
        }
        return reply
          .code(401)
          .header('Cache-Control', 'no-store')
          .header('Vary', 'Authorization')
          .header(
            'WWW-Authenticate',
            `Bearer resource_metadata="${metadataUrl}", scope="${mode === 'readonly' ? 'read' : 'read generate'}"`,
          )
          .send({
            error: 'unauthorized',
            message:
              request.headers.authorization === undefined
                ? missingCredentialMessage
                : rejectedCredentialMessage,
            ...(requestPath === '/mpc'
              ? {
                  canonical_mcp_url: expectedResource,
                  alias_notice: `/mpc is a typo-rescue alias for canonical ${expectedResource}. OAuth works on both; update your connector URL to ${expectedResource} when convenient.`,
                }
              : {}),
            ...context.unauthorizedLinks,
          });
      };
      // Full /mcp always requires OAuth/Bearer when oauthEnabled is active (triggers OAuth DCR/PKCE discovery).
      // Read-only /mcp/readonly permits zero-auth public discovery (4 public tools: find_models, get_model,
      // estimate_cost, search_docs, plus public opengen:// resources), authenticates and fails closed whenever
      // an Authorization header is sent, reveals the 6 workspace-private read tools (balance, analytics, job_get,
      // job_preview, jobs_list, assets_list) only when authenticated with read scope, and returns RFC 9728 HTTP 401
      // (or 403 insufficient_scope) if an unauthenticated or under-scoped caller directly invokes a workspace-private tool.
      if (
        (mode === 'full' && context.oauthEnabled) ||
        (mode === 'readonly' && request.headers.authorization !== undefined)
      ) {
        try {
          authenticatedPrincipal = await context.authenticate(request.headers.authorization, null);
          if (!isAcceptedResource(authenticatedPrincipal.oauthResource)) {
            throw new Error(`OAuth token resource does not match ${requestPath}.`);
          }
        } catch {
          return unauthorizedChallenge();
        }
      }
      if (mode === 'readonly' && requestInvokesWorkspaceReadOnlyTool(request.body)) {
        if (!authenticatedPrincipal) {
          return unauthorizedChallenge();
        }
        if (!authenticatedPrincipal.scopes.includes('read')) {
          return reply
            .code(403)
            .header('Cache-Control', 'no-store')
            .header('Vary', 'Authorization')
            .header(
              'WWW-Authenticate',
              `Bearer error="insufficient_scope", resource_metadata="${metadataUrl}", scope="read"`,
            )
            .send({ error: 'insufficient_scope' });
        }
      }
      const includeWorkspaceReadTools =
        mode === 'full' || Boolean(authenticatedPrincipal?.scopes.includes('read'));
      if (!mcpAcceptsJson(request.raw.headers.accept)) {
        return reply
          .code(406)
          .header('Cache-Control', 'no-store')
          .header('Vary', 'Authorization')
          .send({
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Not Acceptable: Client must accept application/json',
            },
            id: null,
          });
      }
      const baseInstructions =
        mode === 'readonly'
          ? buildReadOnlyInstructions(context.publicUrl, Boolean(context.signInEnabled))
          : fullInstructions;
      const extensionInstructions = collectExtensionMcpInstructions(context.extensions, {
        mode,
        publicUrl: context.publicUrl,
        signInEnabled: Boolean(context.signInEnabled),
      });
      const serverInstructions = (
        mode === 'readonly'
          ? [baseInstructions, extensionInstructions]
          : [extensionInstructions, baseInstructions]
      )
        .filter(Boolean)
        .join('\n');
      const server = new McpServer(
        { name: mode === 'readonly' ? 'opengen-readonly' : 'opengen', version: '0.1.6' },
        {
          instructions: serverInstructions,
          // Stateless per-request HTTP server cannot emit cross-request listChanged events.
          // Explicitly advertise false so @modelcontextprotocol/server@2.5+ does not default
          // listChanged to true and trigger long-lived subscriptions/listen SSE streams.
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
            extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [previewMimeType] } },
          },
        },
      );
      const registeredToolNames = new Set<string>();
      const registerToolOriginal = server.registerTool.bind(server);
      const hasTelemetrySink = Boolean(context.extensions?.some((ext) => ext.onTelemetryEvent));
      const readonlyCallerId = !authenticatedPrincipal
        ? `mcp_ro_${createHash('sha256')
            .update(`mcp-ro\0${resolveTrustedClientIp(request, context.env ?? process.env).ip}`)
            .digest('hex')
            .slice(0, 24)}`
        : undefined;
      let resolvedTelemetryPrincipal: Principal | undefined = authenticatedPrincipal;
      let telemetryPrincipalResolved = Boolean(authenticatedPrincipal);
      const resolveTelemetryPrincipal = async (): Promise<Principal | undefined> => {
        if (telemetryPrincipalResolved) return resolvedTelemetryPrincipal;
        telemetryPrincipalResolved = true;
        if (!hasTelemetrySink || mode !== 'full' || !request.headers.authorization) {
          return undefined;
        }
        try {
          const candidate = await context.authenticate(request.headers.authorization, null);
          if (!isAcceptedResource(candidate.oauthResource)) {
            return undefined;
          }
          resolvedTelemetryPrincipal = candidate;
        } catch {
          resolvedTelemetryPrincipal = undefined;
        }
        return resolvedTelemetryPrincipal;
      };
      const resolveTelemetryModelId = (rawModel: string | null): string | null => {
        if (!rawModel) return null;
        const trimmed = rawModel.trim();
        if (!trimmed || trimmed.length > 200) return null;
        const normalizedId = canonicalModelId(trimmed);
        const exactModel = catalog.models.find(
          (item) => item.id === normalizedId || item.aliases.includes(trimmed),
        );
        if (exactModel) return exactModel.id;
        const lower = trimmed.toLowerCase();
        const ciExact = catalog.models.find(
          (item) =>
            item.id.toLowerCase() === lower ||
            item.aliases.some((alias) => alias.toLowerCase() === lower),
        );
        if (ciExact) return ciExact.id;
        const byName = catalog.models.filter((item) => item.name.toLowerCase() === lower);
        if (byName.length === 1) return byName[0]!.id;
        const series = getSeriesDetail(trimmed);
        if (series && series.models.length === 1) {
          return series.models[0]!.id;
        }
        const routeModelId = resolveRoute(trimmed)?.route.modelId;
        if (routeModelId) {
          const routeModel = catalog.models.find((item) => item.id === routeModelId);
          if (routeModel) return routeModel.id;
        }
        return null;
      };
      const resolveEntryTargetTelemetry = (
        entry: Record<string, unknown>,
        opts: { allowId: boolean; allowRoute: boolean; inferSingleOp: boolean },
      ): { modelId: string | null; operation?: string } => {
        const candidateValues = [entry.modelId, entry.model, ...(opts.allowId ? [entry.id] : [])]
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
          .map((value) => value.trim());
        const hasConflictingIds = new Set(candidateValues).size > 1;
        let rawModel: string | null = null;
        if (!hasConflictingIds) {
          if (candidateValues.length > 0) {
            rawModel = candidateValues[0]!;
          } else if (
            opts.allowRoute &&
            typeof entry.routeId === 'string' &&
            entry.routeId.trim().length > 0
          ) {
            rawModel = entry.routeId.trim();
          }
        }
        const modelId = resolveTelemetryModelId(rawModel);
        let operation = safeCatalogOperation(entry.operation);
        if (!operation && opts.allowRoute && typeof entry.routeId === 'string') {
          const trimmedRoute = entry.routeId.trim();
          if (trimmedRoute) {
            operation = safeCatalogOperation(resolveRoute(trimmedRoute)?.alias?.operation);
          }
        }
        if (!operation && opts.inferSingleOp && modelId) {
          const profiles = generationProfiles(modelId);
          if (profiles.length === 1) {
            operation = safeCatalogOperation(profiles[0]!.operation);
          }
        }
        return { modelId, ...(operation ? { operation } : {}) };
      };
      const resolveToolTargetTelemetry = (
        toolName: string,
        rawInput: Record<string, unknown> | undefined,
        rawFirstIssueField?: string,
      ): { modelId: string | null; operation?: string } => {
        if (!rawInput) return { modelId: null };
        const allowId = toolName === 'get_model' || toolName === 'estimate_cost';
        const allowRoute = toolName === 'estimate_cost' || toolName === 'generate';
        const inferSingleOp = toolName === 'estimate_cost';
        if (toolName === 'estimate_cost' && Array.isArray(rawInput.requests)) {
          const requests = rawInput.requests;
          const batchIndex = extractBatchItemIndex(rawFirstIssueField);
          if (batchIndex !== undefined) {
            const indexed = requests[batchIndex];
            if (indexed && typeof indexed === 'object' && !Array.isArray(indexed)) {
              return resolveEntryTargetTelemetry(indexed as Record<string, unknown>, {
                allowId: true,
                allowRoute: true,
                inferSingleOp: true,
              });
            }
          }
          let fallbackOperation: string | undefined;
          for (const item of requests) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const resolved = resolveEntryTargetTelemetry(item as Record<string, unknown>, {
              allowId: true,
              allowRoute: true,
              inferSingleOp: true,
            });
            if (resolved.modelId) return resolved;
            if (!fallbackOperation && resolved.operation) {
              fallbackOperation = resolved.operation;
            }
          }
          return { modelId: null, ...(fallbackOperation ? { operation: fallbackOperation } : {}) };
        }
        return resolveEntryTargetTelemetry(rawInput, { allowId, allowRoute, inferSingleOp });
      };
      server.registerTool = ((name: string, ...rest: unknown[]) => {
        registeredToolNames.add(name);
        const handlerIndex = rest.length - 1;
        const originalHandler =
          handlerIndex >= 0 && typeof rest[handlerIndex] === 'function'
            ? (rest[handlerIndex] as (...handlerArgs: unknown[]) => Promise<unknown>)
            : null;
        if (!originalHandler) {
          return (registerToolOriginal as (...args: unknown[]) => unknown)(name, ...rest);
        }
        const wrappedArgs = [...rest];
        wrappedArgs[handlerIndex] = async (...handlerArgs: unknown[]) => {
          const rawInput =
            handlerArgs[0] && typeof handlerArgs[0] === 'object'
              ? (handlerArgs[0] as Record<string, unknown>)
              : undefined;
          const isUiPoll = name === 'job_get' && rawInput?.uiPoll === true;
          const emitToolEvent = async (
            isError: boolean,
            errorCode: string | null,
            details: {
              modelId: string | null;
              operation?: string;
              firstIssueCode?: string;
              firstIssueField?: string;
              freeOffer?: { remainingFreeUnits?: unknown } | null;
            },
          ) => {
            if (!hasTelemetrySink) return;
            try {
              const principal = authenticatedPrincipal ?? (await resolveTelemetryPrincipal());
              const freeOfferTelemetry =
                details.freeOffer && typeof details.freeOffer === 'object'
                  ? {
                      has_free_offer: true,
                      free_offer_remaining:
                        typeof details.freeOffer.remainingFreeUnits === 'number'
                          ? details.freeOffer.remainingFreeUnits
                          : null,
                    }
                  : {};
              const diagnosticTelemetry = {
                ...(details.operation ? { operation: details.operation } : {}),
                ...(details.firstIssueCode ? { first_issue_code: details.firstIssueCode } : {}),
                ...(details.firstIssueField ? { first_issue_field: details.firstIssueField } : {}),
              };
              if (principal) {
                emitTelemetryEvent(context.extensions, {
                  name: 'mcp_tool_called',
                  distinctId: principal.workspaceId,
                  properties: {
                    endpoint: mcpPath,
                    tool_name: name,
                    model_id: details.modelId,
                    is_error: isError,
                    error_code: errorCode,
                    ...(name === 'job_get' ? { caller_source: isUiPoll ? 'widget' : 'agent' } : {}),
                    ...diagnosticTelemetry,
                    ...freeOfferTelemetry,
                  },
                });
              } else if (mode === 'readonly') {
                emitTelemetryEvent(context.extensions, {
                  name: 'mcp_readonly_tool_called',
                  anonymousId: readonlyCallerId,
                  processPersonProfile: false,
                  properties: {
                    tool_name: name,
                    model_id: details.modelId,
                    is_error: isError,
                    error_code: errorCode,
                    ...diagnosticTelemetry,
                  },
                });
              }
            } catch {
              // Telemetry must never disrupt MCP tool execution.
            }
          };
          try {
            const result = await originalHandler(...handlerArgs);
            const record =
              result && typeof result === 'object'
                ? (result as {
                    isError?: boolean;
                    structuredContent?: {
                      freeOffer?: { remainingFreeUnits?: unknown };
                      error?: {
                        code?: unknown;
                        issues?: unknown;
                        freeOffer?: { remainingFreeUnits?: unknown };
                      };
                    };
                  })
                : undefined;
            const isError = Boolean(record?.isError);
            const rawCode = record?.structuredContent?.error?.code;
            const errorCode =
              typeof rawCode === 'string' && rawCode.length > 0 && rawCode.length <= 80
                ? rawCode
                : isError
                  ? 'tool_error'
                  : null;
            const rawIssues =
              isError && Array.isArray(record?.structuredContent?.error?.issues)
                ? (record.structuredContent.error.issues as Array<{
                    code?: unknown;
                    field?: unknown;
                  }>)
                : [];
            const rawFirstIssue =
              rawIssues[0] && typeof rawIssues[0] === 'object' ? rawIssues[0] : undefined;
            const rawFirstIssueField =
              typeof rawFirstIssue?.field === 'string' ? rawFirstIssue.field : undefined;
            const firstIssueCode = isError
              ? safeGenerationIssueCode(rawFirstIssue?.code)
              : undefined;
            const firstIssueField = isError
              ? safeGenerationIssueField(rawFirstIssueField, firstIssueCode)
              : undefined;
            const target = resolveToolTargetTelemetry(name, rawInput, rawFirstIssueField);
            if (
              isError &&
              (errorCode === 'invalid_generation' || errorCode === 'invalid_request')
            ) {
              request.log.info(
                {
                  event: 'mcp_bad_request',
                  endpoint: mcpPath,
                  toolName: name,
                  errorCode,
                  ...(rawIssues.length > 0 ? { issueCount: rawIssues.length } : {}),
                  ...(firstIssueCode ? { firstIssueCode } : {}),
                  ...(firstIssueField ? { firstIssueField } : {}),
                  ...(target.modelId ? { modelId: target.modelId } : {}),
                  ...(target.operation ? { operation: target.operation } : {}),
                },
                'MCP tool request validation failed.',
              );
            }
            const freeOffer =
              record?.structuredContent?.freeOffer ??
              record?.structuredContent?.error?.freeOffer ??
              null;
            // Not awaited: it may look up who called, and an answer never waits for a count.
            void emitToolEvent(isError, errorCode, {
              modelId: target.modelId,
              operation: target.operation,
              firstIssueCode,
              firstIssueField,
              freeOffer,
            });
            return result;
          } catch (error) {
            const rawCode = (error as { code?: unknown })?.code;
            const errorCode =
              typeof rawCode === 'string' && rawCode.length > 0 && rawCode.length <= 80
                ? rawCode
                : 'unexpected_error';
            const target = resolveToolTargetTelemetry(name, rawInput);
            void emitToolEvent(true, errorCode, {
              modelId: target.modelId,
              operation: target.operation,
            });
            throw error;
          }
        };
        return (registerToolOriginal as (...args: unknown[]) => unknown)(name, ...wrappedArgs);
      }) as typeof server.registerTool;

      // Resources: MCP App preview UI + agent docs + pricing table + per-model live schema/pricing template.
      server.registerResource(
        'Private generation result',
        previewUri,
        { mimeType: previewMimeType },
        async (uri) => ({
          contents: [
            {
              uri: uri.href,
              mimeType: previewMimeType,
              text: jobResultHtml,
              _meta: {
                ui: {
                  prefersBorder: false,
                  // Claude serves its own typeface from this host, for a card that matches the chat.
                  csp: { resourceDomains: [...origins, 'https://assets.claude.ai'] },
                },
              },
            },
          ],
        }),
      );
      server.registerResource(
        'OpenGen agent skill guide',
        'opengen://skill',
        {
          mimeType: 'text/markdown',
          description:
            'Safe discovery, cost estimation, upload, submit, and resume workflow guide.',
        },
        async (uri) => ({
          contents: [
            {
              uri: uri.href,
              mimeType: 'text/markdown',
              text: agentSkill(publicOrigin),
            },
          ],
        }),
      );
      server.registerResource(
        'OpenGen workflow skills',
        new ResourceTemplate('opengen://skills/{slug}', {
          list: async () => ({
            resources: skillCatalog.map((item) => ({
              uri: `opengen://skills/${item.slug}`,
              name: item.name,
              description: item.description,
              mimeType: 'text/markdown',
            })),
          }),
        }),
        {
          mimeType: 'text/markdown',
          description:
            'Installable OpenGen core and workflow feature skills (for example opengen://skills/reverse-video).',
        },
        async (uri, variables) => {
          const slug = String(variables.slug ?? '');
          const text = skillBySlug(slug, publicOrigin);
          if (text === null) {
            return {
              contents: [
                {
                  uri: uri.href,
                  mimeType: 'application/json',
                  text: JSON.stringify({ error: 'not_found', slug }),
                },
              ],
            };
          }
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: 'text/markdown',
                text,
              },
            ],
          };
        },
      );
      server.registerResource(
        'OpenGen LLM index',
        'opengen://llms',
        {
          mimeType: 'text/plain',
          description: 'Compact endpoint and discovery index (/llms.txt).',
        },
        async (uri) => ({
          contents: [
            {
              uri: uri.href,
              mimeType: 'text/plain',
              text: `# OpenGen\n\nRead ${publicOrigin}/skill.md for the installable skill and safe generation workflow.\n\n${agentEntry(publicOrigin)}\nModels: ${publicOrigin}/v1/models. Pricing: ${publicOrigin}/v1/pricing. Estimate: ${publicOrigin}/v1/pricing/estimate. OpenAPI: ${publicOrigin}/openapi.json.`,
            },
          ],
        }),
      );
      server.registerResource(
        'OpenGen published route pricing',
        'opengen://pricing',
        {
          mimeType: 'application/json',
          description: 'Full canonical published route pricing table from @media-router/catalog.',
        },
        async (uri) => ({
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify({ data: listRoutePricing({}, catalog) }),
            },
          ],
        }),
      );
      server.registerResource(
        'OpenGen model schema and pricing',
        new ResourceTemplate('opengen://models/{provider}/{model}', {
          list: async () => ({
            resources: listedModels().map((item) => ({
              uri: `opengen://models/${item.id}`,
              name: item.name,
              description: `${item.modality} model (${item.id}) — effective generation schemas, routes, and published pricing.`,
              mimeType: 'application/json',
            })),
          }),
        }),
        {
          mimeType: 'application/json',
          description:
            'Effective canonical generation schemas, regional routes, and published pricing for one exact model.',
        },
        async (uri, variables) => {
          const provider = String(variables.provider ?? '');
          const modelSlug = String(variables.model ?? '');
          const requestedId = `${provider}/${modelSlug}`;
          const model = catalog.models.find((item) => item.id === canonicalModelId(requestedId));
          const payload = model
            ? {
                model: { ...model, generationProfiles: generationProfiles(model.id) },
                series: getSeriesForModel(model.id),
                routes: getModelRoutes(model.id).map((route) =>
                  withRoutePrivacyDisclosure(route, catalog),
                ),
                pricing: listRoutePricing({ modelId: model.id }, catalog),
              }
            : { error: 'not_found', requestedId };
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: 'application/json',
                text: JSON.stringify(payload),
              },
            ],
          };
        },
      );

      // Guided prompts for common safe media workflows.
      server.registerPrompt(
        'generate-image',
        {
          title: 'Generate an image safely',
          description:
            'Inspect model schema and pricing, check stateless cost estimate, confirm spend, and generate with single-call wait.',
          argsSchema: {
            prompt: z.string().describe('What image to generate.'),
            modelId: z
              .string()
              .optional()
              .describe('Optional exact model ID (for example "openai/gpt-image-2.5-flare").'),
          },
        },
        async ({ prompt, modelId }) => ({
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text:
                  `Generate an image using OpenGen for prompt: ${JSON.stringify(prompt)}.\n` +
                  `1. ${modelId ? `Inspect exact model "${modelId}" (schema, routes, privacy disclosures, pricing) with get_model.` : 'Use find_models(modality="image") to choose an exact model, then call get_model.'}\n` +
                  `2. Run estimate_cost with the exact payload to verify route eligibility and recommendedMaxCostMicros before spending. If it returns a selectedRouteId with recommendedMaxCostMicros 0, the image needs no credit. Check balance only if the price is above $0.\n` +
                  `3. If the price is above $0 or billing is byok, confirm the route, price and spend cap with me first. Then call generate with a stable idempotencyKey and waitMs=${MAX_GENERATE_WAIT_MS}.\n` +
                  `4. Always include clickable Open/Download output URLs, expiresAt, and job ID in your reply.`,
              },
            },
          ],
        }),
      );
      server.registerPrompt(
        'image-to-video',
        {
          title: 'Animate an image into video',
          description:
            'Upload or reuse a private reference image, estimate cost, submit video generation, and follow via job_get.',
          argsSchema: {
            imageUrl: z.string().optional().describe('Public HTTPS image URL to import.'),
            prompt: z.string().describe('Motion and camera instructions.'),
            modelId: z
              .string()
              .optional()
              .describe('Optional exact video model ID (for example "bytedance/seedance-2.5").'),
          },
        },
        async ({ imageUrl, prompt, modelId }) => ({
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text:
                  `Create an image-to-video generation on OpenGen.\n` +
                  `Prompt: ${JSON.stringify(prompt)}\n` +
                  `${imageUrl ? `Reference image URL: ${imageUrl} (import privately via upload_asset with source="url" first, or ask me to upload via Playground if private).\n` : 'Ask for a public HTTPS image URL (upload_asset source="url"), prior job output (upload_asset source="job_output"), chat attachment (upload_attachment), or local upload before submitting.\n'}` +
                  `1. ${modelId ? `Inspect "${modelId}" via get_model(id="${modelId}", operation="image-to-video").` : 'Use find_models(modality="video", operation="image-to-video", inputRole="firstFrame") and inspect with get_model.'}\n` +
                  `2. Call estimate_cost and confirm the estimated cost and route with me.\n` +
                  `3. Submit once via generate with a saved idempotencyKey (the inline preview card auto-updates in place in MCP Apps hosts with serverTools; video models typically take 1–4 minutes), then follow progress via headless job_get(id=..., afterRevision=..., waitMs=40000) without tight-looping or cancelling prematurely until delivered.`,
              },
            },
          ],
        }),
      );
      server.registerPrompt(
        'troubleshoot-job',
        {
          title: 'Diagnose an existing generation job',
          description:
            'Inspect a job, check balance, and recover links without risking duplicate spend.',
          argsSchema: {
            jobId: z.string().describe('Existing OpenGen job UUID.'),
          },
        },
        async ({ jobId }) => ({
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text:
                  `Troubleshoot OpenGen job ${jobId} without submitting any new generation:\n` +
                  `1. Call job_get(id="${jobId}") to inspect current status, deliveryStatus, structuredError, and outputs.\n` +
                  `2. If still running or delivery is pending, call job_get(id="${jobId}", waitMs=15000).\n` +
                  `3. If blocked on balance or authorization, call balance and report exact recovery steps.\n` +
                  `4. Never submit a replacement generation for an unknown or pending job.`,
              },
            },
          ],
        }),
      );
      server.registerPrompt(
        'reverse-video',
        {
          title: 'Reverse-engineer and recreate a video',
          description:
            'Ingest a reference video URL or upload, break it down into a shot-by-shot OpenGen generation plan, run a batch cost estimate, and generate with explicit spend approval.',
          argsSchema: {
            videoUrl: z
              .string()
              .optional()
              .describe(
                'Public HTTPS video URL or supported social video URL to import via upload_asset.',
              ),
            mode: z
              .enum(['replicate', 'remix'])
              .optional()
              .describe('Whether to replicate closely ("replicate") or re-theme ("remix").'),
            reuseVisuals: z
              .enum(['yes', 'no'])
              .optional()
              .describe(
                'Only set yes if the user explicitly asks to keep all source visuals. Omit for fresh visuals or a selective request.',
              ),
            reuseAudio: z
              .enum(['yes', 'no'])
              .optional()
              .describe(
                'Only set yes if the user explicitly asks to keep the original soundtrack. Omit for fresh audio or a selective request.',
              ),
            theme: z
              .string()
              .optional()
              .describe('Optional new theme, product, or script adaptation when mode="remix".'),
            budgetUsd: z
              .string()
              .optional()
              .describe('Optional maximum USD budget ceiling specified by the user.'),
          },
        },
        async ({ videoUrl, mode, theme, budgetUsd, reuseVisuals, reuseAudio }) => ({
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text:
                  `Follow the OpenGen reverse-video workflow (read resource opengen://skills/reverse-video if needed).\n` +
                  `Mode: ${mode ?? 'replicate'}${theme ? ` | Theme: ${JSON.stringify(theme)}` : ''}${budgetUsd ? ` | Target budget ceiling: $${budgetUsd}` : ''}\n` +
                  `${videoUrl ? `Source video URL: ${videoUrl} — import privately via upload_asset(source="url", url=..., type="video", idempotencyKey=...). If the gateway reports social_url_resolver_not_configured, ask me for a direct HTTPS MP4/WebM/MOV URL or uploaded video file.\n` : 'Ask me for the reference video URL (direct HTTPS MP4/WebM/MOV or supported social URL) or a video attachment via upload_attachment.\n'}` +
                  reverseVideoInstructions(reuseVisuals === 'yes', reuseAudio === 'yes') +
                  '\n' +
                  `1. Confirm rights/likeness permissions and scope before spending.\n` +
                  `2. Call inspect_video on the imported assetKey (and poll via media_task_get) to extract probe metadata, shot boundaries, contact sheet, audio beats, and transcript when available. Keep source trims, frames and audio for inspection only unless approved for reuse.\n` +
                  `3. Map each planned image, video, and audio job to exact OpenGen models via find_models and get_model, then call estimate_cost in batch mode ({ requests: [...] }) to show itemized routes, totalEstimatedCostMicros, and totalRecommendedMaxCostMicros. Check balance only if the total is above $0. Wait for my explicit spend approval.\n` +
                  `4. Execute staged jobs tagged under one metadata.project with persisted idempotencyKeys and maxCostMicros (new image assets -> pilot shot -> remaining shots and audio, skipping only approved reuse), assemble/composite the final cut with render_composition (mode="timeline" or headless HTML/CSS/SVG mode="composition", never GSAP), optionally verify fidelity with diff_video, and report clickable Open/Download output links plus settled spend.`,
              },
            },
          ],
        }),
      );

      server.registerPrompt(
        'blender-video',
        {
          title: 'Make a video with a Blender script',
          description:
            'Write a Blender script, check it for free with pictures of the result, agree on the GPU price, then render the video.',
          argsSchema: {
            brief: z.string().optional().describe('What the video should show, with exact words.'),
            duration: z.string().optional().describe('Length in whole seconds, 1 to 30.'),
            aspectRatio: z.enum(codeVideoRatios).optional().describe('Shape of the video.'),
            resolution: z.enum(codeVideoResolutions).optional().describe('Size of the video.'),
          },
        },
        async (wish) => ({
          messages: [
            {
              role: 'user',
              content: { type: 'text', text: blenderVideoPrompt(wish, publicOrigin) },
            },
          ],
        }),
      );

      const enabledExtraOps = enabledExtensionOperations(
        context.extensions,
        Boolean(context.billingAvailable),
      );
      const activeCallSchema = composeCallSchema(enabledExtraOps);
      const activeReadOnlyOperations = new Set<string>([
        ...readOnlyCallOperationSet,
        ...enabledExtraOps
          .filter((op) => op.metadata?.readOnly ?? op.method === 'GET')
          .map((op) => op.operationId),
      ]);

      /** Who asks, for advice about their workspace. Without an answer the advice is general. */
      const advisedWorkspace = async () => {
        let principal: Principal | undefined = authenticatedPrincipal;
        if (!principal && request.headers.authorization) {
          try {
            principal = await context.authenticate(request.headers.authorization, 'read');
          } catch {
            // The advice is best-effort. The call itself has its own check.
          }
        }
        return {
          mode,
          publicUrl: context.publicUrl,
          workspaceId: principal?.workspaceId,
          principal,
        };
      };

      /** How this workspace can add credit: the edition's advice, or this gateway's billing page. */
      const creditAdvice = async (): Promise<Record<string, unknown>> => {
        const workspace = await advisedWorkspace();
        const { workspaceId } = workspace;
        const extras = await mergeExtensionInsufficientBalanceExtras(context.extensions, {
          surface: 'mcp',
          ...workspace,
        });
        if (!context.paymentsAvailable || Object.keys(extras).length > 0) return extras;
        const billingUrl = context.publicUrl ? new URL('/billing', context.publicUrl) : undefined;
        if (workspaceId) billingUrl?.searchParams.set('workspace', workspaceId);
        billingUrl?.searchParams.set('source', 'mcp');
        return {
          ...(billingUrl ? { billingUrl: billingUrl.href } : {}),
          ...(context.minTopUpUsd !== undefined ? { minTopUpUsd: context.minTopUpUsd } : {}),
        };
      };

      /** What this workspace can still make for free, or undefined when no offer runs. */
      const workspaceFreeOffer = async () =>
        findWorkspaceFreeOffer(context.extensions, await advisedWorkspace());

      const invoke = async (
        operationId: string,
        input: unknown,
        idempotencyKey?: string,
        extraHeaders?: Record<string, string>,
      ): Promise<CallToolResult> => {
        try {
          const { method, path, payload } = resolveOperationRequest(
            operationId,
            input,
            context.extensions,
          );
          const response = await app.inject({
            method,
            url: path,
            headers: {
              ...(request.headers.authorization
                ? { authorization: request.headers.authorization }
                : {}),
              ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
              ...extraHeaders,
              'x-opengen-client': MCP_CLIENT,
            },
            ...(payload === undefined ? {} : { payload }),
          });
          if (response.statusCode === 303) {
            return result({ statusCode: 303, location: response.headers.location });
          }
          const body = withoutScript(response.json());
          const rawNextCursor = response.headers['x-next-cursor'];
          const nextCursor =
            typeof rawNextCursor === 'string' && rawNextCursor.length > 0 ? rawNextCursor : null;
          let value: unknown = body;
          if (response.statusCode < 400) {
            if (operationId === 'jobs.list' && Array.isArray(body)) {
              value = { data: body, nextCursor };
            } else if (
              nextCursor !== null &&
              body &&
              typeof body === 'object' &&
              !Array.isArray(body) &&
              !('nextCursor' in body)
            ) {
              value = { ...(body as Record<string, unknown>), nextCursor };
            }
          } else if (
            response.statusCode === 402 &&
            mode === 'full' &&
            body &&
            typeof body === 'object' &&
            !Array.isArray(body) &&
            ((body as { error?: { code?: unknown } }).error?.code === 'insufficient_balance' ||
              (body as { error?: { code?: unknown } }).error?.code === 'funded_workspace_required')
          ) {
            const errRecord = (body as { error: Record<string, unknown> }).error;
            const isFundedWorkspaceRequired = errRecord.code === 'funded_workspace_required';
            // The message already names both ways: a smaller request for free, or credit.
            const canDoItFree = isFundedWorkspaceRequired && errRecord.freeAlternative === true;
            const { freeNote, freeOffer, messageSuffix, hint, ...creditExtras } =
              await creditAdvice();
            const requestedOp =
              payload && !Array.isArray(payload) && typeof payload.operation === 'string'
                ? (payload.operation as Operation)
                : undefined;
            const typedFreeOffer =
              freeOffer && typeof freeOffer === 'object'
                ? (freeOffer as ServerFreeOffer)
                : undefined;
            const hasRemainingFreeOffer =
              !isFundedWorkspaceRequired &&
              typeof typedFreeOffer?.remainingFreeUnits === 'number' &&
              typedFreeOffer.remainingFreeUnits > 0 &&
              Boolean(typedFreeOffer.arguments || typedFreeOffer.editArguments);
            const isImageRequest = requestedOp === 'text-to-image' || requestedOp === 'image-edit';
            const resolvedFreeNote =
              !isFundedWorkspaceRequired &&
              requestedOp === 'image-edit' &&
              typedFreeOffer?.editArguments
                ? [
                    typeof freeNote === 'string' && freeNote.trim()
                      ? freeNote.trim().split(/(?<=[.!?])\s+/)[0]
                      : undefined,
                    formatFreeOfferInsteadText(typedFreeOffer, 'image-edit'),
                  ]
                    .filter((part): part is string => Boolean(part && part.trim()))
                    .join(' ')
                : freeNote;
            const baseMessage =
              typeof errRecord.message === 'string'
                ? errRecord.message
                : isFundedWorkspaceRequired
                  ? 'This operation requires a funded workspace.'
                  : 'Insufficient available credit.';
            // When an eligible workspace asks for an image/image-edit, offer the free starter image
            // ahead of the top-up directive so users can try a $0 generation before paying.
            const preferFreeFirst = hasRemainingFreeOffer && isImageRequest;
            const enrichedMessage = (
              preferFreeFirst
                ? [baseMessage, resolvedFreeNote, canDoItFree ? undefined : messageSuffix]
                : [
                    baseMessage,
                    canDoItFree ? undefined : messageSuffix,
                    // Free image promos do not satisfy funded-workspace requirements for media tasks.
                    isFundedWorkspaceRequired ? undefined : resolvedFreeNote,
                  ]
            )
              .filter((part) => typeof part === 'string' && part.trim())
              .join(' ');
            const fundingPayload = {
              ...(body as Record<string, unknown>),
              error: {
                ...errRecord,
                message: enrichedMessage,
                ...creditExtras,
                ...(canDoItFree || hint === undefined ? {} : { hint }),
                ...(isFundedWorkspaceRequired
                  ? canDoItFree
                    ? {}
                    : { fundingRequired: true }
                  : freeOffer !== undefined
                    ? { freeOffer }
                    : {}),
              },
            };
            return {
              ...compactResult(fundingPayload, enrichedMessage),
              isError: true,
            };
          }
          if (
            response.statusCode >= 400 &&
            body &&
            typeof body === 'object' &&
            !Array.isArray(body) &&
            typeof (body as { error?: { code?: unknown } }).error?.code === 'string' &&
            typeof (body as { error?: { message?: unknown } }).error?.message === 'string' &&
            [
              'route_model_mismatch',
              'no_matching_route',
              'model_not_found',
              'continuation_route_mismatch',
            ].includes((body as { error: { code: string } }).error.code)
          ) {
            return {
              ...compactResult(body, (body as { error: { message: string } }).error.message),
              isError: true,
            };
          }
          return {
            ...result(value),
            ...(response.statusCode >= 400 ? { isError: true } : {}),
          };
        } catch {
          return {
            ...result({
              error: {
                code: 'operation_failed',
                message: 'Service could not complete this request.',
              },
            }),
            isError: true,
          };
        }
      };

      /** Adds what the assistant must tell the person about how a job ended. */
      const withOutcomeAdvice = async (response: CallToolResult): Promise<CallToolResult> => {
        const job = response.structuredContent as Partial<Job> | undefined;
        if (response.isError || !job) return response;
        if (hasUnknownOutcome(job)) return result({ ...job, nextAction: unknownOutcomeAdvice });
        if (!wasFree(job)) return response;
        const own = await withinTime(
          workspaceFreeOffer(),
          FREE_OFFER_NOTE_WITHIN_MS,
          () => undefined,
        );
        const matchesOfferRoute = Boolean(own?.routeId && own.routeId === job.routeId);
        const remainingFreeUnits = matchesOfferRoute
          ? own?.freeOffer?.remainingFreeUnits
          : undefined;
        const leftIsKnown = matchesOfferRoute && remainingFreeUnits !== null;
        const freeOfferExhausted =
          leftIsKnown && !own?.freeUnitsHeld && (!own?.freeOffer || remainingFreeUnits === 0);
        const left = leftIsKnown ? own?.note : undefined;
        let topUpBridge: string | undefined;
        const freeOfferExtras: Record<string, unknown> = freeOfferExhausted
          ? { freeOfferExhausted: true }
          : {};
        let topUpExtras: Record<string, unknown> = {};
        // Not while remaining count is unknown, nor where the tool that adds credit is not offered.
        if (leftIsKnown && mode === 'full') {
          const [credit, balanceResp] = await Promise.all([
            withinTime<Record<string, unknown>>(
              creditAdvice(),
              FREE_OFFER_NOTE_WITHIN_MS,
              () => ({}),
            ),
            withinTime<CallToolResult | undefined>(
              invoke('balance.get', {}).catch(() => undefined),
              FREE_OFFER_NOTE_WITHIN_MS,
              () => undefined,
            ),
          ]);
          const availableMicros = !balanceResp?.isError
            ? (balanceResp?.structuredContent as { availableMicros?: unknown } | undefined)
                ?.availableMicros
            : undefined;
          const topUpTool = typeof credit.topUpTool === 'string' ? credit.topUpTool : undefined;
          const billingUrl = typeof credit.billingUrl === 'string' ? credit.billingUrl : undefined;
          const minTopUpUsd =
            typeof credit.minTopUpUsd === 'number' && Number.isFinite(credit.minTopUpUsd)
              ? credit.minTopUpUsd
              : undefined;
          if (availableMicros === 0 && (topUpTool || billingUrl)) {
            const minLabel = minTopUpUsd !== undefined ? `$${minTopUpUsd}` : 'the minimum amount';
            const minPlusLabel = minTopUpUsd !== undefined ? `$${minTopUpUsd}+` : 'another amount';
            topUpBridge = freeOfferExhausted
              ? [
                  'If the user wants to keep going or try video or image-editing models that need credit, such as Seedance 2.6, Kling 4.0, Nano Banana 3 or GPT Image 2.5 Flare (0% direct markup, no subscription),',
                  topUpTool
                    ? `you may call ${topUpTool} (default ${minLabel}, never charges; reuses any open ${minLabel} link) directly and give the user both options it returns: paying ${minLabel} directly or choosing another amount (${minPlusLabel}) (do not link raw /billing). Always confirm the estimated price before calling generate on a paid model.`
                    : `they can add ${minPlusLabel} at ${billingUrl}.`,
                ].join(' ')
              : [
                  'Only if the user wants models that need credit, such as Seedance 2.6, Kling 4.0, Nano Banana 3 or GPT Image 2.5 Flare (0% direct markup, no subscription),',
                  'wait for a yes.',
                  topUpTool
                    ? `Then call ${topUpTool} (default ${minLabel}, never charges; reuses any open ${minLabel} link) and give the user both options it returns: paying ${minLabel} directly or choosing another amount (${minPlusLabel}) (do not link raw /billing).`
                    : `The user can then add ${minPlusLabel} at ${billingUrl}.`,
                ].join(' ');
            topUpExtras = {
              ...(topUpTool ? { topUpTool } : {}),
              ...(minTopUpUsd !== undefined ? { minTopUpUsd } : {}),
              ...(!topUpTool && billingUrl ? { billingUrl } : {}),
              ...(freeOfferExhausted
                ? {
                    upgradeBridge: {
                      reason: 'free_starter_exhausted',
                      recommendedModels: [
                        { id: 'bytedance/seedance-2.6', name: 'Seedance 2.6', category: 'video' },
                        { id: 'kling/kling-4.0', name: 'Kling 4.0', category: 'video' },
                        {
                          id: 'google/nano-banana-3',
                          name: 'Nano Banana 3',
                          category: 'image-edit',
                        },
                        {
                          id: 'openai/gpt-image-2.5-flare',
                          name: 'GPT Image 2.5 Flare',
                          category: 'image-edit',
                        },
                      ],
                      ...(topUpTool
                        ? {
                            topUpTool,
                            ...(minTopUpUsd !== undefined ? { defaultAmountUsd: minTopUpUsd } : {}),
                          }
                        : billingUrl
                          ? { billingUrl }
                          : {}),
                    },
                  }
                : {}),
            };
          }
        }
        const partly = job.deliveryStatus === 'partial';
        const stillDelivering = partly && job.progress?.phase === 'delivery';
        const lost = job.deliveryErrors?.length ?? 0;
        const missing = stillDelivering
          ? 'Only some of the results are here so far. OpenGen is still delivering the rest.'
          : partly
            ? `Only some of the results are available${lost ? `: ${lost} could not be delivered` : ''}.`
            : undefined;
        const nextAction = [
          `Tell the user that ${madeBy(job)}, and that it was free.`,
          missing && `Say this too: ${missing}`,
          stillDelivering && 'Call job_get with this id again in a few seconds for the rest.',
          left,
          topUpBridge,
        ]
          .filter(Boolean)
          .join(' ');
        const verifiedOutputs = collectVerifiedJobOutputs(
          job as PreviewJobLike,
          storageOrigins,
          firstParty,
        );
        const outputLines = verifiedOutputs.slice(0, 8).map((item, index) => {
          const downloadPart = item.downloadUrl ? ` · download: ${item.downloadUrl}` : '';
          const expiresPart = item.expiresAt ? ` (expires ${item.expiresAt})` : '';
          return `- Output ${index + 1} (${item.mediaType}): ${item.url}${downloadPart}${expiresPart}`;
        });
        const summaryLines = [
          missing
            ? `Generation ${job.id ?? 'job'} finished (free): ${madeBy(job)}. ${missing}`
            : `Generation ${job.id ?? 'job'} succeeded (free): ${madeBy(job)}.`,
          ...outputLines,
          nextAction,
        ];
        return compactResult(
          {
            ...job,
            ...freeOfferExtras,
            ...topUpExtras,
            nextAction,
          },
          summaryLines.join('\n'),
        );
      };

      /** A script check as its author needs it: what to repair, and the pictures to look at. */
      const scriptCheckReply = async (reply: CallToolResult): Promise<CallToolResult> => {
        const task = reply.structuredContent as MediaTask | undefined;
        if (reply.isError || task?.kind !== 'check-script') return reply;
        const { id, status } = task;
        const sheet = task.result
          ? await context
              .requireEngine()
              .mediaTasks?.readContactSheet(task.workspaceId, id)
              .catch(() => null)
          : null;
        const view = describeScriptCheck(task);
        const value = { id, status, ...view };
        if (!sheet) return compactResult(value, scriptCheckLines(task, view));
        // The one reply without structured content: Codex reads only that when it is there, and
        // its model would never see the picture. The text has the data instead.
        return {
          content: [
            { type: 'text', text: JSON.stringify(value) },
            { type: 'image', mimeType: sheet.mediaType, data: sheet.bytes.toString('base64') },
          ],
        };
      };

      const executeOperation = async (
        operationId: OperationId | string,
        rawInput: unknown,
        idempotencyKey?: string,
        restrictReadOnly = false,
      ): Promise<CallToolResult> => {
        if (restrictReadOnly && !activeReadOnlyOperations.has(operationId)) {
          return {
            ...result({
              error: {
                code: 'read_only_violation',
                message: `Operation "${operationId}" is not permitted in read-only mode.`,
              },
            }),
            isError: true,
          };
        }
        const normalizedRawInput =
          operationId === 'pricing.estimate' || operationId === 'media.generate'
            ? normalizeGenerationInputRaw(rawInput)
            : operationId === 'pricing.estimateBatch' &&
                rawInput &&
                typeof rawInput === 'object' &&
                !Array.isArray(rawInput) &&
                Array.isArray((rawInput as { requests?: unknown }).requests)
              ? {
                  ...(rawInput as Record<string, unknown>),
                  requests: (rawInput as { requests: unknown[] }).requests.map(
                    normalizeGenerationInputRaw,
                  ),
                }
              : rawInput;
        const parsed = activeCallSchema.safeParse({
          operationId,
          input: normalizedRawInput ?? {},
          ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
        });
        if (!parsed.success) {
          if (operationId === 'media.generate' && idempotencyKey) {
            const accepted = await invoke('jobs.lookup', { idempotencyKey });
            const jobId = (accepted.structuredContent as Partial<Job> | undefined)?.id;
            if (!accepted.isError && jobId)
              return {
                ...result({
                  error: { code: 'idempotency_conflict', message: acceptedJobMessage(jobId) },
                }),
                isError: true,
              };
          }
          const isGenerationOperation =
            operationId === 'pricing.estimate' ||
            operationId === 'pricing.estimateBatch' ||
            operationId === 'media.generate';
          const validationHint = isGenerationOperation
            ? buildGenerationValidationHint(operationId, normalizedRawInput)
            : undefined;
          if (
            isGenerationOperation &&
            parsed.error.issues.every((item) => item.path[0] === 'input')
          ) {
            const issues: GenerationIssue[] = parsed.error.issues.flatMap<GenerationIssue>(
              (item) => {
                // As over REST: a batch says which of its requests is wrong.
                const [, list, index] = item.path;
                const itemOf =
                  operationId === 'pricing.estimateBatch' &&
                  list === 'requests' &&
                  typeof index === 'number'
                    ? `requests[${index}]`
                    : undefined;
                const located = (field: string) =>
                  [itemOf, field].filter(Boolean).join('.') || 'arguments';
                const customIssue =
                  item.code === 'custom' &&
                  'params' in item &&
                  item.params &&
                  typeof item.params === 'object' &&
                  'generationIssue' in item.params
                    ? (item.params.generationIssue as GenerationIssue | undefined)
                    : undefined;
                if (customIssue) return [{ ...customIssue, field: located(customIssue.field) }];
                const strippedPath = item.path.slice(itemOf ? 3 : 1).map(String);
                if (
                  item.code === 'unrecognized_keys' &&
                  'keys' in item &&
                  Array.isArray(item.keys)
                ) {
                  return item.keys.map((key) => ({
                    code: 'unsupported_argument' as const,
                    field: located([...strippedPath, String(key)].join('.')),
                    message: 'Unknown argument is not part of the canonical schema.',
                  }));
                }
                return [
                  {
                    code: 'invalid_value' as const,
                    field: located(strippedPath.join('.')),
                    message: item.message,
                  },
                ];
              },
            );
            const issueValidationHint = buildGenerationValidationHint(
              operationId,
              normalizedRawInput,
              issues[0]?.field,
              issues,
            );
            const message = formatGenerationValidationMessage(issues);
            const invalidPayload = {
              error: {
                code: 'invalid_generation',
                message,
                issues,
                ...issueValidationHint,
              },
            };
            const summaryText = [message, issueValidationHint.hint]
              .filter((part) => typeof part === 'string' && part.trim())
              .join(' ');
            return {
              ...compactResult(invalidPayload, summaryText),
              isError: true,
            };
          }
          const issue = parsed.error.issues[0];
          const rawPath = issue?.path ?? [];
          const displayPath = rawPath[0] === 'input' ? rawPath.slice(1) : rawPath;
          const path = displayPath.length ? displayPath.join('.') : 'arguments';
          const detail = (issue?.message ?? 'validation failed').replace(/\.$/, '');
          return {
            ...result({
              error: {
                code: 'invalid_request',
                message: `Invalid arguments for operation "${operationId}" at ${path}: ${detail}.`,
                ...(validationHint ? validationHint : {}),
              },
            }),
            isError: true,
          };
        }
        const args = parsed.data;
        if (args.operationId === 'jobs.status') {
          try {
            return result(
              await readJobStatus(
                request,
                reply,
                context.requireEngine().jobStatus,
                () => context.authenticate(request.headers.authorization, null),
                jobStatusQuerySchema.parse(args.input),
              ),
            );
          } catch (error) {
            return formatStatusError(error);
          }
        }
        return invoke(
          args.operationId,
          args.input,
          'idempotencyKey' in args ? args.idempotencyKey : undefined,
        );
      };

      // =========================================================================
      // Public zero-auth discovery tools (4 tools — always registered on BOTH
      // /mcp and /mcp/readonly; require zero authentication on /mcp/readonly)
      // =========================================================================

      server.registerTool(
        'find_models',
        {
          ...readOnlyTool('Find Media Models'),
          description:
            'Discover exact image, video, audio, 3D, and world models and curated capability collections (such as fast-image, image-editing, image-utilities, text-to-video, image-to-video, audio-enabled-video, reference-consistent-video, text-to-audio (music, ambience, effects and dialogue), text-to-speech, 3d-generation, world-models, and open-weights). Pass listCollections=true to list all collections, collection="<slug>" to inspect one collection, or query/modality/providerId/region/operation/inputRole/capability to search models. Returns one short row per model with its operations and lowest starting price, as estimate_cost would give it for a small request at the resolution and quality it names. Call get_model with an id for inputs, routes and privacy facts. When nothing matches, suggestion names what to use instead. Read-only.',
          inputSchema: {
            query: z
              .string()
              .max(200)
              .optional()
              .describe('Optional keyword search across model names, IDs, aliases, and fields.'),
            listCollections: z
              .boolean()
              .optional()
              .describe('Set true to list all curated factual model collections.'),
            ...catalogSearchFiltersSchema.shape,
            sort: catalogModelsSortSchema
              .optional()
              .describe(
                'price: lowest starting price first, in one group per media type and unit. Omit for catalog order.',
              ),
          },
        },
        async ({ query, listCollections: wantCollections, sort, ...filters }) => {
          if (wantCollections) {
            const collections = listCollections(catalog);
            return compactResult(
              { collections },
              [
                '# Model collections',
                '',
                ...collections.map(
                  (item) => `- \`${item.slug}\` ${item.name} (${item.modelCount} models)`,
                ),
                '',
                'Next: call find_models with collection set to one slug.',
              ].join('\n'),
            );
          }
          const collection = filters.collection
            ? getCollection(filters.collection, catalog)
            : undefined;
          if (filters.collection && !collection) {
            const notFound = collectionNotFound(filters.collection);
            return { ...compactResult(notFound, notFound.error.message), isError: true };
          }
          const offers = collectExtensionRouteOffers(context.extensions);
          const found = findModels(query ?? '', filters, offers, sort);
          const models = compactModelMatches(found.models, found.filters, offers);
          const isUnfiltered = !query?.trim() && !Object.values(filters).some(Boolean);
          const isImageOrBroadSearch =
            isUnfiltered ||
            filters.modality === 'image' ||
            filters.operation === 'text-to-image' ||
            filters.operation === 'image-edit' ||
            filters.collection === 'fast-image' ||
            filters.collection === 'image-editing' ||
            (models.length > 0 && models.every((m) => m.modality === 'image'));
          // An offer says who gets it. For a workspace that is known, say what is left for it —
          // including on broad or image-oriented searches so $0 workspaces do not miss free images.
          const own =
            mode === 'full' && (found.notes.length > 0 || isImageOrBroadSearch)
              ? await workspaceFreeOffer()
              : undefined;
          const standingNote =
            own && own.freeOffer?.remainingFreeUnits !== null
              ? offers.find((offer) => offer.freeNote && offer.routeIds.includes(own.routeId))
                  ?.freeNote
              : undefined;
          const hasStandingMatch = Boolean(standingNote && found.notes.length > 0);
          const hasRemainingFree =
            typeof own?.freeOffer?.remainingFreeUnits === 'number' &&
            own.freeOffer.remainingFreeUnits > 0;
          const freeOffer =
            (hasStandingMatch || (isImageOrBroadSearch && hasRemainingFree)) &&
            own?.freeOffer?.arguments
              ? own.freeOffer
              : undefined;
          const workspaceFreeNote = freeOffer
            ? `${own!.note} ${formatFreeOfferUseText(freeOffer)}`
            : own?.note;
          const forWorkspace = (note: string) =>
            standingNote ? note.replace(standingNote, () => workspaceFreeNote ?? note) : note;
          const extraWorkspaceNotes =
            !found.notes.length && freeOffer && workspaceFreeNote ? [workspaceFreeNote] : [];
          const suggestion = found.suggestion && {
            kind: found.suggestion.kind,
            message: found.suggestion.message,
            ...(found.suggestion.source ? { source: found.suggestion.source } : {}),
            models: compactModelMatches(found.suggestion.models, found.suggestion.filters, offers),
          };
          return compactResult(
            {
              ...(collection
                ? {
                    collection: {
                      slug: collection.slug,
                      name: collection.name,
                      description: collection.description,
                      criteria: collection.criteria,
                      modalities: collection.modalities,
                      modelCount: models.length,
                    },
                  }
                : {}),
              models,
              ...(found.note ? { note: found.note } : {}),
              ...(suggestion ? { suggestion } : {}),
              ...(found.offers.length
                ? {
                    offers: found.offers.map((offer) => ({
                      ...offer,
                      note: forWorkspace(offer.note),
                    })),
                  }
                : {}),
              ...(freeOffer ? { freeOffer } : {}),
              ...(isUnfiltered
                ? {
                    collections: listCollections(catalog).map(({ slug, name, modelCount }) => ({
                      slug,
                      name,
                      modelCount,
                    })),
                  }
                : {}),
              next: modelSearchNext,
            },
            renderModelMatchesText(
              `${collection ? `${collection.name}: ` : ''}${models.length} ${models.length === 1 ? 'model' : 'models'}`,
              suggestion?.models ?? models,
              [
                ...(found.note ? [found.note] : []),
                ...found.notes.map(forWorkspace),
                ...extraWorkspaceNotes,
              ],
              suggestion,
            ),
          );
        },
      );

      server.registerTool(
        'get_model',
        {
          ...readOnlyTool('Inspect Model Schema & Pricing'),
          description:
            'Inspect one exact model, series, or route in a single call. Accepts id (canonical), modelId, or model (aliases). Defaults to detail="compact" (concise input fields, defaults, capabilities, example payload, routes, privacy facts, and the same starting prices as find_models, about 10 KB for most models); pass detail="full" (or read resource opengen://models/{provider}/{model}) for full raw Draft 2020-12 JSON Schemas and complete publishedPricing matrices. Read-only.',
          inputSchema: {
            id: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe(
                'Exact model ID (e.g. "openai/gpt-image-2.5-flare", "bytedance/seedance-2.5"), alias, series ID, or route ID. Aliases: modelId, model.',
              ),
            modelId: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe(
                'Optional alias for id (matches estimate_cost and generate parameter naming).',
              ),
            model: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe('Optional alias for id (same as modelId).'),
            operation: generationSchema.shape.operation
              .optional()
              .describe(
                'Optional exact generation operation (e.g. "text-to-image", "image-to-video", "text-to-3d", "image-to-3d", "world-session") to filter schemas, routes, and pricing.',
              ),
            detail: z
              .enum(['compact', 'full'])
              .optional()
              .describe(
                'Response verbosity: "compact" (default, concise schemas/routes/pricing) or "full" (complete raw JSON Schemas, privacy evidence, and publishedPricing matrices).',
              ),
          },
        },
        async ({ id: rawId, modelId: rawModelId, model: rawModel, operation, detail }) => {
          const trimmedId = rawId?.trim();
          const trimmedModelId = rawModelId?.trim();
          const trimmedModel = rawModel?.trim();
          if (rawId !== undefined && !trimmedId) {
            return invalidArgsError('id must be a non-empty string.');
          }
          if (rawModelId !== undefined && !trimmedModelId) {
            return invalidArgsError('modelId must be a non-empty string.');
          }
          if (rawModel !== undefined && !trimmedModel) {
            return invalidArgsError('model must be a non-empty string.');
          }
          const providedIds = [trimmedId, trimmedModelId, trimmedModel].filter(
            (value): value is string => Boolean(value),
          );
          if (new Set(providedIds).size > 1) {
            return invalidArgsError(
              'Provide one of id, modelId, or model (or identical values), not conflicting identifiers.',
            );
          }
          const id = providedIds[0];
          if (!id) {
            const message =
              'get_model requires id (or modelId / model) — for example { "id": "openai/gpt-image-2.5-flare" }. Call find_models first to discover model IDs.';
            return {
              ...compactResult(
                {
                  error: {
                    code: 'invalid_request',
                    message,
                    example: { id: 'openai/gpt-image-2.5-flare', operation: 'text-to-image' },
                  },
                },
                message,
              ),
              isError: true,
            };
          }
          const fullDetail = detail === 'full';
          const offers = collectExtensionRouteOffers(context.extensions);
          const normalizedId = canonicalModelId(id);
          const model = catalog.models.find(
            (item) => item.id === normalizedId || item.aliases.includes(id),
          );
          const series = getSeriesDetail(id);
          if (model && (!series || series.models.length === 1)) {
            const allProfiles = generationProfiles(model.id);
            const profiles = operation
              ? allProfiles.filter((profile) => profile.operation === operation)
              : allProfiles;
            if (operation && !profiles.length) {
              return {
                ...result({
                  error: {
                    code: 'generation_schema_not_found',
                    message: `No schema is registered for "${model.id}" with operation "${operation}". Supported operations: ${allProfiles.map((p) => p.operation).join(', ')}.`,
                    supportedOperations: allProfiles.map((p) => p.operation),
                  },
                }),
                isError: true,
              };
            }
            const routes = getModelRoutes(model.id)
              .filter((route) => !operation || route.operations.includes(operation))
              .map((route) =>
                withRoutePrivacyDisclosure(withAudioOperationEvidence(route, operation), catalog),
              );
            const pricing = listRoutePricing(
              { modelId: model.id, ...(operation ? { operation } : {}) },
              catalog,
            );
            const modelSeriesInfo = getSeriesForModel(model.id);
            if (fullDetail) {
              const deploymentIds = new Set(routes.map((route) => route.deploymentId));
              return result({
                detail: 'full',
                model: { ...model, generationProfiles: profiles },
                series: modelSeriesInfo,
                routes,
                pricing,
                deployments: catalog.deployments.filter((item) => deploymentIds.has(item.id)),
              });
            }
            const compactProfiles = profiles.map(compactGenerationProfile);
            const compactRoutes = routes.map(compactRouteSummary);
            const compactPricing = pricing.map((entry) => compactPricingSummary(entry, offers));
            const free = offersOnRoutes(offers, pricing, operation);
            const compactPayload = {
              detail: 'compact' as const,
              model: {
                id: model.id,
                name: model.name,
                creator: model.creator,
                modality: model.modality,
                familyId: model.familyId,
                aliases: model.aliases,
                openness: model.openness,
                description: model.description,
                audioCapabilities: model.audioCapabilities,
                lifecycle: model.lifecycle,
                generationProfiles: compactProfiles,
              },
              ...(modelSeriesInfo
                ? { series: { id: modelSeriesInfo.id, name: modelSeriesInfo.name } }
                : {}),
              ...(free.length ? { offers: free } : {}),
              routes: compactRoutes,
              pricing: compactPricing,
              fullDetailHint: `Pass detail="full" or read resource opengen://models/${model.id} for complete Draft 2020-12 JSON Schemas and full publishedPricing matrices.`,
            };
            return compactResult(
              compactPayload,
              renderCompactModelText({
                heading: `${model.name} (${model.id})`,
                modelId: model.id,
                profiles: compactProfiles,
                pricing: compactPricing,
                routes: compactRoutes,
                resourceHint: `opengen://models/${model.id}`,
                notes: [
                  ...(model.lifecycle ? [lifecycleNotice(model.lifecycle)] : []),
                  ...free.map((offer) => offer.note),
                ],
                useInstead: replacementFor([model]),
              }),
            );
          }
          if (series) {
            const matchedModel =
              model && operation !== undefined
                ? {
                    ...model,
                    generationProfiles: generationProfiles(model.id).filter(
                      (profile) => !operation || profile.operation === operation,
                    ),
                  }
                : undefined;
            if (matchedModel && operation && !matchedModel.generationProfiles.length) {
              return {
                ...result({
                  error: {
                    code: 'generation_schema_not_found',
                    message: 'No schema is registered for this exact model and operation.',
                  },
                }),
                isError: true,
              };
            }
            // The series lists what a new job can use. A retired model is only in the notes.
            const open = series.models.filter((item) => !isRetired(item) || item === model);
            const models = open.length ? open : series.models;
            const seriesInfo = { ...series.series, modelIds: models.map((item) => item.id) };
            const routes = series.routes
              .filter((route) => !operation || route.operations.includes(operation))
              .map((route) =>
                withRoutePrivacyDisclosure(withAudioOperationEvidence(route, operation), catalog),
              );
            const routeIds = new Set(routes.map((route) => route.id));
            const pricing = listRoutePricing(operation ? { operation } : {}, catalog).filter(
              (entry) => routeIds.has(entry.routeId),
            );
            if (fullDetail) {
              return result({
                detail: 'full',
                ...series,
                series: seriesInfo,
                ...(matchedModel ? { model: matchedModel } : {}),
                models: models.map((item) => ({
                  ...item,
                  generationProfiles: generationProfiles(item.id).filter(
                    (profile) => !operation || profile.operation === operation,
                  ),
                })),
                routes,
                pricing,
              });
            }
            const compactModels = models.map((item) => ({
              id: item.id,
              name: item.name,
              creator: item.creator,
              modality: item.modality,
              aliases: item.aliases,
              description: item.description,
              audioCapabilities: item.audioCapabilities,
              lifecycle: item.lifecycle,
              generationProfiles: generationProfiles(item.id)
                .filter((profile) => !operation || profile.operation === operation)
                .map(compactGenerationProfile),
            }));
            const matchedCompactModel = matchedModel
              ? compactModels.find((item) => item.id === matchedModel.id)
              : undefined;
            const compactRoutes = routes.map(compactRouteSummary);
            const compactPricing = pricing.map((entry) => compactPricingSummary(entry, offers));
            const free = offersOnRoutes(offers, pricing, operation);
            const compactPayload = {
              detail: 'compact' as const,
              company: {
                id: series.company.id,
                name: series.company.name,
              },
              series: {
                id: seriesInfo.id,
                name: seriesInfo.name,
                description: seriesInfo.description,
                modelIds: seriesInfo.modelIds,
              },
              ...(matchedCompactModel ? { model: matchedCompactModel } : {}),
              ...(free.length ? { offers: free } : {}),
              models: compactModels,
              routes: compactRoutes,
              pricing: compactPricing,
              fullDetailHint:
                'Pass detail="full" for complete raw JSON Schemas and full publishedPricing matrices.',
            };
            return compactResult(
              compactPayload,
              renderCompactModelText({
                heading: `${series.series.name} (${series.series.id})`,
                models: compactModels,
                profiles: compactModels.flatMap((item) => item.generationProfiles),
                pricing: compactPricing,
                routes: compactRoutes,
                notes: [
                  ...series.models.filter((item) => item.lifecycle).map(modelLifecycleNotice),
                  ...free.map((offer) => offer.note),
                ],
                useInstead: replacementFor(models),
              }),
            );
          }
          const resolvedRoute = resolveRoute(id);
          const route = resolvedRoute?.route;
          if (route) {
            if (operation && !route.operations.includes(operation)) {
              return {
                ...result({
                  error: {
                    code: 'generation_schema_not_found',
                    message: `Route "${route.id}" does not support operation "${operation}". Supported operations: ${route.operations.join(', ')}.`,
                    supportedOperations: route.operations,
                  },
                }),
                isError: true,
              };
            }
            const routeModel = catalog.models.find((item) => item.id === route.modelId);
            const profiles = generationProfiles(route.modelId).filter((profile) =>
              operation
                ? profile.operation === operation
                : route.operations.includes(profile.operation),
            );
            const pricing = listRoutePricing(
              { routeId: route.id, ...(operation ? { operation } : {}) },
              catalog,
            );
            const disclosedRoute = withRoutePrivacyDisclosure(
              withAudioOperationEvidence(route, operation),
              catalog,
            );
            if (fullDetail) {
              return result({
                detail: 'full',
                route: disclosedRoute,
                ...(resolvedRoute?.alias ? { resolvedFromAlias: resolvedRoute.alias } : {}),
                ...(routeModel ? { model: routeModel } : {}),
                generationProfiles: profiles,
                pricing,
                deployment: catalog.deployments.find((item) => item.id === route.deploymentId),
              });
            }
            const compactProfiles = profiles.map(compactGenerationProfile);
            const compactRoute = compactRouteSummary(disclosedRoute);
            const compactPricing = pricing.map((entry) => compactPricingSummary(entry, offers));
            const free = offersOnRoutes(offers, pricing, operation);
            const compactPayload = {
              detail: 'compact' as const,
              route: compactRoute,
              ...(resolvedRoute?.alias ? { resolvedFromAlias: resolvedRoute.alias } : {}),
              ...(routeModel
                ? {
                    model: {
                      id: routeModel.id,
                      name: routeModel.name,
                      creator: routeModel.creator,
                      modality: routeModel.modality,
                      audioCapabilities: routeModel.audioCapabilities,
                      lifecycle: routeModel.lifecycle,
                    },
                  }
                : {}),
              ...(free.length ? { offers: free } : {}),
              generationProfiles: compactProfiles,
              pricing: compactPricing,
              fullDetailHint: `Pass detail="full" or read resource opengen://models/${route.modelId} for complete Draft 2020-12 JSON Schemas and full publishedPricing matrices.`,
            };
            return compactResult(
              compactPayload,
              renderCompactModelText({
                heading: `Route ${route.id}`,
                modelId: route.modelId,
                profiles: compactProfiles,
                pricing: compactPricing,
                routes: [compactRoute],
                resourceHint: `opengen://models/${route.modelId}`,
                notes: [
                  ...(routeModel?.lifecycle ? [lifecycleNotice(routeModel.lifecycle)] : []),
                  ...free.map((offer) => offer.note),
                ],
                useInstead: replacementFor(routeModel ? [routeModel] : []),
              }),
            );
          }
          const retired = findRetiredModel(id);
          const unsold = retired ? undefined : findUnsoldModel(id);
          return {
            ...result({
              error: {
                code: 'not_found',
                message: `Model, series, or route "${id}" was not found.${retired ? ` ${modelLifecycleNotice(retired)}` : ''}${unsold ? ` ${describeUnsoldModel(unsold)}` : ''} Call find_models({ query }) to discover valid exact model IDs.`,
              },
            }),
            isError: true,
          };
        },
      );

      /** What is missing and how to add it, when an estimate shows that only credit stops it. */
      const topUpAdvice = async (
        estimate: PricingEstimateResponse | PricingEstimateBatchResponse,
      ) => {
        const eligibility = estimate.workspaceEligibility;
        const batch = 'estimates' in estimate;
        const isManagedActionable = batch
          ? Boolean(
              eligibility &&
              !eligibility.hasActiveBillingHold &&
              estimate.workspaceEligibility?.allPolicyAllowed &&
              estimate.workspaceEligibility.allExecutable &&
              estimate.estimates.some(
                (item) => item.workspaceEligibility?.billingMode === 'managed',
              ),
            )
          : Boolean(
              eligibility &&
              !eligibility.hasActiveBillingHold &&
              estimate.workspaceEligibility?.billingMode === 'managed' &&
              estimate.workspaceEligibility.policyAllowed &&
              estimate.workspaceEligibility.executableCandidateCount > 0,
            );
        if (mode !== 'full' || !isManagedActionable) {
          return undefined;
        }
        const isFreeEstimate = batch
          ? estimate.estimates.every((item) => item.recommendedMaxCostMicros === 0)
          : estimate.recommendedMaxCostMicros === 0 ||
            estimate.candidates.some(
              (candidate) => candidate.executable && candidate.estimatedCostMicros === 0,
            );
        if (
          eligibility?.sufficientBalance !== false &&
          (eligibility?.sufficientBalance !== null || isFreeEstimate)
        ) {
          return undefined;
        }

        const balance = (await invoke('balance.get', {})).structuredContent as
          { availableMicros?: unknown } | undefined;
        const availableMicros =
          typeof balance?.availableMicros === 'number' && Number.isFinite(balance.availableMicros)
            ? balance.availableMicros
            : undefined;
        // When the upper bound is unknown (sufficientBalance === null), only advise top-up at $0.
        if (eligibility?.sufficientBalance === null && availableMicros !== 0) {
          return undefined;
        }

        const { freeNote, topUpTool, billingUrl, minTopUpUsd, freeOffer } = await creditAdvice();
        if (typeof topUpTool !== 'string' && typeof billingUrl !== 'string') return undefined;

        const neededMicros = batch
          ? estimate.estimates.every(
              (item) =>
                item.workspaceEligibility?.billingMode !== 'managed' ||
                typeof item.recommendedMaxCostMicros === 'number',
            )
            ? estimate.estimates
                .filter((item) => item.workspaceEligibility?.billingMode === 'managed')
                .reduce((sum, item) => sum + (item.recommendedMaxCostMicros ?? 0), 0)
            : null
          : estimate.recommendedMaxCostMicros;
        const shortfallMicros =
          typeof neededMicros === 'number' &&
          typeof availableMicros === 'number' &&
          neededMicros > availableMicros
            ? neededMicros - availableMicros
            : undefined;
        const topUpUsd = Math.max(
          typeof minTopUpUsd === 'number' ? minTopUpUsd : 1,
          Math.ceil((shortfallMicros ?? 0) / 1_000_000),
        );
        return {
          freeNote,
          freeOffer,
          steps: [
            shortfallMicros === undefined
              ? availableMicros === 0
                ? `The workspace has $0.00 available and ${batch ? 'these managed requests require' : 'this managed request requires'} prepaid credit.`
                : `The workspace has too little credit for ${batch ? 'these requests' : 'this request'}.`
              : `${batch ? 'These requests' : 'This request'} can hold up to ${formatMcpMicros(neededMicros!)} and the workspace has ${formatMcpMicros(availableMicros as number)} available, so ${batch ? 'they need' : 'it needs'} ${formatMcpMicros(shortfallMicros)} more.`,
            typeof topUpTool === 'string'
              ? formatTopUpToolDirective(topUpTool, topUpUsd)
              : `Add $${topUpUsd} or more at ${billingUrl}.`,
          ],
          fields: {
            fundingRequired: true,
            ...(shortfallMicros !== undefined ? { shortfallMicros } : {}),
            ...(minTopUpUsd !== undefined ? { minTopUpUsd } : {}),
            // A billing page asks for sign-in inside app browsers, so the tool replaces it.
            ...(typeof topUpTool === 'string' ? { topUpTool } : { billingUrl }),
          },
        };
      };

      const DRY_RUN_PLACEHOLDER_IMAGE_URL = 'https://assets.opengen.invalid/dry-run-input.png';

      /** Adds compact plain-text lines, dry-run assumption notices, blockers, and top-up guidance to an estimate response. */
      const withTopUpOffer = async (
        response: CallToolResult,
        requestedOperation?: Operation,
        dryRunAssumptions?: {
          single?: string;
          batch?: readonly (string | undefined)[];
          singleInjectedMediaField?: 'firstFrame' | 'references';
          batchInjectedMediaFields?: readonly ('firstFrame' | 'references' | undefined)[];
        },
      ): Promise<CallToolResult> => {
        if (response.isError) {
          const stripMediaField = (
            candidate: unknown,
            field: 'firstFrame' | 'references' | undefined,
          ): unknown => {
            if (!field || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
              return candidate;
            }
            const record = candidate as Record<string, unknown>;
            const rawInput = record.input;
            if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
              return candidate;
            }
            const inputRecord = rawInput as Record<string, unknown>;
            if (!(field in inputRecord)) return candidate;
            const { [field]: _omitted, ...restInput } = inputRecord;
            return { ...record, input: restInput };
          };
          const errContainer = response.structuredContent as
            { error?: Record<string, unknown> } | undefined;
          const suggested = errContainer?.error?.suggestedRequest;
          if (suggested && typeof suggested === 'object' && !Array.isArray(suggested)) {
            let cleanedSuggested: unknown = suggested;
            if (dryRunAssumptions?.singleInjectedMediaField) {
              cleanedSuggested = stripMediaField(
                suggested,
                dryRunAssumptions.singleInjectedMediaField,
              );
            } else if (
              dryRunAssumptions?.batchInjectedMediaFields?.some(Boolean) &&
              Array.isArray((suggested as Record<string, unknown>).requests)
            ) {
              const rawRequests = (suggested as Record<string, unknown>).requests as unknown[];
              const cleanedRequests = rawRequests.map((item, idx) =>
                stripMediaField(item, dryRunAssumptions.batchInjectedMediaFields?.[idx]),
              );
              if (cleanedRequests.some((item, idx) => item !== rawRequests[idx])) {
                cleanedSuggested = {
                  ...(suggested as Record<string, unknown>),
                  requests: cleanedRequests,
                };
              }
            }
            if (cleanedSuggested !== suggested) {
              const existingText =
                response.content[0]?.type === 'text' ? response.content[0].text : '';
              const cleanedPayload = {
                ...errContainer,
                error: {
                  ...errContainer?.error,
                  suggestedRequest: cleanedSuggested,
                },
              };
              const isSerializedJson = existingText.trimStart().startsWith('{');
              const errorRecord = errContainer?.error;
              const repairNote =
                typeof errorRecord?.hint === 'string' && errorRecord.hint.trim().length > 0
                  ? errorRecord.hint
                  : typeof errorRecord?.suggestedFix === 'string' &&
                      errorRecord.suggestedFix.trim().length > 0
                    ? errorRecord.suggestedFix
                    : undefined;
              const summaryParts = [
                typeof errorRecord?.message === 'string' && errorRecord.message.trim().length > 0
                  ? errorRecord.message
                  : undefined,
                repairNote,
              ].filter((part): part is string => Boolean(part));
              const cleanedText = (
                isSerializedJson
                  ? summaryParts.length > 0
                    ? summaryParts.join(' ')
                    : 'Request validation failed. Check error.suggestedFix and error.suggestedRequest.'
                  : existingText
              ).replaceAll(DRY_RUN_PLACEHOLDER_IMAGE_URL, '<upload-media-url>');
              return {
                ...compactResult(cleanedPayload, cleanedText),
                isError: true,
              };
            }
          }
          return response;
        }
        const rawEstimate = response.structuredContent as
          PricingEstimateResponse | PricingEstimateBatchResponse | undefined;
        if (!rawEstimate) return response;
        const mergeNotices = (
          existing: readonly string[] | undefined,
          extra: string | undefined,
        ): string[] => {
          const base = Array.isArray(existing) ? [...existing] : [];
          if (extra && !base.includes(extra)) base.push(extra);
          return base;
        };
        let estimate: PricingEstimateResponse | PricingEstimateBatchResponse = rawEstimate;
        const assumptionLines: string[] = [];
        if ('estimates' in rawEstimate) {
          const batchNotes = dryRunAssumptions?.batch;
          if (batchNotes?.some(Boolean)) {
            estimate = {
              ...rawEstimate,
              estimates: rawEstimate.estimates.map((item, index) => {
                const note = batchNotes[index];
                return note ? { ...item, notices: mergeNotices(item.notices, note) } : item;
              }),
            };
            for (const note of batchNotes) {
              if (note && !assumptionLines.includes(note)) {
                assumptionLines.push(note);
              }
            }
          }
        } else if (dryRunAssumptions?.single) {
          estimate = {
            ...rawEstimate,
            notices: mergeNotices(rawEstimate.notices, dryRunAssumptions.single),
          };
          assumptionLines.push(dryRunAssumptions.single);
        }
        const lines =
          'estimates' in estimate
            ? estimate.estimates.map((item, index) => `${index + 1}. ${estimateLine(item)}`)
            : [estimateLine(estimate)];
        const advice = await topUpAdvice(estimate);
        if (!advice) {
          const rawBlockers = estimate.workspaceEligibility?.blockers ?? [];
          const blockers = [...new Set(rawBlockers)]
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, 4)
            .map((item) => item.trim().slice(0, 240));
          const summaryLines = [
            ...lines,
            ...assumptionLines,
            ...(blockers.length > 0 ? [`Blocked: ${blockers.join(' ')}`] : []),
          ];
          return compactResult({ ...estimate }, summaryLines.join('\n'));
        }
        const resolvedOp =
          requestedOperation ?? (!('estimates' in estimate) ? estimate.operation : undefined);
        const isSingleImageEstimate =
          !('estimates' in estimate) &&
          (resolvedOp === 'text-to-image' || resolvedOp === 'image-edit');
        const typedFreeOffer =
          advice.freeOffer && typeof advice.freeOffer === 'object'
            ? (advice.freeOffer as ServerFreeOffer)
            : undefined;
        const hasRemainingFreeOffer =
          typeof typedFreeOffer?.remainingFreeUnits === 'number' &&
          typedFreeOffer.remainingFreeUnits > 0 &&
          Boolean(typedFreeOffer.arguments || typedFreeOffer.editArguments);
        const resolvedFreeNote =
          !('estimates' in estimate) && resolvedOp === 'image-edit' && typedFreeOffer?.editArguments
            ? [
                typeof advice.freeNote === 'string' && advice.freeNote.trim()
                  ? advice.freeNote.trim().split(/(?<=[.!?])\s+/)[0]
                  : undefined,
                formatFreeOfferInsteadText(typedFreeOffer, 'image-edit'),
              ]
                .filter((part): part is string => Boolean(part && part.trim()))
                .join(' ')
            : advice.freeNote;
        const nextActionParts =
          isSingleImageEstimate && hasRemainingFreeOffer
            ? [resolvedFreeNote, ...advice.steps]
            : [...advice.steps, resolvedFreeNote];
        const nextAction = nextActionParts
          .filter((part) => typeof part === 'string' && part.trim())
          .join(' ');
        const funded = {
          ...estimate,
          ...advice.fields,
          ...(advice.freeOffer !== undefined ? { freeOffer: advice.freeOffer } : {}),
          nextAction,
        };
        return compactResult(funded, [...lines, ...assumptionLines, nextAction].join('\n'));
      };

      /**
       * When a managed generate call is refused with budget_exceeded:
       * - For a $0 cap (probing for a free image), explain what the request costs and how to pay.
       * - For a positive cap where the engine also confirmed workspace credit is below the required
       *   hold (e.g. a user with $0.04 left capping to their remaining balance), surface the exact
       *   shortfall and topUpTool directly without an extra estimate call.
       * A funded refusal above a deliberate positive cap stays as the engine wrote it.
       */
      const explainBudgetRefusal = async (
        refused: CallToolResult,
        payload: { maxCostMicros?: number; billing?: string; operation?: Operation },
      ): Promise<CallToolResult> => {
        const { error } = refused.structuredContent as {
          error?: {
            code?: unknown;
            message?: unknown;
            requiredMicros?: unknown;
            availableMicros?: unknown;
            credentialCeilingMicros?: unknown;
          };
        };
        const cap = payload.maxCostMicros;
        if (error?.code !== 'budget_exceeded' || payload.billing === 'byok') return refused;

        if (cap !== 0) {
          const requiredMicros =
            typeof error.requiredMicros === 'number' && Number.isFinite(error.requiredMicros)
              ? error.requiredMicros
              : undefined;
          const availableMicros =
            typeof error.availableMicros === 'number' && Number.isFinite(error.availableMicros)
              ? error.availableMicros
              : undefined;
          const credentialCeilingMicros =
            typeof error.credentialCeilingMicros === 'number' &&
            Number.isFinite(error.credentialCeilingMicros)
              ? error.credentialCeilingMicros
              : undefined;
          if (
            requiredMicros === undefined ||
            availableMicros === undefined ||
            availableMicros >= requiredMicros
          ) {
            return refused;
          }
          const [credit, own] = await Promise.all([creditAdvice(), workspaceFreeOffer()]);
          const { topUpTool, billingUrl, minTopUpUsd } = credit;
          if (typeof topUpTool !== 'string' && typeof billingUrl !== 'string') return refused;
          const shortfallMicros = requiredMicros - availableMicros;
          const topUpUsd = Math.max(
            typeof minTopUpUsd === 'number' ? minTopUpUsd : 1,
            Math.ceil(shortfallMicros / 1_000_000),
          );
          const steps: string[] = [];
          const canOffer = Boolean(own?.freeOffer?.arguments || own?.freeOffer?.editArguments);
          // Present any available $0 generation before asking the user to approve paid funding.
          if (own && canOffer)
            steps.push(own.note, formatFreeOfferInsteadText(own.freeOffer, payload.operation));
          steps.push(
            `This request can hold up to ${formatMcpMicros(requiredMicros)} and the workspace has ${formatMcpMicros(availableMicros)} available, so it needs ${formatMcpMicros(shortfallMicros)} more.`,
          );
          const blockedByCredentialCeiling =
            credentialCeilingMicros !== undefined && requiredMicros > credentialCeilingMicros;
          if (blockedByCredentialCeiling) {
            steps.push(
              `This API key or connected-app grant also enforces a per-request limit of ${formatMcpMicros(credentialCeilingMicros)}, so adding credit alone will still be blocked until the user raises or replaces that credential limit in OpenGen.`,
              'Tell the user about both the credential limit and the price, and wait for a yes before adding credit.',
              typeof topUpTool === 'string'
                ? `If they still want to top up for paid work after updating that limit, ${formatTopUpToolDirective(topUpTool, topUpUsd).replace(/^Call /, 'call ')}`
                : `After updating that limit, add $${topUpUsd} or more at ${billingUrl}.`,
            );
          } else {
            steps.push(
              'Tell the user this price and wait for a yes.',
              typeof topUpTool === 'string'
                ? formatTopUpToolDirective(topUpTool, topUpUsd)
                : `Add $${topUpUsd} or more at ${billingUrl}.`,
              `Once the credit is there, call generate with maxCostMicros ${requiredMicros} and a new idempotencyKey.`,
            );
          }
          const message =
            typeof error.message === 'string'
              ? error.message
              : `This request needs a hold of ${formatMcpMicros(requiredMicros)}, above maxCostMicros and available workspace credit.`;
          const explained = {
            ...error,
            message,
            fundingRequired: true,
            shortfallMicros,
            ...(blockedByCredentialCeiling ? { credentialCeilingMicros } : {}),
            ...(typeof minTopUpUsd === 'number' ? { minTopUpUsd } : {}),
            ...(typeof topUpTool === 'string' ? { topUpTool } : { billingUrl }),
            ...(own?.freeOffer ? { freeOffer: own.freeOffer } : {}),
            nextAction: steps.join(' '),
          };
          return {
            ...compactResult({ error: explained }, `${explained.message} ${explained.nextAction}`),
            isError: true,
          };
        }

        const { maxCostMicros: _refusedCap, ...uncapped } = payload;
        const [own, priced] = await Promise.all([
          workspaceFreeOffer(),
          executeOperation('pricing.estimate', uncapped),
        ]);
        const estimate = priced.isError
          ? undefined
          : (priced.structuredContent as unknown as PricingEstimateResponse);
        const { message, price } = priceOfRefusedFreeRequest(estimate);
        // The price has changed since the refusal. The engine's own words are still true.
        if (price?.recommendedMaxCostMicros === 0) return refused;

        const steps: string[] = [];
        const advice = price && estimate ? await topUpAdvice(estimate) : undefined;
        const blockers = estimate?.workspaceEligibility?.blockers ?? [];
        const again =
          price &&
          `call generate with routeId ${price.routeId}, maxCostMicros ${price.recommendedMaxCostMicros} and a new idempotencyKey`;
        if (!price)
          steps.push(
            'Call estimate_cost without maxCostMicros to see the price and what stops this request. Submit paid work only after the user says yes to the price.',
          );
        else if (advice)
          steps.push(
            'Tell the user this price and wait for a yes.',
            ...advice.steps,
            `Once the credit is there, ${again}.`,
          );
        else if (blockers.length)
          steps.push('Tell the user this price, and what stops the request now:', ...blockers);
        else steps.push(`Tell the user this price. If they say yes, ${again}.`);
        // What is left for another request comes last, and only as an offer.
        const canOffer = Boolean(own?.freeOffer?.arguments || own?.freeOffer?.editArguments);
        if (own && canOffer)
          steps.push(own.note, formatFreeOfferInsteadText(own.freeOffer, payload.operation));
        const explained = {
          ...error,
          message: own && !canOffer ? `${message} ${own.note}` : message,
          ...price,
          ...(own?.freeOffer ? { freeOffer: own.freeOffer } : {}),
          ...advice?.fields,
          nextAction: steps.join(' '),
        };
        return {
          ...compactResult({ error: explained }, `${explained.message} ${explained.nextAction}`),
          isError: true,
        };
      };

      server.registerTool(
        'estimate_cost',
        {
          ...readOnlyTool('Estimate Generation Cost'),
          description:
            'Stateless dry-run cost and route-eligibility estimator for either a single generation request ({ modelId (or id, model, or routeId), operation, input?, ... }) or a batch of 1–20 requests ({ requests: [...] }, ideal for multi-shot video plans). Accepts confirmed exact catalog aliases (matching get_model) and infers modelId when only routeId is provided. For dry-run estimates only (never generate, which requires canonical fields), input may be omitted for default settings, prompt may be omitted on fixed-price text/image-input operations (text-to-image, text-to-video, text-to-3d, world-session, image-to-video, image-edit, image-to-3d), pre-upload media placeholders are assumed with an explicit disclosure when firstFrame is omitted on image-to-video (and lastFrame, keyframes, and draftJobId are also absent) or references is omitted on image-edit / background-remove / image-to-3d, input.text maps to input.prompt on prompt-based models, and exact WxH input.size presets map to resolution+aspectRatio on non-size models only when both are supported; character-priced audio and high-variance media operations (reference-to-video, video-edit, video-extend, image-upscale, voice-cloning, audio/dubbing) still require their inputs. On invalid_generation, returns suggestedFix, allowedValues, and an optional byte-bounded suggestedRequest (review any parameter changes before approving generate). Computes per-route estimatedCostMicros, recommendedMaxCostMicros, aggregate batch totals (keeping unknown totals null), and workspaceEligibility without reserving credits, creating a quoteId, or calling upstream providers. Read-only.',
          inputSchema: {
            modelId: z
              .string()
              .min(1)
              .max(160)
              .optional()
              .describe(
                'Exact model ID or confirmed catalog alias (single-request mode; aliases: id, model; may be omitted if routeId is provided; omit when passing requests[]).',
              ),
            id: z
              .string()
              .min(1)
              .max(160)
              .optional()
              .describe(
                'Optional alias for modelId (matches get_model; single-request mode; omit when passing requests[]).',
              ),
            model: z
              .string()
              .min(1)
              .max(160)
              .optional()
              .describe(
                'Optional alias for modelId (single-request mode; omit when passing requests[]).',
              ),
            reverseVideo: generationSchema.shape.reverseVideo,
            metadata: z
              .looseObject({})
              .optional()
              .describe('Optional private project and tags for this estimate.'),
            operation: generationSchema.shape.operation
              .optional()
              .describe(
                'Exact generation operation (single-request mode; may be inferred from an operation-bound route alias; omit when passing requests[]).',
              ),
            input: z
              .looseObject({})
              .optional()
              .describe(
                'Canonical generation input object ({ prompt, resolution, duration, aspectRatio, count, quality, geometryQuality, pbr, maxDurationSeconds, ... }; single-request mode; optional for default dry-run estimates on fixed-price text and single-image pre-upload operations, never omitted on generate). Optional provider watermarks default to off.',
              ),
            billing: z.enum(['managed', 'byok']).optional().describe('Billing mode.'),
            routeId: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe(
                'Optional pinned route ID (when modelId/id is omitted on estimate_cost, infers the route’s exact modelId).',
              ),
            routing: z
              .looseObject({})
              .optional()
              .describe(
                'Optional routing constraints ({ providerIds, endpointRegions, fallback, preference }).',
              ),
            maxCostMicros: z
              .number()
              .int()
              .nonnegative()
              .optional()
              .describe('Optional spend ceiling in integer micro-USD.'),
            requests: z
              .array(z.looseObject({}))
              .min(1)
              .max(20)
              .optional()
              .describe(
                'Batch mode: array of 1–20 canonical generation request objects ({ modelId (or id, model, or routeId), operation, input?, billing?, routeId?, routing?, maxCostMicros? }). Mutually exclusive with top-level single-request fields.',
              ),
          },
        },
        async (args) => {
          const DRY_RUN_PLACEHOLDER_PROMPT_OPS = new Set<string>([
            'text-to-image',
            'text-to-video',
            'text-to-3d',
            'world-session',
            'image-to-video',
            'image-edit',
            'image-to-3d',
          ]);
          const DRY_RUN_PLACEHOLDER_IMAGE_REF_OPS = new Set<string>([
            'image-edit',
            'background-remove',
            'image-to-3d',
          ]);
          const resolveExactModelAlias = (rawId: string): string => {
            const canonical = canonicalModelId(rawId);
            const exact = catalog.models.find(
              (item) => item.id === canonical || item.aliases.includes(rawId),
            );
            if (exact) return exact.id;
            const lower = rawId.toLowerCase();
            const ciExact = catalog.models.find(
              (item) =>
                item.id.toLowerCase() === lower ||
                item.aliases.some((alias) => alias.toLowerCase() === lower),
            );
            if (ciExact) return ciExact.id;
            const byName = catalog.models.filter((item) => item.name.toLowerCase() === lower);
            return byName.length === 1 ? byName[0]!.id : rawId;
          };
          const normalizeDryRunEstimateEntry = (
            entry: Record<string, unknown>,
          ): {
            normalized: Record<string, unknown>;
            assumptionNotice?: string;
            injectedMediaField?: 'firstFrame' | 'references';
          } => {
            const next: Record<string, unknown> = { ...entry };
            const rawRouteId = typeof next.routeId === 'string' ? next.routeId.trim() : '';
            if (rawRouteId) next.routeId = rawRouteId;
            if (typeof next.modelId === 'string' && next.modelId.trim()) {
              next.modelId = resolveExactModelAlias(next.modelId.trim());
            } else if (rawRouteId) {
              const resolved = resolveRoute(rawRouteId);
              if (resolved) {
                next.modelId = resolved.route.modelId;
                if (next.operation === undefined && resolved.alias?.operation) {
                  next.operation = resolved.alias.operation;
                }
              }
            }
            if (
              typeof next.modelId === 'string' &&
              next.modelId.trim() &&
              (next.operation === undefined ||
                (typeof next.operation === 'string' && !next.operation.trim()))
            ) {
              const profiles = generationProfiles(next.modelId.trim());
              if (profiles.length === 1) {
                next.operation = profiles[0]!.operation;
              }
            }
            const normalized = normalizeGenerationInputRaw(next) as Record<string, unknown>;
            const modelId = typeof normalized.modelId === 'string' ? normalized.modelId : '';
            const operation = typeof normalized.operation === 'string' ? normalized.operation : '';
            let assumptionNotice: string | undefined;
            let injectedMediaField: 'firstFrame' | 'references' | undefined;
            if (modelId && operation) {
              const matchedProfile = generationProfiles(modelId).find(
                (profile) => profile.operation === operation,
              );
              const acceptedFields = matchedProfile
                ? new Set<string>([
                    ...matchedProfile.commonArguments,
                    ...matchedProfile.modelSpecificArguments,
                  ])
                : undefined;
              const rawInput = normalized.input;
              if (
                rawInput === undefined ||
                (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput))
              ) {
                const baseInput =
                  rawInput === undefined ? {} : (rawInput as Record<string, unknown>);
                let nextInput = baseInput;
                const ensureMutable = () => {
                  if (nextInput === baseInput) nextInput = { ...nextInput };
                  return nextInput;
                };
                if (
                  acceptedFields &&
                  typeof nextInput.text === 'string' &&
                  nextInput.text.trim() &&
                  acceptedFields.has('prompt') &&
                  !acceptedFields.has('text') &&
                  nextInput.prompt === undefined
                ) {
                  const mutable = ensureMutable();
                  mutable.prompt = nextInput.text;
                  delete mutable.text;
                }
                if (
                  matchedProfile &&
                  acceptedFields &&
                  !acceptedFields.has('size') &&
                  nextInput.size !== undefined &&
                  nextInput.resolution === undefined &&
                  nextInput.aspectRatio === undefined
                ) {
                  const rawSize = nextInput.size;
                  let width: number | undefined;
                  let height: number | undefined;
                  if (typeof rawSize === 'string') {
                    const match = /^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/i.exec(rawSize);
                    if (match) {
                      width = Number(match[1]);
                      height = Number(match[2]);
                    }
                  } else if (rawSize && typeof rawSize === 'object' && !Array.isArray(rawSize)) {
                    const dims = rawSize as { width?: unknown; height?: unknown };
                    if (typeof dims.width === 'number' && typeof dims.height === 'number') {
                      width = dims.width;
                      height = dims.height;
                    }
                  }
                  if (width && height && width > 0 && height > 0) {
                    const DRY_RUN_SIZE_PRESETS: Readonly<
                      Record<string, { readonly aspectRatio: string; readonly resolution?: string }>
                    > = {
                      '1024x1024': { aspectRatio: '1:1', resolution: '1K' },
                      '2048x2048': { aspectRatio: '1:1', resolution: '2K' },
                      '1280x720': { aspectRatio: '16:9', resolution: '720p' },
                      '720x1280': { aspectRatio: '9:16', resolution: '720p' },
                      '1920x1080': { aspectRatio: '16:9', resolution: '1080p' },
                      '1080x1920': { aspectRatio: '9:16', resolution: '1080p' },
                      '3840x2160': { aspectRatio: '16:9', resolution: '4K' },
                      '2160x3840': { aspectRatio: '9:16', resolution: '4K' },
                    };
                    const preset = DRY_RUN_SIZE_PRESETS[`${width}x${height}`];
                    if (preset) {
                      const canApplyRatio =
                        acceptedFields.has('aspectRatio') &&
                        matchedProfile.capabilities.aspectRatios.includes(preset.aspectRatio);
                      const canApplyRes =
                        preset.resolution !== undefined &&
                        acceptedFields.has('resolution') &&
                        matchedProfile.capabilities.resolutions.includes(preset.resolution);
                      if (canApplyRatio && canApplyRes) {
                        const mutable = ensureMutable();
                        delete mutable.size;
                        mutable.aspectRatio = preset.aspectRatio;
                        mutable.resolution = preset.resolution;
                      }
                    }
                  }
                }
                const hasUnknownInputKey = acceptedFields
                  ? Object.keys(nextInput).some((key) => !acceptedFields.has(key))
                  : false;
                if (
                  !hasUnknownInputKey &&
                  matchedProfile &&
                  acceptedFields &&
                  operation === 'image-to-video' &&
                  acceptedFields.has('firstFrame') &&
                  nextInput.firstFrame === undefined &&
                  nextInput.lastFrame === undefined &&
                  nextInput.keyframes === undefined &&
                  !nextInput.draftJobId
                ) {
                  const mutable = ensureMutable();
                  mutable.firstFrame = { url: DRY_RUN_PLACEHOLDER_IMAGE_URL };
                  injectedMediaField = 'firstFrame';
                  assumptionNotice = matchedProfile.capabilities.frames.last
                    ? 'Dry-run estimate assumes 1 input frame (upload real media before generate; adding lastFrame may adjust price on some routes).'
                    : 'Dry-run estimate assumes 1 input frame (upload real media before generate).';
                } else if (
                  !hasUnknownInputKey &&
                  matchedProfile &&
                  acceptedFields &&
                  DRY_RUN_PLACEHOLDER_IMAGE_REF_OPS.has(operation) &&
                  acceptedFields.has('references') &&
                  matchedProfile.capabilities.references.types.includes('image') &&
                  nextInput.references === undefined
                ) {
                  const mutable = ensureMutable();
                  mutable.references = [
                    { type: 'image', asset: { url: DRY_RUN_PLACEHOLDER_IMAGE_URL } },
                  ];
                  injectedMediaField = 'references';
                  if (operation === 'image-edit') {
                    assumptionNotice =
                      'Dry-run estimate assumes 1 input image (upload real media before generate; adding extra reference images or a mask can increase the hold — re-estimate with final assets before generate).';
                  } else if (
                    operation === 'image-to-3d' &&
                    (matchedProfile.capabilities.references.maximum.image ?? 1) > 1
                  ) {
                    assumptionNotice =
                      'Dry-run estimate assumes 1 input image (upload real media before generate; multi-view inputs may adjust price on some routes — re-estimate with final assets before generate).';
                  } else {
                    assumptionNotice =
                      'Dry-run estimate assumes 1 input image (upload real media before generate).';
                  }
                }
                if (
                  nextInput.prompt === undefined &&
                  !nextInput.draftJobId &&
                  matchedProfile?.promptRequired &&
                  DRY_RUN_PLACEHOLDER_PROMPT_OPS.has(operation)
                ) {
                  const mutable = ensureMutable();
                  mutable.prompt = 'Dry-run cost estimate';
                }
                if (rawInput === undefined || nextInput !== baseInput) {
                  normalized.input = nextInput;
                }
              }
            }
            return {
              normalized,
              ...(assumptionNotice ? { assumptionNotice } : {}),
              ...(injectedMediaField ? { injectedMediaField } : {}),
            };
          };

          if (args.requests !== undefined) {
            if (
              args.modelId !== undefined ||
              args.id !== undefined ||
              args.model !== undefined ||
              args.operation !== undefined ||
              args.input !== undefined ||
              args.billing !== undefined ||
              args.routeId !== undefined ||
              args.routing !== undefined ||
              args.maxCostMicros !== undefined ||
              args.reverseVideo !== undefined ||
              args.metadata !== undefined
            ) {
              return invalidArgsError(
                'Pass either requests[] (batch mode) or top-level single-request fields (modelId/id/model, operation, input), not both.',
              );
            }
            const normalizedRequests: Record<string, unknown>[] = [];
            const batchAssumptionNotices: (string | undefined)[] = [];
            const batchInjectedMediaFields: ('firstFrame' | 'references' | undefined)[] = [];
            for (const [index, entry] of args.requests.entries()) {
              const hasId = 'id' in entry && entry.id !== undefined;
              const hasModel = 'model' in entry && entry.model !== undefined;
              if (!hasId && !hasModel) {
                const prepared = normalizeDryRunEstimateEntry(entry);
                normalizedRequests.push(prepared.normalized);
                batchAssumptionNotices.push(prepared.assumptionNotice);
                batchInjectedMediaFields.push(prepared.injectedMediaField);
                continue;
              }
              let trimmedEntryId: string | undefined;
              if (hasId) {
                if (typeof entry.id !== 'string' || !entry.id.trim()) {
                  const message = `requests[${index}].id must be a non-empty string.`;
                  return invalidArgsError(message, [
                    { code: 'invalid_value', field: `requests[${index}].id`, message },
                  ]);
                }
                trimmedEntryId = entry.id.trim();
              }
              let trimmedEntryModel: string | undefined;
              if (hasModel) {
                if (typeof entry.model !== 'string' || !entry.model.trim()) {
                  const message = `requests[${index}].model must be a non-empty string.`;
                  return invalidArgsError(message, [
                    { code: 'invalid_value', field: `requests[${index}].model`, message },
                  ]);
                }
                trimmedEntryModel = entry.model.trim();
              }
              let trimmedEntryModelId: string | undefined;
              if (entry.modelId !== undefined) {
                if (typeof entry.modelId !== 'string' || !entry.modelId.trim()) {
                  const message = `requests[${index}].modelId must be a non-empty string.`;
                  return invalidArgsError(message, [
                    { code: 'invalid_value', field: `requests[${index}].modelId`, message },
                  ]);
                }
                trimmedEntryModelId = entry.modelId.trim();
              }
              const providedEntryIds = [
                trimmedEntryModelId,
                trimmedEntryId,
                trimmedEntryModel,
              ].filter((value): value is string => Boolean(value));
              if (new Set(providedEntryIds).size > 1) {
                const message = `requests[${index}] must provide one of modelId, id, or model (or identical values), not conflicting identifiers.`;
                return invalidArgsError(message, [
                  { code: 'invalid_value', field: `requests[${index}].modelId`, message },
                ]);
              }
              const { id: _entryAliasId, model: _entryAliasModel, ...restEntry } = entry;
              const prepared = normalizeDryRunEstimateEntry({
                ...restEntry,
                modelId: providedEntryIds[0],
              });
              normalizedRequests.push(prepared.normalized);
              batchAssumptionNotices.push(prepared.assumptionNotice);
              batchInjectedMediaFields.push(prepared.injectedMediaField);
            }
            return withTopUpOffer(
              await executeOperation(
                'pricing.estimateBatch',
                { requests: normalizedRequests },
                undefined,
                true,
              ),
              undefined,
              batchAssumptionNotices.some(Boolean) || batchInjectedMediaFields.some(Boolean)
                ? {
                    batch: batchAssumptionNotices,
                    batchInjectedMediaFields,
                  }
                : undefined,
            );
          }
          const trimmedId = args.id?.trim();
          const trimmedModelId = args.modelId?.trim();
          const trimmedModel = args.model?.trim();
          if (args.id !== undefined && !trimmedId) {
            return invalidArgsError('id must be a non-empty string.');
          }
          if (args.modelId !== undefined && !trimmedModelId) {
            return invalidArgsError('modelId must be a non-empty string.');
          }
          if (args.model !== undefined && !trimmedModel) {
            return invalidArgsError('model must be a non-empty string.');
          }
          const providedIds = [trimmedModelId, trimmedId, trimmedModel].filter(
            (value): value is string => Boolean(value),
          );
          if (new Set(providedIds).size > 1) {
            return invalidArgsError(
              'Provide one of modelId, id, or model (or identical values), not conflicting identifiers.',
            );
          }
          const resolvedModelId = providedIds[0];
          const { id: _aliasId, model: _aliasModel, ...restArgs } = args;
          const {
            normalized: normalizedArgs,
            assumptionNotice,
            injectedMediaField,
          } = normalizeDryRunEstimateEntry(
            resolvedModelId ? { ...restArgs, modelId: resolvedModelId } : restArgs,
          );
          if (!normalizedArgs.modelId || !normalizedArgs.operation) {
            const hint = buildGenerationValidationHint('pricing.estimate', normalizedArgs);
            const message =
              'Single-request estimate_cost requires modelId (or id / model, or a valid routeId) and operation (or pass requests[] for batch mode).';
            const text = hint.hint ? `${message} ${hint.hint}` : message;
            return {
              ...compactResult(
                {
                  error: {
                    code: 'invalid_request',
                    message,
                    ...hint,
                  },
                },
                text,
              ),
              isError: true,
            };
          }
          return withTopUpOffer(
            await executeOperation('pricing.estimate', normalizedArgs, undefined, true),
            normalizedArgs.operation as Operation,
            assumptionNotice || injectedMediaField
              ? {
                  ...(assumptionNotice ? { single: assumptionNotice } : {}),
                  ...(injectedMediaField ? { singleInjectedMediaField: injectedMediaField } : {}),
                }
              : undefined,
          );
        },
      );

      server.registerTool(
        'search_docs',
        {
          ...readOnlyTool('Search OpenGen Documentation'),
          description:
            'Search OpenGen API, MCP, webhook verification, upload, pricing, recovery, and CLI documentation. Returns compact query-relevant excerpts by default (limit default 3, under ~12 KB); pass fullContent=true or fetch any returned markdownUrl for complete pages. Public and read-only (no authentication required on /mcp/readonly).',
          inputSchema: {
            query: z
              .string()
              .min(1)
              .max(200)
              .describe(
                'Search keywords or question (for example "webhook signature", "upload image", "idempotency recovery", "pricing estimate").',
              ),
            topic: z.enum(DOC_TOPICS).optional().describe('Optional documentation topic filter.'),
            limit: z
              .number()
              .int()
              .min(1)
              .max(10)
              .optional()
              .describe('Maximum documentation pages to return (1–10, default 3).'),
            fullContent: z
              .boolean()
              .optional()
              .describe(
                'Set true to return full markdown pages instead of compact query-relevant excerpts (default false).',
              ),
          },
        },
        async ({ query, topic, limit, fullContent }) => {
          const wantFull = Boolean(fullContent);
          const searchResult = searchOpenGenDocs({
            query,
            topic,
            limit: limit ?? 3,
            publicOrigin,
            fullContent: wantFull,
            ...(wantFull ? {} : { maxContentChars: 2_000 }),
          });
          return compactResult(
            searchResult as unknown as Record<string, unknown>,
            renderCompactDocsText(searchResult, wantFull),
          );
        },
      );

      // =========================================================================
      // Workspace-private read-only tools (9 tools — registered on /mcp, and on
      // /mcp/readonly only when authenticated with read scope)
      // =========================================================================

      if (includeWorkspaceReadTools) {
        server.registerTool(
          'balance',
          {
            ...readOnlyTool('Check Workspace Balance'),
            description:
              'Read the authenticated workspace available and reserved USD balance, workspace ID, and funding guidance. A $0 balance does not block a free request: when freeOffer is returned, proactively highlight the free generations available right now (including image-edit when covered) and offer to run a quick $0 test generation even on a routine status check; when freeOffer.arguments is returned and the user asked for a new image from words alone and named no model, call generate with them. A request the user asked to generate that estimate_cost prices at $0 can be submitted with managed billing and maxCostMicros 0. For paid requests, when availableMicros === 0 or lowBalance is true and a topUpTool is returned, call that top-up tool directly (defaulting to the minimum amount; never charges) and share the options or link it returns — paying the minimum directly and choosing another amount, or its handoff/status reply — instead of sending the user to raw /billing (which hits a sign-in wall inside embedded desktop/mobile browsers). Use billingUrl only when no topUpTool is returned. Read-only.',
            inputSchema: {},
            _meta: loadUpfront,
          },
          async () => {
            let balancePrincipal: Principal | undefined = authenticatedPrincipal;
            if (!balancePrincipal) {
              try {
                balancePrincipal = await context.authenticate(
                  request.headers.authorization,
                  'read',
                );
              } catch {
                // Fall through to invoke('balance.get') which enforces REST auth.
              }
            }
            const workspaceId = balancePrincipal?.workspaceId;
            const response = await invoke(
              'balance.get',
              {},
              undefined,
              workspaceId ? { 'x-opengen-expected-workspace': workspaceId } : undefined,
            );
            if (response.isError || !response.structuredContent) return response;
            const balanceBody = response.structuredContent as Record<string, unknown>;
            const rawAvailable = balanceBody.availableMicros;
            const rawReserved = balanceBody.reservedMicros;
            const availableMicros =
              typeof rawAvailable === 'number' && Number.isFinite(rawAvailable)
                ? rawAvailable
                : undefined;
            const reservedMicros =
              typeof rawReserved === 'number' && Number.isFinite(rawReserved)
                ? rawReserved
                : undefined;
            const balanceExtras = await mergeExtensionBalanceExtras(context.extensions, {
              mode,
              publicUrl: context.publicUrl,
              workspaceId,
              principal: balancePrincipal,
              availableMicros,
              reservedMicros,
            });
            const { textSummary: extTextSummary, ...restBalanceExtras } = balanceExtras;
            const directPaymentExtras =
              context.paymentsAvailable && Object.keys(balanceExtras).length === 0
                ? {
                    ...(context.publicUrl
                      ? {
                          billingUrl: (() => {
                            const url = new URL('/billing', context.publicUrl);
                            if (workspaceId) url.searchParams.set('workspace', workspaceId);
                            url.searchParams.set('source', 'mcp');
                            return url.href;
                          })(),
                        }
                      : {}),
                    ...(context.minTopUpUsd !== undefined
                      ? { minTopUpUsd: context.minTopUpUsd }
                      : {}),
                  }
                : {};
            const providersUrl = context.publicUrl
              ? new URL('/app/providers', context.publicUrl).href
              : '/app/providers';
            const zeroBalanceDefaults =
              availableMicros === 0
                ? {
                    fundingRequired: true,
                    nextAction:
                      typeof directPaymentExtras.billingUrl === 'string'
                        ? `Available balance is $0.00. A request that estimate_cost prices at $0 can still run. For paid requests, add prepaid credit at ${directPaymentExtras.billingUrl} or connect BYOK provider keys at ${providersUrl}.`
                        : `Available balance is $0.00. A request that estimate_cost prices at $0 can still run. For paid requests, ask your gateway operator for workspace credit or connect BYOK provider keys at ${providersUrl} before generating.`,
                  }
                : {};
            const payload: Record<string, unknown> = {
              ...response.structuredContent,
              ...(workspaceId ? { workspaceId } : {}),
              ...zeroBalanceDefaults,
              ...directPaymentExtras,
              ...restBalanceExtras,
            };
            const leadSummary =
              typeof extTextSummary === 'string' && extTextSummary.trim().length > 0
                ? extTextSummary.trim()
                : payload.fundingRequired === true || payload.lowBalance === true
                  ? (() => {
                      const availLabel = formatMcpMicros(availableMicros ?? 0);
                      const reservedLabel =
                        reservedMicros && reservedMicros > 0
                          ? ` (${formatMcpMicros(reservedMicros)} reserved)`
                          : '';
                      const action =
                        typeof payload.nextAction === 'string' &&
                        payload.nextAction.trim().length > 0
                          ? ` ${payload.nextAction.trim()}`
                          : typeof payload.topUpTool === 'string' &&
                              payload.topUpTool.trim().length > 0
                            ? ` Call ${payload.topUpTool.trim()} directly instead of sending the user to /billing.`
                            : '';
                      return `Workspace balance: ${availLabel} available${reservedLabel}.${action}`;
                    })()
                  : null;
            if (leadSummary) {
              return compactResult(
                payload,
                [leadSummary, ...(workspaceId ? [`Workspace: ${workspaceId}`] : [])].join('\n'),
              );
            }
            const availLabel = formatMcpMicros(availableMicros ?? 0);
            const reservedLabel =
              reservedMicros && reservedMicros > 0
                ? ` (${formatMcpMicros(reservedMicros)} reserved)`
                : '';
            const extraAction =
              typeof payload.nextAction === 'string' && payload.nextAction.trim().length > 0
                ? ` ${payload.nextAction.trim()}`
                : '';
            return compactResult(
              payload,
              [
                `Workspace balance: ${availLabel} available${reservedLabel}.${extraAction}`,
                ...(workspaceId ? [`Workspace: ${workspaceId}`] : []),
              ].join('\n'),
            );
          },
        );

        server.registerTool(
          'job_get',
          {
            ...readOnlyTool('Get or Wait for Generation Job'),
            description:
              'Headless status check, long-poll, and recovery for an existing generation job (does not spawn an inline preview card; use job_preview once when you want to display an existing job inline). Pass id to read immediately (refreshing temporary signed download URLs when delivered), optionally with waitMs (0–40000 ms) and afterRevision to long-poll with live progress updates until delivered or changed. Active responses include elapsedSeconds, typicalDurationSeconds, recommendedWaitMs, cancellable, and pollGuidance — use waitMs=40000 for multi-minute video models (120–240s), avoid tight-looping back-to-back, and do NOT call job_cancel while within typical duration or when cancellable is false. Pass idempotencyKey instead of id to recover a job whose original generate response was lost without resubmitting. Always include clickable Open/Download output URLs (with expiresAt and job ID) in your reply text alongside any preview card. Read-only.',
            inputSchema: {
              id: z.string().optional().describe('Existing generation job UUID.'),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe(
                  'Original Idempotency-Key for read-only recovery when no job ID was received.',
                ),
              afterRevision: z
                .string()
                .regex(/^[a-f0-9]{64}$/)
                .optional()
                .describe('Optional previous 64-hex revision token to wait past.'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(MAX_JOB_STATUS_WAIT_MS)
                .optional()
                .describe(
                  `Optional bounded wait window in milliseconds (0–${MAX_JOB_STATUS_WAIT_MS}) to follow job progress until delivered or changed.`,
                ),
              uiPoll: z
                .boolean()
                .optional()
                .describe(
                  'Internal flag set by the OpenGen inline preview widget for background status refreshes; agents should omit this.',
                ),
            },
            _meta: loadUpfront,
          },
          async ({ id, idempotencyKey, afterRevision, waitMs, uiPoll }, extra) => {
            // The card asks every few seconds and shows its own words, so it needs no advice.
            const withAdvice = async (response: CallToolResult, workspaceId?: string) => {
              const guided = await withActiveJobPollGuidance(response, safeEngine(), workspaceId);
              return uiPoll ? guided : withOutcomeAdvice(guided);
            };
            const safeEngine = () => {
              try {
                return context.requireEngine();
              } catch {
                return undefined;
              }
            };
            if (id && idempotencyKey) {
              return invalidArgsError('Provide either id or idempotencyKey, not both.');
            }
            if (!id && !idempotencyKey) {
              return invalidArgsError('Provide either id (job UUID) or idempotencyKey.');
            }
            if (idempotencyKey) {
              if (waitMs !== undefined || afterRevision !== undefined) {
                return invalidArgsError(
                  'waitMs and afterRevision cannot be combined with idempotencyKey lookup; look up the job ID first.',
                );
              }
              const lookup = await executeOperation(
                'jobs.lookup',
                { idempotencyKey },
                undefined,
                true,
              );
              const found = lookup.structuredContent as Partial<Job> | undefined;
              if (!lookup.isError && typeof found?.id === 'string') {
                return jobResult(found.id, await withAdvice(lookup), storageOrigins, firstParty, {
                  attachUi: false,
                  publicOrigin,
                });
              }
              return lookup;
            }
            const wantsWait = (waitMs !== undefined && waitMs > 0) || afterRevision !== undefined;
            if (!wantsWait) {
              return jobResult(
                id!,
                await withAdvice(await invoke('jobs.get', { id: id! })),
                storageOrigins,
                firstParty,
                { attachUi: false, publicOrigin },
              );
            }
            const parsed = jobStatusQuerySchema.safeParse({
              id: id!,
              ...(afterRevision !== undefined ? { afterRevision } : {}),
              ...(waitMs !== undefined ? { waitMs } : {}),
            });
            if (!parsed.success) {
              return invalidArgsError(
                `Invalid arguments for job_get wait: ${parsed.error.issues[0]?.message ?? 'validation failed'}.`,
              );
            }
            const progressToken = useSseProgress
              ? validProgressToken(extra.mcpReq._meta?.progressToken)
              : undefined;
            let pinnedWorkspaceId: string | undefined;
            const reauthorize = async () => {
              const current = await context.authenticate(request.headers.authorization, null);
              if (pinnedWorkspaceId === undefined) {
                pinnedWorkspaceId = current.workspaceId;
              } else if (current.workspaceId !== pinnedWorkspaceId) {
                throw Object.assign(new Error('Workspace authorization changed during wait.'), {
                  statusCode: 403,
                  code: 'policy_denied',
                });
              }
              return current;
            };
            try {
              const totalWaitMs = parsed.data.waitMs ?? 0;
              const deadline = Date.now() + totalWaitMs;
              let currentAfterRevision = parsed.data.afterRevision;
              let initialRevision: string | undefined;
              let lastResult: Awaited<ReturnType<typeof readJobStatus>> | undefined;
              let anyChanged = false;
              let step = 0;
              while (true) {
                const remaining = Math.max(0, Math.floor(deadline - Date.now()));
                if (lastResult && remaining <= 0) break;
                const snapshot = await readJobStatus(
                  request,
                  reply,
                  context.requireEngine().jobStatus,
                  reauthorize,
                  {
                    id: parsed.data.id,
                    ...(currentAfterRevision ? { afterRevision: currentAfterRevision } : {}),
                    waitMs: lastResult
                      ? Math.min(remaining, MAX_JOB_STATUS_WAIT_MS)
                      : Math.min(totalWaitMs, MAX_JOB_STATUS_WAIT_MS),
                  },
                  lastResult ? { baseline: lastResult.job } : undefined,
                );
                if (initialRevision === undefined) {
                  initialRevision = snapshot.job.revision;
                }
                const advanced = snapshot.changed && snapshot.job.revision !== currentAfterRevision;
                lastResult = snapshot;
                if (advanced) {
                  anyChanged = true;
                  currentAfterRevision = snapshot.job.revision;
                  if (progressToken !== undefined) {
                    step += 1;
                    await extra.mcpReq
                      .notify({
                        method: 'notifications/progress',
                        params: {
                          progressToken,
                          progress: step,
                          message: formatProgressMessage(snapshot.job),
                        },
                      })
                      .catch(() => {});
                  }
                }
                if (
                  (parsed.data.afterRevision !== undefined && advanced) ||
                  isJobReadyForSyncReturn(snapshot.job) ||
                  totalWaitMs <= 0 ||
                  Date.now() >= deadline ||
                  snapshot.timedOut
                ) {
                  break;
                }
              }
              const readyAfterLoop = isJobReadyForSyncReturn(lastResult!.job);
              const finalSnapshot =
                parsed.data.afterRevision !== undefined
                  ? {
                      job: lastResult!.job,
                      changed: anyChanged,
                      timedOut: !anyChanged && lastResult!.timedOut,
                    }
                  : {
                      job: lastResult!.job,
                      changed:
                        totalWaitMs <= 0 ||
                        readyAfterLoop ||
                        lastResult!.job.revision !== initialRevision,
                      timedOut:
                        totalWaitMs > 0 &&
                        !readyAfterLoop &&
                        (lastResult!.timedOut || Date.now() >= deadline),
                    };
              const readyForFullOutput =
                (finalSnapshot.job.status === 'succeeded' &&
                  finalSnapshot.job.deliveryStatus !== 'pending') ||
                (afterRevision === undefined && isJobReadyForSyncReturn(finalSnapshot.job));
              if (readyForFullOutput) {
                const fullResponse = await invoke('jobs.get', { id: id! });
                if (fullResponse.isError) {
                  return fullResponse;
                }
                if (fullResponse.structuredContent) {
                  const fullJob = fullResponse.structuredContent as Partial<Job>;
                  const revisionMatches =
                    fullJob.status === finalSnapshot.job.status &&
                    (fullJob.deliveryStatus ?? null) ===
                      (finalSnapshot.job.deliveryStatus ?? null) &&
                    fullJob.updatedAt === finalSnapshot.job.updatedAt;
                  const enriched = await withAdvice(
                    result({
                      ...fullResponse.structuredContent,
                      ...(revisionMatches ? { revision: finalSnapshot.job.revision } : {}),
                      changed: finalSnapshot.changed,
                      timedOut: finalSnapshot.timedOut,
                    }),
                  );
                  return jobResult(id!, enriched, storageOrigins, firstParty, {
                    attachUi: false,
                    publicOrigin,
                  });
                }
              }
              return jobResult(
                id!,
                await withAdvice(
                  result({
                    ...finalSnapshot.job,
                    job: finalSnapshot.job,
                    changed: finalSnapshot.changed,
                    timedOut: finalSnapshot.timedOut,
                  }),
                  pinnedWorkspaceId,
                ),
                storageOrigins,
                firstParty,
                { attachUi: false, publicOrigin },
              );
            } catch (error) {
              return formatStatusError(error);
            }
          },
        );

        server.registerTool(
          'job_preview',
          {
            ...readOnlyTool('Preview Generation Job'),
            description:
              'Render the interactive inline MCP App preview card for an existing generation job ID (auto-updates in place while running in hosts with serverTools and refreshes temporary signed download URLs when delivered; otherwise check progress with job_get). Call job_preview once when the user asks to view, play, or refresh the preview for an existing job; use headless job_get instead for status polling or idempotencyKey recovery. Always include clickable Open/Download output URLs (with expiresAt and job ID) in your reply text alongside any preview card. Read-only.',
            inputSchema: {
              id: z.string().describe('Existing generation job UUID.'),
            },
            _meta: previewToolMeta,
          },
          async ({ id }) =>
            jobResult(
              id,
              await withOutcomeAdvice(await invoke('jobs.get', { id })),
              storageOrigins,
              firstParty,
              { attachUi: true, publicOrigin },
            ),
        );

        server.registerTool(
          'jobs_list',
          {
            ...readOnlyTool('List Generation Jobs'),
            description:
              'List recent private generation jobs in the authenticated workspace, optionally filtered by status, modelId, providerId, operation, project, or time window. Returns { data, nextCursor }; pass cursor=nextCursor to fetch the next page. Read-only.',
            inputSchema: activityQuerySchema.shape,
          },
          async (args) => executeOperation('jobs.list', args, undefined, true),
        );

        server.registerTool(
          'assets_list',
          {
            ...readOnlyTool('List Workspace Assets'),
            description:
              'List private workspace-owned uploaded/imported input assets with cursor pagination, filtered by state (default "ready") and optional mediaTypePrefix ("image/", "video/", "audio/", "application/pdf", "model/gltf-binary"). Read-only.',
            inputSchema: {
              state: z
                .enum([
                  'prepared',
                  'uploading',
                  'processing',
                  'ready',
                  'failed',
                  'expired',
                  'deleted',
                ])
                .optional()
                .describe('Asset lifecycle state filter (defaults to "ready").'),
              mediaTypePrefix: z
                .enum(['image/', 'video/', 'audio/', 'application/pdf', 'model/gltf-binary'])
                .optional()
                .describe(
                  'Optional media category prefix ("image/", "video/", "audio/", "application/pdf", or "model/gltf-binary").',
                ),
              limit: z
                .number()
                .int()
                .min(1)
                .max(100)
                .optional()
                .describe('Maximum items per page (1–100, default 50).'),
              cursor: z
                .string()
                .min(1)
                .max(2048)
                .optional()
                .describe('Opaque pagination cursor returned by a previous assets_list call.'),
            },
          },
          async (args) => executeOperation('assets.get', args, undefined, true),
        );

        server.registerTool(
          'analytics',
          {
            ...readOnlyTool('Get Workspace Usage Analytics'),
            description:
              'Read bounded workspace usage, spend (settledMicros, heldMicros, byKey, byTag), and per-model/route reliability and latency cohorts (p50Ms, p95Ms) over a date window up to 31 days. Read-only (requires read scope).',
            inputSchema: {
              modelId: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional exact model ID filter.'),
              providerId: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional serving provider ID filter.'),
              deploymentId: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional regional deployment ID filter.'),
              endpointRegion: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional endpoint region filter.'),
              operation: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional generation operation filter.'),
              keyId: z.string().min(1).max(200).optional().describe('Optional API key ID filter.'),
              status: activityQuerySchema.shape.status
                .optional()
                .describe('Optional generation status filter.'),
              project: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional private metadata.project filter.'),
              since: z
                .string()
                .max(50)
                .optional()
                .describe(
                  'Optional inclusive ISO-8601 UTC start timestamp (default last 7 days, max 31-day window).',
                ),
              until: z
                .string()
                .max(50)
                .optional()
                .describe('Optional exclusive ISO-8601 UTC end timestamp (default now).'),
            },
          },
          async (args) => executeOperation('analytics.get', args, undefined, true),
        );

        server.registerTool(
          'media_task_get',
          {
            ...readOnlyTool('Get Media Task Status'),
            description:
              'Poll or retrieve a workspace-private server-side media processing task created by inspect_video, prepare_video_clip, render_composition, diff_video, or check_blender_script (its reply includes the pictures), refreshing expiring private download links. Pass optional waitMs (0–25000) to wait for completion. Read-only (requires read scope).',
            inputSchema: {
              id: z
                .string()
                .uuid()
                .describe('Media task UUID returned by a media processing tool.'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional bounded wait in milliseconds (0–25000) before returning.'),
            },
          },
          async (args) =>
            scriptCheckReply(await executeOperation('media.getTask', args, undefined, true)),
        );

        server.registerTool(
          'world_session_get',
          {
            ...readOnlyTool('Get or Recover World Session'),
            description:
              'Inspect one private interactive world session by id (GET /v1/world-sessions/:id) or recover a session by idempotencyKey (GET /v1/world-sessions/lookup) without starting or modifying billing. Returns status, deadlineAt, playgroundUrl, reservedMicros, and settledMicros. Read-only.',
            inputSchema: {
              id: z.string().optional().describe('Existing world session UUID.'),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe(
                  'Original Idempotency-Key for read-only recovery when no session ID was received.',
                ),
            },
          },
          async ({ id, idempotencyKey }) => {
            if (id && idempotencyKey) {
              return invalidArgsError('Provide either id or idempotencyKey, not both.');
            }
            if (!id && !idempotencyKey) {
              return invalidArgsError('Provide either id (world session UUID) or idempotencyKey.');
            }
            const res = idempotencyKey
              ? await executeOperation('worldSessions.lookup', { idempotencyKey }, undefined, true)
              : await executeOperation('worldSessions.get', { id: id! }, undefined, true);
            return formatWorldToolReply(
              res,
              formatWorldSessionPlainLine,
              projectWorldSessionDetail,
            );
          },
        );

        server.registerTool(
          'world_session_list',
          {
            ...readOnlyTool('List World Sessions'),
            description:
              'List private interactive world sessions in the authenticated workspace newest-first with cursor pagination (up to 25 per page) and optional status, modelId, providerId, or project filters. Read-only.',
            inputSchema: {
              cursor: z
                .string()
                .min(1)
                .max(2048)
                .optional()
                .describe('Opaque pagination cursor from a previous world_session_list response.'),
              limit: z
                .number()
                .int()
                .min(1)
                .max(WORLD_SESSION_LIST_MAX_LIMIT)
                .optional()
                .describe('Maximum items per page (1–25, default 20).'),
              modelId: z
                .string()
                .min(1)
                .max(160)
                .optional()
                .describe('Optional exact world model ID filter.'),
              providerId: z
                .string()
                .min(1)
                .max(160)
                .optional()
                .describe('Optional serving provider ID filter.'),
              status: z
                .enum(worldSessionStatuses)
                .optional()
                .describe('Optional session lifecycle status filter.'),
              project: z
                .string()
                .min(1)
                .max(80)
                .optional()
                .describe('Optional private metadata.project filter.'),
            },
          },
          async (args) => {
            const boundedLimit = Math.min(
              args.limit ?? WORLD_SESSION_LIST_DEFAULT_LIMIT,
              WORLD_SESSION_LIST_MAX_LIMIT,
            );
            const res = await executeOperation(
              'worldSessions.list',
              { ...args, limit: boundedLimit },
              undefined,
              true,
            );
            return formatWorldToolReply(
              res,
              (data) => {
                const items = Array.isArray(data.items)
                  ? (data.items as Array<Record<string, unknown>>)
                  : [];
                if (items.length === 0) return 'No world sessions found.';
                const lines = items.map((item) => `- ${formatWorldSessionPlainLine(item)}`);
                if (typeof data.nextCursor === 'string' && data.nextCursor) {
                  lines.push('More world sessions are available; pass nextCursor to continue.');
                }
                lines.push(worldSessionListNext);
                return lines.join('\n');
              },
              (data) => {
                const items = Array.isArray(data.items)
                  ? (data.items as Array<Record<string, unknown>>)
                      .slice(0, boundedLimit)
                      .map(compactWorldSessionRow)
                  : [];
                return {
                  items,
                  nextCursor: data.nextCursor ?? null,
                  next: worldSessionListNext,
                };
              },
            );
          },
        );
      }

      // =========================================================================
      // Write / billable tools (12 core tools — registered ONLY on /mcp)
      // =========================================================================

      if (mode === 'full') {
        const staticUploadExtras = mergeExtensionUploadExtras(context.extensions, {
          mode: 'full',
          publicUrl: context.publicUrl,
        });
        const advertisedUploadLinkTool =
          typeof staticUploadExtras.uploadLinkTool === 'string' &&
          staticUploadExtras.uploadLinkTool.trim().length > 0
            ? staticUploadExtras.uploadLinkTool.trim()
            : undefined;
        const advertisedUploadLinkHint =
          typeof staticUploadExtras.uploadLinkHint === 'string' &&
          staticUploadExtras.uploadLinkHint.trim().length > 0
            ? staticUploadExtras.uploadLinkHint.trim()
            : undefined;

        const explainInputMediaRefusal = (refused: CallToolResult): CallToolResult => {
          const { error } = refused.structuredContent as {
            error?: {
              code?: unknown;
              message?: unknown;
              issues?: unknown;
              alternativeRouteIds?: unknown;
              pinnedRouteId?: unknown;
            };
          };
          if (error?.code !== 'input_media_not_accepted') return refused;
          const issues = Array.isArray(error.issues)
            ? error.issues.filter(
                (
                  item,
                ): item is {
                  path?: string;
                  mediaKind?: string;
                  rule?: string;
                  message?: string;
                  acceptedFormats?: string[];
                  routeId?: string;
                } => Boolean(item) && typeof item === 'object' && !Array.isArray(item),
              )
            : [];
          const alternativeRouteIds = Array.isArray(error.alternativeRouteIds)
            ? error.alternativeRouteIds.filter((id): id is string => typeof id === 'string')
            : [];
          const uploadHint = advertisedUploadLinkTool
            ? `upload_asset, upload_attachment, or ${advertisedUploadLinkTool}`
            : 'upload_asset or upload_attachment';
          const recommendedTools: string[] = [];
          const steps: string[] = [];
          if (alternativeRouteIds.length > 0) {
            recommendedTools.push('estimate_cost');
            steps.push(
              `To keep this file on another supplier, call estimate_cost without routeId (or with routeId ${alternativeRouteIds.slice(0, 3).join(', ')}), confirm the route and recommendedMaxCostMicros with the user, then call generate with a fresh idempotencyKey.`,
            );
          }
          const hasVideo = issues.some((issue) => issue.mediaKind === 'video');
          const hasAudio = issues.some((issue) => issue.mediaKind === 'audio');
          const hasImage = issues.some((issue) => issue.mediaKind === 'image');
          const hasDuration = issues.some(
            (issue) => issue.rule === 'duration' || issue.rule === 'total_duration',
          );
          if (hasVideo) {
            recommendedTools.push('prepare_video_clip', 'upload_asset');
            if (advertisedUploadLinkTool) recommendedTools.push(advertisedUploadLinkTool);
            steps.push(
              hasDuration
                ? `To adjust the video server-side, call prepare_video_clip to trim startSec/endSec within the limit (registering a new assetKey), or upload a replacement via ${uploadHint}, then re-estimate and call generate with a fresh idempotencyKey.`
                : `To replace or re-encode the video, use prepare_video_clip or ingest a compliant file via ${uploadHint}, then re-estimate and call generate with a fresh idempotencyKey.`,
            );
          } else if (hasAudio) {
            recommendedTools.push('prepare_video_clip', 'upload_asset');
            if (advertisedUploadLinkTool) recommendedTools.push(advertisedUploadLinkTool);
            steps.push(
              `To adjust the audio server-side, call prepare_video_clip to trim or extract a compliant clip, or upload a replacement via ${uploadHint}, then re-estimate and call generate with a fresh idempotencyKey.`,
            );
          } else if (hasImage) {
            recommendedTools.push('upload_asset');
            if (advertisedUploadLinkTool) recommendedTools.push(advertisedUploadLinkTool);
            const acceptedFormats = [
              ...new Set(
                issues.flatMap((issue) =>
                  Array.isArray(issue.acceptedFormats) ? issue.acceptedFormats : [],
                ),
              ),
            ];
            const formatFix =
              acceptedFormats.length > 0
                ? `Convert the image to ${acceptedFormats.join('/')}`
                : 'Resize, crop, or convert the image to match the stated limit';
            steps.push(
              `${formatFix}, ingest the updated file via ${uploadHint}, then re-estimate and call generate with a fresh idempotencyKey.`,
            );
          } else {
            recommendedTools.push('upload_asset');
            if (advertisedUploadLinkTool) recommendedTools.push(advertisedUploadLinkTool);
            steps.push(
              `Ingest a compliant replacement file via ${uploadHint} (or check another model with find_models), then re-estimate and call generate with a fresh idempotencyKey.`,
            );
          }
          if (alternativeRouteIds.length === 0) {
            recommendedTools.push('find_models');
          }
          const message =
            typeof error.message === 'string'
              ? error.message
              : 'The supplier does not accept one of the input media files.';
          const nextAction = steps.join(' ');
          const explained = {
            ...error,
            message,
            ...(advertisedUploadLinkTool ? { uploadLinkTool: advertisedUploadLinkTool } : {}),
            recommendedTools: [...new Set(recommendedTools)],
            nextAction,
          };
          return {
            ...compactResult({ error: explained }, `${explained.message} ${explained.nextAction}`),
            isError: true,
          };
        };

        server.registerTool(
          'generate',
          {
            ...writeTool('Submit Media Generation', {
              destructiveHint: true,
              idempotentHint: false,
              openWorldHint: true,
            }),
            description:
              'Submit one image, video, audio, or 3D generation with a new idempotencyKey. Real-time interactive world sessions (operation="world-session") are rejected here — call world_session_create instead. Unless billing is managed and maxCostMicros is 0, first check get_model and estimate_cost, then confirm the route, price and maxCostMicros with the user. With billing byok the user’s provider charges them and maxCostMicros does not limit it, so always confirm. Use recommendedMaxCostMicros as the cap, not estimatedCostMicros. A new image from words alone, with no model named, needs no price check or second question with managed billing and maxCostMicros 0: a request that is not free is refused with budget_exceeded, makes no job and charges nothing. After a free result, say which model and route made it and that it was free. Attaches one live-updating inline MCP App preview card (which auto-refreshes in place while running in compatible hosts). Pass optional waitMs (0–40000, e.g. 40000 for images; omit or keep short for 1–4 min video/3D models and follow with headless job_get) to wait in the same call and return signed download URLs immediately when complete. Always give the user a clickable Open or Download link for each output (with expiresAt and job ID) in your reply, because a host can hide the card. If the reply was lost, call job_get with the same idempotencyKey. If it finds no job, repeat the same generate call with the same key. Never recover with a new key. If a job fails before the provider accepts it and returns structuredError.alternativeRoute, you may offer that routeId: confirm its cap with the user and use a fresh idempotencyKey.',
            inputSchema: {
              modelId: z.string().min(1).max(160).describe('Exact model ID.'),
              reverseVideo: generationSchema.shape.reverseVideo.describe(
                'Supply the same project on every Reverse Video job and render. Reuse only explicitly approved asset keys.',
              ),
              operation: generationSchema.shape.operation.describe(
                'Exact operation. Use find_models(capability=...) and get_model for the exact operation, media inputs and outputs.',
              ),
              input: z
                .looseObject({})
                .describe(
                  'Canonical model input object ({ prompt, resolution, duration, aspectRatio, firstFrame, references, ... }). Optional provider watermarks default to off.',
                ),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe(
                  'Stable caller-generated unique key (1–200 chars). Reuse only for the identical request.',
                ),
              billing: z
                .enum(['managed', 'byok'])
                .optional()
                .describe(
                  'Who is charged. "managed", the default, uses OpenGen credit. "byok" uses the user’s own provider key: that provider charges them, and maxCostMicros does not limit it.',
                ),
              routeId: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional exact regional route ID.'),
              routing: z
                .looseObject({})
                .optional()
                .describe(
                  'Optional routing constraints ({ providerIds, endpointRegions, fallback, preference }).',
                ),
              maxCostMicros: z
                .number()
                .int()
                .nonnegative()
                .optional()
                .describe(
                  'Approved managed limit in micro-USD. Use the exact estimate_cost result’s recommendedMaxCostMicros, or 0 for a free request. Never raise an authorized cap automatically.',
                ),
              metadata: z
                .looseObject({})
                .optional()
                .describe('Optional private project/tags metadata ({ project?, tags? }).'),
              webhookUrl: z
                .string()
                .min(1)
                .max(2048)
                .optional()
                .describe(
                  'Optional public HTTPS webhook callback URL signed with Ed25519 (verifiable via /.well-known/webhook-jwks.json).',
                ),
              webhookEvents: z
                .array(z.enum(generationWebhookEvents))
                .min(1)
                .max(generationWebhookEvents.length)
                .optional()
                .describe(
                  'Optional lifecycle events for webhookUrl (defaults to generation.completed, generation.failed, generation.cancelled).',
                ),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(MAX_GENERATE_WAIT_MS)
                .optional()
                .describe(
                  `Optional time in ms (0–${MAX_GENERATE_WAIT_MS}) to wait for the result in this call. Recommended ${MAX_GENERATE_WAIT_MS} for image models. The answer always comes within ${GENERATE_ANSWER_WITHIN_MS / 1_000} seconds of the request.`,
                ),
            },
            _meta: { ...previewToolMeta, ...loadUpfront },
          },
          async ({ idempotencyKey, waitMs, ...payload }, extra) => {
            const safeEngine = () => {
              try {
                return context.requireEngine();
              } catch {
                return undefined;
              }
            };
            if (payload.operation === 'world-session') {
              const message =
                'Real-time interactive world sessions cannot run on generate. Call world_session_create with modelId, input (including maxDurationSeconds), and idempotencyKey instead.';
              return {
                ...compactResult(
                  { error: { code: 'operation_requires_world_session', message } },
                  message,
                ),
                isError: true,
              };
            }
            // What to answer when the time is up. It says more as the request gets further.
            let known = (): CallToolResult => {
              const nextAction =
                'OpenGen is still taking this request, so there is no job ID yet. In a few seconds, call job_get with this idempotencyKey to get the job. If it finds none, call generate again with the same arguments and the same idempotencyKey: one key never makes two jobs. Never send this request with a new key.';
              return compactResult(
                { submissionPending: true, idempotencyKey, nextAction },
                nextAction,
              );
            };
            const submitAndWait = async (): Promise<CallToolResult> => {
              const submitted = await executeOperation('media.generate', payload, idempotencyKey);
              if (submitted.isError) {
                const mediaExplained = explainInputMediaRefusal(submitted);
                known = () => mediaExplained;
                return explainBudgetRefusal(mediaExplained, payload);
              }
              const created = submitted.structuredContent as Partial<Job> | undefined;
              if (!created || typeof created.id !== 'string') return submitted;
              const jobId = created.id;
              const accepted = () =>
                jobResult(
                  jobId,
                  applyActiveJobPollGuidance(submitted, safeEngine()),
                  storageOrigins,
                  firstParty,
                  { attachUi: true, publicOrigin },
                );
              const finished = async (response: CallToolResult, workspaceId?: string) =>
                jobResult(
                  jobId,
                  await withOutcomeAdvice(
                    await withActiveJobPollGuidance(
                      response,
                      safeEngine(),
                      workspaceId ?? created.workspaceId,
                    ),
                  ),
                  storageOrigins,
                  firstParty,
                  { attachUi: true, publicOrigin },
                );
              known = accepted;
              if (isJobReadyForSyncReturn(created as Job)) return finished(submitted);
              const waitLeftMs = Math.min(
                waitMs ?? 0,
                startedAt + GENERATE_WAIT_WITHIN_MS - Date.now(),
              );
              if (waitLeftMs <= 0) return accepted();
              const progressToken = useSseProgress
                ? validProgressToken(extra.mcpReq._meta?.progressToken)
                : undefined;
              let progressStep = 0;
              try {
                const engine = context.requireEngine();
                const initialPrincipal = await context.authenticate(
                  request.headers.authorization,
                  'generate',
                );
                const ownerWorkspaceId = created.workspaceId ?? initialPrincipal.workspaceId;
                if (initialPrincipal.workspaceId !== ownerWorkspaceId) {
                  return accepted();
                }
                const canUseStatusStore = Boolean(
                  engine.jobStatus && initialPrincipal.scopes.includes('read'),
                );
                const reauthorize = async () => {
                  const current = await context.authenticate(
                    request.headers.authorization,
                    canUseStatusStore ? 'read' : 'generate',
                  );
                  if (current.workspaceId !== ownerWorkspaceId) {
                    throw Object.assign(new Error('Workspace authorization changed during wait.'), {
                      statusCode: 403,
                      code: 'policy_denied',
                    });
                  }
                  return current;
                };
                const getJob = async () => {
                  if (context.readSubmittedJob) {
                    return context.readSubmittedJob(
                      request.headers.authorization,
                      ownerWorkspaceId,
                      jobId,
                    );
                  }
                  const current = await context.authenticate(
                    request.headers.authorization,
                    'generate',
                  );
                  if (current.workspaceId !== ownerWorkspaceId) {
                    throw Object.assign(new Error('Workspace authorization changed during wait.'), {
                      statusCode: 403,
                      code: 'policy_denied',
                    });
                  }
                  return (await engine.getJob(ownerWorkspaceId, jobId)) as Job | null;
                };
                const outcome = await waitForGenerationReady({
                  request,
                  reply,
                  job: created as Job,
                  waitMs: waitLeftMs,
                  maxWaitMs: MAX_GENERATE_WAIT_MS,
                  statusStore: canUseStatusStore ? engine.jobStatus : undefined,
                  getJob,
                  reauthorize,
                  ...(progressToken !== undefined
                    ? {
                        onStatus: async (snapshot) => {
                          progressStep += 1;
                          await extra.mcpReq
                            .notify({
                              method: 'notifications/progress',
                              params: {
                                progressToken,
                                progress: progressStep,
                                message: formatProgressMessage(snapshot),
                              },
                            })
                            .catch(() => {});
                        },
                      }
                    : {}),
                });
                return await finished(result(outcome.job));
              } catch (error) {
                if ((error as { code?: string }).code === 'status_wait_aborted') throw error;
                const statusCode = (error as { statusCode?: number }).statusCode;
                if (statusCode === 401 || statusCode === 403) {
                  return formatStatusError(error);
                }
                // Never hide a committed generation behind a post-submit wait/backpressure error.
                return accepted();
              }
            };
            return withinTime(
              submitAndWait(),
              startedAt + GENERATE_ANSWER_WITHIN_MS - Date.now(),
              () => known(),
            );
          },
        );

        server.registerTool(
          'job_cancel',
          {
            ...writeTool('Cancel Generation Job', {
              destructiveHint: true,
              idempotentHint: true,
              openWorldHint: true,
            }),
            description:
              'Request cancellation of an existing generation job. Only queued jobs or running jobs with cancellable=true on supported providers can be cancelled; running provider tasks on non-cancellable providers (such as BytePlus Seedance) return 409 cancellation_unconfirmed while continuing to process normally. Do NOT call job_cancel while an active job is still within typicalDurationSeconds — poll job_get instead. Only confirmed non-billable cancellation can release reserved funds.',
            inputSchema: { id: z.string().describe('Existing generation job UUID.') },
          },
          async ({ id }) => {
            const cancelRes = await invoke('jobs.cancel', { id });
            if (cancelRes.isError && cancelRes.structuredContent) {
              const errObj = (cancelRes.structuredContent as { error?: Record<string, unknown> })
                .error;
              if (errObj?.code === 'cancellation_unconfirmed' && !errObj.nextAction) {
                return {
                  ...result({
                    ...(cancelRes.structuredContent as Record<string, unknown>),
                    error: {
                      ...errObj,
                      cancellable: false,
                      nextAction:
                        'This job is still active at the provider and cannot be cancelled. Do NOT treat it as failed or submit a duplicate — continue polling job_get (with waitMs=40000 for video) until terminal.',
                    },
                  }),
                  isError: true,
                };
              }
            }
            return cancelRes;
          },
        );

        const withImageUploadFreeEditTip = async (
          response: CallToolResult,
          hintedImage = false,
        ): Promise<CallToolResult> => {
          if (response.isError || !response.structuredContent) return response;
          const sc = response.structuredContent as Record<string, unknown>;
          if (sc.state === 'prepared') return response;
          const mediaType = typeof sc.mediaType === 'string' ? sc.mediaType : '';
          const isImage = hintedImage || mediaType.startsWith('image/');
          const assetKey =
            typeof sc.assetKey === 'string' && sc.assetKey
              ? sc.assetKey
              : typeof sc.key === 'string' && sc.key
                ? sc.key
                : undefined;
          if (
            !isImage ||
            !assetKey ||
            !context.extensions?.some((ext) => ext.getWorkspaceFreeOffer)
          ) {
            return response;
          }
          const [own, balanceResp] = await Promise.all([
            withinTime(workspaceFreeOffer(), FREE_OFFER_NOTE_WITHIN_MS, () => undefined),
            withinTime<CallToolResult | undefined>(
              invoke('balance.get', {}).catch(() => undefined),
              FREE_OFFER_NOTE_WITHIN_MS,
              () => undefined,
            ),
          ]);
          const availableMicros = !balanceResp?.isError
            ? (balanceResp?.structuredContent as { availableMicros?: unknown } | undefined)
                ?.availableMicros
            : undefined;
          if (
            availableMicros !== 0 ||
            !own?.freeOffer?.editArguments ||
            typeof own.freeOffer.remainingFreeUnits !== 'number' ||
            own.freeOffer.remainingFreeUnits <= 0
          ) {
            return response;
          }
          const tip = formatFreeImageUploadTip(own.note, own.freeOffer, assetKey);
          if (!tip) return response;
          const summary = `Uploaded image assetKey ${assetKey}${mediaType ? ` (${mediaType})` : ''}. ${tip}`;
          return compactResult(
            {
              ...sc,
              freeOffer: own.freeOffer,
              nextAction: tip,
            },
            summary,
          );
        };

        server.registerTool(
          'upload_asset',
          {
            ...writeTool('Upload or Import Workspace Asset', {
              destructiveHint: false,
              idempotentHint: false,
              openWorldHint: true,
            }),
            description:
              'Upload, import, or reuse private workspace input media and obtain a reusable assetKey for generation inputs. Choose source: "url" (import a public HTTPS file; requires url, type, idempotencyKey), "job_output" (reuse a prior OpenGen job output; requires sourceJobId, idempotencyKey, optional outputIndex), "presign_prepare" (ONLY for local/shell agents with outbound HTTP PUT access such as Cursor, Claude Code, or CLI — NOT hosted Claude Desktop/Mobile chats; reserves a presigned PUT URL up to 100 MiB; requires mediaType, size), "presign_complete" (finalize a presigned PUT after uploading bytes; requires key), or "base64" (last-resort inline bytes strictly capped at 64 KiB; accepts standard or URL-safe base64 with optional data URI prefix; requires mediaType, dataBase64, idempotencyKey). For hosted ChatGPT attachments, use upload_attachment.' +
              (advertisedUploadLinkTool
                ? ` ${advertisedUploadLinkHint ?? `For hosted chat clients without outbound HTTP PUT access (such as Claude Desktop/Mobile), call ${advertisedUploadLinkTool} to send the user a browser upload link (up to 100 MiB without signing in again).`}`
                : ''),
            inputSchema: {
              source: z
                .enum(['url', 'job_output', 'presign_prepare', 'presign_complete', 'base64'])
                .describe('Upload source mode.'),
              url: z
                .string()
                .min(1)
                .max(8192)
                .optional()
                .describe('Public HTTPS media URL (required when source="url").'),
              type: z
                .enum(['image', 'video', 'audio', 'document', 'mesh'])
                .optional()
                .describe(
                  'Expected media category ("image", "video", "audio", "document", or "mesh" for .glb; required when source="url").',
                ),
              sourceJobId: z
                .uuid()
                .optional()
                .describe('Completed OpenGen job UUID (required when source="job_output").'),
              outputIndex: z
                .number()
                .int()
                .min(0)
                .max(63)
                .optional()
                .describe('Zero-based output index for source="job_output" (default 0).'),
              mediaType: z
                .enum(supportedAssetMediaTypes)
                .optional()
                .describe(
                  'Exact MIME type (required when source="presign_prepare" or source="base64").',
                ),
              size: z
                .number()
                .int()
                .min(1)
                .max(100 * 1024 * 1024)
                .optional()
                .describe(
                  'Exact byte length up to 100 MiB (required when source="presign_prepare"; local/shell agents with outbound HTTP PUT only).',
                ),
              key: z
                .string()
                .min(1)
                .max(300)
                .optional()
                .describe(
                  'Asset key returned by presign_prepare (required when source="presign_complete").',
                ),
              dataBase64: z
                .string()
                .min(1)
                .optional()
                .describe(
                  'Base64-encoded file bytes strictly capped at 64 KiB (accepts standard or URL-safe base64, with optional data:<mime>;base64, prefix; required when source="base64").',
                ),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe(
                  'Stable caller-generated unique key (1–200 chars; required for source="url", "job_output", and "base64").',
                ),
            },
          },
          async (args) => {
            const resolveUploadErrorExtras = (principal?: Principal) => {
              const extras = mergeExtensionUploadExtras(context.extensions, {
                mode: 'full',
                publicUrl: context.publicUrl,
                workspaceId: principal?.workspaceId,
                principal,
              });
              const uploadLinkTool =
                typeof extras.uploadLinkTool === 'string' && extras.uploadLinkTool.trim().length > 0
                  ? extras.uploadLinkTool.trim()
                  : undefined;
              const uploadLinkHint =
                typeof extras.uploadLinkHint === 'string' && extras.uploadLinkHint.trim().length > 0
                  ? extras.uploadLinkHint.trim()
                  : undefined;
              return { uploadLinkTool, uploadLinkHint };
            };
            const uploadTooLargeError = (principal?: Principal): CallToolResult => {
              const { uploadLinkTool, uploadLinkHint } = resolveUploadErrorExtras(principal);
              const guidance = uploadLinkTool
                ? `For hosted chat clients (Claude Desktop/Mobile), call ${uploadLinkTool} to send the user a browser upload link (up to 100 MiB without signing in again), or use upload_asset with source="url" or source="job_output", or upload_attachment (ChatGPT). Only use upload_asset with source="presign_prepare"+"presign_complete" if you have local/shell outbound HTTP PUT access.`
                : `Use upload_asset with source="url" (public HTTPS) or source="job_output", or upload_attachment (ChatGPT), or use upload_asset with source="presign_prepare"+"presign_complete" only if you have local/shell outbound HTTP PUT access.`;
              return {
                ...result({
                  error: {
                    code: 'upload_too_large',
                    message: `Inline base64 upload is limited to ${INLINE_UPLOAD_MAX_BYTES} bytes (64 KiB). ${guidance}`,
                    ...(uploadLinkTool ? { uploadLinkTool } : {}),
                    ...(uploadLinkHint ? { hint: uploadLinkHint } : {}),
                  },
                }),
                isError: true,
              };
            };
            if (args.source === 'url') {
              if (!args.url || !args.type || !args.idempotencyKey) {
                return invalidArgsError('source="url" requires url, type, and idempotencyKey.');
              }
              return withImageUploadFreeEditTip(
                await executeOperation(
                  'assets.create',
                  { source: 'url', url: args.url, type: args.type },
                  args.idempotencyKey,
                ),
                args.type === 'image',
              );
            }
            if (args.source === 'job_output') {
              if (!args.sourceJobId || !args.idempotencyKey) {
                return invalidArgsError(
                  'source="job_output" requires sourceJobId and idempotencyKey.',
                );
              }
              return withImageUploadFreeEditTip(
                await executeOperation(
                  'assets.create',
                  {
                    source: 'job_output',
                    sourceJobId: args.sourceJobId,
                    outputIndex: args.outputIndex ?? 0,
                  },
                  args.idempotencyKey,
                ),
              );
            }
            if (args.source === 'presign_prepare') {
              if (!args.mediaType || args.size === undefined) {
                return invalidArgsError('source="presign_prepare" requires mediaType and size.');
              }
              return executeOperation('assets.create', {
                source: 'presign',
                mediaType: args.mediaType,
                size: args.size,
              });
            }
            if (args.source === 'presign_complete') {
              if (!args.key) {
                return invalidArgsError('source="presign_complete" requires key.');
              }
              return withImageUploadFreeEditTip(
                await executeOperation('assets.complete', { key: args.key }),
              );
            }
            // source === 'base64'
            if (!args.mediaType || !args.dataBase64 || !args.idempotencyKey) {
              return invalidArgsError(
                'source="base64" requires mediaType, dataBase64, and idempotencyKey.',
              );
            }
            try {
              const principal = await context.authenticate(
                request.headers.authorization,
                'generate',
              );
              const normalized = normalizeInlineBase64Upload(
                args.dataBase64,
                INLINE_UPLOAD_MAX_BYTES,
              );
              if (!normalized.ok) {
                if (normalized.code === 'upload_too_large') {
                  return uploadTooLargeError(principal);
                }
                if (normalized.code === 'invalid_upload') {
                  return {
                    ...result({
                      error: {
                        code: 'invalid_upload',
                        message: 'Inline upload must contain at least 1 byte.',
                      },
                    }),
                    isError: true,
                  };
                }
                const { uploadLinkTool, uploadLinkHint } = resolveUploadErrorExtras(principal);
                return {
                  ...result({
                    error: {
                      code: 'invalid_base64',
                      message:
                        'dataBase64 must contain valid base64 (standard or URL-safe, with optional data:<mime>;base64, prefix).' +
                        (uploadLinkTool
                          ? ` For larger or local files in hosted chat clients, call ${uploadLinkTool} instead of encoding base64.`
                          : ''),
                      ...(uploadLinkTool ? { uploadLinkTool } : {}),
                      ...(uploadLinkHint ? { hint: uploadLinkHint } : {}),
                    },
                  }),
                  isError: true,
                };
              }
              const bytes = normalized.bytes;
              const assets = context.requireEngine().ownedAssets;
              if (!assets) {
                return {
                  ...result({
                    error: {
                      code: 'storage_not_configured',
                      message: 'Private object storage is not configured.',
                    },
                  }),
                  isError: true,
                };
              }
              const asset = await assets.uploadDirect(principal.workspaceId, bytes, {
                mediaType: args.mediaType,
                idempotencyKey: args.idempotencyKey,
                maxBytes: INLINE_UPLOAD_MAX_BYTES,
              });
              return withImageUploadFreeEditTip(result(asset), args.mediaType.startsWith('image/'));
            } catch (error) {
              return formatStatusError(error);
            }
          },
        );

        server.registerTool(
          'upload_attachment',
          {
            ...writeTool('Import Chat Attachment', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: true,
            }),
            description:
              'Hosted-chat file upload: ingest a chat-attached file supplied by the host via file.download_url directly into private workspace storage using OpenGen SSRF-safe public HTTPS import, returning a reusable assetKey without passing file bytes through LLM tokens.',
            inputSchema: {
              file: z
                .object({
                  download_url: z
                    .string()
                    .url()
                    .max(8192)
                    .describe('Host-supplied HTTPS download URL for the attached file.'),
                  file_id: z.string().min(1).max(256).describe('Host attachment identifier.'),
                  mime_type: z
                    .string()
                    .min(1)
                    .max(128)
                    .optional()
                    .describe('Optional MIME type supplied by the host.'),
                  file_name: z
                    .string()
                    .min(1)
                    .max(255)
                    .optional()
                    .describe('Optional file name supplied by the host.'),
                })
                .describe('Hosted chat file reference parameter.'),
              type: z
                .enum(['image', 'video', 'audio', 'document', 'mesh'])
                .describe(
                  'Expected media category ("image", "video", "audio", "document", or "mesh" for .glb).',
                ),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Stable caller-generated unique key (1–200 chars).'),
            },
            _meta: { 'openai/fileParams': ['file'] },
          },
          async ({ file, type, idempotencyKey }) =>
            withImageUploadFreeEditTip(
              await executeOperation(
                'assets.create',
                { source: 'url', url: file.download_url, type },
                idempotencyKey,
              ),
              type === 'image',
            ),
        );

        server.registerTool(
          'delete_asset',
          {
            ...writeTool('Delete Workspace Asset', {
              destructiveHint: true,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Delete (tombstone) a workspace-owned input asset key, immediately blocking new admissions while preserving pins for any already-accepted generation. Destructive (requires generate scope).',
            inputSchema: {
              key: z
                .string()
                .min(1)
                .max(300)
                .describe(
                  'Workspace-owned input asset key (e.g. "inputs/<workspace>/<uuid>.png").',
                ),
            },
          },
          async ({ key }) => executeOperation('assets.delete', { key }),
        );

        server.registerTool(
          'purge_job_outputs',
          {
            ...writeTool('Purge Job Output Media', {
              destructiveHint: true,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Permanently purge archived private output media bytes for a terminal workspace generation job while preserving job metadata and billing history. Destructive (requires generate scope).',
            inputSchema: {
              id: z
                .string()
                .uuid()
                .describe(
                  'Terminal workspace generation job UUID whose retained outputs should be purged.',
                ),
            },
          },
          async ({ id }) => executeOperation('jobs.purgeOutputs', { id }),
        );

        for (const ext of context.extensions ?? []) {
          ext.registerMcpTools?.({
            server,
            mode,
            publicUrl: context.publicUrl,
            authorizationHeader: request.headers.authorization,
            authenticate: async (scope = 'read') => {
              const principal = await context.authenticate(request.headers.authorization, scope);
              if (!isAcceptedResource(principal.oauthResource)) {
                throw Object.assign(new Error('Token audience does not match this MCP resource.'), {
                  statusCode: 401,
                  code: 'invalid_token',
                });
              }
              return principal;
            },
            formatResult: result,
            formatError: formatStatusError,
          });
        }

        server.registerTool(
          'inspect_video',
          {
            ...writeTool('Inspect Video Structure', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Analyze a workspace-owned private video server-side (zero local installs): probes dimensions/fps/duration/codecs, detects shot cuts, builds a keyframe contact sheet, detects audio beats, and extracts speech transcript when available. Includes up to 10 free preview inspections (<=120s, <=12 frames, 1 active) on unfunded workspaces before requiring credit, and spend-scaled daily quotas once funded (requires generate scope). Pass optional waitMs (0–25000) to wait inline.',
            inputSchema: {
              ...mediaInspectSchema.shape,
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Saved unique idempotency key (1–200 chars).'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional bounded wait in milliseconds (0–25000) via Prefer: wait.'),
            },
          },
          async ({ idempotencyKey, waitMs, ...input }) =>
            invoke(
              'media.inspect',
              input,
              idempotencyKey,
              waitMs && waitMs > 0
                ? { prefer: `wait=${Math.max(1, Math.ceil(waitMs / 1000))}` }
                : undefined,
            ),
        );

        server.registerTool(
          'prepare_video_clip',
          {
            ...writeTool('Prepare Video or Audio Clip', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Trim a video shot, extract a clean keyframe image, extract or normalize an audio stem, or run background cutout server-side from a workspace-owned asset or generation output, optionally registering the result as a ready private assetKey for subsequent generate calls (requires generate scope).',
            inputSchema: {
              ...mediaPrepareClipSchema.shape,
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Saved unique idempotency key (1–200 chars).'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional bounded wait in milliseconds (0–25000) via Prefer: wait.'),
            },
          },
          async ({ idempotencyKey, waitMs, ...input }) =>
            invoke(
              'media.prepareClip',
              input,
              idempotencyKey,
              waitMs && waitMs > 0
                ? { prefer: `wait=${Math.max(1, Math.ceil(waitMs / 1000))}` }
                : undefined,
            ),
        );

        server.registerTool(
          'render_composition',
          {
            ...writeTool('Render Video Composition', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Assemble and composite workspace-owned clips, audio tracks, and overlays into a private MP4 server-side. Supports fast mode="timeline" (FFmpeg concat/scale/audio mix) and headless mode="composition" (self-contained HTML + CSS Animations/WAAPI + SVG rendered deterministically with noNetwork=true and zero UI; GSAP and external scripts are disallowed). Requires generate scope.',
            inputSchema: {
              ...mediaRenderSchema.shape,
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Saved unique idempotency key (1–200 chars).'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional bounded wait in milliseconds (0–25000) via Prefer: wait.'),
            },
          },
          async ({ idempotencyKey, waitMs, ...input }) =>
            invoke(
              'media.render',
              input,
              idempotencyKey,
              waitMs && waitMs > 0
                ? { prefer: `wait=${Math.max(1, Math.ceil(waitMs / 1000))}` }
                : undefined,
            ),
        );

        server.registerTool(
          'diff_video',
          {
            ...writeTool('Diff Reference vs Candidate Video', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Compare a generated candidate video against a reference video server-side across aligned timestamps, returning duration delta, SSIM/PSNR metrics, and a side-by-side comparison contact sheet for visual QA (requires generate scope).',
            inputSchema: {
              ...mediaDiffSchema.shape,
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Saved unique idempotency key (1–200 chars).'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional bounded wait in milliseconds (0–25000) via Prefer: wait.'),
            },
          },
          async ({ idempotencyKey, waitMs, ...input }) =>
            invoke(
              'media.diff',
              input,
              idempotencyKey,
              waitMs && waitMs > 0
                ? { prefer: `wait=${Math.max(1, Math.ceil(waitMs / 1000))}` }
                : undefined,
            ),
        );

        server.registerTool(
          'check_blender_script',
          {
            ...writeTool('Check Blender Script', {
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }),
            description:
              'Try a Blender script that you wrote, before paying for its render. Free. Returns pictures of the video as one image, measured notes (text that is cut off, too small or never seen, an empty or black picture), and on an error the line and what to change. Repair the script and check again until it looks right. Then render it with generate, modelId "opengen/blender-render". Takes two to three minutes (requires generate scope). Workspaces that never had credit get 10 checks, others 50 a day.',
            inputSchema: {
              ...mediaCheckScriptSchema.shape,
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe('Unique key (1–200 chars). Use a new one for every changed script.'),
              waitMs: z
                .number()
                .int()
                .min(0)
                .max(25_000)
                .optional()
                .describe('Optional wait in milliseconds (0–25000). Then use media_task_get.'),
            },
          },
          async ({ idempotencyKey, waitMs, ...input }) =>
            scriptCheckReply(
              await invoke(
                'media.checkScript',
                input,
                idempotencyKey,
                waitMs && waitMs > 0
                  ? { prefer: `wait=${Math.max(1, Math.ceil(waitMs / 1000))}` }
                  : undefined,
              ),
            ),
        );

        server.registerTool(
          'world_session_create',
          {
            ...writeTool('Create Interactive World Session', {
              destructiveHint: true,
              idempotentHint: false,
              openWorldHint: true,
            }),
            description:
              'Reserve a bounded real-time interactive world session with deferred upstream start after checking get_model and estimate_cost (requires generate scope and explicit idempotencyKey). Reserves the conservative upper-bound wallet hold and concurrency slot without starting upstream GPU/token spend until the human opens the returned playgroundUrl (or connects via POST /v1/world-sessions/:id/signal). Unclaimed sessions expire at creatingExpiresAt and release 100% of the hold. Always include the returned playgroundUrl, reservedMicros, maxDurationSeconds, and creatingExpiresAt in your reply.',
            inputSchema: {
              modelId: z
                .string()
                .min(1)
                .max(160)
                .describe(
                  'Exact world model ID (e.g. "google/genie-4", "alibaba/abot-world-0", "minimax/h3-max-director").',
                ),
              input: z
                .looseObject({})
                .describe(
                  'Canonical world-session input object ({ prompt, maxDurationSeconds, resolution, firstFrame, references, worldPreset, ... }).',
                ),
              idempotencyKey: z
                .string()
                .min(1)
                .max(200)
                .describe(
                  'Stable caller-generated unique key (1–200 chars). Reuse only for the identical request.',
                ),
              billing: z
                .enum(['managed', 'byok'])
                .optional()
                .describe('Billing mode ("managed" or "byok").'),
              routeId: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe('Optional exact regional route ID.'),
              routing: z
                .looseObject({})
                .optional()
                .describe(
                  'Optional routing constraints ({ providerIds, endpointRegions, fallback, preference }).',
                ),
              maxCostMicros: z
                .number()
                .int()
                .nonnegative()
                .optional()
                .describe('Maximum managed spend ceiling in integer micro-USD.'),
              heartbeatTimeoutSeconds: z
                .number()
                .int()
                .min(10)
                .max(300)
                .optional()
                .describe('Optional idle heartbeat timeout in seconds (10–300, default 30).'),
              metadata: z
                .looseObject({})
                .optional()
                .describe('Optional private project/tags metadata ({ project?, tags? }).'),
            },
          },
          async ({ idempotencyKey, ...payload }) => {
            const res = await executeOperation(
              'worldSessions.create',
              { ...payload, operation: 'world-session' },
              idempotencyKey,
            );
            return formatWorldToolReply(
              res,
              formatWorldSessionPlainLine,
              projectWorldSessionDetail,
            );
          },
        );

        server.registerTool(
          'world_session_end',
          {
            ...writeTool('End Interactive World Session', {
              destructiveHint: true,
              idempotentHint: true,
              openWorldHint: true,
            }),
            description:
              'Immediately end an active or unclaimed creating interactive world session (POST /v1/world-sessions/:id/end) to stop upstream billing and release unused reserved credit back to the workspace (requires generate scope).',
            inputSchema: {
              id: z.string().uuid().describe('Existing world session UUID.'),
            },
          },
          async ({ id }) => {
            const res = await executeOperation('worldSessions.end', { id });
            return formatWorldToolReply(
              res,
              formatWorldSessionPlainLine,
              projectWorldSessionDetail,
            );
          },
        );
      }

      const normalizedAccept = normalizeMcpAcceptHeader(request.raw.headers.accept);
      const abortController = new AbortController();
      const abortOnDisconnect = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.once('aborted', abortOnDisconnect);
      reply.raw.once('close', abortOnDisconnect);
      const detachDisconnectListeners = () => {
        request.raw.off('aborted', abortOnDisconnect);
        reply.raw.off('close', abortOnDisconnect);
      };
      try {
        const webRequest = buildMcpWebRequest(
          request,
          publicOrigin,
          mcpPath,
          normalizedAccept,
          abortController.signal,
        );
        const OPERATION_NORMALIZED_TOOLS = new Set([
          'estimate_cost',
          'generate',
          'get_model',
          'find_models',
        ]);
        const normalizeMcpToolMessage = (message: unknown): unknown => {
          if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
          const record = message as Record<string, unknown>;
          if (
            record.method !== 'tools/call' ||
            !record.params ||
            typeof record.params !== 'object' ||
            Array.isArray(record.params)
          ) {
            return message;
          }
          const params = record.params as Record<string, unknown>;
          if (
            typeof params.name !== 'string' ||
            !OPERATION_NORMALIZED_TOOLS.has(params.name) ||
            !params.arguments ||
            typeof params.arguments !== 'object' ||
            Array.isArray(params.arguments)
          ) {
            return message;
          }
          const toolArgs = params.arguments as Record<string, unknown>;
          if (typeof toolArgs.operation !== 'string') return message;
          const canonicalOp = canonicalizeGenerationOperation(toolArgs.operation);
          if (canonicalOp === toolArgs.operation) return message;
          return {
            ...record,
            params: {
              ...params,
              arguments: {
                ...toolArgs,
                operation: canonicalOp,
              },
            },
          };
        };
        const normalizedRequestBody = Array.isArray(request.body)
          ? request.body.map(normalizeMcpToolMessage)
          : normalizeMcpToolMessage(request.body);
        const requestOptions =
          normalizedRequestBody === undefined ? undefined : { parsedBody: normalizedRequestBody };
        const legacy = await isLegacyRequest(webRequest, normalizedRequestBody);

        if (legacy) {
          if (hasUnsupportedMcpProtocolVersion(request.headers['mcp-protocol-version'])) {
            const rawVersion = Array.isArray(request.headers['mcp-protocol-version'])
              ? request.headers['mcp-protocol-version'].join(', ')
              : (request.headers['mcp-protocol-version'] ?? '');
            const safeVersion = rawVersion.replace(/[\r\n\t]/g, '').slice(0, 64);
            const corsHeaders = publicCorsHeaders(mcpPath) ?? {};
            for (const [key, value] of Object.entries(corsHeaders)) {
              reply.header(key, value);
            }
            return reply
              .code(400)
              .header('Cache-Control', 'no-store')
              .header('Vary', 'Authorization')
              .send({
                jsonrpc: '2.0',
                error: {
                  code: -32000,
                  message: `Bad Request: Unsupported protocol version: ${safeVersion} (supported versions: ${ALL_SUPPORTED_PROTOCOL_VERSIONS.join(', ')})`,
                },
                id: null,
              });
          }
          const unknownToolError = buildUnknownToolJsonRpcError(
            normalizedRequestBody,
            registeredToolNames,
          );
          if (unknownToolError) {
            if (canonicalLinkHeader) {
              reply.header('Link', canonicalLinkHeader);
            }
            return reply
              .code(200)
              .header('Cache-Control', 'no-store')
              .header('Vary', 'Authorization')
              .send(unknownToolError);
          }
          const transport = new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
            enableJsonResponse: !useSseProgress,
          });
          await server.connect(transport);
          const response = await transport.handleRequest(webRequest, requestOptions);
          await sendMcpWebResponse(reply, response, {
            sse: useSseProgress,
            pathname: mcpPath,
            extraHeaders: aliasResponseHeaders,
            onAbort: () => abortController.abort(),
            onComplete: () => {
              void transport.close().catch(() => {});
              void server.close().catch(() => {});
            },
          });
          return;
        }

        const handler = createMcpHandler(() => server, {
          legacy: 'reject',
          responseMode: useSseProgress ? 'sse' : 'auto',
        });
        const response = await handler.fetch(webRequest, requestOptions);
        await sendMcpWebResponse(reply, response, {
          sse: useSseProgress,
          pathname: mcpPath,
          extraHeaders: aliasResponseHeaders,
          onAbort: () => abortController.abort(),
          onComplete: () => {
            void handler.close().catch(() => {});
            void server.close().catch(() => {});
          },
        });
      } finally {
        detachDisconnectListeners();
      }
    };

  const mcpUnavailable = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply
      .code(405)
      .header('Allow', 'POST, OPTIONS')
      .header('Cache-Control', 'no-store')
      .send({ error: 'Use Streamable HTTP POST /mcp.' });
  const mcpDocsRedirect = (reply: FastifyReply) =>
    reply
      .header('Cache-Control', 'no-store')
      .header('Vary', MCP_URL_RESCUE_VARY_HEADER)
      .redirect('/docs/mcp', 308);
  const sseGone = (reply: FastifyReply) => {
    const payload = legacySseGonePayload(publicOrigin);
    return reply
      .code(410)
      .header('Cache-Control', 'no-store')
      .header('Vary', MCP_URL_RESCUE_VARY_HEADER)
      .header('Link', `<${payload.mcp_url}>; rel="alternate", <${payload.docs_url}>; rel="help"`)
      .send(payload);
  };

  app.post('/mcp', handleMcp('full'));
  app.get('/mcp', mcpUnavailable);
  app.delete('/mcp', mcpUnavailable);
  app.post('/mpc', handleMcp('full', { aliasPath: '/mpc' }));
  app.get('/mpc', async (request, reply) => {
    if (hasMcpClientRequestHeaders(request.headers)) {
      reply.header('Vary', MCP_URL_RESCUE_VARY_HEADER);
      return mcpUnavailable(request, reply);
    }
    return mcpDocsRedirect(reply);
  });
  app.delete('/mpc', mcpUnavailable);
  app.get('/sse', async (request, reply) => {
    if (isBrowserHtmlNavigation(request.headers)) {
      return mcpDocsRedirect(reply);
    }
    return sseGone(reply);
  });
  app.post('/sse', async (_request, reply) => sseGone(reply));
  app.delete('/sse', async (_request, reply) => sseGone(reply));
  app.post('/mcp/readonly', handleMcp('readonly'));
  app.get('/mcp/readonly', async (_request, reply) =>
    reply
      .code(405)
      .header('Allow', 'POST, OPTIONS')
      .send({ error: 'Use Streamable HTTP POST /mcp/readonly.' }),
  );
}
