import { GUIDE_TRANSFER } from './guide-transfer';
import type { Operation } from '@media-router/contracts';
import { canonicalModelId } from '@media-router/contracts/route-helpers';

export const PLAYGROUND_PREFILL_KEY = 'opengen.playground.v1:prompt-prefill';
const PLAYGROUND_PREFILL_TTL_MS = 15 * 60 * 1000;
const MAX_PREFILL_PROMPT_LENGTH = 8_000;

export type PlaygroundPrefillSource = 'reverse-video-preview';

export interface PlaygroundPromptPrefill {
  modelId: string;
  operation?: Operation;
  prompt: string;
  /** Allowlisted origin tag for orientation copy in Playground. Never arbitrary storage text. */
  source?: PlaygroundPrefillSource;
  /** From an example that has a script instead of a prompt. Never read from storage. */
  script?: string;
  settings?: {
    routeId: string;
    resolution?: string;
    duration?: number;
    maxDurationSeconds?: number;
    audio?: boolean;
    quality?: string;
  };
}

function parsePrefillSource(value: unknown): PlaygroundPrefillSource | undefined {
  return value === 'reverse-video-preview' ? 'reverse-video-preview' : undefined;
}

// Only these public sample controls may accompany a prompt. Never carry
// routing overrides, credentials, references or money fields from storage.
function sampleSettings(value: unknown): PlaygroundPromptPrefill['settings'] {
  if (!value || typeof value !== 'object') return;
  const { routeId, resolution, duration, maxDurationSeconds, audio, quality } = value as Record<
    string,
    unknown
  >;
  if (typeof routeId !== 'string') return;
  const safeMaxDuration =
    typeof maxDurationSeconds === 'number' &&
    Number.isFinite(maxDurationSeconds) &&
    maxDurationSeconds > 0 &&
    maxDurationSeconds <= 3600
      ? { maxDurationSeconds: Math.trunc(maxDurationSeconds) }
      : {};
  if (resolution === undefined) return { routeId, ...safeMaxDuration }; // Speech / 3D without resolution.
  if (typeof resolution !== 'string') return;
  return {
    routeId,
    resolution,
    ...(typeof duration === 'number' &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration <= Number.MAX_SAFE_INTEGER
      ? { duration }
      : {}),
    ...safeMaxDuration,
    ...(typeof quality === 'string' &&
    ['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(quality)
      ? { quality }
      : {}),
    ...(typeof audio === 'boolean' ? { audio } : {}),
  };
}

export function prefillInput({ prompt, script, settings }: PlaygroundPromptPrefill) {
  if (script) return { script };
  if (!settings) return { prompt };
  const { routeId: _, ...controls } = settings;
  return { prompt, ...controls };
}

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Stores a short-lived, public, text-only prompt handoff in tab sessionStorage so
 * clicking through from a hero comparison or model surface opens Playground with
 * the prompt pre-populated (including across a sign-in redirect). Never stores
 * private assets, job IDs, or credentials.
 */
export function writePlaygroundPrefill(
  prefill: PlaygroundPromptPrefill,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const prompt = prefill.prompt.trim().slice(0, MAX_PREFILL_PROMPT_LENGTH);
    if (!prompt) {
      storage.removeItem(PLAYGROUND_PREFILL_KEY);
      return;
    }
    const modelId = canonicalModelId(prefill.modelId);
    const source = parsePrefillSource(prefill.source);
    storage.setItem(
      PLAYGROUND_PREFILL_KEY,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        modelId,
        ...(prefill.operation ? { operation: prefill.operation } : {}),
        ...(source ? { source } : {}),
        prompt,
        settings: sampleSettings(prefill.settings),
      }),
    );
  } catch {
    /* Storage is optional for public prompt handoff. */
  }
}

export function clearPlaygroundPrefill(storage: Storage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(PLAYGROUND_PREFILL_KEY);
    storage.removeItem(GUIDE_TRANSFER);
  } catch {
    /* Storage is optional. */
  }
}

/**
 * Consumes a matching prompt prefill at most once. Leaves mismatched entries intact
 * only if they are unexpired (clears stale/invalid payloads immediately).
 */
export function consumePlaygroundPrefill(
  modelId: string,
  operation: Operation,
  storage: Storage | null = defaultStorage(),
  routeId?: string,
): PlaygroundPromptPrefill | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PLAYGROUND_PREFILL_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed as { version?: unknown }).version !== 1 ||
      typeof (parsed as { savedAt?: unknown }).savedAt !== 'number' ||
      typeof (parsed as { modelId?: unknown }).modelId !== 'string' ||
      typeof (parsed as { prompt?: unknown }).prompt !== 'string'
    ) {
      storage.removeItem(PLAYGROUND_PREFILL_KEY);
      return null;
    }
    const age = Date.now() - (parsed as { savedAt: number }).savedAt;
    if (age < 0 || age > PLAYGROUND_PREFILL_TTL_MS) {
      storage.removeItem(PLAYGROUND_PREFILL_KEY);
      return null;
    }
    const savedModelId = canonicalModelId((parsed as { modelId: string }).modelId);
    const savedOperation = (parsed as { operation?: unknown }).operation;
    if (savedModelId !== canonicalModelId(modelId)) return null;
    if (typeof savedOperation === 'string' && savedOperation !== operation) return null;
    const settings = sampleSettings('settings' in parsed ? parsed.settings : undefined);
    if (settings && settings.routeId !== routeId) return null;
    const source = parsePrefillSource('source' in parsed ? parsed.source : undefined);
    const prompt = (parsed as { prompt: string }).prompt.trim().slice(0, MAX_PREFILL_PROMPT_LENGTH);
    storage.removeItem(PLAYGROUND_PREFILL_KEY);
    if (!prompt) return null;
    return {
      modelId: savedModelId,
      ...(settings ? { settings } : {}),
      ...(typeof savedOperation === 'string' ? { operation: savedOperation as Operation } : {}),
      ...(source ? { source } : {}),
      prompt,
    };
  } catch {
    clearPlaygroundPrefill(storage);
    return null;
  }
}

