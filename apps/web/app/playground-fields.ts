import { catalog as defaultCatalog } from '@media-router/catalog';
import {
  canonicalModelId,
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type GenerationArguments,
  type GenerationCapabilities,
  type MediaReference,
  type Operation,
  type Route,
} from '@media-router/contracts';
import {
  generationArgumentSchema,
  getGenerationDefinition,
  getGenerationSchema,
  routeInputRules,
  routeSupportsWatermark,
} from '@media-router/contracts/generation';

export type ArgumentName = keyof GenerationArguments;
export type FieldSchema = Record<string, unknown>;
export type SmartDurationConstraint = {
  min: number;
  max: number;
  integer: boolean;
  quickPills: number[];
  discreteValues?: number[];
  isUnionAcrossRoutes: boolean;
  supportedRouteIdsByValue: Record<number, string[]>;
  supportsAuto: boolean;
};
export type PlaygroundField = {
  name: ArgumentName;
  schema: FieldSchema;
  required: boolean;
  advanced: boolean;
  choices?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  description?: string;
  label?: string;
  placeholder?: string;
  promptExpansionType?: 'boolean' | 'enum';
  audioMode?: GenerationCapabilities['audio'];
  durationConstraint?: SmartDurationConstraint;
  voicePresets?: readonly string[];
};
export type FieldRouteCompatibility = {
  supportedCount: number;
  supportedRouteIds: string[];
};
export type ControlRouteCompatibility = {
  totalEligible: number;
  byField: Partial<Record<ArgumentName, FieldRouteCompatibility>>;
};
export type ReferencePromptTag = {
  /** 1-based position within the reference's media type (image, video, audio, document). */
  typeIndex: number;
  /** Visible badge label for the reference slot (e.g. '@Image1', '@Image2', '<IMAGE_REF_0>', 'Image 1'). */
  label: string;
  /** Prompt token inserted on click when the active model/route has an unambiguous prompt tag, or null otherwise. */
  promptToken: string | null;
};
export type ReferencePromptTagOptions = {
  route?: Route;
  hasFirstFrame?: boolean;
  hasLastFrame?: boolean;
  hasSourceVideo?: boolean;
};
export type AssetOperationShortcut = {
  operation: Operation;
  label: string;
};

const MINIMAX_TTS_VOICES = [
  'English_CalmWoman',
  'English_expressive_narrator',
  'English_Graceful_Lady',
  'English_Gentleman',
  'English_Friendly_Person',
  'English_Deep_Voice_Man',
  'English_Bright_Girl',
  'English_Trustworthy_Man',
] as const;

const ALIBABA_COSYVOICE_V3_FLASH_VOICES = [
  'longanyang',
  'longanhuan',
  'longhuhu_v3',
  'longjielidou_v3',
  'longshanshan_v3',
  'longniuniu_v3',
] as const;

const ALIBABA_COSYVOICE_V3_PLUS_VOICES = ['longanyang', 'longanhuan'] as const;

const ELEVENLABS_TTS_VOICES = [
  'George',
  'Sarah',
  'Roger',
  'Laura',
  'Charlie',
  'River',
  'Harry',
  'Liam',
  'Alice',
  'Matilda',
  'Will',
  'Jessica',
  'Eric',
  'Bella',
  'Chris',
  'Brian',
  'Daniel',
  'Lily',
  'Adam',
  'Bill',
  'Aria',
  'Charlotte',
] as const;

export const TTS_VOICE_PRESETS: Readonly<Record<string, readonly string[]>> = {
  'openai/gpt-4o-mini-tts': [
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
  ],
  'minimax/speech-02-hd': MINIMAX_TTS_VOICES,
  'minimax/speech-2.8-hd': MINIMAX_TTS_VOICES,
  'minimax/speech-2.8-turbo': MINIMAX_TTS_VOICES,
  'alibaba/cosyvoice-v3-flash': ALIBABA_COSYVOICE_V3_FLASH_VOICES,
  'alibaba/cosyvoice-v3-plus': ALIBABA_COSYVOICE_V3_PLUS_VOICES,
  'qwen/qwen3-tts-flash': ['Cherry', 'Serena', 'Ethan', 'Chelsie', 'Momo'],
  'qwen/qwen3-tts': [
    'Serena',
    'Aiden',
    'Dylan',
    'Eric',
    'Ono_anna',
    'Ryan',
    'Sohee',
    'Uncle_fu',
    'Vivian',
  ],
  'xai/grok-tts': [
    'eve',
    'ara',
    'rex',
    'sal',
    'leo',
    'atlas',
    'aurora',
    'liora',
    'castor',
    'naksh',
  ],
  'bytedance/seed-tts-3.0': [
    'stokie_en',
    'owen_en',
    'mason_en',
    'skye_en',
    'rachel_en',
    'marcus_en',
    'nora_en',
    'ryan_en',
  ],
  'elevenlabs/eleven-v4': ELEVENLABS_TTS_VOICES,
  'elevenlabs/eleven-v4-turbo': ELEVENLABS_TTS_VOICES,
  'elevenlabs/eleven-v3': ELEVENLABS_TTS_VOICES,
  'elevenlabs/multilingual-v2': ELEVENLABS_TTS_VOICES,
  'elevenlabs/turbo-v2.5': ELEVENLABS_TTS_VOICES,
  'elevenlabs/flash-v2.5': ELEVENLABS_TTS_VOICES,
};

const primary = new Set<ArgumentName>([
  'prompt',
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'sourceMesh',
  'references',
  'quality',
  'resolution',
  'duration',
  'maxDurationSeconds',
  'worldPreset',
  'aspectRatio',
  'audio',
  'geometryQuality',
  'topology',
  'texture',
  'pbr',
]);

