import { codeVideoDefinitions } from './code-video-models';
import type { Operation } from './index';
import { unreleasedOperations } from './unreleased';
import type {
  GenerationArguments,
  GenerationCapabilities,
  GenerationDefinition,
  ReferenceType,
  WorldSessionCapabilities,
} from './generation-types';

export type ModelDefinition = Omit<GenerationDefinition, 'modelId' | 'operation'> & {
  operations: readonly Operation[];
};
const videoOps: Operation[] = ['text-to-video', 'image-to-video', 'reference-to-video'];
const imageOps: Operation[] = ['text-to-image', 'image-edit'];
const imageCommon: (keyof GenerationArguments)[] = [
  'prompt',
  'negativePrompt',
  'references',
  'resolution',
  'size',
  'aspectRatio',
  'count',
  'quality',
  'outputFormat',
  'outputCompression',
  'seed',
];
const videoCommon: (keyof GenerationArguments)[] = [
  'prompt',
  'firstFrame',
  'lastFrame',
  'references',
  'sourceVideo',
  'duration',
  'resolution',
  'aspectRatio',
  'audio',
  'seed',
  'count',
];
const ratios = ['auto', 'source', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
const wideRatios = [
  ...ratios,
  '3:2',
  '2:3',
  '4:5',
  '5:4',
  '2:1',
  '1:2',
  '5:2',
  '19.5:9',
  '9:19.5',
  '20:9',
  '9:20',
  '4:1',
  '1:4',
  '8:1',
  '1:8',
];
const source = (url: string, checkedAt = '2026-11-03') => ({ url, checkedAt });
const defs: Record<string, ModelDefinition> = {};
function video(
  id: string,
  options: {
    sources: string[];
    checkedAt?: string;
    resolutions: string[];
    minimum?: number;
    maximum?: number;
    integer?: boolean;
    auto?: boolean;
    referenceMaximum?: Partial<Record<ReferenceType, number>>;
    totalMaximum?: number;
    lastOnly?: boolean;
    keyframes?: number;
    timed?: boolean;
    mix?: boolean;
    audio?: GenerationCapabilities['audio'];
    extra?: (keyof GenerationArguments)[];
    operations?: Operation[];
    promptMax?: number | null;
    notices?: string[];
    verification?: ModelDefinition['verification'];
    defaultResolution?: string;
    aspectRatios?: string[];
  },
) {
  const maximum = options.referenceMaximum ?? { image: 1 };
  defs[id] = {
    modality: 'video',
    operations: options.operations ?? videoOps,
    commonArguments: videoCommon,
    modelSpecificArguments: options.extra ?? [],
    defaults: { resolution: options.defaultResolution ?? '720p' },
    capabilities: {
      resolutions: options.resolutions,
      aspectRatios: options.aspectRatios ?? ratios,
      duration: {
        minimum: options.minimum ?? 4,
        maximum: options.maximum ?? 15,
        integer: options.integer ?? true,
        auto: options.auto ?? false,
      },
      references: {
        types: Object.keys(maximum) as ReferenceType[],
        maximum,
        ...(options.totalMaximum === undefined ? {} : { totalMaximum: options.totalMaximum }),
      },
      frames: {
        first: true,
        last: true,
        lastOnly: options.lastOnly ?? false,
        keyframesMaximum: options.keyframes ?? 0,
        timed: options.timed ?? false,
      },
      frameReferenceMix: options.mix ?? false,
      audio: options.audio ?? 'switchable',
      countMaximum: 1,
    },
    promptRequired: true,
    promptMaximum: options.promptMax ?? null,
    verification: options.verification ?? 'documented',
    sources: options.sources.map((url) => source(url, options.checkedAt)),
    notices: options.notices ?? [
      'Documented capabilities are not live account access. Route and adapter restrictions may narrow this schema.',
    ],
  };
}
function image(
  id: string,
  options: {
    sources: string[];
    checkedAt?: string;
    resolutions?: string[];
    defaultResolution?: string;
    maxReferences?: number;
    types?: ReferenceType[];
    countMaximum?: number;
    quality?: string[];
    extra?: (keyof GenerationArguments)[];
    promptMax?: number | null;
    verification?: ModelDefinition['verification'];
    notices?: string[];
    operations?: Operation[];
    mask?: boolean;
    aspectRatios?: string[];
  },
) {
  defs[id] = {
    modality: 'image',
    operations: options.operations ?? imageOps,
    commonArguments: options.mask ? [...imageCommon, 'mask'] : imageCommon,
    modelSpecificArguments: options.extra ?? [],
    defaults: { resolution: options.defaultResolution ?? '1K' },
    capabilities: {
      resolutions: options.resolutions ?? ['1K', '2K', '4K'],
      aspectRatios: options.aspectRatios ?? ratios,
      references: {
        types: options.types ?? ['image'],
        maximum: options.maxReferences === undefined ? {} : { image: options.maxReferences },
      },
      frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
      frameReferenceMix: false,
      audio: 'unsupported',
      countMaximum: options.countMaximum ?? 1,
      ...(options.quality ? { quality: options.quality } : {}),
    },
    promptRequired: true,
    promptMaximum: options.promptMax ?? null,
    verification: options.verification ?? 'documented',
    sources: options.sources.map((url) => source(url, options.checkedAt)),
    notices: options.notices ?? [
      'Model-specific controls and route support must both be qualified. Delivery representation is broker-owned, not a generation argument.',
    ],
  };
}
const byteplus = 'https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api';
video('bytedance/seedance-2.6', {
  sources: [
    byteplus,
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-6',
    'https://fal.ai/models/bytedance/seedance-2.6/text-to-video/api',
    'https://dev.pika.art/models/bytedance/seedance-2.6/text-to-video',
    'https://docs.dev.runwayml.com/guides/models/',
  ],
  checkedAt: '2026-12-18',
  resolutions: ['720p', '1080p', '4K'],
  minimum: 4,
  maximum: 30,
  auto: true,
  referenceMaximum: { image: 30, video: 10, audio: 10 },
  totalMaximum: 50,
  extra: ['codec', 'bitrateMode', 'watermark'],
  operations: [...videoOps, 'video-edit', 'video-extend'],
  notices: [
    'Seedance 2.6 generates, edits, and extends 4–30s native-audio video at 720p, 1080p, or 4K (no 480p or Draft mode) with up to 30 images, 10 videos, and 10 audio clips (50 combined assets). Input images (frames and image references) must have an aspect ratio (width/height) between 0.4 and 2.5 (2:5 to 5:2). Strict first/last-frame mode and omni references are mutually exclusive on native BytePlus. Video editing preserves source duration; edit and extension preserve source aspect ratio. Supplier wrappers expose distinct controls (codec on fal; bitrateMode on fal and Pika; watermark on BytePlus and Pika; seed on BytePlus, Pika, Runway, and fal reference/edit/extend; Runway derives 720p/1080p output on edit/extend without 4K and requires explicit aspect ratios on text/reference generation). On BytePlus, sourceVideo is @Video 1 and the first video reference is @Video 2. There, a reference-to-video prompt that asks to edit or extend a clip can fail, so use video-edit or video-extend.',
  ],
});
video('bytedance/seedance-2.5', {
  sources: [
    byteplus,
    'https://fal.ai/models/bytedance/seedance-2.5/image-to-video/api',
    'https://dev.pika.art/models/bytedance/seedance-2.5/text-to-video/api',
    'https://docs.dev.runwayml.com/api/',
  ],
  resolutions: ['480p', '720p', '1080p'],
  minimum: 4,
  maximum: 30,
  auto: true,
  referenceMaximum: { image: 30, video: 10, audio: 10 },
  totalMaximum: 50,
  extra: ['draft', 'draftJobId', 'codec', 'bitrateMode', 'watermark'],
  operations: [...videoOps, 'video-edit', 'video-extend'],
  notices: [
    'Input images (frames and image references) must have an aspect ratio (width/height) between 0.4 and 2.5 (2:5 to 5:2). Strict first/last-frame mode and omni references are mutually exclusive on native BytePlus. Supplier wrappers can expose different controls; seed/codec/bitrate/watermark are not universal controls. Video editing preserves source duration; edit and extension preserve source aspect ratio. Draft/finalization is deployment-bound. On BytePlus, a reference-to-video prompt that asks to edit or extend a clip can fail, so use video-edit or video-extend. On Replicate, such a prompt needs aspectRatio "auto", and an edit also needs duration "auto".',
  ],
});
video('bytedance/seedance-2.5-flash', {
  sources: [
    byteplus,
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5',
    'https://fal.ai/models/bytedance/seedance-2.5/flash/image-to-video/api',
    'https://dev.pika.art/models/bytedance/seedance-2.5-flash/text-to-video/api',
    'https://docs.dev.runwayml.com/api/',
  ],
  checkedAt: '2026-12-14',
  resolutions: ['480p', '720p'],
  minimum: 4,
  maximum: 30,
  auto: true,
  referenceMaximum: { image: 10, video: 5, audio: 5 },
  totalMaximum: 20,
  extra: ['codec', 'bitrateMode', 'watermark'],
  operations: [...videoOps, 'video-edit', 'video-extend'],
  notices: [
    'Seedance 2.5 Flash supports 480p and 720p (no 1080p, 4K or Draft mode), 4–30s duration and up to 10 images, 5 videos and 5 audio clips (20 combined assets). Input images (frames and image references) must have an aspect ratio (width/height) between 0.4 and 2.5 (2:5 to 5:2). Strict first/last-frame mode and omni references are mutually exclusive on native BytePlus. Video editing preserves source duration; edit and extension preserve source aspect ratio. Supplier wrappers can expose different controls; seed/codec/bitrate/watermark are not universal controls. On BytePlus, a reference-to-video prompt that asks to edit or extend a clip can fail, so use video-edit or video-extend.',
  ],
});
for (const [id, resolutions] of [
  ['bytedance/seedance-2.0', ['480p', '720p', '1080p', '4K']],
  ['bytedance/seedance-2.0-fast', ['480p', '720p']],
  ['bytedance/seedance-2.0-mini', ['480p', '720p']],
] as const)
  video(id, {
    sources: [byteplus],
    resolutions: [...resolutions],
    maximum: 15,
    auto: true,
    referenceMaximum: { image: 9, video: 3, audio: 3 },
    totalMaximum: 12,
    extra: ['watermark'],
    notices: [
      'Input images (frames and image references) must have an aspect ratio (width/height) between 0.4 and 2.5 (2:5 to 5:2). Audio-only conditioning is not qualified for this model. Strict frame mode cannot be mixed with omni references. A resolution tier is not an exact pixel-dimension guarantee across wrappers.',
    ],
  });
video('bytedance/seedance-1.0-pro', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedance-1-0-pro',
    'https://fal.ai/models/fal-ai/bytedance/seedance/v1/pro/image-to-video/api',
  ],
  resolutions: ['480p', '720p', '1080p'],
  minimum: 2,
  maximum: 12,
  referenceMaximum: {},
  operations: ['text-to-video', 'image-to-video'],
  audio: 'unsupported',
  extra: ['watermark'],
  notices: [
    'Seedance 1.0 Pro generates silent video without native audio. Strict first/last-frame mode is supported on native BytePlus; fal v1/pro routes expose text-to-video and image-to-video.',
  ],
});
video('bytedance/seedance-1.0-pro-fast', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedance-1-0-pro-fast',
    'https://fal.ai/models/fal-ai/bytedance/seedance/v1/pro/fast/image-to-video/api',
  ],
  resolutions: ['480p', '720p', '1080p'],
  minimum: 2,
  maximum: 12,
  referenceMaximum: {},
  operations: ['text-to-video', 'image-to-video'],
  audio: 'unsupported',
  extra: ['watermark'],
  notices: [
    'Seedance 1.0 Pro Fast supports text-to-video and first-frame image-to-video without last-frame or reference-image modes, and generates silent video.',
  ],
});
defs['bytedance/seedance-1.0-pro-fast']!.capabilities.frames.last = false;
video('kling/kling-4.5-preview', {
  sources: [
    'https://kling.ai/document-api/api/video/4-5-preview/text-to-video',
    'https://kling.ai/document-api/api/video/4-5-preview/image-to-video',
    'https://kling.ai/document-api/api/video/4-5-preview/draft-to-video',
    'https://fal.ai/models/kling/v4.5-preview/text-to-video/api',
    'https://dev.pika.art/models/kling/kling-4.5-preview/text-to-video',
    'https://docs.dev.runwayml.com/guides/models/',
    'https://replicate.com/kwaivgi/kling-v4.5-preview',
  ],
  checkedAt: '2026-12-15',
  resolutions: ['480p', '1080p'],
  defaultResolution: '1080p',
  minimum: 3,
  maximum: 45,
  auto: true,
  lastOnly: true,
  referenceMaximum: {},
  audio: 'always-on',
  operations: ['text-to-video', 'image-to-video'],
  extra: ['draft', 'draftJobId', 'watermark'],
  promptMax: 52_000,
  notices: [
    'Kling 4.5 Preview generates 3–45s video with always-on native synchronized audio at 480p (Draft Mode) or 1080p across text-to-video and image-to-video. Prompts follow English/52,000 + non-English/22,000 <= 1. Completed 480p drafts on official Kling AI, fal, Pika, and Runway can be finalized to 1080p within 14 days via draftJobId on the same deployment; Replicate supports 480p direct runs without draft-to-video finalization. Standalone lastFrame and optional image-to-video prompts are supported on fal, Pika, and Runway (Kling AI and Replicate require firstFrame and prompt; fal and Runway need a prompt with lastFrame). duration="auto" is supported on Kling AI, fal, and Runway (defaulting to 30s if unstated in the prompt); watermark is supported on Kling AI and Pika only.',
  ],
});
defs['kling/kling-4.5-preview']!.commonArguments = defs[
  'kling/kling-4.5-preview'
]!.commonArguments.filter((field) => field !== 'seed');
video('kling/kling-4.0', {
  sources: [
    'https://kling.ai/document-api/api/usage-guide/kling-4-0',
    'https://dev.runwayml.com/learn/kling-4-0-api',
    'https://fal.ai/models/kling/v4/text-to-video/api',
    'https://runware.ai/docs/models/klingai-video-4-0',
  ],
  resolutions: ['720p', '1080p', '4K'],
  minimum: 3,
  maximum: 30,
  referenceMaximum: { image: 10, video: 5 },
  totalMaximum: 15,
  keyframes: 10,
  mix: true,
  audio: 'always-on',
  operations: [...videoOps, 'video-edit'],
  extra: ['keyframes', 'elements', 'shots', 'watermark'],
  promptMax: 26000,
  notices: [
    'Official Kling 4.0 API (api-singapore.klingai.com) documents 720p/1080p/4K (plus optional HDR at 1080p/4K), 3–30s duration and up to 15 combined assets; reseller wrappers expose independent resolution and feature subsets. Keyframes and reference images share one combined ten-image budget. Timed placement is not inferred from ordered middle frames.',
  ],
});
video('kling/kling-4.0-flash', {
  sources: [
    'https://kling.ai/document-api/api/video/4-0-flash/text-to-video',
    'https://fal.ai/models/kling/v4/flash/text-to-video/api',
    'https://docs.dev.runwayml.com/guides/pricing/',
  ],
  resolutions: ['720p'],
  defaultResolution: '720p',
  minimum: 3,
  maximum: 20,
  referenceMaximum: { image: 10, video: 5 },
  totalMaximum: 15,
  mix: true,
  audio: 'always-on',
  operations: [...videoOps, 'video-edit'],
  extra: ['elements', 'watermark'],
  promptMax: 26000,
  aspectRatios: ['auto', 'source', '21:9', '16:9', '1:1', '9:16'],
  notices: [
    'Kling 4.0 Flash is a distinct 720p 3–20s sibling variant with native audio; end-frame and middle-keyframe controls are not exposed. An edit is 5 seconds long unless duration is sent. Send the length of the source video to keep it.',
  ],
});
defs['kling/kling-4.0-flash']!.capabilities.frames.last = false;
video('alibaba/happy-horse-1.1', {
  sources: [
    'https://www.alibabacloud.com/help/en/model-studio/happyhorse-api-reference/',
    'https://fal.ai/models/alibaba/happy-horse/v1.1/text-to-video/api',
    'https://fal.ai/models/alibaba/happy-horse/v1.1/reference-to-video/api',
  ],
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '1080p',
  minimum: 3,
  maximum: 15,
  referenceMaximum: { image: 9 },
  audio: 'always-on',
  aspectRatios: ['source', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '9:21', '5:4', '4:5'],
  extra: ['watermark'],
  notices: [
    'HappyHorse 1.1 generates video with native synchronized audio and up to nine reference images across 480p/720p/1080p on Alibaba Model Studio (720p/1080p on fal); end-frame interpolation is not exposed.',
  ],
});
defs['alibaba/happy-horse-1.1']!.capabilities.frames.last = false;
video('meta/muse-video-2', {
  sources: [
    'https://dev.meta.ai/docs/muse-video',
    'https://dev.meta.ai/docs/api-reference/videos/create-video',
    'https://dev.meta.ai/docs/pricing-rate-limits',
    'https://fal.ai/models/meta/muse-video-2/text-to-video/api',
    'https://fal.ai/models/meta/muse-video-2/image-to-video/api',
    'https://fal.ai/models/meta/muse-video-2/reference-to-video/api',
    'https://fal.ai/models/meta/muse-video-2/video-to-video/api',
    'https://fal.ai/models/meta/muse-video-2/continue-video/api',
    'https://dev.pika.art/models/meta/muse-video-2.0/text-to-video/api',
    'https://dev.pika.art/models/meta/muse-video-2.0/image-to-video/api',
    'https://dev.pika.art/models/meta/muse-video-2.0/reference-to-video/api',
    'https://dev.pika.art/models/meta/muse-video-2.0/video-to-video/api',
    'https://dev.pika.art/models/meta/muse-video-2.0/video-extension/api',
  ],
  checkedAt: '2026-12-17',
  resolutions: ['720p'],
  defaultResolution: '720p',
  minimum: 4,
  maximum: 30,
  integer: true,
  auto: false,
  referenceMaximum: { image: 20, video: 5, audio: 5 },
  totalMaximum: 30,
  audio: 'always-on',
  operations: [...videoOps, 'video-edit', 'video-extend'],
  promptMax: 32_000,
  aspectRatios: ['source', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
  notices: [
    'Muse Video 2 generates 720p (24 fps H.264/AAC MP4) 4–30s video with always-on native synchronized audio across text-to-video, image-to-video (first frame only; no end-frame parameter), reference-to-video, video-edit, and video-extend. Supports up to 20 reference images (@Image1..@Image20), up to 5 reference videos (@Video1..@Video5; total input video capped at 30s, each clip >= 4s), and up to 5 reference audio clips (@Audio1..@Audio5). Official Meta Model API supports prompts up to 32,000 characters and video references across reference-to-video, video-edit, and video-extend; fal supports prompts up to 32,000 characters (31,964 on image-to-video), source aspect-ratio matching on image-to-video/video-edit/video-extend, and limits reference-to-video and video-extend to image/audio references; Pika supports all five endpoints at $0.088/s with an explicit aspectRatio (16:9, 9:16, 4:3, 3:4, 1:1, or 21:9) and image/audio references on reference-to-video and video-extend (up to 5 total videos on video-edit).',
  ],
});
defs['meta/muse-video-2']!.commonArguments = defs['meta/muse-video-2']!.commonArguments.filter(
  (field) => field !== 'seed',
);
defs['meta/muse-video-2']!.capabilities.frames.last = false;
for (const [id, modelDoc] of [
  ['alibaba/happy-wan', 'https://www.alibabacloud.com/help/en/model-studio/happywan'],
  ['alibaba/happy-wan-prime', 'https://www.alibabacloud.com/help/en/model-studio/happywan-prime'],
] as const) {
  video(id, {
    sources: [
      modelDoc,
      'https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-api-reference',
      ...(id === 'alibaba/happy-wan'
        ? [
            'https://fal.ai/models/alibaba/happy-wan/text-to-video/api',
            'https://fal.ai/models/alibaba/happy-wan/reference-to-video/api',
            'https://dev.pika.art/models/alibaba/happywan/text-to-video/api',
          ]
        : ['https://dev.pika.art/models/alibaba/happywan-prime/text-to-video/api']),
    ],
    checkedAt: '2026-12-07',
    resolutions: ['480p', '720p', '1080p'],
    defaultResolution: '1080p',
    minimum: 2,
    maximum: 45,
    auto: true,
    lastOnly: true,
    referenceMaximum: { image: 50, video: 10, audio: 10 },
    totalMaximum: 70,
    operations: [...videoOps, 'video-edit', 'video-extend'],
    extra: ['watermark'],
    promptMax: 25_000,
    notices: [
      id === 'alibaba/happy-wan'
        ? 'HappyWan supports 2–45s (or auto) video generation across 480p/720p/1080p, first-frame/last-frame/first+last-frame modes, up to 70 multimodal references (50 images, 10 videos, 10 audio clips), video editing, and video extension. Frame mode and omni-reference mode are mutually exclusive. Official Alibaba Model Studio routes allow optional prompts (up to 25,000 characters) on media operations and support watermark; fal and Pika routes require a non-empty prompt (up to 25,000 characters on fal and 20,000 on Pika) across all operations, and fal does not expose watermark.'
        : 'HappyWan Prime is the fast HappyWan sibling with the same 2–45s (or auto), 480p/720p/1080p, first/last-frame, 70-reference, video-edit, and video-extend capabilities and separate per-second input/output tariffs. Frame mode and omni-reference mode are mutually exclusive. Official Alibaba Model Studio routes allow optional prompts (up to 25,000 characters) on media operations; Pika requires a non-empty prompt (up to 20,000 characters) across all operations.',
    ],
  });
  defs[id]!.commonArguments = defs[id]!.commonArguments.filter((field) => field !== 'seed');
}
for (const id of ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'])
  video(id, {
    sources: [
      'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video',
      'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video-prime',
    ],
    resolutions: ['480p', '720p', '1080p'],
    minimum: 2,
    maximum: 30,
    auto: true,
    referenceMaximum: { image: 10, video: 5, audio: 5, document: 1 },
    extra: ['watermark', 'promptExpansion', 'thinking'],
    notices: [
      'Each regional deployment requires matching credentials. Endpoint region is distinct from inference/storage residency. Frame and omni-reference modes are mutually exclusive. Document/web-page mode is not silently translated into ordinary image references.',
    ],
  });
const minimax = 'https://platform.minimax.io/docs/api-reference/video-generation-v2-create';
for (const [id, resolutions] of [
  ['minimax/h3', ['768p', '2K']],
  ['minimax/h3-highspeed', ['480p', '768p']],
  ['minimax/h3-lite', ['480p', '768p']],
  ['minimax/h3-max', ['480p', '768p']],
] as const)
  video(id, {
    sources: [minimax],
    ...(id === 'minimax/h3'
      ? {
          operations: [
            'text-to-video',
            'image-to-video',
            'reference-to-video',
            'video-edit',
            'video-extend',
          ],
        }
      : {}),
    resolutions: [...resolutions],
    defaultResolution: '768p',
    minimum: id === 'minimax/h3-max' ? 5 : 4,
    maximum: 15,
    referenceMaximum: { image: 9, video: 3, audio: 3 },
    extra: id === 'minimax/h3' || id === 'minimax/h3-max' ? ['promptExpansion'] : [],
    promptMax: 7000,
    notices: [
      'Native frames and omni references are separate modes. Native last-only support is conflicting in prose/child descriptions and remains unqualified. Video and audio each have a combined 15-second input budget; byte/duration inspection is required separately.',
    ],
  });
// Keep native MiniMax's narrower API profiles for route validation; the public profile is the union.
const nativeH3 = structuredClone(defs['minimax/h3']!);
export const nativeH3Definition: ModelDefinition = {
  ...nativeH3,
  commonArguments: nativeH3.commonArguments.filter((field) => field !== 'seed'),
  capabilities: { ...nativeH3.capabilities, audio: 'always-on' },
};
video('minimax/h3', {
  sources: [minimax, 'https://fal.ai/models/minimax/h3/reference-to-video/api'],
  operations: [
    'text-to-video',
    'image-to-video',
    'reference-to-video',
    'video-edit',
    'video-extend',
  ],
  resolutions: ['480p', '768p', '2K', '4K'],
  defaultResolution: '768p',
  minimum: 4,
  maximum: 15,
  referenceMaximum: { image: 9, video: 3, audio: 3 },
  extra: ['promptExpansion', 'targetAudio', 'watermark'],
  promptMax: 50000,
  notices: [
    'MiniMax H3 is served natively by MiniMax (768p/2K) and on fal (480p/768p/2K/4K). The model profile is a capability union; native MiniMax and fal route limits are validated separately.',
    ...nativeH3.notices,
  ],
});
// The owner confirmed that the native and fal Max names refer to one exact variant.
// Keep native's narrower API profile for route validation; the public profile is the union.
const nativeH3Max = structuredClone(defs['minimax/h3-max']!);
export const nativeH3MaxDefinition: ModelDefinition = {
  ...nativeH3Max,
  commonArguments: nativeH3Max.commonArguments.filter((field) => field !== 'seed'),
  capabilities: { ...nativeH3Max.capabilities, audio: 'always-on' },
};
for (const [id, endpoint] of [
  ['minimax/h3-max', 'minimax/h3-max'],
  ['fal/h3-max-turbo', 'minimax/h3-max-turbo'],
] as const)
  video(id, {
    sources: [
      ...(id === 'minimax/h3-max' ? [minimax] : []),
      `https://fal.ai/models/${endpoint}/reference-to-video/api`,
    ],
    resolutions: ['480p', '768p', '1080p'],
    defaultResolution: '768p',
    minimum: 0.92,
    maximum: 15,
    integer: false,
    referenceMaximum: { image: 9, video: 3, audio: 3 },
    totalMaximum: 12,
    mix: id === 'minimax/h3-max',
    extra: ['promptExpansion', 'targetAudio'],
    promptMax: 50000,
    notices: [
      ...(id === 'minimax/h3-max'
        ? [
            'MiniMax H3 Max and fal H3 Max are provider labels for one exact variant. The model profile is a capability union; native MiniMax and fal route limits are validated separately.',
            ...nativeH3Max.notices,
          ]
        : ['Max Turbo remains a separate variant.']),
      'Fractional duration, 1080p, seed and target-audio controls depend on the selected provider/operation. Output duration can drift. No unsupported controls are silently discarded.',
    ],
  });
video('pika/h3-flex', {
  sources: ['https://dev.pika.art/models/pika/pika-h3-flex/reference-to-video/api'],
  resolutions: ['480p', '768p', '1080p', '2K', '4K'],
  defaultResolution: '768p',
  minimum: 5,
  maximum: 15,
  referenceMaximum: { image: 9 },
  totalMaximum: 9,
  lastOnly: true,
  promptMax: 8000,
  notices: [
    'Higher output tiers can be upscaled; do not label every tier native. Media completion and settled provider billing are distinct. Draft finishing/audio stems/prompt rewriting are separate operations, not implicit generation steps.',
  ],
});
video('google/gemini-omni-1.1-flash', {
  sources: [
    'https://aistudio.google.com/docs/models/gemini-omni-flash',
    'https://aistudio.google.com/api-reference/interactions-api',
  ],
  resolutions: ['360p', '720p', '1080p', '4K'],
  minimum: 3,
  maximum: 10,
  referenceMaximum: { image: 10, video: 3 },
  mix: true,
  operations: [...videoOps, 'video-edit', 'video-extend'],
  audio: 'always-on',
  verification: 'model-guided-partial',
  aspectRatios: ['16:9', '9:16', 'source'],
  notices: [
    'fal and Atlas Cloud take up to 10 image references, Google, Pika and Replicate 6, and Runway 5. Pika and Replicate choose the length of the video themselves. For a set duration, use another supplier. Standalone audio references/negative prompts/seed are unqualified. URI delivery and stored interaction IDs are broker-owned. Uploaded-video edit/extend varies by region.',
  ],
});
defs['google/gemini-omni-1.1-flash']!.commonArguments = videoCommon.filter(
  (field) => !['negativePrompt', 'seed'].includes(field),
);
video('google/gemini-omni-1.2-flash', {
  sources: [
    'https://aistudio.google.com/docs/models/gemini-omni-flash',
    'https://aistudio.google.com/api-reference/interactions-api',
    'https://fal.ai/models/google/gemini-omni-flash/v1.2/text-to-video/api',
  ],
  resolutions: ['360p', '720p', '1080p', '4K'],
  minimum: 3,
  maximum: 15,
  referenceMaximum: { image: 10, video: 3 },
  mix: true,
  operations: [...videoOps, 'video-edit', 'video-extend'],
  audio: 'always-on',
  verification: 'model-guided-partial',
  aspectRatios: ['16:9', '9:16', 'source'],
  notices: [
    'Gemini Omni 1.2 Flash expands generation duration up to 15 seconds while capping video extension and end-frame interpolation at 10 seconds per call. fal and Atlas Cloud take up to 10 image references, Google 6 and Runway 5. Stateful previousJobId continuation remains pinned to the originating deployment and model version.',
  ],
});
defs['google/gemini-omni-1.2-flash']!.commonArguments = videoCommon.filter(
  (field) => !['negativePrompt', 'seed'].includes(field),
);
video('bfl/flux-3-video', {
  sources: [
    'https://docs.bfl.ai/flux_3/flux3_video',
    'https://fal.ai/models/blackforestlabs/flux-3/text-to-video/api',
  ],
  resolutions: ['720p', '1080p', '1440p', '2160p'],
  defaultResolution: '720p',
  minimum: 5,
  maximum: 20,
  auto: true,
  referenceMaximum: {},
  operations: ['text-to-video', 'image-to-video', 'video-edit', 'video-extend'],
  audio: 'switchable',
  aspectRatios: ['auto', 'source', '21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16'],
  notices: [
    'FLUX 3 Video supports 5–20s (or auto) 720p–2160p generation with switchable audio; video editing preserves source clip duration and dimensions.',
  ],
});
defs['bfl/flux-3-video']!.capabilities.frames.last = false;
video('fal/flux-3-max-video', {
  sources: [
    'https://fal.ai/models/blackforestlabs/flux-3-max/text-to-video/api',
    'https://fal.ai/models/blackforestlabs/flux-3-max/image-to-video/api',
  ],
  resolutions: ['720p', '1080p', '2K', '4K'],
  defaultResolution: '720p',
  minimum: 5,
  maximum: 20,
  referenceMaximum: {},
  operations: ['text-to-video', 'image-to-video'],
  audio: 'switchable',
  extra: ['complexity'],
  aspectRatios: ['auto', 'source', '21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16'],
  notices: [
    'FLUX 3 Max Video is a post-trained fal Research derivative distinct from base FLUX 3 Video, exposing low/high reasoning complexity and optional end-frame conditioning.',
  ],
});
video('xai/grok-imagine-video-1.5', {
  sources: [
    'https://docs.x.ai/developers/model-capabilities/video/generation',
    'https://docs.x.ai/developers/model-capabilities/video/reference-to-video',
  ],
  resolutions: ['480p', '720p', '1080p'],
  minimum: 1,
  maximum: 15,
  referenceMaximum: { image: 14, audio: 3 },
  aspectRatios: ['source', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '5:2'],
  notices: [
    'Reference output is qualified only up to 720p. Preset voice references are a typed audio role, not arbitrary generic audio conditioning.',
  ],
});
defs['xai/grok-imagine-video-1.5']!.capabilities.frames.last = false;
video('xai/grok-imagine-video-1.5-lite', {
  sources: ['https://docs.x.ai/developers/model-capabilities/video/generation'],
  resolutions: ['480p', '720p', '1080p'],
  minimum: 1,
  maximum: 15,
  referenceMaximum: {},
  operations: ['text-to-video', 'image-to-video'],
  aspectRatios: ['source', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '5:2'],
  notices: [
    'Lite does not qualify reference voices, reference images, last-frame or keyframe modes; 1080p is upscaled.',
  ],
});
defs['xai/grok-imagine-video-1.5-lite']!.capabilities.frames.last = false;
video('xai/grok-imagine-video', {
  sources: [
    'https://docs.x.ai/developers/model-capabilities/video/editing',
    'https://docs.x.ai/developers/model-capabilities/video/generation',
  ],
  resolutions: ['480p', '720p'],
  minimum: 1,
  maximum: 15,
  referenceMaximum: { image: 7 },
  mix: true,
  operations: [...videoOps, 'video-edit', 'video-extend'],
  notices: [
    'Legacy edit/extend uses source-derived duration/dimensions; a requested override cannot be silently discarded. The latest 1.5 family is a different exact model.',
  ],
});
const openai = 'https://developers.openai.com/api/reference/resources/images/methods/generate';
for (const id of ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare'])
  image(id, {
    sources: [
      openai,
      'https://developers.openai.com/api/reference/resources/images/methods/edit',
      `https://developers.openai.com/api/docs/models/${id.slice('openai/'.length)}`,
    ],
    maxReferences: 16,
    countMaximum: 10,
    mask: true,
    quality: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    extra: ['background', 'complexity'],
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    promptMax: 32000,
    notices: [
      'GPT Image 2.6 Sunburst and Flare remain distinct variants with dedicated 2.6 output-token multipliers at low/medium quality and explicit complexity reasoning controls. Raster PNG/JPEG/WebP outputs are qualified.',
    ],
  });
for (const id of ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'])
  image(id, {
    sources: [openai, 'https://developers.openai.com/api/reference/resources/images/methods/edit'],
    maxReferences: 16,
    countMaximum: 10,
    mask: true,
    quality: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    extra: ['background'],
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    promptMax: 32000,
    notices: [
      'Masks, exact dimensions and format/background combinations require validation. Conditional xhigh/max quality support must be qualified for the selected route. Raw URL/base64 delivery choice remains broker-owned.',
    ],
  });
image('openai/gpt-image-2', {
  sources: [openai, 'https://developers.openai.com/api/reference/resources/images/methods/edit'],
  maxReferences: 16,
  countMaximum: 10,
  mask: true,
  quality: ['auto', 'low', 'medium', 'high'],
  extra: ['background'],
  aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
  promptMax: 32000,
  notices: [
    'Input fidelity is not a portable client control on this exact model. The 2.0 name is a catalog alias, not a different execution checkpoint.',
  ],
});
image('kling/kling-image-4.0', {
  sources: [
    'https://kling.ai/document-api/api/usage-guide/kling-image-4-0',
    'https://kling.ai/document-api/api/image/4-0/image-generation',
    'https://kling.ai/document-api/pricing/base/image',
    'https://fal.ai/models/kling/v4/text-to-image/api',
    'https://fal.ai/models/kling/v4/image-to-image/api',
  ],
  checkedAt: '2026-12-09',
  operations: ['text-to-image', 'image-edit'],
  resolutions: ['2K', '4K', '8K'],
  defaultResolution: '2K',
  maxReferences: 10,
  types: ['image'],
  countMaximum: 9,
  mask: false,
  extra: ['watermark'],
  aspectRatios: ['auto', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16'],
  promptMax: 50000,
  notices: [
    'Kling Image 4.0 supports 2K/4K/8K text-to-image and multi-reference image-edit (1–10 image references; 1–9 outputs in single mode) across official Kling AI Singapore and fal. Official Kling AI exposes optional watermark_info.enabled; fal omits watermark. With 8–10 references, prompt capacity narrows to 10,000 English (4,200 non-English) characters.',
  ],
});
image('google/nano-banana-3', {
  sources: [
    'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3',
    'https://ai.google.dev/gemini-api/docs/image-generation',
    'https://fal.ai/models/google/nano-banana-3/api',
    'https://fal.ai/models/google/nano-banana-3/edit/api',
    'https://fal.ai/models/google/nano-banana-3/upsample/api',
    'https://dev.pika.art/models/google/gemini-nano-banana-3/text-to-image/api',
    'https://replicate.com/google/nano-banana-3',
  ],
  checkedAt: '2026-12-09',
  operations: ['text-to-image', 'image-edit', 'image-upscale'],
  resolutions: ['1K', '2K', '4K', '8K'],
  defaultResolution: '1K',
  maxReferences: 14,
  types: ['image', 'video', 'document'],
  countMaximum: 4,
  mask: true,
  extra: ['background', 'thinkingLevel', 'systemPrompt', 'grounding'],
  aspectRatios: [
    'auto',
    'source',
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
    '4:1',
    '1:4',
    '8:1',
    '1:8',
  ],
  promptMax: 50000,
  notices: [
    'Gemini Nano Banana 3 supports 1K–8K text-to-image and image editing with native RGBA PNG transparency (background="transparent" requires PNG) and hard binary PNG masks on Google and fal, plus 2K–8K direct upsampling (image-upscale) on Google and fal. Video/PDF context and mask editing are route-specific; Pika and Replicate expose subsets of controls.',
  ],
});
image('google/nano-banana-2.1', {
  sources: [
    'https://aistudio.google.com/docs/image-generation',
    'https://fal.ai/models/google/nano-banana-2.1/edit/api',
  ],
  maxReferences: 14,
  types: ['image', 'document'],
  countMaximum: 4,
  extra: ['thinkingLevel', 'systemPrompt', 'grounding'],
  aspectRatios: [
    'auto',
    'source',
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
    '4:1',
    '1:4',
    '8:1',
    '1:8',
  ],
  notices: [
    'PDF context is route-specific. Native model thinking/grounding is not a generic provider URL option. A transparent prompt is not a native background-setting guarantee.',
  ],
});
image('google/nano-banana-pro', {
  sources: [
    'https://aistudio.google.com/docs/image-generation',
    'https://fal.ai/models/fal-ai/nano-banana-pro/edit/api',
  ],
  resolutions: ['1K', '2K', '4K'],
  maxReferences: 14,
  countMaximum: 4,
  extra: ['thinkingLevel', 'systemPrompt', 'grounding'],
  aspectRatios: [
    'auto',
    'source',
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
    '4:1',
    '1:4',
    '8:1',
    '1:8',
  ],
  promptMax: 50000,
  notices: [
    'Gemini 3 Pro Image (Nano Banana Pro) supports 1K, 2K and 4K generation and editing with high reasoning thinkingLevel.',
  ],
});
image('google/nano-banana-2', {
  sources: [
    'https://aistudio.google.com/docs/image-generation',
    'https://fal.ai/models/fal-ai/nano-banana-2/edit/api',
  ],
  resolutions: ['0.5K', '1K', '2K', '4K'],
  defaultResolution: '1K',
  maxReferences: 14,
  countMaximum: 4,
  extra: ['thinkingLevel', 'systemPrompt', 'grounding'],
  aspectRatios: [
    'auto',
    'source',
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
    '4:1',
    '1:4',
    '8:1',
    '1:8',
  ],
  promptMax: 50000,
  notices: [
    'Gemini 3.1 Flash Image (Nano Banana 2) supports 0.5K–4K generation and editing with minimal or high thinkingLevel.',
  ],
});
image('google/nano-banana-2-lite', {
  sources: [
    'https://aistudio.google.com/docs/image-generation',
    'https://fal.ai/models/google/nano-banana-2-lite/api',
  ],
  resolutions: ['1K'],
  defaultResolution: '1K',
  maxReferences: 14,
  types: ['image'],
  countMaximum: 4,
  extra: ['thinkingLevel', 'systemPrompt'],
  aspectRatios: [
    'auto',
    'source',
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
    '4:1',
    '1:4',
    '8:1',
    '1:8',
  ],
  promptMax: 50000,
  notices: [
    'Gemini 3.1 Flash Lite Image (Nano Banana 2 Lite) targets 1K output; Google Direct supports text-to-image and image editing, while fal exposes text-to-image.',
  ],
});
for (const [id, endpoint] of [
  ['minimax/h3-image', 'minimax/h3-image'],
  ['minimax/h3-image-highspeed', 'minimax/h3-image/highspeed'],
] as const)
  image(id, {
    sources: [
      'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
      'https://platform.minimax.io/docs/api-reference/image-generation-h3-edits',
      `https://fal.ai/models/${endpoint}/text-to-image/api`,
    ],
    resolutions: ['1K', '2K', '4K'],
    defaultResolution: '2K',
    maxReferences: 16,
    countMaximum: 10,
    extra: ['promptExpansion'],
    aspectRatios: [
      'auto',
      'source',
      '21:9',
      '20:9',
      '5:2',
      '2:1',
      '16:9',
      '3:2',
      '7:5',
      '4:3',
      '5:4',
      '1:1',
      '4:5',
      '3:4',
      '5:7',
      '2:3',
      '9:16',
      '1:2',
      '9:20',
      '9:21',
    ],
    promptMax: 32000,
    notices: [
      'MiniMax H3 Image and Highspeed are distinct variants supporting 1K–4K tiers, custom dimensions up to 20MP, 1–10 outputs and 1–16 edit references. Prompt enhancement is configurable on text-to-image and always active on edits.',
    ],
  });
image('bfl/flux-3-image', {
  sources: [
    'https://docs.bfl.ai/flux_3/flux3_image_generate',
    'https://fal.ai/models/blackforestlabs/flux-3/text-to-image/api',
  ],
  resolutions: ['768sq', '1K', '1.5K', '2K', '4K'],
  defaultResolution: '1K',
  maxReferences: 10,
  countMaximum: 1,
  extra: ['promptExpansion'],
  aspectRatios: [
    'auto',
    'source',
    '21:9',
    '2:1',
    '16:9',
    '3:2',
    '7:5',
    '4:3',
    '5:4',
    '1:1',
    '4:5',
    '3:4',
    '5:7',
    '2:3',
    '9:16',
    '1:2',
    '9:21',
  ],
  notices: [
    'FLUX 3 Image supports 768sq–4K resolution tiers, PNG/JPEG output and up to 10 edit references.',
  ],
});
image('bfl/flux-3-klein', {
  sources: [
    'https://docs.bfl.ai/flux_3/flux3_image_klein',
    'https://fal.ai/models/blackforestlabs/flux-3/klein/text-to-image/api',
  ],
  resolutions: ['768sq', '1K', '1.5K', '2K', '4K'],
  defaultResolution: '1K',
  maxReferences: 10,
  countMaximum: 4,
  extra: ['promptExpansion'],
  aspectRatios: [
    'auto',
    'source',
    '21:9',
    '2:1',
    '16:9',
    '3:2',
    '7:5',
    '4:3',
    '5:4',
    '1:1',
    '4:5',
    '3:4',
    '5:7',
    '2:3',
    '9:16',
    '1:2',
    '9:21',
  ],
  notices: [
    'FLUX 3 Klein is a distinct 5.6B open-weights variant supporting 768sq–4K on official BFL (1K–4K on fal), 1–4 outputs, custom dimensions and up to 10 edit references.',
  ],
});
image('xai/grok-imagine-image-2.0', {
  sources: [
    'https://docs.x.ai/developers/model-capabilities/images/generation',
    'https://docs.x.ai/developers/model-capabilities/images/editing',
  ],
  resolutions: ['1K', '1.5K', '2K'],
  maxReferences: 5,
  countMaximum: 10,
  quality: ['auto', 'low', 'medium'],
  aspectRatios: [
    'auto',
    'source',
    '2:1',
    '20:9',
    '19.5:9',
    '16:9',
    '4:3',
    '3:2',
    '1:1',
    '2:3',
    '3:4',
    '9:16',
    '9:19.5',
    '9:20',
    '1:2',
    '21:9',
    '5:2',
  ],
  notices: [
    '1.5K and maximum count differ across schema/guide channels. Quality-model retirement is not proof that the quality argument was retired. Delivery URL versus base64 is broker-owned.',
  ],
});
image('bytedance/seedream-5.5', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-5',
    'https://fal.ai/models/bytedance/seedream/v5.5/edit/api',
  ],
  resolutions: ['1K', '1.5K', '2K'],
  maxReferences: 10,
  countMaximum: 6,
  extra: ['background', 'watermark'],
  aspectRatios: ['auto', '21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16'],
  promptMax: 4000,
  notices: [
    'Named resolution tiers are 1K, 1.5K, and 2K (custom pixel size up to 8,294,400 px is also accepted on BytePlus and fal). An edit takes up to 10 references. Native BytePlus synchronous generation returns one image, and fal v5.5 returns 1–6.',
  ],
});
image('bytedance/seedream-5.0-pro', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-pro',
    'https://fal.ai/models/bytedance/seedream/v5/pro/edit/api',
  ],
  resolutions: ['1K', '1.5K', '2K'],
  maxReferences: 10,
  extra: ['background', 'watermark', 'promptExpansion'],
  aspectRatios: ['auto', 'source', '21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16'],
  promptMax: 4000,
  notices: [
    'Transparent output needs one reference image and PNG. Some wrappers silently retain only the last ten references; OpenGen rejects overflow.',
  ],
});
image('bytedance/seedream-5.0-flash', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-flash',
    'https://fal.ai/models/bytedance/seedream/v5/flash/edit/api',
  ],
  resolutions: ['1K', '1.5K', '2K'],
  maxReferences: 10,
  countMaximum: 6,
  extra: ['background', 'watermark'],
  aspectRatios: ['auto', '1:1', '4:3', '3:4', '16:9', '9:16'],
  promptMax: 4000,
  notices: [
    'Fast Seedream 5.0 release; native BytePlus returns one image synchronously while both native BytePlus and fal v5/flash accept up to 10 edit references. Atlas Cloud delivers 1K at the 1.5K size, for the same price.',
  ],
});
image('bytedance/seedream-5.0-lite', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-lite',
    'https://fal.ai/models/bytedance/seedream/v5/lite/edit/api',
  ],
  resolutions: ['2K', '3K', '4K'],
  defaultResolution: '2K',
  maxReferences: 14,
  countMaximum: 6,
  extra: ['watermark'],
  aspectRatios: ['auto', '1:1', '4:3', '3:4', '16:9', '9:16'],
  promptMax: 4000,
  notices: [
    'Seedream 5.0 Lite operates in the high-resolution 2K–4K pixel range (3,686,400–16,777,216 pixels); 1K is not supported. Native BytePlus accepts up to 14 edit references while fal v5/lite accepts up to 10.',
  ],
});
image('bytedance/seedream-4.5', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-4-5',
    'https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/edit/api',
  ],
  resolutions: ['2K', '4K'],
  defaultResolution: '2K',
  maxReferences: 14,
  countMaximum: 6,
  extra: ['watermark'],
  aspectRatios: ['auto', '1:1', '4:3', '3:4', '16:9', '9:16'],
  promptMax: 4000,
  notices: [
    'Seedream 4.5 supports 2K and 4K tiers; native BytePlus returns fixed JPEG output while fal v4.5 exposes seed without watermark or format controls.',
  ],
});
image('bytedance/seedream-4.0', {
  sources: [
    'https://docs.byteplus.com/en/docs/modelark/seedream-4-0',
    'https://fal.ai/models/fal-ai/bytedance/seedream/v4/edit/api',
  ],
  resolutions: ['1K', '2K', '4K'],
  maxReferences: 14,
  countMaximum: 6,
  extra: ['watermark'],
  aspectRatios: ['auto', '1:1', '4:3', '3:4', '16:9', '9:16'],
  promptMax: 4000,
  notices: [
    'Seedream 4.0 supports 1K, 2K and 4K tiers; native BytePlus returns fixed JPEG output while fal v4 exposes seed without watermark or format controls.',
  ],
});
for (const [id, verification] of [
  ['qwen/image-2.1', 'weights-only'],
  ['qwen/image-2.1-turbo', 'documented'],
  ['alibaba/qwen-image-2.1-pro', 'documented'],
  ['alibaba/qwen-image-3.0-pro', 'documented'],
] as const)
  image(id, {
    sources: [
      'https://www.alibabacloud.com/help/en/model-studio/qwen-image-generation-and-editing-api-reference',
      'https://github.com/QwenLM/Qwen-Image-2.1',
    ],
    resolutions: id.includes('3.0') ? ['1K', '2K'] : ['1K', '2K', '4K'],
    maxReferences: id.includes('3.0') ? 3 : 10,
    extra: verification === 'weights-only' ? [] : ['promptExtend', 'thinking', 'watermark'],
    aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
    verification,
    notices: [
      ...(verification === 'documented' && id !== 'alibaba/qwen-image-3.0-pro'
        ? [
            'Qwen Image 2.1 has no negative prompt. Say what to avoid in the prompt, or use alibaba/qwen-image-3.0-pro.',
          ]
        : []),
      'Published weights do not establish a hosted offering. Base/Turbo/hosted Pro identities differ. Prompt-guided RGBA is not a native background-control guarantee. Regional model access must be independently qualified.',
    ],
  });
