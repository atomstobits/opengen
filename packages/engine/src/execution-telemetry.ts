import {
  jobErrorBillingStatuses,
  jobErrorReasons,
  type JobAlternativeRoute,
  type JobError as CoreJobError,
  type JobErrorBillingStatus,
  type JobErrorReason,
  type JobProgress as CoreJobProgress,
} from '@media-router/contracts';

/**
 * The execution boundary accepts observations, never raw provider response bags.
 * Optional observation extensions remain implementation-local until integration
 * promotes them. Neither a read retry nor telemetry authorizes submission.
 */
export type JobErrorCategory = CoreJobError['category'];
export type JobRecovery = CoreJobError['recovery'];
export type JobErrorBillingMode = 'managed' | 'byok';

export const JOB_ERROR_REASONS = jobErrorReasons;
export const JOB_ERROR_BILLING_STATUSES = jobErrorBillingStatuses;

const errorDefinitions = {
  input_preparation_unavailable: {
    category: 'technical',
    message:
      'Input media is not yet ready for dispatch. Keep checking this queued job while OpenGen retries preparation.',
    retryable: true,
    recovery: 'same_job',
  },
  invalid_input: {
    category: 'invalid_input',
    message: 'One or more request parameters are unsupported or invalid.',
    retryable: false,
    recovery: 'edit_request',
  },
  policy_rejected: {
    category: 'policy',
    message:
      'This request was blocked by content or governance policy. Adjust your prompt or input media.',
    retryable: false,
    recovery: 'edit_request',
  },
  submission_rejected: {
    category: 'unknown',
    message: 'This generation request could not be accepted. Check your parameters and try again.',
    retryable: false,
    recovery: 'edit_request',
  },
  submission_unknown: {
    category: 'unknown',
    message:
      'OpenGen is confirming whether this request was accepted before updating your credit hold. Keep this job ID and wait for confirmation before submitting again.',
    retryable: false,
    recovery: 'operator',
  },
  byok_submission_unknown: {
    category: 'unknown',
    message:
      'Provider acceptance could not be confirmed before timeout for this BYOK request. No automatic retry was sent and OpenGen charged $0; check your provider account before submitting a new request.',
    retryable: false,
    recovery: 'none',
  },
  status_unavailable: {
    category: 'technical',
    message: 'Generation status is temporarily unavailable. Keep checking this same job.',
    retryable: true,
    recovery: 'same_job',
  },
  provider_failed: {
    category: 'technical',
    message: 'Generation failed due to a temporary model execution error.',
    retryable: false,
    recovery: 'operator',
  },
  provider_policy_rejected: {
    category: 'policy',
    message:
      'This request was blocked under content safety policy. Adjust your prompt or input media.',
    retryable: false,
    recovery: 'edit_request',
  },
  provider_invalid_input: {
    category: 'invalid_input',
    message:
      'One or more input parameters or media assets were not accepted by this model. Check the model schema and adjust your request.',
    retryable: false,
    recovery: 'edit_request',
  },
  provider_outcome_unknown: {
    category: 'unknown',
    message:
      'OpenGen is still confirming the outcome of this generation before finalizing your credit hold. Keep this job ID and wait for confirmation.',
    retryable: false,
    recovery: 'operator',
  },
  delivery_failed: {
    category: 'technical',
    message:
      'Generation finished, but OpenGen could not verify or deliver the output file. Contact support with this job ID rather than submitting a duplicate request.',
    retryable: false,
    recovery: 'operator',
  },
  delivery_expired: {
    category: 'technical',
    message:
      'The generated output expired before OpenGen could deliver it. Contact support with this job ID rather than submitting a duplicate request.',
    retryable: false,
    recovery: 'operator',
  },
  delivery_unavailable: {
    category: 'technical',
    message: 'Output delivery is temporarily unavailable. Keep checking this same job.',
    retryable: true,
    recovery: 'same_job',
  },
  credentials_unavailable: {
    category: 'technical',
    message:
      'The provider connection for this job is temporarily unavailable and needs attention before resuming.',
    retryable: false,
    recovery: 'operator',
  },
  capacity_full: {
    category: 'technical',
    message:
      'Generation capacity is currently full. This queued job will dispatch once capacity opens.',
    retryable: true,
    recovery: 'same_job',
  },
  start_deadline_exceeded: {
    category: 'technical',
    message: 'The queue-start deadline expired before this generation was dispatched.',
    retryable: false,
    recovery: 'none',
  },
  draft_expired: {
    category: 'invalid_input',
    message: 'The source draft expired before dispatch and can no longer be finalized.',
    retryable: false,
    recovery: 'none',
  },
  job_interrupted: {
    category: 'technical',
    message: 'This generation was interrupted before completion and produced no output.',
    retryable: false,
    recovery: 'none',
  },
  job_cancelled: {
    category: 'technical',
    message: 'This generation was cancelled before completion.',
    retryable: false,
    recovery: 'none',
  },
} as const satisfies Record<
  string,
  { category: JobErrorCategory; message: string; retryable: boolean; recovery: JobRecovery }
