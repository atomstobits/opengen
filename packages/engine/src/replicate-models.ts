import {
  resolveRouteUpstreamModelId,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  adapterInputIssue,
  assetReferenceUrl,
  frameUrl,
  isPublicHttpsAssetUrl,
  numericDuration,
  referenceTypeIssue,
  referenceUrls,
  sourceVideoUrl,
  type AdapterContext,
} from './adapters.js';
import { firstReferenceShape, nearestShape } from './image-shape.js';

const SEEDANCE2_MODELS = new Set([
  'bytedance/seedance-2.0',
  'bytedance/seedance-2.0-fast',
  'bytedance/seedance-2.0-mini',
]);
const WAN3_MODELS = new Set(['alibaba/wan-3', 'alibaba/wan-3-prime']);
const MINIMAX_H3_MODELS = new Set(['minimax/h3', 'minimax/h3-highspeed', 'minimax/h3-lite']);
const GPT_IMAGE_MODELS = new Set([
  'openai/gpt-image-2.5-sunburst',
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2',
]);

const THREE_D_MODELS = new Set([
  'tencent/hunyuan-3d-3.6',
  'tencent/hunyuan-3d-3.1',
  'hyper3d/rodin',
]);

const EXTENDED_MODELS = new Set([
  ...SEEDANCE2_MODELS,
  'kwaivgi/kling-v4.5-preview',
  'kwaivgi/kling-v4.0',
  ...WAN3_MODELS,
  ...MINIMAX_H3_MODELS,
  'google/gemini-omni-1.1',
  'xai/grok-imagine-video-1.5',
  'xai/grok-imagine-video',
  'xai/grok-imagine-video-extension',
  ...GPT_IMAGE_MODELS,
  'google/nano-banana-2.1',
  'xai/grok-imagine-image-2',
  'alibaba/qwen-image-3-pro',
  'bria/remove-background',
  ...THREE_D_MODELS,
]);

