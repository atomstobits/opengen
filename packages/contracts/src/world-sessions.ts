import { z } from './zod-browser';
import type { GenerationMetadata, JobAttribution, JobError } from './core-types';
import type { GenerationArguments, WorldSessionCapabilities } from './generation-types';
import type { GenerationFeeView, RoutingPolicy } from './index';

export const worldSessionStatuses = [
  'creating',
  'active',
  'closing',
  'ended',
  'settled',
  'failed',
] as const;
export type WorldSessionStatus = (typeof worldSessionStatuses)[number];

export const worldSessionEndReasons = [
  'client_ended',
  'deadline_reached',
  'heartbeat_timeout',
  'handshake_timeout',
  'provider_ended',
  'provider_failed',
  'admission_failed',
  'operator_reconciled',
] as const;
export type WorldSessionEndReason = (typeof worldSessionEndReasons)[number];

export const worldSessionProtocols = [
  'fal-wma-webrtc-proxy',
  'google-interactions-webrtc',
  'google-interactions-ws',
] as const;
export type WorldSessionProtocol = (typeof worldSessionProtocols)[number];

export interface WorldSessionIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Customer-safe public DTO for a workspace-owned real-time world session. Never exposes provider keys, upstream IDs, or supplier costs. */
export interface WorldSessionView {
  id: string;
  workspaceId: string;
  modelId: string;
  operation: 'world-session';
  routeId: string;
  deploymentId: string;
  status: WorldSessionStatus;
  protocol: WorldSessionProtocol;
  maxDurationSeconds: number;
  minBillableSeconds: number;
  heartbeatTimeoutSeconds: number | null;
  creatingExpiresAt: string;
  activatedAt: string | null;
  deadlineAt: string | null;
  lastHeartbeatAt: string | null;
  endedAt: string | null;
  closedAt: string | null;
  settledAt: string | null;
  endReason: WorldSessionEndReason | null;
  reservedMicros: number;
  settledMicros: number | null;
  billing?: GenerationFeeView;
  playgroundUrl?: string;
  capabilities?: WorldSessionCapabilities;
  input: GenerationArguments;
  attribution?: JobAttribution | null;
  metadata?: GenerationMetadata;
  error: string | null;
  structuredError?: JobError | null;
  createdAt: string;
  updatedAt: string;
}

export const worldSessionCreateRequestSchema = z
  .object({
    modelId: z.string().min(1).max(160),
    operation: z.literal('world-session').default('world-session'),
    input: z.record(z.string(), z.unknown()).default({}),
    billing: z.enum(['managed', 'byok']).optional(),
    feeAcceptance: z
      .object({
        policyId: z.string().min(1).max(200),
        policyVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      })
      .strict()
      .optional(),
    routing: z.record(z.string(), z.unknown()).optional(),
    routeId: z.string().min(1).max(200).optional(),
    maxCostMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    heartbeatTimeoutSeconds: z.number().int().min(10).max(300).optional(),
    metadata: z
      .object({
        project: z.string().min(1).max(80).optional(),
        tags: z
          .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/), z.string().min(1).max(160))
          .refine((tags) => Object.keys(tags).length <= 16)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export interface WorldSessionCreateRequest {
  modelId: string;
  operation?: 'world-session';
  input: GenerationArguments;
  billing?: 'managed' | 'byok';
  feeAcceptance?: { policyId: string; policyVersion: number };
  routing?: RoutingPolicy;
  routeId?: string;
  maxCostMicros?: number;
  heartbeatTimeoutSeconds?: number;
  metadata?: GenerationMetadata;
}

const sdpSchema = z
  .string()
  .min(8)
  .max(65_536)
  .refine(
    (sdp) => sdp.startsWith('v=0') && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(sdp),
    'SDP must begin with v=0 and contain no control characters.',
  );

export const worldSessionSignalRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ice') }).strict(),
  z
    .object({
      action: z.literal('offer'),
      sdp: sdpSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('activate'),
      transport: z.enum(['webrtc', 'websocket']).optional(),
    })
    .strict(),
  z.object({ action: z.literal('refresh-token') }).strict(),
]);
export type WorldSessionSignalRequest = z.infer<typeof worldSessionSignalRequestSchema>;

export interface WorldSessionSteeringBudget {
  maxSteeringInputTokens: number;
  maxSteeringMessageBytes: number;
  maxUserActionEvents: number;
}

export type WorldSessionSignalResponse =
  | {
      protocol: 'fal-wma-webrtc-proxy';
      action: 'ice';
      iceServers: WorldSessionIceServer[];
      status?: string;
    }
  | {
      protocol: 'fal-wma-webrtc-proxy';
      action: 'offer';
      answerSdp: string;
      iceServers?: WorldSessionIceServer[];
      activatedAt: string;
      deadlineAt: string;
      heartbeatIntervalSeconds: number;
      configurePayload?: Record<string, unknown>;
    }
  | {
      protocol: 'google-interactions-ws';
      action: 'activate';
      relayMode: 'server-metered';
      relayPath: string;
      relayUrl: string;
      relayToken: string;
      tokenExpiresAt: string;
      activatedAt: string;
      deadlineAt: string;
      heartbeatIntervalSeconds: number;
      steeringBudget: WorldSessionSteeringBudget;
    }
  | {
      protocol: 'google-interactions-webrtc' | 'google-interactions-ws';
      action: 'activate' | 'refresh-token';
      relayMode: 'byok-direct';
      interactionId: string;
      ephemeralToken: string;
      tokenExpiresAt: string;
      activatedAt: string;
      deadlineAt: string;
      heartbeatIntervalSeconds: number;
      worldSetupPayload?: {
        worldPrompt?: string;
        referenceImage?: {
          mimeType: string;
          data: string;
        };
      };
    };

export interface WorldSessionHeartbeatResponse {
  id: string;
  status: WorldSessionStatus;
  serverNow: string;
  deadlineAt: string | null;
  remainingSeconds: number;
  heartbeatIntervalSeconds: number;
  alive: boolean;
}

export interface WorldSessionEndResponse {
  id: string;
  status: WorldSessionStatus;
  endReason: WorldSessionEndReason | null;
  endedAt: string | null;
  settledMicros: number | null;
  reservedMicros: number;
}

export const worldSessionListQuerySchema = z
  .object({
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    modelId: z.string().min(1).max(160).optional(),
    providerId: z.string().min(1).max(160).optional(),
    status: z.enum(worldSessionStatuses).optional(),
    project: z.string().min(1).max(80).optional(),
  })
  .strict();
export type WorldSessionListQuery = z.infer<typeof worldSessionListQuerySchema>;

export interface WorldSessionListPage {
  items: WorldSessionView[];
  nextCursor: string | null;
}