image('fal/qwen-image-3', {
  sources: [
    'https://fal.ai/models/alibaba/qwen-image-3/text-to-image/api',
    'https://fal.ai/models/alibaba/qwen-image-3/edit/api',
  ],
  resolutions: ['1K', '2K'],
  maxReferences: 3,
  countMaximum: 4,
  extra: ['promptExtend'],
  aspectRatios: ['auto', 'source', '1:1', '4:3', '3:4', '16:9', '9:16'],
  notices: [
    'fal hosts this endpoint as alibaba/qwen-image-3 without disclosing the exact upstream checkpoint suffix; it remains separate from alibaba/qwen-image-3.0-pro until equivalence is confirmed.',
  ],
});

for (const id of [
  'kling/kling-4.0',
  'kling/kling-4.0-flash',
  'minimax/h3-highspeed',
  'minimax/h3-lite',
  'google/gemini-omni-1.1-flash',
  'google/gemini-omni-1.2-flash',
  'bfl/flux-3-video',
  'xai/grok-imagine-video-1.5',
  'xai/grok-imagine-video-1.5-lite',
  'xai/grok-imagine-video',
])
  defs[id]!.commonArguments = defs[id]!.commonArguments.filter((field) => field !== 'seed');
for (const id of [
  'minimax/h3',
  'minimax/h3-highspeed',
  'minimax/h3-lite',
  'minimax/h3-max',
  'fal/h3-max-turbo',
  'pika/h3-flex',
])
  defs[id]!.capabilities.audio = 'always-on';
