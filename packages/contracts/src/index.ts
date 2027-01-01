export type {
  JobAttribution,
  GenerationMetadata,
  DeliveryStatus,
  CancellationState,
  JobAlternativeRoute,
  JobError,
  JobErrorReason,
  JobErrorBillingStatus,
  JobProgress,
  JobStatusView,
  JobHistoryQuery,
  JobHistoryPage,
  OwnedAssetState,
  OwnedAssetView,
  OwnedAssetMediaPrefix,
  OwnedAssetListQuery,
  OwnedAssetListPage,
  JobOutputsPurgeResult,
  JobTypicalDurationSeconds,
  ActiveJobPollGuidance,
  CancellationUnconfirmedDetails,
} from './core-types';
export {
  inferModalityFromOperation,
  typicalDurationForOperation,
  jobErrorReasons,
  jobErrorBillingStatuses,
} from './core-types';
import type { GenerationRequest } from './generation-types';
export { canonicalModelId } from './model-identity';
export const keyScopes = [
  'read',
  'generate',
  'keys:write',
  'policies:write',
  'connections:write',
  'webhooks:write',
  'members:write',
  'feedback:write',
] as const;
export type KeyScope = (typeof keyScopes)[number];
export * from './audio';
export * from './lifecycle';
export type Operation =
  | import('./audio').AudioTask
  | 'text-to-image'
  | 'image-edit'
  | 'image-upscale'
  | 'background-remove'
  | 'text-to-video'
  | 'image-to-video'
  | 'reference-to-video'
  | 'video-edit'
  | 'video-extend'
  | 'code-to-video'
  | 'text-to-audio'
  | 'text-to-speech'
  | 'text-to-3d'
  | 'image-to-3d'
  | '3d-retexture'
  | '3d-rig'
  | 'world-session';
export type Fidelity = 'native' | 'upscaled' | 'unknown';
export type DeploymentScope =
  'regional' | 'mainland-china' | 'international' | 'global' | 'undisclosed';
