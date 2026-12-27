'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  GENIE_MAX_STEERING_INPUT_TOKENS,
  GENIE_MAX_STEERING_MESSAGE_BYTES,
  GENIE_MAX_USER_ACTION_EVENTS,
  estimateGenerationPricing,
  planGeneration,
} from '@media-router/catalog';
import {
  type Catalog,
  type GenerateInput,
  type Model,
  type Route,
  type WorldSessionCapabilities,
  type WorldSessionEndResponse,
  type WorldSessionHeartbeatResponse,
  type WorldSessionSignalResponse,
  type WorldSessionSteeringBudget,
  type WorldSessionView,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import type { GalleryExample } from './example-slug';
import { formatUsdPrice } from './format-usd';
import { notifyHeaderBalanceChanged } from './header-session';
import { PlaygroundVideo } from './playground-video';
import { formatRouteLabel, routeIdentity } from './route-identity';
import { formatRouteUnitPrice, resolveDisplayedRouteRate } from './route-pricing-comparison';
import { Icon } from './ui';
import { worldSessionLookupPath, worldSessionPaths } from './world-session-paths';
import baseStyles from './private-playground.module.css';
import styles from './world-session-player.module.css';

export type WorldSessionPlayerPhase =
  | 'idle'
  | 'loading-session'
  | 'creating'
  | 'signaling'
  | 'live'
  | 'stopping'
  | 'ended'
  | 'settled'
  | 'error';

export interface WorldSessionPreStartQuote {
  minBillableSeconds: number;
  maxAllowedSeconds: number;
  defaultDurationSeconds: number;
  effectiveDurationSeconds: number;
  rateMicrosPerSecond: number | null;
  rateLabel: string;
  estimatedCostMicros: number | null;
  maxHoldMicros: number | null;
  presets: number[];
  capabilities: WorldSessionCapabilities | null;
}

export interface WorldSessionPlayerHandle {
  startSession: () => Promise<void>;
  stopSession: () => Promise<void>;
}

export interface WorldSessionControlSnapshot {
  phase: WorldSessionPlayerPhase;
  session: WorldSessionView | null;
  effectiveModel: Model;
  effectiveRoutes: readonly Route[];
  preStartQuote: WorldSessionPreStartQuote;
  canStart: boolean;
  startReason: string | null;
  error: string;
  isLiveOrConnecting: boolean;
}

export interface WorldSessionPlayerProps {
  catalog: Catalog;
  model: Model;
  routes: Route[];
  draft: GenerateInput;
  authenticated: boolean;
  canGenerate: boolean;
  authorityHeaders: Record<string, string>;
  initialWorldSessionId?: string;
  initialSession?: WorldSessionView | null;
  /** Flush inside Playground's right-column `.job-panel` without nested outer borders. */
  embedded?: boolean;
  /** Optional curated verified session preview shown only in idle pre-start state (never auto-starts a billable session). */
  example?: GalleryExample | null;
  /** Suspend inline verified session preview playback while an expanded modal/ideas dialog is open. */
  suspendPreview?: boolean;
  onExpandExample?: () => void;
  onDurationChange?: (seconds: number) => void;
  onSessionStateChange?: (session: WorldSessionView | null) => void;
  onControlStateChange?: (snapshot: WorldSessionControlSnapshot) => void;
}

/** Data channel label expected by fal Worlds WMA runners (`channels.control.address === 'fal'`). */
export const FAL_WMA_CONTROL_CHANNEL_LABEL = 'fal';

const HEARTBEAT_INTERVAL_MS = 5_000;
/** The gateway answers a start within about 20 seconds. */
const START_ANSWER_TIMEOUT_MS = 30_000;
const FAL_SETUP_TIMEOUT_MS = 20_000;
const GOOGLE_WS_OPEN_TIMEOUT_MS = 15_000;
/** Both tries have to fit in the 30 seconds that a session lasts without a heartbeat. */
const GOOGLE_WS_RETRY_OPEN_TIMEOUT_MS = 10_000;
const GOOGLE_WS_RETRY_DELAY_MS = 1_000;
const MIN_SESSION_LEFT_FOR_RETRY_MS = 10_000;
const JPEG_2000_MESSAGE =
  'Google Genie 4 streamed JPEG 2000 (video/jpeg2000) WebSocket frames, which this browser cannot decode natively. Open this session in Safari or connect via the API/CLI WebSocket client.';
const FIRST_MEDIA_FRAME_TIMEOUT_MS = 35_000;

export const GOOGLE_GENIE_KEY_MAP: Readonly<Record<string, string>> = {
  KeyW: 'key_w',
  KeyA: 'key_a',
  KeyS: 'key_s',
  KeyD: 'key_d',
  ArrowUp: 'arrow_up',
  ArrowDown: 'arrow_down',
  ArrowLeft: 'arrow_left',
  ArrowRight: 'arrow_right',
};

const ACTION_TO_GOOGLE_KEY: Readonly<Record<string, string>> = {
  move_forward: 'key_w',
  move_left: 'key_a',
  move_backward: 'key_s',
  move_right: 'key_d',
};

export function isFalConfiguredSessionModel(modelId: string): boolean {
  return modelId === 'minimax/h3-max-director' || modelId === 'minimax/h3-max-reference-director';
}

/**
 * Fallback client-side builder for fal WMA `client.configure` messages when the server's
 * `/signal` offer response omits `configurePayload` (for owned `assetKey`s, the server-signed
 * `signalResp.configurePayload` is always authoritative).
 */
export function buildFalConfigurePayloadFromSession(
  session: Pick<WorldSessionView, 'modelId' | 'input'>,
): Record<string, unknown> | undefined {
  const args = session.input ?? {};
  const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt.trim() : '';
  const resolution =
    typeof args.resolution === 'string' && args.resolution.trim()
      ? args.resolution.trim()
      : undefined;
  const aspectRatio =
    typeof args.aspectRatio === 'string' && args.aspectRatio.trim()
      ? args.aspectRatio.trim()
      : undefined;
  const seed = typeof args.seed === 'number' && Number.isInteger(args.seed) ? args.seed : undefined;
  const worldPreset =
    typeof args.worldPreset === 'string' && args.worldPreset.trim()
      ? args.worldPreset.trim()
      : undefined;
  const firstFrameUrl =
    args.firstFrame &&
    typeof args.firstFrame === 'object' &&
    'url' in args.firstFrame &&
    typeof args.firstFrame.url === 'string' &&
    args.firstFrame.url.startsWith('https://')
      ? args.firstFrame.url
      : undefined;
  const refImageUrls: string[] = [];
  const refAudioUrls: string[] = [];
  if (Array.isArray(args.references)) {
    for (const ref of args.references) {
      if (
        !ref ||
        typeof ref !== 'object' ||
        !ref.asset ||
        typeof ref.asset !== 'object' ||
        !('url' in ref.asset) ||
        typeof ref.asset.url !== 'string' ||
        !ref.asset.url.startsWith('https://')
      ) {
        continue;
      }
      if (ref.type === 'image') refImageUrls.push(ref.asset.url);
      else if (ref.type === 'audio') refAudioUrls.push(ref.asset.url);
    }
  }

  if (session.modelId === 'minimax/h3-max-director') {
    return {
      type: 'configure',
      protocol_version: 1,
      prompt_version: 1,
      prompt,
      ...(resolution ? { resolution } : {}),
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(firstFrameUrl ? { image_url: firstFrameUrl } : {}),
    };
  }
  if (session.modelId === 'minimax/h3-max-reference-director') {
    return {
      type: 'configure',
      protocol_version: 1,
      prompt_version: 1,
      prompt,
      ...(resolution ? { resolution } : {}),
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(firstFrameUrl ? { image_url: firstFrameUrl } : {}),
      ...(refImageUrls.length ? { reference_image_urls: refImageUrls } : {}),
      ...(refAudioUrls.length ? { reference_audio_urls: refAudioUrls } : {}),
    };
  }
  if (
    session.modelId === 'vast/eden-live-14b-game' ||
    session.modelId === 'vast/eden-live-5b-game'
  ) {
    const payload: Record<string, unknown> = {
      type: 'configure',
      ...(worldPreset ? { game: worldPreset } : {}),
      ...(prompt ? { prompt } : {}),
      ...(firstFrameUrl ? { image_url: firstFrameUrl } : {}),
      ...(seed !== undefined ? { seed } : {}),
    };
    return Object.keys(payload).length > 1 ? payload : undefined;
  }
  const payload: Record<string, unknown> = {
    type: 'configure',
    ...(prompt ? { prompt } : {}),
    ...(firstFrameUrl ? { image_url: firstFrameUrl } : {}),
    ...(worldPreset ? { preset: worldPreset } : {}),
  };
  return Object.keys(payload).length > 1 ? payload : undefined;
}

export const GOOGLE_GENIE_LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/v1beta/interactions/live';

export function buildGoogleGenieBrowserWsUrl(ephemeralToken: string): string {
  const wsUrl = new URL(GOOGLE_GENIE_LIVE_WS_URL);
  wsUrl.searchParams.set('auth_token', ephemeralToken);
  return wsUrl.toString();
}

export function buildGoogleInteractionConnectEvent(interactionId: string): {
  event_type: 'interaction.connect';
  id: string;
} {
  return {
    event_type: 'interaction.connect',
    id: interactionId,
  };
}

export function buildGoogleWorldSetupEvent(setupPayload?: {
  worldPrompt?: string;
  referenceImage?: { mimeType: string; data: string };
}): Record<string, unknown> | null {
  if (!setupPayload) return null;
  const event: Record<string, unknown> = { event_type: 'world_setup' };
  if (typeof setupPayload.worldPrompt === 'string' && setupPayload.worldPrompt.trim()) {
    event.world_prompt = { text: setupPayload.worldPrompt.trim() };
  }
  if (
    setupPayload.referenceImage &&
    typeof setupPayload.referenceImage.mimeType === 'string' &&
    typeof setupPayload.referenceImage.data === 'string' &&
    setupPayload.referenceImage.data.length > 0
  ) {
    event.reference_image = {
      mime_type: setupPayload.referenceImage.mimeType,
      data: setupPayload.referenceImage.data,
    };
  }
  return Object.keys(event).length > 1 ? event : null;
}

export type ParsedGoogleWorldEvent =
  | { kind: 'video'; data: string; mimeType?: string }
  | { kind: 'audio'; data: string; sampleRate?: number; channels?: number }
  | { kind: 'completed' }
  | { kind: 'error'; message: string; code?: string }
  | { kind: 'other' };

function parseSingleGoogleWorldEventRecord(
  parsed: Record<string, unknown>,
): ParsedGoogleWorldEvent {
  const eventType = typeof parsed.event_type === 'string' ? parsed.event_type : '';
  if (eventType === 'step.delta') {
    const delta = parsed.delta as Record<string, unknown> | undefined;
    if (delta && typeof delta === 'object') {
      if (delta.type === 'video' && typeof delta.data === 'string' && delta.data.length > 0) {
        const mimeType =
          typeof delta.mime_type === 'string' && delta.mime_type.trim()
            ? delta.mime_type.trim()
            : undefined;
        return { kind: 'video', data: delta.data, ...(mimeType ? { mimeType } : {}) };
      }
      if (delta.type === 'audio' && typeof delta.data === 'string' && delta.data.length > 0) {
        const sampleRate =
          typeof delta.sample_rate === 'number' &&
          Number.isFinite(delta.sample_rate) &&
          delta.sample_rate > 0
            ? delta.sample_rate
            : undefined;
        const channels =
          typeof delta.channels === 'number' &&
          Number.isInteger(delta.channels) &&
          delta.channels >= 1 &&
          delta.channels <= 2
            ? delta.channels
            : undefined;
        return {
          kind: 'audio',
          data: delta.data,
          ...(sampleRate !== undefined ? { sampleRate } : {}),
          ...(channels !== undefined ? { channels } : {}),
        };
      }
    }
    return { kind: 'other' };
  }
  if (
    eventType === 'interaction.completed' ||
    eventType === 'interaction.cancelled' ||
    eventType === 'interaction.canceled'
  ) {
    return { kind: 'completed' };
  }
  if (eventType === 'error') {
    const errObj = parsed.error as Record<string, unknown> | string | undefined;
    const code =
      errObj && typeof errObj === 'object' && typeof errObj.code === 'string'
        ? errObj.code
        : undefined;
    const message =
      typeof errObj === 'string'
        ? errObj
        : typeof errObj?.message === 'string'
          ? errObj.message
          : typeof parsed.message === 'string'
            ? parsed.message
            : 'Google Genie 4 stream returned an error.';
    return { kind: 'error', message, ...(code ? { code } : {}) };
  }
  return { kind: 'other' };
}

/**
 * Decodes one Google Live Interactions WebSocket frame (single ServerEvent or batched
 * `{ events: [...] }` ServerEventBatch) into normalized player events.
 */
export function parseGoogleWorldEvents(raw: string): ParsedGoogleWorldEvent[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return [{ kind: 'other' }];
    }
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.events)) {
      const items = record.events
        .filter(
          (entry): entry is Record<string, unknown> =>
            Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
        )
        .map(parseSingleGoogleWorldEventRecord);
      return items.length > 0 ? items : [{ kind: 'other' }];
    }
    return [parseSingleGoogleWorldEventRecord(record)];
  } catch {
    return [{ kind: 'other' }];
  }
}

