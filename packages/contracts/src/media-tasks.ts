import type { codeVideoRatios, codeVideoResolutions } from './code-video-options';

export const MEDIA_TASK_KINDS = [
  'inspect',
  'prepare-clip',
  'render',
  'diff',
  'check-script',
] as const;
export type MediaTaskKind = (typeof MEDIA_TASK_KINDS)[number];

export const MEDIA_TASK_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type MediaTaskStatus = (typeof MEDIA_TASK_STATUSES)[number];

export const MEDIA_PREPARE_OPERATIONS = [
  'trim',
  'extract-frame',
  'extract-audio',
  'remove-background',
  'normalize-audio',
] as const;
export type MediaPrepareOperation = (typeof MEDIA_PREPARE_OPERATIONS)[number];

export const MEDIA_RENDER_MODES = ['timeline', 'composition'] as const;
export type MediaRenderMode = (typeof MEDIA_RENDER_MODES)[number];

export const MAX_INSPECT_DURATION_SECONDS = 180;
export const MAX_RENDER_DURATION_SECONDS = 120;
export const MAX_MEDIA_RENDER_CLIPS = 32;
export const MAX_MEDIA_AUDIO_TRACKS = 8;
export const MAX_MEDIA_OVERLAYS = 64;
export const MAX_COMPOSITION_HTML_BYTES = 256 * 1024;
export const DEFAULT_MEDIA_TASK_MAX_ACTIVE = 2;
export const DEFAULT_MEDIA_TASK_DAILY_QUOTA = 50;
export const DEFAULT_MEDIA_TASK_DAILY_QUOTA_PER_USD = 50;
export const DEFAULT_MEDIA_TASK_DAILY_QUOTA_MAX = 2_000;
export const DEFAULT_MEDIA_TASK_SPEND_WINDOW_DAYS = 30;
export const DEFAULT_UNFUNDED_INSPECT_LIMIT = 10;
export const DEFAULT_UNFUNDED_INSPECT_MAX_ACTIVE = 1;
export const DEFAULT_UNFUNDED_INSPECT_MAX_DURATION_SECONDS = 120;
export const DEFAULT_UNFUNDED_INSPECT_MAX_FRAMES = 12;
/** Script checks are counted apart from the other media tasks. */
export const DEFAULT_SCRIPT_CHECK_DAILY_LIMIT = 50;
export const DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT = 10;

export interface SpendScaledDailyQuotaPolicy {
  /** Base 24h allowance granted to an eligible workspace before spend scaling. */
  baseDaily: number;
  /** Additional 24h units granted per $1.00 (1,000,000 micros) of settled managed spend (0 disables scaling). */
  extraDailyPerUsd: number;
  /** Hard 24h ceiling per workspace (always clamped >= baseDaily). */
  maxDailyCap: number;
  /** Rolling lookback window in days for qualifying settled managed credit spend. */
  spendWindowDays: number;
}

export interface QuotaExceededDetails {
  used: number;
  limit: number;
  baseLimit: number;
  spendBonus: number;
  hardCap: number;
  windowHours: 24;
  spendWindowDays: number;
  qualifyingSpendMicros: number;
  resetAt?: string;
}

/** Workspace-owned media asset reference accepted by `/v1/media/*` endpoints and MCP media tools. */
export type MediaAssetRef = { assetKey: string } | { jobId: string; outputIndex?: number };

export interface InspectVideoRequest {
  asset: MediaAssetRef;
  includeTranscript?: boolean;
  includeBeats?: boolean;
  includeContactSheet?: boolean;
  maxFrames?: number;
  maxDurationSeconds?: number;
}

export interface PrepareVideoClipRequest {
  asset: MediaAssetRef;
  operation: MediaPrepareOperation;
  startSeconds?: number;
  endSeconds?: number;
  timestampSeconds?: number;
  outputFormat?: 'mp4' | 'png' | 'jpg' | 'wav' | 'mp3' | 'webm';
  registerAsAsset?: boolean;
}

export interface RenderCompositionClip {
  id: string;
  asset: MediaAssetRef;
  startSeconds?: number;
  trimStartSeconds?: number;
  trimEndSeconds?: number;
  durationSeconds?: number;
  volume?: number;
  fit?: 'cover' | 'contain';
}

export interface RenderCompositionAudioTrack {
  id: string;
  asset: MediaAssetRef;
  startSeconds?: number;
  trimStartSeconds?: number;
  trimEndSeconds?: number;
  volume?: number;
  loop?: boolean;
}

export interface RenderCompositionOverlay {
  id: string;
  startSeconds: number;
  endSeconds: number;
  text?: string;
  svg?: string;
  position?: 'top' | 'center' | 'bottom' | 'lower-third';
  style?: Record<string, string | number>;
}