export interface Source {
  url: string;
  checkedAt: string;
  note?: string;
}
export interface Provider {
  id: string;
  name: string;
  website: string;
}
export interface Deployment {
  id: string;
  providerId: string;
  name: string;
  endpointRegion: string;
  scope: DeploymentScope;
  processingRegions: string[] | null;
  storageRegions: string[] | null;
  endpointTemplate: string | null;
  credentialEnv: string | null;
  endpointEnv?: string | null;
  source: Source;
}
export interface Model {
  id: string;
  name: string;
  creator: string;
  /** Serving providers operated by this exact variant's author; independent of route verification. */
  authorProviderIds: string[];
  familyId: string;
  modality: 'image' | 'video' | 'audio' | '3d' | 'world';
  audioCapabilities?: import('./audio').AudioCapability[];
  lifecycle?: import('./lifecycle').ModelLifecycle;
  aliases: string[];
  openness: 'closed' | 'open-weights';
  license: string;
  source: Source;
  description: string;
}
/** Original model/series provider. Separate from individual regional serving deployments. */
export interface ModelProvider {
  id: string;
  name: string;
  website: string;
  description: string;
  parentProviderId?: string;
  /** @deprecated Use parentProviderId. */
  parentCompanyId?: string;
}
/** @deprecated Use ModelProvider. */
export type Company = ModelProvider;
/** Public series membership; exact model identities remain unchanged for execution. */
export interface ModelSeries {
  id: string;
  providerId: string;
  /** @deprecated Use providerId. */
  companyId: string;
  name: string;
  description: string;
  /** Ordered with the default variant first. */
  modelIds: string[];
}
export interface Rate {
  resolution: string;
  operation?: Operation;
  unit: 'image' | 'output-second' | 'character-1k' | 'megapixel' | 'model' | 'session-second';
  usdMicros: number;
  note?: string;
}
/** Optional route-specific feature discriminator when one variant/deployment splits capabilities beyond Operation. */
export interface RouteFeature {
  /** Stable lowercase slug unique within (modelId, deploymentId, operations), e.g. 'layers', 'audio-stems'. */
  id: string;
  /** Plain-language feature label shown across catalog UI, CLI and discovery. */
  label: string;
  /** Optional short scope note describing what this route powers or restricts. */
  summary?: string;
}
export interface RouteAlias {
  /** Legacy split or provider-endpoint route ID, e.g. 'fal-undisclosed/bytedance/seedance-2.5/image-to-video'. */
  id: string;
  /** Canonical unified route ID, e.g. 'fal-undisclosed/bytedance-seedance-2.5'. */
  routeId: string;
  /** Optional operation bound to this alias; prevents silently executing a conflicting operation. */
  operation?: Operation;
}
export interface RoutePublishedPricing {
  summary: string;
  source: Source;
  conditions: string[];
  /** Published per-output prices for comparison only. */
  outputRates?: Array<
    Rate & {
      approximate?: true;
      quality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    }
  >;
}
export interface RouteOperationCapabilities {
  resolutions?: string[];
  durations?: number[];
  pricingSource?: Source;
  source?: Source;
  publishedPricing?: RoutePublishedPricing;
}
export interface Route {
  id: string;
  modelId: string;
  deploymentId: string;
  upstreamModelId: string;
  /** Explicit per-operation upstream endpoint mapping when a serving provider splits endpoints by operation. */
  upstreamEndpoints?: Partial<Record<Operation, string>>;
  /** Provider-specific display label; exact variant identity remains modelId. */
  providerModelName?: string;
  operations: Operation[];
  /** Optional sub-operation feature identity when sibling routes share an operation on one deployment. */
  feature?: RouteFeature;
  resolutions: string[];
  durations: number[];
  /** Optional per-operation narrower capability bounds, sources or tariffs wrapped under one canonical route. */
  operationCapabilities?: Partial<Record<Operation, RouteOperationCapabilities>>;
  fidelity: Fidelity;
  adapter:
    | 'alibaba'
    | 'byteplus'
    | 'fal'
    | 'replicate'
    | 'openai'
    | 'xai'
    | 'minimax'
    | 'google'
    | 'runway'
    | 'pika'
    | 'kling'
    | 'bfl'
    | 'elevenlabs'
    | 'atlascloud'
    | 'meta'
    | 'opengen'
    | null;
  status: 'documented' | 'live-verified' | 'retired';
  /** Set when the provider has announced that it removes this route. */
  retirement?: import('./lifecycle').RouteRetirement;
  /** Configuration covered by a live generation and delivery test. */
  liveVerification?: {
    checkedAt: string;
    /** Primary operation retained for clients reading the original single-operation field. */
    operation: Operation;
    /** Operations verified at this same resolution, duration and date. */
    operations?: [Operation, ...Operation[]];
    resolution: string;
    /** Verified output duration in seconds for video routes; omitted for image routes. */
    duration?: number;
  };
  rates: Rate[];
  /** Informational provider tariff only; never participates in execution, admission or settlement. */
  publishedPricing?: RoutePublishedPricing;
  pricingSource: Source;
  source: Source;
  /** Reviewed public supplier privacy disclosure (unknown residency, logs, retention, and ZDR stay null). */
  privacyDisclosure?: import('./privacy').PublicPrivacyDisclosure;
}
export interface Catalog {
  providers: Provider[];
  deployments: Deployment[];
  models: Model[];
  routes: Route[];
  /** Dedicated alias table mapping retired/provider-specific route IDs to canonical unified routes. */
  routeAliases?: RouteAlias[];
}
export interface RoutingPolicy {
  modelIds?: string[];
  modelProviderExceptions?: { modelId: string; providerIds: string[] }[];
  authorOnly?: boolean;
  providerIds?: string[];
  deploymentIds?: string[];
  endpointRegions?: string[];
  processingRegions?: string[];
  processingScopes?: DeploymentScope[];
  fidelity?: 'any' | 'native';
  preference?: 'cost' | 'speed' | 'reliability';
  fallback?: boolean;
}
export interface GenerationFeeTerms {
  policyId: string;
  policyVersion: number;
  service: 'direct' | 'smart';
  basisPoints: number;
}
export interface GenerationFeeEstimate {
  providerEstimateMicros: number | null;
  nominalFeeEstimateMicros: number | null;
  customerEstimateMicros: number | null;
}
export interface GenerationFeeSettlement extends GenerationFeeTerms {
  costStatus: 'verified' | 'published-tariff' | 'no-upstream-charge';
  providerCostMicros: number;
  customerProviderDebitMicros: number;
  nominalFeeMicros: number;
  collectedFeeMicros: number;
  waivedFeeMicros: number;
  operatorOverrunMicros: number;
  customerTotalMicros: number;
}
export type GenerationFeeView =
  (GenerationFeeTerms & { costStatus: 'pending' }) | GenerationFeeSettlement;