export function parseGoogleWorldEvent(raw: string): ParsedGoogleWorldEvent {
  return parseGoogleWorldEvents(raw)[0] ?? { kind: 'other' };
}

const NON_FATAL_RELAY_ERROR_CODES = new Set([
  'steering_budget_exceeded',
  'steering_message_too_long',
  'user_action_budget_exceeded',
  'invalid_steering_event',
  'invalid_user_action',
]);

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length;
}

const DEFAULT_GOOGLE_STEERING_BUDGET: WorldSessionSteeringBudget = {
  maxSteeringInputTokens: GENIE_MAX_STEERING_INPUT_TOKENS,
  maxSteeringMessageBytes: GENIE_MAX_STEERING_MESSAGE_BYTES,
  maxUserActionEvents: GENIE_MAX_USER_ACTION_EVENTS,
};

export function decodeBase64Bytes(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

export function pcm16StereoToFloat32Channels(bytes: Uint8Array): {
  left: Float32Array;
  right: Float32Array;
  frameCount: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const frameCount = Math.floor(sampleCount / 2);
  const left = new Float32Array(frameCount);
  const right = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i += 1) {
    left[i] = view.getInt16(i * 4, true) / 32768;
    right[i] = view.getInt16(i * 4 + 2, true) / 32768;
  }
  return { left, right, frameCount };
}
const MOVEMENT_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
]);

const KEY_TO_ACTION: Record<string, string> = {
  KeyW: 'move_forward',
  ArrowUp: 'move_forward',
  KeyS: 'move_backward',
  ArrowDown: 'move_backward',
  KeyA: 'move_left',
  ArrowLeft: 'move_left',
  KeyD: 'move_right',
  ArrowRight: 'move_right',
  Space: 'jump',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
};

const usdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export function formatSessionUsd(micros: number | null): string {
  if (micros === null || !Number.isFinite(micros)) return '—';
  return `$${usdFormatter.format(micros / 1_000_000)}`;
}

export function formatSessionClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Honest license check for non-commercial / research-only models (e.g. CC BY-NC-SA 4.0). */
export function isResearchOnlyLicense(license: string | undefined | null): boolean {
  if (!license) return false;
  return /non-commercial|by-nc|research\s+only/i.test(license);
}

/**
 * Keyboard steering must stay strictly scoped to the focused interactive world canvas so
 * typing in prompt inputs, steering inputs, or form controls is never hijacked.
 */
export function shouldCaptureCanvasKeyEvent(
  event: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey'> & {
    target?: EventTarget | null;
  },
  canvasFocused: boolean,
): boolean {
  if (!canvasFocused) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as
    { tagName?: string; isContentEditable?: boolean } | null | undefined;
  if (target) {
    const tag = (target.tagName ?? '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
      return false;
    }
  }
  return MOVEMENT_KEYS.has(event.code);
}

/**
 * Pure pre-start consent & cost estimator driven strictly by `@media-router/catalog`
 * and `@media-router/contracts` (zero hardcoded rates).
 */
export function computeWorldSessionPreStartQuote({
  model,
  routes,
  draft,
  maxDurationSeconds,
}: {
  model: Model;
  routes: readonly Route[];
  draft: GenerateInput;
  maxDurationSeconds?: number;
}): WorldSessionPreStartQuote {
  const definition = getGenerationDefinition(model.id, 'world-session');
  const capabilities = definition?.capabilities.session ?? null;
  const minBillableSeconds = capabilities?.minBillableSeconds ?? 1;
  const maxAllowedSeconds = capabilities?.maxDurationSeconds ?? 120;
  const defaultDurationSeconds =
    capabilities?.defaultMaxDurationSeconds ??
    draft.input.maxDurationSeconds ??
    Math.min(60, maxAllowedSeconds);

  const rawDuration =
    maxDurationSeconds ?? draft.input.maxDurationSeconds ?? defaultDurationSeconds;
  const effectiveDurationSeconds = Math.max(
    minBillableSeconds,
    Math.min(maxAllowedSeconds, Math.round(rawDuration)),
  );

  const activeRoutes = routes.filter(
    (route) => route.status !== 'retired' && route.operations.includes('world-session'),
  );
  const selectedRoute = activeRoutes.find((route) => route.id === draft.routeId) ?? activeRoutes[0];
  const resolution = draft.input.resolution ?? definition?.defaults.resolution ?? '';
  const displayedRate = selectedRoute
    ? resolveDisplayedRouteRate(selectedRoute, resolution, 'world', 'world-session')
    : null;
  const rateMicrosPerSecond =
    displayedRate?.rate.unit === 'session-second' ? displayedRate.rate.usdMicros : null;
  const rateLabel = displayedRate
    ? displayedRate.rate.unit === 'session-second'
      ? `${formatUsdPrice(displayedRate.rate.usdMicros, displayedRate.approximate)} / s`
      : formatRouteUnitPrice(
          displayedRate.rate.usdMicros,
          displayedRate.rate.unit,
          displayedRate.approximate,
        )
    : 'Rate varies by route';

  const executableRouteIds = activeRoutes
    .filter((route) => route.adapter !== null)
    .map((route) => route.id);
  const estimateInput = {
    ...definition?.defaults,
    ...draft.input,
    maxDurationSeconds: effectiveDurationSeconds,
    ...(definition?.promptRequired && !draft.input.prompt?.trim()
      ? { prompt: 'Interactive world exploration.' }
      : {}),
  };

  let estimatedCostMicros: number | null = null;
  let maxHoldMicros: number | null = null;
  try {
    const plan = planGeneration(
      {
        modelId: model.id,
        operation: 'world-session',
        billing: draft.billing ?? 'managed',
        routeId: draft.routeId,
        input: estimateInput,
      },
      { executableRouteIds },
    );
    const estimate = estimateGenerationPricing(
      {
        modelId: model.id,
        operation: 'world-session',
        billing: draft.billing ?? 'managed',
        routeId: draft.routeId,
        input: estimateInput,
      },
      { executableRouteIds },
    );
    const selectedCandidate =
      plan.candidates.find((c) => c.routeId === plan.selectedRouteId) ?? plan.candidates[0];
    estimatedCostMicros =
      selectedCandidate?.estimatedCostMicros ?? estimate.lowestEstimatedCostMicros ?? null;
    maxHoldMicros =
      plan.reservationMicros ?? estimate.recommendedMaxCostMicros ?? estimatedCostMicros;
  } catch {
    if (rateMicrosPerSecond !== null) {
      estimatedCostMicros = rateMicrosPerSecond * effectiveDurationSeconds;
      maxHoldMicros = estimatedCostMicros;
    }
  }

  const candidatePresets = [minBillableSeconds, 15, 30, 60, 120, 180, 300, maxAllowedSeconds];
  const presets = [...new Set(candidatePresets)]
    .filter((sec) => sec >= minBillableSeconds && sec <= maxAllowedSeconds)
    .sort((a, b) => a - b);

  return {
    minBillableSeconds,
    maxAllowedSeconds,
    defaultDurationSeconds,
    effectiveDurationSeconds,
    rateMicrosPerSecond,
    rateLabel,
    estimatedCostMicros,
    maxHoldMicros,
    presets,
    capabilities,
  };
}

/**
 * Pure pre-start consent guard: ensures billable world sessions never auto-start
 * and always require explicit user action, valid session state, and generate permission.
 */
export function canStartWorldSession({
  phase,
  authenticated,
  canGenerate,
  existingSession,
  promptRequired,
  prompt,
}: {
  phase: WorldSessionPlayerPhase;
  authenticated: boolean;
  canGenerate: boolean;
  existingSession: WorldSessionView | null;
  promptRequired: boolean;
  prompt?: string;
}): { allowed: boolean; reason: string | null } {
  if (!authenticated) {
    return { allowed: false, reason: 'Sign in to start an interactive world session.' };
  }
  if (!canGenerate) {
    return { allowed: false, reason: 'This workspace session lacks generate permission.' };
  }
  if (phase === 'creating' || phase === 'signaling' || phase === 'live' || phase === 'stopping') {
    return { allowed: false, reason: 'A world session is already active or transitioning.' };
  }
  if (existingSession) {
    if (existingSession.status === 'creating') {
      return { allowed: true, reason: null };
    }
    return {
      allowed: false,
      reason: `Loaded session is already ${existingSession.status}. Start a new session instead.`,
    };
  }
  if (promptRequired && !prompt?.trim()) {
    return { allowed: false, reason: 'Enter a world prompt before starting a live session.' };
  }
  return { allowed: true, reason: null };
}

/**
 * Resolve the effective catalog model and routes for a loaded/active world session so
 * deep-linked `/playground?worldSession=<uuid>` sessions display the real model name,
 * published rate, capabilities, live spend rate, and license notice (e.g. CC BY-NC-SA 4.0).
 */
export function resolveEffectiveWorldModel(
  catalog: Catalog,
  fallbackModel: Model,
  fallbackRoutes: readonly Route[],
  session: WorldSessionView | null,
): { model: Model; routes: readonly Route[] } {
  if (!session || session.modelId === fallbackModel.id) {
    return { model: fallbackModel, routes: fallbackRoutes };
  }
  const sessionModel = catalog.models.find((entry) => entry.id === session.modelId);
  if (!sessionModel) {
    return { model: fallbackModel, routes: fallbackRoutes };
  }
  const sessionRoutes = catalog.routes.filter((route) => route.modelId === sessionModel.id);
  return {
    model: sessionModel,
    routes: sessionRoutes.length > 0 ? sessionRoutes : fallbackRoutes,
  };
}

export function resolveWorldSessionDurationSeconds({
  session,
  draft,
  defaultDurationSeconds,
}: {
  session: Pick<WorldSessionView, 'maxDurationSeconds'> | null;
  draft: Pick<GenerateInput, 'input'>;
  defaultDurationSeconds: number;
}): number {
  if (session) return session.maxDurationSeconds;
  if (
    typeof draft.input.maxDurationSeconds === 'number' &&
    Number.isFinite(draft.input.maxDurationSeconds)
  ) {
    return draft.input.maxDurationSeconds;
  }
  return defaultDurationSeconds;
}

/**
 * Align the pricing/player draft with a loaded deep-linked world session so non-default
 * models (e.g. `robbyant/lingbot-world-2` opened from `/playground?worldSession=<uuid>`)
 * never carry stale fallback `modelId`, `routeId`, or `routing.deploymentIds` from `google/genie-4`.
 */
export function buildWorldPricingDraft({
  draft,
  effectiveModel,
  effectiveRoutes,
  session,
}: {
  draft: GenerateInput;
  effectiveModel: Model;
  effectiveRoutes: readonly Route[];
  session: WorldSessionView | null;
}): GenerateInput {
  if (!session) return draft;
  const effectiveDeploymentIds = [...new Set(effectiveRoutes.map((route) => route.deploymentId))];
  const { endpointRegions: _endpointRegions, ...restRouting } = draft.routing ?? {};
  return {
    ...draft,
    modelId: effectiveModel.id,
    operation: 'world-session',
    routeId: session.routeId,
    input:
      session.modelId === draft.modelId
        ? { ...draft.input, maxDurationSeconds: session.maxDurationSeconds }
        : { ...session.input, maxDurationSeconds: session.maxDurationSeconds },
    routing: {
      ...restRouting,
      ...(effectiveDeploymentIds.length > 0 ? { deploymentIds: effectiveDeploymentIds } : {}),
    },
  };
}

/**
 * Build the `POST /v1/world-sessions` payload without clamping `maxCostMicros` to a local
 * OSS catalog quote (which omits EE platform fees and would trigger false 422s). Only forward
 * `maxCostMicros` when explicitly supplied on the draft.
 */