>;

export type JobErrorCode = keyof typeof errorDefinitions;
export interface JobError extends CoreJobError {
  code: JobErrorCode;
  category: JobErrorCategory;
  reason: JobErrorReason;
  billingStatus?: JobErrorBillingStatus;
  message: string;
  /** Retry a read/recovery of this same job only; never a paid-submit instruction. */
  retryable: boolean;
  recovery: JobRecovery;
  field?: string;
  providerCode?: string;
  alternativeRoute?: JobAlternativeRoute;
}

// A syntactically bounded string can still contain a prompt or credential. These
// are explicit known code labels, not a regex that would accept arbitrary text.
const providerCodes = new Set([
  'invalid_request_error',
  'invalid_request',
  'content_policy_violation',
  'rate_limit_exceeded',
  'insufficient_quota',
  'authentication_error',
  'invalid_api_key',
  'task_not_found',
  'internal_error',
  'service_unavailable',
  'timeout',
  'cancelled',
  'unsupported_aspect_ratio',
  'unsupported_resolution',
  'unsupported_duration',
  'unsupported_voice',
  'media_dimensions_out_of_range',
  'media_download_failed',
  'media_duration_out_of_range',
  'mesh_invalid',
  'task_type_mismatch',
  'media_file_too_large',
  'unsupported_media_format',
  'prompt_too_long',
  'real_human_face_restricted',
  'output_moderated',
  'asset_ingestion_failed',
  'provider_rate_limited',
  'provider_overloaded',
  'INVALID_REQUEST',
  'CONTENT_POLICY_VIOLATION',
  'RATE_LIMIT_EXCEEDED',
  'INSUFFICIENT_QUOTA',
  'AUTHENTICATION_ERROR',
  'TASK_NOT_FOUND',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
  'TIMEOUT',
  'CANCELLED',
]);
const fields = new Set([
  'modelId',
  'operation',
  'routeId',
  'deploymentId',
  'input',
  'input.prompt',
  'input.negativePrompt',
  'input.resolution',
  'input.duration',
  'input.aspectRatio',
  'input.count',
  'input.seed',
  'input.audio',
  'input.firstFrame',
  'input.lastFrame',
  'input.references',
  'input.sourceVideo',
  'input.sourceMesh',
  'input.voice',
  'input.sourceAudio',
  'input.mask',
  'input.outputFormat',
  'input.watermark',
  'input.draft',
  'input.size',
  'input.speed',
  'input.background',
  'input.quality',
  'input.systemPrompt',
  'input.faceCount',
  'input.topology',
  'input.geometryQuality',
  'input.textureResolution',
  'input.pose',
]);

const AUTH_PROVIDER_CODES = new Set([
  'authentication_error',
  'AUTHENTICATION_ERROR',
  'invalid_api_key',
]);

const QUOTA_PROVIDER_CODES = new Set(['insufficient_quota', 'INSUFFICIENT_QUOTA']);

