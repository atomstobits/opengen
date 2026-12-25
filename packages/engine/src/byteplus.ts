import type { GenerationArguments, Route } from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import {
  createBytePlusVideoAdapter,
  isBytePlusVideoModel,
  type BytePlusVideoAdapterOptions,
} from './byteplus-video.js';
import { createBytePlusTtsAdapter, isBytePlusTtsModel } from './byteplus-tts.js';
import { createBytePlusAudioAdapter, isBytePlusAudioModel } from './byteplus-audio.js';
import { createBytePlus3dAdapter, isBytePlus3dModel } from './byteplus-3d.js';
import type { CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { providerJson } from './provider-http.js';
import {
  classifyHttpRejection,
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyOrMalformedArray,
  hasNonZeroUsage,
  preflightRejected,
  readBoundedErrorBody,
} from './failure-classification.js';

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' ? (value as JsonObject) : {};
}

export interface SeedreamSizeConfig {
  tiers: readonly string[];
  minPixels: number;
  maxPixels: number;
  maxReferences: number;
  jpegOnly?: boolean;
  backgroundModes?: readonly string[];
}

export const seedreamModelConfigs = new Map<string, SeedreamSizeConfig>([
  [
    'dola-seedream-5-5-261028',
    {
      tiers: ['1K', '1.5K', '2K'],
      minPixels: 921_600,
      maxPixels: 8_294_400,
      maxReferences: 10,
      backgroundModes: ['auto', 'opaque', 'transparent'],
    },
  ],
  [
    'dola-seedream-5-0-pro-260628',
    {
      tiers: ['1K', '1.5K', '2K'],
      minPixels: 921_600,
      maxPixels: 4_624_220,
      maxReferences: 10,
      backgroundModes: ['opaque', 'transparent'],
    },
  ],
  [
    'dola-seedream-5-0-flash-260915',
    {
      tiers: ['1K', '1.5K', '2K'],
      minPixels: 921_600,
      maxPixels: 4_624_220,
      maxReferences: 10,
      backgroundModes: ['opaque', 'transparent'],
    },
  ],
  [
    'seedream-5-0-lite-260128',
    {
      tiers: ['2K', '3K', '4K'],
      minPixels: 3_686_400,
      maxPixels: 16_777_216,
      maxReferences: 14,
    },
  ],
  [
    'seedream-4-5-251128',
    {
      tiers: ['2K', '4K'],
      minPixels: 3_686_400,
      maxPixels: 16_777_216,
      maxReferences: 14,
      jpegOnly: true,
    },
  ],
  [
    'seedream-4-0-250828',
    {
      tiers: ['1K', '2K', '4K'],
      minPixels: 921_600,
      maxPixels: 16_777_216,
      maxReferences: 14,
      jpegOnly: true,
    },
  ],
]);

function observedImageCost(
  route: Route,
  image: JsonObject,
  generatedImages: unknown,
  maxPixels = 4_624_220,
): number | null {
  // A usage count alone cannot establish the price tier; billing follows the actual output's pixel count.
  if (generatedImages !== undefined && generatedImages !== 1) return null;
  if (typeof image.size !== 'string') return null;
  const match = /^(\d+)x(\d+)$/.exec(image.size);
  if (!match) return null;
  const pixels = Number(match[1]) * Number(match[2]);
  if (!Number.isSafeInteger(pixels) || pixels <= 0 || pixels > maxPixels) return null;
  if (route.modelId === 'bytedance/seedream-5.5' && pixels > 4_624_220 && pixels <= 8_294_400) {
    return 79_000;
  }
  const tiers =
    pixels <= 2_610_000
      ? ['1K', '1.5K']
      : pixels <= 4_624_220
        ? ['2K']
        : pixels <= 9_437_184
          ? ['3K', '4K']
          : ['4K'];
  const rate =
    route.rates.find(
      (value) =>
        value.unit === 'image' &&
        tiers.includes(value.resolution.toUpperCase()) &&
        (!value.operation || value.operation === 'text-to-image'),
    ) ??
    (new Set(
      route.rates
        .filter(
          (value) =>
            value.unit === 'image' && (!value.operation || value.operation === 'text-to-image'),
        )
        .map((value) => value.usdMicros),
    ).size === 1
      ? route.rates.find(
          (value) =>
            value.unit === 'image' && (!value.operation || value.operation === 'text-to-image'),
        )
      : undefined);
  return rate?.usdMicros ?? null;
}