for (const [id, model] of Object.entries(defs))
  if (model.modality === 'image') {
    const qwen = id.includes('qwen');
    const qwen21Hosted = id === 'qwen/image-2.1-turbo' || id === 'alibaba/qwen-image-2.1-pro';
    const gpt = id.startsWith('openai/');
    const grok = id.startsWith('xai/');
    const minimaxImage = id.startsWith('minimax/h3-image');
    model.commonArguments = model.commonArguments.filter((field) =>
      field === 'negativePrompt'
        ? qwen && !qwen21Hosted
        : field === 'quality'
          ? gpt || grok
          : field === 'size'
            ? id !== 'bfl/flux-3-image' &&
              id !== 'kling/kling-image-4.0' &&
              id !== 'xai/grok-imagine-image-2.0' &&
              !id.startsWith('google/nano-banana-')
            : field === 'outputFormat'
              ? id !== 'kling/kling-image-4.0' &&
                id !== 'bytedance/seedream-4.0' &&
                id !== 'bytedance/seedream-4.5' &&
                id !== 'alibaba/qwen-image-3.0-pro' &&
                !qwen21Hosted
              : field === 'seed'
                ? qwen ||
                  id.startsWith('google/nano-banana-') ||
                  id === 'bfl/flux-3-klein' ||
                  id === 'bytedance/seedream-4.5' ||
                  id === 'bytedance/seedream-4.0'
                : field === 'outputCompression'
                  ? gpt || minimaxImage
                  : true,
    );
  }

