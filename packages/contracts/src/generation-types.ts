import type { Operation, RoutingPolicy, Source } from './index';

/** An owned upload or one external URL. The union prevents ambiguous precedence. */
export type AssetRef = { assetKey: string; url?: never } | { url: string; assetKey?: never };
export type ReferenceType = 'image' | 'video' | 'audio' | 'document' | 'mesh';
export interface MediaReference {
  type: ReferenceType;
  asset: AssetRef;
}
export interface Keyframe {
  image: AssetRef;
  at?: number | 'start' | 'end';
}
export interface GenerationShot {
  prompt: string;
  duration: number;
}
export type GenerationElement =
  | { id: string; description?: string; images: AssetRef[]; video?: never; voice?: AssetRef }
  | { id: string; description?: string; video: AssetRef; images?: never; voice?: AssetRef };

export interface WorldSessionCapabilities {
  /** Hard server-enforced ceiling for a single session (e.g., 120 for google/genie-4, 300–900 for fal WMA). */
  maxDurationSeconds: number;
  /** Default maxDurationSeconds when omitted by caller (bounds default wallet hold). */
  defaultMaxDurationSeconds: number;
  /** Minimum billable seconds floor (e.g., 1, 10 for Eden Live, 60 for MiniMax H3 Max Director). */
  minBillableSeconds: number;
  /** Default idle heartbeat teardown window in seconds (e.g., 30). */
  defaultHeartbeatTimeoutSeconds: number;
  /** Supported real-time transports. */
  transports: readonly ('webrtc' | 'websocket')[];
  /** Interactive controls exposed by the model/runner. */
  controls: readonly ('keyboard' | 'pointer' | 'prompt-steering' | 'camera' | 'reset')[];
  /** Whether the world can be initialized from a seed image (`firstFrame` / `references`). */
  supportsSeedImage: boolean;
  /** Native audio stream capability. */
  audio: 'switchable' | 'always-on' | 'unsupported';
  /** Target video stream frame rate (informational, e.g., 24 for Genie 4). */
  fps?: number;
}
/** Shared names plus typed model extensions. A model's effective schema narrows these fields. */
export interface GenerationArguments {
  prompt?: string;
  /** Python source for Blender. */
  script?: string;
  negativePrompt?: string;
  firstFrame?: AssetRef;
  lastFrame?: AssetRef;
  sourceVideo?: AssetRef;
  sourceMesh?: AssetRef;
  mask?: AssetRef;
  references?: MediaReference[];
  duration?: number | 'auto';
  resolution?: string;
  size?: { width: number; height: number };
  aspectRatio?: string;
  count?: number;
  quality?: string;
  outputFormat?: 'png' | 'jpeg' | 'webp' | 'mp4' | 'mp3' | 'wav' | 'glb';
  outputCompression?: number;
  background?: 'auto' | 'opaque' | 'transparent';
  complexity?: 'low' | 'medium' | 'high';
  seed?: number;
  audio?: boolean;
  draft?: boolean;
  draftJobId?: string;
  codec?: 'auto' | 'H264' | 'H265';
  bitrateMode?: 'standard' | 'high';
  promptExpansion?: boolean | 'disabled' | 'none' | 'balanced' | 'quality' | 'standard' | 'fast';
  thinkingLevel?: 'minimal' | 'medium' | 'high';
  systemPrompt?: string;
  grounding?: boolean;
  targetLanguage?: (typeof import('./audio').translationLanguages)[number];
  targetAudio?: AssetRef;
  layers?: number;
  strength?: number;
  keyframes?: Keyframe[];
  shots?: GenerationShot[];
  elements?: GenerationElement[];
  watermark?: boolean;
  promptExtend?: boolean;
  thinking?: boolean;
  scale?: number;
  voice?: string;
  speed?: number;
  /** 3D mesh geometry fidelity tier (maps to provider draft/standard/high/ultra tiers). */
  geometryQuality?: 'draft' | 'standard' | 'high' | 'ultra';
  /** 3D mesh polygon topology (triangle or quad where supported for .glb output). */
  topology?: 'triangle' | 'quad';
  /** Target polygon/face budget for 3D mesh generation. */
  faceCount?: number;
  /** Whether to generate surface textures (false produces untextured geometry-only mesh). */
  texture?: boolean;
  /** Whether to generate PBR metallic/roughness/normal material maps. */
  pbr?: boolean;
  /** Texture atlas dimension for 3D generation/retexturing. */
  textureResolution?: '512' | '1024' | '2048' | '4096' | '8192';
  /** Mesh symmetry constraint for 3D generation. */
  symmetry?: 'off' | 'auto' | 'on';
  /** Character rest pose hint for rig-ready 3D humanoid generation. */
  pose?: 'default' | 'a-pose' | 't-pose';
  /** Hard maximum active session duration in seconds for real-time world-session routes. */
  maxDurationSeconds?: number;
  /** Optional model-defined world/game preset identifier for world-session routes. */
  worldPreset?: string;
}
export const worldSessionWebhookEvents = [
  'world_session.active',
  'world_session.ended',
  'world_session.settled',
  'world_session.failed',
] as const;
export type WorldSessionWebhookEvent = (typeof worldSessionWebhookEvents)[number];
export const generationWebhookEvents = [
  'generation.started',
  'generation.completed',
  'generation.failed',
  'generation.cancelled',
  'generation.delivery_ready',
] as const;
export type GenerationWebhookEvent = (typeof generationWebhookEvents)[number];
export const defaultGenerationWebhookEvents: readonly GenerationWebhookEvent[] = [
  'generation.completed',
  'generation.failed',
  'generation.cancelled',
];

