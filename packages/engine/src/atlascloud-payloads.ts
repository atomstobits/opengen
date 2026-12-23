import {
  resolveAtlasCloudGptImageSize,
  resolveAtlasCloudMiniMaxImageSize,
} from '@media-router/catalog';
import {
  resolveRouteUpstreamModelId,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  adapterInputIssue,
  assetReferenceUrl,
  frameUrl,
  numericDuration,
  referenceTypeIssue,
  referenceUrls,
  sourceVideoUrl,
  type AdapterContext,
} from './adapters.js';
import { ELEVENLABS_PRESET_VOICE_IDS } from './elevenlabs.js';
import { firstReferenceShape, nearestShape } from './image-shape.js';

export type AtlasCloudSubmitEndpoint = 'generateVideo' | 'generateImage' | 'generateAudio';

export interface AtlasCloudSubmitSpec {
  readonly endpoint: AtlasCloudSubmitEndpoint;
  readonly model: string;
  readonly body: Record<string, unknown>;
  readonly expectedMediaKind: 'video' | 'image' | 'audio';
  readonly expectedOutputFormat?: string;
  readonly expectedCount: number;
  readonly isSeedance2x: boolean;
  readonly isDraft: boolean;
}

export type AtlasCloudPayloadResult =
  | { readonly ok: true; readonly spec: AtlasCloudSubmitSpec }
  | { readonly ok: false; readonly error: string };

const SUPPORTED_MODELS = new Set([
  // Video
  'bytedance/seedance-2.5',
  'bytedance/seedance-2.5-flash',
  'bytedance/seedance-2.0',
  'bytedance/seedance-2.0-fast',
  'bytedance/seedance-2.0-mini',
  'bytedance/seedance-1.0-pro',
  'bytedance/seedance-1.0-pro-fast',
  'kling/kling-4.0',
  'kling/kling-4.0-flash',
  'alibaba/happy-horse-1.1',
  'alibaba/happy-wan',
  'alibaba/happy-wan-prime',
  'alibaba/wan-3.0',
  'alibaba/wan-3.0-prime',
  'minimax/h3',
  'minimax/h3-max',
  'google/gemini-omni-1.2-flash',
  'google/gemini-omni-1.1-flash',
  'bfl/flux-3-video',
  'xai/grok-imagine-video-1.5',
  'xai/grok-imagine-video-1.5-lite',
  'xai/grok-imagine-video',
  // Image
  'openai/gpt-image-2.6-sunburst',
  'openai/gpt-image-2.6-flare',
  'openai/gpt-image-2.5-sunburst',
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2',
  'kling/kling-image-4.0',
  'google/nano-banana-3',
  'google/nano-banana-2.1',
  'google/nano-banana-pro',
  'google/nano-banana-2',
  'google/nano-banana-2-lite',
  'minimax/h3-image',
  'minimax/h3-image-highspeed',
  'bfl/flux-3-image',
  'xai/grok-imagine-image-2.0',
  'bytedance/seedream-5.5',
  'bytedance/seedream-5.0-pro',
  'bytedance/seedream-5.0-flash',
  'bytedance/seedream-5.0-lite',
  'bytedance/seedream-4.5',
  'bytedance/seedream-4.0',
  'alibaba/qwen-image-3.0-pro',
  'bria/remove-background',
  // Audio
  'xai/grok-tts',
  'minimax/speech-2.8-hd',
  'minimax/speech-2.8-turbo',
  'bytedance/seed-audio-1.5',
  'elevenlabs/eleven-v4',
  'elevenlabs/eleven-v4-turbo',
  'elevenlabs/eleven-v3',
]);

const SEEDANCE_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
const WAN_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4', '9:16']);
const HAPPYHORSE_RATIOS = new Set([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '4:5',
  '5:4',
  '9:21',
  '21:9',
]);
const KLING_RATIOS = new Set(['16:9', '9:16', '1:1', '21:9']);
const KLING_IMAGE_RATIOS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9']);
const FLUX_VIDEO_RATIOS = new Set(['21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16']);
const FLUX_IMAGE_RATIOS = new Set([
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
]);
const XAI_VIDEO_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);
const XAI_VIDEO_LITE_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9']);
const XAI_IMAGE_RATIOS = new Set([
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '2:3',
  '3:2',
  '9:19.5',
  '19.5:9',
  '9:20',
  '20:9',
  '1:2',
  '2:1',
]);
const NB_EXTENDED_RATIOS = new Set([
  '1:1',
  '3:2',
  '2:3',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
  '4:1',
  '1:4',
  '8:1',
  '1:8',
]);
const NB_STD_RATIOS = new Set([
  '1:1',
  '3:2',
  '2:3',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);
const OMNI_RATIOS = new Set(['16:9', '9:16']);

const SEEDREAM_55_SIZES: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1024*1024',
    '4:3': '1152*864',
    '3:4': '864*1152',
    '16:9': '1424*800',
    '9:16': '800*1424',
    '3:2': '1248*832',
    '2:3': '832*1248',
    '21:9': '1568*672',
  },
  '1.5K': {
    '1:1': '1536*1536',
    '4:3': '1792*1344',
    '3:4': '1344*1792',
    '16:9': '2048*1152',
    '9:16': '1152*2048',
    '3:2': '1872*1248',
    '2:3': '1248*1872',
    '21:9': '2352*1008',
  },
  '2K': {
    '1:1': '2048*2048',
    '4:3': '2368*1776',
    '3:4': '1776*2368',
    '16:9': '2816*1584',
    '9:16': '1584*2816',
    '3:2': '2496*1664',
    '2:3': '1664*2496',
    '21:9': '3136*1344',
  },
};

const SEEDREAM_50_PRO_SIZES: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1024*1024',
  },
  '1.5K': {
    '1:1': '1536*1536',
    '4:3': '1776*1328',
    '3:4': '1328*1776',
    '16:9': '2048*1152',
    '9:16': '1152*2048',
  },
  '2K': {
    '1:1': '2048*2048',
    '4:3': '2368*1776',
    '3:4': '1776*2368',
    '16:9': '2816*1584',
    '9:16': '1584*2816',
    '3:2': '2496*1664',
    '2:3': '1664*2496',
    '21:9': '3136*1344',
  },
};

const SEEDREAM_50_FLASH_SIZES: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1536*1536',
    '4:3': '1792*1344',
    '3:4': '1344*1792',
    '16:9': '2048*1152',
    '9:16': '1152*2048',
    '3:2': '1872*1248',
    '2:3': '1248*1872',
    '21:9': '2352*1008',
  },
  '1.5K': {
    '1:1': '1536*1536',
    '4:3': '1792*1344',
    '3:4': '1344*1792',
    '16:9': '2048*1152',
    '9:16': '1152*2048',
    '3:2': '1872*1248',
    '2:3': '1248*1872',
    '21:9': '2352*1008',
  },
  '2K': {
    '1:1': '2048*2048',
    '4:3': '2368*1776',
    '3:4': '1776*2368',
    '16:9': '2816*1584',
    '9:16': '1584*2816',
    '3:2': '2496*1664',
    '2:3': '1664*2496',
    '21:9': '3136*1344',
  },
};

const SEEDREAM_50_LITE_SIZES: Record<string, Record<string, string>> = {
  '2K': {
    '1:1': '2048*2048',
    '4:3': '2304*1728',
    '3:4': '1728*2304',
    '16:9': '2848*1600',
    '9:16': '1600*2848',
    '3:2': '2496*1664',
    '2:3': '1664*2496',
    '21:9': '3136*1344',
  },
  '3K': {
    '1:1': '3072*3072',
    '4:3': '3456*2592',
    '3:4': '2592*3456',
    '16:9': '4096*2304',
    '9:16': '2304*4096',
    '3:2': '3744*2496',
    '2:3': '2496*3744',
    '21:9': '4704*2016',
  },
};

const SEEDREAM_45_SIZES: Record<string, Record<string, string>> = {
  '2K': {
    '1:1': '2048*2048',
    '4:3': '2304*1728',
    '3:4': '1728*2304',
    '16:9': '2848*1600',
    '9:16': '1600*2848',
    '3:2': '2496*1664',
    '2:3': '1664*2496',
    '21:9': '3136*1344',
  },
  '4K': {
    '1:1': '4096*4096',
    '4:3': '4704*3520',
    '3:4': '3520*4704',
    '16:9': '5504*3040',
    '9:16': '3040*5504',
    '3:2': '4992*3328',
    '2:3': '3328*4992',
    '21:9': '6240*2656',
  },
};

const ELEVENLABS_ATLAS_PRESET_NAMES = [
  'Adam',
  'Alice',
  'Bella',
  'Bill',
  'Brian',
  'Callum',
  'Charlie',
  'Chris',
  'Daniel',
  'Eric',
  'George',
  'Harry',
  'Jessica',
  'Laura',
  'Liam',
  'Lily',
  'Matilda',
  'River',
  'Roger',
  'Sarah',
  'Will',
] as const;

const ELEVENLABS_NAME_BY_LOWER = new Map<string, string>(
  ELEVENLABS_ATLAS_PRESET_NAMES.map((name) => [name.toLowerCase(), name]),
);
const ELEVENLABS_ID_BY_LOWER = new Map<string, string>(
  ELEVENLABS_ATLAS_PRESET_NAMES.map((name) => [
    name.toLowerCase(),
    ELEVENLABS_PRESET_VOICE_IDS[name.toLowerCase()]!,
  ]),
);
const ELEVENLABS_NAME_BY_ID = new Map<string, string>(
  ELEVENLABS_ATLAS_PRESET_NAMES.map((name) => [
    ELEVENLABS_PRESET_VOICE_IDS[name.toLowerCase()]!,
    name,
  ]),
);

const MINIMAX_SPEECH_VOICES = new Set([
  'English_expressive_narrator',
  'English_radiant_girl',
  'English_magnetic_voiced_man',
  'English_compelling_lady1',
  'English_Aussie_Bloke',
  'English_captivating_female1',
  'English_Upbeat_Woman',
  'English_Trustworth_Man',
  'English_CalmWoman',
  'English_UpsetGirl',
  'English_Gentle-voiced_man',
  'English_Whispering_girl',
  'English_Diligent_Man',
  'English_Graceful_Lady',
  'English_ReservedYoungMan',
]);

const XAI_TTS_DEFAULT_VOICE = 'eve';
const XAI_TTS_PRESET_VOICES = new Set(['ara', 'eve', 'leo', 'rex', 'sal']);

export function isAtlasCloudRouteSupported(modelId: string): boolean {
  return SUPPORTED_MODELS.has(modelId);
}