defs['clarity/clarity-upscaler'] = {
  modality: 'image',
  operations: ['image-upscale'],
  commonArguments: ['references', 'prompt', 'negativePrompt', 'outputFormat', 'seed'],
  modelSpecificArguments: ['scale', 'strength'],
  defaults: { scale: 2 },
  capabilities: {
    resolutions: [],
    aspectRatios: [],
    references: { types: ['image'], maximum: { image: 1 }, totalMaximum: 1 },
    frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
    frameReferenceMix: false,
    audio: 'unsupported',
    countMaximum: 1,
  },
  promptRequired: false,
  promptMaximum: 4000,
  verification: 'documented',
  sources: [
    source('https://fal.ai/models/fal-ai/clarity-upscaler', '2026-12-01'),
    source('https://github.com/philz1337x/clarity-upscaler', '2026-12-01'),
  ],
  notices: [
    'Documented image-upscale schema derived from fal-ai/clarity-upscaler. Output dimensions scale with the input image and scale factor; megapixel billing is not flat per image.',
  ],
};

defs['bria/remove-background'] = {
  modality: 'image',
  operations: ['background-remove'],
  commonArguments: ['references', 'outputFormat'],
  modelSpecificArguments: [],
  defaults: { outputFormat: 'png' },
  capabilities: {
    resolutions: [],
    aspectRatios: [],
    references: { types: ['image'], maximum: { image: 1 }, totalMaximum: 1 },
    frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
    frameReferenceMix: false,
    audio: 'unsupported',
    countMaximum: 1,
  },
  promptRequired: false,
  promptMaximum: null,
  verification: 'documented',
  sources: [
    source('https://fal.ai/models/fal-ai/bria/background/remove', '2026-12-01'),
    source('https://replicate.com/bria/remove-background', '2026-12-01'),
  ],
  notices: [
    'Documented background-removal schema for BRIA RMBG 2.0 across fal and Replicate. Produces an alpha-capable cutout (PNG or WebP); open weights are CC BY-NC 4.0 while partner APIs include commercial usage under provider terms.',
  ],
};