/** Scoped to a single Reverse Video project. Only explicitly approved private keys may be reused. */
export interface ReverseVideoPolicy {
  project: string;
  reuseVisuals?: string[];
  reuseAudio?: string[];
}
export interface GenerationRequest {
  reverseVideo?: ReverseVideoPolicy;
  /** Bounded private labels outside provider model input; never authority. */
  metadata?: import('./core-types').GenerationMetadata;
  modelId: string;
  operation: Operation;
  input: GenerationArguments;
  billing?: 'managed' | 'byok';
  /** Explicit acknowledgement of a disclosed generation fee policy. */
  feeAcceptance?: { policyId: string; policyVersion: number };
  routing?: RoutingPolicy;
  routeId?: string;
  maxCostMicros?: number;
  /** Local queue-start boundary only; accepted provider work is never cancelled by this deadline. */
  queueStartDeadlineAt?: string;
  /** Owned stateful continuation; the executor pins the original regional deployment. */
  previousJobId?: string;
  /** Optional public HTTPS URL for per-request Ed25519-signed ad-hoc webhook notifications. */
  webhookUrl?: string;
  /** Optional lifecycle event filter for webhookUrl (defaults to completed, failed, cancelled). */
  webhookEvents?: GenerationWebhookEvent[];
}
export interface GenerationIssue {
  code:
    | 'unsupported_operation'
    | 'unsupported_argument'
    | 'required_argument'
    | 'invalid_value'
    | 'too_many_references'
    | 'unsupported_reference_type'
    | 'incompatible_combination'
    | 'unsupported_resolution'
    | 'unsupported_duration'
    | 'unsupported_aspect_ratio'
    | 'route_model_mismatch'
    | 'unverified_capability';
  field: string;
  message: string;
  limit?: number | string;
  received?: number | string;
}
export interface GenerationCapabilities {
  audioTasks?: import('./audio').AudioCapability[];
  outputs?: readonly ('video' | 'audio' | 'stems')[];
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  duration?: { minimum: number; maximum: number; integer: boolean; auto: boolean };
  references: {
    types: readonly ReferenceType[];
    maximum: Partial<Record<ReferenceType, number>>;
    totalMaximum?: number;
  };
  frames: {
    first: boolean;
    last: boolean;
    lastOnly: boolean;
    keyframesMaximum: number;
    timed: boolean;
  };
  frameReferenceMix: boolean;
  audio: 'switchable' | 'always-on' | 'unsupported' | 'unverified';
  quality?: readonly string[];
  countMaximum: number;
  geometryQuality?: readonly ('draft' | 'standard' | 'high' | 'ultra')[];
  topology?: readonly ('triangle' | 'quad')[];
  faceCount?: { minimum: number; maximum: number };
  texture?: boolean;
  pbr?: boolean;
  textureResolution?: readonly ('512' | '1024' | '2048' | '4096' | '8192')[];
  symmetry?: readonly ('off' | 'auto' | 'on')[];
  pose?: readonly ('default' | 'a-pose' | 't-pose')[];
  session?: WorldSessionCapabilities;
}
export interface GenerationDefinition {
  modelId: string;
  operation: Operation;
  modality: 'image' | 'video' | 'audio' | '3d' | 'world';
  commonArguments: readonly (keyof GenerationArguments)[];
  modelSpecificArguments: readonly (keyof GenerationArguments)[];
  defaults: GenerationArguments;
  capabilities: GenerationCapabilities;
  promptRequired: boolean;
  promptMaximum: number | null;
  verification: 'documented' | 'model-guided-partial' | 'weights-only';
  sources: readonly Source[];
  notices: readonly string[];
}

export interface GenerationExamples {
  request: GenerationRequest;
  generate: { operationId: 'media.generate'; input: GenerationRequest; idempotencyKey: string };
  cli: string;
  placeholders: string[];
  notices: string[];
}
export interface GenerationProfile extends GenerationDefinition {
  inputSchema: Record<string, unknown>;
  examples: GenerationExamples;
}