export function atlasCloudInputFields(
  context: Omit<AdapterContext, 'jobId'>,
): readonly (keyof GenerationArguments)[] {
  const { route, input } = context;
  const op = input.operation;
  const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
  const isUs = route.deploymentId === 'atlascloud-us';
  const isUltra = route.deploymentId === 'atlascloud-ultra-undisclosed';

  switch (route.modelId) {
    case 'bytedance/seedance-2.5':
    case 'bytedance/seedance-2.5-flash': {
      const canDraft = route.modelId === 'bytedance/seedance-2.5' && !isUs;
      const base: (keyof GenerationArguments)[] = [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        ...(isUs ? [] : (['watermark'] as const)),
        ...(canDraft ? (['draft', 'draftJobId'] as const) : []),
      ];
      if (op === 'text-to-video') return [...base, 'duration'];
      if (op === 'image-to-video') return [...base, 'firstFrame', 'lastFrame', 'duration'];
      if (op === 'reference-to-video') return [...base, 'references', 'duration'];
      if (op === 'video-edit') return [...base, 'sourceVideo', 'references'];
      return [...base, 'sourceVideo', 'references', 'duration'];
    }
    case 'bytedance/seedance-2.0':
    case 'bytedance/seedance-2.0-fast':
    case 'bytedance/seedance-2.0-mini': {
      const base: (keyof GenerationArguments)[] = [
        'prompt',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'seed',
        'count',
        'outputFormat',
        'bitrateMode',
        ...(isUs ? [] : (['watermark'] as const)),
      ];
      if (op === 'image-to-video') return [...base, 'firstFrame', 'lastFrame'];
      if (op === 'reference-to-video') return [...base, 'references'];
      return base;
    }
    case 'bytedance/seedance-1.0-pro':
      return op === 'image-to-video'
        ? [
            'prompt',
            'firstFrame',
            'lastFrame',
            'duration',
            'resolution',
            'aspectRatio',
            'audio',
            'seed',
            'count',
            'outputFormat',
          ]
        : [
            'prompt',
            'duration',
            'resolution',
            'aspectRatio',
            'audio',
            'seed',
            'count',
            'outputFormat',
          ];
    case 'bytedance/seedance-1.0-pro-fast':
      return op === 'image-to-video'
        ? [
            'prompt',
            'firstFrame',
            'duration',
            'resolution',
            'aspectRatio',
            'audio',
            'seed',
            'count',
            'outputFormat',
          ]
        : [
            'prompt',
            'duration',
            'resolution',
            'aspectRatio',
            'audio',
            'seed',
            'count',
            'outputFormat',
          ];
    case 'kling/kling-4.0':
      if (op === 'text-to-video')
        return [
          'prompt',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'keyframes',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'references',
          'elements',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'sourceVideo',
        'references',
        'elements',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    case 'kling/kling-4.0-flash':
      if (op === 'text-to-video')
        return [
          'prompt',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'firstFrame',
          'references',
          'elements',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'sourceVideo',
        'references',
        'elements',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    case 'alibaba/happy-horse-1.1':
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'seed',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'references',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'seed',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'seed',
        'count',
        'outputFormat',
      ];
    case 'alibaba/happy-wan':
    case 'alibaba/happy-wan-prime': {
      const base: (keyof GenerationArguments)[] = [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
        'watermark',
      ];
      if (op === 'text-to-video') return [...base, 'duration'];
      if (op === 'image-to-video') return [...base, 'firstFrame', 'lastFrame', 'duration'];
      if (op === 'reference-to-video') return [...base, 'references', 'duration'];
      if (op === 'video-edit') return [...base, 'sourceVideo', 'references'];
      return [...base, 'sourceVideo', 'duration'];
    }
    case 'alibaba/wan-3.0':
    case 'alibaba/wan-3.0-prime':
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'seed',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'references',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'seed',
          'thinking',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'seed',
        'count',
        'outputFormat',
      ];
    case 'minimax/h3':
    case 'minimax/h3-max':
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'promptExpansion',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'references',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'promptExpansion',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'promptExpansion',
        'count',
        'outputFormat',
      ];
    case 'google/gemini-omni-1.2-flash':
    case 'google/gemini-omni-1.1-flash':
      if (op === 'text-to-video')
        return [
          'prompt',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'references',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'video-edit')
        return [
          'prompt',
          'sourceVideo',
          'references',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return [
        'prompt',
        'sourceVideo',
        'references',
        'duration',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    case 'bfl/flux-3-video':
      if (op === 'video-edit') return ['prompt', 'sourceVideo', 'count', 'outputFormat'];
      if (op === 'video-extend')
        return [
          'prompt',
          'sourceVideo',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'lastFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return ['prompt', 'duration', 'resolution', 'aspectRatio', 'audio', 'count', 'outputFormat'];
    case 'xai/grok-imagine-video-1.5':
    case 'xai/grok-imagine-video-1.5-lite':
      if (op === 'image-to-video')
        return [
          'prompt',
          'firstFrame',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'reference-to-video')
        return [
          'prompt',
          'references',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return ['prompt', 'duration', 'resolution', 'aspectRatio', 'audio', 'count', 'outputFormat'];
    case 'xai/grok-imagine-video':
      if (op === 'video-edit')
        return [
          'prompt',
          'sourceVideo',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      if (op === 'video-extend')
        return [
          'prompt',
          'sourceVideo',
          'duration',
          'resolution',
          'aspectRatio',
          'audio',
          'count',
          'outputFormat',
        ];
      return [];
    case 'openai/gpt-image-2':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'quality',
            'outputFormat',
          ]
        : ['prompt', 'resolution', 'size', 'aspectRatio', 'count', 'quality', 'outputFormat'];
    case 'openai/gpt-image-2.5-sunburst':
    case 'openai/gpt-image-2.5-flare':
      return isDev
        ? op === 'image-edit'
          ? [
              'prompt',
              'references',
              'resolution',
              'size',
              'aspectRatio',
              'count',
              'quality',
              'outputFormat',
              'background',
            ]
          : [
              'prompt',
              'resolution',
              'size',
              'aspectRatio',
              'count',
              'quality',
              'outputFormat',
              'background',
            ]
        : op === 'image-edit'
          ? [
              'prompt',
              'references',
              'resolution',
              'size',
              'aspectRatio',
              'count',
              'quality',
              'outputFormat',
              'background',
              'mask',
            ]
          : [
              'prompt',
              'resolution',
              'size',
              'aspectRatio',
              'count',
              'quality',
              'outputFormat',
              'background',
            ];
    case 'openai/gpt-image-2.6-sunburst':
    case 'openai/gpt-image-2.6-flare':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'quality',
            'outputFormat',
            'background',
            'mask',
            'complexity',
          ]
        : [
            'prompt',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'quality',
            'outputFormat',
            'background',
            'complexity',
          ];
    case 'kling/kling-image-4.0':
      return op === 'image-edit'
        ? ['prompt', 'references', 'resolution', 'aspectRatio', 'count']
        : ['prompt', 'resolution', 'aspectRatio', 'count'];
    case 'google/nano-banana-3':
      if (op === 'image-upscale') return ['references', 'resolution'];
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'aspectRatio',
            'count',
            'mask',
            'background',
            'thinkingLevel',
            'grounding',
          ]
        : [
            'prompt',
            'resolution',
            'aspectRatio',
            'count',
            'background',
            'thinkingLevel',
            'grounding',
          ];
    case 'google/nano-banana-2.1':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'aspectRatio',
            'count',
            'seed',
            'thinkingLevel',
            'grounding',
          ]
        : ['prompt', 'resolution', 'aspectRatio', 'count', 'seed', 'thinkingLevel', 'grounding'];
    case 'google/nano-banana-pro':
      if (isUltra) {
        return op === 'image-edit'
          ? ['prompt', 'references', 'resolution', 'aspectRatio', 'count', 'outputFormat']
          : ['prompt', 'resolution', 'aspectRatio', 'count', 'outputFormat'];
      }
      return isDev
        ? op === 'image-edit'
          ? ['prompt', 'references', 'resolution', 'aspectRatio', 'count', 'seed', 'grounding']
          : ['prompt', 'resolution', 'aspectRatio', 'count', 'seed', 'grounding']
        : op === 'image-edit'
          ? [
              'prompt',
              'references',
              'resolution',
              'aspectRatio',
              'count',
              'outputFormat',
              'seed',
              'grounding',
            ]
          : ['prompt', 'resolution', 'aspectRatio', 'count', 'outputFormat', 'seed', 'grounding'];
    case 'google/nano-banana-2':
      return isDev
        ? op === 'image-edit'
          ? [
              'prompt',
              'references',
              'resolution',
              'aspectRatio',
              'count',
              'seed',
              'thinkingLevel',
              'grounding',
            ]
          : ['prompt', 'resolution', 'aspectRatio', 'count', 'seed', 'thinkingLevel', 'grounding']
        : op === 'image-edit'
          ? [
              'prompt',
              'references',
              'resolution',
              'aspectRatio',
              'count',
              'outputFormat',
              'seed',
              'thinkingLevel',
              'grounding',
            ]
          : [
              'prompt',
              'resolution',
              'aspectRatio',
              'count',
              'outputFormat',
              'seed',
              'thinkingLevel',
              'grounding',
            ];
    case 'google/nano-banana-2-lite':
      return op === 'image-edit'
        ? ['prompt', 'references', 'resolution', 'aspectRatio', 'count', 'seed', 'thinkingLevel']
        : ['prompt', 'resolution', 'aspectRatio', 'count', 'seed', 'thinkingLevel'];
    case 'minimax/h3-image':
    case 'minimax/h3-image-highspeed':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'outputCompression',
          ]
        : [
            'prompt',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'outputCompression',
            ...(isDev ? [] : (['promptExpansion'] as const)),
          ];
    case 'bfl/flux-3-image':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'aspectRatio',
            'count',
            'outputFormat',
            'promptExpansion',
          ]
        : ['prompt', 'resolution', 'aspectRatio', 'count', 'outputFormat', 'promptExpansion'];
    case 'xai/grok-imagine-image-2.0':
      return op === 'image-edit'
        ? ['prompt', 'references', 'resolution', 'aspectRatio', 'count', 'quality']
        : ['prompt', 'resolution', 'aspectRatio', 'count', 'quality'];
    case 'bytedance/seedream-5.5':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'background',
          ]
        : ['prompt', 'resolution', 'size', 'aspectRatio', 'count', 'outputFormat', 'background'];
    case 'bytedance/seedream-5.0-pro':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'background',
            'promptExpansion',
          ]
        : [
            'prompt',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'promptExpansion',
          ];
    case 'bytedance/seedream-5.0-flash':
      return op === 'image-edit'
        ? [
            'prompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'outputFormat',
            'background',
          ]
        : ['prompt', 'resolution', 'size', 'aspectRatio', 'count', 'outputFormat'];
    case 'bytedance/seedream-5.0-lite':
      return op === 'image-edit'
        ? ['prompt', 'references', 'resolution', 'size', 'aspectRatio', 'count', 'outputFormat']
        : ['prompt', 'resolution', 'size', 'aspectRatio', 'count', 'outputFormat'];
    case 'bytedance/seedream-4.5':
    case 'bytedance/seedream-4.0':
      return op === 'image-edit'
        ? ['prompt', 'references', 'resolution', 'size', 'aspectRatio', 'count']
        : ['prompt', 'resolution', 'size', 'aspectRatio', 'count'];
    case 'alibaba/qwen-image-3.0-pro':
      return op === 'image-edit'
        ? [
            'prompt',
            'negativePrompt',
            'references',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'seed',
            'promptExtend',
          ]
        : [
            'prompt',
            'negativePrompt',
            'resolution',
            'size',
            'aspectRatio',
            'count',
            'seed',
            'promptExtend',
          ];
    case 'bria/remove-background':
      return ['references', 'outputFormat'];
    case 'xai/grok-tts':
    case 'minimax/speech-2.8-hd':
    case 'minimax/speech-2.8-turbo':
      return ['prompt', 'outputFormat', 'voice', 'speed'];
    case 'bytedance/seed-audio-1.5':
      return ['prompt', 'outputFormat', 'references', 'speed'];
    case 'elevenlabs/eleven-v4':
    case 'elevenlabs/eleven-v4-turbo':
    case 'elevenlabs/eleven-v3':
      return ['prompt', 'outputFormat', 'voice'];
    default:
      return [];
  }
}

export function resolveAtlasCloudOutputMeta(context: Pick<AdapterContext, 'route' | 'input'>): {
  expectedMediaKind: 'video' | 'image' | 'audio';
  expectedOutputFormat?: string;
  isSeedance2x: boolean;
  isDraft: boolean;
} {
  const { route, input } = context;
  const op = input.operation;
  const isImageOp =
    op === 'text-to-image' ||
    op === 'image-edit' ||
    op === 'image-upscale' ||
    op === 'background-remove';
  const isAudioOp = ['text-to-speech', 'text-to-audio', 'voice-cloning', 'image-to-audio'].includes(
    op,
  );
  const expectedMediaKind: 'video' | 'image' | 'audio' = isImageOp
    ? 'image'
    : isAudioOp
      ? 'audio'
      : 'video';
  let expectedOutputFormat: string | undefined;
  if (isImageOp) {
    if (route.modelId === 'bria/remove-background') {
      expectedOutputFormat = 'png';
    } else if (
      route.modelId === 'minimax/h3-image' ||
      route.modelId === 'minimax/h3-image-highspeed'
    ) {
      expectedOutputFormat = input.input.outputFormat ?? 'jpeg';
    } else if (
      route.modelId.startsWith('openai/gpt-image-') ||
      route.modelId === 'bfl/flux-3-image'
    ) {
      expectedOutputFormat = input.input.outputFormat ?? 'png';
    } else {
      expectedOutputFormat = input.input.outputFormat;
    }
  } else if (isAudioOp) {
    expectedOutputFormat =
      input.input.outputFormat ?? (route.modelId === 'bytedance/seed-audio-1.5' ? 'wav' : 'mp3');
  } else {
    expectedOutputFormat = 'mp4';
  }
  return {
    expectedMediaKind,
    expectedOutputFormat,
    isSeedance2x: route.modelId.startsWith('bytedance/seedance-2.'),
    isDraft: Boolean(input.input.draft),
  };
}

function fail(error: string): AtlasCloudPayloadResult {
  return { ok: false, error };
}