defs['openai/gpt-4o-mini-tts'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed', 'systemPrompt'],
  defaults: { outputFormat: 'mp3' },
  capabilities: {
    resolutions: [],
    aspectRatios: [],
    references: { types: [], maximum: {} },
    frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
    frameReferenceMix: false,
    audio: 'always-on',
    countMaximum: 1,
  },
  promptRequired: true,
  promptMaximum: 4096,
  verification: 'documented',
  sources: [source('https://developers.openai.com/api/docs/models/gpt-4o-mini-tts', '2026-12-01')],
  notices: [
    'Documented OpenAI text-to-speech schema (/v1/audio/speech). Billing is token-based ($0.60 / 1M text input tokens + $12.00 / 1M audio output tokens); no flat per-request price is qualified.',
  ],
};

defs['minimax/speech-02-hd'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: {
    resolutions: [],
    aspectRatios: [],
    references: { types: [], maximum: {} },
    frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
    frameReferenceMix: false,
    audio: 'always-on',
    countMaximum: 1,
  },
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://platform.minimax.io/docs/pricing/overview', '2026-12-01'),
    source('https://fal.ai/models/fal-ai/minimax/speech-02-hd', '2026-12-01'),
  ],
  notices: [
    'Documented MiniMax Speech-02 HD text-to-speech schema across MiniMax and fal. Character-based billing ($0.10 / 1,000 characters); live execution and settled billing remain unverified.',
  ],
};

const audioCapabilities = {
  resolutions: [] as string[],
  aspectRatios: [] as string[],
  references: { types: [] as ('image' | 'video' | 'audio' | 'document')[], maximum: {} },
  frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
  frameReferenceMix: false,
  audio: 'always-on' as const,
  countMaximum: 1,
};

defs['alibaba/cosyvoice-v3-flash'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat', 'references'],
  modelSpecificArguments: ['voice', 'speed', 'seed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: {
    ...structuredClone(audioCapabilities),
    references: { types: ['audio'], maximum: { audio: 1 }, totalMaximum: 1 },
  },
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-flash', '2026-12-09'),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-websocket-api',
      '2026-12-18',
    ),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-tts-http-api',
      '2026-12-09',
    ),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/voice-clone-design-http-api',
      '2026-12-11',
    ),
  ],
  notices: [
    'Documented Alibaba Cloud Model Studio CosyVoice-v3-Flash TTS schema across Singapore International WebSocket ($0.013 / 1k chars) and China Beijing HTTP ($0.014335 / 1k chars). Supports optional single-clip reference audio voice cloning via free ephemeral Model Studio voice-enrollment (mutually exclusive with voice). Live execution and settled billing remain unverified.',
  ],
};

defs['alibaba/cosyvoice-v3-plus'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat', 'references'],
  modelSpecificArguments: ['voice', 'speed', 'seed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: {
    ...structuredClone(audioCapabilities),
    references: { types: ['audio'], maximum: { audio: 1 }, totalMaximum: 1 },
  },
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-plus', '2026-12-09'),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-websocket-api',
      '2026-12-18',
    ),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-tts-http-api',
      '2026-12-09',
    ),
    source(
      'https://www.alibabacloud.com/help/en/model-studio/voice-clone-design-http-api',
      '2026-12-11',
    ),
  ],
  notices: [
    'Documented Alibaba Cloud Model Studio CosyVoice-v3-Plus TTS schema across Singapore International WebSocket ($0.026 / 1k chars) and China Beijing HTTP ($0.028671 / 1k chars rounded upward). System voices for cosyvoice-v3-plus are longanyang and longanhuan; also supports optional single-clip reference audio voice cloning via free ephemeral Model Studio voice-enrollment (mutually exclusive with voice). Live execution and settled billing remain unverified.',
  ],
};

defs['qwen/qwen3-tts-flash'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt'],
  modelSpecificArguments: ['voice'],
  defaults: {},
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 600,
  verification: 'documented',
  sources: [
    source('https://www.alibabacloud.com/help/en/model-studio/qwen-tts-api', '2026-12-09'),
    source('https://www.alibabacloud.com/help/en/model-studio/model-pricing', '2026-12-09'),
  ],
  notices: [
    'Documented Alibaba Cloud Model Studio Qwen3-TTS-Flash non-realtime HTTP schema (max 600 characters per request; WAV audio URL output) across Singapore ($0.01 / 1k chars) and Beijing ($0.011469 / 1k chars rounded upward). Live execution and settled billing remain unverified.',
  ],
};

defs['qwen/qwen3-tts'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'references'],
  modelSpecificArguments: ['voice', 'systemPrompt'],
  defaults: {},
  capabilities: {
    ...structuredClone(audioCapabilities),
    references: { types: ['audio'], maximum: { audio: 1 }, totalMaximum: 1 },
  },
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [source('https://replicate.com/qwen/qwen3-tts', '2026-12-11')],
  notices: [
    'Documented Replicate open-weights Qwen3-TTS schema (Apache-2.0 weights; $0.02 / 1,000 input characters). Supports preset voice synthesis (custom_voice) and optional single-clip reference audio voice cloning (voice_clone, mutually exclusive with voice). Kept distinct from hosted Qwen3-TTS Flash; live execution and settled billing remain unverified.',
  ],
};