export const COMPARISON_PREFILL_KEY = 'opengen.comparison.v1:prompt-prefill';
const MAX_COMPARISON_PROMPT_LENGTH = 32_000;

export interface ComparisonPromptHandoff {
  prompt: string;
  routeIds: [string, string];
  workspaceId?: string;
}

function comparisonPrefillStorageKey(workspaceId?: string): string {
  return workspaceId
    ? `${COMPARISON_PREFILL_KEY}:${encodeURIComponent(workspaceId)}`
    : COMPARISON_PREFILL_KEY;
}

/**
 * Transfers a private comparison prompt through same-tab sessionStorage instead of
 * embedding customer input in GET navigation URLs, browser history, or Referer headers.
 */
export function writeComparisonPromptHandoff(
  handoff: ComparisonPromptHandoff,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage) return;
  const key = comparisonPrefillStorageKey(handoff.workspaceId);
  try {
    const prompt = handoff.prompt.trim().slice(0, MAX_COMPARISON_PROMPT_LENGTH);
    if (!prompt) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(
      key,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        routeIds: handoff.routeIds,
        prompt,
      }),
    );
  } catch {
    /* Storage is optional for private tab handoff. */
  }
}

export function clearComparisonPromptHandoff(
  workspaceId?: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(comparisonPrefillStorageKey(workspaceId));
    if (workspaceId) storage.removeItem(COMPARISON_PREFILL_KEY);
  } catch {
    /* Storage is optional. */
  }
}

export function peekComparisonPromptHandoff(
  {
    routeIds,
    workspaceId,
  }: {
    routeIds?: readonly [string, string];
    workspaceId?: string;
  } = {},
  storage: Storage | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  const keys = workspaceId
    ? [comparisonPrefillStorageKey(workspaceId), COMPARISON_PREFILL_KEY]
    : [COMPARISON_PREFILL_KEY];
  for (const key of keys) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        (parsed as { version?: unknown }).version !== 1 ||
        typeof (parsed as { savedAt?: unknown }).savedAt !== 'number' ||
        typeof (parsed as { prompt?: unknown }).prompt !== 'string' ||
        !Array.isArray((parsed as { routeIds?: unknown }).routeIds) ||
        (parsed as { routeIds: unknown[] }).routeIds.length !== 2
      ) {
        continue;
      }
      const age = Date.now() - (parsed as { savedAt: number }).savedAt;
      if (age < 0 || age > PLAYGROUND_PREFILL_TTL_MS) continue;
      const savedRoutes = (parsed as { routeIds: unknown[] }).routeIds;
      if (routeIds && (savedRoutes[0] !== routeIds[0] || savedRoutes[1] !== routeIds[1])) {
        continue;
      }
      const prompt = (parsed as { prompt: string }).prompt
        .trim()
        .slice(0, MAX_COMPARISON_PROMPT_LENGTH);
      if (prompt) return prompt;
    } catch {
      /* Storage read is optional for public comparison preview. */
    }
  }
  return null;
}

export function consumeComparisonPromptHandoff(
  {
    routeIds,
    workspaceId,
  }: {
    routeIds?: readonly [string, string];
    workspaceId?: string;
  } = {},
  storage: Storage | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  const keys = workspaceId
    ? [comparisonPrefillStorageKey(workspaceId), COMPARISON_PREFILL_KEY]
    : [COMPARISON_PREFILL_KEY];
  for (const key of keys) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        (parsed as { version?: unknown }).version !== 1 ||
        typeof (parsed as { savedAt?: unknown }).savedAt !== 'number' ||
        typeof (parsed as { prompt?: unknown }).prompt !== 'string' ||
        !Array.isArray((parsed as { routeIds?: unknown }).routeIds) ||
        (parsed as { routeIds: unknown[] }).routeIds.length !== 2
      ) {
        storage.removeItem(key);
        continue;
      }
      const age = Date.now() - (parsed as { savedAt: number }).savedAt;
      if (age < 0 || age > PLAYGROUND_PREFILL_TTL_MS) {
        storage.removeItem(key);
        continue;
      }
      const savedRoutes = (parsed as { routeIds: unknown[] }).routeIds;
      if (routeIds && (savedRoutes[0] !== routeIds[0] || savedRoutes[1] !== routeIds[1])) {
        continue;
      }
      storage.removeItem(key);
      const prompt = (parsed as { prompt: string }).prompt
        .trim()
        .slice(0, MAX_COMPARISON_PROMPT_LENGTH);
      if (prompt) return prompt;
    } catch {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}