function resolveGptImageSize(
  args: GenerationArguments,
  allowAuto: boolean,
): { ok: true; size: string } | { ok: false; error: string } {
  const isGpt2 = !allowAuto;
  const resolved = resolveAtlasCloudGptImageSize(args, isGpt2);
  if (!resolved) {
    if (args.size) {
      return {
        ok: false,
        error: `Atlas Cloud GPT Image does not support size ${args.size.width}x${args.size.height}.`,
      };
    }
    const tier = (args.resolution ?? '1K').toUpperCase();
    const ratio = args.aspectRatio ?? '1:1';
    return {
      ok: false,
      error: `Atlas Cloud GPT Image does not support resolution ${tier} with aspectRatio ${ratio}.`,
    };
  }
  if (resolved.dynamic && !allowAuto) {
    return {
      ok: false,
      error: 'Atlas Cloud GPT Image 2 requires an explicit aspect ratio or size.',
    };
  }
  return { ok: true, size: resolved.size };
}

function resolveSeedreamSize(
  table: Record<string, Record<string, string>>,
  args: GenerationArguments,
  shape: number | undefined,
  allowFreeRange?: { min: number; max: number },
): { ok: true; size: string } | { ok: false; error: string } {
  if (args.size) {
    const candidate = `${args.size.width}*${args.size.height}`;
    if (allowFreeRange) {
      if (
        args.size.width < allowFreeRange.min ||
        args.size.height < allowFreeRange.min ||
        args.size.width > allowFreeRange.max ||
        args.size.height > allowFreeRange.max
      ) {
        return {
          ok: false,
          error: `Atlas Cloud Seedream size dimensions must be between ${allowFreeRange.min} and ${allowFreeRange.max}.`,
        };
      }
      return { ok: true, size: candidate };
    }
    const valid = Object.values(table).some((m) => Object.values(m).includes(candidate));
    if (!valid) {
      return { ok: false, error: `Atlas Cloud Seedream does not support exact size ${candidate}.` };
    }
    return { ok: true, size: candidate };
  }
  const tier = (args.resolution ?? '2K').toUpperCase();
  // Atlas Cloud makes a square when no size is given, so an edit asks for the nearest listed one.
  const ratioFrom = (listed: Record<string, unknown> = {}) =>
    args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source'
      ? args.aspectRatio
      : shape && Object.keys(listed).length
        ? nearestShape(Object.keys(listed), shape)
        : '1:1';
  if (allowFreeRange) {
    const baseSide = tier === '1K' ? 1024 : tier === '4K' ? 4096 : 2048;
    const ratioMap: Record<string, [number, number]> = {
      '1:1': [baseSide, baseSide],
      '16:9': tier === '1K' ? [1920, 1080] : tier === '4K' ? [4096, 2304] : [2560, 1440],
      '9:16': tier === '1K' ? [1080, 1920] : tier === '4K' ? [2304, 4096] : [1440, 2560],
      '4:3': tier === '1K' ? [1376, 1032] : tier === '4K' ? [4096, 3072] : [2304, 1728],
      '3:4': tier === '1K' ? [1032, 1376] : tier === '4K' ? [3072, 4096] : [1728, 2304],
      '3:2': tier === '1K' ? [1536, 1024] : tier === '4K' ? [3840, 2560] : [2496, 1664],
      '2:3': tier === '1K' ? [1024, 1536] : tier === '4K' ? [2560, 3840] : [1664, 2496],
    };
    const ratio = ratioFrom(ratioMap);
    const dims = ratioMap[ratio];
    if (!dims) {
      return { ok: false, error: `Unsupported Seedream 4.0 aspectRatio ${ratio}.` };
    }
    if (
      dims[0] < allowFreeRange.min ||
      dims[1] < allowFreeRange.min ||
      dims[0] > allowFreeRange.max ||
      dims[1] > allowFreeRange.max
    ) {
      return {
        ok: false,
        error: `Atlas Cloud Seedream size must be between ${allowFreeRange.min} and ${allowFreeRange.max} on each side.`,
      };
    }
    return { ok: true, size: `${dims[0]}*${dims[1]}` };
  }
  const ratio = ratioFrom(table[tier]);
  const mapped = table[tier]?.[ratio];
  if (!mapped) {
    return {
      ok: false,
      error: `Atlas Cloud Seedream does not support resolution ${tier} with aspectRatio ${ratio}.`,
    };
  }
  return { ok: true, size: mapped };
}

function buildKlingInlineElements(
  elements: NonNullable<GenerationArguments['elements']>,
): { ok: true; items: Record<string, unknown>[] } | { ok: false; error: string } {
  if (elements.length > 7) {
    return { ok: false, error: 'Atlas Cloud Kling 4.0 supports at most 7 inline elements.' };
  }
  // Atlas takes names of up to 20 characters. Cut short, two IDs could become the same name.
  const longName = elements.some((el) => el.id.trim().length > 20);
  let videoElements = 0;
  const items: Record<string, unknown>[] = [];
  for (const el of elements) {
    if (el.voice) {
      return {
        ok: false,
        error: 'Atlas Cloud Kling 4.0 inline elements do not accept raw voice audio URLs.',
      };
    }
    const id = el.id.trim();
    const name = longName ? `element_${items.length + 1}` : id;
    const description = el.description?.trim() || id;
    if ('video' in el) {
      videoElements += 1;
      if (videoElements > 3) {
        return {
          ok: false,
          error: 'Atlas Cloud Kling 4.0 supports at most 3 video character elements.',
        };
      }
      const videoUrl = assetReferenceUrl(el.video);
      if (!videoUrl) return { ok: false, error: 'Kling element video URL is unresolved.' };
      items.push({
        element_name: name,
        element_description: description,
        reference_type: 'video_refer',
        refer_videos: [videoUrl],
      });
    } else {
      if (el.images.length < 2 || el.images.length > 4) {
        return {
          ok: false,
          error:
            'Atlas Cloud Kling 4.0 image elements require 1 frontal image plus 1–3 additional reference images (2–4 total).',
        };
      }
      const urls = el.images.map((img) => assetReferenceUrl(img));
      if (urls.some((u) => !u)) {
        return { ok: false, error: 'Kling element image URL is unresolved.' };
      }
      items.push({
        element_name: name,
        element_description: description,
        reference_type: 'image_refer',
        frontal_image: urls[0]!,
        refer_images: urls.slice(1) as string[],
      });
    }
  }
  return { ok: true, items };
}

function promptExpansionEnabled(value: GenerationArguments['promptExpansion']): boolean {
  return value !== undefined && value !== false && value !== 'none' && value !== 'disabled';
}

/**
 * Validates all arguments and constructs the exact Atlas Cloud API request payload
 * (used by both `preflight()` and `submit()` so validation and submission never diverge).
 */