// Closed-set actionable messages keyed only by allowlisted providerCode values.
// Never echo raw provider text, never claim a refund, and never authorize blind paid retries.
const invalidProviderCodeMessages: Record<string, string> = {
  unsupported_aspect_ratio:
    'The requested aspect ratio is not supported on this route. Choose a supported aspectRatio or use auto.',
  unsupported_resolution:
    'The requested resolution is not supported on this route. Choose a supported resolution tier.',
  unsupported_duration:
    'The requested duration is not supported on this route. Adjust input.duration to a supported length.',
  unsupported_voice:
    'The requested voice ID is not supported on this route. Choose a supported voice preset.',
  media_dimensions_out_of_range:
    'An input media asset was not accepted because its pixel dimensions or aspect ratio are out of range. Crop, pad, or resize the input media (not input.aspectRatio) before editing the request.',
  media_download_failed:
    'One or more input media URLs could not be downloaded. Verify that the asset is uploaded or publicly reachable over HTTPS.',
  media_duration_out_of_range:
    'An input audio or video asset was not accepted because its duration is out of range for this model.',
  mesh_invalid:
    'The input 3D mesh was not accepted by this model. Check that input.sourceMesh is a valid, supported .glb mesh before editing the request.',
  task_type_mismatch:
    'The prompt did not match this operation. Use video-edit or video-extend to change or continue a video, or reword the prompt.',
  media_file_too_large: 'An input media asset exceeds the file-size limit for this model.',
  unsupported_media_format: 'An input or output media format is not supported on this route.',
  prompt_too_long: 'The prompt exceeds this model’s length limit. Shorten input.prompt.',
  asset_ingestion_failed:
    'One or more input media assets could not be processed before generation started. Verify the input media format and dimensions.',
};

const policyProviderCodeMessages: Record<string, string> = {
  real_human_face_restricted:
    'Realistic human faces are not permitted on this route. Adjust your prompt or reference images.',
  output_moderated:
    'The generated output was withheld under content safety filtering. Adjust your prompt or input media.',
  content_policy_violation:
    'This request was blocked under content safety policy. Adjust your prompt or input media.',
  CONTENT_POLICY_VIOLATION:
    'This request was blocked under content safety policy. Adjust your prompt or input media.',
};

const technicalProviderCodeMessages: Record<string, string> = {
  provider_rate_limited: 'This route is temporarily rate-limited.',
  rate_limit_exceeded: 'This route is temporarily rate-limited.',
  RATE_LIMIT_EXCEEDED: 'This route is temporarily rate-limited.',
  provider_overloaded: 'This route is temporarily overloaded or unavailable.',
  service_unavailable: 'This route is temporarily overloaded or unavailable.',
  SERVICE_UNAVAILABLE: 'This route is temporarily overloaded or unavailable.',
  timeout: 'Generation timed out before returning a completed output.',
  TIMEOUT: 'Generation timed out before returning a completed output.',
  insufficient_quota: 'This route is temporarily unavailable on OpenGen.',
  INSUFFICIENT_QUOTA: 'This route is temporarily unavailable on OpenGen.',
  authentication_error: 'This route is temporarily unavailable on OpenGen.',
  AUTHENTICATION_ERROR: 'This route is temporarily unavailable on OpenGen.',
  invalid_api_key: 'This route is temporarily unavailable on OpenGen.',
  internal_error: 'Generation failed due to a temporary model execution error.',
  INTERNAL_ERROR: 'Generation failed due to a temporary model execution error.',
  cancelled: 'This generation was cancelled before returning a completed output.',
  CANCELLED: 'This generation was cancelled before returning a completed output.',
  asset_ingestion_failed:
    'Temporary input media assets could not be processed before generation started.',
};

const byokReasonMessages: Partial<Record<JobErrorReason, string>> = {
  byok_credentials_invalid:
    'Your connected provider API key was rejected for this route. Check your credentials in Connections.',
  byok_quota_exceeded:
    'Your connected provider account has insufficient quota or balance for this route.',
};