export function buildWorldSessionCreatePayload({
  modelId,
  draft,
  effectiveDurationSeconds,
}: {
  modelId: string;
  draft: GenerateInput;
  effectiveDurationSeconds: number;
}): {
  modelId: string;
  operation: 'world-session';
  input: GenerateInput['input'];
  routeId?: string;
  billing?: GenerateInput['billing'];
  routing?: GenerateInput['routing'];
  maxCostMicros?: number;
} {
  return {
    modelId,
    operation: 'world-session',
    input: {
      ...draft.input,
      maxDurationSeconds: effectiveDurationSeconds,
    },
    ...(draft.routeId ? { routeId: draft.routeId } : {}),
    ...(draft.billing ? { billing: draft.billing } : {}),
    ...(draft.routing ? { routing: draft.routing } : {}),
    ...(draft.maxCostMicros !== undefined ? { maxCostMicros: draft.maxCostMicros } : {}),
  };
}

/**
 * Sniff image magic bytes on Google Genie 4 `step.delta` video frames before constructing a Blob.
 *
 * Official `genie.md.txt` publishes no video-codec override parameter on `world_setup` and
 * documents `image/jpeg` frames over WebSocket, yet live Genie 4 servers have been observed
 * tagging frames with `mime_type: "video/jpeg2000"`. Magic-byte sniffing lets Chromium decode
 * JPEG/PNG/WebP frames even when mislabeled, maps genuine JP2/J2K codestreams to `image/jp2`
 * (natively decodable in Safari), and flags JPEG 2000 so unsupported browsers surface an honest
 * decode hint instead of failing silently.
 */
export function resolveGoogleFrameMimeType(
  bytes: Uint8Array,
  declaredMimeType?: string,
): { mimeType: string; isJpeg2000: boolean } {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', isJpeg2000: false };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mimeType: 'image/png', isJpeg2000: false };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', isJpeg2000: false };
  }
  const isJp2Box =
    bytes.length >= 12 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x0c &&
    bytes[4] === 0x6a &&
    bytes[5] === 0x50 &&
    bytes[6] === 0x20 &&
    bytes[7] === 0x20;
  const isJ2kCodestream =
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0x4f &&
    bytes[2] === 0xff &&
    bytes[3] === 0x51;
  if (isJp2Box || isJ2kCodestream) {
    return { mimeType: 'image/jp2', isJpeg2000: true };
  }
  const normalized = (declaredMimeType ?? '').trim().toLowerCase();
  if (normalized.includes('jpeg2000') || normalized.includes('jp2') || normalized.includes('j2k')) {
    return { mimeType: 'image/jp2', isJpeg2000: true };
  }
  return { mimeType: normalized || 'image/jpeg', isJpeg2000: false };
}

/**
 * Whether tab close / navigation / unmount should attempt a keepalive `POST /end` to release
 * holds and concurrency slots — including after `/signal` fails while `session.status === 'creating'`.
 */
export function shouldEndWorldSessionOnUnload(
  phase: WorldSessionPlayerPhase,
  session: Pick<WorldSessionView, 'status'> | null,
): boolean {
  if (!session) return false;
  if (
    session.status === 'closing' ||
    session.status === 'ended' ||
    session.status === 'settled' ||
    session.status === 'failed'
  ) {
    return false;
  }
  if (phase === 'creating' || phase === 'signaling' || phase === 'live') {
    return true;
  }
  if (phase === 'error' && (session.status === 'creating' || session.status === 'active')) {
    return true;
  }
  return false;
}

/**
 * Whether enough of a started session is left to try its connection a second time. The try reuses
 * the same session and single-use ticket, so it can never start or charge another session.
 */
export function canRetryWorldConnection(
  session: Pick<WorldSessionView, 'activatedAt' | 'deadlineAt'>,
  sinceActivationMs: number,
): boolean {
  // Both times come from the server, so a wrong clock on this computer does not matter.
  const lengthMs = Date.parse(session.deadlineAt ?? '') - Date.parse(session.activatedAt ?? '');
  return lengthMs - sinceActivationMs - GOOGLE_WS_RETRY_DELAY_MS >= MIN_SESSION_LEFT_FOR_RETRY_MS;
}

/** Reserved and still connectable. With an `error`, nobody knows whether the provider took it. */
export function isUnclaimedWorldSession(
  session: WorldSessionView | null | undefined,
): session is WorldSessionView {
  return session?.status === 'creating' && !session.error;
}

/**
 * Why a start failed. `started`: the provider session runs or may run, so it has to be ended.
 * `taken`: the session is no longer waiting for a start, for example because another tab made it.
 */
class WorldStartError extends Error {
  constructor(
    message: string,
    readonly outcome: 'started' | 'taken' | 'refused',
  ) {
    super(message);
  }
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const record = body as { error?: unknown; message?: unknown };
  if (typeof record.error === 'string' && record.error) return record.error;
  if (record.error && typeof record.error === 'object') {
    const nested = (record.error as { message?: unknown }).message;
    if (typeof nested === 'string' && nested) return nested;
  }
  if (typeof record.message === 'string' && record.message) return record.message;
  return fallback;
}

async function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 1_500,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onState);
      resolve();
    }, timeoutMs);
    const onState = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onState);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

export interface PendingWorldSessionCreate {
  idempotencyKey: string;
  payloadFingerprint: string;
  modelId: string;
  createdAtMs: number;
}

const PENDING_WORLD_CREATE_STORAGE_KEY = 'opengen.world-session.pending-create.v1';
const PENDING_WORLD_CREATE_TTL_MS = 10 * 60_000;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonicalizeValue((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** Deterministic fingerprint of a world-session creation payload for idempotent browser recovery. */
export function worldSessionCreateFingerprint(payload: unknown): string {
  return JSON.stringify(canonicalizeValue(payload));
}

export function readPendingWorldCreate(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined,
  nowMs = Date.now(),
): PendingWorldSessionCreate | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_WORLD_CREATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingWorldSessionCreate>;
    if (
      typeof parsed.idempotencyKey !== 'string' ||
      !parsed.idempotencyKey ||
      typeof parsed.payloadFingerprint !== 'string' ||
      !parsed.payloadFingerprint ||
      typeof parsed.modelId !== 'string' ||
      typeof parsed.createdAtMs !== 'number'
    ) {
      storage.removeItem(PENDING_WORLD_CREATE_STORAGE_KEY);
      return null;
    }
    if (nowMs - parsed.createdAtMs > PENDING_WORLD_CREATE_TTL_MS) {
      storage.removeItem(PENDING_WORLD_CREATE_STORAGE_KEY);
      return null;
    }
    return parsed as PendingWorldSessionCreate;
  } catch {
    return null;
  }
}

export function writePendingWorldCreate(
  storage: Pick<Storage, 'setItem'> | undefined,
  pending: PendingWorldSessionCreate,
): void {
  if (!storage) return;
  try {
    storage.setItem(PENDING_WORLD_CREATE_STORAGE_KEY, JSON.stringify(pending));
  } catch {
    // Private browsing or quota errors fall back to the in-memory ref.
  }
}

