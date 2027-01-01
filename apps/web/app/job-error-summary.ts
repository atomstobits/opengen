import {
  resolveCatalogRoute,
  type Catalog,
  type GenerateInput,
  type Job,
  type JobError,
  type JobErrorBillingStatus,
  type JobErrorReason,
} from '@media-router/contracts';
import { validatePlaygroundRequest } from './playground-request';
import { formatDeploymentLabel } from './route-identity';

const usdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatUsdMicros(micros: number): string {
  return `$${usdFormatter.format(micros / 1_000_000)}`;
}

const reasonHeadlines: Record<JobErrorReason, string> = {
  content_policy: 'Content safety restriction',
  output_moderated: 'Output filtered by safety check',
  human_face_restricted: 'Human faces not supported on this route',
  invalid_input: 'Input not accepted',
  unsupported_aspect_ratio: 'Unsupported aspect ratio',
  unsupported_resolution: 'Unsupported resolution',
  unsupported_duration: 'Unsupported duration',
  unsupported_voice: 'Unsupported voice preset',
  unsupported_media_format: 'Unsupported media format',
  media_dimensions_out_of_range: 'Input media dimensions out of range',
  media_duration_out_of_range: 'Input media duration out of range',
  media_file_too_large: 'Input file too large',
  media_download_failed: 'Could not read input media',
  mesh_invalid: '3D mesh not accepted',
  prompt_too_long: 'Prompt exceeds length limit',
  task_type_mismatch: 'Prompt does not match operation',
  asset_ingestion_failed: 'Could not prepare input media',
  draft_expired: 'Source draft expired',
  route_unavailable: 'Route temporarily unavailable',
  rate_limited: 'Route temporarily rate-limited',
  service_overloaded: 'Route temporarily overloaded',
  execution_timeout: 'Generation timed out',
  execution_failed: 'Model execution error',
  byok_credentials_invalid: 'Provider API key rejected',
  byok_quota_exceeded: 'Provider account quota exceeded',
  delivery_failed: 'Output delivery failed',
  delivery_expired: 'Generated output expired',
  delivery_unavailable: 'Output delivery delayed',
  status_unavailable: 'Status check delayed',
  capacity_full: 'Waiting for capacity',
  input_preparation_unavailable: 'Preparing inputs',
  start_deadline_exceeded: 'Queue deadline expired',
  cancelled: 'Generation cancelled',
  interrupted: 'Generation interrupted',
  outcome_pending: 'Confirming outcome',
  byok_outcome_unknown: 'Provider confirmation timed out',
};

const codeFallbackHeadlines: Record<string, string> = {
  provider_policy_rejected: 'Content safety restriction',
  policy_rejected: 'Policy restriction',
  provider_invalid_input: 'Input not accepted',
  invalid_input: 'Invalid request',
  provider_failed: 'Generation error',
  delivery_failed: 'Output delivery failed',
  delivery_expired: 'Generated output expired',
  job_interrupted: 'Generation interrupted',
  job_cancelled: 'Generation cancelled',
  submission_unknown: 'Confirming outcome',
  provider_outcome_unknown: 'Confirming outcome',
  byok_submission_unknown: 'Provider confirmation timed out',
};

const fieldLabels: Record<string, string> = {
  'input.prompt': 'Prompt',
  'input.negativePrompt': 'Negative prompt',
  'input.resolution': 'Resolution',
  'input.duration': 'Duration',
  'input.aspectRatio': 'Aspect ratio',
  'input.size': 'Output size',
  'input.count': 'Count',
  'input.seed': 'Seed',
  'input.audio': 'Audio',
  'input.firstFrame': 'First frame',
  'input.lastFrame': 'Last frame',
  'input.references': 'Reference media',
  'input.sourceVideo': 'Source video',
  'input.sourceMesh': 'Source 3D mesh',
  'input.sourceAudio': 'Source audio',
  'input.voice': 'Voice',
  'input.mask': 'Mask',
  'input.outputFormat': 'Output format',
  'input.faceCount': 'Face count',
  'input.topology': 'Topology',
  'input.geometryQuality': 'Geometry quality',
  'input.textureResolution': 'Texture resolution',
  'input.pose': 'Pose',
};

export interface JobErrorSummary {
  headline: string;
  message: string;
  billingBadge: string | null;
  billingTone: 'neutral' | 'warn' | 'danger';
  fieldLabel: string | null;
  fieldCode: string | null;
  alternativeRouteLabel: string | null;
  alternativeRouteId: string | null;
  alternativeRoutePrice: string | null;
  canEditRequest: boolean;
}

function deriveBillingStatus(
  job: Pick<Job, 'input' | 'reservedMicros' | 'settledMicros' | 'status' | 'structuredError'>,
): JobErrorBillingStatus | undefined {
  if (job.structuredError?.billingStatus) return job.structuredError.billingStatus;
  if (job.input.billing === 'byok' || job.structuredError?.code === 'byok_submission_unknown') {
    return 'byok_provider_billed';
  }
  if (job.settledMicros === 0) return 'not_charged';
  if (typeof job.settledMicros === 'number' && job.settledMicros > 0) return 'charged';
  if (job.settledMicros === null && job.reservedMicros > 0) return 'hold_pending';
  if (
    job.settledMicros === null &&
    job.reservedMicros === 0 &&
    (job.status === 'failed' || job.status === 'cancelled')
  ) {
    return 'not_charged';
  }
  return undefined;
}

