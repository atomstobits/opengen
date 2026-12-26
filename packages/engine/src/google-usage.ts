import { providerObject } from './provider-http.js';

const NANO_PER_MICRO = 1_000n;

function safeNonnegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function nanoToMicrosCeil(nanoUsd: bigint): number | null {
  if (nanoUsd < 0n) return null;
  const micros = (nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

function allowsResidualTextOutput(
  body: Record<string, unknown>,
  mediaModality: 'image' | 'video',
  textOutputTokens: number,
  thoughtTokens: number,
  mediaOutputTokens: number,
): boolean {
  // Live GCP Billing SKU evidence (2026-11-27, opengen-dev, gemini-3.1-flash-lite-image)
  // confirmed that Gemini Interactions image responses can fold thought-step tokens into
  // total_output_tokens while reporting total_thought_tokens: 0 and omitting `text` from
  // output_tokens_by_modality, billing the residual tokens under the text-output SKU (same
  // rate as thought tokens). Only accept that residual when the response steps strictly prove
  // a single image output plus thought/text steps with no other modalities or tool steps.
  if (
    mediaModality !== 'image' ||
    textOutputTokens !== 0 ||
    thoughtTokens !== 0 ||
    mediaOutputTokens <= 0 ||
    !Array.isArray(body.steps) ||
    body.steps.length === 0
  )
    return false;
  let sawThoughtOrText = false;
  let imageBlocks = 0;
  for (const rawStep of body.steps) {
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) return false;
    const step = providerObject(rawStep);
    if (step.type === 'user_input') continue;
    if (step.type === 'thought') {
      sawThoughtOrText = true;
      continue;
    }
    if (step.type === 'model_output') {
      if (!Array.isArray(step.content) || step.content.length === 0) return false;
      for (const rawBlock of step.content) {
        if (!rawBlock || typeof rawBlock !== 'object' || Array.isArray(rawBlock)) return false;
        const block = providerObject(rawBlock);
        if (block.type === 'image') imageBlocks += 1;
        else if (block.type === 'text') sawThoughtOrText = true;
        else return false;
      }
      continue;
    }
    return false;
  }
  return sawThoughtOrText && imageBlocks === 1;
}

function parseGoogleInteractionTokens(
  body: Record<string, unknown>,
  mediaModality: 'image' | 'video',
): { inputTokens: number; textAndThoughtTokens: number; mediaOutputTokens: number } | null {
  if (!body.usage || typeof body.usage !== 'object' || Array.isArray(body.usage)) return null;
  const usage = providerObject(body.usage);

  const totalTokens = safeNonnegativeInt(usage.total_tokens);
  const inputTokens = safeNonnegativeInt(usage.total_input_tokens);
  const outputTokens = safeNonnegativeInt(usage.total_output_tokens);
  if (totalTokens === null || inputTokens === null || outputTokens === null) return null;

  const thoughtTokens =
    usage.total_thought_tokens === undefined ? 0 : safeNonnegativeInt(usage.total_thought_tokens);
  const cachedTokens =
    usage.total_cached_tokens === undefined ? 0 : safeNonnegativeInt(usage.total_cached_tokens);
  const toolTokens =
    usage.total_tool_use_tokens === undefined ? 0 : safeNonnegativeInt(usage.total_tool_use_tokens);
  if (thoughtTokens === null || cachedTokens === null || toolTokens === null) return null;
  // Fail closed when cached or tool tokens appear so discounted/grounding tiers are never mispriced.
  if (cachedTokens !== 0 || toolTokens !== 0) return null;
  // Require strict token conservation across the interaction response.
  if (inputTokens + outputTokens + thoughtTokens !== totalTokens) return null;

  if (usage.output_tokens_by_modality === undefined || usage.output_tokens_by_modality === null) {
    if (outputTokens !== 0) return null;
    return {
      inputTokens,
      textAndThoughtTokens: thoughtTokens,
      mediaOutputTokens: 0,
    };
  }
  if (!Array.isArray(usage.output_tokens_by_modality)) return null;
  let textOutputTokens = 0;
  let mediaOutputTokens = 0;
  for (const item of usage.output_tokens_by_modality) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const entry = providerObject(item);
    const modality = typeof entry.modality === 'string' ? entry.modality.toLowerCase() : '';
    const tokens = safeNonnegativeInt(entry.tokens);
    if (tokens === null) return null;
    if (modality === 'text') textOutputTokens += tokens;
    else if (modality === mediaModality) mediaOutputTokens += tokens;
    else if (tokens > 0) return null;
  }
  const accountedOutputTokens = textOutputTokens + mediaOutputTokens;
  if (accountedOutputTokens > outputTokens) return null;
  const residualOutputTokens = outputTokens - accountedOutputTokens;
  if (
    residualOutputTokens > 0 &&
    !allowsResidualTextOutput(
      body,
      mediaModality,
      textOutputTokens,
      thoughtTokens,
      mediaOutputTokens,
    )
  )
    return null;

  return {
    inputTokens,
    textAndThoughtTokens: textOutputTokens + thoughtTokens + residualOutputTokens,
    mediaOutputTokens,
  };
}

