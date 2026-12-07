import type { Operation } from '@media-router/contracts';
import { canonicalModelId } from '@media-router/contracts/route-helpers';

export const PLAYGROUND_PREFILL_KEY = 'opengen.playground.v1:prompt-prefill';
const PLAYGROUND_PREFILL_TTL_MS = 15 * 60 * 1000;
const MAX_PREFILL_PROMPT_LENGTH = 8_000;

export interface PlaygroundPromptPrefill {
  modelId: string;
  operation?: Operation;
  prompt: string;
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
    storage.setItem(
      PLAYGROUND_PREFILL_KEY,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        modelId,
        ...(prefill.operation ? { operation: prefill.operation } : {}),
        prompt,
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
    const prompt = (parsed as { prompt: string }).prompt.trim().slice(0, MAX_PREFILL_PROMPT_LENGTH);
    storage.removeItem(PLAYGROUND_PREFILL_KEY);
    if (!prompt) return null;
    return {
      modelId: savedModelId,
      ...(typeof savedOperation === 'string' ? { operation: savedOperation as Operation } : {}),
      prompt,
    };
  } catch {
    clearPlaygroundPrefill(storage);
    return null;
  }
}