function cleanBrowserMessage(error: JobError | null | undefined, fallback: string): string {
  const raw = error?.message || fallback;
  if (!error?.alternativeRoute) return raw;
  // Browser surfaces render a structured route-switch action instead of CLI idempotencyKey text.
  return raw
    .replace(
      /\s*Try alternative route "[^"]+"(?:\s*\([^)]*\))?\s+with a new idempotencyKey\.?$/,
      '',
    )
    .trim();
}

export function buildJobErrorSummary(
  job: Pick<
    Job,
    | 'status'
    | 'deliveryStatus'
    | 'error'
    | 'structuredError'
    | 'reservedMicros'
    | 'settledMicros'
    | 'input'
  >,
  catalog?: Catalog,
  options?: {
    formatRoute?: (routeId: string) => string | null;
  },
): JobErrorSummary | null {
  const structured = job.structuredError ?? null;
  if (!structured && !job.error) return null;

  const headline =
    (structured?.reason ? reasonHeadlines[structured.reason] : undefined) ??
    (structured?.code ? codeFallbackHeadlines[structured.code] : undefined) ??
    'Generation could not be completed';

  const billingStatus = deriveBillingStatus(job);
  let billingBadge: string | null = null;
  let billingTone: 'neutral' | 'warn' | 'danger' = 'neutral';
  if (billingStatus === 'not_charged') {
    billingBadge = 'Not charged ($0.00)';
    billingTone = 'neutral';
  } else if (billingStatus === 'hold_pending') {
    billingBadge = 'Credit hold pending confirmation';
    billingTone = 'warn';
  } else if (billingStatus === 'charged') {
    billingBadge =
      typeof job.settledMicros === 'number' && job.settledMicros > 0
        ? `Charged ${formatUsdMicros(job.settledMicros)}`
        : 'Charged';
    billingTone = 'danger';
  } else if (billingStatus === 'byok_provider_billed') {
    billingBadge = 'Provider account billing · OpenGen $0.00';
    billingTone = 'neutral';
  }

  const fieldCode = structured?.field ?? null;
  const fieldLabel = fieldCode ? (fieldLabels[fieldCode] ?? fieldCode) : null;

  const alt = structured?.alternativeRoute ?? null;
  let alternativeRouteLabel: string | null = null;
  if (alt) {
    const customLabel = options?.formatRoute?.(alt.routeId);
    if (customLabel) {
      alternativeRouteLabel = customLabel;
    } else if (catalog) {
      const resolved = resolveCatalogRoute(catalog, alt.routeId)?.route;
      const deployment = resolved
        ? catalog.deployments.find((item) => item.id === resolved.deploymentId)
        : undefined;
      const provider = deployment
        ? catalog.providers.find((item) => item.id === deployment.providerId)
        : undefined;
      alternativeRouteLabel = deployment
        ? formatDeploymentLabel(deployment, provider)
        : alt.routeId;
    } else {
      alternativeRouteLabel = alt.routeId;
    }
  }
  const alternativeRoutePrice =
    alt && alt.estimatedCostMicros !== null ? formatUsdMicros(alt.estimatedCostMicros) : null;

  return {
    headline,
    message: cleanBrowserMessage(structured, job.error ?? ''),
    billingBadge,
    billingTone,
    fieldLabel,
    fieldCode,
    alternativeRouteLabel,
    alternativeRouteId: alt?.routeId ?? null,
    alternativeRoutePrice,
    canEditRequest: structured?.recovery === 'edit_request',
  };
}

/**
 * Builds a schema-valid pinned recovery draft for a suggested alternative route.
 * Disables provider fallback and drops conflicting supplier/region/deployment pins so
 * switching from an unpinned fallback-enabled job always produces an estimable, submittable draft.
 */
export function buildAlternativeRouteDraft(
  sourceInput: GenerateInput,
  targetRouteId: string,
  catalog: Catalog,
): GenerateInput {
  const { fallback: _sourceFallback, ...sourceRouting } = sourceInput.routing ?? {};
  const validated = validatePlaygroundRequest(
    {
      ...sourceInput,
      routing: Object.keys(sourceRouting).length > 0 ? sourceRouting : undefined,
    },
    catalog,
    sourceInput.modelId,
  );
  const {
    providerIds: _providers,
    endpointRegions: _regions,
    deploymentIds: _deployments,
    fallback: _fallback,
    ...otherRouting
  } = validated.routing ?? {};
  const candidate: GenerateInput = {
    ...validated,
    routeId: targetRouteId,
    ...(Object.keys(otherRouting).length > 0
      ? { routing: { ...otherRouting, fallback: false } }
      : { routing: undefined }),
  };
  return validatePlaygroundRequest(candidate, catalog, sourceInput.modelId);
}