export function clearPendingWorldCreate(storage: Pick<Storage, 'removeItem'> | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(PENDING_WORLD_CREATE_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
}

/** Definitive client rejections that prove no reservation was created under this key. */
export function isDefinitiveCreateRejectionStatus(status: number): boolean {
  return (
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 422 ||
    status === 429
  );
}

export type PendingWorldCreateLookupOutcome =
  | { kind: 'found'; session: WorldSessionView }
  | { kind: 'not_found' }
  | { kind: 'auth_required' }
  | { kind: 'ambiguous' };

export type PendingWorldCreateDecision =
  | { action: 'resume_creating'; clearPending: true; session: WorldSessionView }
  | { action: 'surface_existing'; clearPending: true; session: WorldSessionView }
  | { action: 'reuse_key'; clearPending: false; idempotencyKey: string }
  | { action: 'mint_new'; clearPending: true }
  | { action: 'auth_error'; clearPending: false }
  | { action: 'block_until_verified'; clearPending: false };

export function reconcilePendingWorldCreateLookup(
  pending: PendingWorldSessionCreate,
  payloadFingerprint: string,
  outcome: PendingWorldCreateLookupOutcome,
): PendingWorldCreateDecision {
  const samePayload = pending.payloadFingerprint === payloadFingerprint;
  if (outcome.kind === 'found') {
    const { session } = outcome;
    if (session.status === 'creating' && samePayload) {
      return { action: 'resume_creating', clearPending: true, session };
    }
    if (
      session.status === 'creating' ||
      session.status === 'active' ||
      session.status === 'closing'
    ) {
      return { action: 'surface_existing', clearPending: true, session };
    }
    // Terminal sessions ('ended', 'settled', 'failed') hold no funds or slot; never replay their key.
    return { action: 'mint_new', clearPending: true };
  }
  if (outcome.kind === 'auth_required') {
    return { action: 'auth_error', clearPending: false };
  }
  if (outcome.kind === 'not_found') {
    return samePayload
      ? { action: 'reuse_key', clearPending: false, idempotencyKey: pending.idempotencyKey }
      : { action: 'mint_new', clearPending: true };
  }
  return samePayload
    ? { action: 'reuse_key', clearPending: false, idempotencyKey: pending.idempotencyKey }
    : { action: 'block_until_verified', clearPending: false };
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ws-${crypto.randomUUID()}`;
  }
  return `ws-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
}

export const WorldSessionPlayer = forwardRef<WorldSessionPlayerHandle, WorldSessionPlayerProps>(
  function WorldSessionPlayer(
    {
      catalog,
      model,
      routes,
      draft,
      authenticated,
      canGenerate,
      authorityHeaders,
      initialWorldSessionId,
      initialSession = null,
      embedded = false,
      example = null,
      suspendPreview = false,
      onExpandExample,
      onDurationChange: _onDurationChange,
      onSessionStateChange,
      onControlStateChange,
    },
    ref,
  ) {
    const [session, setSession] = useState<WorldSessionView | null>(() => initialSession ?? null);
    const [phase, setPhase] = useState<WorldSessionPlayerPhase>(() => {
      if (initialSession) {
        if (initialSession.status === 'settled') return 'settled';
        if (initialSession.status === 'ended' || initialSession.status === 'closing')
          return 'ended';
        if (initialSession.status === 'failed') return 'error';
        return 'idle';
      }
      return initialWorldSessionId ? 'loading-session' : 'idle';
    });

    const { model: effectiveModel, routes: effectiveRoutes } = useMemo(
      () => resolveEffectiveWorldModel(catalog, model, routes, session),
      [catalog, model, routes, session],
    );
    const effectiveDefinition = getGenerationDefinition(effectiveModel.id, 'world-session');

    const defaultDurationSeconds =
      effectiveDefinition?.capabilities.session?.defaultMaxDurationSeconds ?? 60;
    const selectedDuration = resolveWorldSessionDurationSeconds({
      session,
      draft,
      defaultDurationSeconds,
    });

    const effectiveDraft = useMemo<GenerateInput>(
      () =>
        buildWorldPricingDraft({
          draft,
          effectiveModel,
          effectiveRoutes,
          session,
        }),
      [draft, effectiveModel, effectiveRoutes, session],
    );

    const preStartQuote = useMemo(
      () =>
        computeWorldSessionPreStartQuote({
          model: effectiveModel,
          routes: effectiveRoutes,
          draft: effectiveDraft,
          maxDurationSeconds: selectedDuration,
        }),
      [effectiveModel, effectiveRoutes, effectiveDraft, selectedDuration],
    );

    const [error, setError] = useState(() =>
      initialSession?.status === 'failed'
        ? (initialSession.error ?? 'This world session failed.')
        : initialSession?.status === 'creating'
          ? (initialSession.error ?? '')
          : '',
    );
    const [isMuted, setIsMuted] = useState(false);
    const [canvasFocused, setCanvasFocused] = useState(false);
    const [pressedActions, setPressedActions] = useState<string[]>([]);
    const [steerPrompt, setSteerPrompt] = useState('');
    const [steerStatus, setSteerStatus] = useState('');
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [remainingSeconds, setRemainingSeconds] = useState(
      preStartQuote.effectiveDurationSeconds,
    );
    const [streamReady, setStreamReady] = useState(false);
    const [googleCanvasActive, setGoogleCanvasActive] = useState(false);
    const [retryingConnection, setRetryingConnection] = useState(false);

    const viewportRef = useRef<HTMLDivElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const pcRef = useRef<RTCPeerConnection | null>(null);
    const dataChannelRef = useRef<RTCDataChannel | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const steeringBudgetRef = useRef<WorldSessionSteeringBudget>(DEFAULT_GOOGLE_STEERING_BUDGET);
    const steeringUsedTokensRef = useRef(0);
    const googleAudioCtxRef = useRef<AudioContext | null>(null);
    const googleGainRef = useRef<GainNode | null>(null);
    const googleNextAudioTimeRef = useRef(0);
    const googleVideoSeqRef = useRef(0);
    const googleLatestRenderedSeqRef = useRef(0);
    const googleTransportGenerationRef = useRef(0);
    const googleJpeg2000Ref = useRef(false);
    const falPromptVersionRef = useRef(1);
    const activeSessionRef = useRef<WorldSessionView | null>(null);
    const phaseRef = useRef<WorldSessionPlayerPhase>(phase);
    const isMutedRef = useRef(isMuted);
    const authorityRef = useRef<Record<string, string>>(authorityHeaders);
    const serverOffsetMsRef = useRef(0);
    const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
    /** Pending while the gateway has not yet answered a start. */
    const startAnsweredRef = useRef<Promise<void> | null>(null);
    /** Counts the starts, so that an abandoned one can tell whether another followed. */
    const startsRef = useRef(0);
    const endSentRef = useRef<string | null>(null);
    const pendingCreateRef = useRef<PendingWorldSessionCreate | null>(null);

    phaseRef.current = phase;
    isMutedRef.current = isMuted;
    authorityRef.current = authorityHeaders;
    activeSessionRef.current = session;

    const updateSession = useCallback(
      (next: WorldSessionView | null) => {
        activeSessionRef.current = next;
        setSession(next);
        onSessionStateChange?.(next);
      },
      [onSessionStateChange],
    );

    const closeTransport = useCallback((options: { sendComplete?: boolean } = {}) => {
      try {
        dataChannelRef.current?.close();
      } catch {
        /* ignore */
      }
      dataChannelRef.current = null;

      if (wsRef.current) {
        try {
          if (options.sendComplete && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ event_type: 'interaction.complete' }));
          }
          wsRef.current.close(1000, 'session_ended');
        } catch {
          /* ignore */
        }
        wsRef.current = null;
      }

      if (pcRef.current) {
        try {
          pcRef.current.getReceivers().forEach((receiver) => {
            try {
              receiver.track?.stop();
            } catch {
              /* ignore */
            }
          });
          pcRef.current.close();
        } catch {
          /* ignore */
        }
        pcRef.current = null;
      }

      if (videoRef.current?.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks?.().forEach((track) => track.stop());
        videoRef.current.srcObject = null;
      }
      if (audioRef.current?.srcObject) {
        const stream = audioRef.current.srcObject as MediaStream;
        stream.getTracks?.().forEach((track) => track.stop());
        audioRef.current.srcObject = null;
      }
      if (canvasRef.current) {
        const ctx = canvasRef.current.getContext('2d');
        ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      }
      if (googleAudioCtxRef.current) {
        void googleAudioCtxRef.current.close().catch(() => {});
        googleAudioCtxRef.current = null;
        googleGainRef.current = null;
      }
      googleNextAudioTimeRef.current = 0;
      googleVideoSeqRef.current = 0;
      googleLatestRenderedSeqRef.current = 0;
      googleTransportGenerationRef.current += 1;
      googleJpeg2000Ref.current = false;
      falPromptVersionRef.current = 1;
      setGoogleCanvasActive(false);
      setStreamReady(false);
      setRetryingConnection(false);
      setPressedActions([]);
    }, []);

    const sendControlMessage = useCallback((payload: Record<string, unknown>) => {
      const encoded = JSON.stringify(payload);
      if (dataChannelRef.current && dataChannelRef.current.readyState === 'open') {
        dataChannelRef.current.send(encoded);
        return true;
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(encoded);
        return true;
      }
      return false;
    }, []);

    // Load an existing session if deep-linked via ?worldSessionId=<uuid> (never auto-activates!).
    useEffect(() => {
      if (!initialWorldSessionId || !authenticated) {
        if (initialWorldSessionId && !authenticated) {
          setPhase('idle');
        }
        return;
      }
      if (initialSession && initialSession.id === initialWorldSessionId) {
        return;
      }
      const controller = new AbortController();
      setPhase('loading-session');
      setError('');
      void fetch(worldSessionPaths(initialWorldSessionId).get, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: authorityRef.current,
        signal: controller.signal,
      })
        .then(async (res) => {
          const body = await res.json();
          if (!res.ok) {
            throw new Error(extractErrorMessage(body, 'Could not load world session.'));
          }
          const loaded = ((body as { data?: WorldSessionView }).data ?? body) as WorldSessionView;
          updateSession(loaded);
          setRemainingSeconds(loaded.maxDurationSeconds);
          if (loaded.status === 'settled') setPhase('settled');
          else if (loaded.status === 'ended' || loaded.status === 'closing') setPhase('ended');
          else if (loaded.status === 'failed') {
            setError(loaded.error ?? 'This world session failed.');
            setPhase('error');
          } else {
            // Status 'creating' or 'active' waits for explicit user action to connect.
            setPhase('idle');
            setError(loaded.error ?? '');
          }
        })
        .catch((cause) => {
          if (controller.signal.aborted) return;
          setError(cause instanceof Error ? cause.message : 'Could not load world session.');
          setPhase('error');
        });
      return () => controller.abort();
    }, [initialWorldSessionId, initialSession, authenticated, updateSession]);

    /** Asks the gateway to start the session at the provider. Only a refusal means it did not. */
    const requestStart = useCallback(
      async (sessionId: string, payload: Record<string, unknown>, failure: string) => {
        let answered!: () => void;
        startAnsweredRef.current = new Promise<void>((resolve) => {
          answered = resolve;
        });
        try {
          const res = await fetch(worldSessionPaths(sessionId).signal, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', ...authorityRef.current },
            body: JSON.stringify(payload),
          }).catch(() => null);
          const body: unknown = await res?.json().catch(() => null);
          if (!res?.ok || !body) {
            const refused = res && res.status >= 400 && res.status < 500;
            throw new WorldStartError(
              extractErrorMessage(body, failure),
              refused ? (res.status === 409 ? 'taken' : 'refused') : 'started',
            );
          }
          return ((body as { data?: WorldSessionSignalResponse }).data ??
            body) as WorldSessionSignalResponse;
        } finally {
          startAnsweredRef.current = null;
          answered();
        }
      },
      [],
    );

    const requestEnd = useCallback(async (sessionId: string) => {
      const send = async () => {
        const res = await fetch(worldSessionPaths(sessionId).end, {
          method: 'POST',
          credentials: 'same-origin',
          keepalive: true,
          headers: authorityRef.current,
        });
        const body = await res.json();
        if (!res.ok) {
          throw new Error(extractErrorMessage(body, 'Failed to stop world session.'));
        }
        return ((body as { data?: WorldSessionEndResponse }).data ??
          body) as WorldSessionEndResponse;
      };
      // The gateway cannot end a session while it is being started, so ask again once it has.
      const startAnswered = startAnsweredRef.current;
      if (startAnswered) {
        const early = await send().catch(() => null);
        if (early && early.status !== 'creating') return early;
        await Promise.race([
          startAnswered,
          new Promise((resolve) => setTimeout(resolve, START_ANSWER_TIMEOUT_MS)),
        ]);
      }
      return send();
    }, []);

    const pollUntilSettled = useCallback(
      async (sessionId: string) => {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          try {
            const res = await fetch(worldSessionPaths(sessionId).get, {
              method: 'GET',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: authorityRef.current,
            });
            if (!res.ok) break;
            const body = await res.json();
            const refreshed = ((body as { data?: WorldSessionView }).data ??
              body) as WorldSessionView;
            if (phaseRef.current === 'creating' || activeSessionRef.current?.id !== sessionId)
              return;
            updateSession(refreshed);
            if (refreshed.status === 'settled') {
              setPhase('settled');
              notifyHeaderBalanceChanged();
              return;
            }
            if (refreshed.status === 'failed') {
              setPhase('error');
              setError(refreshed.error ?? 'World session failed during teardown.');
              notifyHeaderBalanceChanged();
              return;
            }
          } catch {
            break;
          }
        }
      },
      [updateSession],
    );

    /** Ends the session. A `reason` says why it was not the user who ended it. */
    const stopSession = useCallback(
      async (reason?: string) => {
        // While a session is being reserved, the page may still hold the finished one before it.
        const current = phaseRef.current === 'creating' ? null : activeSessionRef.current;
        closeTransport({ sendComplete: true });
        if (!current) {
          setPhase('idle');
          return;
        }
        const starting = phaseRef.current === 'signaling';
        setPhase('stopping');
        setError('');
        endSentRef.current = current.id;
        try {
          const ended = await requestEnd(current.id);
          notifyHeaderBalanceChanged();
          if (ended.status === 'creating') {
            // Not even the gateway knows yet whether the provider took this session.
            endSentRef.current = null;
            const unconfirmed =
              'OpenGen could not confirm whether this session started. Its hold stays until that is clear.';
            updateSession({ ...current, error: unconfirmed });
            setError(unconfirmed);
            setPhase('error');
            return;
          }
          updateSession({
            ...current,
            status: ended.status,
            endReason: ended.endReason,
            endedAt: ended.endedAt,
            settledMicros: ended.settledMicros,
          });
          if (reason) setError(`${reason} This session has ended.`);
          if (
            ended.status === 'settled' ||
            (ended.status === 'failed' && ended.settledMicros !== null)
          ) {
            setPhase('settled');
          } else if (ended.status === 'failed') {
            setError('World session ended without settling.');
            setPhase('error');
          } else {
            setPhase('ended');
            void pollUntilSettled(current.id);
          }
        } catch {
          // Lets leaving the page ask once more.
          endSentRef.current = null;
          const unconfirmed = `${reason ? `${reason} ` : ''}OpenGen could not confirm that this session has ended. If it still runs, it ends by itself shortly.`;
          if (starting && current.status === 'creating') {
            // A start was under way, so this session may no longer be waiting for one.
            updateSession({ ...current, error: unconfirmed });
          }
          setError(unconfirmed);
          setPhase('error');
        }
      },
      [closeTransport, pollUntilSettled, requestEnd, updateSession],
    );

    // Ensure tab close / navigation / unmount always attempts clean keepalive /end teardown!
    const endOnLeaveRef = useRef<() => void>(() => {});
    endOnLeaveRef.current = () => {
      const current = activeSessionRef.current;
      if (
        current &&
        endSentRef.current !== current.id &&
        shouldEndWorldSessionOnUnload(phaseRef.current, current)
      ) {
        void stopSession();
      }
    };
    useEffect(() => {
      const onUnload = () => endOnLeaveRef.current();
      window.addEventListener('pagehide', onUnload);
      window.addEventListener('beforeunload', onUnload);
      return () => {
        window.removeEventListener('pagehide', onUnload);
        window.removeEventListener('beforeunload', onUnload);
        onUnload();
        // Also abandons a start that has no session yet.
        closeTransport();
      };
    }, [closeTransport]);

    /** After a failed start the page shows what became of the session, not what it was before. */
    const finishFailedStart = useCallback(
      async (failed: WorldSessionView, cause: unknown) => {
        const message = cause instanceof Error ? cause.message : 'World session failed to start.';
        const outcome = cause instanceof WorldStartError ? cause.outcome : 'refused';
        if (outcome === 'started') {
          await stopSession(message);
          return;
        }
        let latest = failed;
        const generation = googleTransportGenerationRef.current;
        try {
          const res = await fetch(worldSessionPaths(failed.id).get, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: authorityRef.current,
          });
          if (res.ok) {
            const body = await res.json();
            latest = ((body as { data?: WorldSessionView }).data ?? body) as WorldSessionView;
          }
        } catch {
          // The last known state stays on the page.
        }
        if (generation !== googleTransportGenerationRef.current) return;
        notifyHeaderBalanceChanged();
        if (latest.status === 'active' || (outcome === 'taken' && latest.status === 'creating')) {
          // Whoever started it is using it, so leaving this page must not end it: 'idle' sees to that.
          updateSession({ ...latest, error: latest.error ?? message });
          setError(
            latest.status === 'active'
              ? 'This session is already running in another tab or app.'
              : message,
          );
          setPhase('idle');
          return;
        }
        updateSession(latest);
        setError(message);
        setPhase(
          latest.status === 'settled'
            ? 'settled'
            : latest.status === 'closing' || latest.status === 'ended'
              ? 'ended'
              : 'error',
        );
      },
      [stopSession, updateSession],
    );

    // 5-second heartbeat loop while session is live.
    useEffect(() => {
      if (phase !== 'live' || !session) return;
      const sessionId = session.id;
      let cancelled = false;

      const sendHeartbeat = async () => {
        try {
          const res = await fetch(worldSessionPaths(sessionId).heartbeat, {
            method: 'POST',
            credentials: 'same-origin',
            headers: authorityRef.current,
          });
          if (cancelled) return;
          if (!res.ok) {
            if (res.status === 404 || res.status === 409) {
              closeTransport();
              setPhase('ended');
              void pollUntilSettled(sessionId);
            }
            return;
          }
          const body = await res.json();
          const hb = ((body as { data?: WorldSessionHeartbeatResponse }).data ??
            body) as WorldSessionHeartbeatResponse;
          const serverNowMs = Date.parse(hb.serverNow);
          if (Number.isFinite(serverNowMs)) {
            serverOffsetMsRef.current = serverNowMs - Date.now();
          }
          if (hb.deadlineAt && activeSessionRef.current) {
            updateSession({
              ...activeSessionRef.current,
              status: hb.status,
              deadlineAt: hb.deadlineAt,
            });
          }
          setRemainingSeconds(Math.max(0, hb.remainingSeconds));
          if (
            !hb.alive ||
            hb.status === 'closing' ||
            hb.status === 'ended' ||
            hb.status === 'settled'
          ) {
            closeTransport();
            notifyHeaderBalanceChanged();
            setPhase(hb.status === 'settled' ? 'settled' : 'ended');
            if (hb.status !== 'settled') void pollUntilSettled(sessionId);
          }
        } catch {
          // Transient network hiccup; retry on next 5s tick.
        }
      };

      // The gateway has been counting since the activation, and connecting can take a while.
      void sendHeartbeat();
      const timer = setInterval(() => {
        void sendHeartbeat();
      }, HEARTBEAT_INTERVAL_MS);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }, [phase, session?.id, closeTransport, pollUntilSettled, updateSession]);

    // Smooth 500ms UI clock synced against server clock offset & deadline.
    useEffect(() => {
      if (phase !== 'live' || !session?.activatedAt || !session?.deadlineAt) return;
      const activatedMs = Date.parse(session.activatedAt);
      const deadlineMs = Date.parse(session.deadlineAt);
      if (!Number.isFinite(activatedMs) || !Number.isFinite(deadlineMs)) return;

      const tick = () => {
        const serverNow = Date.now() + serverOffsetMsRef.current;
        const elapsed = Math.max(
          0,
          Math.min(session.maxDurationSeconds, (serverNow - activatedMs) / 1000),
        );
        const remaining = Math.max(0, (deadlineMs - serverNow) / 1000);
        setElapsedSeconds(elapsed);
        setRemainingSeconds(remaining);
      };
      tick();
      const timer = setInterval(tick, 500);
      return () => clearInterval(timer);
    }, [phase, session?.activatedAt, session?.deadlineAt, session?.maxDurationSeconds]);

    useEffect(() => {
      if (googleGainRef.current) {
        googleGainRef.current.gain.value = isMuted ? 0 : 1;
      }
    }, [isMuted]);

    // Watchdog: never keep billing-preserving heartbeats running indefinitely on an empty viewport.
    useEffect(() => {
      if (phase !== 'live' || streamReady) return;
      const timer = setTimeout(() => {
        if (phaseRef.current === 'live') {
          void stopSession(
            googleJpeg2000Ref.current
              ? 'Genie 4 sent JPEG 2000 pictures, which this browser cannot show. Safari can.'
              : 'The world stream did not deliver playable media.',
          );
        }
      }, FIRST_MEDIA_FRAME_TIMEOUT_MS);
      return () => clearTimeout(timer);
    }, [phase, streamReady, stopSession]);

    const attachMediaTrack = useCallback((event: RTCTrackEvent) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      if (event.track.kind === 'video' && videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
        setStreamReady(true);
      } else if (event.track.kind === 'audio' && audioRef.current) {
        if (videoRef.current?.srcObject !== stream) {
          audioRef.current.srcObject = stream;
          void audioRef.current.play().catch(() => {});
        }
      }
    }, []);

    const renderGoogleVideoFrame = useCallback((base64Jpeg: string, mimeType = 'image/jpeg') => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const seq = ++googleVideoSeqRef.current;
      const transportGeneration = googleTransportGenerationRef.current;
      let bytes: Uint8Array;
      try {
        bytes = decodeBase64Bytes(base64Jpeg);
      } catch {
        return;
      }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const resolved = resolveGoogleFrameMimeType(copy, mimeType);
      const blob = new Blob([copy.buffer], { type: resolved.mimeType });
      const draw = (source: CanvasImageSource, width: number, height: number) => {
        const target = canvasRef.current;
        if (
          !target ||
          transportGeneration !== googleTransportGenerationRef.current ||
          seq <= googleLatestRenderedSeqRef.current
        ) {
          return;
        }
        googleLatestRenderedSeqRef.current = seq;
        if (width > 0 && height > 0 && (target.width !== width || target.height !== height)) {
          target.width = width;
          target.height = height;
        }
        const ctx = target.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(source, 0, 0, target.width, target.height);
        setGoogleCanvasActive(true);
        setStreamReady(true);
      };
      const notifyDecodeFailure = () => {
        if (
          !resolved.isJpeg2000 ||
          transportGeneration !== googleTransportGenerationRef.current ||
          googleJpeg2000Ref.current ||
          googleLatestRenderedSeqRef.current > 0
        ) {
          return;
        }
        googleJpeg2000Ref.current = true;
        setError(JPEG_2000_MESSAGE);
      };

      if (typeof createImageBitmap === 'function') {
        void createImageBitmap(blob)
          .then((bitmap) => {
            try {
              draw(bitmap, bitmap.width, bitmap.height);
            } finally {
              bitmap.close();
            }
          })
          .catch(notifyDecodeFailure);
        return;
      }
      if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
        const objectUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          try {
            draw(img, img.naturalWidth || canvas.width, img.naturalHeight || canvas.height);
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        };
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          notifyDecodeFailure();
        };
        img.src = objectUrl;
      }
    }, []);

    const scheduleGoogleAudioPcm = useCallback(
      (base64Pcm: string, sampleRate = 48_000, channels = 2) => {
        if (typeof AudioContext === 'undefined') return;
        let bytes: Uint8Array;
        try {
          bytes = decodeBase64Bytes(base64Pcm);
        } catch {
          return;
        }
        const safeRate =
          Number.isFinite(sampleRate) && sampleRate >= 8_000 && sampleRate <= 96_000
            ? Math.round(sampleRate)
            : 48_000;
        const safeChannels = channels === 1 ? 1 : 2;
        let left: Float32Array;
        let right: Float32Array;
        let frameCount: number;
        if (safeChannels === 1) {
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          frameCount = Math.floor(bytes.byteLength / 2);
          left = new Float32Array(frameCount);
          for (let i = 0; i < frameCount; i += 1) {
            left[i] = view.getInt16(i * 2, true) / 32768;
          }
          right = left;
        } else {
          ({ left, right, frameCount } = pcm16StereoToFloat32Channels(bytes));
        }
        if (frameCount <= 0) return;

        if (!googleAudioCtxRef.current) {
          const ctx = new AudioContext({ sampleRate: safeRate });
          const gain = ctx.createGain();
          gain.gain.value = isMutedRef.current ? 0 : 1;
          gain.connect(ctx.destination);
          googleAudioCtxRef.current = ctx;
          googleGainRef.current = gain;
        }
        const ctx = googleAudioCtxRef.current;
        const gain = googleGainRef.current;
        if (!ctx || !gain) return;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const buffer = ctx.createBuffer(2, frameCount, safeRate);
        buffer.copyToChannel(new Float32Array(left), 0);
        buffer.copyToChannel(new Float32Array(right), 1);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        const startAt = Math.max(ctx.currentTime + 0.04, googleNextAudioTimeRef.current);
        source.start(startAt);
        googleNextAudioTimeRef.current = startAt + buffer.duration;
      },
      [],
    );

    const connectFalWma = useCallback(
      async (created: WorldSessionView) => {
        if (typeof RTCPeerConnection === 'undefined') {
          throw new Error('WebRTC is unavailable in this browser.');
        }
        const generation = googleTransportGenerationRef.current;
        const stopIfAbandoned = () => {
          if (generation !== googleTransportGenerationRef.current) {
            throw new Error('Stopped while it was starting.');
          }
        };
        const iceRes = await fetch(worldSessionPaths(created.id).signal, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', ...authorityRef.current },
          body: JSON.stringify({ action: 'ice' }),
        });
        const iceBody = await iceRes.json();
        if (!iceRes.ok) {
          throw new Error(extractErrorMessage(iceBody, 'Failed to fetch WebRTC ICE servers.'));
        }
        const icePayload = ((iceBody as { data?: WorldSessionSignalResponse }).data ??
          iceBody) as WorldSessionSignalResponse;
        const iceServers =
          icePayload.protocol === 'fal-wma-webrtc-proxy' && icePayload.action === 'ice'
            ? icePayload.iceServers
            : [];

        stopIfAbandoned();
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
        const channel = pc.createDataChannel(FAL_WMA_CONTROL_CHANNEL_LABEL, { ordered: true });
        dataChannelRef.current = channel;
        falPromptVersionRef.current = 1;

        let initialConfigurePayload: Record<string, unknown> | undefined;
        let configureSent = false;
        let requiresConfiguredAck = false;
        let setupSettled = false;
        let resolveSetup!: () => void;
        let rejectSetup!: (reason: Error) => void;
        const setupPromise = new Promise<void>((resolve, reject) => {
          resolveSetup = resolve;
          rejectSetup = reject;
        });
        const finishSetupOk = () => {
          if (setupSettled) return;
          setupSettled = true;
          resolveSetup();
        };
        const finishSetupErr = (message: string) => {
          if (setupSettled) return;
          setupSettled = true;
          rejectSetup(new Error(message));
        };

        const transmitConfigureIfReady = () => {
          if (configureSent || channel.readyState !== 'open') return;
          configureSent = true;
          if (initialConfigurePayload) {
            channel.send(JSON.stringify(initialConfigurePayload));
            if (!requiresConfiguredAck) {
              finishSetupOk();
            }
          } else {
            finishSetupOk();
          }
        };

        channel.onopen = () => {
          if (pcRef.current !== pc) return;
          transmitConfigureIfReady();
        };
        channel.onerror = () => {
          if (pcRef.current !== pc) return;
          finishSetupErr('fal WMA control channel failed before session configuration completed.');
          if (phaseRef.current === 'live') {
            setError('Realtime control channel disconnected.');
          }
        };
        channel.onclose = () => {
          if (pcRef.current !== pc) return;
          finishSetupErr('fal WMA control channel closed before session configuration completed.');
        };
        channel.onmessage = (event) => {
          if (pcRef.current !== pc) return;
          if (typeof event.data !== 'string') return;
          try {
            const msg = JSON.parse(event.data) as Record<string, unknown>;
            if (msg.type === 'configured') {
              finishSetupOk();
              return;
            }
            if (msg.type === 'stream_exhausted') {
              closeTransport();
              setPhase('ended');
              void pollUntilSettled(created.id);
              return;
            }
            if (msg.type === 'error') {
              const errMsg =
                typeof msg.error === 'string' && msg.error
                  ? msg.error
                  : 'World runner rejected session configuration.';
              finishSetupErr(errMsg);
              if (phaseRef.current === 'live') {
                setError(errMsg);
              }
            }
          } catch {
            // Ignore non-JSON diagnostic frames.
          }
        };

        pc.ontrack = (event) => {
          if (pcRef.current !== pc) return;
          attachMediaTrack(event);
          if (configureSent) {
            finishSetupOk();
          }
        };
        pc.onconnectionstatechange = () => {
          if (pcRef.current !== pc) return;
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            finishSetupErr(
              'WebRTC media connection failed before session configuration completed.',
            );
            if (phaseRef.current === 'live') {
              void stopSession('WebRTC media connection disconnected.');
            }
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGatheringComplete(pc, 1_500);
        const localSdp = pc.localDescription?.sdp ?? offer.sdp;
        if (!localSdp) {
          throw new Error('Browser did not produce a valid SDP offer.');
        }

        stopIfAbandoned();
        const signalResp = await requestStart(
          created.id,
          { action: 'offer', sdp: localSdp },
          'Failed to negotiate world session SDP.',
        );
        stopIfAbandoned();
        if (signalResp.protocol !== 'fal-wma-webrtc-proxy' || signalResp.action !== 'offer') {
          throw new WorldStartError('Unexpected signaling response from gateway.', 'started');
        }
        updateSession({
          ...created,
          status: 'active',
          activatedAt: signalResp.activatedAt,
          deadlineAt: signalResp.deadlineAt,
        });

        initialConfigurePayload =
          signalResp.configurePayload ?? buildFalConfigurePayloadFromSession(created);
        requiresConfiguredAck =
          isFalConfiguredSessionModel(created.modelId) ||
          initialConfigurePayload?.protocol_version === 1;

        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: signalResp.answerSdp });
          transmitConfigureIfReady();
          const timeoutId = setTimeout(() => {
            finishSetupErr(
              'Timed out waiting for world runner control channel to accept initial configuration.',
            );
          }, FAL_SETUP_TIMEOUT_MS);
          try {
            await setupPromise;
          } finally {
            clearTimeout(timeoutId);
          }
        } catch (setupError) {
          // The offer already started upstream billing, so the caller ends the session at once.
          throw new WorldStartError(
            setupError instanceof Error ? setupError.message : 'World session setup failed.',
            'started',
          );
        }

        return {
          activatedAt: signalResp.activatedAt,
          deadlineAt: signalResp.deadlineAt,
        };
      },
      [
        attachMediaTrack,
        closeTransport,
        pollUntilSettled,
        requestStart,
        stopSession,
        updateSession,
      ],
    );

    const connectGoogleGenie = useCallback(
      async (created: WorldSessionView) => {
        if (typeof WebSocket === 'undefined') {
          throw new Error('WebSocket is unavailable in this browser.');
        }
        const generation = googleTransportGenerationRef.current;
        const abandoned = () => generation !== googleTransportGenerationRef.current;
        const signalResp = await requestStart(
          created.id,
          { action: 'activate', transport: 'websocket' },
          'Failed to activate Google Genie 4 session.',
        );
        const activatedAtMs = Date.now();
        if (abandoned()) throw new Error('Stopped while it was starting.');
        if (
          signalResp.protocol !== 'google-interactions-webrtc' &&
          signalResp.protocol !== 'google-interactions-ws'
        ) {
          throw new WorldStartError(
            'Unexpected Google Interactions activation payload.',
            'started',
          );
        }
        updateSession({
          ...created,
          status: 'active',
          activatedAt: signalResp.activatedAt,
          deadlineAt: signalResp.deadlineAt,
        });

        let createSocket: () => WebSocket;
        let connectEvent: { event_type: 'interaction.connect'; id: string } | null = null;
        let setupEvent: Record<string, unknown> | null = null;
        steeringUsedTokensRef.current = 0;

        if ('relayMode' in signalResp && signalResp.relayMode === 'server-metered') {
          steeringBudgetRef.current = signalResp.steeringBudget;
          // Managed sessions connect through OpenGen's single-use server-metered WebSocket relay;
          // the ticket travels in Sec-WebSocket-Protocol (never in query params) and the server
          // sends interaction.connect + world_setup automatically while enforcing steering ceilings.
          createSocket = () =>
            new WebSocket(signalResp.relayUrl, [
              'opengen-relay-v1',
              `opengen-ticket.${signalResp.relayToken}`,
            ]);
        } else {
          steeringBudgetRef.current = DEFAULT_GOOGLE_STEERING_BUDGET;
          // BYOK sessions connect directly to Google's official Live Interactions endpoint with
          // ?auth_token=<ephemeralToken>, then send interaction.connect followed by world_setup.
          createSocket = () =>
            new WebSocket(buildGoogleGenieBrowserWsUrl(signalResp.ephemeralToken));
          connectEvent = buildGoogleInteractionConnectEvent(signalResp.interactionId);
          setupEvent = buildGoogleWorldSetupEvent(signalResp.worldSetupPayload);
        }
        const openSocket = async (timeoutMs: number) => {
          const ws = createSocket();
          wsRef.current = ws;

          let openSettled = false;
          let resolveOpen!: () => void;
          let rejectOpen!: (reason: Error) => void;
          const openPromise = new Promise<void>((resolve, reject) => {
            resolveOpen = resolve;
            rejectOpen = reject;
          });
          const finishOpenOk = () => {
            if (openSettled) return;
            openSettled = true;
            resolveOpen();
          };
          const finishOpenErr = (message: string) => {
            if (openSettled) return;
            openSettled = true;
            rejectOpen(new Error(message));
          };

          ws.addEventListener('open', () => {
            if (wsRef.current !== ws) return;
            if (connectEvent) {
              ws.send(JSON.stringify(connectEvent));
            }
            if (setupEvent) {
              ws.send(JSON.stringify(setupEvent));
            }
            finishOpenOk();
          });

          ws.addEventListener('message', (event) => {
            if (wsRef.current !== ws) return;
            const handleRaw = (raw: string) => {
              if (wsRef.current !== ws) return;
              for (const parsed of parseGoogleWorldEvents(raw)) {
                if (wsRef.current !== ws) return;
                if (parsed.kind === 'video') {
                  renderGoogleVideoFrame(parsed.data, parsed.mimeType);
                  continue;
                }
                if (parsed.kind === 'audio') {
                  scheduleGoogleAudioPcm(parsed.data, parsed.sampleRate, parsed.channels);
                  continue;
                }
                if (parsed.kind === 'completed') {
                  closeTransport({ sendComplete: false });
                  setPhase('ended');
                  void pollUntilSettled(created.id);
                  return;
                }
                if (parsed.kind === 'error') {
                  if (
                    phaseRef.current === 'live' &&
                    parsed.code &&
                    NON_FATAL_RELAY_ERROR_CODES.has(parsed.code)
                  ) {
                    setSteerStatus(parsed.message);
                    continue;
                  }
                  if (phaseRef.current === 'live') {
                    // Reaching the reserved length is how a full session ends, not a failure.
                    void stopSession(
                      parsed.code === 'deadline_reached' ? undefined : parsed.message,
                    );
                  } else {
                    setError(parsed.message);
                  }
                  return;
                }
              }
            };
            if (typeof event.data === 'string') {
              handleRaw(event.data);
            } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
              void event.data
                .text()
                .then(handleRaw)
                .catch(() => {});
            } else if (event.data instanceof ArrayBuffer) {
              handleRaw(new TextDecoder('utf-8').decode(new Uint8Array(event.data)));
            }
          });

          ws.addEventListener('error', () => {
            if (wsRef.current !== ws) return;
            const msg = 'Realtime connection to Google Genie 4 encountered a transport error.';
            finishOpenErr(msg);
            if (phaseRef.current === 'live') {
              void stopSession(msg);
            }
          });

          ws.addEventListener('close', () => {
            if (wsRef.current !== ws) return;
            finishOpenErr('Google Genie 4 realtime connection closed before setup completed.');
            if (phaseRef.current === 'live') {
              void stopSession('Google Genie 4 realtime connection closed.');
            }
          });

          const timeoutId = setTimeout(() => {
            finishOpenErr('Timed out connecting to Google Genie 4 realtime stream.');
          }, timeoutMs);
          try {
            await openPromise;
          } finally {
            clearTimeout(timeoutId);
          }
        };

        try {
          await openSocket(GOOGLE_WS_OPEN_TIMEOUT_MS);
        } catch (firstError) {
          // Activation already created the upstream interaction, so the caller ends the session.
          const failure = new WorldStartError(
            firstError instanceof Error ? firstError.message : 'Google Genie 4 did not connect.',
            'started',
          );
          if (abandoned() || !canRetryWorldConnection(signalResp, Date.now() - activatedAtMs)) {
            throw failure;
          }
          // Browsers open one WebSocket per host at a time, so the first has to be gone.
          const firstSocket = wsRef.current;
          wsRef.current = null;
          firstSocket?.close();
          setRetryingConnection(true);
          await new Promise((resolve) => setTimeout(resolve, GOOGLE_WS_RETRY_DELAY_MS));
          if (abandoned()) throw failure;
          try {
            await openSocket(GOOGLE_WS_RETRY_OPEN_TIMEOUT_MS);
          } catch {
            throw new WorldStartError(
              'Google Genie 4 could not be reached, even with a second try.',
              'started',
            );
          }
          setRetryingConnection(false);
        }

        return {
          activatedAt: signalResp.activatedAt,
          deadlineAt: signalResp.deadlineAt,
        };
      },
      [
        closeTransport,
        pollUntilSettled,
        renderGoogleVideoFrame,
        requestStart,
        scheduleGoogleAudioPcm,
        stopSession,
        updateSession,
      ],
    );

    const handleStartSession = useCallback(async () => {
      const gate = canStartWorldSession({
        phase: phaseRef.current,
        authenticated,
        canGenerate,
        existingSession: isUnclaimedWorldSession(activeSessionRef.current)
          ? activeSessionRef.current
          : null,
        promptRequired: Boolean(effectiveDefinition?.promptRequired),
        prompt: effectiveDraft.input.prompt,
      });
      if (!gate.allowed) {
        if (gate.reason) setError(gate.reason);
        return;
      }

      setError('');
      setSteerStatus('');
      endSentRef.current = null;
      closeTransport();
      // Every later closeTransport() (Stop, leaving the page, the end of the stream) moves this on.
      const generation = googleTransportGenerationRef.current;
      const abandoned = () => generation !== googleTransportGenerationRef.current;
      const start = ++startsRef.current;

      let currentSession = isUnclaimedWorldSession(activeSessionRef.current)
        ? activeSessionRef.current
        : null;

      try {
        if (!currentSession) {
          setPhase('creating');
          const payload = buildWorldSessionCreatePayload({
            modelId: effectiveModel.id,
            draft,
            effectiveDurationSeconds: preStartQuote.effectiveDurationSeconds,
          });
          const payloadFingerprint = worldSessionCreateFingerprint(payload);
          const sessionStore = typeof window !== 'undefined' ? window.sessionStorage : undefined;
          let pending = pendingCreateRef.current ?? readPendingWorldCreate(sessionStore);
          let idempotencyKey: string | null = null;
          const clearPending = () => {
            pendingCreateRef.current = null;
            clearPendingWorldCreate(sessionStore);
          };
          // Stop, or leaving the page, came first: gives the hold back unless a newer start has it.
          const releaseAbandoned = async (sessionId: string, key: string) => {
            const ownsPending = () =>
              (pendingCreateRef.current ?? readPendingWorldCreate(sessionStore))?.idempotencyKey ===
              key;
            const usedByNewerStart =
              activeSessionRef.current?.id === sessionId ||
              (start !== startsRef.current && phaseRef.current === 'creating' && ownsPending());
            if (usedByNewerStart) return;
            try {
              await requestEnd(sessionId);
              if (ownsPending()) clearPending();
            } catch {
              // The next start finds the session through the pending key.
              if (start === startsRef.current) {
                setError(
                  'OpenGen could not confirm that the stopped session released its hold. An unused hold is released by itself within a few minutes.',
                );
              }
            }
            notifyHeaderBalanceChanged();
          };

          // If a previous create request had an ambiguous/lost response, recover read-only via
          // GET /v1/world-sessions/lookup BEFORE ever minting another idempotency key or hold.
          if (pending) {
            let outcome: PendingWorldCreateLookupOutcome = { kind: 'ambiguous' };
            try {
              const lookupRes = await fetch(worldSessionLookupPath(pending.idempotencyKey), {
                method: 'GET',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: authorityRef.current,
              });
              if (lookupRes.ok) {
                const lookupBody = await lookupRes.json();
                const recovered = ((lookupBody as { data?: WorldSessionView }).data ??
                  lookupBody) as WorldSessionView;
                if (recovered && typeof recovered.id === 'string') {
                  outcome = { kind: 'found', session: recovered };
                }
              } else if (lookupRes.status === 404) {
                outcome = { kind: 'not_found' };
              } else if (lookupRes.status === 401 || lookupRes.status === 403) {
                outcome = { kind: 'auth_required' };
              }
            } catch {
              outcome = { kind: 'ambiguous' };
            }

            if (abandoned()) {
              if (outcome.kind === 'found' && outcome.session.status === 'creating') {
                await releaseAbandoned(outcome.session.id, pending.idempotencyKey);
              }
              return;
            }
            const decision = reconcilePendingWorldCreateLookup(
              pending,
              payloadFingerprint,
              outcome,
            );
            if (decision.clearPending) clearPending();
            if (decision.action === 'resume_creating') {
              currentSession = decision.session;
              updateSession(decision.session);
              notifyHeaderBalanceChanged();
            } else if (decision.action === 'surface_existing') {
              updateSession(decision.session);
              notifyHeaderBalanceChanged();
              setPhase('idle');
              setError(
                'Recovered your previous pending world session. Connect to it or release its hold before starting another.',
              );
              return;
            } else if (decision.action === 'auth_error') {
              setPhase('error');
              setError(
                'Sign in again to verify or recover your previous world session before creating another.',
              );
              return;
            } else if (decision.action === 'block_until_verified') {
              setPhase('error');
              setError(
                'Your previous world session creation could not be verified yet. Retry with the same settings or check Activity before changing settings.',
              );
              return;
            } else if (decision.action === 'reuse_key') {
              idempotencyKey = decision.idempotencyKey;
            }
          }

          if (!currentSession) {
            if (!idempotencyKey) {
              idempotencyKey = generateIdempotencyKey();
              const nextPending: PendingWorldSessionCreate = {
                idempotencyKey,
                payloadFingerprint,
                modelId: effectiveModel.id,
                createdAtMs: Date.now(),
              };
              pendingCreateRef.current = nextPending;
              writePendingWorldCreate(sessionStore, nextPending);
            }

            const createRes = await fetch('/v1/world-sessions', {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'content-type': 'application/json',
                'idempotency-key': idempotencyKey,
                ...authorityRef.current,
              },
              body: JSON.stringify(payload),
            });

            let createBody: unknown = null;
            let bodyParsed = false;
            try {
              createBody = await createRes.json();
              bodyParsed = true;
            } catch {
              bodyParsed = false;
            }

            if (!createRes.ok) {
              if (isDefinitiveCreateRejectionStatus(createRes.status)) clearPending();
              throw new Error(extractErrorMessage(createBody, 'Could not create world session.'));
            }
            if (!bodyParsed || !createBody || typeof createBody !== 'object') {
              throw new Error(
                'Session creation response could not be decoded. Click Start again to recover the created session safely.',
              );
            }
            const resolved = ((createBody as { data?: WorldSessionView }).data ??
              createBody) as WorldSessionView;
            if (!resolved || typeof resolved.id !== 'string') {
              throw new Error(
                'Session creation response was incomplete. Click Start again to recover the created session safely.',
              );
            }
            if (abandoned()) {
              await releaseAbandoned(resolved.id, idempotencyKey);
              return;
            }
            clearPending();
            currentSession = resolved;
            updateSession(currentSession);
            notifyHeaderBalanceChanged();
          }
        }

        if (abandoned()) return;
        setPhase('signaling');
        const timing =
          currentSession.protocol === 'fal-wma-webrtc-proxy'
            ? await connectFalWma(currentSession)
            : await connectGoogleGenie(currentSession);
        if (abandoned()) return;

        const liveSession: WorldSessionView = {
          ...currentSession,
          status: 'active',
          activatedAt: timing.activatedAt,
          deadlineAt: timing.deadlineAt,
        };
        updateSession(liveSession);
        setElapsedSeconds(0);
        setRemainingSeconds(liveSession.maxDurationSeconds);
        setPhase('live');
        viewportRef.current?.focus({ preventScroll: true });
      } catch (cause) {
        // Whoever abandoned the start has ended the session and shows what became of it.
        if (abandoned()) return;
        closeTransport();
        if (currentSession) {
          await finishFailedStart(currentSession, cause);
        } else {
          setError(cause instanceof Error ? cause.message : 'World session failed to start.');
          setPhase('error');
        }
      }
    }, [
      authenticated,
      canGenerate,
      closeTransport,
      connectFalWma,
      connectGoogleGenie,
      draft,
      effectiveDefinition?.promptRequired,
      effectiveDraft.input.prompt,
      effectiveModel.id,
      finishFailedStart,
      preStartQuote.effectiveDurationSeconds,
      requestEnd,
      updateSession,
    ]);

    // Keyboard steering scoped strictly to focused canvas.
    const handleViewportKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Escape') {
          event.currentTarget.blur();
          setCanvasFocused(false);
          setPressedActions([]);
          return;
        }
        if (phase !== 'live' || event.repeat) return;
        if (!shouldCaptureCanvasKeyEvent(event.nativeEvent, canvasFocused)) return;
        event.preventDefault();
        const action = KEY_TO_ACTION[event.code];
        if (!action) return;
        setPressedActions((prev) => (prev.includes(action) ? prev : [...prev, action]));
        const googleKey = GOOGLE_GENIE_KEY_MAP[event.code];
        if (wsRef.current) {
          if (googleKey) {
            sendControlMessage({
              event_type: 'user_action',
              action: 'key_down',
              input: googleKey,
            });
          }
          return;
        }
        sendControlMessage({ type: 'user_action', kind: 'key_down', key: event.code, action });
      },
      [canvasFocused, phase, sendControlMessage],
    );

    const handleViewportKeyUp = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (phase !== 'live') return;
        const action = KEY_TO_ACTION[event.code];
        if (!action) return;
        setPressedActions((prev) => prev.filter((item) => item !== action));
        const googleKey = GOOGLE_GENIE_KEY_MAP[event.code];
        if (wsRef.current) {
          if (googleKey) {
            sendControlMessage({
              event_type: 'user_action',
              action: 'key_up',
              input: googleKey,
            });
          }
          return;
        }
        sendControlMessage({ type: 'user_action', kind: 'key_up', key: event.code, action });
      },
      [phase, sendControlMessage],
    );

    const triggerPadAction = useCallback(
      (action: string, active: boolean) => {
        if (phase !== 'live') return;
        setPressedActions((prev) =>
          active
            ? prev.includes(action)
              ? prev
              : [...prev, action]
            : prev.filter((a) => a !== action),
        );
        const googleKey = ACTION_TO_GOOGLE_KEY[action];
        if (wsRef.current) {
          if (googleKey) {
            sendControlMessage({
              event_type: 'user_action',
              action: active ? 'key_down' : 'key_up',
              input: googleKey,
            });
          }
          return;
        }
        sendControlMessage({
          type: 'user_action',
          kind: active ? 'key_down' : 'key_up',
          action,
        });
      },
      [phase, sendControlMessage],
    );

    const handleSteerSubmit = useCallback(
      (event: FormEvent) => {
        event.preventDefault();
        const trimmed = steerPrompt.trim();
        if (!trimmed || phase !== 'live') return;
        let payload: Record<string, unknown>;
        if (wsRef.current) {
          const budget = steeringBudgetRef.current;
          const bytes = utf8ByteLength(trimmed);
          if (bytes > budget.maxSteeringMessageBytes) {
            setSteerStatus(
              `Keep live steering prompts under ${budget.maxSteeringMessageBytes} bytes.`,
            );
            return;
          }
          const estimatedTokens = 64 + bytes;
          if (steeringUsedTokensRef.current + estimatedTokens > budget.maxSteeringInputTokens) {
            setSteerStatus('Session steering token budget reached for this run.');
            return;
          }
          payload = {
            event_type: 'input',
            content: [{ type: 'text', text: trimmed }],
          };
          const sent = sendControlMessage(payload);
          if (sent) {
            steeringUsedTokensRef.current += estimatedTokens;
            setSteerPrompt('');
          }
          setSteerStatus(
            sent ? 'Steering prompt sent.' : 'Transport connecting — try again in a moment.',
          );
          return;
        }
        if (isFalConfiguredSessionModel(effectiveModel.id)) {
          falPromptVersionRef.current += 1;
          payload = {
            type: 'prompt',
            prompt_version: falPromptVersionRef.current,
            prompt: trimmed,
          };
        } else {
          payload = {
            type: 'prompt',
            prompt: trimmed,
          };
        }
        const sent = sendControlMessage(payload);
        setSteerStatus(
          sent ? 'Steering prompt sent.' : 'Transport connecting — try again in a moment.',
        );
        if (sent) setSteerPrompt('');
      },
      [effectiveModel.id, phase, sendControlMessage, steerPrompt],
    );

    const activeRoute =
      effectiveRoutes.find((r) => r.id === (session?.routeId ?? draft.routeId)) ??
      effectiveRoutes.find((r) => r.status !== 'retired' && r.operations.includes('world-session'));
    const activeRouteLabel = activeRoute
      ? formatRouteLabel(routeIdentity(catalog, activeRoute, 'world-session', effectiveRoutes))
      : null;
    const researchOnly = isResearchOnlyLicense(effectiveModel.license);
    const supportsPromptSteering = Boolean(
      preStartQuote.capabilities?.controls.includes('prompt-steering'),
    );
    const startGate = canStartWorldSession({
      phase,
      authenticated,
      canGenerate,
      existingSession: isUnclaimedWorldSession(session) ? session : null,
      promptRequired: Boolean(effectiveDefinition?.promptRequired),
      prompt: effectiveDraft.input.prompt,
    });

    const liveEstimatedSpendMicros =
      preStartQuote.rateMicrosPerSecond !== null
        ? Math.round(
            Math.max(preStartQuote.minBillableSeconds, elapsedSeconds) *
              preStartQuote.rateMicrosPerSecond,
          )
        : null;

    const isLiveOrConnecting =
      phase === 'creating' || phase === 'signaling' || phase === 'live' || phase === 'stopping';
    const isTerminal = phase === 'ended' || phase === 'settled';
    const prepareNewSession = () => {
      updateSession(null);
      setPhase('idle');
      setError('');
    };
    const releasedMicros =
      session && session.settledMicros !== null
        ? Math.max(0, session.reservedMicros - session.settledMicros)
        : null;

    useImperativeHandle(
      ref,
      () => ({
        startSession: handleStartSession,
        stopSession,
      }),
      [handleStartSession, stopSession],
    );

    useEffect(() => {
      onControlStateChange?.({
        phase,
        session,
        effectiveModel,
        effectiveRoutes,
        preStartQuote,
        canStart: startGate.allowed,
        startReason: startGate.reason,
        error,
        isLiveOrConnecting,
      });
    }, [
      onControlStateChange,
      phase,
      session,
      effectiveModel,
      effectiveRoutes,
      preStartQuote,
      startGate.allowed,
      startGate.reason,
      error,
      isLiveOrConnecting,
    ]);

    const effectiveHoldMicros = isUnclaimedWorldSession(session)
      ? session.reservedMicros
      : preStartQuote.maxHoldMicros;

    return (
      <section
        className={embedded ? `${styles.shell} ${styles.shellEmbedded}` : styles.shell}
        data-testid="world-session-player"
        aria-label={`${effectiveModel.name} interactive world session`}
      >
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <span className={styles.worldTag}>
              <Icon name="globe" size={14} />
              Live World Session
            </span>
            <h2>{effectiveModel.name}</h2>
          </div>
          <span
            className={[
              styles.statusPill,
              phase === 'live' && remainingSeconds <= 15
                ? styles.statusWarning
                : phase === 'live'
                  ? styles.statusLive
                  : phase === 'error'
                    ? styles.statusError
                    : phase === 'stopping'
                      ? styles.statusWarning
                      : '',
            ]
              .filter(Boolean)
              .join(' ')}
            role="status"
            data-phase={phase}
          >
            <span className={styles.statusDot} aria-hidden="true" />
            {phase === 'idle'
              ? isUnclaimedWorldSession(session)
                ? 'Ready to connect'
                : session
                  ? 'Not connected'
                  : 'Idle · No hold yet'
              : phase === 'loading-session'
                ? 'Loading session'
                : phase === 'creating'
                  ? 'Reserving hold'
                  : phase === 'signaling'
                    ? 'Connecting WebRTC'
                    : phase === 'live'
                      ? 'Live'
                      : phase === 'stopping'
                        ? 'Stopping'
                        : phase === 'settled'
                          ? `Settled · ${formatSessionUsd(session?.settledMicros ?? null)}`
                          : phase === 'ended'
                            ? 'Ended · Settling'
                            : 'Error'}
          </span>
        </div>

        {researchOnly && (
          <div className={styles.licenseBanner} role="note" data-testid="research-only-license">
            <span className={styles.licenseTag}>Research-only license</span>
            <span>
              <strong>{effectiveModel.license}</strong> — verify upstream license restrictions
              before any commercial deployment.
              {effectiveModel.source?.url && (
                <>
                  {' '}
                  <a
                    className="text-link"
                    href={effectiveModel.source.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    License terms ↗
                  </a>
                </>
              )}
            </span>
          </div>
        )}

        {phase === 'idle' && example && example.kind === 'video' && (
          <div className={styles.previewCard} data-testid="world-session-example-preview">
            <div className={styles.previewStage}>
              <PlaygroundVideo
                key={example.src}
                src={example.src}
                poster={example.thumbnail}
                label={example.title}
                suspended={suspendPreview}
              />
              <span className={styles.previewBadge}>
                Verified session preview · {example.settings}
              </span>
              {onExpandExample && (
                <button
                  type="button"
                  className={styles.previewExpand}
                  aria-label="Expand verified session preview"
                  aria-haspopup="dialog"
                  onClick={onExpandExample}
                >
                  <Icon name="external" size={16} />
                </button>
              )}
            </div>
            <div className={styles.previewCaption}>
              <strong>{example.title}</strong>
              {example.license && <span className={styles.previewLicense}>{example.license}</span>}
            </div>
          </div>
        )}

        {!isLiveOrConnecting && !isTerminal && (
          <div className={styles.disclosureCard} data-testid="world-session-disclosure">
            {isUnclaimedWorldSession(session) && (
              <div
                className={`${styles.unclaimedBanner} og-private-content ph-no-capture`}
                data-og-private="true"
              >
                <p className={styles.disclosureNote}>
                  Loaded unclaimed session <code>{session.id}</code> (max{' '}
                  {session.maxDurationSeconds}
                  s, hold {formatSessionUsd(session.reservedMicros)}). Upstream streaming has not
                  started yet — select <strong>Connect &amp; Start World Session</strong> to stream,
                  or release the hold below.
                </p>
                <div className={styles.unclaimedActions}>
                  <button
                    type="button"
                    className={styles.actionBtn}
                    data-testid="release-world-session-hold-btn"
                    onClick={() => void stopSession()}
                  >
                    Release hold &amp; cancel
                  </button>
                </div>
              </div>
            )}

            {session && !isUnclaimedWorldSession(session) && (
              <div className={styles.unclaimedActions}>
                <button type="button" className={styles.actionBtn} onClick={prepareNewSession}>
                  Prepare new session
                </button>
              </div>
            )}

            <p className={styles.disclosureNote}>
              Sessions never auto-start on page load. Starting reserves up to{' '}
              <strong>{formatSessionUsd(effectiveHoldMicros)}</strong> for up to{' '}
              <strong>{preStartQuote.effectiveDurationSeconds}s</strong> (minimum billable{' '}
              {preStartQuote.minBillableSeconds}s · cap {preStartQuote.maxAllowedSeconds}s). You are
              billed only for active session usage; any unused hold is released automatically when
              you click Stop.
            </p>

            {effectiveModel.id === 'google/genie-4' && (
              <p className={styles.disclosureNote} data-testid="world-session-speed-note">
                <strong>Needs a fast connection.</strong> Genie 4 sends about 120 Mbit/s while it
                runs, close to 900 MB a minute. On a slower connection the picture can stutter or
                fall behind.
              </p>
            )}

            <div className={styles.metaCaps}>
              <span className={styles.metaCapChip}>{preStartQuote.rateLabel}</span>
              {preStartQuote.capabilities?.fps && (
                <span className={styles.metaCapChip}>{preStartQuote.capabilities.fps} fps</span>
              )}
              {preStartQuote.capabilities && (
                <span className={styles.metaCapChip}>
                  Controls: {preStartQuote.capabilities.controls.join(', ')}
                </span>
              )}
            </div>

            <div className={styles.controlsLegend} aria-label="Interactive controls overview">
              <span className={styles.controlsLegendItem}>
                <kbd>W A S D</kbd> Move
              </span>
              <span className={styles.controlsLegendItem}>
                <kbd>Drag</kbd> Look
              </span>
              {supportsPromptSteering && (
                <span className={styles.controlsLegendItem}>
                  <kbd>Steer</kbd> Live prompt updates
                </span>
              )}
              <span className={styles.controlsLegendItem}>
                <kbd>Esc</kbd> Release keyboard
              </span>
            </div>
          </div>
        )}

        {isLiveOrConnecting && (
          <>
            {phase === 'live' && remainingSeconds <= 15 && (
              <div className={styles.countdownBanner} role="status">
                Session ends automatically in {Math.ceil(remainingSeconds)}s to enforce your{' '}
                {session?.maxDurationSeconds}s spend cap.
              </div>
            )}

            <div
              ref={viewportRef}
              tabIndex={0}
              role="application"
              aria-label="Interactive world viewport. Focus to steer with W A S D or arrow keys; press Escape to release keyboard."
              className={`${styles.viewportWrap} ${canvasFocused ? styles.viewportFocused : ''}`.trim()}
              onFocus={() => setCanvasFocused(true)}
              onBlur={() => {
                setCanvasFocused(false);
                setPressedActions([]);
              }}
              onClick={(event) => event.currentTarget.focus()}
              onKeyDown={handleViewportKeyDown}
              onKeyUp={handleViewportKeyUp}
              onPointerDown={(event) => {
                event.currentTarget.focus();
                pointerDownRef.current = { x: event.clientX, y: event.clientY };
              }}
              onPointerMove={(event) => {
                if (!pointerDownRef.current || phase !== 'live') return;
                const dx = event.clientX - pointerDownRef.current.x;
                const dy = event.clientY - pointerDownRef.current.y;
                pointerDownRef.current = { x: event.clientX, y: event.clientY };
                if (!wsRef.current && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
                  sendControlMessage({ type: 'camera', dx, dy });
                }
              }}
              onPointerUp={() => {
                pointerDownRef.current = null;
              }}
              onPointerCancel={() => {
                pointerDownRef.current = null;
              }}
            >
              <video
                ref={videoRef}
                className={`${styles.video} og-private-content ph-no-capture`}
                data-og-private="true"
                hidden={googleCanvasActive}
                playsInline
                autoPlay
                muted={isMuted}
              />
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                className={`${styles.canvas} og-private-content ph-no-capture`}
                data-og-private="true"
                hidden={!googleCanvasActive}
              />
              <audio ref={audioRef} autoPlay muted={isMuted} />

              {(phase !== 'live' || !streamReady) && (
                <div className={styles.viewportOverlay} role="status">
                  <div>
                    <strong>
                      {phase === 'creating'
                        ? 'Reserving bounded session hold…'
                        : phase === 'signaling'
                          ? retryingConnection
                            ? 'The first try did not connect. Trying once more…'
                            : 'Negotiating secure world stream…'
                          : phase === 'live'
                            ? 'Waiting for first playable world frame…'
                            : 'Stopping session & releasing unused hold…'}
                    </strong>
                    <p className={styles.disclosureNote}>
                      Provider credentials stay strictly server-side.
                    </p>
                  </div>
                </div>
              )}

              {phase === 'live' && (
                <div className={styles.hudTop}>
                  <div className={styles.hudGroup}>
                    <span className={styles.hudChip}>
                      {formatSessionClock(elapsedSeconds)} /{' '}
                      {formatSessionClock(
                        session?.maxDurationSeconds ?? preStartQuote.effectiveDurationSeconds,
                      )}
                    </span>
                    <span className={styles.hudChip}>{Math.ceil(remainingSeconds)}s left</span>
                    {liveEstimatedSpendMicros !== null && (
                      <span className={`${styles.hudChip} ${styles.hudCost}`}>
                        Est. {formatSessionUsd(liveEstimatedSpendMicros)}
                      </span>
                    )}
                    {session && (
                      <span className={styles.hudChip}>
                        Hold {formatSessionUsd(session.reservedMicros)}
                      </span>
                    )}
                  </div>
                  <span className={styles.hudChip}>
                    {canvasFocused
                      ? 'Keyboard active (Esc to release)'
                      : streamReady
                        ? 'Click canvas to steer'
                        : 'Stream negotiating…'}
                  </span>
                </div>
              )}
            </div>

            <div className={styles.liveControlsRow}>
              <div
                className={styles.padGroup}
                role="group"
                aria-label="Directional movement controls"
              >
                {(
                  [
                    ['W', 'move_forward'],
                    ['A', 'move_left'],
                    ['S', 'move_backward'],
                    ['D', 'move_right'],
                  ] as const
                ).map(([label, action]) => (
                  <button
                    key={action}
                    type="button"
                    className={styles.keycap}
                    data-active={pressedActions.includes(action) ? 'true' : undefined}
                    aria-label={action.replace('_', ' ')}
                    onPointerDown={() => triggerPadAction(action, true)}
                    onPointerUp={() => triggerPadAction(action, false)}
                    onPointerLeave={() => triggerPadAction(action, false)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  className={styles.actionBtn}
                  aria-pressed={isMuted}
                  onClick={() => setIsMuted((prev) => !prev)}
                >
                  {isMuted ? 'Unmute' : 'Mute'}
                </button>
              </div>

              <button
                type="button"
                className={styles.stopBtn}
                data-testid="stop-world-session-btn"
                disabled={phase === 'stopping'}
                onClick={() => void stopSession()}
              >
                {phase === 'stopping' ? 'Stopping…' : 'Stop Session'}
              </button>
            </div>

            {supportsPromptSteering && (
              <form className={styles.steerForm} onSubmit={handleSteerSubmit}>
                <input
                  type="text"
                  maxLength={GENIE_MAX_STEERING_MESSAGE_BYTES}
                  className={`${styles.steerInput} og-private-content ph-no-capture`}
                  data-og-private="true"
                  aria-label="Live prompt steering"
                  placeholder="Steer the world live (e.g. “turn the sky into golden sunset”)…"
                  value={steerPrompt}
                  onChange={(event) => setSteerPrompt(event.target.value)}
                />
                <button
                  type="submit"
                  className={styles.actionBtn}
                  disabled={phase !== 'live' || !steerPrompt.trim()}
                >
                  Steer world
                </button>
              </form>
            )}
            {steerStatus && (
              <p
                className={`${styles.controlHint} og-private-content ph-no-capture`}
                data-og-private="true"
                role="status"
              >
                {steerStatus}
              </p>
            )}
            <p className={styles.controlHint}>
              Focus the canvas to steer with WASD / Arrow keys or drag to look. Typing in text
              inputs never triggers movement. Heartbeat syncs every 5s; closing the tab ends the
              session.
            </p>
          </>
        )}

        {error && (
          <p
            className={`${styles.errorBox} og-private-content ph-no-capture`}
            data-og-private="true"
            role="alert"
          >
            {error}
          </p>
        )}

        {isTerminal && session && (
          <div
            className={`${baseStyles.receiptCard} og-private-content ph-no-capture`}
            data-og-private="true"
            data-testid="world-session-summary"
          >
            <div className={baseStyles.receiptHead}>
              <div
                className={`job-status ${session.status === 'settled' ? 'succeeded' : 'running'}`}
                role="status"
              >
                <span className="status-dot" />
                Session {session.status}
                {session.endReason ? ` · ${session.endReason.replaceAll('_', ' ')}` : ''}
              </div>
              <code className="job-id">{session.id}</code>
            </div>
            <dl className={baseStyles.receiptFacts}>
              <div>
                <dt>Model</dt>
                <dd>{effectiveModel.name} · world-session</dd>
              </div>
              {activeRouteLabel && (
                <div>
                  <dt>Route</dt>
                  <dd>{activeRouteLabel}</dd>
                </div>
              )}
              <div>
                <dt>Credit hold</dt>
                <dd>{formatSessionUsd(session.reservedMicros)}</dd>
              </div>
              <div>
                <dt>Final settled</dt>
                <dd>
                  {session.settledMicros !== null
                    ? formatSessionUsd(session.settledMicros)
                    : 'Settling…'}
                </dd>
              </div>
              <div>
                <dt>Hold released</dt>
                <dd>{releasedMicros !== null ? formatSessionUsd(releasedMicros) : 'Pending'}</dd>
              </div>
            </dl>
            {phase === 'ended' && error && (
              <p className={styles.disclosureNote}>
                The charge is still being worked out. Any unused hold is released when it is final,
                usually within about 10 minutes.
              </p>
            )}
            <div className={baseStyles.outputActions}>
              <button type="button" onClick={prepareNewSession}>
                Prepare new session
              </button>
            </div>
          </div>
        )}
      </section>
    );
  },
);