const googleImageTokenNanoUsd: Record<string, readonly [bigint, bigint, bigint]> = {
  'gemini-nano-banana-3': [1_500n, 7_500n, 30_000n],
  'gemini-nano-banana-2.1': [1_500n, 7_500n, 30_000n],
  'gemini-3-pro-image': [2_000n, 12_000n, 120_000n],
  'gemini-3.1-flash-image': [500n, 3_000n, 60_000n],
  'gemini-3.1-flash-lite-image': [250n, 1_500n, 30_000n],
};

// Effective December 3, 2026, Google routes all gemini-omni-1.1-flash requests to gemini-omni-1.2-flash and bills at $12/1M video output.
const googleVideoOutputNanoUsd: Record<string, bigint> = {
  'gemini-omni-1.1-flash': 12_000n,
  'gemini-omni-1.2-flash': 12_000n,
};

// Published Genie 4 interactive world rates (2026-12-16): $1.50/1M input (1,500 nano/tok),
// $9.00/1M text output (9,000 nano/tok), $17.50/1M video+audio output (17,500 nano/tok).
const googleWorldOutputNanoUsd: Record<string, bigint> = {
  'genie-4': 17_500n,
};

/** Exact Gemini Developer API standard image token rates per model checkpoint. */
export function observedGoogleImageCostMicros(
  body: Record<string, unknown>,
  upstreamModelId = 'gemini-nano-banana-2.1',
): number | null {
  const rates = googleImageTokenNanoUsd[upstreamModelId];
  if (!rates) return null;
  const parsed = parseGoogleInteractionTokens(body, 'image');
  if (!parsed) return null;
  const nanoUsd =
    BigInt(parsed.inputTokens) * rates[0] +
    BigInt(parsed.textAndThoughtTokens) * rates[1] +
    BigInt(parsed.mediaOutputTokens) * rates[2];
  return nanoToMicrosCeil(nanoUsd);
}

/** Gemini Omni 1.1 (routed to 1.2 effective Dec 3, 2026) and 1.2 standard token rates ($12/1M video out). */
export function observedGoogleVideoCostMicros(
  body: Record<string, unknown>,
  upstreamModelId = 'gemini-omni-1.1-flash',
): number | null {
  const videoNano = googleVideoOutputNanoUsd[upstreamModelId];
  if (videoNano === undefined) return null;
  const parsed = parseGoogleInteractionTokens(body, 'video');
  if (!parsed) return null;
  const nanoUsd =
    BigInt(parsed.inputTokens) * 1_500n +
    BigInt(parsed.textAndThoughtTokens) * 9_000n +
    BigInt(parsed.mediaOutputTokens) * videoNano;
  return nanoToMicrosCeil(nanoUsd);
}

/**
 * Gemini Interactions API hard-blocks prohibited/invalid inputs prior to model generation:
 * `status: 'failed'`, no `usage` object, and `steps` containing strictly `user_input` / `error`
 * entries (zero `model_output`, zero `thought`, zero tool steps). Per Google API billing policy,
 * pre-generation hard blocks are unbilled. Interactions omitting `steps` or containing any
 * `model_output`/`thought` step remain fail-closed (`false`) so holds wait for reconciliation.
 */
export function isGooglePreGenerationZeroBillFailure(
  body: Record<string, unknown>,
  failureCategory: 'policy' | 'invalid' | 'technical' | 'unknown',
): boolean {
  if (body.status !== 'failed') return false;
  if (failureCategory !== 'policy' && failureCategory !== 'invalid') return false;
  if (body.usage !== undefined && body.usage !== null) return false;
  if (!Array.isArray(body.steps) || body.steps.length === 0) return false;
  let sawUserInput = false;
  for (const rawStep of body.steps) {
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) return false;
    const stepType =
      typeof (rawStep as Record<string, unknown>).type === 'string'
        ? ((rawStep as Record<string, unknown>).type as string).trim().toLowerCase()
        : '';
    if (stepType === 'user_input') {
      sawUserInput = true;
      continue;
    }
    if (stepType === 'error') continue;
    return false;
  }
  return sawUserInput;
}

/** Google DeepMind Genie 4 interactive world token rates ($1.50/1M in, $9/1M text out, $17.50/1M video out). */
export function observedGoogleWorldCostMicros(
  resource: Record<string, unknown>,
  upstreamModelId = 'genie-4',
): number | null {
  const videoNano = googleWorldOutputNanoUsd[upstreamModelId];
  if (videoNano === undefined) return null;
  // Live events carry the interaction resource (and its usage) one level down.
  const body =
    resource.usage === undefined &&
    resource.interaction !== null &&
    typeof resource.interaction === 'object'
      ? providerObject(resource.interaction)
      : resource;
  const parsed = parseGoogleInteractionTokens(body, 'video');
  if (!parsed) return null;
  const nanoUsd =
    BigInt(parsed.inputTokens) * 1_500n +
    BigInt(parsed.textAndThoughtTokens) * 9_000n +
    BigInt(parsed.mediaOutputTokens) * videoNano;
  return nanoToMicrosCeil(nanoUsd);
}
