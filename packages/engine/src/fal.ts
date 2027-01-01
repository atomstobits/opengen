import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import { createHash } from 'node:crypto';
import {
  falAudioTasks,
  isFalAudioTask,
  maxStemOutputs,
  resolveRouteUpstreamModelId,
  routeUpstreamModelIds,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  sourceVideoUrl,
  assetReferenceUrl,
  numericDuration,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
} from './adapters.js';
import {
  parseRetryAfterHeaderMs,
  pollProviderJson,
  providerJson,
  providerObject,
  ProviderPollHttpError,
  submitProviderJson,
} from './provider-http.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  preflightRejected,
  readBoundedErrorBody,
} from './failure-classification.js';
import {
  falImageDefaultFormat,
  falImageFields,
  falImageInput,
  falMaskUrl,
  falSeed,
  isFalImageEndpoint,
} from './fal-images.js';
import { falTtsFields, falTtsInput, falTtsMediaType, isFalTtsEndpoint } from './fal-tts.js';
import {
  extractFal3dAssets,
  fal3dFields,
  fal3dInput,
  hasFal3dOutput,
  isFal3dEndpoint,
} from './fal-3d.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { readPublicAsset } from './output.js';

const NANO_PER_MICRO = 1_000n;

function parseNonnegativeNanoUsd(value: unknown): bigint | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = BigInt(value);
    return parsed >= 0n ? parsed : null;
  }
  return null;
}

/** Exact decimal USD (string or finite non-negative number) -> ceiling nano-USD without float drift. */
function parseNonnegativeUsdNano(value: unknown): bigint | null {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    text = value.toFixed(12).replace(/\.?0+$/, '') || '0';
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    return null;
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [wholePart, fracPart = ''] = text.split('.');
  const padded = fracPart.padEnd(9, '0');
  const nano = BigInt(wholePart!) * 1_000_000_000n + BigInt(padded.slice(0, 9));
  const hasRemainder = /[1-9]/.test(padded.slice(9));
  return hasRemainder ? nano + 1n : nano;
}

