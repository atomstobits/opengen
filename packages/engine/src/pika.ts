import {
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
  numericDuration,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
} from './adapters.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import { resolveElevenLabsVoiceId } from './elevenlabs.js';
import { isPikaImageEndpoint, pikaImageFields, pikaImageInput } from './pika-images.js';
import {
  isPikaExtendedVideoEndpoint,
  pikaExtendedVideoFields,
  pikaExtendedVideoInput,
} from './pika-videos.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';

/** The voices that Pika offers on Eleven v4 under these names, with the IDs that ElevenLabs lists. */
const elevenLabsVoices = new Map([
  ['darian', 'gOupLcAkjEnguROwi4oS'],
  ['talia', 'OZ0L6eISlOejga3XjDFt'],
  ['elara', 'WQP7cQUF5aAS6Axh5yaa'],
  ['baxter', 'jSuBIjxMKhqIfb0wCK1F'],
  ['eldrin', '6WwXjDDEMyNmFG95zycZ'],
  ['elowen', 'dvbL7qkNGZY1IqPGZAjM'],
  ['kaelen', '10NkTYmU7tSz3Kkl3Lex'],
  ['lawrence', 'ktkP7Nsj67dw2zcplQYt'],
  ['alicia', 'BFd5oBc2DDna33pSi4Gf'],
  ['maisie', 'QtY3JBOUKEB5xzrRfOKc'],
  ['warren', '7QN34D2r3hCNwbOYIeK0'],
  ['jade', 'g7LVvkPWALzPxOQbF6OE'],
  ['caleb', 'AaOhDHYJ1XLZk74lXhdE'],
  ['sawyer', '8dEUmyPMdDdK91vboYih'],
  ['finley', 'fnYMz3F5gMEDGMWcH1ex'],
  ['florence', '22N9cF8z0o7y23njdyaY'],
  ['wyatt', 'FrS6cKLB1wg4WYgPa9GW'],
]);

/** The ID to send for a voice of the Eleven v2 models, where Pika takes any ID but no name. */
function elevenLabsVoiceId(voice = '21m00Tcm4TlvDq8ikWAM'): string | undefined {
  const name = voice.trim();
  const preset = resolveElevenLabsVoiceId(name);
  if (preset.ok) return preset.voiceId;
  // An ID has 20 letters and digits, which no name comes near.
  return (
    elevenLabsVoices.get(name.toLowerCase()) ?? (/^[a-z0-9]{16,}$/i.test(name) ? name : undefined)
  );
}

const endpoints = new Map([
  ['pika/pika-h3-flex/text-to-video', 'text-to-video'],
  ['pika/pika-h3-flex/reference-to-video', 'reference-to-video'],
  ['pika/pika-h3-flex/image-to-video', 'image-to-video'],
]);
const happyWanEndpoints = new Map<string, Operation>(
  ['alibaba/happywan', 'alibaba/happywan-prime'].flatMap((prefix) =>
    (
      [
        ['text-to-video', 'text-to-video'],
        ['image-to-video', 'image-to-video'],
        ['reference-to-video', 'reference-to-video'],
        ['video-to-video', 'video-edit'],
        ['video-extension', 'video-extend'],
      ] as const
    ).map(([slug, operation]) => [`${prefix}/${slug}`, operation] as const),
  ),
);
const nanoBanana3Endpoints = new Map<string, Operation>([
  ['google/gemini-nano-banana-3/text-to-image', 'text-to-image'],
  ['google/gemini-nano-banana-3/image-to-image', 'image-edit'],
]);
interface PikaSeedance25Spec {
  variant: '2.6' | 'standard' | 'flash';
  operations: readonly Operation[];
  resolutions: readonly string[];
  imageLimit: number;
  videoLimit: number;
  audioLimit: number;
  totalLimit: number;
  supportsDraft: boolean;
}
const kling45Endpoints = new Map<string, 'text-to-video' | 'image-to-video'>([
  ['kling/kling-4.5-preview/text-to-video', 'text-to-video'],
  ['kling/kling-4.5-preview/image-to-video', 'image-to-video'],
]);
const museVideo2Endpoints = new Map<
  string,
  'text-to-video' | 'image-to-video' | 'reference-to-video' | 'video-edit' | 'video-extend'