function resolveErrorReason(
  code: JobErrorCode,
  safeProviderCode: string | undefined,
  billing?: JobErrorBillingMode,
  storedReason?: unknown,
): JobErrorReason {
  const providerReason = (providerCode: string): JobErrorReason | undefined => {
    switch (providerCode) {
      case 'content_policy_violation':
      case 'CONTENT_POLICY_VIOLATION':
        return 'content_policy';
      case 'output_moderated':
        return 'output_moderated';
      case 'real_human_face_restricted':
        return 'human_face_restricted';
      case 'unsupported_aspect_ratio':
        return 'unsupported_aspect_ratio';
      case 'unsupported_resolution':
        return 'unsupported_resolution';
      case 'unsupported_duration':
        return 'unsupported_duration';
      case 'unsupported_voice':
        return 'unsupported_voice';
      case 'unsupported_media_format':
        return 'unsupported_media_format';
      case 'media_dimensions_out_of_range':
        return 'media_dimensions_out_of_range';
      case 'media_duration_out_of_range':
        return 'media_duration_out_of_range';
      case 'media_file_too_large':
        return 'media_file_too_large';
      case 'media_download_failed':
        return 'media_download_failed';
      case 'mesh_invalid':
        return 'mesh_invalid';
      case 'prompt_too_long':
        return 'prompt_too_long';
      case 'task_type_mismatch':
        return 'task_type_mismatch';
      case 'asset_ingestion_failed':
        return 'asset_ingestion_failed';
      case 'invalid_request':
      case 'invalid_request_error':
      case 'INVALID_REQUEST':
        return 'invalid_input';
      case 'provider_rate_limited':
      case 'rate_limit_exceeded':
      case 'RATE_LIMIT_EXCEEDED':
        return 'rate_limited';
      case 'provider_overloaded':
      case 'service_unavailable':
      case 'SERVICE_UNAVAILABLE':
        return 'service_overloaded';
      case 'timeout':
      case 'TIMEOUT':
        return 'execution_timeout';
      case 'internal_error':
      case 'INTERNAL_ERROR':
      case 'task_not_found':
      case 'TASK_NOT_FOUND':
        return 'execution_failed';
      case 'cancelled':
      case 'CANCELLED':
        return 'cancelled';
      case 'authentication_error':
      case 'AUTHENTICATION_ERROR':
      case 'invalid_api_key':
        if (
          billing === 'byok' ||
          (billing === undefined && storedReason === 'byok_credentials_invalid')
        ) {
          return 'byok_credentials_invalid';
        }
        return 'route_unavailable';
      case 'insufficient_quota':
      case 'INSUFFICIENT_QUOTA':
        if (
          billing === 'byok' ||
          (billing === undefined && storedReason === 'byok_quota_exceeded')
        ) {
          return 'byok_quota_exceeded';
        }
        return 'route_unavailable';
      default:
        return undefined;
    }
  };

  if (
    safeProviderCode &&
    (code === 'provider_invalid_input' ||
      code === 'provider_policy_rejected' ||
      code === 'provider_failed' ||
      code === 'submission_rejected')
  ) {
    const mapped = providerReason(safeProviderCode);
    if (mapped) return mapped;
  }

  switch (code) {
    case 'invalid_input':
    case 'provider_invalid_input':
      return 'invalid_input';
    case 'policy_rejected':
    case 'provider_policy_rejected':
      return 'content_policy';
    case 'submission_rejected':
      return 'invalid_input';
    case 'submission_unknown':
    case 'provider_outcome_unknown':
      return 'outcome_pending';
    case 'byok_submission_unknown':
      return 'byok_outcome_unknown';
    case 'status_unavailable':
      return 'status_unavailable';
    case 'provider_failed':
      return 'execution_failed';
    case 'delivery_failed':
      return 'delivery_failed';
    case 'delivery_expired':
      return 'delivery_expired';
    case 'delivery_unavailable':
      return 'delivery_unavailable';
    case 'credentials_unavailable':
      if (
        billing === 'byok' ||
        (billing === undefined && storedReason === 'byok_credentials_invalid')
      ) {
        return 'byok_credentials_invalid';
      }
      return 'route_unavailable';
    case 'capacity_full':
      return 'capacity_full';
    case 'input_preparation_unavailable':
      return 'input_preparation_unavailable';
    case 'start_deadline_exceeded':
      return 'start_deadline_exceeded';
    case 'draft_expired':
      return 'draft_expired';
    case 'job_interrupted':
      return 'interrupted';
    case 'job_cancelled':
      return 'cancelled';
  }
}

const telemetryUsdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatTelemetryUsd(microsValue: number): string {
  const formatted = telemetryUsdFormatter.format(Math.abs(microsValue) / 1_000_000);
  return microsValue < 0 ? `-$${formatted}` : `$${formatted}`;
}

const ROUTE_ID_RE = /^[a-z0-9][a-z0-9._/-]{0,199}$/i;

function normalizeAlternativeRoute(value: unknown): JobAlternativeRoute | undefined {
  const row = object(value);
  if (!row || typeof row.routeId !== 'string' || !ROUTE_ID_RE.test(row.routeId)) return undefined;
  const parseMicros = (raw: unknown): number | null | undefined => {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return raw;
    return undefined;
  };
  const estimatedCostMicros = parseMicros(row.estimatedCostMicros);
  const recommendedMaxCostMicros = parseMicros(row.recommendedMaxCostMicros);
  if (estimatedCostMicros === undefined || recommendedMaxCostMicros === undefined) return undefined;
  return {
    routeId: row.routeId,
    estimatedCostMicros,
    recommendedMaxCostMicros,
  };
}

function appendAlternativeRouteHint(
  baseMessage: string,
  alternativeRoute: JobAlternativeRoute | undefined,
): string {
  if (!alternativeRoute) return baseMessage;
  const parts: string[] = [];
  if (alternativeRoute.estimatedCostMicros !== null) {
    parts.push(`estimated ${formatTelemetryUsd(alternativeRoute.estimatedCostMicros)}`);
  }
  if (alternativeRoute.recommendedMaxCostMicros !== null) {
    parts.push(`recommended maxCostMicros ${alternativeRoute.recommendedMaxCostMicros}`);
  }
  const details = parts.length > 0 ? ` (${parts.join(', ')})` : '';
  return `${baseMessage} Try alternative route "${alternativeRoute.routeId}"${details} with a new idempotencyKey.`;
}

const outputSizeOutOfRangeMessage =
  'The requested output dimensions are out of range for this model. Adjust input.size to supported pixel dimensions before editing the request.';