defs['xai/grok-tts'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 60_000,
  verification: 'documented',
  sources: [
    source('https://docs.x.ai/developers/model-capabilities/audio/text-to-speech', '2026-12-09'),
    source('https://fal.ai/models/xai/tts/v1', '2026-12-09'),
  ],
  notices: [
    'For an existing authorized custom voice ID, pin the direct xAI route and use a provider account with access to that voice. This operation does not enroll voices.',
    'Documented xAI Grok TTS schema across xAI (/v1/tts, up to 60,000 characters) and fal (xai/tts/v1, up to 15,000 characters), both published at $0.015 / 1,000 characters. Live execution and settled billing remain unverified.',
  ],
};

defs['minimax/speech-2.8-hd'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://platform.minimax.io/docs/api-reference/speech-t2a-http', '2026-12-09'),
    source('https://fal.ai/models/fal-ai/minimax/speech-2.8-hd', '2026-12-09'),
    source(
      'https://dev.pika.art/models/minimax/minimax-speech-2.8-hd/text-to-speech',
      '2026-12-09',
    ),
    source('https://replicate.com/minimax/speech-2.8-hd', '2026-12-09'),
  ],
  notices: [
    'Documented MiniMax Speech 2.8 HD schema across MiniMax ($0.10/1k), fal ($0.10/1k), Pika ($0.085/1k), and Replicate ($0.10/1k). Live execution and settled billing remain unverified.',
  ],
};

defs['minimax/speech-2.8-turbo'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://platform.minimax.io/docs/api-reference/speech-t2a-http', '2026-12-09'),
    source('https://fal.ai/models/fal-ai/minimax/speech-2.8-turbo', '2026-12-09'),
    source(
      'https://dev.pika.art/models/minimax/minimax-speech-2.8-turbo/text-to-speech',
      '2026-12-09',
    ),
    source('https://replicate.com/minimax/speech-2.8-turbo', '2026-12-09'),
  ],
  notices: [
    'Documented MiniMax Speech 2.8 Turbo schema across MiniMax ($0.06/1k), fal ($0.06/1k), Pika ($0.051/1k), and Replicate ($0.06/1k). Live execution and settled billing remain unverified.',
  ],
};

defs['bytedance/seed-tts-3.0'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed', 'systemPrompt'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source(
      'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3-0-http-streaming',
      '2026-12-09',
    ),
    source('https://fal.ai/models/bytedance/seed-tts/v3', '2026-12-09'),
  ],
  notices: [
    'Documented ByteDance Seed TTS 3.0 schema across BytePlus Voice (Singapore and Europe) and fal ($0.02 / 1,000 characters). Supports inline audio tags and delivery instructions; Chinese characters count as 2 characters on BytePlus. Live execution and settled billing remain unverified.',
  ],
};

defs['bytedance/seed-audio-1.5'] = {
  modality: 'audio',
  operations: ['text-to-audio', 'text-to-speech'],
  commonArguments: ['prompt', 'outputFormat', 'references'],
  modelSpecificArguments: ['speed', 'watermark'],
  defaults: { outputFormat: 'mp3' },
  capabilities: {
    ...structuredClone(audioCapabilities),
    references: { types: ['audio', 'image'], maximum: { audio: 6, image: 1 }, totalMaximum: 6 },
  },
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://docs.byteplus.com/en/docs/ModelArk/seed-audio-1-5', '2026-12-11'),
    source('https://docs.byteplus.com/en/docs/ModelArk/generate-audio-api', '2026-12-11'),
    source('https://fal.ai/seed-audio-1.5', '2026-12-21'),
    source('https://fal.ai/models/bytedance/seed-audio-1.5/text-to-audio', '2026-12-11'),
  ],
  notices: [
    'Use text-to-audio for dialogue, music, ambience and sound effects in one mixed track. Generate separate tracks with separate prompts. Existing text-to-speech requests remain supported.',
    'Documented ByteDance Seed Audio 1.5 multimodal audio synthesis schema across official BytePlus ModelArk Singapore (dola-seed-audio-1-5-261128) and fal (bytedance/seed-audio-1.5/text-to-audio) at $0.15 / minute ($0.0025 / output-second), up to 6 minutes per request. Supports zero-shot voice cloning from 1–6 reference audio clips (2–30s WAV/MP3 each, <= 15 MB) or 1 reference image (mutually exclusive with audio references). Live execution and settled billing remain unverified.',
  ],
};

defs['elevenlabs/eleven-v4'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 100_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/changelog', '2026-12-22'),
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://docs.dev.runwayml.com/guides/models/', '2026-12-09'),
    source('https://fal.ai/models/elevenlabs/tts/eleven-v4', '2026-12-09'),
    source('https://dev.pika.art/models/elevenlabs/eleven-v4/text-to-speech', '2026-12-09'),
  ],
  notices: [
    'Official ElevenLabs Eleven v4 route ($0.08/1k; standard preset voices, MP3) was live-verified on 2026-12-14. The 100,000 character limit is documented. Runway ($0.05/1k; max 2,500 chars), fal ($0.08/1k; max 5,000 chars), and Pika ($0.084/1k; max 10,000 chars), and Atlas Cloud (max 10,000 chars) remain documented.',
  ],
};

defs['elevenlabs/eleven-v4-turbo'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 100_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/changelog', '2026-12-22'),
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://docs.dev.runwayml.com/guides/models/', '2026-12-09'),
    source('https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo', '2026-12-09'),
    source('https://dev.pika.art/models/elevenlabs/eleven-v4-turbo/text-to-speech', '2026-12-09'),
  ],
  notices: [
    'Official ElevenLabs Eleven v4 Turbo route ($0.04/1k; standard preset voices, MP3) was live-verified on 2026-12-14. The 100,000 character limit is documented. Runway ($0.03/1k; max 2,500 chars), fal ($0.04/1k; max 5,000 chars), and Pika ($0.042/1k; max 10,000 chars), and Atlas Cloud (max 10,000 chars) remain documented.',
  ],
};

defs['elevenlabs/eleven-v3'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 5_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://fal.ai/models/fal-ai/elevenlabs/tts/eleven-v3', '2026-12-09'),
    source('https://docs.dev.runwayml.com/guides/models/', '2026-12-09'),
  ],
  notices: [
    'Official ElevenLabs Eleven v3 route ($0.08/1k; max 5,000 chars; standard preset voices, MP3) is live-verified (2026-12-14); fal ($0.10/1k) and Runway ($0.20/1k) remain documented.',
  ],
};

defs['elevenlabs/multilingual-v2'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 10_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2', '2026-12-09'),
    source(
      'https://dev.pika.art/models/elevenlabs/eleven-multilingual-v2/text-to-speech',
      '2026-12-09',
    ),
    source('https://docs.dev.runwayml.com/guides/models/', '2026-12-09'),
  ],
  notices: [
    'Official ElevenLabs Eleven Multilingual v2 route ($0.08/1k; max 10,000 chars; standard preset voices, MP3, speed 0.7–1.2) is live-verified (2026-12-14); fal ($0.10/1k; max 5,000 chars), Pika ($0.105/1k; max 10,000 chars), and Runway ($0.20/1k; max 1,000 chars) remain documented.',
  ],
};

defs['elevenlabs/turbo-v2.5'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 40_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5', '2026-12-09'),
    source('https://dev.pika.art/models/elevenlabs/eleven-turbo-v2-5/text-to-speech', '2026-12-09'),
  ],
  notices: [
    'Official ElevenLabs Eleven Turbo v2.5 route ($0.04/1k; max 40,000 chars; standard preset voices, MP3, speed 0.7–1.2) is live-verified (2026-12-14); fal ($0.05/1k; max 5,000 chars) and Pika ($0.053/1k; max 40,000 chars) remain documented.',
  ],
};

defs['elevenlabs/flash-v2.5'] = {
  modality: 'audio',
  operations: ['text-to-speech'],
  commonArguments: ['prompt', 'outputFormat'],
  modelSpecificArguments: ['voice', 'speed'],
  defaults: { outputFormat: 'mp3' },
  capabilities: structuredClone(audioCapabilities),
  promptRequired: true,
  promptMaximum: 40_000,
  verification: 'documented',
  sources: [
    source('https://elevenlabs.io/docs/overview/models', '2026-12-14'),
    source('https://elevenlabs.io/docs/api-reference/text-to-speech/convert', '2026-12-14'),
    source('https://elevenlabs.io/pricing/api', '2026-12-14'),
  ],
  notices: [
    'Official ElevenLabs Eleven Flash v2.5 ultra-low-latency text-to-speech route ($0.04/1k; max 40,000 chars; standard preset voices, MP3, speed 0.7–1.2) is live-verified (2026-12-14).',
  ],
};

// === 3D Generation & Post-Processing Models (modality: '3d', verified 2026-12-16) ===
const threeDCheckedAt = '2026-12-16';
const baseThreeDCapabilities: GenerationCapabilities = {
  resolutions: [],
  aspectRatios: [],
  references: { types: [], maximum: {} },
  frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
  frameReferenceMix: false,
  audio: 'unsupported',
  countMaximum: 1,
};

function mesh3d(
  id: string,
  options: {
    operations: readonly Operation[];
    commonArguments: readonly (keyof GenerationArguments)[];
    modelSpecificArguments?: readonly (keyof GenerationArguments)[];
    defaults?: GenerationArguments;
    resolutions?: readonly string[];
    maxImageRefs?: number;
    geometryQuality?: GenerationCapabilities['geometryQuality'];
    topology?: GenerationCapabilities['topology'];
    faceCount?: GenerationCapabilities['faceCount'];
    texture?: boolean;
    pbr?: boolean;
    textureResolution?: GenerationCapabilities['textureResolution'];
    symmetry?: GenerationCapabilities['symmetry'];
    pose?: GenerationCapabilities['pose'];
    promptRequired?: boolean;
    promptMaximum?: number | null;
    sources: readonly string[];
    notices: readonly string[];
  },
) {
  const maxImages = options.maxImageRefs ?? 0;
  defs[id] = {
    modality: '3d',
    operations: options.operations,
    commonArguments: options.commonArguments,
    modelSpecificArguments: options.modelSpecificArguments ?? [],
    defaults: options.defaults ?? { outputFormat: 'glb' },
    capabilities: {
      ...structuredClone(baseThreeDCapabilities),
      ...(options.resolutions ? { resolutions: [...options.resolutions] } : {}),
      references:
        maxImages > 0
          ? { types: ['image'], maximum: { image: maxImages }, totalMaximum: maxImages }
          : { types: [], maximum: {} },
      ...(options.geometryQuality ? { geometryQuality: options.geometryQuality } : {}),
      ...(options.topology ? { topology: options.topology } : {}),
      ...(options.faceCount ? { faceCount: options.faceCount } : {}),
      ...(options.texture !== undefined ? { texture: options.texture } : {}),
      ...(options.pbr !== undefined ? { pbr: options.pbr } : {}),
      ...(options.textureResolution ? { textureResolution: options.textureResolution } : {}),
      ...(options.symmetry ? { symmetry: options.symmetry } : {}),
      ...(options.pose ? { pose: options.pose } : {}),
    },
    promptRequired: options.promptRequired ?? false,
    promptMaximum: options.promptMaximum ?? null,
    verification: 'documented',
    sources: options.sources.map((url) => source(url, threeDCheckedAt)),
    notices: options.notices,
  };
}