>([
  ['meta/muse-video-2.0/text-to-video', 'text-to-video'],
  ['meta/muse-video-2.0/image-to-video', 'image-to-video'],
  ['meta/muse-video-2.0/reference-to-video', 'reference-to-video'],
  ['meta/muse-video-2.0/video-to-video', 'video-edit'],
  ['meta/muse-video-2.0/video-extension', 'video-extend'],
]);
const museVideo2Ratios = new Set(['16:9', '9:16', '4:3', '3:4', '1:1', '21:9']);
function kling45PromptExceedsLimit(prompt: string): boolean {
  let asciiCount = 0;
  let nonAsciiCount = 0;
  for (const ch of prompt) {
    if (ch.codePointAt(0)! <= 0x7f) asciiCount += 1;
    else nonAsciiCount += 1;
  }
  return asciiCount / 52_000 + nonAsciiCount / 22_000 > 1;
}
const seedance25Ratios = new Set(['1:1', '4:3', '3:4', '16:9', '9:16', '21:9']);
const seedance25Endpoints = new Map<string, PikaSeedance25Spec>([
  [
    'bytedance/seedance-2.6/text-to-video',
    {
      variant: '2.6',
      operations: ['text-to-video'],
      resolutions: ['720p', '1080p', '4k'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: false,
    },
  ],
  [
    'bytedance/seedance-2.6/image-to-video',
    {
      variant: '2.6',
      operations: ['image-to-video'],
      resolutions: ['720p', '1080p', '4k'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: false,
    },
  ],
  [
    'bytedance/seedance-2.6/reference-to-video',
    {
      variant: '2.6',
      operations: ['reference-to-video', 'video-edit', 'video-extend'],
      resolutions: ['720p', '1080p', '4k'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: false,
    },
  ],
  [
    'bytedance/seedance-2.5/text-to-video',
    {
      variant: 'standard',
      operations: ['text-to-video'],
      resolutions: ['480p', '720p', '1080p'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: true,
    },
  ],
  [
    'bytedance/seedance-2.5/image-to-video',
    {
      variant: 'standard',
      operations: ['image-to-video'],
      resolutions: ['480p', '720p', '1080p'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: true,
    },
  ],
  [
    'bytedance/seedance-2.5/reference-to-video',
    {
      variant: 'standard',
      operations: ['reference-to-video', 'video-edit', 'video-extend'],
      resolutions: ['480p', '720p', '1080p'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: true,
    },
  ],
  [
    'bytedance/seedance-2.5-flash/text-to-video',
    {
      variant: 'flash',
      operations: ['text-to-video'],
      resolutions: ['480p', '720p'],
      imageLimit: 10,
      videoLimit: 5,
      audioLimit: 5,
      totalLimit: 20,
      supportsDraft: false,
    },
  ],
  [
    'bytedance/seedance-2.5-flash/image-to-video',
    {
      variant: 'flash',
      operations: ['image-to-video'],
      resolutions: ['480p', '720p'],
      imageLimit: 10,
      videoLimit: 5,
      audioLimit: 5,
      totalLimit: 20,
      supportsDraft: false,
    },
  ],
  [
    'bytedance/seedance-2.5-flash/reference-to-video',
    {
      variant: 'flash',
      operations: ['reference-to-video', 'video-edit', 'video-extend'],
      resolutions: ['480p', '720p'],
      imageLimit: 10,
      videoLimit: 5,
      audioLimit: 5,
      totalLimit: 20,
      supportsDraft: false,
    },
  ],
]);
interface PikaTtsSpec {
  kind: 'minimax' | 'elevenlabs-v4' | 'elevenlabs-v2';
  fields: readonly (keyof GenerationArguments)[];
  maxPrompt: number;
  formats: readonly ('mp3' | 'wav')[];
}
const pikaTtsEndpoints = new Map<string, PikaTtsSpec>([
  [
    'minimax/minimax-speech-2.8-hd/text-to-speech',
    {
      kind: 'minimax',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 50_000,
      formats: ['mp3', 'wav'],
    },
  ],
  [
    'minimax/minimax-speech-2.8-turbo/text-to-speech',
    {
      kind: 'minimax',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 50_000,
      formats: ['mp3', 'wav'],
    },
  ],
  [
    'elevenlabs/eleven-v4/text-to-speech',
    {
      kind: 'elevenlabs-v4',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-v4-turbo/text-to-speech',
    {
      kind: 'elevenlabs-v4',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-multilingual-v2/text-to-speech',
    {
      kind: 'elevenlabs-v2',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-turbo-v2-5/text-to-speech',
    {
      kind: 'elevenlabs-v2',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 40_000,
      formats: ['mp3'],
    },
  ],
]);
const nanoBanana3Resolutions = new Set(['1K', '2K', '4K', '8K']);
const nanoBanana3Ratios = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
  '1:4',
  '4:1',
  '1:8',
  '8:1',
  'auto',
]);
const resolutions = new Set(['480p', '768p', '1080p', '2k', '4k']);
const happyWanResolutions = new Set(['480p', '720p', '1080p']);
const happyWanRatios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const ratios = new Set([
  'auto',
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
  '9:21',
]);

/** Pika API adapter for H3 Flex, Seedance 2.5, HappyWan, Nano Banana 3, and TTS routes. */
export function createPikaAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields: (keyof GenerationArguments)[] = [
    'prompt',
    'duration',
    'resolution',
    'aspectRatio',
    'references',
    'firstFrame',
    'lastFrame',
    'seed',
    'audio',
    'count',
    'outputFormat',
    'promptExpansion',
  ];
  function fieldsFor(context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] {
    const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
    const ttsSpec = pikaTtsEndpoints.get(upstream);
    if (ttsSpec) return [...ttsSpec.fields];
    if (isPikaImageEndpoint(upstream)) return [...pikaImageFields(upstream)];
    if (isPikaExtendedVideoEndpoint(upstream)) return [...pikaExtendedVideoFields(upstream)];
    const nb3Op = nanoBanana3Endpoints.get(upstream);
    if (nb3Op) {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'outputFormat',
        'thinkingLevel',
        'background',
        'count',
        ...(nb3Op === 'image-edit' ? ['references' as const] : []),
      ];
    }
    const kling45Op = kling45Endpoints.get(upstream);
    if (kling45Op) {
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'draft',
        'draftJobId',
        'watermark',
        'count',
        'outputFormat',
        ...(kling45Op === 'image-to-video' ? (['firstFrame', 'lastFrame'] as const) : []),
      ];
    }
    const seedanceSpec = seedance25Endpoints.get(upstream);
    if (seedanceSpec) {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'watermark',
        'bitrateMode',
        'seed',
        'count',
        'outputFormat',
        ...(seedanceSpec.supportsDraft ? ['draft' as const, 'draftJobId' as const] : []),
        ...(context.input.operation === 'video-edit' ? [] : ['duration' as const]),
        ...(context.input.operation === 'image-to-video'
          ? ['firstFrame' as const, 'lastFrame' as const]
          : []),
        ...(context.input.operation === 'reference-to-video' ? ['references' as const] : []),
        ...(context.input.operation === 'video-edit' || context.input.operation === 'video-extend'
          ? ['sourceVideo' as const, 'references' as const]
          : []),
      ];
    }
    const happyWanOp = happyWanEndpoints.get(upstream);
    if (happyWanOp) {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'watermark',
        'count',
        'outputFormat',
        ...(happyWanOp === 'video-edit' ? [] : ['duration' as const]),
        ...(happyWanOp === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
        ...(happyWanOp === 'reference-to-video' ? ['references' as const] : []),
        ...(happyWanOp === 'video-edit' || happyWanOp === 'video-extend'
          ? ['sourceVideo' as const, 'references' as const]
          : []),
      ];
    }
    const museVideo2Op = museVideo2Endpoints.get(upstream);
    if (!museVideo2Op) return fields;
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(museVideo2Op === 'image-to-video' ? ['firstFrame' as const] : []),
      ...(museVideo2Op === 'reference-to-video' ? ['references' as const] : []),
      ...(museVideo2Op === 'video-edit' || museVideo2Op === 'video-extend'
        ? ['sourceVideo' as const, 'references' as const]
        : []),
    ];
  }
  function preflight({ input, route, deployment }: Omit<AdapterContext, 'jobId'>): string | null {
    const upstream = resolveRouteUpstreamModelId(route, input.operation);
    const ttsSpec = pikaTtsEndpoints.get(upstream);
    if (ttsSpec) {
      if (deployment.providerId !== 'pika' || input.operation !== 'text-to-speech')
        return 'Unsupported Pika text-to-speech route or operation.';
      const issue = adapterInputIssue({ input, route, deployment }, ttsSpec.fields);
      if (issue) return issue;
      const args = input.input;
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'Pika text-to-speech requires non-empty text.';
      if (args.prompt.length > ttsSpec.maxPrompt)
        return `This Pika text-to-speech endpoint accepts at most ${ttsSpec.maxPrompt.toLocaleString('en-US')} characters.`;
      const format = args.outputFormat ?? 'mp3';
      if (!ttsSpec.formats.includes(format as 'mp3' | 'wav'))
        return ttsSpec.formats.length === 1
          ? `This Pika text-to-speech endpoint outputs ${ttsSpec.formats[0]!.toUpperCase()} only.`
          : 'This Pika text-to-speech endpoint supports MP3 or WAV output.';
      if (
        ttsSpec.kind === 'minimax' &&
        args.speed !== undefined &&
        (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
      )
        return 'Pika MiniMax Speech speed must be between 0.5 and 2.0.';
      if (ttsSpec.kind === 'elevenlabs-v2' && !elevenLabsVoiceId(args.voice))
        return `Pika does not have the voice ${args.voice} for this model. Use a name such as George, Sarah, Brian, Eldrin or Talia, or an ElevenLabs voice ID.`;
      return null;
    }
    const pikaImage = pikaImageInput({ input, route, deployment });
    if (pikaImage) return 'error' in pikaImage ? pikaImage.error : null;
    const pikaExtVideo = pikaExtendedVideoInput({ input, route, deployment });
    if (pikaExtVideo) return 'error' in pikaExtVideo ? pikaExtVideo.error : null;
    const nb3Op = nanoBanana3Endpoints.get(upstream);
    if (nb3Op) {
      if (deployment.providerId !== 'pika' || nb3Op !== input.operation)
        return 'Unsupported Pika Nano Banana 3 route or operation.';
      const args = input.input;
      const issue =
        adapterInputIssue({ input, route, deployment }, fieldsFor({ input, route, deployment })) ??
        referenceTypeIssue(input, ['image']);
      if (issue) return issue;
      if (!(args.prompt ?? '').trim()) return 'Pika Nano Banana 3 requires a prompt.';
      if ((args.prompt ?? '').length > 50_000)
        return 'Pika Nano Banana 3 prompt exceeds 50,000 characters; it will not be truncated.';
      if (!nanoBanana3Resolutions.has((args.resolution ?? '1K').toUpperCase()))
        return 'Pika Nano Banana 3 supports 1K, 2K, 4K, and 8K resolution.';
      if (args.count !== undefined && args.count !== 1)
        return 'Pika Nano Banana 3 returns one image per job.';
      if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat))
        return 'Pika Nano Banana 3 supports PNG and JPEG output only.';
      if (args.background === 'transparent' && args.outputFormat === 'jpeg')
        return 'Pika Nano Banana 3 transparent background requires PNG output.';
      if (
        args.thinkingLevel !== undefined &&
        !['minimal', 'medium', 'high'].includes(args.thinkingLevel)
      )
        return 'Pika Nano Banana 3 supports minimal, medium, or high thinkingLevel.';
      const imageRefs = referenceUrls(input, 'image');
      if (input.operation === 'text-to-image') {
        if (imageRefs.length) return 'Text-to-image does not accept reference images.';
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
      } else if (imageRefs.length < 1 || imageRefs.length > 14) {
        return 'Pika Nano Banana 3 image editing requires 1–14 image references.';
      }
      if (
        args.aspectRatio &&
        !(input.operation === 'image-edit' && args.aspectRatio === 'source') &&
        !nanoBanana3Ratios.has(args.aspectRatio)
      )
        return 'Unsupported Pika Nano Banana 3 aspect ratio.';
      return null;
    }
    const kling45Op = kling45Endpoints.get(upstream);
    if (kling45Op) {
      if (deployment.providerId !== 'pika' || kling45Op !== input.operation)
        return 'Unsupported Pika Kling 4.5 Preview route or operation.';
      if (input.previousJobId)
        return 'Pika Kling 4.5 Preview uses draftJobId rather than previousJobId.';
      const args = input.input;
      const issue = adapterInputIssue(
        { input, route, deployment },
        fieldsFor({ input, route, deployment }),
      );
      if (issue) return issue;
      if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Pika returns MP4.';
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
            return `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and watermark.`;
          }
        }
        return null;
      }
      const res = (args.resolution ?? '1080p').toLowerCase();
      if (res !== '480p' && res !== '1080p')
        return 'Pika Kling 4.5 Preview supports 480p and 1080p resolution.';
      if (args.draft && res !== '480p')
        return 'Kling 4.5 Preview draft mode requires 480p resolution.';
      if (args.audio === false)
        return 'Pika Kling 4.5 Preview native audio is always on and cannot be disabled.';
      if (
        !Number.isInteger(args.duration) ||
        numericDuration(input) < 3 ||
        numericDuration(input) > 45
      ) {
        return 'Pika Kling 4.5 Preview requires an integer duration from 3 through 45 seconds.';
      }
      if (args.prompt && kling45PromptExceedsLimit(args.prompt))
        return 'Kling 4.5 Preview prompts must satisfy English/52,000 + non-English/22,000 <= 1.';
      if (input.operation === 'text-to-video') {
        if (!(args.prompt ?? '').trim())
          return 'Pika Kling 4.5 Preview text-to-video requires a prompt.';
        if (args.aspectRatio && !seedance25Ratios.has(args.aspectRatio))
          return 'Pika Kling 4.5 Preview text-to-video requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16).';
        return null;
      }
      if (!args.firstFrame && !args.lastFrame)
        return 'Pika Kling 4.5 Preview image-to-video requires firstFrame, lastFrame, or both.';
      if (args.aspectRatio && args.aspectRatio !== 'source')
        return 'Pika Kling 4.5 Preview image-to-video preserves source aspect ratio.';
      return null;
    }
    const seedanceSpec = seedance25Endpoints.get(upstream);
    if (seedanceSpec) {
      if (deployment.providerId !== 'pika' || !seedanceSpec.operations.includes(input.operation))
        return 'Unsupported Pika Seedance 2.5 route or operation.';
      if (input.previousJobId)
        return 'Pika Seedance 2.5 requires an explicit sourceVideo asset rather than previousJobId.';
      const args = input.input;
      const issue = adapterInputIssue(
        { input, route, deployment },
        fieldsFor({ input, route, deployment }),
      );
      if (issue) return issue;
      if (args.draftJobId) {
        if (!seedanceSpec.supportsDraft)
          return 'Draft finalization is only supported on Seedance 2.5.';
        if (args.draft) return 'Cannot combine draft and draftJobId.';
        if (args.resolution !== undefined && args.resolution.toLowerCase() !== '1080p')
          return 'Draft finalization outputs 1080p only.';
        if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
        if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
          return 'Pika returns MP4.';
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
            return `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and watermark.`;
          }
        }
        return null;
      }
      const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (refIssue) return refIssue;
      if (!(args.prompt ?? '').trim()) return 'Pika Seedance 2.5 requires a prompt.';
      if ((args.prompt ?? '').length > 30_000)
        return 'Pika Seedance 2.5 prompt exceeds 30,000 characters; it will not be truncated.';
      const res = (args.resolution ?? '720p').toLowerCase();
      if (!seedanceSpec.resolutions.includes(res))
        return seedanceSpec.variant === '2.6'
          ? 'Pika Seedance 2.6 supports 720p, 1080p, and 4K resolution.'
          : seedanceSpec.variant === 'flash'
            ? 'Pika Seedance 2.5 Flash supports 480p and 720p resolution.'
            : 'Pika Seedance 2.5 supports 480p, 720p, and 1080p resolution.';
      if (args.draft) {
        if (!seedanceSpec.supportsDraft) return 'Draft mode is only supported on Seedance 2.5.';
        if (res !== '480p' || args.audio === true)
          return 'Qualified draft generation requires 480p and cannot promise native audio.';
      }
      if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Pika returns MP4.';
      if (
        args.bitrateMode !== undefined &&
        args.bitrateMode !== 'standard' &&
        args.bitrateMode !== 'high'
      )
        return 'Pika Seedance 2.5 bitrateMode supports standard or high.';
      if (
        args.seed !== undefined &&
        (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 2_147_483_647)
      )
        return 'Pika Seedance 2.5 seed must be an integer from 0 through 2,147,483,647.';
      if (input.operation === 'video-extend') {
        if (
          args.duration === 'auto' ||
          (args.duration !== undefined &&
            (!Number.isInteger(numericDuration(input)) ||
              numericDuration(input) < 4 ||
              numericDuration(input) > 30))
        )
          return 'Pika Seedance 2.5 video-extend requires an integer duration from 4 through 30 seconds.';
      } else if (
        input.operation !== 'video-edit' &&
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 4 ||
          numericDuration(input) > 30)
      )
        return 'Pika Seedance 2.5 duration must be an integer from 4 through 30 seconds or auto.';
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      if (imageRefs.length > seedanceSpec.imageLimit)
        return `Pika Seedance 2.5 supports at most ${seedanceSpec.imageLimit} reference images.`;
      if (audioRefs.length > seedanceSpec.audioLimit)
        return `Pika Seedance 2.5 supports at most ${seedanceSpec.audioLimit} reference audio clips.`;
      if (input.operation === 'text-to-video') {
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'auto' &&
          !seedance25Ratios.has(args.aspectRatio)
        )
          return 'Unsupported Pika Seedance 2.5 aspect ratio.';
        return null;
      }
      if (input.operation === 'image-to-video') {
        if (!args.firstFrame) return 'Pika Seedance 2.5 image-to-video requires firstFrame.';
        if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
          return 'Pika Seedance 2.5 image-to-video preserves source aspect ratio.';
        return null;
      }
      if (input.operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Pika Seedance 2.5 reference-to-video requires at least one reference asset.';
        if (videoRefs.length > seedanceSpec.videoLimit)
          return `Pika Seedance 2.5 supports at most ${seedanceSpec.videoLimit} reference videos.`;
        if (args.references.length > seedanceSpec.totalLimit)
          return `Pika Seedance 2.5 supports at most ${seedanceSpec.totalLimit} combined reference assets.`;
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !seedance25Ratios.has(args.aspectRatio)
        )
          return 'Unsupported Pika Seedance 2.5 aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Pika Seedance 2.5 ${input.operation} requires sourceVideo.`;
      if (videoRefs.length + 1 > seedanceSpec.videoLimit)
        return `Pika Seedance 2.5 ${input.operation} supports at most ${seedanceSpec.videoLimit - 1} additional reference videos.`;
      if ((args.references?.length ?? 0) + 1 > seedanceSpec.totalLimit)
        return `Pika Seedance 2.5 supports at most ${seedanceSpec.totalLimit} combined media assets.`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'Pika Seedance 2.5 video-edit and video-extend preserve source aspect ratio.';
      return null;
    }
    const happyWanOp = happyWanEndpoints.get(upstream);
    if (happyWanOp) {
      if (deployment.providerId !== 'pika' || happyWanOp !== input.operation)
        return 'Unsupported Pika HappyWan route or operation.';
      if (input.previousJobId)
        return 'Pika HappyWan requires an explicit sourceVideo asset rather than previousJobId.';
      const args = input.input;
      const issue =
        adapterInputIssue({ input, route, deployment }, fieldsFor({ input, route, deployment })) ??
        referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (issue) return issue;
      if (!(args.prompt ?? '').trim()) return 'Pika HappyWan requires a prompt.';
      if ((args.prompt ?? '').length > 20_000)
        return 'Pika HappyWan prompt exceeds 20,000 characters; it will not be truncated.';
      if (!happyWanResolutions.has((args.resolution ?? '').toLowerCase()))
        return 'Pika HappyWan supports 480p, 720p, and 1080p resolution.';
      if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Pika returns MP4.';
      if (
        input.operation !== 'video-edit' &&
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 2 ||
          numericDuration(input) > 45)
      )
        return 'Pika HappyWan duration must be an integer from 2 through 45 seconds or auto.';
      if (referenceUrls(input, 'image').length > 50)
        return 'Pika HappyWan supports at most 50 reference images.';
      if (referenceUrls(input, 'audio').length > 10)
        return 'Pika HappyWan supports at most 10 reference audio clips.';
      if (input.operation === 'text-to-video') {
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (input.operation === 'image-to-video') {
        if (!(args.firstFrame || args.lastFrame))
          return 'Pika HappyWan image-to-video requires firstFrame, lastFrame, or both.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (input.operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Pika HappyWan reference-to-video requires at least one reference asset.';
        if (referenceUrls(input, 'video').length > 10)
          return 'Pika HappyWan supports at most 10 reference videos.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Pika HappyWan ${input.operation} requires sourceVideo.`;
      if (referenceUrls(input, 'video').length > 9)
        return `Pika HappyWan ${input.operation} supports at most 9 additional reference videos.`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'Pika HappyWan video-edit and video-extend preserve source aspect ratio.';
      return null;
    }
    const museVideo2Op = museVideo2Endpoints.get(upstream);
    if (museVideo2Op) {
      if (deployment.providerId !== 'pika' || museVideo2Op !== input.operation)
        return 'Unsupported Pika Muse Video 2 route or operation.';
      if (input.previousJobId)
        return 'Pika Muse Video 2 requires an explicit sourceVideo asset rather than previousJobId.';
      const args = input.input;
      const issue = adapterInputIssue(
        { input, route, deployment },
        fieldsFor({ input, route, deployment }),
      );
      if (issue) return issue;
      if (!(args.prompt ?? '').trim()) return 'Pika Muse Video 2 requires a prompt.';
      if ((args.prompt ?? '').length > 32_000)
        return 'Pika Muse Video 2 prompt exceeds 32,000 characters; it will not be truncated.';
      if ((args.resolution ?? '720p').toLowerCase() !== '720p')
        return 'Pika Muse Video 2 supports 720p output resolution only.';
      const duration = numericDuration(input);
      if (!Number.isInteger(duration) || duration < 4 || duration > 30)
        return 'Pika Muse Video 2 duration must be an integer from 4 through 30 seconds.';
      if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Pika returns MP4.';
      if (args.audio === false)
        return 'Pika Muse Video 2 generates always-on native audio and does not support disabling audio.';
      if (args.aspectRatio && !museVideo2Ratios.has(args.aspectRatio))
        return 'Pika Muse Video 2 requires an explicit aspectRatio (16:9, 9:16, 4:3, 3:4, 1:1, or 21:9).';

      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      const first = frameUrl(input, 'first');
      const source = sourceVideoUrl(input);
      const allMediaUrls = [
        ...(first ? [first] : []),
        ...(source ? [source] : []),
        ...imageRefs,
        ...videoRefs,
        ...audioRefs,
      ];
      if (allMediaUrls.some((url) => !isPublicHttpsAssetUrl(url)))
        return 'Pika Muse Video 2 media inputs must use public HTTPS URLs without embedded credentials.';

      if (input.operation === 'text-to-video') return null;
      if (input.operation === 'image-to-video') {
        if (!first) return 'Pika Muse Video 2 image-to-video requires firstFrame.';
        return null;
      }
      if (
        args.references?.length &&
        referenceTypeIssue(
          input,
          input.operation === 'video-edit' ? ['image', 'video', 'audio'] : ['image', 'audio'],
        )
      )
        return input.operation === 'video-edit'
          ? 'Pika Muse Video 2 video-to-video supports image, video, and audio references only.'
          : 'Pika Muse Video 2 reference-to-video and video-extension accept image and audio references only.';
      if (imageRefs.length > 20) return 'Pika Muse Video 2 supports at most 20 reference images.';
      if (audioRefs.length > 5)
        return 'Pika Muse Video 2 supports at most 5 reference audio clips.';
      if (input.operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Pika Muse Video 2 reference-to-video requires at least one image or audio reference.';
        return null;
      }
      if (!source) return `Pika Muse Video 2 ${input.operation} requires sourceVideo.`;
      if (input.operation === 'video-edit' && videoRefs.length > 4)
        return 'Pika Muse Video 2 video-to-video supports at most 4 additional reference videos (5 total including sourceVideo).';
      return null;
    }
    if (deployment.providerId !== 'pika' || endpoints.get(upstream) !== input.operation)
      return 'Unsupported Pika H3 Flex route or operation.';
    if (!resolutions.has((input.input.resolution ?? '').toLowerCase()))
      return 'Unsupported H3 Flex resolution.';
    if (
      !Number.isInteger(input.input.duration) ||
      numericDuration(input) < 5 ||
      numericDuration(input) > 15
    )
      return 'Pika H3 Flex requires an integer duration from 5 through 15 seconds.';
    if (
      input.input.aspectRatio &&
      input.input.aspectRatio !== 'source' &&
      !ratios.has(input.input.aspectRatio)
    )
      return 'Unsupported H3 Flex aspect ratio.';
    if (
      input.routing?.fidelity === 'native' &&
      !['480p', '768p'].includes((input.input.resolution ?? '').toLowerCase())
    )
      return 'H3 Flex resolutions above 768p use an upscaler and do not satisfy native fidelity.';
    const args = input.input,
      issue = adapterInputIssue({ input, route, deployment }, fields);
    if (issue) return issue;
    if (args.audio === false) return 'Pika H3 Flex native audio cannot be disabled.';
    if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') return 'Pika returns MP4.';
    if (
      args.promptExpansion !== undefined &&
      args.promptExpansion !== false &&
      args.promptExpansion !== 'disabled' &&
      args.promptExpansion !== 'none'
    )
      return 'Additional Pika rewrite billing is not implemented; choose disabled.';
    const typeIssue = referenceTypeIssue(input);
    if (typeIssue) return typeIssue;
    const references = referenceUrls(input);
    if (
      input.operation === 'text-to-video' &&
      (references.length || args.firstFrame || args.lastFrame)
    )
      return 'Text-to-video does not accept media.';
    if (
      input.operation === 'image-to-video' &&
      (!(args.firstFrame || args.lastFrame) || references.length)
    )
      return 'Pika frame generation needs firstFrame or lastFrame without references.';
    if (
      input.operation === 'reference-to-video' &&
      (references.length < 1 || references.length > 9 || args.firstFrame || args.lastFrame)
    )
      return 'This Pika reference integration requires1–9 images without strict frames.';
    if (args.aspectRatio === 'source' && !(args.firstFrame || args.lastFrame))
      return 'Source ratio requires a frame image.';
    return null;
  }
  function auth() {
    if (!env.PIKA_API_KEY) throw credentialsRejected('Configure PIKA_API_KEY for Pika.');
    return { 'X-API-Key': env.PIKA_API_KEY };
  }
  return {
    id: 'pika',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-speech',
    ],
    preflight,
    inputFields: fieldsFor,
    isConfigured: (route, deployment) =>
      route.adapter === 'pika' &&
      deployment.providerId === 'pika' &&
      routeUpstreamModelIds(route).some(
        (upstream) =>
          endpoints.has(upstream) ||
          kling45Endpoints.has(upstream) ||
          museVideo2Endpoints.has(upstream) ||
          seedance25Endpoints.has(upstream) ||
          happyWanEndpoints.has(upstream) ||
          nanoBanana3Endpoints.has(upstream) ||
          pikaTtsEndpoints.has(upstream) ||
          isPikaImageEndpoint(upstream) ||
          isPikaExtendedVideoEndpoint(upstream),
      ) &&
      Boolean(env.PIKA_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const { input, route } = context;
      const upstream = resolveRouteUpstreamModelId(route, input.operation);
      const args = input.input;
      let endpointPath = upstream;
      let payload: Record<string, unknown>;
      const ttsSpec = pikaTtsEndpoints.get(upstream);
      const kling45Op = kling45Endpoints.get(upstream);
      const seedanceSpec = seedance25Endpoints.get(upstream);
      const pikaImage = pikaImageInput(context);
      const pikaExtVideo = pikaExtendedVideoInput(context);
      if (ttsSpec) {
        if (ttsSpec.kind === 'minimax') {
          payload = {
            text: args.prompt,
            voice_id: args.voice ?? 'Wise_Woman',
            format: args.outputFormat ?? 'mp3',
            ...(args.speed !== undefined ? { speed: args.speed } : {}),
          };
        } else if (ttsSpec.kind === 'elevenlabs-v4') {
          payload = {
            text: args.prompt,
            voice: args.voice?.toLowerCase() ?? 'darian',
          };
        } else if (museVideo2Endpoints.has(upstream)) {
          const imageRefs = referenceUrls(input, 'image');
          const videoRefs = referenceUrls(input, 'video');
          const audioRefs = referenceUrls(input, 'audio');
          payload = {
            prompt: args.prompt,
            duration: numericDuration(input),
            resolution: '720p',
            aspect_ratio: args.aspectRatio ?? '16:9',
            ...(input.operation === 'image-to-video'
              ? { image_url: frameUrl(input, 'first') }
              : {}),
            ...(input.operation === 'video-edit'
              ? { video_urls: [sourceVideoUrl(input), ...videoRefs] }
              : {}),
            ...(input.operation === 'video-extend' ? { video_url: sourceVideoUrl(input) } : {}),
            ...(input.operation === 'reference-to-video' ||
            input.operation === 'video-edit' ||
            input.operation === 'video-extend'
              ? {
                  ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                  ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
                }
              : {}),
          };
        } else {
          payload = {
            text: args.prompt,
            voice_id: elevenLabsVoiceId(args.voice),
          };
        }
      } else if (pikaImage && 'body' in pikaImage) {
        payload = pikaImage.body;
      } else if (pikaExtVideo && 'body' in pikaExtVideo) {
        payload = pikaExtVideo.body;
      } else if (nanoBanana3Endpoints.has(upstream)) {
        payload = {
          prompt: args.prompt,
          num_images: 1,
          aspect_ratio:
            args.aspectRatio === 'source'
              ? 'auto'
              : (args.aspectRatio ?? (input.operation === 'image-edit' ? 'auto' : '1:1')),
          output_format: args.outputFormat ?? 'png',
          resolution: (args.resolution ?? '1K').toUpperCase(),
          thinking_level: args.thinkingLevel ?? 'medium',
          background: args.background ?? 'auto',
          ...(input.operation === 'image-edit'
            ? { image_urls: referenceUrls(input, 'image') }
            : {}),
        };
      } else if (kling45Op && args.draftJobId) {
        if (!context.previousUpstreamId) {
          throw preflightRejected(
            'Draft finalization requires an owned completed draft job with a provider draft ID.',
          );
        }
        endpointPath = 'kling/kling-4.5-preview/draft-to-video';
        payload = {
          draft_job_id: context.previousUpstreamId,
          watermark: args.watermark ?? false,
        };
      } else if (kling45Op) {
        const res = (args.resolution ?? '1080p').toLowerCase();
        payload =
          kling45Op === 'text-to-video'
            ? {
                prompt: args.prompt,
                resolution: res,
                aspect_ratio: args.aspectRatio ?? '16:9',
                duration: numericDuration(input),
                watermark: args.watermark ?? false,
              }
            : {
                ...(args.firstFrame ? { image_url: frameUrl(input, 'first') } : {}),
                ...(args.lastFrame ? { last_frame_url: frameUrl(input, 'last') } : {}),
                ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
                resolution: res,
                duration: numericDuration(input),
                watermark: args.watermark ?? false,
              };
      } else if (seedanceSpec && args.draftJobId) {
        if (!context.previousUpstreamId)
          throw preflightRejected(
            'Draft finalization requires an owned completed draft job with a provider draft ID.',
          );
        endpointPath = 'bytedance/seedance-2.5/draft-to-video';
        payload = {
          draft_job_id: context.previousUpstreamId,
          resolution: '1080p',
          watermark: args.watermark ?? false,
          ...(args.outputFormat ? { output_format: args.outputFormat } : {}),
        };
      } else if (seedanceSpec) {
        const imageRefs = referenceUrls(input, 'image');
        const videoRefs = referenceUrls(input, 'video');
        const audioRefs = referenceUrls(input, 'audio');
        const ratio =
          input.operation === 'image-to-video' ||
          input.operation === 'video-edit' ||
          input.operation === 'video-extend' ||
          !args.aspectRatio ||
          args.aspectRatio === 'source' ||
          args.aspectRatio === 'auto'
            ? 'adaptive'
            : args.aspectRatio;
        payload = {
          prompt: args.prompt,
          duration:
            input.operation === 'video-edit'
              ? 'auto'
              : input.operation === 'video-extend'
                ? numericDuration(input)
                : (args.duration ?? 5),
          resolution: (args.resolution ?? '720p').toLowerCase(),
          generate_audio: args.audio ?? !args.draft,
          watermark: args.watermark ?? false,
          ratio,
          ...(args.outputFormat ? { output_format: args.outputFormat } : {}),
          ...(args.bitrateMode ? { bitrate_mode: args.bitrateMode } : {}),
          ...(args.seed !== undefined ? { seed: args.seed } : {}),
          ...(seedanceSpec.supportsDraft && args.draft !== undefined ? { draft: args.draft } : {}),
          ...(input.operation === 'image-to-video'
            ? {
                image_url: frameUrl(input, 'first'),
                ...(args.lastFrame ? { end_image_url: frameUrl(input, 'last') } : {}),
              }
            : {}),
          ...(input.operation === 'reference-to-video'
            ? {
                omni_reference_task_type: 'reference',
                ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                ...(videoRefs.length ? { video_urls: videoRefs } : {}),
                ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
              }
            : {}),
          ...(input.operation === 'video-edit' || input.operation === 'video-extend'
            ? {
                omni_reference_task_type: input.operation === 'video-edit' ? 'edit' : 'extend',
                video_urls: [sourceVideoUrl(input), ...videoRefs],
                ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else if (happyWanEndpoints.has(upstream)) {
        const imageRefs = referenceUrls(input, 'image');
        const videoRefs = referenceUrls(input, 'video');
        const audioRefs = referenceUrls(input, 'audio');
        const ratio =
          !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
            ? 'adaptive'
            : args.aspectRatio;
        payload = {
          prompt: args.prompt,
          resolution: (args.resolution ?? '').toLowerCase(),
          audio: args.audio ?? true,
          watermark: args.watermark ?? false,
          ...(input.operation !== 'video-edit' && input.operation !== 'video-extend'
            ? { ratio }
            : {}),
          ...(input.operation !== 'video-edit'
            ? { duration: args.duration ?? (input.operation === 'video-extend' ? 'auto' : 5) }
            : {}),
          ...(input.operation === 'image-to-video'
            ? {
                ...(args.firstFrame ? { first_frame_url: frameUrl(input, 'first') } : {}),
                ...(args.lastFrame ? { last_frame_url: frameUrl(input, 'last') } : {}),
              }
            : {}),
          ...(input.operation === 'video-edit' || input.operation === 'video-extend'
            ? { video_url: sourceVideoUrl(input) }
            : {}),
          ...(input.operation === 'reference-to-video' ||
          input.operation === 'video-edit' ||
          input.operation === 'video-extend'
            ? {
                ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
                ...(videoRefs.length ? { reference_video_urls: videoRefs } : {}),
                ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else if (museVideo2Endpoints.has(upstream)) {
        const imageRefs = referenceUrls(input, 'image');
        const videoRefs = referenceUrls(input, 'video');
        const audioRefs = referenceUrls(input, 'audio');
        payload = {
          prompt: args.prompt,
          duration: numericDuration(input),
          resolution: '720p',
          aspect_ratio: args.aspectRatio ?? '16:9',
          ...(input.operation === 'image-to-video' ? { image_url: frameUrl(input, 'first') } : {}),
          ...(input.operation === 'video-edit'
            ? { video_urls: [sourceVideoUrl(input), ...videoRefs] }
            : {}),
          ...(input.operation === 'video-extend' ? { video_url: sourceVideoUrl(input) } : {}),
          ...(input.operation === 'reference-to-video' ||
          input.operation === 'video-edit' ||
          input.operation === 'video-extend'
            ? {
                ...(imageRefs.length ? { image_urls: imageRefs } : {}),
                ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else {
        payload = {
          prompt: args.prompt,
          ...(args.seed === undefined ? {} : { seed: args.seed }),
          ...(args.firstFrame ? { image: frameUrl(input, 'first') } : {}),
          ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
          duration: args.duration,
          resolution: (args.resolution ?? '').toLowerCase(),
          aspect_ratio: args.aspectRatio === 'source' ? 'auto' : (args.aspectRatio ?? '16:9'),
          rewrite: false,
          output_mode: 'video',
          ...(input.operation === 'reference-to-video'
            ? { references: referenceUrls(input).map((url) => ({ type: 'image', url })) }
            : {}),
        };
      }
      const body = await submitProviderJson(
        request,
        'Pika',
        `https://api.dev.pika.art/v1/media/${endpointPath}`,
        { ...auth(), 'Idempotency-Key': context.jobId },
        payload,
      );
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'Pika',
        `https://api.dev.pika.art/v1/media/jobs/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'queued' || body.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      const billing = providerObject(body.billing);
      const releasedZero =
        (billing.state === 'released' ||
          billing.state === 'void' ||
          billing.state === 'unbilled' ||
          billing.state === 'refunded') &&
        (billing.charge_micro_usd === 0 ||
          billing.charge_micro_usd === undefined ||
          billing.charge_micro_usd === null);
      const charge =
        billing.state === 'settled' &&
        typeof billing.charge_micro_usd === 'number' &&
        Number.isSafeInteger(billing.charge_micro_usd) &&
        billing.charge_micro_usd >= 0
          ? billing.charge_micro_usd
          : releasedZero
            ? 0
            : null;
      const retry = charge === null ? { retryAfterMs: 30_000 } : {};
      const settleCost = (succeeded: boolean) => {
        const cost = customerTariffFloorMicros(context.route, context.input, charge, { succeeded });
        const costEvidence: AdapterCostEvidence | undefined =
          context.costEvidenceScope && cost.billedCostMicros !== null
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
                  reference: `pika-billing:${
                    /^[^\s\u0000-\u001f]{1,180}$/.test(context.upstreamId)
                      ? context.upstreamId
                      : context.costEvidenceScope.attemptId
                  }`,
                  basis: 'provider-billed-usd',
                  currency: 'USD',
                  amountMicros: cost.billedCostMicros,
                },
              }
            : undefined;
        return {
          billedCostMicros: cost.billedCostMicros,
          ...(cost.supplierCostMicros !== null && cost.supplierCostMicros !== cost.billedCostMicros
            ? { supplierCostMicros: cost.supplierCostMicros }
            : {}),
          ...(costEvidence ? { costEvidence } : {}),
        };
      };
      if (body.status === 'expired')
        return {
          status: 'unknown',
          error: 'Pika task expired; billing requires reconciliation.',
        };
      if (body.status === 'cancelled') {
        const settled = settleCost(false);
        return {
          status: 'cancelled',
          error: 'Pika cancelled this job. The final provider charge is tracked separately.',
          ...settled,
          ...(settled.billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
          ...retry,
        };
      }
      if (body.status === 'failed') {
        const classified = classifyProviderErrorBody(body);
        const settled = settleCost(false);
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          ...settled,
          ...(settled.billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
          ...retry,
        };
      }
      if (body.status !== 'completed') {
        throw new Error('Pika returned an unrecognized task status.');
      }
      const output = providerObject(body.output);
      const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
      if (pikaTtsEndpoints.has(upstream)) {
        const audio = providerObject(output.audio);
        if (typeof audio.url !== 'string' || !isPublicHttpsAssetUrl(audio.url)) {
          const structuredError = providerFailureError('technical', 'internal_error');
          return {
            status: 'failed',
            failureCategory: 'technical',
            structuredError,
            error: structuredError.message,
            ...settleCost(false),
            ...retry,
          };
        }
        const expectedType =
          (context.input.input.outputFormat ?? 'mp3') === 'wav' ? 'audio/wav' : 'audio/mpeg';
        if (typeof audio.content_type === 'string') {
          const normalized = audio.content_type.toLowerCase().split(';')[0]?.trim();
          const canonical =
            normalized === 'audio/mp3'
              ? 'audio/mpeg'
              : normalized === 'audio/x-wav' || normalized === 'audio/wave'
                ? 'audio/wav'
                : normalized;
          if (canonical !== expectedType) {
            const structuredError = providerFailureError('technical', 'internal_error');
            return {
              status: 'failed',
              failureCategory: 'technical',
              structuredError,
              error: structuredError.message,
              ...settleCost(false),
              ...retry,
            };
          }
        }
        return {
          status: 'succeeded',
          ...settleCost(true),
          ...retry,
          outputs: [{ url: audio.url, mediaType: expectedType, fidelity: 'unverified' }],
        };
      }
      if (nanoBanana3Endpoints.has(upstream) || isPikaImageEndpoint(upstream)) {
        const expectedCount = context.input.input.count ?? 1;
        const images = Array.isArray(output.images) ? output.images.map(providerObject) : [];
        if (
          images.length !== expectedCount ||
          images.some((img) => typeof img.url !== 'string' || !isPublicHttpsAssetUrl(img.url))
        ) {
          const structuredError = providerFailureError('technical', 'internal_error');
          return {
            status: 'failed',
            failureCategory: 'technical',
            structuredError,
            error: structuredError.message,
            ...settleCost(false),
            ...retry,
          };
        }
        const requestedFormat = context.input.input.outputFormat;
        const expectedType =
          requestedFormat === 'jpeg'
            ? 'image/jpeg'
            : requestedFormat === 'webp'
              ? 'image/webp'
              : requestedFormat === 'png'
                ? 'image/png'
                : null;
        const outputs: Array<{ url: string; mediaType: string; fidelity: 'unverified' }> = [];
        for (const img of images) {
          let mediaType = expectedType ?? 'image/png';
          if (typeof img.content_type === 'string') {
            const normalized = img.content_type.toLowerCase().split(';')[0]?.trim();
            const canonical = normalized === 'image/jpg' ? 'image/jpeg' : normalized;
            if (expectedType) {
              if (canonical !== expectedType) {
                const structuredError = providerFailureError('technical', 'internal_error');
                return {
                  status: 'failed',
                  failureCategory: 'technical',
                  structuredError,
                  error: structuredError.message,
                  ...settleCost(false),
                  ...retry,
                };
              }
            } else if (
              canonical === 'image/png' ||
              canonical === 'image/jpeg' ||
              canonical === 'image/webp'
            ) {
              mediaType = canonical;
            }
          }
          outputs.push({ url: String(img.url), mediaType, fidelity: 'unverified' });
        }
        return {
          status: 'succeeded',
          ...settleCost(true),
          ...retry,
          outputs,
        };
      }
      const video = providerObject(output.video);
      if (typeof video.url !== 'string' || !isPublicHttpsAssetUrl(video.url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          ...settleCost(false),
          ...retry,
        };
      }
      const seedanceSpec = seedance25Endpoints.get(upstream);
      const isKling45Draft =
        kling45Endpoints.has(upstream) &&
        !context.input.input.draftJobId &&
        (context.input.input.draft === true ||
          context.input.input.resolution?.toLowerCase() === '480p');
      const providerDraftId =
        (seedanceSpec?.supportsDraft && context.input.input.draft === true) || isKling45Draft
          ? context.upstreamId
          : undefined;
      return {
        status: 'succeeded',
        ...settleCost(true),
        ...retry,
        ...(providerDraftId ? { providerDraftId } : {}),
        outputs: [{ url: video.url, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