function nanoToMicrosCeil(nanoUsd: bigint): number | null {
  if (nanoUsd < 0n) return null;
  const micros = (nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

/**
 * Strict fail-closed parser for fal Platform API `/v1/models/billing-events?request_id=...`.
 * Returns both pre-discount (`cost_subtotal` / `net + cost_discount`) and net (`cost_estimate_nano_usd`)
 * micro-USD across matching events on a complete page, rounding upward once at aggregate.
 */
export function observedFalBillingEventCosts(
  body: Record<string, unknown>,
  expectedRequestId: string,
): { preDiscountMicros: number; netCostMicros: number } | null {
  if (
    !expectedRequestId ||
    body.has_more !== false ||
    body.next_cursor !== null ||
    !Array.isArray(body.billing_events)
  )
    return null;
  let totalNetNano = 0n;
  let totalPreDiscountNano = 0n;
  let matched = 0;
  for (const raw of body.billing_events) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const event = providerObject(raw);
    if (typeof event.request_id !== 'string') return null;
    if (event.request_id !== expectedRequestId) continue;
    const netNano = parseNonnegativeNanoUsd(event.cost_estimate_nano_usd);
    if (netNano === null) return null;
    let preDiscountNano = netNano;
    if (event.cost_subtotal !== undefined && event.cost_subtotal !== null) {
      const subtotalNano = parseNonnegativeUsdNano(event.cost_subtotal);
      if (subtotalNano === null) return null;
      preDiscountNano = subtotalNano > netNano ? subtotalNano : netNano;
    } else if (event.cost_discount !== undefined && event.cost_discount !== null) {
      const discountNano = parseNonnegativeUsdNano(event.cost_discount);
      if (discountNano === null) return null;
      preDiscountNano = netNano + discountNano;
    }
    totalNetNano += netNano;
    totalPreDiscountNano += preDiscountNano;
    matched++;
  }
  if (matched === 0) return null;
  const netCostMicros = nanoToMicrosCeil(totalNetNano);
  const preDiscountMicros = nanoToMicrosCeil(totalPreDiscountNano);
  if (netCostMicros === null || preDiscountMicros === null) return null;
  return {
    preDiscountMicros: Math.max(preDiscountMicros, netCostMicros),
    netCostMicros,
  };
}

/**
 * Strict fail-closed parser for fal Platform API `/v1/models/billing-events?request_id=...`.
 * Returns pre-discount micro-USD (`cost_subtotal` when present, otherwise `cost_estimate_nano_usd`)
 * rounded upward once at aggregate so private fal account discounts are not exposed.
 */
export function observedFalBillingEventCostMicros(
  body: Record<string, unknown>,
  expectedRequestId: string,
): number | null {
  return observedFalBillingEventCosts(body, expectedRequestId)?.preDiscountMicros ?? null;
}

const h3Endpoints = new Map<string, 'text-to-video' | 'image-to-video' | 'reference-to-video'>(
  ['minimax/h3-max', 'minimax/h3-max-turbo', 'minimax/h3'].flatMap((prefix) =>
    (['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
      (operation) => [`${prefix}/${operation}`, operation] as const,
    ),
  ),
);
const ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const wanRatios = new Set(['16:9', '4:3', '1:1', '3:4', '9:16']);
const xaiVideoRatios = new Set(['16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16']);
const klingRatios = new Set(['16:9', '9:16', '1:1', '21:9']);
const fluxVideoRatios = new Set(['auto', '21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16']);
const happyHorseRatios = new Set([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  '9:21',
  '5:4',
  '4:5',
]);

const seedanceEndpoints = new Map<
  string,
  {
    operation: 'text-to-video' | 'image-to-video' | 'reference-to-video';
    operations?: readonly (
      'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend'
    )[];
    minimumDuration: number;
    maximumDuration: number;
    imageLimit: number;
    videoLimit: number;
    audioLimit: number;
    totalLimit: number;
    resolutions: readonly string[];
    is25?: boolean;
    is26?: boolean;
    draft?: boolean;
    seed?: boolean;
    v1?: boolean;
    v1Fast?: boolean;
  }
>([
  ...(['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
    (operation) =>
      [
        `bytedance/seedance-2.6/${operation}`,
        {
          operation,
          operations:
            operation === 'reference-to-video'
              ? (['reference-to-video', 'video-edit', 'video-extend'] as const)
              : ([operation] as const),
          minimumDuration: 4,
          maximumDuration: 30,
          imageLimit: 30,
          videoLimit: 10,
          audioLimit: 10,
          totalLimit: 50,
          resolutions: ['720p', '1080p', '4k'],
          is26: true,
          draft: false,
          seed: operation === 'reference-to-video',
        },
      ] as const,
  ),
  ...[
    'bytedance/seedance-2.5',
    'bytedance/seedance-2.5/flash',
    'bytedance/seedance-2.0',
    'bytedance/seedance-2.0/us',
    'bytedance/seedance-2.0/fast',
    'bytedance/seedance-2.0/mini',
  ].flatMap((prefix) => {
    const is25 = prefix.startsWith('bytedance/seedance-2.5');
    const is25Flash = prefix === 'bytedance/seedance-2.5/flash';
    return (['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
      (operation) =>
        [
          `${prefix}/${operation}`,
          {
            operation,
            minimumDuration: 4,
            maximumDuration: is25 ? 30 : 15,
            imageLimit: is25Flash ? 10 : is25 ? 30 : 9,
            videoLimit: is25Flash ? 5 : is25 ? 10 : 3,
            audioLimit: is25Flash ? 5 : is25 ? 10 : 3,
            totalLimit: is25Flash ? 20 : is25 ? 50 : 12,
            resolutions:
              prefix.endsWith('/flash') || prefix.endsWith('/fast') || prefix.endsWith('/mini')
                ? ['480p', '720p']
                : is25
                  ? ['480p', '720p', '1080p']
                  : ['480p', '720p', '1080p', '4k'],
            is25,
            draft: is25 && !is25Flash,
            seed: is25 && operation === 'reference-to-video',
          },
        ] as const,
    );
  }),
  ...['fal-ai/bytedance/seedance/v1/pro', 'fal-ai/bytedance/seedance/v1/pro/fast'].flatMap(
    (prefix) =>
      (['text-to-video', 'image-to-video'] as const).map(
        (operation) =>
          [
            `${prefix}/${operation}`,
            {
              operation,
              minimumDuration: 2,
              maximumDuration: 12,
              imageLimit: 0,
              videoLimit: 0,
              audioLimit: 0,
              totalLimit: 0,
              resolutions: ['480p', '720p', '1080p'],
              v1: true,
              v1Fast: prefix.endsWith('/fast'),
            },
          ] as const,
      ),
  ),
]);
const wanEndpoints = new Map<string, 'text-to-video' | 'image-to-video' | 'reference-to-video'>(
  ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'].flatMap((prefix) =>
    (['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
      (operation) => [`${prefix}/${operation}`, operation] as const,
    ),
  ),
);
const geminiOmniEndpoints = new Map<
  string,
  {
    operation:
      'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend';
    v12: boolean;
  }
>([
  ['google/gemini-omni-flash/v1.1/text-to-video', { operation: 'text-to-video', v12: false }],
  ['google/gemini-omni-flash/v1.1/image-to-video', { operation: 'image-to-video', v12: false }],
  [
    'google/gemini-omni-flash/v1.1/reference-to-video',
    { operation: 'reference-to-video', v12: false },
  ],
  ['google/gemini-omni-flash/v1.1/edit', { operation: 'video-edit', v12: false }],
  ['google/gemini-omni-flash/v1.2/text-to-video', { operation: 'text-to-video', v12: true }],
  ['google/gemini-omni-flash/v1.2/image-to-video', { operation: 'image-to-video', v12: true }],
  [
    'google/gemini-omni-flash/v1.2/reference-to-video',
    { operation: 'reference-to-video', v12: true },
  ],
  ['google/gemini-omni-flash/v1.2/edit', { operation: 'video-edit', v12: true }],
  ['google/gemini-omni-flash/v1.2/extend', { operation: 'video-extend', v12: true }],
]);
const xaiVideoEndpoints = new Map<
  string,
  {
    operation:
      'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend';
    resolutions?: string[];
    minDuration?: number;
    maxDuration?: number;
  }
>([
  [
    'xai/grok-imagine-video/v1.5/text-to-video',
    {
      operation: 'text-to-video',
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 15,
    },
  ],
  [
    'xai/grok-imagine-video/v1.5/image-to-video',
    {
      operation: 'image-to-video',
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 15,
    },
  ],
  [
    'xai/grok-imagine-video/v1.5/reference-to-video',
    {
      operation: 'reference-to-video',
      resolutions: ['480p', '720p'],
      minDuration: 1,
      maxDuration: 10,
    },
  ],
  [
    'xai/grok-imagine-video/v1.5/lite/text-to-video',
    {
      operation: 'text-to-video',
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 15,
    },
  ],
  [
    'xai/grok-imagine-video/v1.5/lite/image-to-video',
    {
      operation: 'image-to-video',
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 15,
    },
  ],
  ['xai/grok-imagine-video/edit-video', { operation: 'video-edit', resolutions: ['480p', '720p'] }],
  [
    'xai/grok-imagine-video/extend-video',
    { operation: 'video-extend', minDuration: 2, maxDuration: 10 },
  ],
]);
const kling45Endpoints = new Map<string, 'text-to-video' | 'image-to-video'>([
  ['kling/v4.5-preview/text-to-video', 'text-to-video'],
  ['kling/v4.5-preview/image-to-video', 'image-to-video'],
]);
const kling45Ratios = new Set(['auto', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
function kling45PromptExceedsLimit(prompt: string): boolean {
  let asciiCount = 0;
  let nonAsciiCount = 0;
  for (const ch of prompt) {
    if (ch.codePointAt(0)! <= 0x7f) asciiCount += 1;
    else nonAsciiCount += 1;
  }
  return asciiCount / 52_000 + nonAsciiCount / 22_000 > 1;
}
const klingEndpoints = new Map<
  string,
  {
    operation: 'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit';
    flash: boolean;
  }
>([
  ['kling/v4/text-to-video', { operation: 'text-to-video', flash: false }],
  ['kling/v4/image-to-video', { operation: 'image-to-video', flash: false }],
  ['kling/v4/reference-to-video', { operation: 'reference-to-video', flash: false }],
  ['kling/v4/video-to-video/edit', { operation: 'video-edit', flash: false }],
  ['kling/v4/flash/text-to-video', { operation: 'text-to-video', flash: true }],
  ['kling/v4/flash/image-to-video', { operation: 'image-to-video', flash: true }],
  ['kling/v4/flash/reference-to-video', { operation: 'reference-to-video', flash: true }],
  ['kling/v4/flash/video-to-video', { operation: 'video-edit', flash: true }],
]);
const fluxVideoEndpoints = new Map<
  string,
  {
    operation: 'text-to-video' | 'image-to-video' | 'video-edit' | 'video-extend';
    max: boolean;
  }
>([
  ['blackforestlabs/flux-3/text-to-video', { operation: 'text-to-video', max: false }],
  ['blackforestlabs/flux-3/image-to-video', { operation: 'image-to-video', max: false }],
  ['blackforestlabs/flux-3/edit-video', { operation: 'video-edit', max: false }],
  ['blackforestlabs/flux-3/extend-video', { operation: 'video-extend', max: false }],
  ['blackforestlabs/flux-3-max/text-to-video', { operation: 'text-to-video', max: true }],
  ['blackforestlabs/flux-3-max/image-to-video', { operation: 'image-to-video', max: true }],
]);
const happyHorseEndpoints = new Map<
  string,
  'text-to-video' | 'image-to-video' | 'reference-to-video'
>([
  ['alibaba/happy-horse/v1.1/text-to-video', 'text-to-video'],
  ['alibaba/happy-horse/v1.1/image-to-video', 'image-to-video'],
  ['alibaba/happy-horse/v1.1/reference-to-video', 'reference-to-video'],
]);
const happyWanEndpoints = new Map<
  string,
  'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend'
>([
  ['alibaba/happy-wan/text-to-video', 'text-to-video'],
  ['alibaba/happy-wan/image-to-video', 'image-to-video'],
  ['alibaba/happy-wan/reference-to-video', 'reference-to-video'],
  ['alibaba/happy-wan/edit-video', 'video-edit'],
  ['alibaba/happy-wan/extend-video', 'video-extend'],
]);
const museVideo2Endpoints = new Map<
  string,
  'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend'
>([
  ['meta/muse-video-2/text-to-video', 'text-to-video'],
  ['meta/muse-video-2/image-to-video', 'image-to-video'],
  ['meta/muse-video-2/reference-to-video', 'reference-to-video'],
  ['meta/muse-video-2/video-to-video', 'video-edit'],
  ['meta/muse-video-2/continue-video', 'video-extend'],
]);

function mapKlingElements(
  elements: GenerationArguments['elements'],
): { payload: Record<string, unknown>[] } | { error: string } {
  if (!elements?.length) return { payload: [] };
  if (elements.length > 7) return { error: 'Kling supports at most 7 elements.' };
  let videoElements = 0;
  const payload: Record<string, unknown>[] = [];
  for (const el of elements) {
    if (el.voice)
      return { error: 'Fal Kling elements require preset voice_id rather than raw voice assets.' };
    if (el.description)
      return { error: 'Fal Kling elements do not accept per-element descriptions.' };
    if ('video' in el && el.video) {
      videoElements += 1;
      if (videoElements > 3)
        return { error: 'Fal Kling supports at most 3 video elements per request.' };
      payload.push({ video_url: assetReferenceUrl(el.video) });
    } else if ('images' in el && Array.isArray(el.images) && el.images.length > 0) {
      const [front, ...rest] = el.images;
      payload.push({
        frontal_image_url: assetReferenceUrl(front!),
        ...(rest.length ? { reference_image_urls: rest.map(assetReferenceUrl) } : {}),
      });
    } else {
      return { error: 'Each Kling element requires at least one image or video asset.' };
    }
  }
  return { payload };
}

/** fal's persisted queue request ID resumes safely across worker restarts. */
export function createFalAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    captureOutputs?: CaptureProviderOutputs;
    readAsset?: typeof readPublicAsset;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const readAsset = options.readAsset ?? readPublicAsset;
  function fields(context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] {
    const model = resolveRouteUpstreamModelId(context.route, context.input.operation);
    switch (context.input.operation) {
      case 'audio-separation':
        return ['prompt', 'references', 'outputFormat'];
      case 'video-translation':
        return ['sourceVideo', 'targetLanguage', 'outputFormat'];
      case 'video-dubbing':
        return ['sourceVideo', 'prompt', 'references', 'outputFormat', 'speed'];
    }
    if (isFalImageEndpoint(model)) return [...falImageFields(model)];
    if (isFalTtsEndpoint(model)) return [...falTtsFields(model)];
    if (isFal3dEndpoint(model)) return fal3dFields(context);
    const seedance = seedanceEndpoints.get(model);
    if (seedance) {
      if (seedance.v1)
        return [
          'prompt',
          'resolution',
          'duration',
          'aspectRatio',
          'firstFrame',
          ...(seedance.v1Fast ? [] : ['lastFrame' as const]),
          'seed',
          'count',
          'outputFormat',
        ];
      if (seedance.is26) {
        const op = context.input.operation;
        return [
          'prompt',
          'resolution',
          'aspectRatio',
          'audio',
          'codec',
          'bitrateMode',
          'count',
          'outputFormat',
          ...(op === 'video-edit' ? [] : (['duration'] as const)),
          ...(op === 'image-to-video' ? (['firstFrame', 'lastFrame'] as const) : []),
          ...(op === 'reference-to-video' ? (['references', 'seed'] as const) : []),
          ...(op === 'video-edit' || op === 'video-extend'
            ? (['sourceVideo', 'references', 'seed'] as const)
            : []),
        ];
      }
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'firstFrame',
        'lastFrame',
        'references',
        'audio',
        'codec',
        'count',
        'outputFormat',
        ...(!model.includes('/mini/') ? ['bitrateMode' as const] : []),
        ...(seedance.draft ? ['draft' as const, 'draftJobId' as const] : []),
        ...(seedance.seed ? ['seed' as const] : []),
      ];
    }
    if (wanEndpoints.has(model))
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'firstFrame',
        'lastFrame',
        'references',
        'audio',
        'seed',
        'promptExpansion',
        'thinking',
        'promptExtend',
        'count',
        'outputFormat',
      ];
    const omni = geminiOmniEndpoints.get(model);
    if (omni)
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(omni.operation === 'video-edit'
          ? ['sourceVideo' as const]
          : omni.operation === 'video-extend'
            ? ['sourceVideo' as const, 'duration' as const]
            : ['duration' as const]),
        ...(omni.operation === 'image-to-video'
          ? ['firstFrame' as const, 'lastFrame' as const]
          : []),
        ...(omni.operation === 'reference-to-video' ? ['references' as const] : []),
      ];
    const xai = xaiVideoEndpoints.get(model);
    if (xai)
      return [
        'prompt',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(xai.resolutions ? ['resolution' as const] : []),
        ...(xai.minDuration !== undefined ? ['duration' as const] : []),
        ...(xai.operation === 'image-to-video' ? ['firstFrame' as const] : []),
        ...(xai.operation === 'reference-to-video' ? ['references' as const] : []),
        ...(xai.operation === 'video-edit' || xai.operation === 'video-extend'
          ? ['sourceVideo' as const]
          : []),
      ];
    const kling45Op = kling45Endpoints.get(model);
    if (kling45Op) {
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'draft',
        'draftJobId',
        'count',
        'outputFormat',
        ...(kling45Op === 'image-to-video' ? (['firstFrame', 'lastFrame'] as const) : []),
      ];
    }
    const kling = klingEndpoints.get(model);
    if (kling) {
      const base: (keyof GenerationArguments)[] = [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
      if (kling.flash) {
        if (kling.operation === 'image-to-video') return [...base, 'firstFrame'];
        if (kling.operation === 'reference-to-video')
          return [...base, 'firstFrame', 'references', 'elements'];
        if (kling.operation === 'video-edit')
          return [...base, 'sourceVideo', 'references', 'elements'];
        return base;
      }
      if (kling.operation === 'text-to-video') return [...base, 'shots'];
      if (kling.operation === 'image-to-video')
        return [...base, 'firstFrame', 'lastFrame', 'keyframes', 'shots'];
      if (kling.operation === 'reference-to-video')
        return [...base, 'firstFrame', 'lastFrame', 'keyframes', 'references', 'elements', 'shots'];
      return [
        ...base,
        'sourceVideo',
        'firstFrame',
        'lastFrame',
        'keyframes',
        'references',
        'elements',
      ];
    }
    const fluxVideo = fluxVideoEndpoints.get(model);
    if (fluxVideo) {
      if (!fluxVideo.max && fluxVideo.operation === 'video-edit')
        return ['prompt', 'sourceVideo', 'aspectRatio', 'audio', 'count', 'outputFormat'];
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(fluxVideo.max ? ['complexity' as const, 'seed' as const] : []),
        ...(fluxVideo.operation === 'image-to-video'
          ? ['firstFrame' as const, ...(fluxVideo.max ? ['lastFrame' as const] : [])]
          : []),
        ...(fluxVideo.operation === 'video-extend' ? ['sourceVideo' as const] : []),
      ];
    }
    const happyHorse = happyHorseEndpoints.get(model);
    if (happyHorse)
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'seed',
        'count',
        'outputFormat',
        ...(happyHorse === 'image-to-video' ? ['firstFrame' as const] : []),
        ...(happyHorse === 'reference-to-video' ? ['references' as const] : []),
      ];
    const happyWan = happyWanEndpoints.get(model);
    if (happyWan)
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(happyWan === 'video-edit' ? [] : ['duration' as const]),
        ...(happyWan === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
        ...(happyWan === 'reference-to-video' ? ['references' as const] : []),
        ...(happyWan === 'video-edit' || happyWan === 'video-extend'
          ? ['sourceVideo' as const, 'references' as const]
          : []),
      ];
    const museVideo2 = museVideo2Endpoints.get(model);
    if (museVideo2)
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(museVideo2 === 'image-to-video' ? ['firstFrame' as const] : []),
        ...(museVideo2 === 'reference-to-video' ? ['references' as const] : []),
        ...(museVideo2 === 'video-edit' || museVideo2 === 'video-extend'
          ? ['sourceVideo' as const, 'references' as const]
          : []),
      ];
    const operation = h3Endpoints.get(model);
    const isBaseH3 = model.startsWith('minimax/h3/');
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'count',
      'outputFormat',
      'audio',
      'seed',
      'promptExpansion',
      ...(operation === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(operation === 'reference-to-video'
        ? [
            'references' as const,
            ...(isBaseH3
              ? ['targetAudio' as const]
              : !model.includes('turbo')
                ? ['firstFrame' as const, 'lastFrame' as const]
                : []),
          ]
        : ['targetAudio' as const]),
    ];
  }
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const model = resolveRouteUpstreamModelId(context.route, context.input.operation);
    const isUsSeedance = model.startsWith('bytedance/seedance-2.0/us/');
    if (context.deployment.id === 'fal-seedance-us-account-enabled') {
      if (!isUsSeedance)
        return 'This fal US deployment only serves US-qualified Seedance 2.0 endpoints.';
    } else if (context.deployment.id === 'fal-undisclosed') {
      if (isUsSeedance)
        return 'US Seedance 2.0 requires the fal-seedance-us-account-enabled deployment.';
    } else {
      return 'This adapter does not establish account-specific fal region access.';
    }
    if (isFalAudioTask(context.input.operation)) {
      const { input } = context,
        op = input.operation;
      if (
        context.route.modelId !== 'bytedance/seed-audio-1.5' ||
        model !== 'bytedance/seed-audio-1.5/' + (op === 'audio-separation' ? 'stem-separation' : op)
      )
        return 'Unsupported fal audio task.';
      const issue =
        adapterInputIssue(context, fields(context)) ?? referenceTypeIssue(input, ['audio']);
      if (issue) return issue;
      const refs = referenceUrls(input, 'audio');
      if (refs.some((url) => !isPublicHttpsAssetUrl(url)))
        return 'Use private assets or public HTTPS references.';
      if (op === 'audio-separation')
        return refs.length === 1 ? null : 'Provide one audio file to separate.';
      if (!sourceVideoUrl(input) || !isPublicHttpsAssetUrl(sourceVideoUrl(input)!))
        return 'A valid source video is required.';
      if (op === 'video-translation')
        return input.input.targetLanguage ? null : 'Choose a target language.';
      return input.input.prompt?.trim() && refs.length <= 6
        ? null
        : 'Supply a dubbing script and up to six authorized voices.';
    }
    const tts = falTtsInput(context);
    if (tts) return 'error' in tts ? tts.error : null;
    const threeD = fal3dInput(context);
    if (threeD) return 'error' in threeD ? threeD.error : null;
    const issue = isFalImageEndpoint(model) ? null : adapterInputIssue(context, fields(context));
    if (issue) return issue;
    const args = context.input.input,
      operation = context.input.operation;
    if (!isFalImageEndpoint(model) && args.count !== undefined && args.count !== 1)
      return 'This fal video adapter produces one output per job.';
    if (!isFalImageEndpoint(model) && context.input.previousJobId)
      return 'This fal video endpoint requires an explicit sourceVideo asset rather than previousJobId.';
    const image = falImageInput(context);
    if (image) return 'error' in image ? image.error : null;
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      return 'Video output requires MP4.';
    const seedance = seedanceEndpoints.get(model);
    if (seedance) {
      const allowedOps = seedance.operations ?? [seedance.operation];
      if (!allowedOps.includes(operation as (typeof allowedOps)[number]))
        return 'The chosen fal endpoint does not implement this operation.';
      if (args.draftJobId) {
        if (!seedance.draft) return 'Draft finalization is only supported on Seedance 2.5.';
        if (args.draft) return 'Cannot combine draft and draftJobId.';
        if (args.codec !== undefined && !['auto', 'H264', 'H265'].includes(args.codec))
          return 'Unsupported Seedance codec.';
        if (args.resolution !== undefined && args.resolution.toLowerCase() !== '1080p')
          return 'Draft finalization outputs 1080p only.';
        for (const field of [
          'duration',
          'aspectRatio',
          'audio',
          'bitrateMode',
          'seed',
          'firstFrame',
          'lastFrame',
          'references',
          'sourceVideo',
        ] as const) {
          if (args[field] !== undefined) {
            return `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and codec.`;
          }
        }
        return null;
      }
      const res = (
        seedance.is26 ? (args.resolution ?? '720p') : (args.resolution ?? '')
      ).toLowerCase();
      if (!seedance.resolutions.includes(res)) return 'Unsupported fal Seedance resolution.';
      if (
        operation !== 'video-edit' &&
        (seedance.v1 ||
          (args.duration !== 'auto' && !(seedance.is26 && args.duration === undefined))) &&
        (!Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < seedance.minimumDuration ||
          numericDuration(context.input) > seedance.maximumDuration)
      )
        return 'Unsupported fal Seedance duration.';
      if (
        operation === 'text-to-video' &&
        (args.firstFrame || args.lastFrame || args.references?.length)
      )
        return 'Text-to-video does not accept references.';
      if (operation === 'image-to-video' && (!args.firstFrame || args.references?.length))
        return 'Seedance frames require firstFrame and cannot mix omni references.';
      if (
        operation === 'reference-to-video' &&
        (args.firstFrame || args.lastFrame || !args.references?.length)
      )
        return 'Seedance references cannot mix first/last frames.';
      const isEditOrExtend = operation === 'video-edit' || operation === 'video-extend';
      if (isEditOrExtend) {
        if (!args.sourceVideo) return `fal Seedance 2.6 ${operation} requires sourceVideo.`;
        if (!(args.prompt ?? '').trim()) return `fal Seedance 2.6 ${operation} requires a prompt.`;
        if (args.firstFrame || args.lastFrame)
          return 'Seedance video edit/extend cannot mix first/last frames.';
      }
      if (args.references?.some((reference) => reference.type === 'document'))
        return 'Seedance does not accept document references.';
      for (const [type, limit] of [
        ['image', seedance.imageLimit],
        ['video', isEditOrExtend ? seedance.videoLimit - 1 : seedance.videoLimit],
        ['audio', seedance.audioLimit],
      ] as const)
        if ((args.references ?? []).filter((ref) => ref.type === type).length > limit)
          return `Too many ${type} references.`;
      if ((args.references?.length ?? 0) + (isEditOrExtend ? 1 : 0) > seedance.totalLimit)
        return 'Combined Seedance reference limit exceeded.';
      if (args.aspectRatio === 'source' && !args.firstFrame && !args.sourceVideo)
        return 'Source ratio requires firstFrame or sourceVideo.';
      if (args.firstFrame && args.aspectRatio && args.aspectRatio !== 'source')
        return 'First-frame output preserves source ratio; choose source.';
      if (
        isEditOrExtend &&
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto'
      )
        return 'fal Seedance 2.6 video-edit and video-extend preserve source aspect ratio.';
      if (args.aspectRatio && !['source', 'auto', ...ratios].includes(args.aspectRatio))
        return 'Unsupported Seedance aspect ratio.';
      if (args.draft && (!seedance.draft || args.resolution?.toLowerCase() !== '480p'))
        return 'Draft generation requires Seedance 2.5 at480p.';
      return null;
    }
    const wanOp = wanEndpoints.get(model);
    if (wanOp) {
      if (operation !== wanOp)
        return 'The chosen fal Wan endpoint does not implement this operation.';
      if (!['480p', '720p', '1080p'].includes((args.resolution ?? '').toLowerCase()))
        return 'Unsupported fal Wan output resolution.';
      if (
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 2 ||
          numericDuration(context.input) > 30)
      )
        return 'Fal Wan duration must be 2–30 seconds or auto.';
      if ((args.prompt ?? '').length > 20000)
        return 'Wan prompt exceeds 20,000 characters; it will not be truncated.';
      if (
        operation === 'text-to-video' &&
        (args.firstFrame || args.lastFrame || args.references?.length)
      )
        return 'Text-to-video does not accept media.';
      if (operation === 'image-to-video' && (!args.firstFrame || args.references?.length))
        return 'Wan frame generation requires firstFrame and cannot mix omni references.';
      if (
        operation === 'reference-to-video' &&
        (args.firstFrame || args.lastFrame || !args.references?.length)
      )
        return 'Wan omni generation requires references without first/last frames.';
      if (args.promptExpansion !== undefined && typeof args.promptExpansion !== 'boolean')
        return 'Wan promptExpansion must be boolean.';
      for (const [type, max] of [
        ['image', 10],
        ['video', 5],
        ['audio', 5],
        ['document', 1],
      ] as const)
        if ((args.references ?? []).filter((ref) => ref.type === type).length > max)
          return `Wan supports at most ${max} ${type} references.`;
      if (args.aspectRatio === 'source' && !args.firstFrame)
        return 'Source ratio requires a first frame.';
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !wanRatios.has(args.aspectRatio)
      )
        return 'Unsupported fal Wan aspect ratio.';
      return null;
    }
    const omni = geminiOmniEndpoints.get(model);
    if (omni) {
      if (operation !== omni.operation)
        return 'The chosen fal Gemini Omni endpoint does not implement this operation.';
      if (args.audio === false) return 'Fal Gemini Omni Flash audio cannot be disabled.';
      if ((args.prompt ?? '').length > 20_000)
        return 'Fal Gemini Omni prompt exceeds 20,000 characters.';
      if (!['360p', '720p', '1080p', '4k'].includes((args.resolution ?? '720p').toLowerCase()))
        return 'Unsupported fal Gemini Omni resolution.';
      if (omni.operation === 'video-edit') {
        if (!args.sourceVideo) return 'Video edit requires sourceVideo.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'Fal Gemini Omni video edit preserves source aspect ratio.';
        return null;
      }
      if (omni.operation === 'video-extend') {
        if (!args.sourceVideo) return 'Video extend requires sourceVideo.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'Fal Gemini Omni video extend preserves source aspect ratio.';
        if (
          !Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 3 ||
          numericDuration(context.input) > 10
        )
          return 'Fal Gemini Omni video extend requires 3–10 seconds.';
        return null;
      }
      const maxOmniDuration =
        omni.v12 && !(omni.operation === 'image-to-video' && args.lastFrame) ? 15 : 10;
      if (
        !Number.isInteger(numericDuration(context.input)) ||
        numericDuration(context.input) < 3 ||
        numericDuration(context.input) > maxOmniDuration
      )
        return `Fal Gemini Omni requires 3–${maxOmniDuration} seconds.`;
      if (omni.operation === 'image-to-video') {
        if (!args.firstFrame) return 'Image-to-video requires firstFrame.';
        if (args.aspectRatio && !['16:9', '9:16', 'source'].includes(args.aspectRatio))
          return 'Fal Gemini Omni supports 16:9 or 9:16 aspect ratio.';
        return null;
      }
      if (args.aspectRatio && !['16:9', '9:16'].includes(args.aspectRatio))
        return 'Fal Gemini Omni supports 16:9 or 9:16 aspect ratio.';
      if (omni.operation === 'reference-to-video') {
        if (!args.references?.length) return 'Reference-to-video requires reference assets.';
        if (referenceTypeIssue(context.input, ['image', 'video']))
          return 'Fal Gemini Omni supports image and video references only.';
        if (referenceUrls(context.input, 'image').length > 10)
          return 'Fal Gemini Omni supports at most 10 reference images.';
        if (referenceUrls(context.input, 'video').length > 3)
          return 'Fal Gemini Omni supports at most 3 reference videos.';
      }
      return null;
    }
    const xaiSpec = xaiVideoEndpoints.get(model);
    if (xaiSpec) {
      if (operation !== xaiSpec.operation)
        return 'The chosen fal Grok Imagine Video endpoint does not implement this operation.';
      if (args.audio === false)
        return 'Grok Imagine Video audio cannot be disabled through this endpoint.';
      if (
        xaiSpec.resolutions &&
        (operation !== 'video-edit' || args.resolution !== undefined) &&
        !xaiSpec.resolutions.includes((args.resolution ?? '').toLowerCase())
      )
        return 'Unsupported fal Grok Imagine Video resolution.';
      if (
        xaiSpec.minDuration !== undefined &&
        (!Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < xaiSpec.minDuration ||
          numericDuration(context.input) > xaiSpec.maxDuration!)
      )
        return `Fal Grok Imagine Video requires ${xaiSpec.minDuration}–${xaiSpec.maxDuration} seconds.`;
      if (operation === 'video-edit' || operation === 'video-extend') {
        if (!args.sourceVideo) return `${operation} requires sourceVideo.`;
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'Fal Grok Imagine Video edit/extend preserves source aspect ratio.';
        return null;
      }
      if (operation === 'image-to-video') {
        if (!args.firstFrame) return 'Image-to-video requires firstFrame.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'Fal Grok Imagine Video image-to-video preserves source aspect ratio.';
        return null;
      }
      if (args.aspectRatio && !xaiVideoRatios.has(args.aspectRatio))
        return 'Unsupported fal Grok Imagine Video aspect ratio.';
      if (operation === 'reference-to-video') {
        const refs = referenceUrls(context.input, 'image');
        if (referenceTypeIssue(context.input, ['image']) || refs.length < 1 || refs.length > 7)
          return 'Fal Grok Imagine Video reference-to-video requires 1–7 image references.';
      }
      return null;
    }
    const kling45Op = kling45Endpoints.get(model);
    if (kling45Op) {
      if (operation !== kling45Op)
        return 'The chosen fal Kling 4.5 Preview endpoint does not implement this operation.';
      if (args.draftJobId) {
        if (args.draft) return 'Cannot combine draft and draftJobId.';
        if (args.resolution !== undefined && args.resolution.toLowerCase() !== '1080p')
          return 'Draft finalization outputs 1080p only.';
        for (const field of [
          'duration',
          'aspectRatio',
          'audio',
          'firstFrame',
          'lastFrame',
          'references',
          'sourceVideo',
        ] as const) {
          if (args[field] !== undefined) {
            return `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p).`;
          }
        }
        return null;
      }
      if (args.audio === false)
        return 'Kling 4.5 Preview native audio is always on and cannot be disabled.';
      const res = (args.resolution ?? '1080p').toLowerCase();
      if (res !== '480p' && res !== '1080p')
        return 'fal Kling 4.5 Preview supports 480p and 1080p resolution.';
      if (args.draft && res !== '480p')
        return 'Kling 4.5 Preview draft mode requires 480p resolution.';
      if (
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 3 ||
          numericDuration(context.input) > 45)
      ) {
        return 'fal Kling 4.5 Preview requires an integer duration from 3 through 45 seconds or auto.';
      }
      if (args.prompt && kling45PromptExceedsLimit(args.prompt))
        return 'Kling 4.5 Preview prompts must satisfy English/52,000 + non-English/22,000 <= 1.';
      if (operation === 'text-to-video') {
        if (!(args.prompt ?? '').trim())
          return 'fal Kling 4.5 Preview text-to-video requires a prompt.';
        if (args.firstFrame || args.lastFrame || args.references?.length)
          return 'Text-to-video does not accept media inputs.';
        if (args.aspectRatio && !kling45Ratios.has(args.aspectRatio))
          return 'Unsupported fal Kling 4.5 Preview aspect ratio.';
        return null;
      }
      if (!args.firstFrame && !args.lastFrame)
        return 'fal Kling 4.5 Preview image-to-video requires firstFrame, lastFrame, or both.';
      if (args.aspectRatio && args.aspectRatio !== 'source')
        return 'fal Kling 4.5 Preview image-to-video preserves source aspect ratio.';
      return null;
    }
    const kling = klingEndpoints.get(model);
    if (kling) {
      if (operation !== kling.operation)
        return 'The chosen fal Kling endpoint does not implement this operation.';
      if (args.audio === false) return 'Kling native audio cannot be disabled.';
      if ((args.prompt ?? '').length > 26_000) return 'Kling prompt limit is 26,000 characters.';
      const res = (args.resolution ?? '').toLowerCase();
      if (kling.flash ? res !== '720p' : !['720p', '1080p'].includes(res))
        return kling.flash
          ? 'Kling 4.0 Flash supports 720p only.'
          : 'Kling 4.0 supports 720p and 1080p.';
      const maxDur = kling.flash ? 20 : 30;
      if (operation === 'video-edit') {
        if (
          args.duration !== undefined &&
          args.duration !== 'auto' &&
          (!Number.isInteger(numericDuration(context.input)) ||
            numericDuration(context.input) < 3 ||
            numericDuration(context.input) > maxDur)
        )
          return `Fal Kling video edit duration must be 3–${maxDur} integer seconds when set.`;
      } else {
        if (
          !Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 3 ||
          numericDuration(context.input) > maxDur
        )
          return `Fal Kling requires 3–${maxDur} integer seconds.`;
      }
      if (args.shots?.length) {
        let total = 0;
        for (const shot of args.shots) {
          if (!Number.isInteger(shot.duration) || shot.duration < 1)
            return 'Each Kling shot requires an integer duration >= 1 second.';
          total += shot.duration;
        }
        if (total !== numericDuration(context.input))
          return 'Sum of Kling shot durations must match the requested video duration.';
      }
      if (
        (operation === 'text-to-video' ||
          operation === 'reference-to-video' ||
          operation === 'video-edit') &&
        !(args.prompt && args.prompt.trim().length > 0) &&
        !args.shots?.length
      )
        return 'Kling requires a prompt or multi-shot specification.';
      if (args.keyframes?.length) {
        if (args.keyframes.length > 8) return 'Kling supports at most 8 middle keyframes.';
        if (args.keyframes.some((kf) => typeof kf.at === 'number'))
          return 'Fal Kling middle_image_urls are ordered keyframes and do not accept explicit timestamp offsets.';
      }
      if (args.references?.length && referenceTypeIssue(context.input, ['image', 'video']))
        return 'Fal Kling supports image and video references only.';
      const imgCount =
        (args.firstFrame ? 1 : 0) +
        (args.lastFrame ? 1 : 0) +
        (args.keyframes?.length ?? 0) +
        referenceUrls(context.input, 'image').length;
      if (imgCount > 10) return 'Kling allows at most 10 combined frame and reference images.';
      const vidCount = referenceUrls(context.input, 'video').length;
      if (vidCount > (operation === 'video-edit' ? 4 : 5))
        return `Kling allows at most ${operation === 'video-edit' ? 4 : 5} reference videos.`;
      const mappedElements = mapKlingElements(args.elements);
      if ('error' in mappedElements) return mappedElements.error;

      if (operation === 'image-to-video') {
        if (!args.firstFrame) return 'Kling image-to-video requires firstFrame.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'Fal Kling image-to-video preserves source aspect ratio.';
        return null;
      }
      if (operation === 'video-edit') {
        if (!args.sourceVideo) return 'Kling video edit requires sourceVideo.';
        if (kling.flash) {
          if (args.aspectRatio && args.aspectRatio !== 'source')
            return 'Fal Kling 4.0 Flash video edit preserves source aspect ratio.';
        } else if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !klingRatios.has(args.aspectRatio)
        ) {
          return 'Unsupported Kling video-edit aspect ratio.';
        }
        return null;
      }
      if (operation === 'reference-to-video') {
        if (!args.references?.length && !args.elements?.length)
          return 'Kling reference-to-video requires references or elements.';
        if (args.aspectRatio && args.aspectRatio !== 'auto' && !klingRatios.has(args.aspectRatio))
          return 'Unsupported Kling reference-to-video aspect ratio.';
        return null;
      }
      if (args.aspectRatio && !klingRatios.has(args.aspectRatio))
        return 'Unsupported Kling text-to-video aspect ratio.';
      return null;
    }
    const fluxVideo = fluxVideoEndpoints.get(model);
    if (fluxVideo) {
      if (operation !== fluxVideo.operation)
        return 'The chosen fal FLUX 3 video endpoint does not implement this operation.';
      if (!fluxVideo.max && operation === 'video-edit') {
        if (!args.sourceVideo) return 'FLUX 3 edit-video requires sourceVideo.';
        if ((args.prompt ?? '').length > 4096)
          return 'FLUX 3 edit-video prompt limit is 4,096 characters.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'FLUX 3 edit-video preserves source aspect ratio.';
        if (args.audio === false)
          return 'FLUX 3 edit-video preserves source audio and cannot disable audio.';
        return null;
      }
      const rawRes = (args.resolution ?? '720p').toLowerCase();
      if (fluxVideo.max) {
        if (!['720p', '1080p', '2k', '4k'].includes(rawRes))
          return 'Unsupported FLUX 3 Max Video resolution.';
        if (
          !Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 5 ||
          numericDuration(context.input) > 20
        )
          return 'FLUX 3 Max Video requires 5–20 integer seconds.';
        if (args.complexity !== undefined && !['low', 'high'].includes(args.complexity))
          return 'FLUX 3 Max Video supports low or high complexity only.';
      } else {
        if (!['720p', '1080p', '1440p', '2160p'].includes(rawRes))
          return 'Unsupported FLUX 3 Video resolution.';
        if (
          args.duration !== 'auto' &&
          (!Number.isInteger(numericDuration(context.input)) ||
            numericDuration(context.input) < 5 ||
            numericDuration(context.input) > 20)
        )
          return 'FLUX 3 Video requires 5–20 integer seconds or auto.';
      }
      if (operation === 'image-to-video' && !args.firstFrame)
        return 'FLUX 3 image-to-video requires firstFrame.';
      if (operation === 'video-extend' && !args.sourceVideo)
        return 'FLUX 3 extend-video requires sourceVideo.';
      if (operation === 'text-to-video' && args.aspectRatio === 'source')
        return 'Source aspect ratio requires an input image or video.';
      const ratio = args.aspectRatio === 'source' ? 'auto' : (args.aspectRatio ?? 'auto');
      if (!fluxVideoRatios.has(ratio)) return 'Unsupported FLUX 3 video aspect ratio.';
      return null;
    }
    const happyHorseOp = happyHorseEndpoints.get(model);
    if (happyHorseOp) {
      if (operation !== happyHorseOp)
        return 'The chosen fal HappyHorse endpoint does not implement this operation.';
      if (args.audio === false)
        return 'HappyHorse 1.1 native audio cannot be disabled through this endpoint.';
      if ((args.prompt ?? '').length > 2500)
        return 'HappyHorse 1.1 prompt limit is 2,500 characters.';
      if (!['720p', '1080p'].includes((args.resolution ?? '').toLowerCase()))
        return 'HappyHorse 1.1 supports 720p and 1080p.';
      if (
        !Number.isInteger(numericDuration(context.input)) ||
        numericDuration(context.input) < 3 ||
        numericDuration(context.input) > 15
      )
        return 'HappyHorse 1.1 requires 3–15 integer seconds.';
      if (operation === 'image-to-video') {
        if (!args.firstFrame) return 'HappyHorse 1.1 image-to-video requires firstFrame.';
        if (args.aspectRatio && args.aspectRatio !== 'source')
          return 'HappyHorse 1.1 image-to-video preserves source aspect ratio.';
        return null;
      }
      if (args.aspectRatio && !happyHorseRatios.has(args.aspectRatio))
        return 'Unsupported HappyHorse 1.1 aspect ratio.';
      if (operation === 'reference-to-video') {
        const refs = referenceUrls(context.input, 'image');
        if (referenceTypeIssue(context.input, ['image']) || refs.length < 1 || refs.length > 9)
          return 'HappyHorse 1.1 reference-to-video requires 1–9 image references.';
      }
      return null;
    }
    const happyWanOp = happyWanEndpoints.get(model);
    if (happyWanOp) {
      if (operation !== happyWanOp)
        return 'The chosen fal Happy Wan endpoint does not implement this operation.';
      if (!(args.prompt ?? '').trim()) return 'Fal Happy Wan requires a prompt.';
      // https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=alibaba/happy-wan/text-to-video
      if ((args.prompt ?? '').length > 25_000)
        return 'Fal Happy Wan prompt exceeds 25,000 characters; it will not be truncated.';
      if (!['480p', '720p', '1080p'].includes((args.resolution ?? '').toLowerCase()))
        return 'Fal Happy Wan supports 480p, 720p, and 1080p resolution.';
      if (
        operation !== 'video-edit' &&
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(context.input)) ||
          numericDuration(context.input) < 2 ||
          numericDuration(context.input) > 45)
      )
        return 'Fal Happy Wan duration must be 2–45 integer seconds or auto.';
      if (args.references?.length && referenceTypeIssue(context.input, ['image', 'video', 'audio']))
        return 'Fal Happy Wan supports image, video, and audio references only.';
      if (referenceUrls(context.input, 'image').length > 50)
        return 'Fal Happy Wan supports at most 50 reference images.';
      if (referenceUrls(context.input, 'audio').length > 10)
        return 'Fal Happy Wan supports at most 10 reference audio clips.';
      if (operation === 'text-to-video') {
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
        if (args.aspectRatio && args.aspectRatio !== 'auto' && !ratios.has(args.aspectRatio))
          return 'Unsupported fal Happy Wan aspect ratio.';
        return null;
      }
      if (operation === 'image-to-video') {
        if (!(args.firstFrame || args.lastFrame))
          return 'Fal Happy Wan image-to-video requires firstFrame, lastFrame, or both.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !ratios.has(args.aspectRatio)
        )
          return 'Unsupported fal Happy Wan aspect ratio.';
        return null;
      }
      if (operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Fal Happy Wan reference-to-video requires at least one reference asset.';
        if (referenceUrls(context.input, 'video').length > 10)
          return 'Fal Happy Wan supports at most 10 reference videos.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !ratios.has(args.aspectRatio)
        )
          return 'Unsupported fal Happy Wan aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Fal Happy Wan ${operation} requires sourceVideo.`;
      if (referenceUrls(context.input, 'video').length > 9)
        return `Fal Happy Wan ${operation} supports at most 9 additional reference videos.`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'Fal Happy Wan edit/extend preserves source aspect ratio.';
      return null;
    }
    const museVideo2Op = museVideo2Endpoints.get(model);
    if (museVideo2Op) {
      if (museVideo2Op !== operation) return 'Unsupported fal Muse Video 2 endpoint/operation.';
      if (!(args.prompt ?? '').trim()) return 'Fal Muse Video 2 requires a non-empty prompt.';
      // https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=meta/muse-video-2/image-to-video
      const maxPrompt = operation === 'image-to-video' ? 31_964 : 32_000;
      if ((args.prompt ?? '').length > maxPrompt)
        return `Fal Muse Video 2 ${operation} prompt exceeds ${maxPrompt.toLocaleString('en-US')} characters; it will not be truncated.`;
      if ((args.resolution ?? '720p').toLowerCase() !== '720p')
        return 'Fal Muse Video 2 supports 720p resolution only.';
      const duration = numericDuration(context.input);
      if (!Number.isInteger(duration) || duration < 4 || duration > 30)
        return 'Fal Muse Video 2 duration must be 4–30 integer seconds.';
      if (args.audio === false)
        return 'Fal Muse Video 2 generates always-on native audio and does not support disabling audio.';
      if (operation === 'text-to-video') {
        if (args.aspectRatio && !ratios.has(args.aspectRatio))
          return 'Unsupported fal Muse Video 2 aspect ratio.';
        return null;
      }
      if (operation === 'image-to-video') {
        if (!args.firstFrame) return 'Fal Muse Video 2 image-to-video requires firstFrame.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !ratios.has(args.aspectRatio)
        )
          return 'Unsupported fal Muse Video 2 aspect ratio.';
        return null;
      }
      if (
        args.references?.length &&
        referenceTypeIssue(
          context.input,
          operation === 'video-edit' ? ['image', 'video', 'audio'] : ['image', 'audio'],
        )
      )
        return operation === 'video-edit'
          ? 'Fal Muse Video 2 video-to-video supports image, video, and audio references only.'
          : 'Fal Muse Video 2 reference-to-video and continue-video accept image and audio references only.';
      if (referenceUrls(context.input, 'image').length > 20)
        return 'Fal Muse Video 2 supports at most 20 reference images.';
      if (referenceUrls(context.input, 'audio').length > 5)
        return 'Fal Muse Video 2 supports at most 5 reference audio clips.';
      if (operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Fal Muse Video 2 reference-to-video requires at least one image or audio reference.';
        if (args.aspectRatio && !ratios.has(args.aspectRatio))
          return 'Unsupported fal Muse Video 2 aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Fal Muse Video 2 ${operation} requires sourceVideo.`;
      if (operation === 'video-edit' && referenceUrls(context.input, 'video').length > 4)
        return 'Fal Muse Video 2 video-to-video supports at most 4 additional reference videos (5 total including sourceVideo).';
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !ratios.has(args.aspectRatio)
      )
        return 'Unsupported fal Muse Video 2 aspect ratio.';
      return null;
    }
    if (h3Endpoints.get(model) !== operation) return 'Unsupported fal H3 endpoint/operation.';
    const isBaseH3 = model.startsWith('minimax/h3/');
    if (args.prompt && args.prompt.length > 50000)
      return 'The fal H3 prompt limit is 50000 characters.';
    if (args.audio === false) return 'H3 native audio cannot be disabled through this endpoint.';
    const h3Resolutions = isBaseH3 ? ['480P', '768P', '2K', '4K'] : ['480P', '768P', '1080P'];
    if (!h3Resolutions.includes((args.resolution ?? '').toUpperCase()))
      return 'Unsupported H3 output resolution.';
    if (isBaseH3) {
      if (
        !Number.isInteger(numericDuration(context.input)) ||
        numericDuration(context.input) < 5 ||
        numericDuration(context.input) > 15
      )
        return 'Fal MiniMax H3 requires 5–15 integer seconds.';
    } else if (
      !Number.isFinite(numericDuration(context.input)) ||
      numericDuration(context.input) < 0.92 ||
      numericDuration(context.input) > 15
    )
      return 'Fal H3 requires0.92–15 seconds.';
    if (
      args.promptExpansion !== undefined &&
      ![false, true, 'disabled', 'none', 'balanced', 'quality'].includes(args.promptExpansion)
    )
      return 'Unsupported H3 prompt expansion mode.';
    if (operation === 'image-to-video' && (!args.firstFrame || args.references?.length))
      return 'H3 frame generation requires firstFrame without references.';
    if (operation === 'reference-to-video') {
      if (!args.references?.length) return 'H3 reference generation requires references.';
      if (referenceTypeIssue(context.input, ['image', 'video', 'audio']))
        return 'Unsupported H3 reference type.';
      if (
        referenceUrls(context.input, 'image').length > 9 ||
        referenceUrls(context.input, 'video').length > 3 ||
        referenceUrls(context.input, 'audio').length > 3
      )
        return 'H3 per-type reference limit exceeded.';
      if ((args.references?.length ?? 0) > 12)
        return 'H3 supports at most 12 combined references on fal.';
    }
    if (args.firstFrame && args.aspectRatio && args.aspectRatio !== 'source')
      return 'First-frame generation preserves source ratio.';
    if (
      args.aspectRatio === 'source' &&
      !args.firstFrame &&
      !(isBaseH3 && operation === 'reference-to-video')
    )
      return 'Source ratio requires a first frame.';
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      !(isBaseH3 && operation === 'reference-to-video' && args.aspectRatio === 'auto') &&
      !ratios.has(args.aspectRatio)
    )
      return 'Unsupported H3 aspect ratio.';
    return null;
  }
  function isFalCancellationText(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      /(?:^|[\s_\-/:.])cancell?(?:ed|ation)(?:$|[\s_\-/:.!?,;])/i.test(value)
    );
  }
  function isFalCancellationSignal(payload: Record<string, unknown>, httpStatus?: number): boolean {
    if (
      payload.error_type === 'client_cancelled' ||
      payload.type === 'client_cancelled' ||
      httpStatus === 499 ||
      payload.status_code === 499
    ) {
      return true;
    }
    for (const key of ['error_type', 'type', 'error', 'code', 'detail', 'message'] as const) {
      if (isFalCancellationText(payload[key])) return true;
    }
    if (Array.isArray(payload.detail)) {
      return payload.detail.some((item) => {
        const obj = providerObject(item);
        return (
          isFalCancellationText(obj.type) ||
          isFalCancellationText(obj.msg) ||
          isFalCancellationText(obj.detail)
        );
      });
    }
    return false;
  }
  function isFalPolicyText(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      /(?:content_policy_violation|policy_violation|safety_checker|nsfw|content_filter|flagged)/i.test(
        value,
      )
    );
  }
  function isFalPolicySignal(payload: Record<string, unknown>): boolean {
    for (const key of ['error_type', 'type', 'error', 'code', 'detail', 'message'] as const) {
      if (isFalPolicyText(payload[key])) return true;
    }
    if (Array.isArray(payload.detail)) {
      return payload.detail.some((item) => {
        const obj = providerObject(item);
        return isFalPolicyText(obj.type) || isFalPolicyText(obj.msg) || isFalPolicyText(obj.detail);
      });
    }
    return false;
  }
  function auth(context: Omit<AdapterContext, 'jobId'>) {
    if (context.deployment.id === 'fal-seedance-us-account-enabled') {
      if (!env.FAL_SEEDANCE_US_KEY)
        throw credentialsRejected(
          'Configure FAL_SEEDANCE_US_KEY for the US Seedance 2.0 fal deployment.',
        );
      return { Authorization: `Key ${env.FAL_SEEDANCE_US_KEY}` };
    }
    if (!env.FAL_KEY) throw credentialsRejected('Configure FAL_KEY for the fal deployment.');
    return { Authorization: `Key ${env.FAL_KEY}` };
  }
  async function lookupBillingCost(
    context: AdapterContext,
    upstreamId: string,
    attemptStartedAt: string | undefined,
    succeeded: boolean,
  ): Promise<{
    billedCostMicros: number | null;
    supplierCostMicros?: number | null;
    retryAfterMs?: number;
    costEvidence?: AdapterCostEvidence;
    verifiedZeroBill?: boolean;
  }> {
    const billingKey = env.FAL_BILLING_KEY?.trim();
    if (!billingKey) return { billedCostMicros: null };
    const makeEvidence = (amountMicros: number | null): AdapterCostEvidence | undefined =>
      context.costEvidenceScope && amountMicros !== null
        ? {
            workspaceId: context.costEvidenceScope.workspaceId,
            jobId: context.costEvidenceScope.jobId,
            routeId: context.costEvidenceScope.routeId,
            credentialIdentity: context.costEvidenceScope.credentialIdentity,
            evidence: {
              attemptId: context.costEvidenceScope.attemptId,
              providerId: context.costEvidenceScope.providerId,
              deploymentId: context.costEvidenceScope.deploymentId,
              upstreamReference: context.costEvidenceScope.upstreamReference,
              reference: `fal-billing:${
                /^[^\s\u0000-\u001f]{1,180}$/.test(upstreamId)
                  ? upstreamId
                  : context.costEvidenceScope.attemptId
              }`,
              basis: 'provider-billed-usd',
              currency: 'USD',
              amountMicros,
            },
          }
        : undefined;
    const params = new URLSearchParams({ request_id: upstreamId, limit: '50' });
    const anchorMs = attemptStartedAt ? Date.parse(attemptStartedAt) : NaN;
    if (Number.isFinite(anchorMs)) {
      const skewMs = 5 * 60_000;
      const maxRangeMs = 30 * 24 * 60 * 60_000;
      const startMs = anchorMs - skewMs;
      const endMs = Math.max(startMs + 60_000, Math.min(Date.now() + skewMs, startMs + maxRangeMs));
      params.set('start', new Date(startMs).toISOString());
      params.set('end', new Date(endMs).toISOString());
    }
    try {
      const billing = await pollProviderJson(
        request,
        'fal billing',
        `https://api.fal.ai/v1/models/billing-events?${params.toString()}`,
        { Authorization: `Key ${billingKey}` },
      );
      const parsed = observedFalBillingEventCosts(billing, upstreamId);
      if (parsed === null) return { billedCostMicros: null, retryAfterMs: 30_000 };
      if (!succeeded && parsed.netCostMicros === 0) {
        const costEvidence = makeEvidence(0);
        return {
          billedCostMicros: 0,
          supplierCostMicros: 0,
          verifiedZeroBill: true,
          ...(costEvidence ? { costEvidence } : {}),
        };
      }
      const floored = customerTariffFloorMicros(
        context.route,
        context.input,
        parsed.preDiscountMicros,
        { succeeded },
      );
      const costEvidence = makeEvidence(floored.billedCostMicros);
      return {
        billedCostMicros: floored.billedCostMicros,
        ...(parsed.netCostMicros !== floored.billedCostMicros
          ? { supplierCostMicros: parsed.netCostMicros }
          : {}),
        ...(costEvidence ? { costEvidence } : {}),
      };
    } catch {
      return { billedCostMicros: null, retryAfterMs: 30_000 };
    }
  }
  function base(context: AdapterContext) {
    // Queue management uses owner/app, excluding endpoint paths such as text-to-video.
    const model = resolveRouteUpstreamModelId(context.route, context.input.operation);
    return `https://queue.fal.run/${model.split('/').slice(0, 2).join('/')}`;
  }
  const isKnownEndpoint = (endpoint: string) =>
    h3Endpoints.has(endpoint) ||
    seedanceEndpoints.has(endpoint) ||
    wanEndpoints.has(endpoint) ||
    geminiOmniEndpoints.has(endpoint) ||
    xaiVideoEndpoints.has(endpoint) ||
    kling45Endpoints.has(endpoint) ||
    klingEndpoints.has(endpoint) ||
    fluxVideoEndpoints.has(endpoint) ||
    happyHorseEndpoints.has(endpoint) ||
    happyWanEndpoints.has(endpoint) ||
    museVideo2Endpoints.has(endpoint) ||
    isFalImageEndpoint(endpoint) ||
    isFalTtsEndpoint(endpoint) ||
    isFal3dEndpoint(endpoint);
  const supportedOperations: Operation[] = [
    'text-to-video',
    'image-to-video',
    'reference-to-video',
    'video-edit',
    'video-extend',
    'text-to-image',
    'image-edit',
    'image-upscale',
    'background-remove',
    ...falAudioTasks,
    'voice-cloning',
    'image-to-audio',
    'text-to-audio',
    'text-to-speech',
    'text-to-3d',
    'image-to-3d',
    '3d-retexture',
    '3d-rig',
  ];
  return {
    id: 'fal',
    supportedOperations,
    preflight,
    inputFields: fields,
    isConfigured: (route, deployment) => {
      if (route.adapter !== 'fal') return false;
      if (deployment.id === 'fal-seedance-us-account-enabled') {
        return (
          routeUpstreamModelIds(route).some(
            (id) => id.startsWith('bytedance/seedance-2.0/us/') && seedanceEndpoints.has(id),
          ) && Boolean(env.FAL_SEEDANCE_US_KEY)
        );
      }
      return (
        deployment.id === 'fal-undisclosed' &&
        routeUpstreamModelIds(route).some(
          (id) => !id.startsWith('bytedance/seedance-2.0/us/') && isKnownEndpoint(id),
        ) &&
        Boolean(env.FAL_KEY)
      );
    },
    supportsDeferredBillingPoll: () => Boolean(env.FAL_BILLING_KEY?.trim()),
    // Managed running fal cancellations require FAL_BILLING_KEY so deferred billing polling
    // can observe the authoritative $0 or actual charge and release/settle the credit hold.
    supportsRunningCancel: (_route, _deployment, billing = 'managed') =>
      billing === 'byok' || Boolean(env.FAL_BILLING_KEY?.trim()),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const model = resolveRouteUpstreamModelId(context.route, context.input.operation);
      const seedance = seedanceEndpoints.get(model);
      const wanOp = wanEndpoints.get(model);
      const omni = geminiOmniEndpoints.get(model);
      const xaiSpec = xaiVideoEndpoints.get(model);
      const kling45Op = kling45Endpoints.get(model);
      const kling = klingEndpoints.get(model);
      const fluxVideo = fluxVideoEndpoints.get(model);
      const happyHorseOp = happyHorseEndpoints.get(model);
      const happyWanOp = happyWanEndpoints.get(model);
      const museVideo2Op = museVideo2Endpoints.get(model);
      const tts = falTtsInput(context),
        threeD = fal3dInput(context),
        image = falImageInput(context),
        args = context.input.input,
        operation = context.input.operation;
      const endUserId = context.workspaceId
        ? createHash('sha256').update(`opengen:${context.workspaceId}`).digest('hex')
        : env.FAL_END_USER_ID;
      const expansion =
        args.promptExpansion === false || args.promptExpansion === 'none'
          ? 'disabled'
          : args.promptExpansion === true
            ? 'balanced'
            : (args.promptExpansion ?? 'disabled');

      let payload: Record<string, unknown>;
      if (isFalAudioTask(operation)) {
        const refs = referenceUrls(context.input, 'audio');
        payload = {
          output_format: args.outputFormat ?? 'mp3',
          enable_safety_checker: true,
          ...(operation === 'audio-separation'
            ? { audio_url: refs[0], ...(args.prompt ? { prompt: args.prompt } : {}) }
            : operation === 'video-translation'
              ? { video_url: sourceVideoUrl(context.input), target_language: args.targetLanguage }
              : {
                  video_url: sourceVideoUrl(context.input),
                  prompt: args.prompt,
                  ...(refs.length ? { audio_urls: refs } : {}),
                  ...(args.speed !== undefined ? { speed: args.speed } : {}),
                }),
        };
      } else if (tts && 'body' in tts) {
        payload = tts.body;
      } else if (threeD && 'body' in threeD) {
        payload = threeD.body;
      } else if (image && 'body' in image) {
        payload = args.mask
          ? { ...image.body, mask_url: await falMaskUrl(assetReferenceUrl(args.mask)!, readAsset) }
          : image.body;
      } else if (seedance && args.draftJobId) {
        if (!context.previousUpstreamId)
          throw new SubmissionRejected(
            'Draft finalization requires an owned completed draft job with a provider draft ID.',
            {
              failureCategory: 'invalid',
              providerCode: 'invalid_request',
              field: 'input.draft',
              verifiedZeroBill: true,
            },
          );
        // The engine supplies the verified persisted mr_jobs.provider_draft_id token returned in
        // Seedance 2.5 draft completion output (distinct from fal's queue request_id).
        payload = {
          draft_id: context.previousUpstreamId,
          resolution: '1080p',
          codec: args.codec ?? 'auto',
        };
      } else if (seedance) {
        const isEditOrExtend = operation === 'video-edit' || operation === 'video-extend';
        const imageRefs = referenceUrls(context.input);
        const videoRefs = referenceUrls(context.input, 'video');
        const audioRefs = referenceUrls(context.input, 'audio');
        payload = {
          ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
          duration: operation === 'video-edit' ? 'auto' : String(args.duration ?? 'auto'),
          resolution: (seedance.is26
            ? (args.resolution ?? '720p')
            : args.resolution
          )?.toLowerCase(),
          aspect_ratio:
            isEditOrExtend || args.aspectRatio === 'source'
              ? 'auto'
              : (args.aspectRatio ?? (operation === 'image-to-video' ? 'auto' : '16:9')),
          ...(seedance.v1
            ? { enable_safety_checker: true }
            : {
                generate_audio: args.audio ?? true,
                ...(endUserId ? { end_user_id: endUserId } : {}),
              }),
          ...(args.codec === undefined ? {} : { codec: args.codec }),
          ...(args.bitrateMode === undefined ? {} : { bitrate_mode: args.bitrateMode }),
          ...(args.draft === undefined ? {} : { draft: args.draft }),
          ...(args.seed === undefined ? {} : { seed: args.seed }),
          ...(operation === 'image-to-video'
            ? {
                image_url: frameUrl(context.input, 'first'),
                ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
              }
            : operation === 'reference-to-video'
              ? seedance.is26
                ? {
                    ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                    ...(videoRefs.length ? { video_urls: videoRefs } : {}),
                    ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
                    task: 'reference',
                  }
                : {
                    image_urls: imageRefs,
                    video_urls: videoRefs,
                    audio_urls: audioRefs,
                    ...(seedance.is25 ? { task: 'reference' } : {}),
                  }
              : isEditOrExtend
                ? {
                    ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                    video_urls: [sourceVideoUrl(context.input), ...videoRefs],
                    ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
                    task: operation === 'video-edit' ? 'editing' : 'extension',
                  }
                : {}),
        };
      } else if (wanOp) {
        payload = {
          ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
          resolution: args.resolution?.toLowerCase(),
          duration: args.duration === 'auto' ? null : args.duration,
          aspect_ratio:
            args.aspectRatio === 'source' || args.aspectRatio === 'auto'
              ? 'adaptive'
              : (args.aspectRatio ??
                (operation === 'image-to-video' || operation === 'reference-to-video'
                  ? 'adaptive'
                  : '16:9')),
          audio: args.audio ?? true,
          enable_prompt_expansion: args.promptExpansion ?? args.promptExtend ?? false,
          // fal reads a document only while thinking.
          enable_thinking: args.thinking ?? referenceUrls(context.input, 'document').length > 0,
          enable_safety_checker: true,
          ...falSeed(args.seed),
          ...(operation === 'image-to-video'
            ? {
                start_image_url: frameUrl(context.input, 'first'),
                ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
              }
            : operation === 'reference-to-video'
              ? (() => {
                  const documentUrl = referenceUrls(context.input, 'document')[0];
                  return {
                    reference_image_urls: referenceUrls(context.input, 'image'),
                    reference_video_urls: referenceUrls(context.input, 'video'),
                    reference_audio_urls: referenceUrls(context.input, 'audio'),
                    ...(documentUrl ? { file_url: documentUrl } : {}),
                  };
                })()
              : {}),
        };
      } else if (omni) {
        const omniResolution = (args.resolution ?? '720p').toLowerCase();
        payload =
          omni.operation === 'video-edit'
            ? {
                prompt: args.prompt,
                video_url: sourceVideoUrl(context.input),
                resolution: omniResolution,
              }
            : omni.operation === 'video-extend'
              ? {
                  prompt: args.prompt,
                  video_url: sourceVideoUrl(context.input),
                  duration: args.duration,
                  resolution: omniResolution,
                }
              : omni.operation === 'image-to-video'
                ? {
                    prompt: args.prompt,
                    image_url: frameUrl(context.input, 'first'),
                    ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
                    duration: args.duration,
                    resolution: omniResolution,
                    ...(args.aspectRatio && args.aspectRatio !== 'source'
                      ? { aspect_ratio: args.aspectRatio }
                      : {}),
                  }
                : omni.operation === 'reference-to-video'
                  ? {
                      prompt: args.prompt,
                      image_urls: referenceUrls(context.input, 'image'),
                      reference_video_urls: referenceUrls(context.input, 'video'),
                      duration: args.duration,
                      resolution: omniResolution,
                      aspect_ratio: args.aspectRatio ?? '16:9',
                    }
                  : {
                      prompt: args.prompt,
                      duration: args.duration,
                      resolution: omniResolution,
                      aspect_ratio: args.aspectRatio ?? '16:9',
                    };
      } else if (xaiSpec) {
        payload =
          operation === 'video-edit'
            ? {
                prompt: args.prompt,
                video_url: sourceVideoUrl(context.input),
                resolution: args.resolution?.toLowerCase() ?? 'auto',
                enable_safety_checker: true,
              }
            : operation === 'video-extend'
              ? {
                  prompt: args.prompt,
                  video_url: sourceVideoUrl(context.input),
                  duration: args.duration,
                  enable_safety_checker: true,
                }
              : {
                  prompt: args.prompt,
                  duration: args.duration,
                  resolution: args.resolution?.toLowerCase(),
                  enable_safety_checker: true,
                  ...(operation === 'image-to-video'
                    ? { image_url: frameUrl(context.input, 'first') }
                    : { aspect_ratio: args.aspectRatio ?? '16:9' }),
                  ...(operation === 'reference-to-video'
                    ? { reference_image_urls: referenceUrls(context.input, 'image') }
                    : {}),
                };
      } else if (kling45Op) {
        if (args.draftJobId) {
          if (!context.previousUpstreamId) {
            throw preflightRejected(
              'Draft finalization requires an owned completed draft job with a provider draft ID.',
            );
          }
          payload = {
            draft_id: context.previousUpstreamId,
          };
        } else {
          const duration =
            args.duration === undefined || args.duration === 'auto' ? null : args.duration;
          const res = (args.resolution ?? '1080p').toLowerCase();
          payload =
            operation === 'text-to-video'
              ? {
                  prompt: args.prompt,
                  resolution: res,
                  duration,
                  aspect_ratio: args.aspectRatio ?? '16:9',
                  enable_safety_checker: true,
                }
              : {
                  ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
                  ...(args.firstFrame ? { start_image_url: frameUrl(context.input, 'first') } : {}),
                  ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
                  resolution: res,
                  duration,
                  enable_safety_checker: true,
                };
        }
      } else if (kling) {
        const mappedElements = mapKlingElements(args.elements);
        if ('error' in mappedElements) throw preflightRejected(mappedElements.error);
        const imageRefs = referenceUrls(context.input, 'image');
        const videoRefs = referenceUrls(context.input, 'video');
        payload = {
          ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
          resolution: args.resolution?.toLowerCase(),
          ...(args.duration !== undefined && args.duration !== 'auto'
            ? { duration: args.duration }
            : {}),
          ...(operation === 'text-to-video'
            ? { aspect_ratio: args.aspectRatio ?? '16:9' }
            : operation === 'reference-to-video'
              ? { aspect_ratio: args.aspectRatio ?? '16:9' }
              : operation === 'video-edit' &&
                  !kling.flash &&
                  args.aspectRatio &&
                  args.aspectRatio !== 'source'
                ? { aspect_ratio: args.aspectRatio }
                : {}),
          ...(args.firstFrame ? { start_image_url: frameUrl(context.input, 'first') } : {}),
          ...(!kling.flash && args.lastFrame
            ? { end_image_url: frameUrl(context.input, 'last') }
            : {}),
          ...(!kling.flash && args.keyframes?.length
            ? { middle_image_urls: args.keyframes.map((kf) => assetReferenceUrl(kf.image)) }
            : {}),
          ...(!kling.flash && args.shots?.length
            ? { multi_prompt: args.shots.map((s) => ({ prompt: s.prompt, duration: s.duration })) }
            : {}),
          ...(operation === 'video-edit' ? { video_url: sourceVideoUrl(context.input) } : {}),
          ...(imageRefs.length ? { image_urls: imageRefs } : {}),
          ...(videoRefs.length ? { video_urls: videoRefs } : {}),
          ...(mappedElements.payload.length ? { elements: mappedElements.payload } : {}),
        };
      } else if (fluxVideo) {
        if (!fluxVideo.max && operation === 'video-edit') {
          payload = {
            prompt: args.prompt,
            video_url: sourceVideoUrl(context.input),
          };
        } else {
          const rawRes = (args.resolution ?? '720p').toLowerCase();
          const res = fluxVideo.max
            ? rawRes === '2k'
              ? '2K'
              : rawRes === '4k'
                ? '4K'
                : rawRes
            : rawRes;
          payload = {
            prompt: args.prompt,
            resolution: res,
            duration: fluxVideo.max ? args.duration : (args.duration ?? 'auto'),
            aspect_ratio: args.aspectRatio === 'source' ? 'auto' : (args.aspectRatio ?? 'auto'),
            generate_audio: args.audio ?? true,
            ...(fluxVideo.max
              ? {
                  reasoning_level: args.complexity ?? 'high',
                  ...(args.seed === undefined ? {} : { seed: args.seed }),
                }
              : {}),
            ...(operation === 'image-to-video'
              ? {
                  image_url: frameUrl(context.input, 'first'),
                  ...(fluxVideo.max && args.lastFrame
                    ? { end_image_url: frameUrl(context.input, 'last') }
                    : {}),
                }
              : operation === 'video-extend'
                ? { video_url: sourceVideoUrl(context.input) }
                : {}),
          };
        }
      } else if (happyHorseOp) {
        payload = {
          ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
          resolution: args.resolution?.toLowerCase(),
          duration: args.duration,
          enable_safety_checker: true,
          ...falSeed(args.seed),
          ...(operation === 'image-to-video'
            ? { image_url: frameUrl(context.input, 'first') }
            : { aspect_ratio: args.aspectRatio ?? '16:9' }),
          ...(operation === 'reference-to-video'
            ? { image_urls: referenceUrls(context.input, 'image') }
            : {}),
        };
      } else if (happyWanOp) {
        const imageRefs = referenceUrls(context.input, 'image');
        const videoRefs = referenceUrls(context.input, 'video');
        const audioRefs = referenceUrls(context.input, 'audio');
        const aspectRatio =
          !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
            ? 'adaptive'
            : args.aspectRatio;
        const duration =
          args.duration === undefined || args.duration === 'auto' ? null : args.duration;
        payload = {
          prompt: args.prompt,
          resolution: args.resolution?.toLowerCase(),
          audio: args.audio ?? true,
          enable_safety_checker: true,
          ...(operation !== 'video-edit' ? { duration } : {}),
          ...(operation !== 'video-edit' && operation !== 'video-extend'
            ? { aspect_ratio: aspectRatio }
            : {}),
          ...(operation === 'image-to-video'
            ? {
                ...(args.firstFrame ? { start_image_url: frameUrl(context.input, 'first') } : {}),
                ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
              }
            : {}),
          ...(operation === 'video-edit' || operation === 'video-extend'
            ? { video_url: sourceVideoUrl(context.input) }
            : {}),
          ...(operation === 'reference-to-video' ||
          operation === 'video-edit' ||
          operation === 'video-extend'
            ? {
                ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
                ...(videoRefs.length ? { reference_video_urls: videoRefs } : {}),
                ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else if (museVideo2Op) {
        const imageRefs = referenceUrls(context.input, 'image');
        const videoRefs = referenceUrls(context.input, 'video');
        const audioRefs = referenceUrls(context.input, 'audio');
        const explicitAspectRatio =
          args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto'
            ? args.aspectRatio
            : undefined;
        payload = {
          prompt: args.prompt,
          duration: numericDuration(context.input),
          resolution: '720p',
          ...(operation === 'text-to-video' || operation === 'reference-to-video'
            ? { aspect_ratio: explicitAspectRatio ?? '16:9' }
            : explicitAspectRatio
              ? { aspect_ratio: explicitAspectRatio }
              : {}),
          ...(operation === 'image-to-video'
            ? { image_url: frameUrl(context.input, 'first') }
            : {}),
          ...(operation === 'video-edit'
            ? { video_urls: [sourceVideoUrl(context.input), ...videoRefs] }
            : {}),
          ...(operation === 'video-extend' ? { video_url: sourceVideoUrl(context.input) } : {}),
          ...(operation === 'reference-to-video' ||
          operation === 'video-edit' ||
          operation === 'video-extend'
            ? {
                ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
                ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else {
        payload = {
          prompt: args.prompt,
          duration: args.duration,
          resolution: args.resolution?.toUpperCase(),
          prompt_expansion_mode: expansion,
          enable_safety_checker: true,
          sync_mode: false,
          ...(args.seed === undefined ? {} : { seed: args.seed }),
          ...(operation !== 'image-to-video' && !args.firstFrame
            ? {
                aspect_ratio:
                  args.aspectRatio === 'auto' || args.aspectRatio === 'source'
                    ? 'adaptive'
                    : (args.aspectRatio ?? '16:9'),
              }
            : {}),
          ...(args.firstFrame ? { image_url: frameUrl(context.input, 'first') } : {}),
          ...(args.lastFrame ? { end_image_url: frameUrl(context.input, 'last') } : {}),
          ...(args.targetAudio ? { target_audio_url: assetReferenceUrl(args.targetAudio) } : {}),
          ...(operation === 'reference-to-video'
            ? {
                reference_image_urls: referenceUrls(context.input),
                reference_video_urls: referenceUrls(context.input, 'video'),
                reference_audio_urls: referenceUrls(context.input, 'audio'),
              }
            : {}),
        };
      }
      const submitUrl =
        threeD && 'body' in threeD && threeD.endpoint
          ? `https://queue.fal.run/${threeD.endpoint}`
          : seedance && args.draftJobId
            ? 'https://queue.fal.run/bytedance/seedance-2.5/draft/complete'
            : kling45Op && args.draftJobId
              ? 'https://queue.fal.run/kling/v4.5-preview/draft-to-video'
              : `https://queue.fal.run/${model}`;
      const body = await submitProviderJson(
        request,
        'fal',
        submitUrl,
        {
          ...auth(context),
          'X-Fal-No-Retry': '1',
          'x-app-fal-disable-fallback': 'true',
          'X-Fal-Store-IO': '0',
        },
        payload,
      );
      if (typeof body.request_id !== 'string' || !body.request_id) throw new SubmissionUnknown();
      return { upstreamId: body.request_id };
    },
    async poll(context) {
      const path = `${base(context)}/requests/${encodeURIComponent(context.upstreamId)}`;
      const status = await pollProviderJson(request, 'fal', `${path}/status`, auth(context));
      if (status.status === 'IN_QUEUE')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: 'queued',
            queuePosition: status.queue_position,
          }),
        };
      if (status.status === 'IN_PROGRESS')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: 'processing',
          }),
        };
      if (status.status === 'CANCELLED' || status.status === 'CANCELED') {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        return {
          status: 'cancelled',
          error: 'fal cancelled this request. Billing requires provider reconciliation.',
          ...billing,
        };
      }
      if (status.status !== 'COMPLETED') throw new Error('Unrecognized fal queue status.');
      if (isFalCancellationSignal(status)) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        return {
          status: 'cancelled',
          error: 'fal cancelled this request. Billing requires provider reconciliation.',
          ...billing,
        };
      }
      if (status.error || status.error_type) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        const defaultField = context.input.operation === '3d-rig' ? 'input.sourceMesh' : undefined;
        const classified = classifyProviderErrorBody(status, {
          ...(defaultField ? { defaultField } : {}),
        });
        const failureCategory = isFalPolicySignal(status) ? 'policy' : classified.failureCategory;
        const structuredError =
          failureCategory === classified.failureCategory
            ? classified.structuredError
            : providerFailureError('policy', 'content_policy_violation');
        return {
          status: 'failed',
          failureCategory,
          structuredError,
          error: structuredError.message,
          ...billing,
        };
      }
      const resultResponse = await request(path, {
        redirect: 'error',
        headers: auth(context),
        signal: AbortSignal.timeout(20_000),
      });
      if (!resultResponse.ok) {
        const contentType = (resultResponse.headers.get('content-type') ?? '').toLowerCase();
        const errorBody = await readBoundedErrorBody(resultResponse);
        if (resultResponse.status >= 400 && resultResponse.status < 500) {
          if (isFalCancellationSignal(errorBody, resultResponse.status)) {
            const billing = await lookupBillingCost(
              context,
              context.upstreamId,
              context.attemptStartedAt,
              false,
            );
            return {
              status: 'cancelled',
              error: 'fal cancelled this request. Billing requires provider reconciliation.',
              ...billing,
            };
          }
        }
        const hasStructuredDetailArray =
          Array.isArray(errorBody.detail) &&
          errorBody.detail.some(
            (item) =>
              item !== null &&
              typeof item === 'object' &&
              !Array.isArray(item) &&
              typeof (item as Record<string, unknown>).type === 'string',
          );
        const hasStructuredFalError =
          hasStructuredDetailArray ||
          typeof errorBody.error_type === 'string' ||
          typeof errorBody.type === 'string';
        const isJsonBody = contentType.includes('json');
        const attemptAgeMs = context.attemptStartedAt
          ? Date.now() - Date.parse(context.attemptStartedAt)
          : NaN;
        const pastMissingResultGrace = Number.isFinite(attemptAgeMs) && attemptAgeMs >= 5 * 60_000;
        const missingDetailText =
          typeof errorBody.detail === 'string' &&
          /(?:not\s*found|expired|purged)/i.test(errorBody.detail);
        // Once fal's queue status is COMPLETED:
        // - 400/413/415/422/424 are terminal replayed execution errors.
        // - 404 with no response_url (or expired/not-found past 5m grace) is terminal.
        // - 403/429/5xx carrying fal's structured JSON model-error schema (e.g. FastAPI detail[]
        //   with typed items like downstream_service_error or content_policy_violation) are terminal
        //   replayed execution errors; non-JSON/Cloudflare HTML 5xx, 401, 408, plain-text 500/429,
        //   and fresh 404 with a concrete response_url remain transient.
        const terminalMissingResult =
          resultResponse.status === 404 &&
          (typeof status.response_url !== 'string' ||
            !status.response_url.trim() ||
            (pastMissingResultGrace && missingDetailText));
        const terminalReplayedError =
          resultResponse.status === 400 ||
          resultResponse.status === 413 ||
          resultResponse.status === 415 ||
          resultResponse.status === 422 ||
          resultResponse.status === 424 ||
          (resultResponse.status === 403 &&
            (hasStructuredFalError || isFalPolicySignal(errorBody))) ||
          (resultResponse.status === 429 &&
            hasStructuredFalError &&
            !resultResponse.headers.get('retry-after')) ||
          (resultResponse.status >= 500 &&
            resultResponse.status <= 599 &&
            isJsonBody &&
            hasStructuredFalError);
        if (terminalReplayedError || terminalMissingResult) {
          const billing = await lookupBillingCost(
            context,
            context.upstreamId,
            context.attemptStartedAt,
            false,
          );
          const defaultField =
            context.input.operation === '3d-rig' ? 'input.sourceMesh' : undefined;
          const classified = terminalMissingResult
            ? null
            : classifyProviderErrorBody(errorBody, {
                httpStatus: resultResponse.status,
                ...(defaultField ? { defaultField } : {}),
              });
          const failureCategory = terminalMissingResult
            ? 'technical'
            : isFalPolicySignal(errorBody)
              ? 'policy'
              : classified && classified.failureCategory !== 'unknown'
                ? classified.failureCategory
                : resultResponse.status >= 500
                  ? 'technical'
                  : 'invalid';
          const structuredError = terminalMissingResult
            ? providerFailureError('technical', 'internal_error')
            : failureCategory === 'policy'
              ? providerFailureError(
                  'policy',
                  classified?.failureCategory === 'policy'
                    ? classified.providerCode
                    : 'content_policy_violation',
                  classified?.field,
                )
              : classified && classified.failureCategory === failureCategory
                ? classified.structuredError
                : providerFailureError(
                    failureCategory,
                    resultResponse.status >= 500 ? 'internal_error' : undefined,
                  );
          return {
            status: 'failed',
            failureCategory,
            structuredError,
            error: structuredError.message,
            ...billing,
          };
        }
        throw new ProviderPollHttpError('fal', resultResponse.status, errorBody, {
          retryAfterMs: parseRetryAfterHeaderMs(resultResponse.headers.get('retry-after')),
        });
      }
      const output = await providerJson(resultResponse);
      if (
        !output.images &&
        !output.image &&
        !output.video &&
        !output.audio &&
        !output.stems &&
        !hasFal3dOutput(output) &&
        isFalCancellationSignal(output)
      ) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        return {
          status: 'cancelled',
          error: 'fal cancelled this request. Billing requires provider reconciliation.',
          ...billing,
        };
      }
      if (
        !output.images &&
        !output.image &&
        !output.video &&
        !output.audio &&
        !output.stems &&
        !hasFal3dOutput(output) &&
        (output.error || output.error_type)
      ) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        const defaultField = context.input.operation === '3d-rig' ? 'input.sourceMesh' : undefined;
        const classified = classifyProviderErrorBody(output, {
          ...(defaultField ? { defaultField } : {}),
        });
        const failureCategory = isFalPolicySignal(output) ? 'policy' : classified.failureCategory;
        const structuredError =
          failureCategory === classified.failureCategory
            ? classified.structuredError
            : providerFailureError('policy', 'content_policy_violation');
        return {
          status: 'failed',
          failureCategory,
          structuredError,
          error: structuredError.message,
          ...billing,
        };
      }
      const upstreamModel = resolveRouteUpstreamModelId(context.route, context.input.operation);
      const image = isFalImageEndpoint(upstreamModel);
      const tts = isFalTtsEndpoint(upstreamModel);
      const threeD = isFal3dEndpoint(upstreamModel);
      if (Array.isArray(output.has_nsfw_concepts) && output.has_nsfw_concepts.some(Boolean)) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        const structuredError = providerFailureError('policy', 'output_moderated');
        return {
          status: 'failed',
          failureCategory: 'policy',
          structuredError,
          error: structuredError.message,
          ...billing,
        };
      }
      const operation = context.input.operation;
      const assets =
        operation === 'audio-separation'
          ? Array.isArray(output.stems)
            ? output.stems.map((s) => providerObject(providerObject(s).audio))
            : []
          : operation === 'video-translation'
            ? [providerObject(output.video), providerObject(output.audio)]
            : operation === 'video-dubbing'
              ? [providerObject(output.audio)]
              : image
                ? Array.isArray(output.images)
                  ? output.images.map(providerObject)
                  : output.image && typeof output.image === 'object'
                    ? [providerObject(output.image)]
                    : []
                : tts
                  ? [providerObject(output.audio)]
                  : threeD
                    ? extractFal3dAssets(output, upstreamModel)
                    : [providerObject(output.video)];
      if (
        (operation === 'audio-separation'
          ? assets.length === 0 || assets.length > maxStemOutputs
          : assets.length !==
            (image
              ? (context.input.input.count ?? 1)
              : operation === 'video-translation'
                ? 2
                : 1)) ||
        assets.some((asset) => typeof asset.url !== 'string' || !isPublicHttpsAssetUrl(asset.url))
      ) {
        const billing = await lookupBillingCost(
          context,
          context.upstreamId,
          context.attemptStartedAt,
          false,
        );
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          ...billing,
        };
      }
      const defaultMediaType = image
        ? `image/${falImageDefaultFormat(upstreamModel, context.input.input.outputFormat)}`
        : tts
          ? falTtsMediaType(upstreamModel, context.input.input.outputFormat)
          : threeD
            ? 'model/gltf-binary'
            : 'video/mp4';
      const assetMediaType = (asset: Record<string, unknown>) =>
        isFalAudioTask(operation)
          ? operation === 'video-translation' && asset === assets[0]
            ? 'video/mp4'
            : context.input.input.outputFormat === 'wav'
              ? 'audio/wav'
              : 'audio/mpeg'
          : image &&
              !context.input.input.outputFormat &&
              typeof asset.content_type === 'string' &&
              ['image/png', 'image/jpeg', 'image/webp'].includes(asset.content_type)
            ? asset.content_type
            : defaultMediaType;
      const stemLabel = (index: number) => {
        if (operation !== 'audio-separation' || !Array.isArray(output.stems)) return {};
        const type = String(providerObject(output.stems[index]).type ?? '').toLowerCase();
        const stem = /vocal|voice|dialogue|speech/.test(type)
          ? ('vocals' as const)
          : /music|instrument/.test(type)
            ? ('music' as const)
            : /effect|sfx|ambient/.test(type)
              ? ('effects' as const)
              : ('other' as const);
        return { stem };
      };
      const billing = await lookupBillingCost(
        context,
        context.upstreamId,
        context.attemptStartedAt,
        true,
      );
      const seedancePoll = seedanceEndpoints.get(upstreamModel);
      const isKling45DraftPoll =
        kling45Endpoints.has(upstreamModel) &&
        !context.input.input.draftJobId &&
        (context.input.input.draft === true ||
          context.input.input.resolution?.toLowerCase() === '480p');
      const providerDraftId =
        ((seedancePoll?.draft && context.input.input.draft === true) || isKling45DraftPoll) &&
        typeof output.draft_id === 'string' &&
        output.draft_id.trim().length > 0 &&
        output.draft_id.trim().length <= 8192
          ? output.draft_id.trim()
          : undefined;
      if (options.captureOutputs) {
        const captured = await captureProviderResult(
          options.captureOutputs,
          context,
          assets.map((asset, index) => ({
            ...stemLabel(index),
            kind: 'url' as const,
            url: String(asset.url),
            mediaType: assetMediaType(asset),
            refreshable: true,
          })),
          billing.billedCostMicros,
          billing.supplierCostMicros,
        );
        return {
          ...captured,
          ...(billing.costEvidence ? { costEvidence: billing.costEvidence } : {}),
          ...(billing.retryAfterMs ? { retryAfterMs: billing.retryAfterMs } : {}),
          ...(providerDraftId ? { providerDraftId } : {}),
        };
      }
      return {
        status: 'succeeded',
        ...billing,
        ...(providerDraftId ? { providerDraftId } : {}),
        outputs: assets.map((asset, index) => ({
          ...stemLabel(index),
          url: String(asset.url),
          mediaType: assetMediaType(asset),
          fidelity: 'unverified' as const,
        })),
      };
    },
    async cancel(context) {
      const url = `${base(context)}/requests/${encodeURIComponent(context.upstreamId)}/cancel`;
      const response = await request(url, {
        method: 'PUT',
        redirect: 'error',
        headers: auth(context),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 200 || response.status === 202) {
        await providerJson(response).catch(() => ({}));
        return { status: 'requested', nonBillableConfirmed: false };
      }
      if (response.status === 400 || response.status === 404 || response.status === 409) {
        await providerJson(response).catch(() => ({}));
        return { status: 'already_terminal', nonBillableConfirmed: false };
      }
      await response.body?.cancel();
      throw new Error(`fal cancel request failed (HTTP ${response.status}).`);
    },
    async pollBilling(context) {
      return lookupBillingCost(
        context,
        context.upstreamId,
        context.attemptStartedAt,
        context.terminalStatus !== 'failed' && context.terminalStatus !== 'cancelled',
      );
    },
  };
}
