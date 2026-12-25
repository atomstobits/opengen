import { createHash } from 'node:crypto';
import type { GenerateInput, GenerationArguments, OutputAsset } from '@media-router/contracts';
import {
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  assetReferenceUrl,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { longRequestFetch } from './long-request.js';
import { providerObject, submitProviderBytes, submitProviderJson } from './provider-http.js';
import { detectedMediaType } from './output.js';
import {
  captureProviderResult,
  persistInlineOutput,
  type CaptureProviderOutputs,
} from './adapter-output.js';
import type { DeliverySource } from './delivery.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  hasNonEmptyOrMalformedArray,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const models = new Set([
  'gpt-image-2',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
]);
const OPENAI_TTS_MODEL = 'gpt-4o-mini-tts';
const OPENAI_TTS_VOICES = new Set([
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
  'marin',
  'cedar',
]);
const NANO_PER_MICRO = 1_000n;

function openAITtsUsageMicros(usage: unknown): number | null {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const record = usage as Record<string, unknown>;
  const inputTokens = safeNonnegativeInt(record.input_tokens);
  const outputTokens = safeNonnegativeInt(record.output_tokens);
  const totalTokens = safeNonnegativeInt(record.total_tokens);
  if (
    inputTokens === null ||
    outputTokens === null ||
    totalTokens === null ||
    outputTokens <= 0 ||
    inputTokens + outputTokens !== totalTokens
  ) {
    return null;
  }
  const nanoUsd = BigInt(inputTokens) * 600n + BigInt(outputTokens) * 12_000n;
  const micros = Number((nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO);
  return Number.isSafeInteger(micros) && micros >= 0 ? micros : null;
}

function parseOpenAiTtsSse(
  raw: Buffer,
  maxDecodedBytes: number,
): { bytes: Buffer; billedCostMicros: number | null } {
  const text = raw.toString('utf8');
  const lines = text.split(/\r?\n/);
  const audioChunks: Buffer[] = [];
  let decodedLength = 0;
  let billedCostMicros: number | null = null;
  let sawDone = false;
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (!payload || payload === '[DONE]') return;
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(payload);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      parsed = value as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.type === 'speech.audio.delta' && typeof parsed.audio === 'string') {
      const chunk = Buffer.from(parsed.audio, 'base64');
      decodedLength += chunk.byteLength;
      if (decodedLength > maxDecodedBytes) {
        throw new SubmissionUnknown('OpenAI TTS audio output exceeded the supported limit.');
      }
      audioChunks.push(chunk);
    } else if (parsed.type === 'speech.audio.done') {
      sawDone = true;
      billedCostMicros = openAITtsUsageMicros(parsed.usage);
    }
  };

  for (const line of lines) {
    if (line === '') {
      flushEvent();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  flushEvent();

  if (!sawDone) {
    throw new SubmissionUnknown('OpenAI TTS stream ended before speech.audio.done.');
  }
  return {
    bytes: Buffer.concat(audioChunks, decodedLength),
    billedCostMicros,
  };
}

function safeNonnegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Exact standard OpenAI Images token settlement ($5/1M text input, $1.25/1M cached text,
 * $8/1M image input, $30/1M image output). Requires complete conserved token counts.
 */
export function observedOpenAICostMicros(body: Record<string, unknown>): number | null {
  if (body.svg_usage !== undefined && body.svg_usage !== null) return null;
  if (!body.usage || typeof body.usage !== 'object' || Array.isArray(body.usage)) return null;
  const usage = providerObject(body.usage);
  const inputTokens = safeNonnegativeInt(usage.input_tokens);
  const outputTokens = safeNonnegativeInt(usage.output_tokens);
  const totalTokens = safeNonnegativeInt(usage.total_tokens);
  if (inputTokens === null || outputTokens === null || totalTokens === null) return null;
  if (inputTokens + outputTokens !== totalTokens) return null;

  if (
    !usage.input_tokens_details ||
    typeof usage.input_tokens_details !== 'object' ||
    Array.isArray(usage.input_tokens_details)
  )
    return null;
  const inputDetails = providerObject(usage.input_tokens_details);
  const textTokens = safeNonnegativeInt(inputDetails.text_tokens);
  const imageTokens = safeNonnegativeInt(inputDetails.image_tokens);
  if (textTokens === null || imageTokens === null) return null;
  if (textTokens + imageTokens !== inputTokens) return null;

  const cachedTokens =
    inputDetails.cached_tokens === undefined ? 0 : safeNonnegativeInt(inputDetails.cached_tokens);
  if (cachedTokens === null || cachedTokens > inputTokens) return null;
  // Without a modality-specific cached breakdown, cached tokens are only unambiguous when one input modality is zero.
  if (cachedTokens > 0 && textTokens > 0 && imageTokens > 0) return null;

  if (usage.output_tokens_details !== undefined) {
    if (
      typeof usage.output_tokens_details !== 'object' ||
      Array.isArray(usage.output_tokens_details)
    )
      return null;
    const outDetails = providerObject(usage.output_tokens_details);
    const outText =
      outDetails.text_tokens === undefined ? 0 : safeNonnegativeInt(outDetails.text_tokens);
    const outImage =
      outDetails.image_tokens === undefined
        ? outputTokens
        : safeNonnegativeInt(outDetails.image_tokens);
    if (outText === null || outImage === null || outText !== 0 || outImage !== outputTokens)
      return null;
  }

  const cachedTextTokens = imageTokens === 0 ? cachedTokens : 0;
  const cachedImageTokens = textTokens === 0 ? cachedTokens : 0;
  const uncachedTextTokens = textTokens - cachedTextTokens;
  const uncachedImageTokens = imageTokens - cachedImageTokens;

  const nanoUsd =
    BigInt(uncachedTextTokens) * 5_000n +
    BigInt(cachedTextTokens) * 1_250n +
    BigInt(uncachedImageTokens) * 8_000n +
    BigInt(cachedImageTokens) * 2_000n +
    BigInt(outputTokens) * 30_000n;
  const micros = (nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}
export interface StoredProviderOutput {
  jobId: string;
  bytes: Uint8Array;
  mediaType:
    | 'image/png'
    | 'image/jpeg'
    | 'image/webp'
    | 'video/mp4'
    | 'audio/mpeg'
    | 'audio/wav'
    | 'model/gltf-binary';
}
export type StoreProviderOutput = (asset: StoredProviderOutput) => Promise<OutputAsset>;
export type StoreProviderImage = StoreProviderOutput;

/** Exact documented pixel dimensions; unsupported requests are never silently resized. */
export function openAIImageSize(resolution: string, aspectRatio = '1:1'): string | null {
  const tier = resolution.toUpperCase();
  if (tier === '4K') {
    return aspectRatio === '16:9' ? '3840x2160' : aspectRatio === '9:16' ? '2160x3840' : null;
  }
  if (tier !== '1K' && tier !== '2K') return null;
  const sizes: Record<string, [number, number]> =
    tier === '2K'
      ? {
          '1:1': [2048, 2048],
          '16:9': [2048, 1152],
          '9:16': [1152, 2048],
          '4:3': [2048, 1536],
          '3:4': [1536, 2048],
        }
      : {
          '1:1': [1024, 1024],
          '16:9': [1280, 720],
          '9:16': [720, 1280],
          '4:3': [1024, 768],
          '3:4': [768, 1024],
        };
  const size = sizes[aspectRatio];
  return size ? `${size[0]}x${size[1]}` : null;
}

export function openAIArgumentSize(args: GenerationArguments): string | null {
  if (!args.size) return openAIImageSize(args.resolution ?? '', args.aspectRatio);
  const { width, height } = args.size;
  return Number.isInteger(width) &&
    Number.isInteger(height) &&
    width % 16 === 0 &&
    height % 16 === 0 &&
    Math.max(width, height) <= 3840 &&
    width * height >= 655360 &&
    width * height <= 8294400 &&
    width / height >= 1 / 3 &&
    width / height <= 3
    ? `${width}x${height}`
    : null;
}

const OPENAI_IMAGE_BASE_TIMEOUT_MS = 180_000;
const OPENAI_IMAGE_HEAVY_BASE_TIMEOUT_MS = 240_000;
const OPENAI_IMAGE_PER_EXTRA_OUTPUT_MS = 45_000;
const OPENAI_IMAGE_MAX_TIMEOUT_MS = 600_000;
const OPENAI_IMAGE_MIN_MAX_BYTES = 32_000_000;
const OPENAI_IMAGE_MAX_BYTES_CAP = 128_000_000;

/**
 * Scales synchronous OpenAI Images request timeout for edit, high-quality, high-resolution,
 * and multi-image batches while capping at 10 minutes.
 */
export function openAIImageTimeoutMs(input: GenerateInput): number {
  const args = input.input;
  const count = Math.max(1, Math.min(10, Math.trunc(args.count ?? 1)));
  const resolution = (args.resolution ?? '').toUpperCase();
  const isHighRes =
    resolution === '2K' ||
    resolution === '4K' ||
    (args.size !== undefined && args.size.width * args.size.height > 1_048_576);
  const isHighQuality =
    args.quality === 'high' || args.quality === 'xhigh' || args.quality === 'max';
  const isHeavy = input.operation === 'image-edit' || isHighQuality || isHighRes;
  const base = isHeavy ? OPENAI_IMAGE_HEAVY_BASE_TIMEOUT_MS : OPENAI_IMAGE_BASE_TIMEOUT_MS;
  return Math.min(
    OPENAI_IMAGE_MAX_TIMEOUT_MS,
    base + (count - 1) * OPENAI_IMAGE_PER_EXTRA_OUTPUT_MS,
  );
}

/** Scales bounded JSON response ceiling for multi-image and 4K base64 PNG responses. */
export function openAIImageMaxBytes(input: GenerateInput): number {
  const args = input.input;
  const count = Math.max(1, Math.min(10, Math.trunc(args.count ?? 1)));
  const resolution = (args.resolution ?? '').toUpperCase();
  const is4K =
    resolution === '4K' ||
    (args.size !== undefined && args.size.width * args.size.height > 4_194_304);
  const perImageBytes = is4K ? 48_000_000 : 20_000_000;
  return Math.min(
    OPENAI_IMAGE_MAX_BYTES_CAP,
    Math.max(OPENAI_IMAGE_MIN_MAX_BYTES, count * perImageBytes),
  );
}

/** GPT Image returns bytes. An operator-configured output store is required before admission. */
export function createOpenAIAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderImage;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  // A picture can take up to ten minutes, twice as long as the built-in `fetch` waits.
  const requestImage = options.fetch ?? longRequestFetch;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => {
    if (context.route.upstreamModelId === OPENAI_TTS_MODEL) {
      return ['prompt', 'outputFormat', 'voice', 'speed', 'systemPrompt'];
    }
    return [
      'prompt',
      'resolution',
      'size',
      'aspectRatio',
      'references',
      'mask',
      'quality',
      'count',
      'outputFormat',
      'outputCompression',
      'background',
      ...(context.route.upstreamModelId.startsWith('gpt-image-2.6-')
        ? ['complexity' as const]
        : []),
    ];
  };
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    if (context.deployment.providerId !== 'openai') return 'Unsupported OpenAI deployment.';
    if (context.route.upstreamModelId === OPENAI_TTS_MODEL) {
      if (context.input.operation !== 'text-to-speech')
        return 'OpenAI GPT-4o mini TTS supports text-to-speech only.';
      const issue = adapterInputIssue(context, fields(context));
      if (issue) return issue;
      const args = context.input.input;
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'OpenAI GPT-4o mini TTS requires non-empty input text.';
      if (args.prompt.length > 4_096)
        return 'OpenAI GPT-4o mini TTS accepts at most 4,096 characters of input text.';
      if (args.systemPrompt !== undefined && args.systemPrompt.length > 4_096)
        return 'OpenAI GPT-4o mini TTS instructions must not exceed 4,096 characters.';
      if (args.voice !== undefined && !OPENAI_TTS_VOICES.has(args.voice))
        return `Unsupported OpenAI TTS voice. Supported voices: ${[...OPENAI_TTS_VOICES].join(', ')}.`;
      if (
        args.speed !== undefined &&
        (!Number.isFinite(args.speed) || args.speed < 0.25 || args.speed > 4)
      )
        return 'OpenAI GPT-4o mini TTS speed must be between 0.25 and 4.0.';
      if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
        return 'OpenAI GPT-4o mini TTS supports MP3 or WAV output.';
      return null;
    }
    if (!models.has(context.route.upstreamModelId))
      return 'Unsupported OpenAI image deployment/model.';
    if (!['text-to-image', 'image-edit'].includes(context.input.operation))
      return 'Unsupported OpenAI image operation.';
    const issue = adapterInputIssue(context, fields(context));
    if (issue) return issue;
    const args = context.input.input,
      typeIssue = referenceTypeIssue(context.input);
    if (typeIssue) return typeIssue;
    const refs = referenceUrls(context.input);
    if (context.input.operation === 'text-to-image' && (refs.length || args.mask))
      return 'Text-to-image does not accept reference images or a mask.';
    if (context.input.operation === 'image-edit' && (refs.length < 1 || refs.length > 16))
      return 'OpenAI edits require1–16 reference images.';
    if (!openAIArgumentSize(args)) return 'Unsupported exact OpenAI dimensions.';
    const qualities =
      context.route.upstreamModelId === 'gpt-image-2'
        ? ['auto', 'low', 'medium', 'high']
        : ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
    if (args.quality && !qualities.includes(args.quality)) return 'Unsupported model quality.';
    if (args.complexity !== undefined && !['low', 'medium', 'high'].includes(args.complexity))
      return 'Unsupported GPT Image 2.6 complexity.';
    if (
      args.count !== undefined &&
      (!Number.isInteger(args.count) || args.count < 1 || args.count > 10)
    )
      return 'OpenAI image count must be1–10.';
    if (args.outputFormat && !['png', 'jpeg', 'webp'].includes(args.outputFormat))
      return 'Unsupported image output format.';
    if (
      args.outputCompression !== undefined &&
      (args.outputFormat === undefined || args.outputFormat === 'png')
    )
      return 'Output compression requires JPEG or WebP.';
    if (args.background === 'transparent' && args.outputFormat === 'jpeg')
      return 'Transparent output requires PNG or WebP.';
    return null;
  }
  return {
    id: 'openai',
    supportedOperations: ['text-to-image', 'image-edit', 'text-to-speech'],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'openai' &&
      deployment.providerId === 'openai' &&
      (models.has(route.upstreamModelId) || route.upstreamModelId === OPENAI_TTS_MODEL) &&
      Boolean(env.OPENAI_API_KEY && (options.captureOutputs || options.storeOutput)),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      if (!env.OPENAI_API_KEY) throw credentialsRejected('Configure OPENAI_API_KEY for OpenAI.');
      if (!(options.captureOutputs || options.storeOutput))
        throw configurationRejected('Configure a private output store for OpenAI.');
      if (context.route.upstreamModelId === OPENAI_TTS_MODEL) {
        const args = context.input.input;
        const format = args.outputFormat ?? 'mp3';
        const expectedMediaType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
        const sseBytes = await submitProviderBytes(
          request,
          'OpenAI',
          'https://api.openai.com/v1/audio/speech',
          { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
          {
            model: OPENAI_TTS_MODEL,
            input: args.prompt,
            voice: args.voice ?? 'coral',
            response_format: format,
            stream_format: 'sse',
            ...(args.speed !== undefined ? { speed: args.speed } : {}),
            ...(args.systemPrompt !== undefined ? { instructions: args.systemPrompt } : {}),
          },
          {
            timeoutMs: 90_000,
            maxBytes: 64_000_000,
            renewSubmissionLease: context.renewSubmissionLease,
            leaseMs: context.submissionLeaseMs,
          },
        );
        const { bytes, billedCostMicros } = parseOpenAiTtsSse(sseBytes, 48_000_000);
        if (bytes.byteLength === 0 || detectedMediaType(bytes) !== expectedMediaType)
          throw new SubmissionUnknown('Generated audio did not match the requested format.');
        return {
          immediateResult: await persistInlineOutput(
            options,
            context,
            bytes,
            expectedMediaType,
            billedCostMicros,
          ),
        };
      }
      const body = await submitProviderJson(
        requestImage,
        'OpenAI',
        `https://api.openai.com/v1/images/${context.input.operation === 'image-edit' ? 'edits' : 'generations'}`,
        { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
        {
          model: context.route.upstreamModelId,
          prompt: context.input.input.prompt,
          n: context.input.input.count ?? 1,
          size: openAIArgumentSize(context.input.input),
          quality: context.input.input.quality ?? 'medium',
          output_format: context.input.input.outputFormat ?? 'png',
          ...(context.input.input.complexity === undefined
            ? {}
            : { complexity: context.input.input.complexity }),
          ...(context.input.input.background === undefined
            ? {}
            : { background: context.input.input.background }),
          ...(context.input.input.outputCompression === undefined
            ? {}
            : { output_compression: context.input.input.outputCompression }),
          ...(context.input.operation === 'image-edit'
            ? {
                images: referenceUrls(context.input).map((image_url) => ({ image_url })),
                ...(context.input.input.mask
                  ? { mask: { image_url: assetReferenceUrl(context.input.input.mask) } }
                  : {}),
              }
            : {}),
          safety_identifier: createHash('sha256')
            .update(`opengen:${context.workspaceId ?? context.jobId}`)
            .digest('hex'),
        },
        {
          timeoutMs: openAIImageTimeoutMs(context.input),
          maxBytes: openAIImageMaxBytes(context.input),
          renewSubmissionLease: context.renewSubmissionLease,
          leaseMs: context.submissionLeaseMs,
        },
      );
      const topError = providerObject(body.error);
      if (typeof topError.code === 'string' || typeof topError.message === 'string') {
        const classified = classifyProviderErrorBody({ error: topError });
        const observedCost = observedOpenAICostMicros(body);
        const hasImages = hasNonEmptyOrMalformedArray(body.data);
        const hasSvgUsage = body.svg_usage !== undefined && body.svg_usage !== null;
        const hasUsage = hasNonZeroUsage(body.usage, [
          'input_tokens',
          'output_tokens',
          'total_tokens',
          'input_tokens_details',
          'output_tokens_details',
        ]);
        const billedCostMicros =
          observedCost !== null
            ? observedCost
            : classified.failureCategory !== 'unknown' && !hasImages && !hasSvgUsage && !hasUsage
              ? 0
              : null;
        return {
          immediateResult: {
            status: 'failed',
            failureCategory: classified.failureCategory,
            structuredError: classified.structuredError,
            error: classified.error,
            billedCostMicros,
            ...(billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
          },
        };
      }
      if (!Array.isArray(body.data) || body.data.length !== (context.input.input.count ?? 1))
        throw new SubmissionUnknown();
      const expected = `image/${context.input.input.outputFormat ?? 'png'}` as
        'image/png' | 'image/jpeg' | 'image/webp';
      const outputs: OutputAsset[] = [];
      const sources: DeliverySource[] = [];
      for (const item of body.data) {
        const image = providerObject(item);
        if (
          typeof image.b64_json !== 'string' ||
          !image.b64_json ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(image.b64_json) ||
          image.b64_json.length % 4 !== 0
        )
          throw new SubmissionUnknown();
        const bytes = Buffer.from(image.b64_json, 'base64');
        if (detectedMediaType(bytes) !== expected)
          throw new SubmissionUnknown('Generated image did not match the requested file format.');
        sources.push({ kind: 'inline', bytes, mediaType: expected });
      }
      const billedCostMicros = observedOpenAICostMicros(body);
      // Checkpoint all slots together before the first output PUT. Losing an inline-only
      // synchronous response before this callback persists it cannot be repaired by polling.
      if (options.captureOutputs)
        return {
          immediateResult: await captureProviderResult(
            options.captureOutputs,
            context,
            sources,
            billedCostMicros,
          ),
        };
      for (const source of sources) {
        if (source.kind !== 'inline') throw new Error('Expected inline OpenAI image.');
        try {
          const stored = await options.storeOutput!({
            jobId: context.jobId,
            bytes: source.bytes,
            mediaType: expected,
          });
          const parsed = new URL(stored.url);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid stored URL');
          outputs.push({ ...stored, mediaType: expected, fidelity: 'unverified' });
        } catch {
          throw new SubmissionUnknown(
            'The provider generated image data but storage failed. No render was retried.',
          );
        }
      }
      return { immediateResult: { status: 'succeeded', billedCostMicros, outputs } };
    },
    async poll() {
      throw new Error(
        'The OpenAI Images endpoint returns a synchronous result, not a pollable task.',
      );
    },
  };
}
