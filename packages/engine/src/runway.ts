import { billableCharacterCount } from '@media-router/catalog';
import type { GenerationArguments } from '@media-router/contracts';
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
  type ProviderAdapter,
} from './adapters.js';
import { pollProviderJson, submitProviderJson } from './provider-http.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import { isRunwayImageModel, runwayImageFields, runwayImageInput } from './runway-images.js';
import {
  isRunwayExtendedVideoModel,
  runwayExtendedVideoFields,
  runwayExtendedVideoInput,
  seedanceFrameRatio,
} from './runway-videos.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyOrMalformedArray,
  preflightRejected,
} from './failure-classification.js';
import { isRunway3dModel, runway3dFields, runway3dInput } from './runway-3d.js';

const ratios: Record<string, Record<string, string>> = {
  '720p': {
    '16:9': '1280:720',
    '9:16': '720:1280',
    '1:1': '940:940',
    '21:9': '1460:624',
    auto: 'auto_720p',
  },
  '1080p': {
    '16:9': '1920:1080',
    '9:16': '1080:1920',
    '1:1': '1440:1440',
    '21:9': '2200:940',
    auto: 'auto_1080p',
  },
};

const RUNWAY_SEEDANCE25_RATIOS: Record<string, Record<string, string>> = {
  '480p': {
    '21:9': '992:432',
    '16:9': '854:480',
    '4:3': '752:560',
    '1:1': '640:640',
    '3:4': '560:752',
    '9:16': '480:854',
  },
  '720p': {
    '21:9': '1470:630',
    '16:9': '1280:720',
    '4:3': '1112:834',
    '1:1': '960:960',
    '3:4': '834:1112',
    '9:16': '720:1280',
  },
  '1080p': {
    '21:9': '2206:946',
    '16:9': '1920:1080',
    '4:3': '1664:1248',
    '1:1': '1440:1440',
    '3:4': '1248:1664',
    '9:16': '1080:1920',
  },
  '4k': {
    '21:9': '3840:1646',
    '16:9': '3840:2160',
    '4:3': '3840:2880',
    '1:1': '3840:3840',
    '3:4': '2880:3840',
    '9:16': '2160:3840',
  },
};

const RUNWAY_KLING45_MODEL = 'kling_4_5';
function kling45PromptExceedsLimit(prompt: string): boolean {
  let asciiCount = 0;
  let nonAsciiCount = 0;
  for (const ch of prompt) {
    if (ch.codePointAt(0)! <= 0x7f) asciiCount += 1;
    else nonAsciiCount += 1;
  }
  return asciiCount / 52_000 + nonAsciiCount / 22_000 > 1;
}

interface RunwaySeedance25Spec {
  resolutions: readonly string[];
  imageLimit: number;
  videoLimit: number;
  audioLimit: number;
  totalLimit: number;
  supportsDraft: boolean;
}