/** Resolves duration constraints and discrete/continuous quick-pills for either a pinned route or Smart Routing. */
export function resolveSmartDurationConstraint({
  modelId,
  operation,
  catalog,
  route,
  routes,
}: {
  modelId: string;
  operation: Operation;
  catalog?: Pick<Catalog, 'routes'>;
  route?: Route;
  routes?: readonly Route[];
}): SmartDurationConstraint | undefined {
  const canonical = canonicalModelId(modelId);
  const definition = getGenerationDefinition(canonical, operation);
  const caps = definition?.capabilities.duration;
  if (!caps) return undefined;

  if (route) {
    const falMax = canonical === 'minimax/h3-max' && route.adapter === 'fal';
    const valid = [
      ...new Set(
        routeDurationsForOperation(route, operation).filter(
          (value) => value >= caps.minimum && value <= caps.maximum,
        ),
      ),
    ].sort((a, b) => a - b);
    const supportedRouteIdsByValue: Record<number, string[]> = {};
    for (const value of valid) supportedRouteIdsByValue[value] = [route.id];
    return {
      min: caps.minimum,
      max: caps.maximum,
      integer: caps.integer,
      quickPills: valid,
      discreteValues: !falMax && valid.length > 0 ? valid : undefined,
      isUnionAcrossRoutes: false,
      supportedRouteIdsByValue,
      supportsAuto: Boolean(caps.auto),
    };
  }

  const pool = routes ?? catalog?.routes ?? defaultCatalog.routes;
  const eligible = pool.filter(
    (entry) =>
      canonicalModelId(entry.modelId) === canonical &&
      entry.status !== 'retired' &&
      entry.operations.includes(operation),
  );
  const supportedRouteIdsByValue: Record<number, string[]> = {};
  let hasContinuousRoute = !caps.integer;

  for (const entry of eligible) {
    if (canonical === 'minimax/h3-max' && entry.adapter === 'fal') {
      hasContinuousRoute = true;
    }
    const routeDurations = [
      ...new Set(
        routeDurationsForOperation(entry, operation).filter(
          (value) => value >= caps.minimum && value <= caps.maximum,
        ),
      ),
    ];
    if (routeDurations.length === 0) {
      hasContinuousRoute = true;
    }
    for (const value of routeDurations) {
      const list = supportedRouteIdsByValue[value] ?? [];
      if (!list.includes(entry.id)) list.push(entry.id);
      supportedRouteIdsByValue[value] = list;
    }
  }

  const quickPills = Object.keys(supportedRouteIdsByValue)
    .map(Number)
    .sort((a, b) => a - b);
  const discreteValues =
    !hasContinuousRoute && eligible.length > 0 && quickPills.length > 0 ? quickPills : undefined;

  return {
    min: caps.minimum,
    max: caps.maximum,
    integer: caps.integer,
    quickPills,
    discreteValues,
    isUnionAcrossRoutes: eligible.length > 1,
    supportedRouteIdsByValue,
    supportsAuto: Boolean(caps.auto),
  };
}