function resolvedErrorMessage(
  code: JobErrorCode,
  reason: JobErrorReason,
  safeProviderCode: string | undefined,
  safeField: string | undefined,
  safeAlternativeRoute?: JobAlternativeRoute,
): string {
  let base: string = errorDefinitions[code].message;
  if (
    (reason === 'byok_credentials_invalid' || reason === 'byok_quota_exceeded') &&
    byokReasonMessages[reason]
  ) {
    base = byokReasonMessages[reason]!;
  } else if (code === 'provider_invalid_input') {
    if (safeProviderCode === 'media_dimensions_out_of_range' && safeField === 'input.size') {
      base = outputSizeOutOfRangeMessage;
    } else if (safeProviderCode && Object.hasOwn(invalidProviderCodeMessages, safeProviderCode)) {
      base = invalidProviderCodeMessages[safeProviderCode]!;
    } else if (safeField) {
      base = `The value provided for ${safeField} was not accepted by this model. Check the model schema and adjust your request.`;
    }
  } else if (code === 'provider_policy_rejected') {
    if (safeProviderCode && Object.hasOwn(policyProviderCodeMessages, safeProviderCode)) {
      base = policyProviderCodeMessages[safeProviderCode]!;
    }
  } else if (code === 'provider_failed') {
    if (safeProviderCode && Object.hasOwn(technicalProviderCodeMessages, safeProviderCode)) {
      base = technicalProviderCodeMessages[safeProviderCode]!;
    }
  } else if (code === 'submission_rejected' && safeProviderCode) {
    if (safeProviderCode === 'media_dimensions_out_of_range' && safeField === 'input.size') {
      base = outputSizeOutOfRangeMessage;
    } else if (Object.hasOwn(invalidProviderCodeMessages, safeProviderCode)) {
      base = invalidProviderCodeMessages[safeProviderCode]!;
    } else if (Object.hasOwn(policyProviderCodeMessages, safeProviderCode)) {
      base = policyProviderCodeMessages[safeProviderCode]!;
    } else if (Object.hasOwn(technicalProviderCodeMessages, safeProviderCode)) {
      base = technicalProviderCodeMessages[safeProviderCode]!;
    }
  }
  return appendAlternativeRouteHint(base, safeAlternativeRoute);
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Safe, closed messages: even a stored structured message is never echoed. The one exception is
 * invalid_input, which only our own checks report, with the text that they also give at submission.
 */
export function jobError(
  code: JobErrorCode,
  details: {
    field?: unknown;
    providerCode?: unknown;
    alternativeRoute?: unknown;
    message?: unknown;
    billing?: JobErrorBillingMode;
    reason?: unknown;
  } = {},
): JobError {
  const safeField =
    typeof details.field === 'string' && fields.has(details.field) ? details.field : undefined;
  const safeProviderCode =
    typeof details.providerCode === 'string' && providerCodes.has(details.providerCode)
      ? details.providerCode
      : undefined;
  const safeAlternativeRoute = normalizeAlternativeRoute(details.alternativeRoute);
  const reason = resolveErrorReason(code, safeProviderCode, details.billing, details.reason);
  return {
    code,
    ...errorDefinitions[code],
    reason,
    message:
      code === 'invalid_input' && typeof details.message === 'string' && details.message
        ? details.message.slice(0, 1_000)
        : resolvedErrorMessage(code, reason, safeProviderCode, safeField, safeAlternativeRoute),
    ...(safeField ? { field: safeField } : {}),
    ...(safeProviderCode ? { providerCode: safeProviderCode } : {}),
    ...(safeAlternativeRoute ? { alternativeRoute: safeAlternativeRoute } : {}),
  };
}

/** Unknown/legacy error text stays absent; no diagnosis is invented from text. */
export function normalizeJobError(
  value: unknown,
  options: { billing?: JobErrorBillingMode } = {},
): JobError | null {
  const row = object(value);
  return row && typeof row.code === 'string' && Object.hasOwn(errorDefinitions, row.code)
    ? jobError(row.code as JobErrorCode, {
        ...row,
        ...(options.billing !== undefined ? { billing: options.billing } : {}),
      })
    : null;
}

export function resolveJobErrorBillingStatus(context: {
  billing?: JobErrorBillingMode;
  reservedMicros?: number;
  settledMicros?: number | null;
  status?: string;
  error?: Pick<JobError, 'code' | 'reason'>;
}): JobErrorBillingStatus | undefined {
  // For BYOK requests, `byok_provider_billed` indicates provider-account billing responsibility
  // (OpenGen charges $0), never a confirmed upstream provider charge verdict.
  if (
    context.billing === 'byok' ||
    context.error?.code === 'byok_submission_unknown' ||
    context.error?.reason === 'byok_credentials_invalid' ||
    context.error?.reason === 'byok_quota_exceeded'
  ) {
    return 'byok_provider_billed';
  }
  const settled = context.settledMicros;
  const reserved = context.reservedMicros;
  if (typeof settled === 'number' && Number.isSafeInteger(settled)) {
    if (settled > 0) return 'charged';
    if (settled === 0) {
      // When billing mode is omitted (compact JobStatusRow), only claim not_charged when a positive
      // managed credit hold was reserved (BYOK jobs never reserve workspace credit).
      if (context.billing === 'managed' || (typeof reserved === 'number' && reserved > 0)) {
        return 'not_charged';
      }
      return undefined;
    }
  }
  if (settled === null || settled === undefined) {
    if (typeof reserved === 'number' && Number.isSafeInteger(reserved) && reserved > 0) {
      return 'hold_pending';
    }
    if (
      context.billing === 'managed' &&
      reserved === 0 &&
      (context.status === 'failed' || context.status === 'cancelled')
    ) {
      return 'not_charged';
    }
  }
  return undefined;
}

/**
 * Projects a stored execution error with verified billing and lifecycle context so managed vs.
 * BYOK wording, reconciled outcomes, and billingStatus stay strictly truthful and consistent
 * across REST, status polling, MCP, and Web views.
 */
export function projectJobError(
  value: unknown,
  context: {
    billing?: JobErrorBillingMode;
    reservedMicros?: number;
    settledMicros?: number | null;
    status?: string;
  } = {},
): JobError | null {
  let normalized = normalizeJobError(value, {
    ...(context.billing !== undefined ? { billing: context.billing } : {}),
  });
  if (!normalized) return null;
  // Once a managed previously unresolved outcome has been settled at $0, stop telling the user to
  // keep it for reconciliation — surface the clean terminal outcome instead. Never apply this read
  // upgrade to BYOK jobs (where OpenGen settled_micros === 0 does not prove upstream outcome).
  const isManagedZeroSettled =
    context.billing !== 'byok' &&
    context.settledMicros === 0 &&
    (context.billing === 'managed' ||
      (typeof context.reservedMicros === 'number' && context.reservedMicros > 0));
  if (
    normalized.code === 'provider_outcome_unknown' &&
    isManagedZeroSettled &&
    (context.status === 'cancelled' || context.status === 'failed')
  ) {
    normalized = jobError(context.status === 'cancelled' ? 'job_cancelled' : 'job_interrupted', {
      ...(context.billing !== undefined ? { billing: context.billing } : {}),
    });
  }
  const billingStatus = resolveJobErrorBillingStatus({
    ...context,
    error: normalized,
  });
  return billingStatus ? { ...normalized, billingStatus } : normalized;
}

/** Maps only a qualified adapter's explicit category; never inspect raw messages. */
export function providerFailureError(
  category: 'technical' | 'policy' | 'invalid' | 'unknown' | undefined,
  providerCode?: string,
  field?: string,
  alternativeRoute?: JobAlternativeRoute,
  options: { billing?: JobErrorBillingMode } = {},
): JobError {
  const code =
    category === 'technical'
      ? 'provider_failed'
      : category === 'policy'
        ? 'provider_policy_rejected'
        : category === 'invalid'
          ? 'provider_invalid_input'
          : 'provider_outcome_unknown';
  return jobError(code, {
    providerCode,
    field,
    alternativeRoute,
    ...(options.billing !== undefined ? { billing: options.billing } : {}),
  });
}

export function isAuthOrQuotaProviderCode(providerCode: string | undefined): boolean {
  return Boolean(
    providerCode &&
    (AUTH_PROVIDER_CODES.has(providerCode) || QUOTA_PROVIDER_CODES.has(providerCode)),
  );
}

export type ProgressPhase = CoreJobProgress['phase'];
export type ObservationSource = CoreJobProgress['source'];
export interface JobProgress extends CoreJobProgress {
  providerPhase: 'queued' | 'processing' | null;
  queuePosition: number | null;
}

const progressPhases = new Set<unknown>([
  'queued',
  'submitting',
  'running',
  'delivery',
  'complete',
]);

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parts = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/,
  );
  if (!parts) return null;
  const [, year, month, day, hour, minute, second] = parts;
  const daysInMonth = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (
    Number(month) < 1 ||
    Number(month) > 12 ||
    Number(day) < 1 ||
    Number(day) > daysInMonth ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  )
    return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function source(value: unknown): value is ObservationSource {
  return value === 'provider' || value === 'gateway';
}