const RUNWAY_SEEDANCE25_MODELS = new Map<string, RunwaySeedance25Spec>([
  [
    'seedance2_6',
    {
      resolutions: ['720p', '1080p', '4k'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: false,
    },
  ],
  [
    'seedance2_5',
    {
      resolutions: ['480p', '720p', '1080p'],
      imageLimit: 30,
      videoLimit: 10,
      audioLimit: 10,
      totalLimit: 50,
      supportsDraft: true,
    },
  ],
  [
    'seedance2_5_flash',
    {
      resolutions: ['480p', '720p'],
      imageLimit: 10,
      videoLimit: 5,
      audioLimit: 5,
      totalLimit: 20,
      supportsDraft: false,
    },
  ],
]);

const RUNWAY_TTS_MODELS = new Map<string, { maxPrompt: number }>([
  ['eleven_v4', { maxPrompt: 2_500 }],
  ['eleven_v4_turbo', { maxPrompt: 2_500 }],
  ['eleven_v3', { maxPrompt: 5_000 }],
  ['eleven_multilingual_v2', { maxPrompt: 1_000 }],
]);

const RUNWAY_PRESET_VOICES = new Set([
  'Maya',
  'Arjun',
  'Serene',
  'Bernard',
  'Billy',
  'Mark',
  'Clint',
  'Mabel',
  'Chad',
  'Leslie',
  'Eleanor',
  'Elias',
  'Elliot',
  'Grungle',
  'Brodie',
  'Sandra',
  'Kirk',
  'Kylie',
  'Lara',
  'Lisa',
  'Malachi',
  'Marlene',
  'Martin',
  'Miriam',
  'Monster',
  'Paula',
  'Pip',
  'Rusty',
  'Ragnar',
  'Xylar',
  'Maggie',
  'Jack',
  'Katie',
  'Noah',
  'James',
  'Rina',
  'Ella',
  'Mariah',
  'Frank',
  'Claudia',
  'Niki',
  'Vincent',
  'Kendrick',
  'Myrna',
  'Tom',
  'Wanda',
  'Benjamin',
  'Kiana',
  'Rachel',
]);

const RUNWAY_CUSTOM_VOICE_UUID =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

const ttsFields: (keyof GenerationArguments)[] = ['prompt', 'outputFormat', 'voice'];

function runwayVoice(
  voice: string | undefined,
): { type: 'runway-preset'; presetId: string } | { type: 'custom'; id: string } | null {
  if (voice === undefined) return { type: 'runway-preset', presetId: 'Maya' };
  if (RUNWAY_PRESET_VOICES.has(voice)) return { type: 'runway-preset', presetId: voice };
  if (RUNWAY_CUSTOM_VOICE_UUID.test(voice)) return { type: 'custom', id: voice };
  return null;
}

/** Explicit Kling 4.0, Seedance 2.5 / 2.5 Flash, and ElevenLabs TTS protocols on Runway. */
export function createRunwayAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => {
    if (
      RUNWAY_TTS_MODELS.has(context.route.upstreamModelId) ||
      context.input.operation === 'text-to-speech'
    ) {
      return ttsFields;
    }
    if (isRunwayImageModel(context.route.upstreamModelId)) {
      return runwayImageFields(context);
    }
    if (isRunway3dModel(context.route.upstreamModelId)) {
      return runway3dFields(context);
    }
    if (isRunwayExtendedVideoModel(context.route.upstreamModelId)) {
      return runwayExtendedVideoFields(context);
    }
    if (context.route.upstreamModelId === RUNWAY_KLING45_MODEL) {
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
        ...(context.input.operation === 'image-to-video'
          ? (['firstFrame', 'lastFrame'] as const)
          : []),
      ];
    }
    const seedance = RUNWAY_SEEDANCE25_MODELS.get(context.route.upstreamModelId);
    if (seedance) {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'seed',
        'count',
        'outputFormat',
        ...(seedance.supportsDraft ? ['draft' as const, 'draftJobId' as const] : []),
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
    return [
      'prompt',
      'resolution',
      ...(context.route.upstreamModelId === 'kling_4' && context.input.operation === 'video-edit'
        ? []
        : ['duration' as const]),
      'aspectRatio',
      'references',
      'audio',
      'count',
      'outputFormat',
      ...(context.input.operation === 'image-to-video' ? ['firstFrame' as const] : []),
      ...(context.input.operation === 'video-edit' ? ['sourceVideo' as const] : []),
    ];
  };
  function preflight({ input, route, deployment }: Omit<AdapterContext, 'jobId'>): string | null {
    if (deployment.providerId !== 'runway') return 'Unsupported Runway deployment.';
    const ttsSpec = RUNWAY_TTS_MODELS.get(route.upstreamModelId);
    if (ttsSpec || input.operation === 'text-to-speech') {
      if (!ttsSpec) return 'Unsupported Runway text-to-speech model.';
      if (input.operation !== 'text-to-speech')
        return 'Runway ElevenLabs routes support text-to-speech only.';
      const unsupported = adapterInputIssue({ input, route, deployment }, ttsFields);
      if (unsupported) return unsupported;
      const args = input.input;
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'Runway text-to-speech requires non-empty text.';
      // Runway counts Multilingual v2 in UTF-16 units, so an emoji can take two.
      const characters =
        route.upstreamModelId === 'eleven_multilingual_v2'
          ? args.prompt.length
          : billableCharacterCount(route, args.prompt);
      if (characters > ttsSpec.maxPrompt)
        return `Runway ${route.upstreamModelId} accepts at most ${ttsSpec.maxPrompt.toLocaleString('en-US')} characters.`;
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp3')
        return 'Runway text-to-speech outputs MP3.';
      if (!runwayVoice(args.voice))
        return 'Runway voice must be a documented Runway preset voice name or a custom voice UUID v4.';
      return null;
    }
    const imageRes = runwayImageInput({ input, route, deployment });
    if (imageRes) return 'error' in imageRes ? imageRes.error : null;
    const threeDRes = runway3dInput({ input, route, deployment });
    if (threeDRes) return 'error' in threeDRes ? threeDRes.error : null;
    const extVideoRes = runwayExtendedVideoInput({ input, route, deployment });
    if (extVideoRes) return 'error' in extVideoRes ? extVideoRes.error : null;
    if (route.upstreamModelId === RUNWAY_KLING45_MODEL) {
      if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video')
        return 'Runway Kling 4.5 Preview supports text-to-video and image-to-video only.';
      if (input.previousJobId)
        return 'Runway Kling 4.5 Preview uses draftJobId rather than previousJobId.';
      const args = input.input;
      const unsupported = adapterInputIssue(
        { input, route, deployment },
        fields({ input, route, deployment }),
      );
      if (unsupported) return unsupported;
      if (args.count !== undefined && args.count !== 1) return 'Runway returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Runway Kling 4.5 Preview outputs MP4.';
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
      const res = (args.resolution ?? '1080p').toLowerCase();
      if (res !== '480p' && res !== '1080p')
        return 'Runway Kling 4.5 Preview supports 480p and 1080p resolution.';
      if (args.draft && res !== '480p')
        return 'Kling 4.5 Preview draft mode requires 480p resolution.';
      if (args.audio === false)
        return 'Runway Kling 4.5 Preview native audio is always on and cannot be disabled.';
      if (
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 3 ||
          numericDuration(input) > 45)
      ) {
        return 'Runway Kling 4.5 Preview duration must be an integer from 3 through 45 seconds or auto.';
      }
      if (args.prompt && kling45PromptExceedsLimit(args.prompt))
        return 'Kling 4.5 Preview prompts must satisfy English/52,000 + non-English/22,000 <= 1.';
      if (input.operation === 'text-to-video') {
        if (!(args.prompt ?? '').trim())
          return 'Runway Kling 4.5 Preview text-to-video requires a prompt.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'auto' &&
          !RUNWAY_SEEDANCE25_RATIOS[res]?.[args.aspectRatio]
        ) {
          return 'Unsupported Runway Kling 4.5 Preview aspect ratio.';
        }
        return null;
      }
      if (!args.firstFrame && !args.lastFrame)
        return 'Runway Kling 4.5 Preview image-to-video requires firstFrame, lastFrame, or both.';
      if (args.aspectRatio && args.aspectRatio !== 'source')
        return 'Runway Kling 4.5 Preview image-to-video preserves input frame aspect ratio.';
      return null;
    }
    const seedanceSpec = RUNWAY_SEEDANCE25_MODELS.get(route.upstreamModelId);
    if (seedanceSpec) {
      if (
        ![
          'text-to-video',
          'image-to-video',
          'reference-to-video',
          'video-edit',
          'video-extend',
        ].includes(input.operation)
      )
        return 'Unsupported Runway Seedance 2.5 operation.';
      if (input.previousJobId)
        return 'Runway Seedance 2.5 requires an explicit sourceVideo asset rather than previousJobId.';
      const args = input.input;
      const unsupported = adapterInputIssue(
        { input, route, deployment },
        fields({ input, route, deployment }),
      );
      if (unsupported) return unsupported;
      if (args.draftJobId) {
        if (!seedanceSpec.supportsDraft)
          return 'Draft finalization is only supported on Seedance 2.5.';
        if (args.draft) return 'Cannot combine draft and draftJobId.';
        if (args.resolution !== undefined && args.resolution.toLowerCase() !== '1080p')
          return 'Draft finalization outputs 1080p only.';
        if (args.count !== undefined && args.count !== 1)
          return 'Runway returns one video per job.';
        if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
          return 'Runway Seedance 2.5 outputs MP4.';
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
            return `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p).`;
          }
        }
        return null;
      }
      const typeIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (typeIssue) return typeIssue;
      if ((args.prompt ?? '').length > 15_000)
        return 'Runway Seedance 2.5 prompt exceeds 15,000 characters; it will not be truncated.';
      if (
        (input.operation === 'text-to-video' ||
          input.operation === 'video-edit' ||
          input.operation === 'video-extend') &&
        !(args.prompt ?? '').trim()
      )
        return `Runway Seedance 2.5 ${input.operation} requires a prompt.`;
      const isEditOrExtend = input.operation === 'video-edit' || input.operation === 'video-extend';
      const res = (args.resolution ?? '').toLowerCase();
      if (args.draft) {
        if (!seedanceSpec.supportsDraft) return 'Draft mode is only supported on Seedance 2.5.';
        if (res !== '480p' || args.audio === true)
          return 'Qualified draft generation requires 480p and cannot promise native audio.';
      } else if (isEditOrExtend) {
        if (args.resolution !== undefined)
          return route.upstreamModelId === 'seedance2_6'
            ? 'Runway Seedance 2.6 video-edit and video-extend derive output resolution from the source video (720p or 1080p); omit resolution, or route via BytePlus, Pika, or fal to select an output resolution.'
            : 'Runway Seedance 2.5 video-edit and video-extend derive output resolution from the source video; omit resolution (or set draft: true with 480p on Seedance 2.5), or route via Pika to select an output resolution.';
      } else if (!seedanceSpec.resolutions.includes(res)) {
        return route.upstreamModelId === 'seedance2_6'
          ? 'Runway Seedance 2.6 supports 720p, 1080p, and 4K resolution.'
          : seedanceSpec.supportsDraft
            ? 'Runway Seedance 2.5 supports 480p, 720p, and 1080p resolution.'
            : 'Runway Seedance 2.5 Flash supports 480p and 720p resolution.';
      }
      if (args.count !== undefined && args.count !== 1) return 'Runway returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Runway Seedance 2.5 outputs MP4.';
      if (
        args.seed !== undefined &&
        (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 4_294_967_295)
      )
        return 'Runway Seedance 2.5 seed must be an integer from 0 through 4,294,967,295.';
      if (
        input.operation !== 'video-edit' &&
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 4 ||
          numericDuration(input) > 30)
      )
        return 'Runway Seedance 2.5 duration must be an integer from 4 through 30 seconds or auto.';
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      if (imageRefs.length > seedanceSpec.imageLimit)
        return `Runway Seedance 2.5 supports at most ${seedanceSpec.imageLimit} reference images.`;
      if (audioRefs.length > seedanceSpec.audioLimit)
        return `Runway Seedance 2.5 supports at most ${seedanceSpec.audioLimit} reference audio clips.`;
      if (input.operation === 'text-to-video') {
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
        if (args.aspectRatio === 'auto')
          return 'Runway Seedance 2.5 requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16) rather than auto.';
        if (args.aspectRatio && !RUNWAY_SEEDANCE25_RATIOS[res]?.[args.aspectRatio])
          return 'Unsupported Runway Seedance 2.5 aspect ratio.';
        return null;
      }
      if (input.operation === 'image-to-video') {
        if (!args.firstFrame) return 'Runway Seedance 2.5 image-to-video requires firstFrame.';
        if (!RUNWAY_SEEDANCE25_RATIOS[res]?.[seedanceFrameRatio(args.aspectRatio)])
          return 'Runway Seedance 2.5 image-to-video keeps the shape of firstFrame. Set aspectRatio to source.';
        return null;
      }
      if (input.operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Runway Seedance 2.5 reference-to-video requires at least one reference asset.';
        if (videoRefs.length > seedanceSpec.videoLimit)
          return `Runway Seedance 2.5 supports at most ${seedanceSpec.videoLimit} reference videos.`;
        if (args.references.length > seedanceSpec.totalLimit)
          return `Runway Seedance 2.5 supports at most ${seedanceSpec.totalLimit} combined reference assets.`;
        if (args.aspectRatio === 'source')
          return 'Source aspect ratio is not supported on Runway Seedance 2.5 reference-to-video.';
        if (args.aspectRatio === 'auto')
          return 'Runway Seedance 2.5 requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16) rather than auto.';
        if (args.aspectRatio && !RUNWAY_SEEDANCE25_RATIOS[res]?.[args.aspectRatio])
          return 'Unsupported Runway Seedance 2.5 aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Runway Seedance 2.5 ${input.operation} requires sourceVideo.`;
      if (videoRefs.length + 1 > seedanceSpec.videoLimit)
        return `Runway Seedance 2.5 ${input.operation} supports at most ${seedanceSpec.videoLimit - 1} additional reference videos.`;
      if ((args.references?.length ?? 0) + 1 > seedanceSpec.totalLimit)
        return `Runway Seedance 2.5 supports at most ${seedanceSpec.totalLimit} combined media assets.`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'Runway Seedance 2.5 video-edit and video-extend preserve source aspect ratio.';
      return null;
    }
    const isFlash = route.upstreamModelId === 'kling_4_flash';
    if (route.upstreamModelId !== 'kling_4' && !isFlash)
      return 'This Runway adapter supports Kling 4.0, Kling 4.0 Flash, Seedance 2.5, Seedance 2.5 Flash, and ElevenLabs TTS models only.';
    if (!['text-to-video', 'image-to-video', 'video-edit'].includes(input.operation))
      return 'Runway Kling 4.0 supports text-to-video, image-to-video, and video-edit.';
    const res = (input.input.resolution ?? '').toLowerCase();
    if (isFlash ? res !== '720p' : !ratios[res])
      return isFlash ? 'Kling 4.0 Flash supports 720p only.' : 'Kling 4.0 supports 720p and 1080p.';
    const maxDuration = isFlash ? 20 : 30;
    const isStandardKlingEdit = !isFlash && input.operation === 'video-edit';
    if (isStandardKlingEdit) {
      if (input.input.duration !== undefined) {
        return 'Runway Kling 4.0 video-edit preserves source video duration and does not accept duration; omit duration or route via Kling 4.0 Flash / Kling AI.';
      }
    } else if (
      !Number.isInteger(input.input.duration) ||
      numericDuration(input) < 3 ||
      numericDuration(input) > maxDuration
    )
      return `Kling requires an integer duration from 3 through ${maxDuration} seconds.`;
    const args = input.input;
    const unsupported = adapterInputIssue(
      { input, route, deployment },
      fields({ input, route, deployment }),
    );
    if (unsupported) return unsupported;
    if (args.count !== undefined && args.count !== 1) return 'Kling returns one video per job.';
    if (args.audio === false) return 'Kling4 native audio cannot be disabled.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      return 'Kling4 returns MP4.';
    const typeIssue = referenceTypeIssue(
      input,
      input.operation === 'video-edit' ? ['image', 'video'] : ['image'],
    );
    if (typeIssue) return typeIssue;
    const references = referenceUrls(input);
    const videoRefs = referenceUrls(input, 'video');
    if (input.operation === 'text-to-video') {
      if (args.firstFrame || args.lastFrame)
        return 'Text-to-video does not accept first/last frames.';
      if (args.aspectRatio && !ratios[(args.resolution ?? '').toLowerCase()]![args.aspectRatio])
        return 'Unsupported Kling text ratio.';
      if (references.length > 10) return 'Kling allows at most10 reference images.';
    } else if (input.operation === 'image-to-video') {
      if (!args.firstFrame) return 'This Kling integration requires a first frame.';
      if (args.aspectRatio && args.aspectRatio !== 'source')
        return 'Kling frame output preserves source ratio.';
      if (references.length + 1 > 10) return 'Frames and reference images share a10-image budget.';
    } else {
      if (input.previousJobId)
        return 'Runway Kling video editing requires an explicit sourceVideo asset.';
      if (!args.sourceVideo) return 'Runway Kling video editing requires sourceVideo.';
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !ratios[(args.resolution ?? '').toLowerCase()]![args.aspectRatio]
      )
        return 'Unsupported Kling video-edit aspect ratio.';
      if (references.length > 10) return 'Kling allows at most 10 reference images.';
      const maxVideoRefs = isFlash ? 5 : 4;
      if (videoRefs.length > maxVideoRefs)
        return `Runway Kling ${isFlash ? '4.0 Flash' : '4.0'} allows at most ${maxVideoRefs} reference videos.`;
    }
    return null;
  }
  function auth() {
    if (!env.RUNWAYML_API_SECRET)
      throw credentialsRejected('Configure RUNWAYML_API_SECRET for Runway.');
    return { Authorization: `Bearer ${env.RUNWAYML_API_SECRET}`, 'X-Runway-Version': '2024-11-06' };
  }
  return {
    id: 'runway',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-speech',
      'text-to-3d',
      'image-to-3d',
    ],
    preflight,
    inputFields: fields,
    isConfigured: (route, deployment) =>
      route.adapter === 'runway' &&
      (route.upstreamModelId === 'kling_4' ||
        route.upstreamModelId === 'kling_4_flash' ||
        route.upstreamModelId === RUNWAY_KLING45_MODEL ||
        RUNWAY_SEEDANCE25_MODELS.has(route.upstreamModelId) ||
        RUNWAY_TTS_MODELS.has(route.upstreamModelId) ||
        isRunwayImageModel(route.upstreamModelId) ||
        isRunway3dModel(route.upstreamModelId) ||
        isRunwayExtendedVideoModel(route.upstreamModelId)) &&
      deployment.providerId === 'runway' &&
      Boolean(env.RUNWAYML_API_SECRET),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const submitRunway = (url: string, body: Record<string, unknown>) =>
        submitProviderJson(request, 'Runway', url, auth(), body, { providerKind: 'runway' });
      const { input, route } = context;
      if (RUNWAY_TTS_MODELS.has(route.upstreamModelId)) {
        const body = await submitRunway('https://api.dev.runwayml.com/v1/text_to_speech', {
          model: route.upstreamModelId,
          promptText: input.input.prompt,
          voice: runwayVoice(input.input.voice)!,
        });
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const imageRes = runwayImageInput(context);
      if (imageRes && 'body' in imageRes) {
        const body = await submitRunway(
          'https://api.dev.runwayml.com/v1/text_to_image',
          imageRes.body,
        );
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const threeDRes = runway3dInput(context);
      if (threeDRes && 'body' in threeDRes) {
        const body = await submitProviderJson(
          request,
          'Runway',
          `https://api.dev.runwayml.com/v1/${threeDRes.endpoint}`,
          auth(),
          threeDRes.body,
        );
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const extVideoRes = runwayExtendedVideoInput(context);
      if (extVideoRes && 'body' in extVideoRes) {
        const body = await submitRunway(
          `https://api.dev.runwayml.com/v1/${extVideoRes.endpoint}`,
          extVideoRes.body,
        );
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      if (route.upstreamModelId === RUNWAY_KLING45_MODEL) {
        const args = input.input;
        if (args.draftJobId) {
          if (!context.previousUpstreamId) {
            throw preflightRejected(
              'Draft finalization requires an owned completed draft job with a provider draft ID.',
            );
          }
          const body = await submitRunway('https://api.dev.runwayml.com/v1/text_to_video', {
            model: RUNWAY_KLING45_MODEL,
            draftTaskId: context.previousUpstreamId,
          });
          if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
          return { upstreamId: body.id };
        }
        const res = (args.resolution ?? '1080p').toLowerCase();
        const promptText = args.prompt?.trim() ? args.prompt : undefined;
        if (input.operation === 'image-to-video') {
          const promptImage =
            args.firstFrame && args.lastFrame
              ? [
                  { uri: frameUrl(input, 'first'), position: 'first' as const },
                  { uri: frameUrl(input, 'last'), position: 'last' as const },
                ]
              : args.lastFrame
                ? [{ uri: frameUrl(input, 'last'), position: 'last' as const }]
                : frameUrl(input, 'first');
          const body = await submitRunway('https://api.dev.runwayml.com/v1/image_to_video', {
            model: RUNWAY_KLING45_MODEL,
            promptImage,
            ratio: res === '480p' ? 'auto_480p' : 'auto_1080p',
            ...(promptText ? { promptText } : {}),
            ...(args.duration !== undefined ? { duration: args.duration } : {}),
            ...(args.draft === true ? { draft: true } : {}),
          });
          if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
          return { upstreamId: body.id };
        }
        const ratio =
          args.aspectRatio === 'auto'
            ? res === '480p'
              ? 'auto_480p'
              : 'auto_1080p'
            : RUNWAY_SEEDANCE25_RATIOS[res]?.[args.aspectRatio ?? '16:9'];
        if (!ratio) throw preflightRejected('Unsupported Runway Kling 4.5 Preview aspect ratio.');
        const body = await submitRunway('https://api.dev.runwayml.com/v1/text_to_video', {
          model: RUNWAY_KLING45_MODEL,
          promptText: args.prompt,
          ratio,
          ...(args.duration !== undefined ? { duration: args.duration } : {}),
          ...(args.draft === true ? { draft: true } : {}),
        });
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const seedanceSpec = RUNWAY_SEEDANCE25_MODELS.get(route.upstreamModelId);
      if (seedanceSpec) {
        const args = input.input;
        if (args.draftJobId) {
          if (!context.previousUpstreamId)
            throw preflightRejected(
              'Draft finalization requires an owned completed draft job with a provider draft ID.',
            );
          const body = await submitRunway('https://api.dev.runwayml.com/v1/text_to_video', {
            model: route.upstreamModelId,
            draftTaskId: context.previousUpstreamId,
          });
          if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
          return { upstreamId: body.id };
        }
        const res = (args.resolution ?? '720p').toLowerCase();
        const promptText = args.prompt?.trim() ? args.prompt : undefined;
        const imageRefs = referenceUrls(input, 'image');
        const videoRefs = referenceUrls(input, 'video');
        const audioRefs = referenceUrls(input, 'audio');
        const commonOptional = {
          ...(promptText ? { promptText } : {}),
          audio: args.audio ?? !args.draft,
          ...(args.seed !== undefined ? { seed: args.seed } : {}),
          ...(args.outputFormat ? { outputFormat: args.outputFormat } : {}),
          ...(seedanceSpec.supportsDraft && args.draft !== undefined ? { draft: args.draft } : {}),
        };
        if (input.operation === 'image-to-video') {
          const ratio = RUNWAY_SEEDANCE25_RATIOS[res]?.[seedanceFrameRatio(args.aspectRatio)];
          if (!ratio) throw preflightRejected('Unsupported Runway Seedance 2.5 aspect ratio.');
          const promptImage = args.lastFrame
            ? [
                { uri: frameUrl(input, 'first'), position: 'first' as const },
                { uri: frameUrl(input, 'last'), position: 'last' as const },
              ]
            : frameUrl(input, 'first');
          const body = await submitRunway('https://api.dev.runwayml.com/v1/image_to_video', {
            model: route.upstreamModelId,
            promptImage,
            duration: args.duration ?? 5,
            ratio,
            ...commonOptional,
          });
          if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
          return { upstreamId: body.id };
        }
        if (input.operation === 'video-edit' || input.operation === 'video-extend') {
          const body = await submitRunway('https://api.dev.runwayml.com/v1/video_to_video', {
            model: route.upstreamModelId,
            promptVideo: sourceVideoUrl(input),
            mode: input.operation === 'video-edit' ? 'edit' : 'extend',
            duration: input.operation === 'video-edit' ? 'auto' : (args.duration ?? 5),
            ...commonOptional,
            ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
            ...(videoRefs.length
              ? { referenceVideos: videoRefs.map((uri) => ({ type: 'video', uri })) }
              : {}),
            ...(audioRefs.length
              ? { referenceAudio: audioRefs.map((uri) => ({ type: 'audio', uri })) }
              : {}),
          });
          if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
          return { upstreamId: body.id };
        }
        const ratio = RUNWAY_SEEDANCE25_RATIOS[res]?.[args.aspectRatio ?? '16:9'];
        if (!ratio) throw preflightRejected('Unsupported Runway Seedance 2.5 aspect ratio.');
        const body = await submitRunway('https://api.dev.runwayml.com/v1/text_to_video', {
          model: route.upstreamModelId,
          duration: args.duration ?? 5,
          ratio,
          ...commonOptional,
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(videoRefs.length
            ? { referenceVideos: videoRefs.map((uri) => ({ type: 'video', uri })) }
            : {}),
          ...(audioRefs.length
            ? { referenceAudio: audioRefs.map((uri) => ({ type: 'audio', uri })) }
            : {}),
        });
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      if (input.operation === 'video-edit') {
        const res = (input.input.resolution ?? '').toLowerCase();
        const imageRefs = referenceUrls(input);
        const videoRefs = referenceUrls(input, 'video');
        const body = await submitRunway('https://api.dev.runwayml.com/v1/video_to_video', {
          model: context.route.upstreamModelId,
          videoUri: sourceVideoUrl(input),
          promptText: input.input.prompt,
          ...(context.route.upstreamModelId === 'kling_4'
            ? {}
            : { duration: input.input.duration }),
          ratio:
            !input.input.aspectRatio ||
            input.input.aspectRatio === 'source' ||
            input.input.aspectRatio === 'auto'
              ? `auto_${res}`
              : ratios[res]![input.input.aspectRatio],
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(videoRefs.length ? { referenceVideos: videoRefs.map((uri) => ({ uri })) } : {}),
        });
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const image = input.operation === 'image-to-video';
      const body = await submitRunway(
        `https://api.dev.runwayml.com/v1/${image ? 'image_to_video' : 'text_to_video'}`,
        {
          model: context.route.upstreamModelId,
          promptText: input.input.prompt,
          duration: input.input.duration,
          ratio: image
            ? `auto_${(input.input.resolution ?? '').toLowerCase()}`
            : ratios[(input.input.resolution ?? '').toLowerCase()]![
                input.input.aspectRatio ?? '16:9'
              ],
          ...(image ? { promptImage: frameUrl(input, 'first') } : {}),
          ...(input.input.references?.length
            ? { references: referenceUrls(input).map((uri) => ({ uri })) }
            : {}),
        },
      );
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'Runway',
        `https://api.dev.runwayml.com/v1/tasks/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (['PENDING', 'THROTTLED', 'RUNNING'].includes(String(body.status))) {
        const rawProgress = body.progress;
        const percent =
          body.status === 'RUNNING' &&
          typeof rawProgress === 'number' &&
          Number.isFinite(rawProgress) &&
          rawProgress >= 0 &&
          rawProgress <= 1
            ? Math.round(rawProgress * 100)
            : null;
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'RUNNING' ? 'processing' : 'queued',
            percent,
          }),
        };
      }
      const hasExplicitZeroCredits =
        body.cost !== null &&
        typeof body.cost === 'object' &&
        !Array.isArray(body.cost) &&
        typeof (body.cost as Record<string, unknown>).credits === 'number' &&
        Number.isFinite((body.cost as Record<string, unknown>).credits) &&
        (body.cost as Record<string, unknown>).credits === 0;
      if (body.status === 'CANCELLED') {
        const hasOutputs = hasNonEmptyOrMalformedArray(body.output);
        if (!hasOutputs && hasExplicitZeroCredits) {
          const structuredError = providerFailureError('technical', 'cancelled');
          return {
            status: 'cancelled',
            structuredError,
            error: structuredError.message,
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        return {
          status: 'cancelled',
          error:
            'Runway cancelled this task without a delivered asset. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      }
      if (body.status === 'FAILED') {
        const classified = classifyProviderErrorBody(body, { provider: 'runway' });
        const rawFailureCode =
          typeof body.failureCode === 'string' ? body.failureCode.trim().toUpperCase() : '';
        const hasOutputs = hasNonEmptyOrMalformedArray(body.output);
        // Runway's task response includes authoritative `cost: { credits: 0 }` on unbilled failures
        // (including third-party moderation blocks such as `INPUT_PREPROCESSING.SAFETY.THIRD_PARTY`).
        // Without explicit `cost.credits === 0`, only non-safety INPUT_PREPROCESSING.* failures prove
        // pre-compute zero bill; absent/malformed/non-zero cost stays fail-closed (`null`).
        const confirmedPreComputeZero =
          !hasOutputs &&
          classified.failureCategory !== 'unknown' &&
          (hasExplicitZeroCredits ||
            (classified.failureCategory !== 'policy' &&
              rawFailureCode.startsWith('INPUT_PREPROCESSING.') &&
              !rawFailureCode.includes('SAFETY')));
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedPreComputeZero ? 0 : null,
          ...(confirmedPreComputeZero ? { supplierCostMicros: 0, verifiedZeroBill: true } : {}),
        };
      }
      const isTts = RUNWAY_TTS_MODELS.has(context.route.upstreamModelId);
      const is3d = isRunway3dModel(context.route.upstreamModelId);
      const isImage = isRunwayImageModel(context.route.upstreamModelId);
      const expectedCount = isImage ? (context.input.input.count ?? 1) : 1;
      if (body.status !== 'SUCCEEDED') {
        throw new Error('Runway returned an unrecognized task status.');
      }
      if (
        !Array.isArray(body.output) ||
        body.output.length !== expectedCount ||
        body.output.some((u) => typeof u !== 'string' || !isPublicHttpsAssetUrl(u))
      ) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      // Task estimatedCost is an estimate, not an authoritative charge or refund.
      const isKling45Draft =
        context.route.upstreamModelId === RUNWAY_KLING45_MODEL &&
        !context.input.input.draftJobId &&
        (context.input.input.draft === true ||
          context.input.input.resolution?.toLowerCase() === '480p');
      const providerDraftId =
        (context.route.upstreamModelId === 'seedance2_5' && context.input.input.draft === true) ||
        isKling45Draft
          ? context.upstreamId
          : undefined;
      const imageMediaType = (url: string) => {
        if (context.input.input.outputFormat === 'jpeg') return 'image/jpeg';
        if (context.input.input.outputFormat === 'webp') return 'image/webp';
        if (context.input.input.outputFormat === 'png') return 'image/png';
        const lower = url.split('?')[0]!.toLowerCase();
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
        if (lower.endsWith('.webp')) return 'image/webp';
        return 'image/png';
      };
      return {
        status: 'succeeded',
        billedCostMicros: null,
        ...(providerDraftId ? { providerDraftId } : {}),
        outputs: (body.output as string[]).map((url) => ({
          url,
          mediaType: isTts
            ? 'audio/mpeg'
            : is3d
              ? 'model/gltf-binary'
              : isImage
                ? imageMediaType(url)
                : 'video/mp4',
          fidelity: 'unverified' as const,
        })),
      };
    },
    // Runway DELETE /v1/tasks/{id} permanently deletes completed tasks as well as running ones
    // without refunding charges (causing an uncloseable race that can destroy a paid completed video
    // and causing subsequent GET /v1/tasks/{id} polls to 404). Running Runway jobs therefore do not
    // advertise upstream cancel (HTTP 409); locally queued Runway jobs still cancel cleanly at HTTP 200.
  };
}