mesh3d('tripo/tripo-h3.5', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['geometryQuality', 'faceCount', 'texture', 'pbr', 'textureResolution'],
  defaults: {
    outputFormat: 'glb',
    geometryQuality: 'standard',
    texture: true,
    pbr: true,
    textureResolution: '1024',
  },
  maxImageRefs: 4,
  geometryQuality: ['standard', 'high'],
  faceCount: { minimum: 1_000, maximum: 5_000_000 },
  texture: true,
  pbr: true,
  textureResolution: ['1024', '2048', '8192'],
  promptMaximum: 1_024,
  sources: [
    'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
    'https://fal.ai/models/tripo3d/h3.5/image-to-3d',
    'https://fal.ai/models/tripo3d/h3.5/multiview-to-3d',
  ],
  notices: [
    'Documented Tripo H3.5 3D generation schema on fal (text-to-3d, single-view image-to-3d, and 2–4 view multi-view via references). Supports up to 5M faces, 8K (8192) textures, and detailed geometry (+$0.15). Live execution remains unverified.',
  ],
});

mesh3d('tripo/tripo-h3.1', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: [
    'geometryQuality',
    'topology',
    'faceCount',
    'texture',
    'pbr',
    'textureResolution',
  ],
  defaults: {
    outputFormat: 'glb',
    geometryQuality: 'standard',
    topology: 'triangle',
    texture: true,
    pbr: true,
    textureResolution: '1024',
  },
  maxImageRefs: 4,
  geometryQuality: ['standard', 'high'],
  topology: ['triangle'],
  faceCount: { minimum: 1_000, maximum: 2_000_000 },
  texture: true,
  pbr: true,
  textureResolution: ['1024', '2048'],
  promptMaximum: 1_024,
  sources: [
    'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
    'https://fal.ai/models/tripo3d/h3.1/image-to-3d',
    'https://docs.dev.runwayml.com/guides/models/',
  ],
  notices: [
    'Documented Tripo H3.1 3D generation schema across fal and Runway (text-to-3d and 1–4 view image-to-3d). Restricted to triangle topology so verified output remains glTF 2.0 binary (.glb). Live execution remains unverified.',
  ],
});

mesh3d('meshy/meshy-7.5', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat'],
  modelSpecificArguments: [
    'geometryQuality',
    'topology',
    'faceCount',
    'texture',
    'pbr',
    'textureResolution',
    'pose',
  ],
  defaults: {
    outputFormat: 'glb',
    geometryQuality: 'standard',
    texture: true,
    pbr: false,
    textureResolution: '4096',
  },
  maxImageRefs: 4,
  geometryQuality: ['standard', 'high'],
  topology: ['triangle', 'quad'],
  faceCount: { minimum: 100, maximum: 300_000 },
  texture: true,
  pbr: true,
  textureResolution: ['2048', '4096', '8192'],
  pose: ['default', 'a-pose', 't-pose'],
  promptMaximum: 1_024,
  sources: [
    'https://fal.ai/models/meshy/v7.5/text-to-3d',
    'https://fal.ai/models/meshy/v7.5/image-to-3d',
    'https://fal.ai/models/meshy/v7.5/multi-image-to-3d',
  ],
  notices: [
    'Documented Meshy 7.5 3D generation schema on fal (text-to-3d and 1–4 view image-to-3d). Untextured $0.80, textured 2K/4K $1.20 (PBR included), 8K $1.40, high geometry +$0.20. Live execution remains unverified.',
  ],
});

mesh3d('meshy/meshy-7-retexture', {
  operations: ['3d-retexture'],
  commonArguments: ['sourceMesh', 'prompt', 'references', 'outputFormat'],
  modelSpecificArguments: ['textureResolution', 'pbr'],
  defaults: { outputFormat: 'glb', textureResolution: '4096', pbr: false },
  maxImageRefs: 1,
  pbr: true,
  textureResolution: ['2048', '4096', '8192'],
  promptMaximum: 1_024,
  sources: ['https://fal.ai/models/meshy/v7/retexture'],
  notices: [
    'Documented Meshy 7 Retexture 3D-to-3D schema on fal: requires sourceMesh (.glb) plus either a text style prompt or 1 reference image ($0.30 at 2K/4K, $0.45 at 8K; PBR included). Live execution remains unverified.',
  ],
});

mesh3d('meshy/meshy-rigging', {
  operations: ['3d-rig'],
  commonArguments: ['sourceMesh', 'outputFormat'],
  defaults: { outputFormat: 'glb' },
  sources: ['https://fal.ai/models/meshy/rigging'],
  notices: [
    'Documented Meshy Rigging 3D-to-3D schema on fal: accepts a source .glb humanoid mesh and outputs a rigged .glb character ($0.20 flat). Live execution remains unverified.',
  ],
});

mesh3d('bytedance/seed3d-3.0', {
  operations: ['image-to-3d', '3d-retexture'],
  commonArguments: ['references', 'sourceMesh', 'outputFormat'],
  modelSpecificArguments: ['geometryQuality', 'faceCount', 'texture', 'textureResolution'],
  defaults: {
    outputFormat: 'glb',
    geometryQuality: 'standard',
    texture: true,
    textureResolution: '4096',
  },
  maxImageRefs: 6,
  geometryQuality: ['draft', 'standard', 'high', 'ultra'],
  faceCount: { minimum: 10_000, maximum: 2_500_000 },
  texture: true,
  textureResolution: ['4096', '8192'],
  sources: [
    'https://fal.ai/models/bytedance/seed3d/v3',
    'https://fal.ai/models/bytedance/seed3d/v3/texture',
  ],
  notices: [
    'Documented ByteDance Seed3D 3.0 schema on fal supporting 1–6 view image-to-3d and 3d-retexture (sourceMesh <= 100 MB). Token-billed at $0.012 / 1K tokens (~$0.504 default standard+4K; ~$0.288 4K retexture) with a 15% conservative managed hold settled against FAL_BILLING_KEY usage. Live execution remains unverified.',
  ],
});

mesh3d('tencent/hunyuan-3d-3.6', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat'],
  modelSpecificArguments: ['faceCount', 'texture', 'pbr', 'textureResolution'],
  defaults: { outputFormat: 'glb', texture: true, pbr: false },
  maxImageRefs: 8,
  faceCount: { minimum: 1_000, maximum: 2_000_000 },
  texture: true,
  pbr: true,
  textureResolution: ['2048', '4096', '8192'],
  promptMaximum: 1_024,
  sources: [
    'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
    'https://fal.ai/models/hunyuan-3d/v3.6/image-to-3d',
    'https://replicate.com/tencent/hunyuan-3d-3.6',
  ],
  notices: [
    'Documented Tencent Hunyuan 3D 3.6 across fal (1–8 views, up to 2M faces, 2K/4K/8K textures; $0.60–$2.00) and Replicate (single view, 40K–1.5M faces; $0.30–$0.90). Output .glb meshes may reach ~70 MB. Live execution remains unverified.',
  ],
});

mesh3d('tencent/hunyuan-3d-3.1-pro', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['faceCount', 'texture', 'pbr'],
  defaults: { outputFormat: 'glb', texture: true, pbr: false },
  maxImageRefs: 8,
  faceCount: { minimum: 40_000, maximum: 1_500_000 },
  texture: true,
  pbr: true,
  promptMaximum: 1_024,
  sources: [
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/image-to-3d',
    'https://docs.dev.runwayml.com/guides/models/',
    'https://replicate.com/tencent/hunyuan-3d-3.1',
  ],
  notices: [
    'Documented Tencent Hunyuan 3D 3.1 Pro across fal ($0.375–$0.825, 1–8 views), Runway ($0.38–$0.83, 1–8 views), and Replicate ($0.50 base single-view without PBR/custom faceCount). Live execution remains unverified.',
  ],
});

mesh3d('tencent/hunyuan-3d-3.1-rapid', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat'],
  modelSpecificArguments: ['texture', 'pbr'],
  defaults: { outputFormat: 'glb', texture: false, pbr: false },
  maxImageRefs: 1,
  texture: true,
  pbr: true,
  promptMaximum: 200,
  sources: [
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d',
  ],
  notices: [
    'Documented Tencent Hunyuan 3D 3.1 Rapid on fal (text-to-3d max 200 UTF-8 characters and single-view image-to-3d; $0.225 base). OpenGen delivers .glb only, so Hunyuan 3D 3.1 Rapid defaults to and requires geometry-only mode (texture: false / enable_geometry: true); textured and PBR modes return OBJ on fal—use tencent/hunyuan-3d-3.1-pro for textured .glb.',
  ],
});

mesh3d('hyper3d/rodin-2.5', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['geometryQuality', 'topology', 'faceCount', 'pbr', 'pose'],
  defaults: { outputFormat: 'glb', geometryQuality: 'standard', pbr: true },
  maxImageRefs: 5,
  geometryQuality: ['draft', 'standard', 'high', 'ultra'],
  topology: ['triangle', 'quad'],
  faceCount: { minimum: 2_000, maximum: 2_000_000 },
  pbr: true,
  pose: ['default', 'a-pose', 't-pose'],
  promptMaximum: 2_048,
  sources: [
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5',
  ],
  notices: [
    'Documented Hyper3D Rodin V2.5 on fal (text-to-3d and 1–5 view image-to-3d; $0.40 base, $1.20 with geometryQuality "ultra" / HighPack). Live execution remains unverified.',
  ],
});

mesh3d('hyper3d/rodin-2.5-fast', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['geometryQuality', 'topology', 'faceCount', 'pbr'],
  defaults: { outputFormat: 'glb', geometryQuality: 'standard', pbr: true },
  maxImageRefs: 5,
  geometryQuality: ['draft', 'standard'],
  topology: ['triangle', 'quad'],
  faceCount: { minimum: 2_000, maximum: 20_000 },
  pbr: true,
  promptMaximum: 2_048,
  sources: [
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/fast',
  ],
  notices: [
    'Documented Hyper3D Rodin V2.5 Fast prototyping variant on fal (text-to-3d and 1–5 view image-to-3d, capped at 20K faces, $0.10 flat). Live execution remains unverified.',
  ],
});