function routeSupportsField(
  route: Route,
  canonical: string,
  operation: Operation,
  field: ArgumentName,
  args: GenerationArguments,
): boolean {
  if (field === 'watermark') return routeSupportsWatermark(route, operation);
  if (field === 'resolution') {
    if (!args.resolution) return true;
    if (
      canonical === 'bytedance/seedance-2.5' &&
      route.adapter === 'runway' &&
      (operation === 'video-edit' || operation === 'video-extend') &&
      ((args.draft === true && !args.draftJobId && args.resolution === '480p') ||
        (Boolean(args.draftJobId) && args.draft !== true && args.resolution === '1080p'))
    ) {
      return true;
    }
    return routeResolutionsForOperation(route, operation).some(
      (value) => value.toLowerCase() === args.resolution!.toLowerCase(),
    );
  }
  if (field === 'duration') {
    if (
      args.duration === 'auto' &&
      (((canonical.startsWith('bytedance/seedance-2.5') ||
        canonical === 'bytedance/seedance-2.6') &&
        route.adapter === 'pika' &&
        operation === 'video-extend') ||
        (canonical === 'bfl/flux-3-video' && route.adapter === 'atlascloud'))
    ) {
      return false;
    }
    if (
      args.duration === 'auto' &&
      canonical === 'kling/kling-4.5-preview' &&
      (route.adapter === 'pika' || route.adapter === 'replicate')
    ) {
      return false;
    }
    if (typeof args.duration !== 'number') return true;
    if (canonical === 'minimax/h3-max' && route.adapter === 'fal') return true;
    return routeDurationsForOperation(route, operation).includes(args.duration);
  }
  if (field === 'keyframes') {
    if (canonical.startsWith('kling/')) {
      if (route.adapter === 'kling' || route.adapter === 'runway') return false;
      if (
        (route.adapter === 'fal' || route.adapter === 'atlascloud') &&
        args.keyframes?.some((frame) => frame.at !== undefined)
      ) {
        return false;
      }
    }
    if (
      (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
      Boolean(args.references?.length)
    ) {
      return false;
    }
    return true;
  }
  if (field === 'references') {
    const refs = args.references ?? [];
    if (
      (canonical === 'minimax/h3-max' || canonical === 'minimax/h3') &&
      route.adapter === 'fal' &&
      refs.length > 12
    ) {
      return false;
    }
    if (refs.some((ref) => ref.type === 'document')) {
      if (route.adapter === 'alibaba') return false;
      if (
        route.adapter === 'fal' &&
        (canonical === 'google/nano-banana-pro' || canonical === 'google/nano-banana-2')
      ) {
        return false;
      }
    }
    if (canonical === 'google/nano-banana-3') {
      if (
        (route.adapter === 'google' || route.adapter === 'pika' || route.adapter === 'replicate') &&
        refs.some((ref) => ref.type !== 'image')
      ) {
        return false;
      }
      if (route.adapter === 'google' && args.mask && refs.length > 13) return false;
      if (route.adapter === 'fal') {
        if (args.mask && refs.filter((ref) => ref.type === 'image').length > 13) return false;
        if (refs.filter((ref) => ref.type === 'video').length > 1) return false;
        if (refs.filter((ref) => ref.type === 'document').length > 1) return false;
      }
    }
    if (
      (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
      refs.length > 0 &&
      Boolean(args.firstFrame || args.lastFrame || args.keyframes?.length)
    ) {
      return false;
    }
    if (
      route.adapter === 'replicate' &&
      canonical === 'bytedance/seedance-2.5' &&
      operation === 'image-to-video' &&
      refs.length > 0
    ) {
      return false;
    }
    if (
      canonical === 'meta/muse-video-2' &&
      (route.adapter === 'fal' || route.adapter === 'pika') &&
      (operation === 'reference-to-video' || operation === 'video-extend') &&
      refs.some((ref) => ref.type === 'video')
    ) {
      return false;
    }
    return true;
  }
  if (field === 'firstFrame' || field === 'lastFrame') {
    if (
      (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
      Boolean(args.references?.length)
    ) {
      return false;
    }
    if (
      canonical.startsWith('kling/kling-4.0') &&
      route.adapter === 'runway' &&
      field === 'lastFrame'
    ) {
      return false;
    }
    if (
      canonical === 'kling/kling-4.5-preview' &&
      field === 'lastFrame' &&
      !args.firstFrame &&
      (route.adapter === 'kling' || route.adapter === 'replicate')
    ) {
      return false;
    }
    if (
      route.adapter === 'replicate' &&
      canonical === 'bytedance/seedance-2.5' &&
      operation === 'reference-to-video'
    ) {
      return false;
    }
    return true;
  }
  if (field === 'elements') {
    if (canonical.startsWith('kling/')) {
      if (route.adapter === 'runway' || route.adapter === 'replicate') return false;
      if (
        (route.adapter === 'fal' || route.adapter === 'atlascloud') &&
        args.elements &&
        args.elements.length > 7
      ) {
        return false;
      }
    }
    return true;
  }
  if (field === 'shots') {
    if (
      canonical.startsWith('kling/') &&
      (route.adapter === 'runway' || route.adapter === 'replicate')
    ) {
      return false;
    }
    return true;
  }
  if (field === 'draft') {
    if (
      (canonical === 'bytedance/seedance-2.5' || canonical === 'kling/kling-4.5-preview') &&
      route.adapter === 'replicate'
    ) {
      return false;
    }
    if (canonical === 'bytedance/seedance-2.5' && route.deploymentId === 'atlascloud-us') {
      return false;
    }
    return true;
  }
  if (field === 'draftJobId') {
    if (
      canonical === 'bytedance/seedance-2.5' &&
      route.adapter !== 'fal' &&
      route.adapter !== 'pika' &&
      route.adapter !== 'runway' &&
      !(route.adapter === 'atlascloud' && route.deploymentId !== 'atlascloud-us')
    ) {
      return false;
    }
    if (
      canonical === 'kling/kling-4.5-preview' &&
      route.adapter !== 'kling' &&
      route.adapter !== 'fal' &&
      route.adapter !== 'pika' &&
      route.adapter !== 'runway'
    ) {
      return false;
    }
    return true;
  }
  if (field === 'codec') {
    if (
      (canonical.startsWith('bytedance/seedance-2.5') || canonical === 'bytedance/seedance-2.6') &&
      (route.adapter === 'byteplus' ||
        route.adapter === 'replicate' ||
        route.adapter === 'pika' ||
        route.adapter === 'runway')
    ) {
      return false;
    }
    return true;
  }
  if (field === 'bitrateMode') {
    if (
      (canonical.startsWith('bytedance/seedance-2.5') || canonical === 'bytedance/seedance-2.6') &&
      (route.adapter === 'byteplus' || route.adapter === 'replicate' || route.adapter === 'runway')
    ) {
      return false;
    }
    return true;
  }
  if (field === 'aspectRatio') {
    if (!args.aspectRatio) return true;
    if (canonical.startsWith('google/nano-banana-') && route.adapter === 'google') {
      if (args.aspectRatio === 'auto') return false;
      if (args.aspectRatio === 'source' && operation === 'image-edit') {
        return (args.references?.length ?? 0) === 1;
      }
    }
    if (canonical === 'google/nano-banana-3' && route.adapter === 'replicate') {
      return [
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
        ...(operation === 'image-edit' ? ['source'] : []),
      ].includes(args.aspectRatio);
    }
    if (canonical === 'bytedance/seedream-5.0-pro' && route.adapter === 'replicate') {
      return ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', '3:2', '2:3', 'source'].includes(
        args.aspectRatio,
      );
    }
    if (route.adapter === 'bfl' && args.aspectRatio === 'source') {
      return false;
    }
    if (
      route.adapter === 'replicate' &&
      canonical === 'bytedance/seedance-2.5' &&
      operation === 'image-to-video' &&
      args.aspectRatio !== 'source'
    ) {
      return false;
    }
    if (route.adapter === 'minimax') {
      if (operation === 'image-to-video') return args.aspectRatio === 'source';
      return ['16:9', '9:16', '1:1'].includes(args.aspectRatio);
    }
    if (route.adapter === 'kling') {
      if (operation === 'image-to-video') return args.aspectRatio === 'source';
      if (operation === 'reference-to-video' || operation === 'video-edit') {
        return args.aspectRatio !== 'source';
      }
    }
    if (canonical.startsWith('bytedance/seedance-2.') && operation === 'image-to-video') {
      if (route.adapter === 'runway') return args.aspectRatio !== 'auto';
      if (route.adapter === 'pika') {
        return args.aspectRatio === 'source' || args.aspectRatio === 'auto';
      }
      if (
        route.adapter === 'byteplus' ||
        route.adapter === 'fal' ||
        route.adapter === 'replicate'
      ) {
        return args.aspectRatio === 'source';
      }
    }
    if (
      canonical.startsWith('bytedance/seedance-2.') &&
      route.adapter === 'runway' &&
      (operation === 'text-to-video' || operation === 'reference-to-video')
    ) {
      return ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(args.aspectRatio);
    }
    if (
      (canonical === 'alibaba/wan-3.0' || canonical === 'alibaba/wan-3.0-prime') &&
      route.adapter === 'runway' &&
      operation === 'image-to-video'
    ) {
      return args.aspectRatio === 'source' || args.aspectRatio === 'auto';
    }
    if (canonical === 'minimax/h3' && route.adapter === 'runway' && operation === 'text-to-video') {
      return ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(args.aspectRatio);
    }
    if (
      canonical === 'google/gemini-omni-1.1-flash' &&
      (route.adapter === 'runway' || route.adapter === 'pika') &&
      operation !== 'video-edit' &&
      operation !== 'video-extend'
    ) {
      return args.aspectRatio === '16:9' || args.aspectRatio === '9:16';
    }
    if (canonical === 'kling/kling-4.5-preview') {
      if (operation === 'image-to-video') return args.aspectRatio === 'source';
      if (route.adapter === 'pika') {
        return ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(args.aspectRatio);
      }
      if (route.adapter === 'replicate') {
        return ['16:9', '9:16', '1:1', '21:9'].includes(args.aspectRatio);
      }
      return ['auto', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(args.aspectRatio);
    }
    if (canonical === 'meta/muse-video-2' && route.adapter === 'meta') {
      if (operation === 'image-to-video' && args.aspectRatio === 'source') return false;
      if (
        (operation === 'video-edit' || operation === 'video-extend') &&
        args.aspectRatio === 'source' &&
        (args.references ?? []).some((ref) => ref.type === 'video')
      ) {
        return false;
      }
    }
    if (canonical === 'meta/muse-video-2' && route.adapter === 'pika') {
      if (args.aspectRatio === 'source') return false;
    }
    if (route.adapter === 'runway' && canonical.startsWith('kling/kling-4.0')) {
      if (operation === 'image-to-video') return args.aspectRatio === 'source';
      return ['16:9', '9:16', '1:1', '21:9', 'auto'].includes(args.aspectRatio);
    }
    return true;
  }
  if (field === 'promptExpansion') {
    if (route.adapter === 'bfl') return false;
    if (
      canonical === 'bytedance/seedream-5.0-pro' &&
      route.adapter !== 'fal' &&
      route.adapter !== 'atlascloud'
    ) {
      return false;
    }
    if (canonical === 'minimax/h3' && route.adapter === 'minimax') return false;
    if (
      canonical === 'minimax/h3-image' &&
      route.deploymentId === 'atlascloud-developer-undisclosed'
    ) {
      return false;
    }
    return true;
  }
  if (field === 'targetAudio') {
    if ((canonical === 'minimax/h3' || canonical === 'minimax/h3-max') && route.adapter !== 'fal') {
      return false;
    }
    return true;
  }
  if (field === 'size' || field === 'seed') {
    if (canonical === 'bytedance/seedream-5.0-pro' && route.adapter === 'replicate') return false;
    if (
      canonical === 'google/nano-banana-3' &&
      field === 'seed' &&
      (route.adapter === 'pika' || route.adapter === 'replicate' || route.adapter === 'atlascloud')
    ) {
      return false;
    }
    if (
      canonical === 'bytedance/seedance-2.6' &&
      field === 'seed' &&
      route.adapter === 'fal' &&
      (operation === 'text-to-video' || operation === 'image-to-video')
    ) {
      return false;
    }
    return true;
  }
  if (canonical === 'google/nano-banana-3') {
    if (
      (field === 'mask' || field === 'systemPrompt' || field === 'grounding') &&
      (route.adapter === 'pika' || route.adapter === 'replicate')
    ) {
      return false;
    }
    if ((field === 'systemPrompt' || field === 'outputFormat') && route.adapter === 'atlascloud') {
      return false;
    }
    if (
      field === 'thinkingLevel' &&
      route.adapter === 'replicate' &&
      args.thinkingLevel === 'medium'
    ) {
      return false;
    }
    if (field === 'background' && route.adapter === 'replicate' && args.background === 'opaque') {
      return false;
    }
    if (
      field === 'outputFormat' &&
      args.outputFormat === 'webp' &&
      (route.adapter === 'google' || route.adapter === 'pika' || route.adapter === 'replicate')
    ) {
      return false;
    }
    if (
      field === 'outputFormat' &&
      route.adapter === 'replicate' &&
      args.outputFormat === 'png' &&
      args.background !== 'transparent'
    ) {
      return false;
    }
    if (
      field === 'count' &&
      (args.count ?? 1) !== 1 &&
      (route.adapter === 'google' ||
        route.adapter === 'pika' ||
        route.adapter === 'replicate' ||
        route.adapter === 'atlascloud')
    ) {
      return false;
    }
  }
  if (
    canonical === 'bria/remove-background' &&
    field === 'outputFormat' &&
    route.adapter === 'atlascloud' &&
    args.outputFormat !== undefined &&
    args.outputFormat !== 'png'
  ) {
    return false;
  }
  if (field === 'mask' && route.adapter === 'atlascloud') {
    if (
      canonical === 'openai/gpt-image-2' ||
      (route.deploymentId === 'atlascloud-developer-undisclosed' &&
        (canonical === 'openai/gpt-image-2.5-sunburst' ||
          canonical === 'openai/gpt-image-2.5-flare'))
    ) {
      return false;
    }
  }
  if (
    field === 'quality' &&
    route.deploymentId === 'atlascloud-developer-undisclosed' &&
    (canonical === 'openai/gpt-image-2.5-sunburst' || canonical === 'openai/gpt-image-2.5-flare') &&
    args.quality !== undefined &&
    args.quality !== 'auto' &&
    args.quality !== 'medium'
  ) {
    return false;
  }

  if (field === 'prompt') {
    if (
      canonical === 'kling/kling-4.5-preview' &&
      operation === 'image-to-video' &&
      !args.draftJobId &&
      (route.adapter === 'kling' || route.adapter === 'replicate') &&
      !(args.prompt ?? '').trim()
    ) {
      return false;
    }
    if (
      (canonical === 'alibaba/happy-wan' || canonical === 'alibaba/happy-wan-prime') &&
      (route.adapter === 'fal' || route.adapter === 'pika')
    ) {
      if ((args.prompt ?? '').length > 20_000) return false;
      if (operation !== 'text-to-video' && !(args.prompt ?? '').trim()) return false;
    }
    if (canonical === 'meta/muse-video-2' && route.adapter === 'fal') {
      const limit = operation === 'image-to-video' ? 9_964 : 10_000;
      if ((args.prompt ?? '').length > limit) return false;
    }
    return true;
  }
  return true;
}

/** Computes per-control route compatibility counts across eligible non-retired routes. */
export function computeControlRouteCompatibility({
  modelId,
  operation,
  route,
  routes,
  args = {},
}: {
  modelId: string;
  operation: Operation;
  route?: Route;
  routes?: readonly Route[];
  args?: GenerationArguments;
}): ControlRouteCompatibility {
  const canonical = canonicalModelId(modelId);
  const schema = getGenerationSchema(canonical, operation);
  if (!schema) return { totalEligible: 0, byField: {} };
  const pool = routes ?? defaultCatalog.routes;
  const eligible = route
    ? [route]
    : pool.filter(
        (entry) =>
          canonicalModelId(entry.modelId) === canonical &&
          entry.status !== 'retired' &&
          entry.operations.includes(operation),
      );
  const totalEligible = eligible.length;
  const byField: Partial<Record<ArgumentName, FieldRouteCompatibility>> = {};
  const properties = schema.properties as Record<string, FieldSchema>;

  for (const key of Object.keys(properties)) {
    const field = key as ArgumentName;
    const supportedRouteIds = eligible
      .filter((entry) => routeSupportsField(entry, canonical, operation, field, args))
      .map((entry) => entry.id);
    byField[field] = {
      supportedCount: supportedRouteIds.length,
      supportedRouteIds,
    };
  }

  return { totalEligible, byField };
}

/** Use the effective model/operation schema; optional controls never add an argument by themselves. */
export function getPlaygroundFields(
  modelId: string,
  operation: Operation,
  route?: Route,
  routes?: readonly Route[],
) {
  const canonical = canonicalModelId(modelId);
  const definition = getGenerationDefinition(canonical, operation);
  const schema = getGenerationSchema(canonical, operation);
  if (!definition || !schema) return [];
  const required = new Set(schema.required as string[]);
  const properties = schema.properties as Record<ArgumentName, FieldSchema>;
  const caps = definition.capabilities;
  const routeResolutions = route ? routeResolutionsForOperation(route, operation) : undefined;
  const durationConstraint = resolveSmartDurationConstraint({
    modelId: canonical,
    operation,
    route,
    routes,
  });
  const effectivePrimary =
    operation === 'text-to-speech'
      ? new Set<ArgumentName>([...primary, 'voice', 'speed'])
      : primary;

  const entries = Object.entries(properties).filter(([key]) => {
    if (key !== 'watermark') return true;
    if (route) return routeSupportsWatermark(route, operation);
    return (
      !routes ||
      routes.some(
        (candidate) =>
          candidate.modelId === canonical &&
          candidate.status !== 'retired' &&
          routeSupportsWatermark(candidate, operation),
      )
    );
  });
  return entries.map(([key, propSchema]): PlaygroundField => {
    const name = key as ArgumentName;
    const description =
      typeof propSchema.description === 'string' ? propSchema.description : undefined;
    const field: PlaygroundField = {
      name,
      schema: propSchema,
      required: required.has(name),
      advanced: !required.has(name) && !effectivePrimary.has(name),
      ...(description ? { description } : {}),
      ...(typeof propSchema.minimum === 'number' ? { minimum: propSchema.minimum } : {}),
      ...(typeof propSchema.maximum === 'number' ? { maximum: propSchema.maximum } : {}),
      ...(Array.isArray(propSchema.enum) ? { choices: propSchema.enum } : {}),
    };
    if (name === 'resolution')
      field.choices = caps.resolutions.filter(
        (value) => !routeResolutions || routeResolutions.includes(value),
      );
    if (name === 'aspectRatio') {
      let aspectChoices =
        operation === 'text-to-image' || operation === 'text-to-video'
          ? caps.aspectRatios.filter((ratio) => ratio !== 'source')
          : caps.aspectRatios;
      if (canonical === 'google/nano-banana-3' && route?.adapter === 'google') {
        aspectChoices = aspectChoices.filter((ratio) => ratio !== 'auto');
      } else if (canonical === 'google/nano-banana-3' && route?.adapter === 'replicate') {
        const repAllowed = new Set([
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
          ...(operation === 'image-edit' ? ['source'] : []),
        ]);
        aspectChoices = aspectChoices.filter((ratio) => repAllowed.has(ratio));
      }
      field.choices = aspectChoices;
    }
    if (name === 'quality' && caps.quality) field.choices = caps.quality;
    if (name === 'geometryQuality' && caps.geometryQuality) field.choices = caps.geometryQuality;
    if (name === 'topology' && caps.topology) field.choices = caps.topology;
    if (name === 'textureResolution' && caps.textureResolution)
      field.choices = caps.textureResolution;
    if (name === 'symmetry' && caps.symmetry) field.choices = caps.symmetry;
    if (name === 'pose' && caps.pose) field.choices = caps.pose;
    if (name === 'faceCount' && caps.faceCount) {
      field.minimum = caps.faceCount.minimum;
      field.maximum = caps.faceCount.maximum;
    }
    if (name === 'maxDurationSeconds' && caps.session) {
      field.minimum = caps.session.minBillableSeconds;
      field.maximum = caps.session.maxDurationSeconds;
    }
    if (name === 'complexity' && canonical === 'fal/flux-3-max-video')
      field.choices = ['low', 'high'];
    if (name === 'thinkingLevel') {
      if (canonical === 'google/nano-banana-pro') field.choices = ['high'];
      else if (
        canonical === 'google/nano-banana-2' ||
        canonical === 'google/nano-banana-2-lite' ||
        (canonical === 'google/nano-banana-3' && route?.adapter === 'replicate')
      )
        field.choices = ['minimal', 'high'];
    }
    if (
      name === 'background' &&
      canonical === 'google/nano-banana-3' &&
      route?.adapter === 'replicate'
    ) {
      field.choices = ['auto', 'transparent'];
    }
    if (
      name === 'outputFormat' &&
      canonical === 'google/nano-banana-3' &&
      route &&
      (route.adapter === 'google' || route.adapter === 'pika' || route.adapter === 'replicate')
    ) {
      field.choices = ['png', 'jpeg'];
    }
    if (name === 'count') {
      field.maximum =
        canonical === 'google/nano-banana-3' &&
        route &&
        (route.adapter === 'google' || route.adapter === 'pika' || route.adapter === 'replicate')
          ? 1
          : caps.countMaximum;
    }
    if (name === 'prompt' && definition.promptMaximum !== null)
      field.schema = { ...propSchema, maxLength: definition.promptMaximum };
    if (
      name === 'prompt' &&
      route &&
      (canonical === 'alibaba/happy-wan' || canonical === 'alibaba/happy-wan-prime') &&
      (route.adapter === 'fal' || route.adapter === 'pika')
    ) {
      field.required = true;
      field.advanced = false;
      field.schema = { ...field.schema, maxLength: 20_000 };
    }
    if (
      name === 'prompt' &&
      route &&
      canonical === 'meta/muse-video-2' &&
      route.adapter === 'fal'
    ) {
      field.schema = {
        ...field.schema,
        maxLength: operation === 'image-to-video' ? 9_964 : 10_000,
      };
    }
    if (name === 'script') {
      field.label = field.required ? 'Blender script' : 'Script to change';
      field.placeholder = field.required
        ? 'import bpy'
        : 'Paste a Blender script here, then say in the prompt what to change.';
    }
    if (name === 'prompt' && operation === 'text-to-dialogue') {
      field.label = 'Dialogue script';
      field.placeholder = 'George: What time is the train?\nSarah: It leaves at dawn.';
    }
    if (name === 'systemPrompt' && operation === 'voice-design') {
      field.label = 'Voice description';
      field.placeholder = 'Describe the timbre, pace and accent.';
    }
    if (name === 'references' && operation === 'audio-separation')
      field.label = 'Audio to separate';
    if (name === 'references' && operation === 'voice-cloning')
      field.label = 'Authorized voice sample';
    if (name === 'prompt' && operation === 'audio-separation') {
      field.label = 'Tracks to isolate';
      field.placeholder = 'Vocals, music and effects';
    }
    if (
      name === 'prompt' &&
      ['video-dubbing', 'voice-cloning', 'voice-design'].includes(operation)
    ) {
      field.label = 'Script';
      field.placeholder = 'Enter the words to speak.';
    }
    if (name === 'prompt' && operation === 'image-to-audio') field.label = 'Audio prompt';
    if (
      name === 'prompt' &&
      operation === 'text-to-speech' &&
      canonical.startsWith('elevenlabs/eleven-v4') &&
      route
    ) {
      field.schema = {
        ...field.schema,
        maxLength:
          route.adapter === 'elevenlabs'
            ? 100000
            : route.adapter === 'runway'
              ? 2500
              : route.adapter === 'fal'
                ? 5000
                : 10000,
      };
    }
    if (name === 'prompt' && operation === 'text-to-audio') {
      field.label = 'Audio prompt';
      field.placeholder = 'Describe music, sound effects, ambience or dialogue…';
    }
    if (name === 'prompt' && operation === 'text-to-speech') {
      field.label = 'Text to speak';
      field.placeholder = 'Enter or paste the script to synthesize…';
    }
    if (name === 'voice' && operation === 'text-to-speech') {
      const presets =
        (canonical.startsWith('elevenlabs/eleven-v4') &&
          route?.adapter === 'pika' &&
          routeInputRules.pika?.find((rule) => rule.voices && rule.modelIds.includes(canonical))
            ?.voices?.names) ||
        TTS_VOICE_PRESETS[canonical];
      if (presets) field.voicePresets = presets;
    }
    if (name === 'duration' && caps.duration) {
      field.minimum = caps.duration.minimum;
      field.maximum = caps.duration.maximum;
      if (durationConstraint) {
        field.durationConstraint = durationConstraint;
        if (durationConstraint.discreteValues) {
          field.choices = [
            ...durationConstraint.discreteValues,
            ...(durationConstraint.supportsAuto ? ['auto'] : []),
          ];
        }
      }
    }
    if (propSchema.type === 'boolean') field.choices = [true, false];
    if (name === 'audio') {
      field.audioMode = caps.audio;
      field.choices =
        caps.audio === 'switchable' ? [true, false] : caps.audio === 'always-on' ? [true] : [];
    }
    if (name === 'promptExpansion') {
      if (propSchema.type === 'boolean') {
        field.choices = [true, false];
        field.promptExpansionType = 'boolean';
      } else if (Array.isArray(propSchema.enum)) {
        field.choices = propSchema.enum as (string | number | boolean)[];
        field.promptExpansionType = 'enum';
      } else if (Array.isArray(propSchema.oneOf)) {
        const derived: (string | number | boolean)[] = [];
        for (const branch of propSchema.oneOf as Record<string, unknown>[]) {
          if (branch.type === 'boolean') {
            derived.push(true, false);
          } else if (Array.isArray(branch.enum)) {
            for (const entry of branch.enum) {
              if (
                (typeof entry === 'string' ||
                  typeof entry === 'number' ||
                  typeof entry === 'boolean') &&
                !derived.includes(entry)
              ) {
                derived.push(entry);
              }
            }
          }
        }
        field.choices = derived.length
          ? derived
          : [true, false, 'disabled', 'none', 'balanced', 'quality'];
        field.promptExpansionType = 'enum';
      } else {
        field.choices = [true, false, 'disabled', 'none', 'balanced', 'quality'];
        field.promptExpansionType = 'enum';
      }
    }
    return field;
  });
}

/** Compound field edits commit one complete canonical value, preserving the previous value on failure. */
export function parseStructuredArgument(name: ArgumentName, text: string): unknown {
  if (!text.trim()) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Enter valid JSON. Your last applied value is unchanged.');
  }
  const result = generationArgumentSchema.safeParse({ [name]: value });
  if (!result.success)
    throw new Error(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  return result.data[name];
}

const referenceTypeTitles: Record<MediaReference['type'], string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  document: 'Document',
  mesh: '3D Mesh',
};

const referenceTagOrder: readonly MediaReference['type'][] = [
  'image',
  'video',
  'audio',
  'document',
  'mesh',
];

/**
 * Computes per-media-type badges and prompt tokens for ordered `references`, matching
 * each provider adapter's actual media ordering:
 * - Native Kling (`kling.ts`) assigns `Image1` to `firstFrame` before `refer_image`
 *   references and `Video1` to `sourceVideo` before `feature_video` references, whereas
 *   reseller wrappers (`fal.ts`, `runway.ts`) keep frames/source video in separate fields.
 *   Under Smart routing with mixed frames/source video on Kling, affected tags stay
 *   unclickable (`promptToken: null`) until a route is pinned so clicks never target the wrong asset.
 * - Native Alibaba HappyWan (`happywan.ts`) prepends `sourceVideo` as the first `reference_video`
 *   on `video-edit` and `video-extend` (shifting additional video references to `@Video2`+),
 *   whereas `fal` and `pika` keep `video_url` separate from `reference_video_urls` (`@Video1`+).
 *   Under Smart routing with `sourceVideo` on HappyWan, video reference tags stay unclickable
 *   until a route is pinned while image/audio reference tags remain `@Image1` / `@Audio1`.
 * - Native Google Omni (`google-video.ts`) binds `<IMAGE_REF_0>` / `<VIDEO_REF_0>` aliases
 *   ahead of shifted `@ImageN` indices when frames or `sourceVideo` are combined with references;
 *   only native Google accepts mixed frames/sourceVideo + references, so those aliases are also
 *   safe under Smart routing.
 * - Pure `reference-to-video` video models use per-type 1-based `@Image1`, `@Video1`, `@Audio1`.
 * - Image-edit models and `document` entries display human labels without `@` tags.
 */
export function getReferencePromptTags(
  modelId: string,
  operation: Operation,
  references: readonly MediaReference[] | undefined,
  options?: ReferencePromptTagOptions,
): ReferencePromptTag[] {
  if (!references?.length) return [];
  const canonical = canonicalModelId(modelId);
  const definition = getGenerationDefinition(canonical, operation);
  const isVideo = definition?.modality === 'video';
  const isGoogleOmni = isVideo && canonical.startsWith('google/gemini-omni');
  const isKling = isVideo && canonical.startsWith('kling/');
  const isHappyWan =
    isVideo && (canonical === 'alibaba/happy-wan' || canonical === 'alibaba/happy-wan-prime');
  const hasGoogleMixedMedia = Boolean(
    options?.hasFirstFrame || options?.hasLastFrame || options?.hasSourceVideo,
  );
  const useGoogleNamedRefs = Boolean(
    isGoogleOmni && (!options?.route || options.route.adapter === 'google') && hasGoogleMixedMedia,
  );
  const counts: Partial<Record<MediaReference['type'], number>> = {};
  return references.map((reference) => {
    const typeIndex = (counts[reference.type] ?? 0) + 1;
    counts[reference.type] = typeIndex;
    const title = referenceTypeTitles[reference.type];
    if (!isVideo || reference.type === 'document') {
      return {
        typeIndex,
        label: `${title} ${typeIndex}`,
        promptToken: null,
      };
    }
    if (useGoogleNamedRefs && (reference.type === 'image' || reference.type === 'video')) {
      const token = `<${reference.type.toUpperCase()}_REF_${typeIndex - 1}>`;
      return { typeIndex, label: token, promptToken: token };
    }
    if (isKling) {
      const shiftedByFirstFrame = reference.type === 'image' && Boolean(options?.hasFirstFrame);
      const shiftedBySourceVideo = reference.type === 'video' && Boolean(options?.hasSourceVideo);
      if (shiftedByFirstFrame || shiftedBySourceVideo) {
        if (!options?.route) {
          // Smart routing may pick native Kling (+1 offset) or fal/Runway (separate arrays).
          return { typeIndex, label: `${title} ${typeIndex}`, promptToken: null };
        }
        if (options.route.adapter === 'kling') {
          const token = `@${title}${typeIndex + 1}`;
          return { typeIndex, label: token, promptToken: token };
        }
      }
    }
    if (isHappyWan && reference.type === 'video' && Boolean(options?.hasSourceVideo)) {
      if (!options?.route) {
        // Smart routing may pick native Alibaba (+1 offset) or fal/Pika (separate video_url field).
        return { typeIndex, label: `${title} ${typeIndex}`, promptToken: null };
      }
      if (options.route.adapter === 'alibaba') {
        const token = `@${title}${typeIndex + 1}`;
        return { typeIndex, label: token, promptToken: token };
      }
    }
    if (
      canonical === 'meta/muse-video-2' &&
      operation === 'video-edit' &&
      reference.type === 'video' &&
      Boolean(options?.hasSourceVideo)
    ) {
      const token = `@${title}${typeIndex + 1}`;
      return { typeIndex, label: token, promptToken: token };
    }
    const token = `@${title}${typeIndex}`;
    return { typeIndex, label: token, promptToken: token };
  });
}

/** Explains why reference prompt tags require pinning a route when adapters disagree on numbering. */
export function getReferenceTagRouteNote(
  modelId: string,
  operation: Operation,
  references: readonly MediaReference[] | undefined,
  options?: ReferencePromptTagOptions,
): string | null {
  if (options?.route) return null;
  const canonical = canonicalModelId(modelId);
  const definition = getGenerationDefinition(canonical, operation);
  if (definition?.modality !== 'video') return null;
  const activeTypes = references?.length
    ? new Set(references.map((reference) => reference.type))
    : new Set(definition.capabilities.references.types);
  if (canonical.startsWith('kling/')) {
    const hasImageConflict = Boolean(options?.hasFirstFrame) && activeTypes.has('image');
    const hasVideoConflict = Boolean(options?.hasSourceVideo) && activeTypes.has('video');
    if (!hasImageConflict && !hasVideoConflict) return null;
    return 'Pin a provider route to insert exact prompt tags when combining frames or source video with references — Kling AI numbers the first frame/source video first, while fal/Runway use separate reference lists.';
  }
  if (canonical === 'alibaba/happy-wan' || canonical === 'alibaba/happy-wan-prime') {
    if (!options?.hasSourceVideo || !activeTypes.has('video')) return null;
    return 'Pin a provider route to insert exact video reference tags when combining source video with additional video references — Alibaba Model Studio numbers the source video first, while fal/Pika use separate source and reference video fields.';
  }
  return null;
}

/** Sample prompt tokens shown in the empty References hint, matched to the model's supported types. */
export function exampleReferencePromptTokens(
  modelId: string,
  operation: Operation,
  options?: ReferencePromptTagOptions,
): string[] {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition || definition.modality !== 'video') return [];
  const supported = referenceTagOrder.filter(
    (type) => type !== 'document' && definition.capabilities.references.types.includes(type),
  );
  if (!supported.length) return [];
  const sample: MediaReference[] = supported.map((type) => ({ type, asset: { url: '' } }));
  return getReferencePromptTags(modelId, operation, sample, options)
    .map((entry) => entry.promptToken)
    .filter((token): token is string => Boolean(token));
}

const isTokenBoundaryChar = (char: string | undefined) =>
  char === undefined || !/[A-Za-z0-9_@<>]/.test(char);

/** Checks whether a prompt contains an exact whole-token reference (e.g. `@Image1` won't match `@Image10`). */
export function promptContainsReferenceToken(prompt: string | undefined, token: string): boolean {
  if (!prompt || !token) return false;
  let offset = 0;
  while (offset <= prompt.length - token.length) {
    const found = prompt.indexOf(token, offset);
    if (found === -1) return false;
    const before = found > 0 ? prompt[found - 1] : undefined;
    const after = found + token.length < prompt.length ? prompt[found + token.length] : undefined;
    if (isTokenBoundaryChar(before) && isTokenBoundaryChar(after)) return true;
    offset = found + 1;
  }
  return false;
}

/** Inserts a reference token at the saved textarea selection (or appends cleanly with spacing). */
export function insertPromptToken(
  prompt: string | undefined,
  token: string,
  selection?: { start: number; end: number } | null,
): { text: string; caret: number } {
  const current = prompt ?? '';
  const start = selection ? Math.max(0, Math.min(selection.start, current.length)) : current.length;
  const end = selection ? Math.max(start, Math.min(selection.end, current.length)) : current.length;
  const before = current.slice(0, start);
  const after = current.slice(end);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^[\s.,!?;:)\]}]/.test(after);
  const inserted = `${needsLeadingSpace ? ' ' : ''}${token}${needsTrailingSpace ? ' ' : ''}`;
  return {
    text: `${before}${inserted}${after}`,
    caret: before.length + (needsLeadingSpace ? 1 : 0) + token.length,
  };
}