export interface AppliedRoutePromotion {
  id: string;
  kind: 'free-generations' | 'percent-discount';
  label: string;
  discountPercent: number;
  listCostMicros: number;
  effectiveCostMicros: number;
  discountMicros: number;
  freeUnits?: number;
  remainingFreeUnits?: number;
  quotaLimit?: number;
}
export interface RouteCandidate {
  billing?: GenerationFeeEstimate;
  promotion?: AppliedRoutePromotion;
  issues?: import('./generation-types').GenerationIssue[];
  routeId: string;
  deploymentId: string;
  providerId: string;
  endpointRegion: string;
  scope: DeploymentScope;
  /** Operations advertised by this route; clarifies why a feature-specific route is eligible or excluded. */
  operations?: Operation[];
  /** Optional sub-operation feature identity declared by this route. */
  feature?: RouteFeature;
  estimatedCostMicros: number | null;
  currency: 'USD';
  executable: boolean;
  reason: string | null;
  source: Source;
  notices: string[];
}
export interface GenerationPlan {
  billing?: GenerationFeeTerms;
  appliedPromotion?: AppliedRoutePromotion;
  /** Internal conservative wallet hold in micro-USD; stripped from external estimate API/MCP responses. */
  reservationMicros?: number | null;
  /** Internal per-candidate conservative holds in micro-USD; stripped from external estimate API/MCP responses. */
  candidateReservationMicros?: Record<string, number>;
  modelId: string;
  operation: Operation;
  candidates: RouteCandidate[];
  selectedRouteId: string | null;
  estimateOnly: true;
  notices: string[];
}
export interface C2paVerification {
  status: 'trusted' | 'valid' | 'invalid' | 'absent' | 'unknown' | 'unavailable';
  checkedAt: string;
  sha256: string;
  tool: 'c2patool';
  validationCodes: string[];
  reason?: string;
  manifestLabel?: string;
  signer?: string;
  reportSha256?: string;
}
export interface OutputAsset {
  stem?: 'vocals' | 'music' | 'effects' | 'other';
  /** Stable original receipt slot for owned reuse, independent of this output's array position. */
  outputIndex?: number;
  sha256?: string;
  byteLength?: number;
  c2pa?: C2paVerification;
  /** Private object key; authenticated job reads mint a fresh short-lived URL. */
  storageKey?: string;
  url: string;
  mediaType: string;
  fidelity: 'unverified';
  expiresAt?: string;
}
export type JobStatus =
  'queued' | 'submitting' | 'running' | 'submission-unknown' | 'succeeded' | 'failed' | 'cancelled';