/** Stable exact dimensions shared by native and reseller Seedream routes. */
export function seedreamImageSize(
  args: GenerationArguments,
  options: Pick<SeedreamSizeConfig, 'tiers' | 'minPixels' | 'maxPixels'> = {
    tiers: ['1K', '1.5K', '2K'],
    minPixels: 921_600,
    maxPixels: 4_624_220,
  },
): string | null {
  const tier = args.resolution?.toUpperCase() ?? '';
  let dimensions = args.size;
  if (!dimensions) {
    if (!options.tiers.includes(tier)) return null;
    if (!args.aspectRatio || args.aspectRatio === 'auto') return tier;
    const highMin = options.minPixels >= 3_686_400;
    const sizes: Record<string, [number, number]> =
      tier === '4K'
        ? {
            '1:1': [4096, 4096],
            '4:3': [4096, 3072],
            '3:4': [3072, 4096],
            '3:2': [4800, 3200],
            '2:3': [3200, 4800],
            '16:9': [4096, 2304],
            '9:16': [2304, 4096],
            '21:9': [5040, 2160],
          }
        : tier === '3K'
          ? {
              '1:1': [3072, 3072],
              '4:3': [3456, 2592],
              '3:4': [2592, 3456],
              '3:2': [3600, 2400],
              '2:3': [2400, 3600],
              '16:9': [3840, 2160],
              '9:16': [2160, 3840],
              '21:9': [4480, 1920],
            }
          : tier === '2K' && highMin
            ? {
                '1:1': [2048, 2048],
                '4:3': [2304, 1728],
                '3:4': [1728, 2304],
                '3:2': [2496, 1664],
                '2:3': [1664, 2496],
                '16:9': [2560, 1440],
                '9:16': [1440, 2560],
                '21:9': [3136, 1344],
              }
            : (() => {
                const long = tier === '2K' ? 2048 : tier === '1.5K' ? 1536 : 1152;
                const square = tier === '2K' ? 2048 : tier === '1.5K' ? 1536 : 1024;
                return {
                  '1:1': [square, square],
                  '4:3': [long, (long * 3) / 4],
                  '3:4': [(long * 3) / 4, long],
                  '3:2':
                    tier === '2K' ? [2496, 1664] : tier === '1.5K' ? [1872, 1248] : [1248, 832],
                  '2:3':
                    tier === '2K' ? [1664, 2496] : tier === '1.5K' ? [1248, 1872] : [832, 1248],
                  '16:9': tier === '1K' ? [1280, 720] : [long, (long * 9) / 16],
                  '9:16': tier === '1K' ? [720, 1280] : [(long * 9) / 16, long],
                  '21:9':
                    tier === '2K' ? [3136, 1344] : tier === '1.5K' ? [2352, 1008] : [1568, 672],
                };
              })();
    const pair = sizes[args.aspectRatio];
    if (!pair) return null;
    dimensions = { width: pair[0], height: pair[1] };
  }
  const { width, height } = dimensions,
    area = width * height,
    ratio = width / height;
  return Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    area >= options.minPixels &&
    area <= options.maxPixels &&
    ratio >= 1 / 16 &&
    ratio <= 16
    ? `${width}x${height}`
    : null;
}

/** Seedream's synchronous response is normalized into the same durable generation state as video. */
export type BytePlusAdapterOptions = BytePlusVideoAdapterOptions & {
  storeOutput?: StoreProviderOutput;
  captureOutputs?: CaptureProviderOutputs;
};