/**
 * Asset-input mode shortcuts shown on text-only operations (`text-to-video`, `text-to-image`)
 * so users can attach frames, references, or source media in one click.
 */
export function getAssetOperationShortcuts(
  modelId: string,
  currentOperation: Operation,
  supportedOperations: readonly Operation[],
): AssetOperationShortcut[] {
  if (currentOperation !== 'text-to-video' && currentOperation !== 'text-to-image') return [];
  const available = new Set(supportedOperations);
  const shortcuts: AssetOperationShortcut[] = [];
  if (currentOperation === 'text-to-video') {
    if (available.has('image-to-video')) {
      const i2v = getGenerationDefinition(modelId, 'image-to-video');
      shortcuts.push({
        operation: 'image-to-video',
        label: i2v?.capabilities.frames.last ? 'First / last frame' : 'First frame',
      });
    }
    if (available.has('reference-to-video')) {
      const r2v = getGenerationDefinition(modelId, 'reference-to-video');
      const types = r2v?.capabilities.references.types ?? [];
      shortcuts.push({
        operation: 'reference-to-video',
        label: types.length > 0 ? `References · ${types.join('/')}` : 'References',
      });
    }
    if (available.has('video-edit')) {
      shortcuts.push({ operation: 'video-edit', label: 'Edit video' });
    }
    if (available.has('video-extend')) {
      shortcuts.push({ operation: 'video-extend', label: 'Extend video' });
    }
  } else {
    if (available.has('image-edit')) {
      const edit = getGenerationDefinition(modelId, 'image-edit');
      const types = edit?.capabilities.references.types ?? [];
      const extraTypes = types.filter((type) => type !== 'image');
      shortcuts.push({
        operation: 'image-edit',
        label: extraTypes.length > 0 ? `Edit · ${types.join('/')}` : 'Edit / reference image',
      });
    }
    if (available.has('image-upscale')) {
      shortcuts.push({
        operation: 'image-upscale',
        label: 'Upscale image',
      });
    }
  }
  return shortcuts;
}