export function buildAtlasCloudPayload(
  context: Omit<AdapterContext, 'jobId'>,
  options: { requireDraftUpstreamId?: boolean } = {},
): AtlasCloudPayloadResult {
  const { route, deployment, input } = context;
  if (route.adapter !== 'atlascloud' || deployment.providerId !== 'atlascloud') {
    return fail('Unsupported Atlas Cloud route or deployment.');
  }
  if (!isAtlasCloudRouteSupported(route.modelId)) {
    return fail(`Unsupported Atlas Cloud model ${route.modelId}.`);
  }
  if (!route.operations.includes(input.operation)) {
    return fail(`Atlas Cloud route ${route.id} does not support ${input.operation}.`);
  }
  if (input.previousJobId) {
    return fail(
      'Atlas Cloud routes require explicit media inputs (sourceVideo/references) rather than previousJobId.',
    );
  }

  const fields = atlasCloudInputFields(context);
  const inputIssue = adapterInputIssue(context, fields);
  if (inputIssue) return fail(inputIssue);

  const args = input.input;
  const op: Operation = input.operation;
  const upstream = resolveRouteUpstreamModelId(route, op);
  const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
  const isUs = route.deploymentId === 'atlascloud-us';
  const isUltra = route.deploymentId === 'atlascloud-ultra-undisclosed';
  const count = args.count ?? 1;

  // =========================================================================
  // 1. Seedance 2.5 & 2.5 Flash (standard + US)
  // =========================================================================
  if (
    route.modelId === 'bytedance/seedance-2.5' ||
    route.modelId === 'bytedance/seedance-2.5-flash'
  ) {
    const isFlash = route.modelId === 'bytedance/seedance-2.5-flash';
    if (count !== 1) return fail('Atlas Cloud Seedance returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') {
      return fail('Atlas Cloud Seedance adapter outputs MP4.');
    }
    const canDraft = route.modelId === 'bytedance/seedance-2.5' && !isUs;
    if (args.draft && args.draftJobId) {
      return fail('draft and draftJobId cannot be combined.');
    }
    if ((args.draft || args.draftJobId) && !canDraft) {
      return fail('Atlas Cloud draft mode is supported only on standard bytedance/seedance-2.5.');
    }
    if (args.draftJobId) {
      for (const disallowed of [
        'prompt',
        'duration',
        'aspectRatio',
        'audio',
        'firstFrame',
        'lastFrame',
        'keyframes',
        'sourceVideo',
        'references',
        'elements',
        'seed',
        'codec',
        'bitrateMode',
      ] as const) {
        if (args[disallowed] !== undefined) {
          return fail(
            `Atlas Cloud Seedance 2.5 draft finalization inherits ${disallowed} from the source draft and cannot override it.`,
          );
        }
      }
      if (args.resolution && args.resolution.toLowerCase() !== '1080p') {
        return fail('Atlas Cloud Seedance 2.5 draft finalization targets 1080p.');
      }
      if (options.requireDraftUpstreamId && !context.previousUpstreamId) {
        return fail(
          'Draft finalization requires an owned completed Seedance 2.5 draft job with a provider draft ID.',
        );
      }
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: 'bytedance/seedance-2.5/draft-complete',
          body: {
            model: 'bytedance/seedance-2.5/draft-complete',
            draft_id: context.previousUpstreamId ?? args.draftJobId,
            resolution: '1080p',
            output_format: 'mp4',
            watermark: args.watermark ?? false,
          },
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: true,
          isDraft: false,
        },
      };
    }

    const res = (args.draft ? '480p' : (args.resolution ?? '720p')).toLowerCase();
    const validRes = isFlash ? ['480p', '720p'] : ['480p', '720p', '1080p'];
    if (!validRes.includes(res)) {
      return fail(`Atlas Cloud ${route.modelId} supports ${validRes.join(', ')} resolutions.`);
    }
    if (args.draft && args.resolution && args.resolution.toLowerCase() !== '480p') {
      return fail('Seedance 2.5 draft previews render at 480p.');
    }
    const durationVal =
      op === 'video-edit'
        ? -1
        : args.duration === undefined || args.duration === 'auto'
          ? -1
          : numericDuration(input);
    if (
      durationVal !== -1 &&
      (!Number.isInteger(durationVal) || durationVal < 4 || durationVal > 30)
    ) {
      return fail('Atlas Cloud Seedance 2.5 duration must be 4–30 seconds or auto.');
    }

    const common: Record<string, unknown> = {
      model: upstream,
      resolution: res,
      duration: durationVal,
      output_format: 'mp4',
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.audio !== undefined ? { generate_audio: args.audio } : {}),
      ...(!isUs ? { watermark: args.watermark ?? false } : {}),
      ...(canDraft && args.draft ? { draft: true } : {}),
    };

    if (op === 'text-to-video') {
      if (!args.prompt?.trim()) return fail('Seedance 2.5 text-to-video requires a prompt.');
      if (args.aspectRatio === 'source') return fail('Source aspect ratio requires input media.');
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'auto' &&
        !SEEDANCE_RATIOS.has(args.aspectRatio)
      ) {
        return fail('Unsupported Seedance 2.5 aspect ratio.');
      }
      if (args.aspectRatio) {
        common.ratio = args.aspectRatio === 'auto' ? 'adaptive' : args.aspectRatio;
      }
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: upstream,
          body: common,
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: true,
          isDraft: Boolean(args.draft),
        },
      };
    }

    if (op === 'image-to-video') {
      const first = frameUrl(input, 'first');
      if (!first) return fail('Atlas Cloud Seedance 2.5 image-to-video requires firstFrame.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud Seedance 2.5 image-to-video uses adaptive framing from firstFrame.',
        );
      }
      const last = frameUrl(input, 'last');
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: upstream,
          body: {
            ...common,
            image: first,
            ...(last ? { last_image: last } : {}),
            ratio: 'adaptive',
          },
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: true,
          isDraft: Boolean(args.draft),
        },
      };
    }

    const typeIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (typeIssue) return fail(typeIssue);
    const refImages = referenceUrls(input, 'image');
    const refVideos = referenceUrls(input, 'video');
    const refAudios = referenceUrls(input, 'audio');
    const imgLimit = isFlash ? 10 : 30;
    const vidLimit = isFlash ? 5 : 10;
    const audLimit = isFlash ? 5 : 10;
    const srcVid = sourceVideoUrl(input);
    const allVideos = srcVid ? [srcVid, ...refVideos] : refVideos;
    if ((op === 'video-edit' || op === 'video-extend') && !srcVid) {
      return fail(`Atlas Cloud Seedance 2.5 ${op} requires sourceVideo.`);
    }
    if ((op === 'video-edit' || op === 'video-extend') && refVideos.length > 0) {
      return fail(`Atlas Cloud Seedance 2.5 ${op} accepts exactly one video, the sourceVideo.`);
    }
    if (
      op === 'reference-to-video' &&
      refImages.length + allVideos.length + refAudios.length === 0
    ) {
      return fail('Seedance 2.5 reference-to-video requires at least one reference.');
    }
    if (refImages.length > imgLimit) {
      return fail(`Seedance 2.5 supports at most ${imgLimit} reference images.`);
    }
    if (allVideos.length > vidLimit) {
      return fail(`Seedance 2.5 supports at most ${vidLimit} videos.`);
    }
    if (refAudios.length > audLimit) {
      return fail(`Seedance 2.5 supports at most ${audLimit} reference audio clips.`);
    }
    if (
      (op === 'video-edit' || op === 'video-extend') &&
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source'
    ) {
      return fail('Seedance 2.5 video-edit and video-extend preserve source aspect ratio.');
    }
    if (
      op === 'reference-to-video' &&
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !SEEDANCE_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported Seedance 2.5 aspect ratio.');
    }
    const ratioVal =
      args.aspectRatio === undefined || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
        ? 'adaptive'
        : args.aspectRatio;
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body: {
          ...common,
          omni_reference_task_type:
            op === 'video-edit' ? 'edit' : op === 'video-extend' ? 'extend' : 'reference',
          ratio: ratioVal,
          ...(refImages.length ? { reference_images: refImages } : {}),
          ...(allVideos.length ? { reference_videos: allVideos } : {}),
          ...(refAudios.length ? { reference_audios: refAudios } : {}),
        },
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: true,
        isDraft: Boolean(args.draft),
      },
    };
  }

  // =========================================================================
  // 2. Seedance 2.0, 2.0 Fast, 2.0 Mini (standard + US)
  // =========================================================================
  if (
    route.modelId === 'bytedance/seedance-2.0' ||
    route.modelId === 'bytedance/seedance-2.0-fast' ||
    route.modelId === 'bytedance/seedance-2.0-mini'
  ) {
    if (count !== 1) return fail('Atlas Cloud Seedance returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') {
      return fail('Atlas Cloud Seedance 2.0 outputs MP4.');
    }
    const validRes =
      route.modelId === 'bytedance/seedance-2.0'
        ? ['480p', '720p', '1080p', '4k']
        : ['480p', '720p'];
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!validRes.includes(res)) {
      return fail(`Atlas Cloud ${route.modelId} supports ${validRes.join(', ')} resolutions.`);
    }
    const durationVal =
      args.duration === undefined || args.duration === 'auto' ? -1 : numericDuration(input);
    if (
      durationVal !== -1 &&
      (!Number.isInteger(durationVal) || durationVal < 4 || durationVal > 15)
    ) {
      return fail('Atlas Cloud Seedance 2.0 duration must be 4–15 seconds or auto.');
    }
    if (op === 'text-to-video' && !args.prompt?.trim()) {
      return fail('Seedance 2.0 text-to-video requires a prompt.');
    }
    if (op === 'text-to-video' && args.aspectRatio === 'source') {
      return fail('Source aspect ratio requires input media.');
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !SEEDANCE_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported Seedance 2.0 aspect ratio.');
    }
    const body: Record<string, unknown> = {
      model: upstream,
      resolution: res,
      duration: durationVal,
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.aspectRatio
        ? {
            ratio:
              args.aspectRatio === 'auto' || args.aspectRatio === 'source'
                ? 'adaptive'
                : args.aspectRatio,
          }
        : {}),
      ...(args.audio !== undefined ? { generate_audio: args.audio } : {}),
      ...(args.bitrateMode ? { bitrate_mode: args.bitrateMode } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(!isUs ? { watermark: args.watermark ?? false } : {}),
    };
    if (op === 'image-to-video') {
      const first = frameUrl(input, 'first');
      if (!first) return fail('Atlas Cloud Seedance 2.0 image-to-video requires firstFrame.');
      body.image = first;
      const last = frameUrl(input, 'last');
      if (last) body.last_image = last;
    } else if (op === 'reference-to-video') {
      const typeIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (typeIssue) return fail(typeIssue);
      const refImages = referenceUrls(input, 'image');
      const refVideos = referenceUrls(input, 'video');
      const refAudios = referenceUrls(input, 'audio');
      if (refImages.length + refVideos.length + refAudios.length === 0) {
        return fail('Seedance 2.0 reference-to-video requires at least one reference.');
      }
      if (refImages.length > 9) return fail('Seedance 2.0 supports at most 9 reference images.');
      if (refVideos.length > 3) return fail('Seedance 2.0 supports at most 3 reference videos.');
      if (refAudios.length > 3) return fail('Seedance 2.0 supports at most 3 reference audios.');
      if (refImages.length) body.reference_images = refImages;
      if (refVideos.length) body.reference_videos = refVideos;
      if (refAudios.length) body.reference_audios = refAudios;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: true,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 3. Seedance 1.0 Pro & 1.0 Pro Fast
  // =========================================================================
  if (
    route.modelId === 'bytedance/seedance-1.0-pro' ||
    route.modelId === 'bytedance/seedance-1.0-pro-fast'
  ) {
    const isFast = route.modelId === 'bytedance/seedance-1.0-pro-fast';
    if (count !== 1) return fail('Atlas Cloud Seedance 1.0 returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('Seedance 1.0 outputs MP4.');
    if (args.audio === true) return fail('Seedance 1.0 Pro does not generate native audio.');
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res)) {
      return fail('Seedance 1.0 Pro supports 480p, 720p, and 1080p.');
    }
    const dur = numericDuration(input);
    if (!Number.isInteger(dur) || dur < 2 || dur > 12) {
      return fail('Seedance 1.0 Pro requires an integer duration from 2 through 12 seconds.');
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !SEEDANCE_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported Seedance 1.0 Pro aspect ratio.');
    }
    const targetModel = isFast
      ? upstream
      : `bytedance/seedance-v1-pro-${op === 'text-to-video' ? 't2v' : 'i2v'}-${res}`;
    const body: Record<string, unknown> = {
      model: targetModel,
      duration: dur,
      ...(isFast ? { resolution: res } : {}),
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.aspectRatio && SEEDANCE_RATIOS.has(args.aspectRatio)
        ? { aspect_ratio: args.aspectRatio }
        : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-video' && !args.prompt?.trim()) {
      return fail('Seedance 1.0 Pro text-to-video requires a prompt.');
    }
    if (op === 'image-to-video') {
      const first = frameUrl(input, 'first');
      if (!first) return fail('Seedance 1.0 Pro image-to-video requires firstFrame.');
      body.image = first;
      if (!isFast) {
        const last = frameUrl(input, 'last');
        if (last) body.last_image = last;
      }
      if (isFast && !args.prompt?.trim()) {
        return fail('Atlas Cloud Seedance v1 Pro Fast image-to-video requires a prompt.');
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: targetModel,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 4. Kling 4.0 & Kling 4.0 Flash
  // =========================================================================
  if (route.modelId === 'kling/kling-4.0' || route.modelId === 'kling/kling-4.0-flash') {
    const isFlash = route.modelId === 'kling/kling-4.0-flash';
    if (count !== 1) return fail('Atlas Cloud Kling 4.0 returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('Kling 4.0 outputs MP4.');
    if (args.audio === false) return fail('Atlas Cloud Kling 4.0 native audio cannot be disabled.');
    const validRes = isFlash ? ['720p'] : ['720p', '1080p', '4k'];
    const res = (args.resolution ?? (isFlash ? '720p' : '1080p')).toLowerCase();
    if (!validRes.includes(res)) {
      return fail(`Atlas Cloud ${route.modelId} supports ${validRes.join(', ')}.`);
    }
    const maxDur = isFlash ? 20 : 30;
    const dur =
      args.duration === undefined && op === 'video-edit' ? undefined : numericDuration(input);
    if (dur !== undefined && (!Number.isInteger(dur) || dur < 3 || dur > maxDur)) {
      return fail(`Atlas Cloud ${route.modelId} duration must be 3–${maxDur} seconds.`);
    }
    const body: Record<string, unknown> = {
      model: upstream,
      resolution: res,
      ...(dur !== undefined ? { duration: dur } : {}),
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
    };
    if (op === 'text-to-video') {
      if (!args.prompt?.trim()) return fail('Kling 4.0 text-to-video requires a prompt.');
      if (args.aspectRatio === 'source') return fail('Source aspect ratio requires input media.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && !KLING_RATIOS.has(args.aspectRatio)) {
        return fail('Kling 4.0 text-to-video supports 16:9, 9:16, 1:1, and 21:9.');
      }
      if (args.aspectRatio && KLING_RATIOS.has(args.aspectRatio)) {
        body.aspect_ratio = args.aspectRatio;
      }
    } else if (op === 'image-to-video') {
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud Kling 4.0 image-to-video preserves firstFrame aspect ratio and does not accept explicit aspectRatio overrides.',
        );
      }
      const first = frameUrl(input, 'first');
      if (!first) return fail('Kling 4.0 image-to-video requires firstFrame.');
      body.image = first;
      if (!isFlash) {
        const last = frameUrl(input, 'last');
        if (last) body.last_image = last;
        if (args.keyframes?.length) {
          if (args.keyframes.length > 8) {
            return fail('Atlas Cloud Kling 4.0 supports at most 8 middle_images keyframes.');
          }
          body.middle_images = args.keyframes.map((kf) => assetReferenceUrl(kf.image)!);
        }
      }
    } else if (op === 'reference-to-video' || op === 'video-edit') {
      if (!args.prompt?.trim()) return fail(`Kling 4.0 ${op} requires a prompt.`);
      const typeIssue = referenceTypeIssue(input, ['image', 'video']);
      if (typeIssue) return fail(typeIssue);
      const refImages = referenceUrls(input, 'image');
      const refVideos = referenceUrls(input, 'video');
      if (refImages.length > 10) return fail('Kling 4.0 supports at most 10 reference images.');
      const maxVid = op === 'video-edit' ? 4 : 5;
      if (refVideos.length > maxVid)
        return fail(`Kling 4.0 ${op} supports at most ${maxVid} reference videos.`);
      if (refImages.length) body.reference_images = refImages;
      if (refVideos.length) body.reference_videos = refVideos;
      if (args.elements?.length) {
        const built = buildKlingInlineElements(args.elements);
        if (!built.ok) return fail(built.error);
        body.elements = built.items;
      }
      if (op === 'video-edit') {
        if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
          return fail(
            'Atlas Cloud Kling 4.0 video-edit preserves sourceVideo aspect ratio and does not accept explicit aspectRatio overrides.',
          );
        }
        const srcVid = sourceVideoUrl(input);
        if (!srcVid) return fail('Kling 4.0 video-edit requires sourceVideo.');
        body.video = srcVid;
      } else {
        const first = frameUrl(input, 'first');
        if (first) body.image = first;
        if (!isFlash) {
          const last = frameUrl(input, 'last');
          if (last) body.last_image = last;
        }
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'auto' &&
          args.aspectRatio !== 'source' &&
          !KLING_RATIOS.has(args.aspectRatio)
        ) {
          return fail('Kling 4.0 reference-to-video supports auto, 16:9, 9:16, 1:1, and 21:9.');
        }
        if (args.aspectRatio) {
          body.aspect_ratio = args.aspectRatio === 'source' ? 'auto' : args.aspectRatio;
        }
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 5. Alibaba HappyHorse 1.1
  // =========================================================================
  if (route.modelId === 'alibaba/happy-horse-1.1') {
    if (count !== 1) return fail('Atlas Cloud HappyHorse 1.1 returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4')
      return fail('HappyHorse 1.1 outputs MP4.');
    if (args.audio === false)
      return fail('Atlas Cloud HappyHorse 1.1 native audio cannot be disabled.');
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res))
      return fail('HappyHorse 1.1 supports 480p, 720p, 1080p.');
    const dur = numericDuration(input);
    if (!Number.isInteger(dur) || dur < 3 || dur > 15) {
      return fail('HappyHorse 1.1 duration must be an integer from 3 through 15 seconds.');
    }
    const body: Record<string, unknown> = {
      model: upstream,
      resolution: res,
      duration: dur,
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-video') {
      if (!args.prompt?.trim()) return fail('HappyHorse 1.1 text-to-video requires a prompt.');
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'auto' &&
        !HAPPYHORSE_RATIOS.has(args.aspectRatio)
      ) {
        return fail('Unsupported HappyHorse 1.1 aspect ratio.');
      }
      if (args.aspectRatio && HAPPYHORSE_RATIOS.has(args.aspectRatio))
        body.ratio = args.aspectRatio;
    } else if (op === 'image-to-video') {
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud HappyHorse 1.1 image-to-video preserves firstFrame aspect ratio and does not accept explicit aspectRatio overrides.',
        );
      }
      const first = frameUrl(input, 'first');
      if (!first) return fail('HappyHorse 1.1 image-to-video requires firstFrame.');
      body.image = first;
    } else {
      if (!args.prompt?.trim()) return fail('HappyHorse 1.1 reference-to-video requires a prompt.');
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 9) {
        return fail('HappyHorse 1.1 reference-to-video requires 1–9 reference images.');
      }
      body.images = imgs;
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        if (!HAPPYHORSE_RATIOS.has(args.aspectRatio))
          return fail('Unsupported HappyHorse 1.1 aspect ratio.');
        body.ratio = args.aspectRatio;
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 6. Alibaba HappyWan & HappyWan Prime
  // =========================================================================
  if (route.modelId === 'alibaba/happy-wan' || route.modelId === 'alibaba/happy-wan-prime') {
    if (count !== 1) return fail('Atlas Cloud HappyWan returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('HappyWan outputs MP4.');
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res))
      return fail('HappyWan supports 480p, 720p, 1080p.');
    const body: Record<string, unknown> = {
      model: upstream,
      resolution: res,
      output_format: 'mp4',
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.audio !== undefined ? { generate_audio: args.audio } : {}),
      watermark: args.watermark ?? false,
    };
    if (op === 'video-edit') {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid || !args.prompt?.trim())
        return fail('HappyWan video-edit requires prompt and sourceVideo.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud HappyWan video-edit preserves sourceVideo aspect ratio (auto only) and does not accept explicit aspectRatio overrides.',
        );
      }
      const typeIssue = referenceTypeIssue(input, ['image', 'audio']);
      if (typeIssue) return fail(typeIssue);
      body.video = srcVid;
      body.duration = -1;
      body.aspect_ratio = 'auto';
      const refImages = referenceUrls(input, 'image');
      const refAudios = referenceUrls(input, 'audio');
      if (refImages.length > 50) return fail('HappyWan supports at most 50 reference images.');
      if (refAudios.length > 10) return fail('HappyWan supports at most 10 reference audio clips.');
      if (refImages.length) body.reference_images = refImages;
      if (refAudios.length) body.reference_audios = refAudios;
    } else if (op === 'video-extend') {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid || !args.prompt?.trim())
        return fail('HappyWan video-extend requires prompt and sourceVideo.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud HappyWan video-extend preserves sourceVideo aspect ratio (auto only) and does not accept explicit aspectRatio overrides.',
        );
      }
      const dur =
        args.duration === undefined || args.duration === 'auto' ? -1 : numericDuration(input);
      if (dur !== -1 && (!Number.isInteger(dur) || dur < 2 || dur > 45)) {
        return fail('HappyWan video-extend duration must be 2–45 seconds or auto.');
      }
      body.video = srcVid;
      body.duration = dur;
      body.aspect_ratio = 'auto';
    } else {
      const dur =
        args.duration === undefined || args.duration === 'auto' ? -1 : numericDuration(input);
      if (dur !== -1 && (!Number.isInteger(dur) || dur < 2 || dur > 45)) {
        return fail('HappyWan duration must be 2–45 seconds or auto.');
      }
      body.duration = dur;
      if (op === 'text-to-video') {
        if (!args.prompt?.trim()) return fail('HappyWan text-to-video requires a prompt.');
        if (args.aspectRatio === 'source') return fail('Source aspect ratio requires input media.');
      }
      if (args.aspectRatio) {
        if (
          args.aspectRatio !== 'auto' &&
          args.aspectRatio !== 'source' &&
          !SEEDANCE_RATIOS.has(args.aspectRatio)
        ) {
          return fail('Unsupported HappyWan aspect ratio.');
        }
        body.aspect_ratio = args.aspectRatio === 'source' ? 'auto' : args.aspectRatio;
      }
      if (op === 'image-to-video') {
        const first = frameUrl(input, 'first');
        const last = frameUrl(input, 'last');
        if (!first && !last)
          return fail('HappyWan image-to-video requires firstFrame or lastFrame.');
        if (first) body.image = first;
        if (last) body.last_image = last;
      } else if (op === 'reference-to-video') {
        if (!args.prompt?.trim()) return fail('HappyWan reference-to-video requires a prompt.');
        const typeIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
        if (typeIssue) return fail(typeIssue);
        const refImages = referenceUrls(input, 'image');
        const refVideos = referenceUrls(input, 'video');
        const refAudios = referenceUrls(input, 'audio');
        if (refImages.length + refVideos.length + refAudios.length === 0) {
          return fail('HappyWan reference-to-video requires at least one reference.');
        }
        if (refImages.length > 50) return fail('HappyWan supports at most 50 reference images.');
        if (refVideos.length > 10) return fail('HappyWan supports at most 10 reference videos.');
        if (refAudios.length > 10)
          return fail('HappyWan supports at most 10 reference audio clips.');
        if (refImages.length) body.reference_images = refImages;
        if (refVideos.length) body.reference_videos = refVideos;
        if (refAudios.length) body.reference_audios = refAudios;
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 7. Alibaba Wan 3.0 & Wan 3.0 Prime
  // =========================================================================
  if (route.modelId === 'alibaba/wan-3.0' || route.modelId === 'alibaba/wan-3.0-prime') {
    if (count !== 1) return fail('Atlas Cloud Wan 3.0 returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('Wan 3.0 outputs MP4.');
    if (!args.prompt?.trim()) return fail('Atlas Cloud Wan 3.0 requires a prompt.');
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res))
      return fail('Wan 3.0 supports 480p, 720p, 1080p.');
    const dur =
      args.duration === undefined || args.duration === 'auto' ? -1 : numericDuration(input);
    if (dur !== -1 && (!Number.isInteger(dur) || dur < 2 || dur > 30)) {
      return fail('Wan 3.0 duration must be 2–30 seconds or auto.');
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      resolution: res,
      duration: dur,
      ...(args.audio !== undefined ? { audio: args.audio } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-video') {
      if (args.aspectRatio === 'source') return fail('Source aspect ratio requires input media.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && !WAN_RATIOS.has(args.aspectRatio)) {
        return fail('Wan 3.0 supports 16:9, 4:3, 1:1, 3:4, and 9:16.');
      }
      if (args.aspectRatio)
        body.ratio = args.aspectRatio === 'auto' ? 'adaptive' : args.aspectRatio;
    } else if (op === 'image-to-video') {
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud Wan 3.0 image-to-video inherits framing from firstFrame and does not accept explicit aspectRatio overrides.',
        );
      }
      const first = frameUrl(input, 'first');
      if (!first) return fail('Wan 3.0 image-to-video requires firstFrame.');
      body.image = first;
      const last = frameUrl(input, 'last');
      if (last) body.last_image = last;
    } else {
      const refs = args.references ?? [];
      if (!refs.length) return fail('Wan 3.0 reference-to-video requires at least one reference.');
      const mediaRefs = refs.filter((r) => r.type !== 'document');
      const docRefs = refs.filter((r) => r.type === 'document');
      if (mediaRefs.length > 20) return fail('Wan 3.0 supports at most 20 media references.');
      if (docRefs.length > 1) return fail('Wan 3.0 supports at most 1 document reference.');
      if (mediaRefs.length) {
        body.refers = mediaRefs.map((r) => ({ url: assetReferenceUrl(r.asset)!, type: r.type }));
      }
      if (docRefs.length === 1) {
        body.file = assetReferenceUrl(docRefs[0]!.asset)!;
        // Atlas reads a document only with thinking on, which is off by default for Wan 3.0.
        body.enable_thinking = true;
      }
      if (args.thinking !== undefined) body.enable_thinking = args.thinking;
      if (args.aspectRatio) {
        if (
          args.aspectRatio !== 'auto' &&
          args.aspectRatio !== 'source' &&
          !WAN_RATIOS.has(args.aspectRatio)
        ) {
          return fail('Wan 3.0 supports adaptive, 16:9, 4:3, 1:1, 3:4, and 9:16.');
        }
        body.ratio =
          args.aspectRatio === 'auto' || args.aspectRatio === 'source'
            ? 'adaptive'
            : args.aspectRatio;
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 8. MiniMax H3 (standard & developer) & MiniMax H3 Max
  // =========================================================================
  if (route.modelId === 'minimax/h3' || route.modelId === 'minimax/h3-max') {
    const isMax = route.modelId === 'minimax/h3-max';
    if (count !== 1) return fail('Atlas Cloud MiniMax H3 returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('MiniMax H3 outputs MP4.');
    if (args.audio === false) return fail('MiniMax H3 native audio cannot be disabled.');
    if (!args.prompt?.trim()) return fail('Atlas Cloud MiniMax H3 requires a prompt.');
    const validRes = !isDev && !isMax ? ['480P', '768P', '2K'] : ['480P', '768P'];
    const resUpper = (args.resolution ?? '768P').toUpperCase();
    if (!validRes.includes(resUpper)) {
      return fail(
        `Atlas Cloud ${route.providerModelName ?? route.modelId} supports ${validRes.join(', ')}.`,
      );
    }
    const minDur = isMax ? 5 : 4;
    const dur = numericDuration(input);
    if (!Number.isInteger(dur) || dur < minDur || dur > 15) {
      return fail(`MiniMax H3 duration must be an integer from ${minDur} through 15 seconds.`);
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      resolution: resUpper,
      duration: dur,
      prompt_expansion: promptExpansionEnabled(args.promptExpansion),
    };
    if (op === 'text-to-video') {
      if (args.aspectRatio === 'source') return fail('Source aspect ratio requires input media.');
      const ratio = !args.aspectRatio || args.aspectRatio === 'auto' ? '16:9' : args.aspectRatio;
      if (!SEEDANCE_RATIOS.has(ratio)) return fail('Unsupported MiniMax H3 aspect ratio.');
      body.ratio = ratio;
    } else if (op === 'image-to-video') {
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud MiniMax H3 image-to-video uses adaptive framing from firstFrame and does not accept explicit aspectRatio overrides.',
        );
      }
      const first = frameUrl(input, 'first');
      const last = frameUrl(input, 'last');
      if (!first && !last)
        return fail('MiniMax H3 image-to-video requires firstFrame or lastFrame.');
      if (first) body.image = first;
      if (last) body.end_image = last;
      body.ratio = 'adaptive';
    } else {
      const typeIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (typeIssue) return fail(typeIssue);
      const refs = args.references ?? [];
      if (refs.length < 1 || refs.length > 12) {
        return fail('MiniMax H3 reference-to-video requires 1–12 references.');
      }
      if (!refs.some((r) => r.type === 'image' || r.type === 'video')) {
        return fail(
          'MiniMax H3 reference-to-video requires at least one image or video reference.',
        );
      }
      body.refers = refs.map((r) => ({ url: assetReferenceUrl(r.asset)!, type: r.type }));
      if (args.aspectRatio) {
        if (
          args.aspectRatio !== 'auto' &&
          args.aspectRatio !== 'source' &&
          !SEEDANCE_RATIOS.has(args.aspectRatio)
        ) {
          return fail('Unsupported MiniMax H3 aspect ratio.');
        }
        body.ratio =
          args.aspectRatio === 'auto' || args.aspectRatio === 'source'
            ? 'adaptive'
            : args.aspectRatio;
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 9. Google Gemini Omni 1.1 Flash & 1.2 Flash
  // =========================================================================
  if (
    route.modelId === 'google/gemini-omni-1.1-flash' ||
    route.modelId === 'google/gemini-omni-1.2-flash'
  ) {
    const is12 = route.modelId === 'google/gemini-omni-1.2-flash';
    if (count !== 1) return fail('Atlas Cloud Gemini Omni returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('Gemini Omni outputs MP4.');
    if (args.audio === false) return fail('Gemini Omni native audio cannot be disabled.');
    if (!args.prompt?.trim()) return fail('Atlas Cloud Gemini Omni requires a prompt.');

    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
    };
    if (op === 'video-edit') {
      if (args.resolution !== undefined) {
        return fail(
          'Atlas Cloud Gemini Omni video-edit derives output resolution from sourceVideo and does not accept resolution overrides.',
        );
      }
      const srcVid = sourceVideoUrl(input);
      if (!srcVid) return fail('Gemini Omni video-edit requires sourceVideo.');
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail('Gemini Omni video-edit preserves source aspect ratio.');
      }
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      body.video = srcVid;
      const imgs = referenceUrls(input, 'image');
      if (imgs.length) body.reference_images = imgs;
    } else {
      const res = (args.resolution ?? '720p').toLowerCase();
      if (!['720p', '1080p', '4k'].includes(res)) {
        return fail('Atlas Cloud Gemini Omni supports 720p, 1080p, and 4K.');
      }
      const maxDur = op === 'video-extend' ? 10 : is12 ? 15 : 10;
      const dur = numericDuration(input);
      if (!Number.isInteger(dur) || dur < 3 || dur > maxDur) {
        return fail(`Atlas Cloud Gemini Omni ${op} duration must be 3–${maxDur} seconds.`);
      }
      body.resolution = res;
      body.duration = dur;
      if (op === 'video-extend') {
        const srcVid = sourceVideoUrl(input);
        if (!srcVid) return fail('Gemini Omni video-extend requires sourceVideo.');
        if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
          return fail(
            'Atlas Cloud Gemini Omni video-extend preserves sourceVideo aspect ratio and does not accept explicit aspectRatio overrides.',
          );
        }
        const typeIssue = referenceTypeIssue(input, ['image']);
        if (typeIssue) return fail(typeIssue);
        body.video = srcVid;
        const imgs = referenceUrls(input, 'image');
        if (imgs.length) body.reference_images = imgs;
      } else {
        if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
          if (!OMNI_RATIOS.has(args.aspectRatio)) {
            return fail('Atlas Cloud Gemini Omni supports 16:9 and 9:16 aspect ratios.');
          }
          body.aspect_ratio = args.aspectRatio;
        }
        if (op === 'image-to-video') {
          const first = frameUrl(input, 'first');
          if (!first) return fail('Gemini Omni image-to-video requires firstFrame.');
          body.image = first;
          const last = frameUrl(input, 'last');
          if (last) body.last_image = last;
        } else if (op === 'reference-to-video') {
          const typeIssue = referenceTypeIssue(input, ['image', 'video']);
          if (typeIssue) return fail(typeIssue);
          const imgs = referenceUrls(input, 'image');
          const vids = referenceUrls(input, 'video');
          if (imgs.length + vids.length === 0) {
            return fail(
              'Gemini Omni reference-to-video requires at least one image or video reference.',
            );
          }
          if (imgs.length) body.reference_images = imgs;
          if (vids.length) body.reference_videos = vids;
        }
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 10. BFL FLUX 3 Video
  // =========================================================================
  if (route.modelId === 'bfl/flux-3-video') {
    if (count !== 1) return fail('Atlas Cloud FLUX 3 Video returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4') return fail('FLUX 3 Video outputs MP4.');
    if (op === 'video-edit') {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid || !args.prompt?.trim()) {
        return fail('FLUX 3 Video edit requires prompt and sourceVideo.');
      }
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: upstream,
          body: { model: upstream, prompt: args.prompt, video_url: srcVid },
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: false,
          isDraft: false,
        },
      };
    }
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['720p', '1080p'].includes(res))
      return fail('Atlas Cloud FLUX 3 Video supports 720p and 1080p.');
    const dur = numericDuration(input);
    if (!Number.isInteger(dur) || dur < 5 || dur > 20) {
      return fail(
        'Atlas Cloud FLUX 3 Video duration must be an integer from 5 through 20 seconds.',
      );
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !FLUX_VIDEO_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported FLUX 3 Video aspect ratio.');
    }
    let targetModel = upstream;
    const body: Record<string, unknown> = {
      resolution: res,
      duration: dur,
      ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
      ...(args.aspectRatio
        ? { aspect_ratio: args.aspectRatio === 'source' ? 'auto' : args.aspectRatio }
        : {}),
      ...(args.audio !== undefined ? { generate_audio: args.audio } : {}),
    };
    if (op === 'text-to-video') {
      if (!args.prompt?.trim()) return fail('FLUX 3 text-to-video requires a prompt.');
    } else if (op === 'image-to-video') {
      const first = frameUrl(input, 'first');
      const last = frameUrl(input, 'last');
      if (!first) return fail('Atlas Cloud FLUX 3 image-to-video requires firstFrame.');
      if (last) {
        targetModel = 'black-forest-labs/flux-3/first-last-frame-to-video';
        body.start_image_url = first;
        body.end_image_url = last;
      } else {
        body.image_url = first;
      }
    } else {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid) return fail('FLUX 3 video-extend requires sourceVideo.');
      body.video_url = srcVid;
    }
    body.model = targetModel;
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: targetModel,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 11. xAI Grok Imagine Video (1.5, 1.5 Lite, Edit/Extend)
  // =========================================================================
  if (
    route.modelId === 'xai/grok-imagine-video-1.5' ||
    route.modelId === 'xai/grok-imagine-video-1.5-lite' ||
    route.modelId === 'xai/grok-imagine-video'
  ) {
    const isLite = route.modelId === 'xai/grok-imagine-video-1.5-lite';
    const isBase = route.modelId === 'xai/grok-imagine-video';
    if (count !== 1) return fail('Atlas Cloud Grok Imagine Video returns one video per job.');
    if (args.outputFormat && args.outputFormat !== 'mp4')
      return fail('Grok Imagine Video outputs MP4.');
    if (!args.prompt?.trim()) return fail('Atlas Cloud Grok Imagine Video requires a prompt.');
    if (!isLite && args.audio === false) {
      return fail('Audio cannot be disabled on this Atlas Cloud Grok Imagine Video route.');
    }
    if (isLite && isDev && args.audio === false) {
      return fail('Audio toggle is not exposed on Grok Imagine Video 1.5 Lite Developer.');
    }

    if (isBase && op === 'video-edit') {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid) return fail('Grok Imagine Video edit requires sourceVideo.');
      if (args.resolution !== undefined && args.resolution.toLowerCase() !== '720p') {
        return fail('Atlas Cloud Grok Imagine Video edit supports 720p output only.');
      }
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud Grok Imagine Video edit preserves sourceVideo aspect ratio and does not accept explicit aspectRatio overrides.',
        );
      }
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: upstream,
          body: { model: upstream, prompt: args.prompt, video_url: srcVid },
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: false,
          isDraft: false,
        },
      };
    }

    if (isBase && op === 'video-extend') {
      const srcVid = sourceVideoUrl(input);
      if (!srcVid) return fail('Grok Imagine Video extend requires sourceVideo.');
      if (args.resolution !== undefined && args.resolution.toLowerCase() !== '720p') {
        return fail('Atlas Cloud Grok Imagine Video extend supports 720p output only.');
      }
      if (args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source') {
        return fail(
          'Atlas Cloud Grok Imagine Video extend preserves sourceVideo aspect ratio and does not accept explicit aspectRatio overrides.',
        );
      }
      const dur = numericDuration(input);
      if (!Number.isInteger(dur) || dur < 2 || dur > 10) {
        return fail('Grok Imagine Video extend duration must be 2–10 seconds.');
      }
      return {
        ok: true,
        spec: {
          endpoint: 'generateVideo',
          model: upstream,
          body: { model: upstream, prompt: args.prompt, video_url: srcVid, duration: dur },
          expectedMediaKind: 'video',
          expectedOutputFormat: 'mp4',
          expectedCount: 1,
          isSeedance2x: false,
          isDraft: false,
        },
      };
    }

    if (isBase) {
      return fail('Atlas Cloud Grok Imagine Video supports video-edit and video-extend only.');
    }

    const validRes = op === 'reference-to-video' ? ['480p', '720p'] : ['480p', '720p', '1080p'];
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!validRes.includes(res)) {
      return fail(`Atlas Cloud ${route.modelId} ${op} supports ${validRes.join(', ')}.`);
    }
    const dur = numericDuration(input);
    if (!Number.isInteger(dur) || dur < 1 || dur > 15) {
      return fail('Grok Imagine Video duration must be 1–15 seconds.');
    }
    const allowedRatios = isLite && !isDev ? XAI_VIDEO_LITE_RATIOS : XAI_VIDEO_RATIOS;
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !allowedRatios.has(args.aspectRatio)
    ) {
      return fail('Unsupported Grok Imagine Video aspect ratio.');
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      duration: dur,
      resolution: res,
      ...(args.aspectRatio && allowedRatios.has(args.aspectRatio)
        ? { aspect_ratio: args.aspectRatio }
        : {}),
      ...(isLite && !isDev && args.audio !== undefined ? { generate_audio: args.audio } : {}),
    };
    if (op === 'image-to-video') {
      const first = frameUrl(input, 'first');
      if (!first) return fail('Grok Imagine Video image-to-video requires firstFrame.');
      body[isLite ? 'image' : 'image_url'] = first;
    } else if (op === 'reference-to-video') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 7) {
        return fail('Grok Imagine Video reference-to-video requires 1–7 reference images.');
      }
      body.image_urls = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateVideo',
        model: upstream,
        body,
        expectedMediaKind: 'video',
        expectedOutputFormat: 'mp4',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 12. OpenAI GPT Image (2, 2.5, 2.6 — standard & developer)
  // =========================================================================
  if (route.modelId.startsWith('openai/gpt-image-')) {
    const isGpt2 = route.modelId === 'openai/gpt-image-2';
    const isGpt26 = route.modelId.startsWith('openai/gpt-image-2.6-');
    if (!args.prompt?.trim()) return fail('Atlas Cloud GPT Image requires a prompt.');
    if (isGpt2 && count !== 1)
      return fail('Atlas Cloud GPT Image 2 generates one image per request.');
    if (!isGpt2 && (count < 1 || count > 10))
      return fail('Atlas Cloud GPT Image supports 1–10 images.');
    const allowedFormats = isGpt2 ? ['jpeg', 'png'] : ['png', 'jpeg', 'webp'];
    const outFmt = args.outputFormat ?? (isGpt2 ? 'png' : 'png');
    if (!allowedFormats.includes(outFmt)) {
      return fail(
        `Atlas Cloud ${route.modelId} supports ${allowedFormats.join(', ')} output formats.`,
      );
    }
    if (args.background === 'transparent' && outFmt === 'jpeg') {
      return fail('Transparent background requires png or webp output.');
    }
    const sizeRes = resolveGptImageSize(args, !isGpt2);
    if (!sizeRes.ok) return fail(sizeRes.error);

    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      size: sizeRes.size,
      output_format: outFmt,
      ...(!isGpt2 ? { n: count } : {}),
    };
    if (isGpt2) {
      const q = args.quality ?? 'medium';
      if (!['low', 'medium', 'high'].includes(q)) {
        return fail('Atlas Cloud GPT Image 2 supports quality low, medium, or high.');
      }
      body.quality = q;
    } else if (!isDev) {
      const q = args.quality ?? 'medium';
      if (!['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(q)) {
        return fail('Unsupported GPT Image quality tier.');
      }
      body.quality = q;
      if (isGpt26 && args.complexity) body.complexity = args.complexity;
      if (args.background) body.background = args.background;
    } else {
      if (args.quality !== undefined && args.quality !== 'auto' && args.quality !== 'medium') {
        return fail('Atlas Cloud GPT Image 2.5 Developer uses fixed default quality.');
      }
      if (args.background) body.background = args.background;
    }
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (!imgs.length) return fail('GPT Image edit requires at least one reference image.');
      body.images = imgs;
      if (!isGpt2 && !isDev && args.mask) {
        body.mask = assetReferenceUrl(args.mask);
      }
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedOutputFormat: outFmt,
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 13. Kling Image 4.0
  // =========================================================================
  if (route.modelId === 'kling/kling-image-4.0') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud Kling Image 4.0 requires a prompt.');
    if (count < 1 || count > 9) return fail('Atlas Cloud Kling Image 4.0 supports 1–9 images.');
    const res = (args.resolution ?? '2k').toLowerCase();
    if (!['2k', '4k', '8k'].includes(res)) return fail('Kling Image 4.0 supports 2K, 4K, 8K.');
    if (args.aspectRatio) {
      if (args.aspectRatio === 'source' && op === 'text-to-image') {
        return fail('Source aspect ratio requires input media.');
      }
      if (
        args.aspectRatio !== 'auto' &&
        args.aspectRatio !== 'source' &&
        !KLING_IMAGE_RATIOS.has(args.aspectRatio)
      ) {
        return fail(
          'Atlas Cloud Kling Image 4.0 supports auto, 16:9, 9:16, 1:1, 4:3, 3:4, 3:2, 2:3, and 21:9.',
        );
      }
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      resolution: res,
      num_images: count,
      ...(args.aspectRatio
        ? { aspect_ratio: args.aspectRatio === 'source' ? 'auto' : args.aspectRatio }
        : {}),
    };
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 10) {
        return fail('Kling Image 4.0 edit requires 1–10 reference images.');
      }
      body.reference_images = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 14. Google Nano Banana family (3, 2.1, Pro, 2, 2 Lite)
  // =========================================================================
  if (route.modelId.startsWith('google/nano-banana-')) {
    if (count !== 1) return fail('Atlas Cloud Nano Banana returns one image per job.');
    if (route.modelId === 'google/nano-banana-3' && op === 'image-upscale') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length !== 1) {
        return fail('Nano Banana 3 upscale requires exactly one reference image.');
      }
      const res = (args.resolution ?? '2k').toLowerCase();
      if (!['2k', '4k', '8k'].includes(res))
        return fail('Nano Banana 3 upscale supports 2K, 4K, 8K.');
      return {
        ok: true,
        spec: {
          endpoint: 'generateImage',
          model: upstream,
          body: { model: upstream, reference_images: imgs, resolution: res },
          expectedMediaKind: 'image',
          expectedCount: 1,
          isSeedance2x: false,
          isDraft: false,
        },
      };
    }

    if (!args.prompt?.trim()) return fail(`Atlas Cloud ${route.modelId} requires a prompt.`);
    const isNb3 = route.modelId === 'google/nano-banana-3';
    const isNb21 = route.modelId === 'google/nano-banana-2.1';
    const isNbLite = route.modelId === 'google/nano-banana-2-lite';
    const validRes = isUltra
      ? ['4k']
      : isNbLite
        ? ['1k']
        : isNb3
          ? ['1k', '2k', '4k', '8k']
          : ['1k', '2k', '4k'];
    const res = (args.resolution ?? (isUltra ? '4k' : '1k')).toLowerCase();
    if (!validRes.includes(res)) {
      return fail(
        `Atlas Cloud ${route.providerModelName ?? route.modelId} supports ${validRes.join(', ')}.`,
      );
    }
    const ratioSet = isNb3 || isNb21 ? NB_EXTENDED_RATIOS : NB_STD_RATIOS;
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !ratioSet.has(args.aspectRatio)
    ) {
      return fail(`Unsupported aspect ratio ${args.aspectRatio} for ${route.modelId}.`);
    }
    if (args.outputFormat && !['png', 'jpeg'].includes(args.outputFormat)) {
      return fail(`Atlas Cloud ${route.modelId} supports png or jpeg output format.`);
    }
    if (
      args.thinkingLevel &&
      (route.modelId === 'google/nano-banana-2' || isNbLite) &&
      args.thinkingLevel === 'medium'
    ) {
      return fail(`Atlas Cloud ${route.modelId} supports thinkingLevel minimal or high.`);
    }

    let targetModel = upstream;
    const body: Record<string, unknown> = {
      prompt: args.prompt,
      resolution: res,
      // Nano Banana Pro and 2 have no "auto" value: they choose the shape when it is left out.
      ...(args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      (args.aspectRatio !== 'auto' || isNb3 || isNb21 || isNbLite)
        ? { aspect_ratio: args.aspectRatio }
        : {}),
      ...(args.outputFormat ? { output_format: args.outputFormat } : {}),
      ...(args.thinkingLevel ? { thinking_level: args.thinkingLevel } : {}),
      ...(args.grounding !== undefined ? { enable_web_search: args.grounding } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(isNb3 && args.background ? { background: args.background } : {}),
    };

    if (op === 'image-edit') {
      if (isNb3) {
        const typeIssue = referenceTypeIssue(input, ['image', 'document']);
        if (typeIssue) return fail(typeIssue);
        const imgs = referenceUrls(input, 'image');
        const docs = referenceUrls(input, 'document');
        if (imgs.length + docs.length === 0) {
          return fail(
            'Nano Banana 3 image-edit requires at least one image or document reference.',
          );
        }
        if (docs.length > 0) {
          if (args.mask) {
            return fail('Nano Banana 3 mask editing is not combined with document references.');
          }
          if (docs.length > 10)
            return fail('Nano Banana 3 supports at most 10 document references.');
          targetModel = 'google/nano-banana-3/reference-to-image';
          if (imgs.length) body.reference_images = imgs;
          body.reference_documents = docs;
        } else {
          if (imgs.length > 14) return fail('Nano Banana 3 supports at most 14 reference images.');
          body.reference_images = imgs;
          if (args.mask) body.mask_image = assetReferenceUrl(args.mask);
        }
      } else {
        const typeIssue = referenceTypeIssue(input, ['image']);
        if (typeIssue) return fail(typeIssue);
        const imgs = referenceUrls(input, 'image');
        const maxImgs = route.modelId === 'google/nano-banana-pro' ? 10 : 14;
        if (imgs.length < 1 || imgs.length > maxImgs) {
          return fail(`Atlas Cloud ${route.modelId} edit requires 1–${maxImgs} reference images.`);
        }
        body[isNb21 ? 'reference_images' : 'images'] = imgs;
      }
    }
    body.model = targetModel;
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: targetModel,
        body,
        expectedMediaKind: 'image',
        expectedOutputFormat: args.outputFormat,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 15. MiniMax H3 Image (std, highspeed, developer)
  // =========================================================================
  if (route.modelId === 'minimax/h3-image' || route.modelId === 'minimax/h3-image-highspeed') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud MiniMax H3 Image requires a prompt.');
    if (count < 1 || count > 10) return fail('MiniMax H3 Image supports 1–10 images.');
    const outFmt = resolveAtlasCloudOutputMeta({ route, input }).expectedOutputFormat ?? 'jpeg';
    if (!['jpeg', 'png', 'webp'].includes(outFmt)) {
      return fail('MiniMax H3 Image supports jpeg, png, or webp.');
    }
    if (args.outputCompression !== undefined && outFmt === 'png') {
      return fail('outputCompression applies only to jpeg or webp output.');
    }
    if (op !== 'text-to-image' && op !== 'image-edit') {
      return fail(`Atlas Cloud MiniMax H3 Image does not support operation ${op}.`);
    }
    const resolvedSize = resolveAtlasCloudMiniMaxImageSize(args, op, isDev);
    if (!resolvedSize.ok) return fail(resolvedSize.error);
    const sizeStr = resolvedSize.size;
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      size: sizeStr,
      num_images: count,
      output_format: outFmt,
      ...(args.outputCompression !== undefined
        ? { output_compression: args.outputCompression }
        : {}),
      ...(!isDev && op === 'text-to-image' && args.promptExpansion !== undefined
        ? { enable_prompt_expansion: promptExpansionEnabled(args.promptExpansion) }
        : {}),
    };
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (!imgs.length) return fail('MiniMax H3 Image edit requires at least one reference image.');
      body.reference_images = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedOutputFormat: outFmt,
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 16. BFL FLUX 3 Image
  // =========================================================================
  if (route.modelId === 'bfl/flux-3-image') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud FLUX 3 Image requires a prompt.');
    if (count !== 1) return fail('Atlas Cloud FLUX 3 Image generates one image per job.');
    const res = (args.resolution ?? '1k').toLowerCase();
    if (!['768sq', '1k', '2k', '4k'].includes(res)) {
      return fail('Atlas Cloud FLUX 3 Image supports 768sq, 1K, 2K, 4K.');
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !FLUX_IMAGE_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported FLUX 3 Image aspect ratio.');
    }
    const outFmt = args.outputFormat ?? 'png';
    if (!['jpeg', 'png'].includes(outFmt)) return fail('FLUX 3 Image supports jpeg or png.');
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      resolution: res,
      output_format: outFmt,
      ...(args.aspectRatio
        ? { aspect_ratio: args.aspectRatio === 'source' ? 'auto' : args.aspectRatio }
        : {}),
      ...(args.promptExpansion !== undefined
        ? { enable_prompt_expansion: promptExpansionEnabled(args.promptExpansion) }
        : {}),
    };
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 10) {
        return fail('FLUX 3 Image edit requires 1–10 reference images.');
      }
      body.reference_images = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedOutputFormat: outFmt,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 17. xAI Grok Imagine Image 2.0 (standard & developer)
  // =========================================================================
  if (route.modelId === 'xai/grok-imagine-image-2.0') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud Grok Imagine Image 2.0 requires a prompt.');
    if (count < 1 || count > 4) return fail('Grok Imagine Image 2.0 supports 1–4 images.');
    const res = (args.resolution ?? '1k').toLowerCase();
    if (!['1k', '2k'].includes(res)) return fail('Grok Imagine Image 2.0 supports 1K and 2K.');
    const quality = args.quality === 'auto' ? 'medium' : (args.quality ?? 'low');
    if (!['low', 'medium'].includes(quality)) {
      return fail('Atlas Cloud Grok Imagine Image 2.0 supports quality low or medium.');
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !XAI_IMAGE_RATIOS.has(args.aspectRatio)
    ) {
      return fail('Unsupported Grok Imagine Image 2.0 aspect ratio.');
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      num_images: count,
      resolution: res,
      quality,
      ...(args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      (op === 'image-edit' || args.aspectRatio !== 'auto')
        ? { aspect_ratio: args.aspectRatio }
        : {}),
    };
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 5) {
        return fail('Grok Imagine Image 2.0 edit requires 1–5 reference images.');
      }
      body.image_urls = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 18. ByteDance Seedream family (5.5, 5.0 Pro, 5.0 Flash, 5.0 Lite, 4.5, 4.0)
  // =========================================================================
  if (route.modelId.startsWith('bytedance/seedream-')) {
    if (!args.prompt?.trim()) return fail(`Atlas Cloud ${route.modelId} requires a prompt.`);
    const isSeqCapable =
      route.modelId === 'bytedance/seedream-5.0-lite' ||
      route.modelId === 'bytedance/seedream-4.5' ||
      route.modelId === 'bytedance/seedream-4.0';
    const maxBatch = route.modelId === 'bytedance/seedream-4.0' ? 14 : isSeqCapable ? 15 : 1;
    if (count < 1 || count > maxBatch) {
      return fail(`Atlas Cloud ${route.modelId} supports 1–${maxBatch} output images.`);
    }
    if (args.outputFormat && !['png', 'jpeg'].includes(args.outputFormat)) {
      return fail(`Atlas Cloud ${route.modelId} supports png or jpeg output.`);
    }

    const shape = op === 'image-edit' ? firstReferenceShape(context.measuredInputs) : undefined;
    // The files are measured only for the submission, so a quote cannot check this.
    if (options.requireDraftUpstreamId && !args.size && args.aspectRatio === 'source' && !shape) {
      return fail(
        'Atlas Cloud needs the shape of the first image to keep it, and this image could not be measured. Choose an aspectRatio. Nothing was submitted.',
      );
    }
    const sizeRes =
      route.modelId === 'bytedance/seedream-5.5'
        ? resolveSeedreamSize(SEEDREAM_55_SIZES, args, shape)
        : route.modelId === 'bytedance/seedream-5.0-pro'
          ? resolveSeedreamSize(SEEDREAM_50_PRO_SIZES, args, shape)
          : route.modelId === 'bytedance/seedream-5.0-flash'
            ? resolveSeedreamSize(SEEDREAM_50_FLASH_SIZES, args, shape)
            : route.modelId === 'bytedance/seedream-5.0-lite'
              ? resolveSeedreamSize(SEEDREAM_50_LITE_SIZES, args, shape)
              : route.modelId === 'bytedance/seedream-4.5'
                ? resolveSeedreamSize(SEEDREAM_45_SIZES, args, shape)
                : resolveSeedreamSize({}, args, shape, { min: 1024, max: 4096 });
    if (!sizeRes.ok) return fail(sizeRes.error);

    let targetModel = upstream;
    if (isSeqCapable && count > 1) {
      targetModel =
        op === 'image-edit'
          ? `${route.upstreamModelId}/edit-sequential`
          : `${route.upstreamModelId}/sequential`;
    }
    const body: Record<string, unknown> = {
      model: targetModel,
      prompt: args.prompt,
      size: sizeRes.size,
      ...(args.outputFormat ? { output_format: args.outputFormat } : {}),
      ...(isSeqCapable && count > 1 ? { max_images: count } : {}),
    };
    if (route.modelId === 'bytedance/seedream-5.5' && args.background) {
      body.background = args.background;
    }
    if (
      (route.modelId === 'bytedance/seedream-5.0-pro' ||
        route.modelId === 'bytedance/seedream-5.0-flash') &&
      op === 'image-edit' &&
      args.background
    ) {
      if (args.background === 'auto') {
        return fail(`Atlas Cloud ${route.modelId} edit background accepts opaque or transparent.`);
      }
      body.background = args.background;
    }
    if (route.modelId === 'bytedance/seedream-5.0-pro' && args.promptExpansion !== undefined) {
      if (args.promptExpansion === 'standard' || args.promptExpansion === 'fast') {
        body.prompt_optimization_mode = args.promptExpansion;
      } else {
        body.prompt_optimization_mode = promptExpansionEnabled(args.promptExpansion)
          ? 'standard'
          : 'fast';
      }
    }
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (!imgs.length) return fail(`${route.modelId} edit requires at least one reference image.`);
      body[route.modelId === 'bytedance/seedream-5.5' ? 'reference_images' : 'images'] = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: targetModel,
        body,
        expectedMediaKind: 'image',
        expectedOutputFormat: args.outputFormat,
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 19. Alibaba Qwen Image 3.0 Pro
  // =========================================================================
  if (route.modelId === 'alibaba/qwen-image-3.0-pro') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud Qwen Image 3.0 Pro requires a prompt.');
    if (count < 1 || count > 4) return fail('Qwen Image 3.0 Pro supports 1–4 images.');
    const isEdit = op === 'image-edit';
    const maxEdge = isEdit ? 1440 : 2048;
    let sizeStr: string | undefined;
    if (args.size) {
      const { width, height } = args.size;
      if (width < 512 || height < 512 || width > maxEdge || height > maxEdge) {
        return fail(
          `Atlas Cloud Qwen Image 3.0 Pro ${isEdit ? 'edit ' : ''}size must be between 512*512 and ${maxEdge}*${maxEdge}.`,
        );
      }
      sizeStr = `${width}*${height}`;
    } else {
      // Always send an explicit size so Atlas Cloud never auto-selects a 2K ($0.075) output
      // when managed pricing quoted the 1K ($0.04) default tier.
      const tier = (args.resolution ?? '1K').toUpperCase();
      if (tier !== '1K' && tier !== '2K') return fail('Qwen Image 3.0 Pro supports 1K and 2K.');
      const ratio = args.aspectRatio ?? '1:1';
      const qwenSizes: Record<string, Record<string, string>> = isEdit
        ? {
            '1K': {
              '1:1': '1024*1024',
              '4:3': '1024*768',
              '3:4': '768*1024',
              '16:9': '1280*720',
              '9:16': '720*1280',
            },
            '2K': {
              '1:1': '1440*1440',
              '4:3': '1440*1080',
              '3:4': '1080*1440',
              '16:9': '1440*810',
              '9:16': '810*1440',
            },
          }
        : {
            '1K': {
              '1:1': '1024*1024',
              '4:3': '1024*768',
              '3:4': '768*1024',
              '16:9': '1280*720',
              '9:16': '720*1280',
            },
            '2K': {
              '1:1': '2048*2048',
              '4:3': '2048*1536',
              '3:4': '1536*2048',
              '16:9': '2048*1152',
              '9:16': '1152*2048',
            },
          };
      const mapped = qwenSizes[tier]?.[ratio];
      if (!mapped) {
        return fail(
          `Atlas Cloud Qwen Image 3.0 Pro does not support aspectRatio "${ratio}" (supported: 1:1, 4:3, 3:4, 16:9, 9:16).`,
        );
      }
      sizeStr = mapped;
    }
    const body: Record<string, unknown> = {
      model: upstream,
      prompt: args.prompt,
      n: count,
      ...(sizeStr ? { size: sizeStr } : {}),
      ...(args.negativePrompt ? { negative_prompt: args.negativePrompt } : {}),
      // Our -1 asks for a random seed. Qwen starts at 0 and picks one when it is left out.
      ...(args.seed !== undefined && args.seed !== -1 ? { seed: args.seed } : {}),
      ...(args.promptExtend !== undefined ? { prompt_extend: args.promptExtend } : {}),
    };
    if (op === 'image-edit') {
      const typeIssue = referenceTypeIssue(input, ['image']);
      if (typeIssue) return fail(typeIssue);
      const imgs = referenceUrls(input, 'image');
      if (imgs.length < 1 || imgs.length > 3) {
        return fail('Atlas Cloud Qwen Image 3.0 Pro edit requires 1–3 reference images.');
      }
      body.reference_image_urls = imgs;
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body,
        expectedMediaKind: 'image',
        expectedCount: count,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 20. BRIA Remove Background
  // =========================================================================
  if (route.modelId === 'bria/remove-background') {
    if (args.outputFormat && args.outputFormat !== 'png') {
      return fail('Atlas Cloud BRIA background removal outputs PNG.');
    }
    const typeIssue = referenceTypeIssue(input, ['image']);
    if (typeIssue) return fail(typeIssue);
    const imgs = referenceUrls(input, 'image');
    if (imgs.length !== 1)
      return fail('BRIA background removal requires exactly one reference image.');
    return {
      ok: true,
      spec: {
        endpoint: 'generateImage',
        model: upstream,
        body: { model: upstream, image: imgs[0]! },
        expectedMediaKind: 'image',
        expectedOutputFormat: 'png',
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  // =========================================================================
  // 21. Audio / TTS (xAI TTS, MiniMax Speech 2.8, Seed Audio 1.5, ElevenLabs)
  // =========================================================================
  if (route.modelId === 'xai/grok-tts') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud xAI TTS requires prompt text.');
    const codec = args.outputFormat ?? 'mp3';
    if (!['mp3', 'wav'].includes(codec)) return fail('Atlas Cloud xAI TTS supports mp3 or wav.');
    const voice = (args.voice ?? XAI_TTS_DEFAULT_VOICE).trim().toLowerCase();
    if (!XAI_TTS_PRESET_VOICES.has(voice)) {
      return fail(
        'Atlas Cloud xAI TTS supports the universal multilingual preset voices: ara, eve, leo, rex, sal.',
      );
    }
    if (args.speed !== undefined && (args.speed < 0.5 || args.speed > 2)) {
      return fail('Atlas Cloud xAI TTS speed must be between 0.5 and 2.0.');
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateAudio',
        model: upstream,
        body: {
          model: upstream,
          text: args.prompt,
          voice_id: voice,
          language: 'auto',
          codec,
          ...(args.speed !== undefined ? { speed: args.speed } : {}),
        },
        expectedMediaKind: 'audio',
        expectedOutputFormat: codec,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  if (route.modelId === 'minimax/speech-2.8-hd' || route.modelId === 'minimax/speech-2.8-turbo') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud MiniMax Speech requires prompt text.');
    const outFmt = args.outputFormat ?? 'mp3';
    if (!['mp3', 'wav'].includes(outFmt))
      return fail('MiniMax Speech adapter supports mp3 or wav.');
    const voice = args.voice?.trim() ?? 'English_expressive_narrator';
    if (!MINIMAX_SPEECH_VOICES.has(voice)) {
      return fail('Unsupported Atlas Cloud MiniMax Speech 2.8 preset voice.');
    }
    if (args.speed !== undefined && (args.speed < 0.5 || args.speed > 2)) {
      return fail('MiniMax Speech 2.8 speed must be between 0.5 and 2.0.');
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateAudio',
        model: upstream,
        body: {
          model: upstream,
          text: args.prompt,
          voice,
          output_format: outFmt,
          ...(args.speed !== undefined ? { speed: args.speed } : {}),
        },
        expectedMediaKind: 'audio',
        expectedOutputFormat: outFmt,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  if (route.modelId === 'bytedance/seed-audio-1.5') {
    if (!args.prompt?.trim()) return fail('Atlas Cloud Seed Audio 1.5 requires prompt text.');
    const outFmt = args.outputFormat ?? 'wav';
    if (!['wav', 'mp3'].includes(outFmt))
      return fail('Seed Audio 1.5 adapter supports wav or mp3.');
    const typeIssue = referenceTypeIssue(input, ['audio', 'image']);
    if (typeIssue) return fail(typeIssue);
    const refAudios = referenceUrls(input, 'audio');
    const refImages = referenceUrls(input, 'image');
    if (refAudios.length > 6)
      return fail('Seed Audio 1.5 supports at most 6 reference audio clips.');
    if (refImages.length > 1) return fail('Seed Audio 1.5 supports at most 1 reference image.');
    let speechRate: number | undefined;
    if (args.speed !== undefined) {
      if (args.speed < 0.5 || args.speed > 2) {
        return fail('Seed Audio 1.5 speed must be between 0.5 and 2.0.');
      }
      speechRate = Math.round((args.speed - 1) * 100);
    }
    return {
      ok: true,
      spec: {
        endpoint: 'generateAudio',
        model: upstream,
        body: {
          model: upstream,
          text: args.prompt,
          output_format: outFmt,
          ...(refAudios.length ? { reference_audios: refAudios } : {}),
          ...(refImages.length ? { reference_images: refImages } : {}),
          ...(speechRate !== undefined ? { speech_rate: speechRate } : {}),
        },
        expectedMediaKind: 'audio',
        expectedOutputFormat: outFmt,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  if (
    route.modelId === 'elevenlabs/eleven-v4' ||
    route.modelId === 'elevenlabs/eleven-v4-turbo' ||
    route.modelId === 'elevenlabs/eleven-v3'
  ) {
    if (!args.prompt?.trim()) return fail('Atlas Cloud ElevenLabs TTS requires prompt text.');
    const isV3 = route.modelId === 'elevenlabs/eleven-v3';
    const maxLen = isV3 ? 5_000 : 10_000;
    if (args.prompt.length > maxLen) {
      return fail(`Atlas Cloud ${route.modelId} prompt exceeds ${maxLen} characters.`);
    }
    const outFmt = args.outputFormat ?? 'mp3';
    if (isV3 && outFmt !== 'mp3') {
      return fail('Atlas Cloud ElevenLabs v3 outputs mp3 only.');
    }
    if (!['mp3', 'wav'].includes(outFmt)) {
      return fail('Atlas Cloud ElevenLabs v4 supports mp3 or wav.');
    }
    const rawVoice = args.voice?.trim();
    let resolvedVoice: string;
    if (!rawVoice) {
      resolvedVoice = isV3 ? ELEVENLABS_ID_BY_LOWER.get('bella')! : 'Roger';
    } else if (isV3) {
      const byName = ELEVENLABS_ID_BY_LOWER.get(rawVoice.toLowerCase());
      const byId = ELEVENLABS_NAME_BY_ID.has(rawVoice) ? rawVoice : undefined;
      if (!byName && !byId) {
        return fail(
          'Atlas Cloud ElevenLabs v3 accepts only the 21 documented standard preset voice names or IDs.',
        );
      }
      resolvedVoice = byName ?? byId!;
    } else {
      const byName = ELEVENLABS_NAME_BY_LOWER.get(rawVoice.toLowerCase());
      const byId = ELEVENLABS_NAME_BY_ID.get(rawVoice);
      if (!byName && !byId) {
        return fail(
          'Atlas Cloud ElevenLabs v4 accepts only the 21 documented standard preset voice names or IDs.',
        );
      }
      resolvedVoice = byName ?? byId!;
    }

    return {
      ok: true,
      spec: {
        endpoint: 'generateAudio',
        model: upstream,
        body: {
          model: upstream,
          text: args.prompt,
          voice: resolvedVoice,
          ...(!isV3 ? { output_format: outFmt === 'wav' ? 'wav_44100' : 'mp3_44100_128' } : {}),
        },
        expectedMediaKind: 'audio',
        expectedOutputFormat: outFmt,
        expectedCount: 1,
        isSeedance2x: false,
        isDraft: false,
      },
    };
  }

  return fail(`No Atlas Cloud payload builder registered for ${route.modelId}.`);
}