/** No phase-to-percent mapping: a completed task does not imply observed 100%. */
export function normalizeJobProgress(value: unknown): JobProgress | null {
  const row = object(value);
  if (!row || !progressPhases.has(row.phase) || !source(row.source)) return null;
  const observedAt = isoDate(row.observedAt);
  if (!observedAt) return null;
  return {
    phase: row.phase as ProgressPhase,
    percent:
      typeof row.percent === 'number' &&
      Number.isFinite(row.percent) &&
      row.percent >= 0 &&
      row.percent <= 100
        ? row.percent
        : null,
    observedAt,
    source: row.source,
    providerPhase:
      row.source === 'provider' &&
      (row.providerPhase === 'queued' || row.providerPhase === 'processing')
        ? row.providerPhase
        : null,
    queuePosition:
      row.source === 'provider' &&
      typeof row.queuePosition === 'number' &&
      Number.isSafeInteger(row.queuePosition) &&
      row.queuePosition >= 0
        ? row.queuePosition
        : null,
  };
}

/** Safe structured provider-phase observation. Never forwards raw log strings or guesses unknown values. */
export function providerProgress(options: {
  providerPhase: 'queued' | 'processing' | null;
  queuePosition?: unknown;
  percent?: unknown;
  observedAt?: string;
}): JobProgress {
  const rawPos = options.queuePosition;
  const queuePosition =
    options.providerPhase === 'queued' &&
    typeof rawPos === 'number' &&
    Number.isSafeInteger(rawPos) &&
    rawPos >= 0
      ? rawPos
      : null;
  const rawPct = options.percent;
  const percent =
    typeof rawPct === 'number' && Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100
      ? rawPct
      : null;
  return {
    phase: 'running',
    percent,
    providerPhase: options.providerPhase,
    queuePosition,
    source: 'provider',
    observedAt: options.observedAt ?? new Date().toISOString(),
  };
}