const seedance2Ratios = new Set(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', '9:21']);
const wan3Ratios = new Set(['16:9', '9:16', '1:1', '4:3', '3:4']);
const kling4Ratios = new Set(['16:9', '9:16', '1:1', '21:9']);
const minimaxRatios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const grokVideoRatios = new Set(['16:9', '4:3', '1:1', '9:16', '3:4', '3:2', '2:3']);
const nb21Ratios = new Set([
  '1:1',
  '1:4',
  '1:8',
  '2:3',
  '3:2',
  '3:4',
  '4:1',
  '4:3',
  '4:5',
  '5:4',
  '8:1',
  '9:16',
  '16:9',
  '21:9',
]);
const grokImage2Ratios = new Set([
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '2:1',
  '1:2',
  '19.5:9',
  '9:19.5',
  '20:9',
  '9:20',
  'auto',
]);
const qwen3ProRatios = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2']);
const gptExactSizes = new Set([
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '1536x1152',
  '1152x1536',
  '2048x2048',
  '2048x1152',
  '1152x2048',
  '3840x2160',
  '2160x3840',
]);

const gpt2KSizes = ['2048x2048', '2048x1152', '1152x2048'];

function mapGptAspectRatio(
  args: GenerationArguments,
  operation: Operation,
  measuredInputs: AdapterContext['measuredInputs'],
): string | null {
  if (args.size) {
    const exact = `${args.size.width}x${args.size.height}`;
    return gptExactSizes.has(exact) ? exact : null;
  }
  const tier = (args.resolution ?? '1K').toUpperCase();
  // An edit without a ratio follows its picture. "auto" has no tiers, so 2K needs a listed size.
  const shape = firstReferenceShape(measuredInputs);
  if (operation === 'image-edit' && !args.aspectRatio && tier === '2K' && shape)
    return nearestShape(gpt2KSizes, shape);
  const ratio = args.aspectRatio ?? (operation === 'image-edit' && tier === '1K' ? 'auto' : '1:1');
  if (ratio === 'auto') return 'auto';
  if (tier === '1K') {
    const map: Record<string, string> = {
      '1:1': '1024x1024',
      '3:2': '1536x1024',
      '2:3': '1024x1536',
      '4:3': '1536x1152',
      '3:4': '1152x1536',
      '16:9': '16:9',
      '9:16': '9:16',
    };
    return map[ratio] ?? null;
  }
  if (tier === '2K') {
    const map: Record<string, string> = {
      '1:1': '2048x2048',
      '16:9': '2048x1152',
      '9:16': '1152x2048',
      '3:2': '3:2',
      '2:3': '2:3',
      '4:3': '4:3',
      '3:4': '3:4',
    };
    return map[ratio] ?? null;
  }
  if (tier === '4K') {
    const map: Record<string, string> = {
      '16:9': '3840x2160',
      '9:16': '2160x3840',
    };
    return map[ratio] ?? null;
  }
  return null;
}

/** Replicate takes 0 to 2147483647 for the Alibaba models. Our -1 asks for a random seed. */
function alibabaSeed({ seed }: GenerationArguments): { seed?: number } {
  return seed === undefined || seed === -1 ? {} : { seed };
}

/** Puts each Kling 4.0 frame in its place: Replicate has one start, one end and ordered middles. */
function klingFrames(
  args: GenerationArguments,
): { start: string; middle: string[]; end?: string } | { error: string } {
  const at = (place: 'start' | 'end' | undefined) =>
    (args.keyframes ?? []).filter((frame) => frame.at === place).map((frame) => frame.image);
  const start = [args.firstFrame, ...at('start')].filter((asset) => asset !== undefined);
  const end = [args.lastFrame, ...at('end')].filter((asset) => asset !== undefined);
  if (!start.length) return { error: 'Replicate Kling 4.0 image-to-video requires firstFrame.' };
  if (start.length > 1)
    return {
      error:
        'Replicate takes one picture for the start of a Kling 4.0 video. Send firstFrame or one keyframe at "start", not both.',
    };
  if (end.length > 1)
    return {
      error:
        'Replicate takes one picture for the end of a Kling 4.0 video. Send lastFrame or one keyframe at "end", not both.',
    };
  return {
    start: assetReferenceUrl(start[0])!,
    middle: at(undefined).map((asset) => assetReferenceUrl(asset)!),
    ...(end.length ? { end: assetReferenceUrl(end[0])! } : {}),
  };
}

export function isReplicateExtendedModel(upstream: string): boolean {
  return EXTENDED_MODELS.has(upstream);
}

export function replicateExtendedOutputSpec(
  upstream: string,
  args: GenerationArguments,
): { isArray: boolean; count: number; mediaType: string | null } | null {
  if (!EXTENDED_MODELS.has(upstream)) return null;
  if (GPT_IMAGE_MODELS.has(upstream)) {
    const fmt = args.outputFormat ?? 'png';
    return {
      isArray: true,
      count: args.count ?? 1,
      mediaType: fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png',
    };
  }
  if (upstream === 'google/nano-banana-2.1') {
    return {
      isArray: false,
      count: 1,
      mediaType: args.outputFormat === 'jpeg' ? 'image/jpeg' : 'image/png',
    };
  }
  if (upstream === 'bria/remove-background') {
    return { isArray: false, count: 1, mediaType: 'image/png' };
  }
  if (THREE_D_MODELS.has(upstream)) {
    return { isArray: false, count: 1, mediaType: 'model/gltf-binary' };
  }
  if (upstream === 'xai/grok-imagine-image-2' || upstream === 'alibaba/qwen-image-3-pro') {
    return { isArray: false, count: 1, mediaType: null };
  }
  return { isArray: false, count: 1, mediaType: 'video/mp4' };
}

export function replicateExtendedFields(
  context: Omit<AdapterContext, 'jobId'>,
): (keyof GenerationArguments)[] {
  const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const op = context.input.operation;
  if (SEEDANCE2_MODELS.has(upstream)) {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'seed',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'kwaivgi/kling-v4.5-preview') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
    ];
  }
  if (upstream === 'kwaivgi/kling-v4.0') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video'
        ? ['firstFrame' as const, 'lastFrame' as const, 'keyframes' as const]
        : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (WAN3_MODELS.has(upstream)) {
    return [
      'prompt',
      'negativePrompt',
      'resolution',
      'duration',
      'aspectRatio',
      'seed',
      'promptExpansion',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const] : []),
    ];
  }
  if (MINIMAX_H3_MODELS.has(upstream)) {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'google/gemini-omni-1.1') {
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'video-edit' ? ['sourceVideo' as const] : ['duration' as const]),
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'xai/grok-imagine-video-1.5') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'firstFrame',
      'audio',
      'count',
      'outputFormat',
    ];
  }
  if (upstream === 'xai/grok-imagine-video') {
    return ['prompt', 'sourceVideo', 'aspectRatio', 'audio', 'count', 'outputFormat'];
  }
  if (upstream === 'xai/grok-imagine-video-extension') {
    return [
      'prompt',
      'sourceVideo',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
    ];
  }
  if (GPT_IMAGE_MODELS.has(upstream)) {
    return [
      'prompt',
      'resolution',
      'size',
      'aspectRatio',
      'quality',
      'background',
      'outputFormat',
      'outputCompression',
      'count',
      ...(op === 'image-edit' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'google/nano-banana-2.1') {
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'outputFormat',
      'grounding',
      'count',
      ...(op === 'image-edit' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'xai/grok-imagine-image-2') {
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'quality',
      'count',
      ...(op === 'image-edit' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'alibaba/qwen-image-3-pro') {
    return [
      'prompt',
      'negativePrompt',
      'resolution',
      'aspectRatio',
      'seed',
      'promptExpansion',
      'count',
      ...(op === 'image-edit' ? ['references' as const] : []),
    ];
  }
  if (upstream === 'tencent/hunyuan-3d-3.6') {
    return [
      ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
      'outputFormat',
      'count',
      'faceCount',
      'texture',
      'pbr',
    ];
  }
  if (upstream === 'tencent/hunyuan-3d-3.1') {
    return [
      ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
      'outputFormat',
      'seed',
      'count',
      'faceCount',
      'texture',
      'pbr',
    ];
  }
  if (upstream === 'hyper3d/rodin') {
    return [
      'prompt',
      ...(op === 'image-to-3d' ? (['references'] as const) : []),
      'outputFormat',
      'seed',
      'count',
      'geometryQuality',
      'topology',
      'faceCount',
      'pbr',
      'pose',
    ];
  }
  // bria/remove-background
  return ['references', 'outputFormat'];
}

export function replicateExtendedInput(
  context: Omit<AdapterContext, 'jobId'>,
): { body: Record<string, unknown> } | { error: string } | null {
  const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
  if (!EXTENDED_MODELS.has(upstream)) return null;
  const { input, deployment } = context;
  if (deployment.id !== 'replicate-undisclosed')
    return { error: 'Unsupported Replicate deployment.' };
  const args = input.input;
  const op: Operation = input.operation;
  const issue = adapterInputIssue(context, replicateExtendedFields(context));
  if (issue) return { error: issue };

  const allRefs = [
    ...referenceUrls(input, 'image'),
    ...referenceUrls(input, 'video'),
    ...referenceUrls(input, 'audio'),
  ];
  if (allRefs.some((u) => !isPublicHttpsAssetUrl(u))) {
    return { error: 'References must use public HTTPS URLs without embedded credentials.' };
  }

  // Utility: BRIA Remove Background
  if (upstream === 'bria/remove-background') {
    if (op !== 'background-remove')
      return { error: 'bria/remove-background supports background-remove only.' };
    if (referenceTypeIssue(input, ['image']))
      return { error: 'bria/remove-background requires an image reference.' };
    const refs = referenceUrls(input, 'image');
    if (refs.length !== 1)
      return { error: 'bria/remove-background requires exactly one source image.' };
    if (args.outputFormat !== undefined && args.outputFormat !== 'png') {
      return { error: 'bria/remove-background outputs PNG.' };
    }
    return {
      body: {
        image_url: refs[0]!,
        preserve_alpha: true,
        preserve_partial_alpha: true,
        content_moderation: false,
      },
    };
  }

  // 3D 1: Tencent Hunyuan 3D 3.6
  if (upstream === 'tencent/hunyuan-3d-3.6') {
    if (op !== 'text-to-3d' && op !== 'image-to-3d') {
      return {
        error: 'Replicate tencent/hunyuan-3d-3.6 supports text-to-3d and image-to-3d only.',
      };
    }
    if (input.previousJobId) {
      return { error: 'Replicate 3D models do not support previousJobId continuation.' };
    }
    if (args.count !== undefined && args.count !== 1) {
      return { error: 'Replicate tencent/hunyuan-3d-3.6 produces one .glb model per job.' };
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
      return { error: 'Replicate tencent/hunyuan-3d-3.6 outputs glTF 2.0 binary (.glb).' };
    }
    if (args.pbr === true && args.texture === false) {
      return { error: 'PBR materials require texture generation to remain enabled.' };
    }
    if (
      args.faceCount !== undefined &&
      (!Number.isInteger(args.faceCount) || args.faceCount < 40_000 || args.faceCount > 1_500_000)
    ) {
      return {
        error: 'Replicate tencent/hunyuan-3d-3.6 supports faceCount between 40,000 and 1,500,000.',
      };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      generate_type: textureEnabled ? 'Normal' : 'Geometry',
      enable_pbr: textureEnabled ? (args.pbr ?? false) : false,
      ...(args.faceCount !== undefined ? { face_count: args.faceCount } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) {
        return { error: 'Replicate tencent/hunyuan-3d-3.6 text-to-3d requires a prompt.' };
      }
      if (args.prompt.length > 1_024) {
        return { error: 'Replicate tencent/hunyuan-3d-3.6 prompt exceeds 1,024 characters.' };
      }
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (referenceTypeIssue(input, ['image'])) {
      return {
        error: 'Replicate tencent/hunyuan-3d-3.6 image-to-3d accepts image references only.',
      };
    }
    const imageRefs = referenceUrls(input, 'image');
    if (imageRefs.length !== 1) {
      return {
        error:
          'Replicate tencent/hunyuan-3d-3.6 image-to-3d supports a single image reference; route via fal for multi-view.',
      };
    }
    return { body: { image: imageRefs[0]!, ...shared } };
  }

  // 3D 2: Tencent Hunyuan 3D 3.1 (base unit only; PBR & custom faceCount gated pending multiplier docs)
  if (upstream === 'tencent/hunyuan-3d-3.1') {
    if (op !== 'text-to-3d' && op !== 'image-to-3d') {
      return {
        error: 'Replicate tencent/hunyuan-3d-3.1 supports text-to-3d and image-to-3d only.',
      };
    }
    if (input.previousJobId) {
      return { error: 'Replicate 3D models do not support previousJobId continuation.' };
    }
    if (args.count !== undefined && args.count !== 1) {
      return { error: 'Replicate tencent/hunyuan-3d-3.1 produces one .glb model per job.' };
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
      return { error: 'Replicate tencent/hunyuan-3d-3.1 outputs glTF 2.0 binary (.glb).' };
    }
    if (args.pbr === true) {
      return {
        error:
          'Replicate tencent/hunyuan-3d-3.1 PBR billing multiplier is undocumented; route via fal or Runway for PBR.',
      };
    }
    if (args.faceCount !== undefined && args.faceCount !== 500_000) {
      return {
        error:
          'Replicate tencent/hunyuan-3d-3.1 custom faceCount billing multiplier is undocumented; omit faceCount (500,000 default) or route via fal or Runway.',
      };
    }
    if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < -1)) {
      return { error: 'Seed must be an integer >= -1.' };
    }
    const shared: Record<string, unknown> = {
      generate_type: args.texture === false ? 'Geometry' : 'Normal',
      enable_pbr: false,
      face_count: 500_000,
      ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) {
        return { error: 'Replicate tencent/hunyuan-3d-3.1 text-to-3d requires a prompt.' };
      }
      if (args.prompt.length > 1_024) {
        return { error: 'Replicate tencent/hunyuan-3d-3.1 prompt exceeds 1,024 characters.' };
      }
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (referenceTypeIssue(input, ['image'])) {
      return {
        error: 'Replicate tencent/hunyuan-3d-3.1 image-to-3d accepts image references only.',
      };
    }
    const imageRefs = referenceUrls(input, 'image');
    if (imageRefs.length !== 1) {
      return {
        error:
          'Replicate tencent/hunyuan-3d-3.1 image-to-3d supports a single image reference; route via fal or Runway for multi-view.',
      };
    }
    return { body: { image: imageRefs[0]!, ...shared } };
  }

  // 3D 3: Hyper3D Rodin Gen-2
  if (upstream === 'hyper3d/rodin') {
    if (op !== 'text-to-3d' && op !== 'image-to-3d') {
      return { error: 'Replicate hyper3d/rodin supports text-to-3d and image-to-3d only.' };
    }
    if (input.previousJobId) {
      return { error: 'Replicate 3D models do not support previousJobId continuation.' };
    }
    if (args.count !== undefined && args.count !== 1) {
      return { error: 'Replicate hyper3d/rodin produces one .glb model per job.' };
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
      return { error: 'Replicate hyper3d/rodin outputs glTF 2.0 binary (.glb).' };
    }
    if (args.geometryQuality === 'ultra') {
      return {
        error:
          'Replicate hyper3d/rodin HighPack (ultra) surcharge is unverified; use draft, standard, or high on Replicate or route via fal.',
      };
    }
    if (args.geometryQuality && !['draft', 'standard', 'high'].includes(args.geometryQuality)) {
      return {
        error: 'Replicate hyper3d/rodin supports draft, standard, or high geometryQuality.',
      };
    }
    if (args.topology && !['triangle', 'quad'].includes(args.topology)) {
      return { error: 'Replicate hyper3d/rodin supports triangle or quad topology.' };
    }
    if (
      args.faceCount !== undefined &&
      (!Number.isInteger(args.faceCount) || args.faceCount < 500 || args.faceCount > 1_000_000)
    ) {
      return { error: 'Replicate hyper3d/rodin supports faceCount between 500 and 1,000,000.' };
    }
    if (args.pose && !['default', 'a-pose', 't-pose'].includes(args.pose)) {
      return { error: 'Replicate hyper3d/rodin supports default, a-pose, or t-pose.' };
    }
    if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < -1)) {
      return { error: 'Seed must be an integer >= -1.' };
    }
    if (args.prompt && args.prompt.length > 2_048) {
      return { error: 'Replicate hyper3d/rodin prompt exceeds 2,048 characters.' };
    }
    const qualityMap = { draft: 'low', standard: 'medium', high: 'high' } as const;
    const shared: Record<string, unknown> = {
      tier: 'Gen-2',
      geometry_file_format: 'glb',
      quality: qualityMap[(args.geometryQuality ?? 'standard') as 'draft' | 'standard' | 'high'],
      material: args.pbr === false ? 'Shaded' : 'PBR',
      ...(args.topology ? { mesh_mode: args.topology === 'quad' ? 'Quad' : 'Raw' } : {}),
      ...(args.faceCount !== undefined ? { quality_override: args.faceCount } : {}),
      ...(args.pose && args.pose !== 'default' ? { tapose: true } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) {
        return { error: 'Replicate hyper3d/rodin text-to-3d requires a prompt.' };
      }
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (referenceTypeIssue(input, ['image'])) {
      return { error: 'Replicate hyper3d/rodin image-to-3d accepts image references only.' };
    }
    const imageRefs = referenceUrls(input, 'image');
    if (imageRefs.length < 1 || imageRefs.length > 5) {
      return { error: 'Replicate hyper3d/rodin image-to-3d requires 1–5 image references.' };
    }
    return {
      body: {
        images: imageRefs,
        ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
        ...shared,
      },
    };
  }

  const prompt = args.prompt ?? '';
  if (!prompt.trim()) return { error: `Replicate ${upstream} requires a prompt.` };

  // Image: OpenAI GPT Image 2 / 2.5 Flare / 2.5 Sunburst
  if (GPT_IMAGE_MODELS.has(upstream)) {
    if (op !== 'text-to-image' && op !== 'image-edit') {
      return { error: `Replicate ${upstream} supports text-to-image and image-edit.` };
    }
    if (referenceTypeIssue(input, ['image']))
      return { error: 'Only image references are supported.' };
    const refs = referenceUrls(input, 'image');
    if (op === 'text-to-image' && refs.length > 0)
      return { error: 'Text-to-image does not accept references.' };
    if (op === 'image-edit' && (refs.length < 1 || refs.length > 16)) {
      return { error: `Replicate ${upstream} editing requires 1–16 image references.` };
    }
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 10) {
      return { error: `Replicate ${upstream} supports 1–10 output images.` };
    }
    const qualities =
      upstream === 'openai/gpt-image-2'
        ? ['low', 'medium', 'high', 'auto']
        : ['low', 'medium', 'high', 'xhigh', 'max', 'auto'];
    if (args.quality !== undefined && !qualities.includes(args.quality)) {
      return { error: `Unsupported Replicate ${upstream} quality.` };
    }
    if (upstream === 'openai/gpt-image-2' && args.background === 'transparent') {
      return { error: 'Replicate openai/gpt-image-2 supports auto or opaque background only.' };
    }
    const format = args.outputFormat ?? 'png';
    if (!['png', 'jpeg', 'webp'].includes(format)) {
      return { error: `Replicate ${upstream} supports png, jpeg, or webp output.` };
    }
    if (args.background === 'transparent' && format === 'jpeg') {
      return { error: 'Transparent output requires PNG or WebP.' };
    }
    if (args.outputCompression !== undefined && format === 'png') {
      return { error: 'Output compression requires JPEG or WebP.' };
    }
    if (args.aspectRatio === 'source') {
      return {
        error: `Replicate ${upstream} does not support source aspect ratio; specify an explicit ratio or auto.`,
      };
    }
    const aspectRatio = mapGptAspectRatio(args, op, context.measuredInputs);
    if (!aspectRatio)
      return { error: `Unsupported Replicate ${upstream} dimensions or aspect ratio.` };
    return {
      body: {
        prompt,
        quality: args.quality ?? 'auto',
        background: args.background ?? 'auto',
        aspect_ratio: aspectRatio,
        output_format: format,
        number_of_images: count,
        ...(args.outputCompression !== undefined
          ? { output_compression: args.outputCompression }
          : {}),
        ...(refs.length ? { input_images: refs } : {}),
      },
    };
  }

  if (args.count !== undefined && args.count !== 1) {
    return { error: `Replicate ${upstream} produces one output per prediction.` };
  }

  // Image: Google Nano Banana 2.1
  if (upstream === 'google/nano-banana-2.1') {
    if (op !== 'text-to-image' && op !== 'image-edit') {
      return { error: 'Replicate google/nano-banana-2.1 supports text-to-image and image-edit.' };
    }
    if (referenceTypeIssue(input, ['image']))
      return { error: 'Only image references are supported.' };
    const refs = referenceUrls(input, 'image');
    if (op === 'text-to-image' && refs.length > 0)
      return { error: 'Text-to-image does not accept references.' };
    if (op === 'image-edit' && (refs.length < 1 || refs.length > 16)) {
      return { error: 'Replicate google/nano-banana-2.1 editing requires 1–16 image references.' };
    }
    const res = (args.resolution ?? '1K').toUpperCase();
    if (!['1K', '2K', '4K'].includes(res))
      return { error: 'Nano Banana 2.1 supports 1K, 2K, and 4K.' };
    if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat)) {
      return { error: 'Replicate google/nano-banana-2.1 supports PNG and JPEG output.' };
    }
    let ratio: string;
    if (
      args.aspectRatio === 'source' ||
      (op === 'image-edit' && (!args.aspectRatio || args.aspectRatio === 'auto'))
    ) {
      ratio = 'match_input_image';
    } else if (!args.aspectRatio) {
      ratio = '1:1';
    } else if (nb21Ratios.has(args.aspectRatio)) {
      ratio = args.aspectRatio;
    } else {
      return { error: 'Unsupported Replicate google/nano-banana-2.1 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        resolution: res,
        aspect_ratio: ratio,
        output_format: args.outputFormat === 'jpeg' ? 'jpg' : 'png',
        ...(args.grounding !== undefined ? { google_search: args.grounding } : {}),
        ...(refs.length ? { image_input: refs } : {}),
      },
    };
  }

  // Image: xAI Grok Imagine Image 2
  if (upstream === 'xai/grok-imagine-image-2') {
    if (op !== 'text-to-image' && op !== 'image-edit') {
      return { error: 'Replicate xai/grok-imagine-image-2 supports text-to-image and image-edit.' };
    }
    if (referenceTypeIssue(input, ['image']))
      return { error: 'Only image references are supported.' };
    const refs = referenceUrls(input, 'image');
    if (op === 'text-to-image' && refs.length > 0)
      return { error: 'Text-to-image does not accept references.' };
    if (op === 'image-edit' && refs.length !== 1) {
      return {
        error: 'Replicate xai/grok-imagine-image-2 image editing accepts exactly one input image.',
      };
    }
    const res = (args.resolution ?? '1K').toLowerCase();
    if (res !== '1k' && res !== '2k') return { error: 'Grok Imagine Image 2 supports 1K and 2K.' };
    if (args.quality !== undefined && !['low', 'medium', 'auto'].includes(args.quality)) {
      return { error: 'Replicate xai/grok-imagine-image-2 supports low or medium quality.' };
    }
    const ratio =
      args.aspectRatio === 'source'
        ? 'auto'
        : (args.aspectRatio ?? (op === 'image-edit' ? 'auto' : '1:1'));
    if (!grokImage2Ratios.has(ratio)) {
      return { error: 'Unsupported Replicate xai/grok-imagine-image-2 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        resolution: res,
        quality: args.quality === 'low' ? 'low' : 'medium',
        aspect_ratio: ratio,
        ...(refs.length ? { image: refs[0]! } : {}),
      },
    };
  }

  // Image: Alibaba Qwen Image 3 Pro
  if (upstream === 'alibaba/qwen-image-3-pro') {
    if (op !== 'text-to-image' && op !== 'image-edit') {
      return { error: 'Replicate alibaba/qwen-image-3-pro supports text-to-image and image-edit.' };
    }
    if (referenceTypeIssue(input, ['image']))
      return { error: 'Only image references are supported.' };
    const refs = referenceUrls(input, 'image');
    if (op === 'text-to-image' && refs.length > 0)
      return { error: 'Text-to-image does not accept references.' };
    if (op === 'image-edit' && refs.length !== 1) {
      return {
        error: 'Replicate alibaba/qwen-image-3-pro editing accepts exactly one input image.',
      };
    }
    const res = (args.resolution ?? '1K').toUpperCase();
    if (res !== '1K') {
      return {
        error:
          'Replicate alibaba/qwen-image-3-pro outputs native 1K only; omit resolution or use 1K (route via Alibaba Model Studio for 2K).',
      };
    }
    const matchInput =
      op === 'image-edit' &&
      (!args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto');
    const ratio =
      matchInput || !args.aspectRatio || args.aspectRatio === 'auto' ? '1:1' : args.aspectRatio;
    if (!matchInput && !qwen3ProRatios.has(ratio)) {
      return { error: 'Unsupported Replicate alibaba/qwen-image-3-pro aspect ratio.' };
    }
    const enableExpansion =
      args.promptExpansion === undefined
        ? true
        : args.promptExpansion !== false &&
          args.promptExpansion !== 'none' &&
          args.promptExpansion !== 'disabled';
    return {
      body: {
        prompt,
        aspect_ratio: ratio,
        match_input_image: matchInput,
        enable_prompt_expansion: enableExpansion,
        ...(args.negativePrompt !== undefined ? { negative_prompt: args.negativePrompt } : {}),
        ...alibabaSeed(args),
        ...(refs.length ? { image: refs[0]! } : {}),
      },
    };
  }

  // Video routes below — all output MP4
  if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') {
    return { error: `Replicate ${upstream} returns MP4 video.` };
  }
  if (input.previousJobId) {
    return {
      error: `Replicate ${upstream} requires explicit media inputs rather than previousJobId.`,
    };
  }

  // Video 1: Seedance 2.0 / Fast / Mini
  if (SEEDANCE2_MODELS.has(upstream)) {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error: `Replicate ${upstream} supports text-to-video, image-to-video, and reference-to-video.`,
      };
    }
    const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (refIssue) return { error: refIssue };
    const res = (args.resolution ?? '720p').toLowerCase();
    const allowedRes =
      upstream === 'bytedance/seedance-2.0' ? ['480p', '720p', '1080p', '4k'] : ['480p', '720p'];
    if (!allowedRes.includes(res))
      return { error: `Unsupported Replicate ${upstream} resolution.` };
    if (
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 4 ||
        numericDuration(input) > 15)
    ) {
      return { error: `Replicate ${upstream} duration must be 4–15 integer seconds or auto.` };
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto' &&
      !seedance2Ratios.has(args.aspectRatio)
    ) {
      return { error: `Unsupported Replicate ${upstream} aspect ratio.` };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) {
        return { error: `Replicate ${upstream} image-to-video requires firstFrame.` };
      }
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return {
          error: `Replicate ${upstream} image-to-video preserves source aspect ratio; use aspectRatio "source".`,
        };
      }
    }
    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    if (op === 'reference-to-video') {
      if (!args.references?.length)
        return { error: `Replicate ${upstream} reference-to-video requires references.` };
      if (
        imageRefs.length > 9 ||
        videoRefs.length > 3 ||
        audioRefs.length > 3 ||
        args.references.length > 12
      ) {
        return {
          error: `Replicate ${upstream} supports at most 9 images, 3 videos, and 3 audio clips (12 total).`,
        };
      }
    }
    const aspectRatio =
      op === 'image-to-video' ||
      !args.aspectRatio ||
      args.aspectRatio === 'source' ||
      args.aspectRatio === 'auto'
        ? 'adaptive'
        : args.aspectRatio;
    return {
      body: {
        prompt,
        resolution: res,
        duration: args.duration === 'auto' || args.duration === undefined ? -1 : args.duration,
        aspect_ratio: aspectRatio,
        generate_audio: args.audio ?? true,
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(op === 'image-to-video'
          ? {
              image: frameUrl(input, 'first'),
              ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
            }
          : {}),
        ...(op === 'reference-to-video'
          ? {
              ...(imageRefs.length ? { reference_images: imageRefs } : {}),
              ...(videoRefs.length ? { reference_videos: videoRefs } : {}),
              ...(audioRefs.length ? { reference_audios: audioRefs } : {}),
            }
          : {}),
      },
    };
  }

  // Video 2a: Kling 4.5 Preview
  if (upstream === 'kwaivgi/kling-v4.5-preview') {
    if (op !== 'text-to-video' && op !== 'image-to-video') {
      return {
        error: 'Replicate kwaivgi/kling-v4.5-preview supports text-to-video and image-to-video.',
      };
    }
    if (args.audio === false)
      return { error: 'Kling 4.5 Preview native audio is always on and cannot be disabled.' };
    const res = (args.resolution ?? '1080p').toLowerCase();
    if (res !== '480p' && res !== '1080p')
      return { error: 'Replicate Kling 4.5 Preview supports 480p and 1080p.' };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 3 ||
      numericDuration(input) > 45
    ) {
      return {
        error:
          'Replicate Kling 4.5 Preview requires an integer duration from 3 through 45 seconds.',
      };
    }
    if (!prompt.trim()) {
      return { error: `Replicate Kling 4.5 Preview ${op} requires a non-empty prompt.` };
    }
    let asciiCount = 0;
    let nonAsciiCount = 0;
    for (const ch of prompt) {
      if (ch.codePointAt(0)! <= 0x7f) asciiCount += 1;
      else nonAsciiCount += 1;
    }
    if (asciiCount / 52_000 + nonAsciiCount / 22_000 > 1) {
      return {
        error: 'Kling 4.5 Preview prompts must satisfy English/52,000 + non-English/22,000 <= 1.',
      };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) {
        return { error: 'Replicate Kling 4.5 Preview image-to-video requires firstFrame.' };
      }
      if (args.aspectRatio && args.aspectRatio !== 'source') {
        return {
          error: 'Replicate Kling 4.5 Preview image-to-video inherits input frame aspect ratio.',
        };
      }
      return {
        body: {
          prompt,
          duration: args.duration,
          resolution: res,
          start_image: frameUrl(input, 'first'),
          ...(args.lastFrame ? { end_image: frameUrl(input, 'last') } : {}),
        },
      };
    }
    const aspectRatio = args.aspectRatio ?? '16:9';
    if (!kling4Ratios.has(aspectRatio)) {
      return {
        error:
          'Replicate Kling 4.5 Preview text-to-video supports 16:9, 9:16, 1:1, and 21:9 aspect ratios.',
      };
    }
    return {
      body: { prompt, duration: args.duration, resolution: res, aspect_ratio: aspectRatio },
    };
  }

  // Video 2: Kling 4.0
  if (upstream === 'kwaivgi/kling-v4.0') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error:
          'Replicate kwaivgi/kling-v4.0 supports text-to-video, image-to-video, and reference-to-video.',
      };
    }
    if (args.audio === false) return { error: 'Kling 4.0 native audio cannot be disabled.' };
    const res = (args.resolution ?? '1080p').toLowerCase();
    if (res !== '720p' && res !== '1080p')
      return { error: 'Replicate Kling 4.0 supports 720p and 1080p.' };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 3 ||
      numericDuration(input) > 30
    ) {
      return {
        error: 'Replicate Kling 4.0 requires an integer duration from 3 through 30 seconds.',
      };
    }
    const aspectRatio =
      !args.aspectRatio || args.aspectRatio === 'source' ? '16:9' : args.aspectRatio;
    if (!kling4Ratios.has(aspectRatio))
      return { error: 'Unsupported Replicate Kling 4.0 aspect ratio.' };
    if (op === 'image-to-video') {
      const frames = klingFrames(args);
      if ('error' in frames) return frames;
      return {
        body: {
          prompt,
          duration: args.duration,
          resolution: res,
          start_image: frames.start,
          ...(frames.end ? { end_image: frames.end } : {}),
          ...(frames.middle.length ? { middle_images: frames.middle } : {}),
        },
      };
    }
    if (op === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image', 'video']);
      if (refIssue)
        return { error: 'Replicate Kling 4.0 supports image and video references only.' };
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      if (!args.references?.length)
        return { error: 'Replicate Kling 4.0 reference-to-video requires references.' };
      if (imageRefs.length > 10 || videoRefs.length > 4) {
        return {
          error: 'Replicate Kling 4.0 supports at most 10 reference images and 4 reference videos.',
        };
      }
      return {
        body: {
          prompt,
          duration: args.duration,
          resolution: res,
          aspect_ratio: aspectRatio,
          ...(imageRefs.length ? { reference_images: imageRefs } : {}),
          ...(videoRefs.length ? { reference_videos: videoRefs } : {}),
        },
      };
    }
    return {
      body: { prompt, duration: args.duration, resolution: res, aspect_ratio: aspectRatio },
    };
  }

  // Video 3: Alibaba Wan 3 / Wan 3 Prime
  if (WAN3_MODELS.has(upstream)) {
    if (op !== 'text-to-video' && op !== 'image-to-video') {
      return { error: `Replicate ${upstream} supports text-to-video and image-to-video.` };
    }
    if (args.audio === false)
      return { error: `Replicate ${upstream} does not expose an audio-off control.` };
    const res = (args.resolution ?? '1080p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res))
      return { error: `Replicate ${upstream} supports 480p, 720p, and 1080p.` };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 2 ||
      numericDuration(input) > 30
    ) {
      return {
        error: `Replicate ${upstream} requires an integer duration from 2 through 30 seconds.`,
      };
    }
    if (op === 'image-to-video' && !args.firstFrame) {
      return { error: `Replicate ${upstream} image-to-video requires firstFrame.` };
    }
    const ratio =
      !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
        ? 'adaptive'
        : args.aspectRatio;
    if (ratio !== 'adaptive' && !wan3Ratios.has(ratio)) {
      return { error: `Unsupported Replicate ${upstream} aspect ratio.` };
    }
    const enableExpansion =
      args.promptExpansion === undefined
        ? true
        : args.promptExpansion !== false &&
          args.promptExpansion !== 'none' &&
          args.promptExpansion !== 'disabled';
    return {
      body: {
        prompt,
        duration: args.duration,
        resolution: res,
        aspect_ratio: ratio,
        enable_prompt_expansion: enableExpansion,
        ...(args.negativePrompt !== undefined ? { negative_prompt: args.negativePrompt } : {}),
        ...alibabaSeed(args),
        ...(op === 'image-to-video' ? { image: frameUrl(input, 'first') } : {}),
      },
    };
  }

  // Video 4: MiniMax H3 / H3 Highspeed / H3 Lite
  if (MINIMAX_H3_MODELS.has(upstream)) {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error: `Replicate ${upstream} supports text-to-video, image-to-video, and reference-to-video.`,
      };
    }
    if (args.audio === false)
      return { error: `Replicate ${upstream} native audio cannot be disabled.` };
    const resUpper = (args.resolution ?? '768p').toUpperCase();
    const allowedRes =
      upstream === 'minimax/h3'
        ? ['768P', '2K']
        : upstream === 'minimax/h3-highspeed'
          ? ['768P']
          : ['480P', '768P'];
    if (!allowedRes.includes(resUpper))
      return { error: `Unsupported Replicate ${upstream} resolution.` };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 4 ||
      numericDuration(input) > 15
    ) {
      return {
        error: `Replicate ${upstream} requires an integer duration from 4 through 15 seconds.`,
      };
    }
    const supportsAdaptive = upstream !== 'minimax/h3-lite';
    const ratio =
      !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
        ? supportsAdaptive
          ? 'adaptive'
          : '16:9'
        : args.aspectRatio;
    if (ratio !== 'adaptive' && !minimaxRatios.has(ratio)) {
      return { error: `Unsupported Replicate ${upstream} aspect ratio.` };
    }
    const common: Record<string, unknown> = {
      prompt,
      duration: args.duration,
      ratio,
      ...(upstream !== 'minimax/h3-highspeed' ? { resolution: resUpper } : {}),
    };
    if (op === 'image-to-video') {
      if (!args.firstFrame)
        return { error: `Replicate ${upstream} image-to-video requires firstFrame.` };
      return {
        body: {
          ...common,
          first_frame_image: frameUrl(input, 'first'),
          ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
        },
      };
    }
    if (op === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (refIssue) return { error: refIssue };
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      if (!args.references?.length)
        return { error: `Replicate ${upstream} reference-to-video requires references.` };
      if (imageRefs.length > 9 || videoRefs.length > 3 || audioRefs.length > 3) {
        return {
          error: `Replicate ${upstream} supports at most 9 images, 3 videos, and 3 audio clips.`,
        };
      }
      return {
        body: {
          ...common,
          ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
          ...(videoRefs.length ? { reference_video_urls: videoRefs } : {}),
          ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
        },
      };
    }
    return { body: common };
  }

  // Video 5: Google Gemini Omni 1.1 Flash
  if (upstream === 'google/gemini-omni-1.1') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'].includes(op)) {
      return { error: 'Replicate google/gemini-omni-1.1 supports generation and video-edit.' };
    }
    if (args.audio === false)
      return { error: 'Gemini Omni 1.1 Flash native audio cannot be disabled.' };
    if (args.duration !== undefined && args.duration !== 'auto' && args.duration !== 5) {
      return {
        error:
          'Replicate google/gemini-omni-1.1 uses model-determined duration; omit duration (or use the 5s default) or route via Google/fal/Runway for explicit duration.',
      };
    }
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['360p', '720p', '1080p', '4k'].includes(res)) {
      return { error: 'Replicate google/gemini-omni-1.1 supports 360p, 720p, 1080p, and 4K.' };
    }
    const ratio =
      !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
        ? '16:9'
        : args.aspectRatio;
    if (ratio !== '16:9' && ratio !== '9:16') {
      return { error: 'Replicate google/gemini-omni-1.1 supports 16:9 or 9:16 aspect ratio.' };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame)
        return { error: 'Replicate google/gemini-omni-1.1 image-to-video requires firstFrame.' };
      return {
        body: {
          prompt,
          resolution: res,
          aspect_ratio: ratio,
          image: frameUrl(input, 'first'),
          ...(args.lastFrame ? { last_frame: frameUrl(input, 'last') } : {}),
        },
      };
    }
    if (op === 'reference-to-video') {
      if (referenceTypeIssue(input, ['image'])) {
        return {
          error:
            'Replicate google/gemini-omni-1.1 reference-to-video supports image references only.',
        };
      }
      const imageRefs = referenceUrls(input, 'image');
      if (imageRefs.length < 1 || imageRefs.length > 6) {
        return {
          error:
            'Replicate google/gemini-omni-1.1 reference-to-video requires 1–6 image references.',
        };
      }
      return {
        body: { prompt, resolution: res, aspect_ratio: ratio, reference_images: imageRefs },
      };
    }
    if (op === 'video-edit') {
      if (!args.sourceVideo)
        return { error: 'Replicate google/gemini-omni-1.1 video-edit requires sourceVideo.' };
      return {
        // aspect_ratio is ignored on an edit, which keeps the shape of its source.
        body: { prompt, resolution: res, video: sourceVideoUrl(input) },
      };
    }
    return { body: { prompt, resolution: res, aspect_ratio: ratio } };
  }

  // Video 6: xAI Grok Imagine Video 1.5 (i2v)
  if (upstream === 'xai/grok-imagine-video-1.5') {
    if (op !== 'image-to-video')
      return { error: 'Replicate xai/grok-imagine-video-1.5 supports image-to-video only.' };
    if (args.audio === false)
      return { error: 'Grok Imagine Video 1.5 native audio cannot be disabled.' };
    if (!args.firstFrame)
      return { error: 'Replicate xai/grok-imagine-video-1.5 requires firstFrame.' };
    const res = (args.resolution ?? '720p').toLowerCase();
    if (res !== '480p' && res !== '720p')
      return { error: 'Replicate Grok Imagine Video 1.5 supports 480p and 720p.' };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 1 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Replicate Grok Imagine Video 1.5 requires 1–15 integer seconds.' };
    }
    const ratio =
      !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
        ? 'auto'
        : args.aspectRatio;
    if (ratio !== 'auto' && !grokVideoRatios.has(ratio)) {
      return { error: 'Unsupported Replicate Grok Imagine Video 1.5 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        image: frameUrl(input, 'first'),
        duration: args.duration,
        resolution: res,
        aspect_ratio: ratio,
      },
    };
  }

  // Video 7: xAI Grok Imagine Video (video-edit)
  if (upstream === 'xai/grok-imagine-video') {
    if (op !== 'video-edit')
      return { error: 'Replicate xai/grok-imagine-video supports video-edit.' };
    if (args.audio === false) return { error: 'Grok Imagine Video edit audio cannot be disabled.' };
    if (!args.sourceVideo)
      return { error: 'Replicate xai/grok-imagine-video video-edit requires sourceVideo.' };
    // Replicate ignores duration, resolution and aspect_ratio on an edit, which keeps those of its source.
    if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
      return { error: 'Replicate Grok Imagine Video edits preserve source aspect ratio.' };
    return { body: { prompt, video: sourceVideoUrl(input) } };
  }

  // Video 8: xAI Grok Imagine Video Extension (video-extend)
  if (op !== 'video-extend')
    return { error: 'Replicate xai/grok-imagine-video-extension supports video-extend.' };
  if (args.audio === false) return { error: 'Grok Imagine Video extend audio cannot be disabled.' };
  if (!args.sourceVideo)
    return { error: 'Replicate xai/grok-imagine-video-extension requires sourceVideo.' };
  const res = args.resolution ? args.resolution.toLowerCase() : undefined;
  if (res && res !== '480p' && res !== '720p') {
    return { error: 'Replicate Grok Imagine Video extension supports 480p and 720p.' };
  }
  if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
    return { error: 'Replicate Grok Imagine Video extension preserves source aspect ratio.' };
  }
  const extDuration = args.duration ?? 6;
  if (!Number.isInteger(extDuration) || Number(extDuration) < 2 || Number(extDuration) > 10) {
    return {
      error: 'Replicate Grok Imagine Video extension duration must be 2–10 integer seconds.',
    };
  }
  return {
    body: {
      prompt,
      video: sourceVideoUrl(input),
      duration: extDuration,
    },
  };
}