mesh3d('hyper3d/rodin-2', {
  operations: ['text-to-3d', 'image-to-3d'],
  commonArguments: ['prompt', 'references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['geometryQuality', 'topology', 'faceCount', 'pbr', 'pose'],
  defaults: { outputFormat: 'glb', geometryQuality: 'standard', pbr: true },
  maxImageRefs: 5,
  geometryQuality: ['draft', 'standard', 'high', 'ultra'],
  topology: ['triangle', 'quad'],
  faceCount: { minimum: 500, maximum: 1_000_000 },
  pbr: true,
  pose: ['default', 'a-pose', 't-pose'],
  promptMaximum: 2_048,
  sources: [
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
    'https://replicate.com/hyper3d/rodin',
    'https://docs.byteplus.com/en/docs/modelark/shadoweye-create-3d-generation-task-api',
  ],
  notices: [
    'Documented Hyper3D Rodin Gen-2 across fal ($0.40 base / $1.20 HighPack), Replicate ($0.40 without HighPack), and BytePlus ModelArk Singapore ($0.399 / 30K tokens; .zip output unpacked to .glb). Live execution remains unverified.',
  ],
});

mesh3d('hyper3d/rigging', {
  operations: ['3d-rig'],
  commonArguments: ['sourceMesh', 'outputFormat'],
  defaults: { outputFormat: 'glb' },
  sources: ['https://fal.ai/models/hyper3d/rigging'],
  notices: [
    'Documented Hyper3D Rigging 3D-to-3D schema on fal: auto-rigs humanoid, quadruped, bird, dragon, or kaiju .glb meshes ($0.20 flat, requesting glb export). Live execution remains unverified.',
  ],
});

mesh3d('microsoft/trellis-2', {
  operations: ['image-to-3d', '3d-retexture'],
  commonArguments: ['references', 'sourceMesh', 'resolution', 'outputFormat', 'seed'],
  modelSpecificArguments: ['textureResolution', 'faceCount'],
  defaults: { resolution: '1024', outputFormat: 'glb' },
  resolutions: ['512', '1024', '1536'],
  maxImageRefs: 1,
  textureResolution: ['1024', '2048', '4096'],
  faceCount: { minimum: 5_000, maximum: 2_000_000 },
  sources: [
    'https://fal.ai/models/fal-ai/trellis-2',
    'https://fal.ai/models/fal-ai/trellis-2/retexture',
    'https://docs.dev.runwayml.com/guides/models/',
  ],
  notices: [
    'Documented open-weights (MIT) Microsoft TRELLIS 2 across fal (image-to-3d at 512/1024/1536 and 3d-retexture at 512/1024) and Runway (image-to-3d at 512/1024/1536). Live execution remains unverified.',
  ],
});

mesh3d('speridlabs/idol', {
  operations: ['image-to-3d'],
  commonArguments: ['references', 'outputFormat', 'seed'],
  defaults: { outputFormat: 'glb' },
  maxImageRefs: 1,
  sources: ['https://fal.ai/models/speridlabs/idol'],
  notices: [
    'Documented open-weights (Apache-2.0) Sperid Labs Idol Gaussian splat / .glb generator on fal ($0.10 flat per generation). Live execution remains unverified.',
  ],
});

mesh3d('speridlabs/idol-max', {
  operations: ['image-to-3d'],
  commonArguments: ['references', 'outputFormat', 'seed'],
  modelSpecificArguments: ['pbr'],
  defaults: { outputFormat: 'glb', pbr: false },
  maxImageRefs: 1,
  pbr: true,
  sources: ['https://fal.ai/models/speridlabs/idol/max'],
  notices: [
    'Documented Sperid Labs Idol Max game-ready .glb generator on fal ($0.20 base, +$0.10 PBR). Live execution remains unverified.',
  ],
});

// === Real-Time Interactive World Models (modality: 'world', verified 2026-12-16) ===
function worldModel(
  id: string,
  options: {
    commonArguments: readonly (keyof GenerationArguments)[];
    modelSpecificArguments?: readonly (keyof GenerationArguments)[];
    resolutions: readonly string[];
    aspectRatios?: readonly string[];
    defaults: GenerationArguments;
    references?: GenerationCapabilities['references'];
    frameReferenceMix?: boolean;
    promptRequired: boolean;
    promptMaximum: number | null;
    session: WorldSessionCapabilities;
    sources: readonly string[];
    notices: readonly string[];
  },
) {
  defs[id] = {
    modality: 'world',
    operations: ['world-session'],
    commonArguments: options.commonArguments,
    modelSpecificArguments: options.modelSpecificArguments ?? [],
    defaults: options.defaults,
    capabilities: {
      resolutions: [...options.resolutions],
      aspectRatios: [...(options.aspectRatios ?? [])],
      references: options.references ?? { types: [], maximum: {} },
      frames: {
        first: options.session.supportsSeedImage,
        last: false,
        lastOnly: false,
        keyframesMaximum: 0,
        timed: false,
      },
      frameReferenceMix: options.frameReferenceMix ?? false,
      audio: options.session.audio,
      countMaximum: 1,
      session: options.session,
    },
    promptRequired: options.promptRequired,
    promptMaximum: options.promptMaximum,
    verification: 'documented',
    sources: options.sources.map((url) => source(url, threeDCheckedAt)),
    notices: options.notices,
  };
}

worldModel('google/genie-4', {
  commonArguments: ['prompt', 'firstFrame', 'resolution', 'maxDurationSeconds'],
  resolutions: ['720p'],
  defaults: { resolution: '720p', maxDurationSeconds: 60 },
  promptRequired: true,
  promptMaximum: 8_000,
  session: {
    maxDurationSeconds: 120,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 1,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc', 'websocket'],
    controls: ['keyboard', 'prompt-steering'],
    supportsSeedImage: true,
    audio: 'always-on',
    fps: 24,
  },
  sources: [
    'https://ai.google.dev/gemini-api/docs/genie.md.txt',
    'https://ai.google.dev/gemini-api/docs/models/genie-4.md.txt',
    'https://ai.google.dev/gemini-api/docs/pricing.md.txt',
  ],
  notices: [
    'Documented Google DeepMind Genie 4 interactive 720p@24fps + 48 kHz stereo world session (hard 120s cap; Paid Tier; US/Western Europe/Japan serving). Executed via POST /v1/world-sessions with ephemeral auth tokens and mandatory server-side complete/cancel teardown. Token-billed ($17.50/1M video output tokens at 5,760 tok/s ≈ $0.1008/s). Live execution remains unverified.',
  ],
});

worldModel('alibaba/abot-world-0', {
  commonArguments: ['prompt', 'firstFrame', 'resolution', 'maxDurationSeconds'],
  modelSpecificArguments: ['worldPreset'],
  resolutions: ['704p'],
  defaults: { resolution: '704p', maxDurationSeconds: 60 },
  promptRequired: false,
  promptMaximum: 2_000,
  session: {
    maxDurationSeconds: 300,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 1,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['keyboard', 'prompt-steering', 'camera', 'reset'],
    supportsSeedImage: true,
    audio: 'unsupported',
    fps: 16,
  },
  sources: [
    'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
    'https://fal.ai/api/apps/fal-ai/abot-world-0/asyncapi.json',
  ],
  notices: [
    'Documented Apache-2.0 open-weights Alibaba ABot-World-0 walkable world session on fal Worlds WMA (1280×704@16fps, $0.00125/s). Executed via POST /v1/world-sessions with server-proxied WebRTC signaling and heartbeat teardown. Live execution remains unverified.',
  ],
});

worldModel('vast/eden-live-14b-game', {
  commonArguments: ['prompt', 'firstFrame', 'resolution', 'maxDurationSeconds', 'seed'],
  modelSpecificArguments: ['worldPreset'],
  resolutions: ['480p'],
  defaults: { resolution: '480p', maxDurationSeconds: 60 },
  promptRequired: false,
  promptMaximum: 2_000,
  session: {
    maxDurationSeconds: 300,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 10,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['keyboard', 'pointer', 'prompt-steering', 'camera', 'reset'],
    supportsSeedImage: true,
    audio: 'unsupported',
    fps: 16,
  },
  sources: [
    'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
    'https://fal.ai/api/apps/fal-ai/eden-live-14b-game/asyncapi.json',
  ],
  notices: [
    'Documented VAST Eden Live 14B Game interactive world session on fal Worlds WMA (832×480@16fps, $0.01/s, 10s minimum = $0.10). Executed via POST /v1/world-sessions. Live execution remains unverified.',
  ],
});

worldModel('vast/eden-live-5b-game', {
  commonArguments: ['prompt', 'firstFrame', 'resolution', 'maxDurationSeconds', 'seed'],
  modelSpecificArguments: ['worldPreset'],
  resolutions: ['704p'],
  defaults: { resolution: '704p', maxDurationSeconds: 60 },
  promptRequired: false,
  promptMaximum: 2_000,
  session: {
    maxDurationSeconds: 300,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 10,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['keyboard', 'pointer', 'prompt-steering', 'camera', 'reset'],
    supportsSeedImage: true,
    audio: 'unsupported',
    fps: 24,
  },
  sources: [
    'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
    'https://fal.ai/api/apps/fal-ai/eden-live-5b-game/asyncapi.json',
  ],
  notices: [
    'Documented VAST Eden Live 5B Game interactive world session on fal Worlds WMA (1280×704@24fps, $0.0035/s, 10s minimum = $0.035). Executed via POST /v1/world-sessions. Live execution remains unverified.',
  ],
});

worldModel('minimax/h3-max-director', {
  commonArguments: [
    'prompt',
    'firstFrame',
    'resolution',
    'aspectRatio',
    'maxDurationSeconds',
    'seed',
  ],
  resolutions: ['480p', '768p', '1080p'],
  aspectRatios: ['16:9', '9:16', '1:1'],
  defaults: { resolution: '768p', aspectRatio: '16:9', maxDurationSeconds: 60 },
  promptRequired: true,
  promptMaximum: 50_000,
  session: {
    maxDurationSeconds: 900,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 60,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['prompt-steering'],
    supportsSeedImage: true,
    audio: 'always-on',
    fps: 24,
  },
  sources: [
    'https://fal.ai/models/minimax/h3-max/director/llms.txt',
    'https://fal.ai/api/apps/fal-ai/minimax-h3-max-director/asyncapi.json',
  ],
  notices: [
    'Documented MiniMax H3 Max Director continuous interactive video+audio world session on fal Worlds WMA ($0.08/s at 480p/768p, $0.16/s at 1080p; 60s minimum; up to 900s). Because WebRTC configure messages flow directly from browser to runner, managed holds reserve at worst-case 1080p ($0.16/s) and release unused funds upon FAL_BILLING_KEY settlement. Live execution remains unverified.',
  ],
});

worldModel('minimax/h3-max-reference-director', {
  commonArguments: [
    'prompt',
    'firstFrame',
    'references',
    'resolution',
    'aspectRatio',
    'maxDurationSeconds',
    'seed',
  ],
  resolutions: ['480p', '544p', '640p', '704p', '768p', '1080p', '1440p'],
  aspectRatios: ['16:9', '9:16', '1:1'],
  references: { types: ['image', 'audio'], maximum: { image: 9, audio: 3 }, totalMaximum: 12 },
  frameReferenceMix: true,
  defaults: { resolution: '480p', aspectRatio: '16:9', maxDurationSeconds: 60 },
  promptRequired: true,
  promptMaximum: 50_000,
  session: {
    maxDurationSeconds: 900,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 60,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['prompt-steering'],
    supportsSeedImage: true,
    audio: 'always-on',
    fps: 24,
  },
  sources: [
    'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
    'https://fal.ai/api/apps/fal-ai/minimax-h3-max-reference-director/asyncapi.json',
  ],
  notices: [
    'Documented MiniMax H3 Max Reference Director on fal Worlds WMA (up to 9 image + 3 audio references, 24fps + native audio). Provisional-experiment pricing ($0.05/s base with 1.0x–1.2x resolution multiplier up to $0.06/s at 768p–1440p); managed holds reserve at worst-case 1.2x ($0.06/s) plus reference headroom. Live execution remains unverified.',
  ],
});

worldModel('robbyant/lingbot-world-2', {
  commonArguments: ['prompt', 'firstFrame', 'resolution', 'maxDurationSeconds'],
  modelSpecificArguments: ['worldPreset'],
  resolutions: ['960p'],
  defaults: { resolution: '960p', maxDurationSeconds: 60 },
  promptRequired: false,
  promptMaximum: 2_000,
  session: {
    maxDurationSeconds: 300,
    defaultMaxDurationSeconds: 60,
    minBillableSeconds: 1,
    defaultHeartbeatTimeoutSeconds: 30,
    transports: ['webrtc'],
    controls: ['keyboard', 'prompt-steering', 'camera', 'reset'],
    supportsSeedImage: true,
    audio: 'unsupported',
    fps: 48,
  },
  sources: [
    'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
    'https://fal.ai/api/apps/fal-ai/robbyant-lingbot-world-2/asyncapi.json',
    'https://github.com/robbyant/lingbot-world-v2',
  ],
  notices: [
    'Research / non-commercial license (CC BY-NC-SA 4.0; fal licenseType: research) — verify upstream license terms before commercial use.',
    'Documented Robbyant LingBot World 2 interactive world session on fal Worlds WMA (1664×960@48fps, $0.00125/s). Executed via POST /v1/world-sessions. Live execution remains unverified.',
  ],
});
if (unreleasedOperations.includes('code-to-video')) Object.assign(defs, codeVideoDefinitions);

export const modelDefinitions: Readonly<Record<string, ModelDefinition>> = defs;