/** Provider-reported execution timing observation from a finite non-negative duration in seconds. */
export function providerExecutionTimings(
  durationSeconds: unknown,
  observedAt = new Date().toISOString(),
): JobTimings | null {
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds < 0
  )
    return null;
  const durationMs = Math.round(durationSeconds * 1000);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) return null;
  return {
    queue: null,
    execution: { durationMs, source: 'provider', observedAt },
    delivery: null,
    endToEnd: null,
    firstPreview: null,
  };
}

export interface TimingObservation {
  durationMs: number;
  source: ObservationSource;
  observedAt: string;
}

export interface JobTimings {
  queue: TimingObservation | null;
  /** Provider-reported runtime or gateway-observed accepted-to-completion span. */
  execution: TimingObservation | null;
  delivery: TimingObservation | null;
  endToEnd: TimingObservation | null;
  /** Actual observed preview only. This is not inferred time to first token. */
  firstPreview: TimingObservation | null;
}

function timing(value: unknown): TimingObservation | null {
  const row = object(value);
  if (
    !row ||
    !source(row.source) ||
    typeof row.durationMs !== 'number' ||
    !Number.isSafeInteger(row.durationMs) ||
    row.durationMs < 0
  )
    return null;
  const observedAt = isoDate(row.observedAt);
  return observedAt ? { durationMs: row.durationMs, source: row.source, observedAt } : null;
}

/** Unknown observations are null and raw metadata never survives projection. */
export function normalizeJobTimings(value: unknown): JobTimings | null {
  const row = object(value);
  if (!row) return null;
  return {
    queue: timing(row.queue),
    execution: timing(row.execution),
    delivery: timing(row.delivery),
    endToEnd: timing(row.endToEnd),
    firstPreview: timing(row.firstPreview),
  };
}

export interface GatewayMilestones {
  createdAt?: string | null;
  dispatchStartedAt?: string | null;
  acceptedAt?: string | null;
  providerCompletedAt?: string | null;
  usableAt?: string | null;
  firstPreviewAt?: string | null;
}

function span(start: unknown, end: unknown): TimingObservation | null {
  const from = isoDate(start);
  const until = isoDate(end);
  if (!from || !until) return null;
  const durationMs = new Date(until).getTime() - new Date(from).getTime();
  return durationMs >= 0 ? { durationMs, source: 'gateway', observedAt: until } : null;
}

/**
 * Build measured gateway spans only. Polling latency may be included in execution;
 * it must not be presented as provider-reported runtime or video TTFT.
 */
export function gatewayJobTimings(milestones: GatewayMilestones): JobTimings {
  return {
    queue: span(milestones.createdAt, milestones.dispatchStartedAt),
    execution: span(milestones.acceptedAt, milestones.providerCompletedAt),
    delivery: span(milestones.providerCompletedAt, milestones.usableAt),
    endToEnd: span(milestones.createdAt, milestones.usableAt),
    firstPreview: span(milestones.createdAt, milestones.firstPreviewAt),
  };
}
