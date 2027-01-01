import type { Job, JobStatus } from './index';

/** Private workspace attribution. Null means unknown legacy history, never an inferred identity. */
export interface JobAttribution {
  kind: 'api' | 'browser' | 'oauth' | 'bootstrap' | 'unknown';
  keyId: string | null;
  membershipId: string | null;
  grantId: string | null;
  clientId: string | null;
}

/** Caller metadata is immutable under the workspace idempotency key and is never public. */
export interface GenerationMetadata {
  project?: string;
  tags?: Record<string, string>;
}

export type DeliveryStatus =
  'pending' | 'available' | 'partial' | 'failed' | 'expired' | 'unverified';
export type CancellationState = 'none' | 'requested' | 'confirmed' | 'rejected' | 'unsupported';
export interface JobAlternativeRoute {
  routeId: string;
  estimatedCostMicros: number | null;
  recommendedMaxCostMicros: number | null;
}
export const jobErrorReasons = [
  'content_policy',
  'output_moderated',
  'human_face_restricted',
  'invalid_input',
  'unsupported_aspect_ratio',
  'unsupported_resolution',
  'unsupported_duration',
  'unsupported_voice',
  'unsupported_media_format',
  'media_dimensions_out_of_range',
  'media_duration_out_of_range',
  'media_file_too_large',
  'media_download_failed',
  'mesh_invalid',
  'prompt_too_long',
  'task_type_mismatch',
  'asset_ingestion_failed',
  'draft_expired',
  'route_unavailable',
  'rate_limited',
  'service_overloaded',
  'execution_timeout',
  'execution_failed',
  'byok_credentials_invalid',
  'byok_quota_exceeded',
  'delivery_failed',
  'delivery_expired',
  'delivery_unavailable',
  'status_unavailable',
  'capacity_full',
  'input_preparation_unavailable',
  'start_deadline_exceeded',
  'cancelled',
  'interrupted',
  'outcome_pending',
  'byok_outcome_unknown',
] as const;
export type JobErrorReason = (typeof jobErrorReasons)[number];
export const jobErrorBillingStatuses = [
  'not_charged',
  'hold_pending',
  'charged',
  'byok_provider_billed',
] as const;
export type JobErrorBillingStatus = (typeof jobErrorBillingStatuses)[number];
export interface JobError {
  code: string;
  category: 'invalid_input' | 'policy' | 'technical' | 'unknown';
  reason?: JobErrorReason;
  billingStatus?: JobErrorBillingStatus;
  message: string;
  retryable: boolean;
  recovery: 'same_job' | 'edit_request' | 'operator' | 'none';
  field?: string;
  providerCode?: string;
  alternativeRoute?: JobAlternativeRoute;
}
export interface JobProgress {
  phase: 'queued' | 'submitting' | 'running' | 'delivery' | 'complete';
  percent: number | null;
  observedAt: string;
  source: 'provider' | 'gateway';
  providerPhase?: 'queued' | 'processing' | null;
  queuePosition?: number | null;
}

/** Compact private read model: no prompt, signed asset, upstream receipt or provider credential. */
export interface JobStatusView {
  id: string;
  status: JobStatus;
  deliveryStatus: DeliveryStatus | null;
  cancellationState?: CancellationState;
  cancellationRequestedAt?: string | null;
  routeId: string;
  deploymentId: string;
  createdAt: string;
  updatedAt: string;
  reservedMicros: number;
  settledMicros: number | null;
  progress?: JobProgress | null;
  structuredError?: JobError | null;
  attribution?: JobAttribution | null;
}
export interface JobHistoryQuery {
  cursor?: string;
  limit?: number;
  modelId?: string;
  providerId?: string;
  deploymentId?: string;
  endpointRegion?: string;
  operation?: Job['input']['operation'];
  keyId?: string;
  status?: JobStatus;
  project?: string;
  since?: string;
  until?: string;
}
export interface JobHistoryPage {
  items: JobStatusView[];
  nextCursor: string | null;
}

/** These states describe owned bytes, independently of a model's supported input roles. */
export type OwnedAssetState =
  'prepared' | 'uploading' | 'processing' | 'ready' | 'failed' | 'expired' | 'deleted';

/** Workspace-owned input lifecycle; readiness is separate from a model's supported media roles. */
export interface OwnedAssetView {
  assetKey: string;
  state: OwnedAssetState;
  mediaType: string | null;
  byteLength: number | null;
  sha256: string | null;
  expiresAt: string | null;
  deletionPending: boolean;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

export type OwnedAssetMediaPrefix =
  'image/' | 'video/' | 'audio/' | 'application/pdf' | 'model/gltf-binary';

export interface OwnedAssetListQuery {
  state?: OwnedAssetState;
  mediaTypePrefix?: OwnedAssetMediaPrefix;
  limit?: number;
  cursor?: string;
}

export interface OwnedAssetListPage {
  items: OwnedAssetView[];
  nextCursor: string | null;
}

export interface JobOutputsPurgeResult {
  jobId: string;
  deliveryStatus: 'expired';
  outputsPurgedAt: string;
  deletedCount: number;
}

export interface JobTypicalDurationSeconds {
  min: number;
  max: number;
}

export interface ActiveJobPollGuidance {
  elapsedSeconds: number;
  typicalDurationSeconds: JobTypicalDurationSeconds;
  recommendedWaitMs: number;
  cancellable: boolean;
  pollGuidance: string;
}

export interface CancellationUnconfirmedDetails {
  readonly jobStatus: JobStatus;
  readonly elapsedSeconds: number;
  readonly typicalDurationSeconds: JobTypicalDurationSeconds;
  readonly recommendedWaitMs: number;
  readonly cancellable: false;
  readonly nextAction: string;
}

export function inferModalityFromOperation(
  operation?: string | null,
): 'image' | 'video' | 'audio' | '3d' | 'world' {
  if (
    operation &&
    ['voice-design', 'voice-cloning', 'video-dubbing', 'text-to-dialogue'].includes(operation)
  )
    return 'audio';
  if (operation === 'world-session') return 'world';
  if (operation && operation.includes('3d')) return '3d';
  if (operation && operation.includes('video')) return 'video';
  if (operation === 'text-to-speech' || (operation && operation.includes('audio'))) return 'audio';
  return 'image';
}

export function typicalDurationForOperation(
  operation: string | undefined,
  modality: 'image' | 'video' | 'audio' | '3d' | 'world',
): {
  typicalDurationSeconds: JobTypicalDurationSeconds;
  recommendedWaitMs: number;
} {
  // A model writes a script, looks at its pictures and corrects it before the render. With a
  // script of the customer's own, only two machines have to start.
  if (operation === 'code-to-video') {
    return { typicalDurationSeconds: { min: 180, max: 1200 }, recommendedWaitMs: 40_000 };
  }
  if (modality === 'video') {
    return { typicalDurationSeconds: { min: 120, max: 240 }, recommendedWaitMs: 40_000 };
  }
  if (modality === '3d') {
    return { typicalDurationSeconds: { min: 30, max: 120 }, recommendedWaitMs: 25_000 };
  }
  if (modality === 'world') {
    return { typicalDurationSeconds: { min: 5, max: 30 }, recommendedWaitMs: 10_000 };
  }
  if (modality === 'audio') {
    return { typicalDurationSeconds: { min: 10, max: 45 }, recommendedWaitMs: 15_000 };
  }
  return { typicalDurationSeconds: { min: 10, max: 35 }, recommendedWaitMs: 15_000 };
}