export interface Job {
  billing?: GenerationFeeView;
  progress?: import('./core-types').JobProgress | null;
  structuredError?: import('./core-types').JobError | null;
  attribution?: import('./core-types').JobAttribution | null;
  metadata?: import('./core-types').GenerationMetadata;
  deliveryStatus?: import('./core-types').DeliveryStatus;
  deliveryErrors?: { index: number; code: string }[];
  outputsPurgedAt?: string | null;
  /** Customer-safe indicator that a provider draft token is recorded and eligible for draftJobId finalization (never exposes the raw provider token). */
  draftFinalizable?: boolean;
  cancellationState?: import('./core-types').CancellationState;
  cancellationRequestedAt?: string | null;
  id: string;
  workspaceId: string;
  status: JobStatus;
  input: GenerateInput;
  routeId: string;
  deploymentId: string;
  upstreamId: string | null;
  outputs: OutputAsset[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
  reservedMicros: number;
  settledMicros: number | null;
  attemptCount: number;
}
export interface RouteMetrics {
  /** Final-route job observations are separate from provider-attempt observations. */
  jobSampleCount?: number;
  /** Delivery counts consider upstream-succeeded final-route jobs only. */
  deliveryAvailableJobCount?: number;
  deliveryFailedJobCount?: number;
  /** Includes pending/partial/unverified or legacy available without current owned-receipt proof. */
  deliveryUnresolvedJobCount?: number;
  /** Receipt-confirmed complete owned delivery with a recorded finite, nonnegative creation-to-delivery span. */
  endToEndSampleCount?: number;
  /** No customer/internal/benchmark cohort is inferred from actor, project or labels. */
  trafficProvenance?: 'mixed-unclassified';
  /** Creation to recorded available owned delivery; never provider completion as a substitute. */
  p50EndToEndMs?: number | null;
  p95EndToEndMs?: number | null;
  technicalOutcomeCount?: number;
  configuration?: { operation: Operation; resolution?: string; duration?: number | 'auto' };
  routeId: string;
  /** Provider-attempt observations; distinct from final-job owned-delivery counts. */
  sampleCount: number;
  succeeded: number;
  failed: number;
  unresolved: number;
  unclassifiedFailures: number;
  /** Provider-attempt technical outcomes only; never output delivery or overall job success. */
  technicalSuccessRate: number | null;
  p50CompletionMs: number | null;
  p75CompletionMs: number | null;
  p90CompletionMs: number | null;
  p95CompletionMs: number | null;
  p99CompletionMs: number | null;
  window: string;
  /** Measurement origin/region only; this field does not establish benchmark traffic. */
  benchmarkOrigin: string;
}

export const WORKER_DRAIN_DEFAULT_TTL_SECONDS = 180;
export const WORKER_DRAIN_MAX_TTL_SECONDS = 300;

export interface WorkerDrainInput {
  action: 'drain' | 'resume';
  ttlSeconds?: number;
  reason?: string;
}

export interface WorkerDrainState {
  draining: boolean;
  drainUntil: string | null;
  reason: string | null;
  updatedAt: string | null;
  inFlight: {
    submittingJobs: number;
    runningMediaTasks: number;
    total: number;
  };
}

export { operationTargets, operationRequest, type OperationId } from './operations';

export {
  agentSkill,
  agentEntry,
  imageToVideoGuide,
  featureSkill,
  featureSkillSlugs,
  skillBySlug,
  skillCatalog,
  type SkillSummary,
} from './onboarding';

export {
  generationWebhookEvents,
  defaultGenerationWebhookEvents,
  worldSessionWebhookEvents,
} from './generation-types';
export type {
  AssetRef,
  ReferenceType,
  MediaReference,
  Keyframe,
  GenerationShot,
  GenerationElement,
  GenerationArguments,
  GenerationWebhookEvent,
  WorldSessionWebhookEvent,
  WorldSessionCapabilities,
  GenerationRequest,
  ReverseVideoPolicy,
  GenerationIssue,
  GenerationCapabilities,
  GenerationDefinition,
  GenerationProfile,
  GenerationExamples,
} from './generation-types';
export type GenerateInput = GenerationRequest;

export * from './catalog-discovery';
export * from './route-features';
export * from './pricing';
export * from './privacy';
export * from './collections';
export * from './mcp-accept';
export * from './mcp-connections';
export * from './device-sign-in';
export * from './media-tasks';
export * from './code-video-options';
export { OWN_SCRIPT_MODEL } from './code-video-models';
export { reverseVideoInstructions } from './reverse-video';
export { blenderVideoPrompt, type BlenderVideoWish } from './blender-video';
export * from './world-sessions';

export type { DoctorReport, DoctorBlocker, WorkspaceReadiness } from './doctor';

export type * from './comparison';
export type * from './preview-models';