export interface RenderCompositionRequest {
  reverseVideo?: import('./generation-types').ReverseVideoPolicy;
  mode: MediaRenderMode;
  width: number;
  height: number;
  fps?: number;
  durationSeconds: number;
  clips: RenderCompositionClip[];
  audioTracks?: RenderCompositionAudioTrack[];
  overlays?: RenderCompositionOverlay[];
  /**
   * Self-contained HTML + CSS Animations / WAAPI + SVG document for `mode: "composition"`.
   * Executed headless with external network blocked (`noNetwork: true`) and local clip assets
   * mounted under `./assets/<clip.id>.<ext>`. Third-party scripts and GSAP are disallowed.
   */
  compositionHtml?: string;
  registerAsAsset?: boolean;
}

export interface DiffVideoRequest {
  referenceAsset: MediaAssetRef;
  candidateAsset: MediaAssetRef;
  maxFrames?: number;
}

/** Tries a Blender script and returns pictures and advice. The fields are those of its render. */
export interface CheckScriptRequest {
  script: string;
  /** Whole seconds, 1–30 (default 5). */
  duration?: number;
  /** Default 1080p. */
  resolution?: (typeof codeVideoResolutions)[number];
  /** Default 16:9. */
  aspectRatio?: (typeof codeVideoRatios)[number];
}

export type MediaTaskInput =
  | InspectVideoRequest
  | PrepareVideoClipRequest
  | RenderCompositionRequest
  | DiffVideoRequest
  | CheckScriptRequest;

export interface MediaTaskOutputAsset {
  kind: 'video' | 'image' | 'audio' | 'contact-sheet' | 'diff-sheet';
  label?: string;
  mediaType: string;
  byteLength: number;
  sha256: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  /** Ready workspace-private asset key that can be passed directly into POST /v1/generations. */
  assetKey?: string;
  url: string;
  downloadUrl?: string;
  expiresAt: string;
}

export interface MediaTaskError {
  code: string;
  message: string;
  retryable: boolean;
}

/**
 * Utility execution telemetry persisted on `mr_media_tasks`.
 * In v1, media tasks are included utility operations (`billingMode: "included-utility"`)
 * for funded workspaces under concurrency, duration, and spend-scaled daily quotas, while
 * recording compute telemetry so future usage metering can be enabled without schema changes.
 */
export interface MediaTaskTelemetry {
  wallMs: number | null;
  outputSeconds: number | null;
  mode: string | null;
  upstreamCostMicros: number | null;
  billingMode: 'included-utility';
}

export interface InspectVideoShot {
  index: number;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  midSeconds: number;
  sceneScore?: number;
}

export interface InspectVideoTranscriptSegment {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface InspectVideoResult {
  probe: {
    durationSeconds: number;
    width: number;
    height: number;
    fps: number;
    hasAudio: boolean;
    videoCodec?: string;
    audioCodec?: string;
  };
  shots: InspectVideoShot[];
  transcript?: {
    language?: string;
    text: string;
    segments: InspectVideoTranscriptSegment[];
  } | null;
  beats?: {
    bpm?: number | null;
    timestamps: number[];
  };
  colorPalette?: string[];
  contactSheetAssetIndex?: number;
  frameAssetIndices?: number[];
}

export interface PrepareVideoClipResult {
  operation: MediaPrepareOperation;
  outputAssetIndex: number;
  assetKey?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

export interface RenderCompositionResult {
  mode: MediaRenderMode;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  outputAssetIndex: number;
  assetKey?: string;
}

export interface DiffVideoFrameComparison {
  timestampSeconds: number;
  ssim: number | null;
  psnr: number | null;
}

export interface DiffVideoResult {
  referenceDurationSeconds: number;
  candidateDurationSeconds: number;
  durationDeltaSeconds: number;
  ssimMean: number | null;
  psnrMean: number | null;
  frameComparisons: DiffVideoFrameComparison[];
  diffSheetAssetIndex?: number;
}

export interface CheckScriptResult {
  /** False when the script has to change before it can become a video. */
  passed: boolean;
  /** What a render with the same settings makes. */
  video: { width: number; height: number; fps: number; durationSeconds: number; frames: number };
  /** Why the script did not pass, with the line of the script where Blender names one. */
  problem: { code: string; message: string; detail: string; advice: string } | null;
  /** What was measured in the scene: text that is cut off, too small or never seen, and the like. */
  notes: string[];
  /** All pictures in one image, in the order of `pictures`. */
  contactSheetAssetIndex: number | null;
  pictures: Array<{
    frame: number;
    timeSeconds: number;
    assetIndex: number;
    /** One of a few neighbouring frames that show the fastest movement. */
    movement?: true;
  }>;
}

export type MediaTaskResult =
  | InspectVideoResult
  | PrepareVideoClipResult
  | RenderCompositionResult
  | DiffVideoResult
  | CheckScriptResult;

export interface MediaTask {
  id: string;
  workspaceId: string;
  kind: MediaTaskKind;
  status: MediaTaskStatus;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  result: MediaTaskResult | null;
  outputs: MediaTaskOutputAsset[];
  error: MediaTaskError | null;
  telemetry: MediaTaskTelemetry;
}