export function createBytePlusAdapter(options: BytePlusAdapterOptions = {}): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const video = createBytePlusVideoAdapter(options);
  const tts = createBytePlusTtsAdapter(options);
  const audio = createBytePlusAudioAdapter(options);
  const threeD = createBytePlus3dAdapter(options);
  const baseFields: (keyof GenerationArguments)[] = [
    'prompt',
    'resolution',
    'size',
    'aspectRatio',
    'references',
    'count',
    'outputFormat',
    'watermark',
  ];
  function imageFields(modelId: string): (keyof GenerationArguments)[] {
    const config = seedreamModelConfigs.get(modelId);
    return config?.backgroundModes?.length ? [...baseFields, 'background'] : baseFields;
  }
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    if (isBytePlusAudioModel(context.route.upstreamModelId)) return audio.preflight!(context);
    if (isBytePlusTtsModel(context.route.upstreamModelId)) return tts.preflight!(context);
    if (isBytePlus3dModel(context.route.upstreamModelId)) return threeD.preflight!(context);
    if (isBytePlusVideoModel(context.route.upstreamModelId)) return video.preflight!(context);
    const config = seedreamModelConfigs.get(context.route.upstreamModelId);
    if (context.deployment.endpointRegion !== 'ap-southeast-1' || !config) {
      return 'This adapter executes documented Singapore Seedream routes only.';
    }
    const args = context.input.input;
    const fields = imageFields(context.route.upstreamModelId);
    const issue = adapterInputIssue(context, fields) ?? referenceTypeIssue(context.input);
    if (issue) return issue;
    if (!['text-to-image', 'image-edit'].includes(context.input.operation))
      return 'This Seedream adapter executes generation and edits only.';
    const refs = referenceUrls(context.input);
    if (context.input.operation === 'text-to-image' && refs.length)
      return 'Text-to-image does not accept references.';
    if (
      context.input.operation === 'image-edit' &&
      (refs.length < 1 || refs.length > config.maxReferences)
    )
      return `Seedream edit requires 1–${config.maxReferences} ordered reference images.`;
    if (args.count !== undefined && args.count !== 1)
      return 'This synchronous Seedream adapter produces one image per job.';
    if (config.jpegOnly) {
      if (args.outputFormat !== undefined && args.outputFormat !== 'jpeg')
        return 'This Seedream variant outputs JPEG only.';
    } else if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat)) {
      return 'Seedream supports PNG or JPEG output.';
    }
    if (args.background !== undefined) {
      if (!config.backgroundModes?.includes(args.background))
        return 'Unsupported Seedream background mode.';
      if (args.background === 'transparent' && args.outputFormat === 'jpeg')
        return 'Transparent output requires PNG.';
      if (
        args.background === 'transparent' &&
        (context.route.upstreamModelId === 'dola-seedream-5-0-pro-260628' ||
          context.route.upstreamModelId === 'dola-seedream-5-0-flash-260915') &&
        (context.input.operation !== 'image-edit' ||
          refs.length !== 1 ||
          args.outputFormat !== 'png')
      )
        return 'Seedream 5.0 transparent output requires one image edit reference and explicit PNG output.';
    }
    if (!seedreamImageSize(args, config)) return 'Unsupported exact Seedream dimensions.';
    return null;
  }
  return {
    id: 'byteplus',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-audio',
      'voice-cloning',
      'image-to-audio',
      'text-to-speech',
      'text-to-3d',
      'image-to-3d',
    ],
    inputFields: (context) =>
      isBytePlusAudioModel(context.route.upstreamModelId)
        ? audio.inputFields!(context)
        : isBytePlusTtsModel(context.route.upstreamModelId)
          ? tts.inputFields!(context)
          : isBytePlus3dModel(context.route.upstreamModelId)
            ? threeD.inputFields!(context)
            : isBytePlusVideoModel(context.route.upstreamModelId)
              ? video.inputFields!(context)
              : imageFields(context.route.upstreamModelId),
    preflight,
    isConfigured: (route, deployment) =>
      isBytePlusAudioModel(route.upstreamModelId)
        ? audio.isConfigured(route, deployment)
        : isBytePlusTtsModel(route.upstreamModelId)
          ? tts.isConfigured(route, deployment)
          : isBytePlus3dModel(route.upstreamModelId)
            ? threeD.isConfigured(route, deployment)
            : route.adapter === 'byteplus' &&
              deployment.endpointRegion === 'ap-southeast-1' &&
              (isBytePlusVideoModel(route.upstreamModelId) ||
                seedreamModelConfigs.has(route.upstreamModelId)) &&
              Boolean(env.BYTEPLUS_API_KEY),
    async submit(context) {
      if (isBytePlusAudioModel(context.route.upstreamModelId)) return audio.submit(context);
      if (isBytePlusTtsModel(context.route.upstreamModelId)) return tts.submit(context);
      if (isBytePlus3dModel(context.route.upstreamModelId)) return threeD.submit(context);
      if (isBytePlusVideoModel(context.route.upstreamModelId)) return video.submit(context);
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      if (!env.BYTEPLUS_API_KEY)
        throw credentialsRejected('Configure BYTEPLUS_API_KEY for the Singapore deployment.');
      const config = seedreamModelConfigs.get(context.route.upstreamModelId)!;
      const size = seedreamImageSize(context.input.input, config);
      let response: Response;
      try {
        response = await request(
          'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations',
          {
            method: 'POST',
            redirect: 'error',
            headers: {
              Authorization: `Bearer ${env.BYTEPLUS_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: context.route.upstreamModelId,
              prompt: context.input.input.prompt,
              size,
              response_format: 'url',
              ...(config.jpegOnly
                ? {}
                : { output_format: context.input.input.outputFormat ?? 'png' }),
              watermark: context.input.input.watermark ?? false,
              ...(context.input.input.background === undefined
                ? {}
                : { background: context.input.input.background }),
              ...(context.input.operation === 'image-edit'
                ? { image: referenceUrls(context.input) }
                : {}),
            }),
            signal: AbortSignal.timeout(90_000),
          },
        );
      } catch {
        throw new SubmissionUnknown(
          'The synchronous image request may have been accepted. No automatic resubmission was sent.',
        );
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        const errorBody = await readBoundedErrorBody(response);
        throw classifyHttpRejection('BytePlus', response.status, errorBody, {
          providerKind: 'byteplus',
        });
      }
      if (!response.ok)
        throw new SubmissionUnknown(
          `BytePlus returned HTTP ${response.status}; generation acceptance is unknown.`,
        );
      let body: JsonObject;
      try {
        body = await providerJson(response);
      } catch {
        throw new SubmissionUnknown(
          'The image response could not be decoded; billing requires reconciliation.',
        );
      }
      const error = object(body.error);
      const hasErrorCode =
        (typeof error.code === 'string' && error.code.trim().length > 0) ||
        typeof error.code === 'number';
      const hasErrorMessage = typeof error.message === 'string' && error.message.trim().length > 0;
      if (hasErrorCode || hasErrorMessage) {
        const classified = classifyProviderErrorBody({ error }, { provider: 'byteplus' });
        const isAmbiguous =
          classified.providerCode === 'internal_error' ||
          classified.providerCode === 'timeout' ||
          classified.providerCode === 'provider_overloaded';
        if (!hasErrorCode && (classified.failureCategory === 'unknown' || isAmbiguous)) {
          throw new SubmissionUnknown(
            'BytePlus image submission acceptance could not be confirmed. Billing requires reconciliation.',
          );
        }
        const hasImages = hasNonEmptyOrMalformedArray(body.data);
        const hasUsage = hasNonZeroUsage(body.usage, [
          'generated_images',
          'output_tokens',
          'total_tokens',
        ]);
        const usageObj =
          body.usage !== null && typeof body.usage === 'object' && !Array.isArray(body.usage)
            ? (body.usage as Record<string, unknown>)
            : null;
        const hasExplicitZeroUsage =
          usageObj !== null && usageObj.generated_images === 0 && !hasUsage;
        const confirmedZeroBill =
          !isAmbiguous &&
          classified.failureCategory !== 'unknown' &&
          !hasImages &&
          !hasUsage &&
          (hasErrorCode || hasExplicitZeroUsage);
        return {
          immediateResult: {
            status: 'failed',
            failureCategory: classified.failureCategory,
            structuredError: classified.structuredError,
            error: classified.error,
            billedCostMicros: confirmedZeroBill ? 0 : null,
            ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
          },
        };
      }
      if (!Array.isArray(body.data) || body.data.length !== 1) {
        throw new SubmissionUnknown(
          'The provider did not return the expected single-image response. Billing requires reconciliation.',
        );
      }
      const image = object(body.data[0]);
      if (typeof image.url !== 'string' || !isPublicHttpsAssetUrl(image.url)) {
        throw new SubmissionUnknown(
          'The image response has no usable HTTPS asset URL. Billing requires reconciliation.',
        );
      }
      const format = config.jpegOnly ? 'jpeg' : (context.input.input.outputFormat ?? 'png');
      const baseObserved = observedImageCost(
        context.route,
        image,
        object(body.usage).generated_images,
        config.maxPixels,
      );
      let billedCostMicros: number | null = null;
      if (baseObserved !== null) {
        if (context.input.operation === 'text-to-image') {
          billedCostMicros = baseObserved;
        } else if (context.input.operation === 'image-edit') {
          const refCount = referenceUrls(context.input).length;
          const perInputImageMicros =
            context.route.modelId === 'bytedance/seedream-5.5'
              ? 8_000
              : context.route.modelId === 'bytedance/seedream-5.0-pro'
                ? 3_000
                : 0;
          billedCostMicros = baseObserved + refCount * perInputImageMicros;
        }
      }
      return {
        immediateResult: {
          status: 'succeeded',
          billedCostMicros,
          outputs: [
            {
              url: image.url,
              mediaType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
              fidelity: 'unverified',
            },
          ],
        },
      };
    },
    async poll(context) {
      if (isBytePlusAudioModel(context.route.upstreamModelId)) return audio.poll(context);
      if (isBytePlusTtsModel(context.route.upstreamModelId)) return tts.poll(context);
      if (isBytePlus3dModel(context.route.upstreamModelId)) return threeD.poll(context);
      if (isBytePlusVideoModel(context.route.upstreamModelId)) return video.poll(context);
      throw new Error('BytePlus synchronous image requests do not have a pollable task ID.');
    },
    async cleanupAssets(context) {
      if (isBytePlusVideoModel(context.route.upstreamModelId)) {
        return (await video.cleanupAssets?.(context)) ?? [];
      }
      return [];
    },
  };
}
