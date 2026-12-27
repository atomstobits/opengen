import {
  resolveRouteUpstreamModelId,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import { promptCharacterCount } from '@media-router/contracts/generation';
import {
  adapterInputIssue,
  assetReferenceUrl,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
  type AdapterContext,
} from './adapters.js';
import { providerObject } from './provider-http.js';

type Fal3dKind =
  | 'tripo-h35'
  | 'tripo-h31'
  | 'meshy-75'
  | 'meshy-7-retexture'
  | 'meshy-rigging'
  | 'seed3d-3'
  | 'seed3d-3-texture'
  | 'hunyuan-36'
  | 'hunyuan-31-pro'
  | 'hunyuan-31-rapid'
  | 'rodin-25'
  | 'rodin-25-fast'
  | 'rodin-2'
  | 'hyper3d-rigging'
  | 'trellis-2'
  | 'trellis-2-retexture'
  | 'idol'
  | 'idol-max';

interface Fal3dEndpointSpec {
  kind: Fal3dKind;
  operation: Operation;
  operations?: readonly Operation[];
  multiviewEndpoint?: string;
}

const FAL_3D_ENDPOINTS = new Map<string, Fal3dEndpointSpec>([
  ['tripo3d/h3.5/text-to-3d', { kind: 'tripo-h35', operation: 'text-to-3d' }],
  [
    'tripo3d/h3.5/image-to-3d',
    {
      kind: 'tripo-h35',
      operation: 'image-to-3d',
      multiviewEndpoint: 'tripo3d/h3.5/multiview-to-3d',
    },
  ],
  ['tripo3d/h3.5/multiview-to-3d', { kind: 'tripo-h35', operation: 'image-to-3d' }],
  ['tripo3d/h3.1/text-to-3d', { kind: 'tripo-h31', operation: 'text-to-3d' }],
  [
    'tripo3d/h3.1/image-to-3d',
    {
      kind: 'tripo-h31',
      operation: 'image-to-3d',
      multiviewEndpoint: 'tripo3d/h3.1/multiview-to-3d',
    },
  ],
  ['tripo3d/h3.1/multiview-to-3d', { kind: 'tripo-h31', operation: 'image-to-3d' }],
  ['meshy/v7.5/text-to-3d', { kind: 'meshy-75', operation: 'text-to-3d' }],
  [
    'meshy/v7.5/image-to-3d',
    {
      kind: 'meshy-75',
      operation: 'image-to-3d',
      multiviewEndpoint: 'meshy/v7.5/multi-image-to-3d',
    },
  ],
  ['meshy/v7.5/multi-image-to-3d', { kind: 'meshy-75', operation: 'image-to-3d' }],
  ['meshy/v7/retexture', { kind: 'meshy-7-retexture', operation: '3d-retexture' }],
  ['meshy/rigging', { kind: 'meshy-rigging', operation: '3d-rig' }],
  ['bytedance/seed3d/v3', { kind: 'seed3d-3', operation: 'image-to-3d' }],
  ['bytedance/seed3d/v3/texture', { kind: 'seed3d-3-texture', operation: '3d-retexture' }],
  ['hunyuan-3d/v3.6/text-to-3d', { kind: 'hunyuan-36', operation: 'text-to-3d' }],
  ['hunyuan-3d/v3.6/image-to-3d', { kind: 'hunyuan-36', operation: 'image-to-3d' }],
  ['fal-ai/hunyuan-3d/v3.1/pro/text-to-3d', { kind: 'hunyuan-31-pro', operation: 'text-to-3d' }],
  ['fal-ai/hunyuan-3d/v3.1/pro/image-to-3d', { kind: 'hunyuan-31-pro', operation: 'image-to-3d' }],
  [
    'fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
    { kind: 'hunyuan-31-rapid', operation: 'text-to-3d' },
  ],
  [
    'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d',
    { kind: 'hunyuan-31-rapid', operation: 'image-to-3d' },
  ],
  ['fal-ai/hyper3d/rodin/v2.5/text-to-3d', { kind: 'rodin-25', operation: 'text-to-3d' }],
  ['fal-ai/hyper3d/rodin/v2.5', { kind: 'rodin-25', operation: 'image-to-3d' }],
  ['fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast', { kind: 'rodin-25-fast', operation: 'text-to-3d' }],
  ['fal-ai/hyper3d/rodin/v2.5/fast', { kind: 'rodin-25-fast', operation: 'image-to-3d' }],
  [
    'fal-ai/hyper3d/rodin/v2',
    { kind: 'rodin-2', operation: 'text-to-3d', operations: ['text-to-3d', 'image-to-3d'] },
  ],
  ['hyper3d/rigging', { kind: 'hyper3d-rigging', operation: '3d-rig' }],
  ['fal-ai/trellis-2', { kind: 'trellis-2', operation: 'image-to-3d' }],
  ['fal-ai/trellis-2/retexture', { kind: 'trellis-2-retexture', operation: '3d-retexture' }],
  ['speridlabs/idol', { kind: 'idol', operation: 'image-to-3d' }],
  ['speridlabs/idol/max', { kind: 'idol-max', operation: 'image-to-3d' }],
]);

const SEED3D_EXTRA_VIEW_KEYS = [
  'back_image_url',
  'left_image_url',
  'right_image_url',
  'top_image_url',
  'bottom_image_url',
] as const;

/** The side each image after the front one shows. The image-to-3d guide gives the same order. */
const HUNYUAN_EXTRA_VIEWS = [
  'back',
  'left',
  'right',
  'top',
  'bottom',
  'left_front',
  'right_front',
] as const;

export function isFal3dEndpoint(endpoint: string): boolean {
  return FAL_3D_ENDPOINTS.has(endpoint);
}

export function fal3dFields(context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] {
  const endpoint = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const spec = FAL_3D_ENDPOINTS.get(endpoint);
  if (!spec) return [];
  const op = context.input.operation;
  switch (spec.kind) {
    case 'tripo-h35':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'seed',
        'count',
        'geometryQuality',
        'faceCount',
        'texture',
        'pbr',
        'textureResolution',
      ];
    case 'tripo-h31':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'seed',
        'count',
        'geometryQuality',
        'topology',
        'faceCount',
        'texture',
        'pbr',
        'textureResolution',
      ];
    case 'meshy-75':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'count',
        'geometryQuality',
        'topology',
        'faceCount',
        'texture',
        'pbr',
        'textureResolution',
        'pose',
      ];
    case 'meshy-7-retexture':
      return [
        'sourceMesh',
        'prompt',
        'references',
        'outputFormat',
        'count',
        'textureResolution',
        'pbr',
      ];
    case 'meshy-rigging':
    case 'hyper3d-rigging':
      return ['sourceMesh', 'outputFormat', 'count'];
    case 'seed3d-3':
      return [
        'references',
        'outputFormat',
        'count',
        'geometryQuality',
        'faceCount',
        'texture',
        'textureResolution',
      ];
    case 'seed3d-3-texture':
      return ['sourceMesh', 'references', 'outputFormat', 'count', 'textureResolution'];
    case 'hunyuan-36':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'count',
        'faceCount',
        'texture',
        'pbr',
        'textureResolution',
      ];
    case 'hunyuan-31-pro':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'seed',
        'count',
        'faceCount',
        'texture',
        'pbr',
      ];
    case 'hunyuan-31-rapid':
      return [
        ...(op === 'text-to-3d' ? (['prompt'] as const) : (['references'] as const)),
        'outputFormat',
        'count',
        'texture',
        'pbr',
      ];
    case 'rodin-25':
    case 'rodin-2':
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
    case 'rodin-25-fast':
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
      ];
    case 'trellis-2':
      return [
        'references',
        'resolution',
        'outputFormat',
        'seed',
        'count',
        'textureResolution',
        'faceCount',
      ];
    case 'trellis-2-retexture':
      return [
        'sourceMesh',
        'references',
        'resolution',
        'outputFormat',
        'seed',
        'count',
        'textureResolution',
      ];
    case 'idol':
      return ['references', 'outputFormat', 'seed', 'count'];
    case 'idol-max':
      return ['references', 'outputFormat', 'seed', 'count', 'pbr'];
  }
}

function mapRodinQualityMeshOption(
  topology: GenerationArguments['topology'],
  faceCount: number | undefined,
  fastCap = false,
): string {
  const isQuad = topology === 'quad';
  if (isQuad) {
    const target = faceCount ?? 18_000;
    if (target <= 4_000) return '4K Quad';
    if (target <= 8_000) return '8K Quad';
    if (fastCap || target <= 18_000) return '18K Quad';
    if (target <= 50_000) return '50K Quad';
    return '200K Quad';
  }
  const target = faceCount ?? (fastCap ? 20_000 : 150_000);
  if (target <= 2_000) return '2K Triangle';
  if (fastCap || target <= 20_000) return '20K Triangle';
  if (target <= 150_000) return '150K Triangle';
  if (target <= 500_000) return '500K Triangle';
  return '2M Triangle';
}

function validIntRange(value: number | undefined, min: number, max: number): boolean {
  return value === undefined || (Number.isInteger(value) && value >= min && value <= max);
}

export type Fal3dInputResult =
  { body: Record<string, unknown>; endpoint?: string } | { error: string } | null;

export function fal3dInput(context: Omit<AdapterContext, 'jobId'>): Fal3dInputResult {
  const endpoint = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const spec = FAL_3D_ENDPOINTS.get(endpoint);
  if (!spec) return null;

  const op = context.input.operation;
  const allowedOps = spec.operations ?? [spec.operation];
  if (!allowedOps.includes(op)) {
    return { error: 'The chosen fal 3D endpoint does not implement this operation.' };
  }
  if (context.input.previousJobId) {
    return { error: 'fal 3D endpoints do not support previousJobId continuation.' };
  }

  const issue = adapterInputIssue(context, fal3dFields(context));
  if (issue) return { error: issue };

  const args = context.input.input;
  if (args.count !== undefined && args.count !== 1) {
    return { error: 'fal 3D endpoints produce one glTF 2.0 binary (.glb) model per job.' };
  }
  if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
    return { error: 'fal 3D endpoints require glb outputFormat.' };
  }
  if (args.pbr === true && args.texture === false) {
    return { error: 'PBR materials require texture generation to remain enabled.' };
  }
  if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < -1)) {
    return { error: 'Seed must be an integer >= -1.' };
  }
  if (args.references?.length) {
    const refIssue = referenceTypeIssue(context.input, ['image']);
    if (refIssue) return { error: refIssue };
  }
  const imageRefs = referenceUrls(context.input, 'image');
  const meshUrl = assetReferenceUrl(args.sourceMesh);

  if (spec.kind === 'tripo-h35') {
    if (args.geometryQuality && !['standard', 'high'].includes(args.geometryQuality)) {
      return { error: 'fal Tripo H3.5 supports standard or high geometryQuality.' };
    }
    if (args.textureResolution && !['1024', '2048', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Tripo H3.5 supports 1024, 2048, or 8192 textureResolution.' };
    }
    const maxFaces = args.geometryQuality === 'high' ? 5_000_000 : 2_000_000;
    if (!validIntRange(args.faceCount, 1_000, maxFaces)) {
      return {
        error:
          args.geometryQuality === 'high'
            ? 'fal Tripo H3.5 detailed geometry supports faceCount between 1,000 and 5,000,000.'
            : 'fal Tripo H3.5 standard geometry supports faceCount between 1,000 and 2,000,000 (use geometryQuality "high" for up to 5,000,000).',
      };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      texture: textureEnabled,
      pbr: textureEnabled ? (args.pbr ?? true) : false,
      geometry_quality: args.geometryQuality === 'high' ? 'detailed' : 'standard',
      ...(textureEnabled
        ? {
            texture_quality:
              args.textureResolution === '8192'
                ? 'extreme'
                : args.textureResolution === '2048'
                  ? 'detailed'
                  : 'standard',
          }
        : {}),
      ...(args.faceCount !== undefined ? { face_limit: args.faceCount } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { model_seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) return { error: 'fal Tripo H3.5 text-to-3d requires a prompt.' };
      if (args.prompt.length > 1_024)
        return { error: 'fal Tripo H3.5 prompt exceeds 1,024 characters.' };
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (imageRefs.length < 1 || imageRefs.length > 4) {
      return { error: 'fal Tripo H3.5 image-to-3d requires 1–4 image references.' };
    }
    if (imageRefs.length >= 2) {
      return {
        endpoint: spec.multiviewEndpoint ?? endpoint,
        body: { image_urls: imageRefs, ...shared },
      };
    }
    return { body: { image_url: imageRefs[0], ...shared } };
  }

  if (spec.kind === 'tripo-h31') {
    if (args.topology === 'quad') {
      return {
        error:
          'fal Tripo H3.1 quad remeshing outputs FBX rather than glTF 2.0 binary (.glb); use triangle topology.',
      };
    }
    if (args.topology && args.topology !== 'triangle') {
      return { error: 'fal Tripo H3.1 supports triangle topology only for .glb output.' };
    }
    if (args.geometryQuality && !['standard', 'high'].includes(args.geometryQuality)) {
      return { error: 'fal Tripo H3.1 supports standard or high geometryQuality.' };
    }
    if (args.textureResolution && !['1024', '2048'].includes(args.textureResolution)) {
      return { error: 'fal Tripo H3.1 supports 1024 or 2048 textureResolution.' };
    }
    if (!validIntRange(args.faceCount, 1_000, 2_000_000)) {
      return { error: 'fal Tripo H3.1 supports faceCount between 1,000 and 2,000,000.' };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      quad: false,
      texture: textureEnabled,
      pbr: textureEnabled ? (args.pbr ?? true) : false,
      geometry_quality: args.geometryQuality === 'high' ? 'detailed' : 'standard',
      ...(textureEnabled
        ? { texture_quality: args.textureResolution === '2048' ? 'detailed' : 'standard' }
        : {}),
      ...(args.faceCount !== undefined ? { face_limit: args.faceCount } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { model_seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) return { error: 'fal Tripo H3.1 text-to-3d requires a prompt.' };
      if (args.prompt.length > 1_024)
        return { error: 'fal Tripo H3.1 prompt exceeds 1,024 characters.' };
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (imageRefs.length < 1 || imageRefs.length > 4) {
      return { error: 'fal Tripo H3.1 image-to-3d requires 1–4 image references.' };
    }
    if (imageRefs.length >= 2) {
      return {
        endpoint: spec.multiviewEndpoint ?? endpoint,
        body: { image_urls: imageRefs, ...shared },
      };
    }
    return { body: { image_url: imageRefs[0], ...shared } };
  }

  if (spec.kind === 'meshy-75') {
    if (args.geometryQuality && !['standard', 'high'].includes(args.geometryQuality)) {
      return { error: 'fal Meshy 7.5 supports standard or high geometryQuality.' };
    }
    if (args.topology && !['triangle', 'quad'].includes(args.topology)) {
      return { error: 'fal Meshy 7.5 supports triangle or quad topology.' };
    }
    if (!validIntRange(args.faceCount, 100, 300_000)) {
      return { error: 'fal Meshy 7.5 supports faceCount between 100 and 300,000.' };
    }
    if (args.textureResolution && !['2048', '4096', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Meshy 7.5 supports 2048, 4096, or 8192 textureResolution.' };
    }
    if (args.pose && !['default', 'a-pose', 't-pose'].includes(args.pose)) {
      return { error: 'fal Meshy 7.5 supports default, a-pose, or t-pose.' };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      target_formats: ['glb'],
      geometry_resolution: args.geometryQuality === 'high' ? '2k' : 'standard',
      ...(textureEnabled
        ? {
            texture_resolution:
              args.textureResolution === '8192'
                ? '8k'
                : args.textureResolution === '2048'
                  ? '2k'
                  : '4k',
            enable_pbr: args.pbr ?? false,
          }
        : { enable_pbr: false }),
      ...(args.topology ? { topology: args.topology } : {}),
      ...(args.faceCount !== undefined ? { target_polycount: args.faceCount } : {}),
      ...(args.pose && args.pose !== 'default' ? { pose_mode: args.pose } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) return { error: 'fal Meshy 7.5 text-to-3d requires a prompt.' };
      if (args.prompt.length > 1_024)
        return { error: 'fal Meshy 7.5 prompt exceeds 1,024 characters.' };
      return {
        body: {
          prompt: args.prompt,
          mode: textureEnabled ? 'full' : 'preview',
          ...shared,
        },
      };
    }
    if (imageRefs.length < 1 || imageRefs.length > 4) {
      return { error: 'fal Meshy 7.5 image-to-3d requires 1–4 image references.' };
    }
    if (imageRefs.length >= 2) {
      return {
        endpoint: spec.multiviewEndpoint ?? endpoint,
        body: { image_urls: imageRefs, should_texture: textureEnabled, ...shared },
      };
    }
    return {
      body: { image_url: imageRefs[0], should_texture: textureEnabled, ...shared },
    };
  }

  if (spec.kind === 'meshy-7-retexture') {
    if (!meshUrl) return { error: 'fal Meshy 7 Retexture requires sourceMesh (.glb).' };
    if (imageRefs.length > 1) {
      return { error: 'fal Meshy 7 Retexture accepts at most 1 reference image.' };
    }
    if (args.prompt && args.prompt.length > 1_024) {
      return { error: 'fal Meshy 7 Retexture prompt exceeds 1,024 characters.' };
    }
    if (!args.prompt?.trim() && imageRefs.length === 0) {
      return {
        error: 'fal Meshy 7 Retexture requires a text style prompt or 1 reference image.',
      };
    }
    if (args.textureResolution && !['2048', '4096', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Meshy 7 Retexture supports 2048, 4096, or 8192 textureResolution.' };
    }
    return {
      body: {
        model_url: meshUrl,
        ...(args.prompt?.trim() ? { text_style_prompt: args.prompt } : {}),
        ...(imageRefs[0] ? { image_style_url: imageRefs[0] } : {}),
        texture_resolution:
          args.textureResolution === '8192'
            ? '8k'
            : args.textureResolution === '2048'
              ? '2k'
              : '4k',
        enable_pbr: args.pbr ?? false,
      },
    };
  }

  if (spec.kind === 'meshy-rigging') {
    if (!meshUrl) return { error: 'fal Meshy Rigging requires sourceMesh (.glb).' };
    return { body: { model_url: meshUrl } };
  }

  if (spec.kind === 'hyper3d-rigging') {
    if (!meshUrl) return { error: 'fal Hyper3D Rigging requires sourceMesh (.glb).' };
    // Always request glb explicitly because upstream hyper3d/rigging defaults to fbx.
    return { body: { model_url: meshUrl, geometry_file_format: 'glb' } };
  }

  if (spec.kind === 'seed3d-3') {
    if (imageRefs.length < 1 || imageRefs.length > 6) {
      return { error: 'fal Seed3D 3.0 image-to-3d requires 1–6 image references.' };
    }
    if (
      args.geometryQuality &&
      !['draft', 'standard', 'high', 'ultra'].includes(args.geometryQuality)
    ) {
      return { error: 'fal Seed3D 3.0 supports draft, standard, high, or ultra geometryQuality.' };
    }
    if (!validIntRange(args.faceCount, 10_000, 2_500_000)) {
      return { error: 'fal Seed3D 3.0 supports faceCount between 10,000 and 2,500,000.' };
    }
    if (args.textureResolution && !['4096', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Seed3D 3.0 supports 4096 or 8192 textureResolution.' };
    }
    const geoMap = { draft: 'low', standard: 'medium', high: 'high', ultra: 'ultra' } as const;
    const views: Record<string, string> = {};
    for (let i = 1; i < imageRefs.length; i += 1) {
      views[SEED3D_EXTRA_VIEW_KEYS[i - 1]!] = imageRefs[i]!;
    }
    return {
      body: {
        image_url: imageRefs[0],
        ...views,
        geometry_quality: geoMap[args.geometryQuality ?? 'standard'],
        ...(args.faceCount !== undefined ? { face_count: args.faceCount } : {}),
        texture: args.texture ?? true,
        texture_resolution: args.textureResolution === '8192' ? '8k' : '4k',
        output_format: 'glb',
      },
    };
  }

  if (spec.kind === 'seed3d-3-texture') {
    if (!meshUrl) return { error: 'fal Seed3D 3.0 texture requires sourceMesh (.glb).' };
    if (imageRefs.length < 1 || imageRefs.length > 6) {
      return { error: 'fal Seed3D 3.0 texture requires 1–6 image references.' };
    }
    if (args.textureResolution && !['4096', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Seed3D 3.0 texture supports 4096 or 8192 textureResolution.' };
    }
    const views: Record<string, string> = {};
    for (let i = 1; i < imageRefs.length; i += 1) {
      views[SEED3D_EXTRA_VIEW_KEYS[i - 1]!] = imageRefs[i]!;
    }
    return {
      body: {
        mesh_url: meshUrl,
        image_url: imageRefs[0],
        ...views,
        texture_resolution: args.textureResolution === '8192' ? '8k' : '4k',
        output_format: 'glb',
      },
    };
  }

  if (spec.kind === 'hunyuan-36') {
    if (!validIntRange(args.faceCount, 1_000, 2_000_000)) {
      return { error: 'fal Hunyuan 3D 3.6 supports faceCount between 1,000 and 2,000,000.' };
    }
    if (args.textureResolution && !['2048', '4096', '8192'].includes(args.textureResolution)) {
      return { error: 'fal Hunyuan 3D 3.6 supports 2048, 4096, or 8192 textureResolution.' };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      generate_type: textureEnabled ? 'Normal' : 'Geometry',
      enable_pbr: textureEnabled ? (args.pbr ?? false) : false,
      ...(args.faceCount !== undefined ? { face_count: args.faceCount } : {}),
      ...(textureEnabled && args.textureResolution
        ? {
            texture_resolution:
              args.textureResolution === '8192'
                ? '8k'
                : args.textureResolution === '2048'
                  ? '2k'
                  : '4k',
          }
        : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim())
        return { error: 'fal Hunyuan 3D 3.6 text-to-3d requires a prompt.' };
      if (args.prompt.length > 1_024)
        return { error: 'fal Hunyuan 3D 3.6 prompt exceeds 1,024 characters.' };
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (imageRefs.length < 1 || imageRefs.length > 8) {
      return { error: 'fal Hunyuan 3D 3.6 image-to-3d requires 1–8 image references.' };
    }
    return {
      body: {
        image_url: imageRefs[0],
        ...(imageRefs.length > 1
          ? {
              view_images: imageRefs.slice(1).map((image_url, index) => ({
                view: HUNYUAN_EXTRA_VIEWS[index]!,
                image_url,
              })),
            }
          : {}),
        ...shared,
      },
    };
  }

  if (spec.kind === 'hunyuan-31-pro') {
    if (!validIntRange(args.faceCount, 40_000, 1_500_000)) {
      return { error: 'fal Hunyuan 3D 3.1 Pro supports faceCount between 40,000 and 1,500,000.' };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      generate_type: textureEnabled ? 'Normal' : 'Geometry',
      enable_pbr: textureEnabled ? (args.pbr ?? false) : false,
      ...(args.faceCount !== undefined ? { face_count: args.faceCount } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim())
        return { error: 'fal Hunyuan 3D 3.1 Pro text-to-3d requires a prompt.' };
      if (args.prompt.length > 1_024)
        return { error: 'fal Hunyuan 3D 3.1 Pro prompt exceeds 1,024 characters.' };
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (imageRefs.length < 1 || imageRefs.length > 8) {
      return { error: 'fal Hunyuan 3D 3.1 Pro image-to-3d requires 1–8 image references.' };
    }
    const views: Record<string, string> = {};
    for (let i = 1; i < imageRefs.length; i += 1) {
      views[`${HUNYUAN_EXTRA_VIEWS[i - 1]!}_image_url`] = imageRefs[i]!;
    }
    return { body: { input_image_url: imageRefs[0], ...views, ...shared } };
  }

  if (spec.kind === 'hunyuan-31-rapid') {
    // Live fal OpenAPI for fal-ai/hunyuan-3d/v3.1/rapid/{text,image}-to-3d only emits GLB when
    // enable_geometry: true (texture: false). Textured/PBR modes emit OBJ (model/obj), including
    // disguising an .obj inside image-to-3d's model_glb field. Fail closed before dispatch so
    // customers never pay for un-deliverable OBJ outputs.
    if (args.texture === true || args.pbr === true) {
      return {
        error:
          'fal Hunyuan 3D 3.1 Rapid only emits .glb in geometry-only mode (texture: false); textured and PBR modes return .obj files which OpenGen does not deliver. Set texture: false for rapid geometry-only .glb, or use tencent/hunyuan-3d-3.1-pro for textured .glb.',
      };
    }
    const shared: Record<string, unknown> = {
      enable_geometry: true,
      enable_pbr: false,
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim())
        return { error: 'fal Hunyuan 3D 3.1 Rapid text-to-3d requires a prompt.' };
      if (promptCharacterCount('tencent/hunyuan-3d-3.1-rapid', 'text-to-3d', args.prompt) > 200)
        return { error: 'fal Hunyuan 3D 3.1 Rapid prompt exceeds 200 characters.' };
      return { body: { prompt: args.prompt, ...shared } };
    }
    if (imageRefs.length !== 1) {
      return { error: 'fal Hunyuan 3D 3.1 Rapid image-to-3d requires exactly 1 image reference.' };
    }
    return { body: { input_image_url: imageRefs[0], ...shared } };
  }

  if (spec.kind === 'rodin-25' || spec.kind === 'rodin-25-fast' || spec.kind === 'rodin-2') {
    const isFast = spec.kind === 'rodin-25-fast';
    const allowedGeo = isFast ? ['draft', 'standard'] : ['draft', 'standard', 'high', 'ultra'];
    if (args.geometryQuality && !allowedGeo.includes(args.geometryQuality)) {
      return {
        error: isFast
          ? 'fal Rodin V2.5 Fast supports draft or standard geometryQuality.'
          : 'fal Rodin supports draft, standard, high, or ultra geometryQuality.',
      };
    }
    if (args.topology && !['triangle', 'quad'].includes(args.topology)) {
      return { error: 'fal Rodin supports triangle or quad topology.' };
    }
    const [minFaces, maxFaces] = isFast
      ? [2_000, 20_000]
      : spec.kind === 'rodin-2'
        ? [500, 1_000_000]
        : [2_000, 2_000_000];
    if (!validIntRange(args.faceCount, minFaces, maxFaces)) {
      return {
        error: `fal Rodin supports faceCount between ${minFaces.toLocaleString('en-US')} and ${maxFaces.toLocaleString('en-US')}.`,
      };
    }
    if (args.pose && !['default', 'a-pose', 't-pose'].includes(args.pose)) {
      return { error: 'fal Rodin supports default, a-pose, or t-pose.' };
    }
    if (args.prompt && args.prompt.length > 2_048) {
      return { error: 'fal Rodin prompt exceeds 2,048 characters.' };
    }
    if (op === 'text-to-3d' && !args.prompt?.trim()) {
      return { error: 'fal Rodin text-to-3d requires a prompt.' };
    }
    if (op === 'image-to-3d' && (imageRefs.length < 1 || imageRefs.length > 5)) {
      return { error: 'fal Rodin image-to-3d requires 1–5 image references.' };
    }

    const tierMap = {
      draft: isFast ? 'Gen-2.5-Minimum' : 'Gen-2.5-Low',
      standard: isFast ? 'Gen-2.5-Low' : 'Gen-2.5-Medium',
      high: 'Gen-2.5-High',
      ultra: 'Gen-2.5-High',
    } as const;

    const shared: Record<string, unknown> = {
      geometry_file_format: 'glb',
      material: args.pbr === false ? 'Shaded' : 'PBR',
      ...(spec.kind !== 'rodin-2' ? { tier: tierMap[args.geometryQuality ?? 'standard'] } : {}),
      ...(!isFast && args.geometryQuality === 'ultra' ? { addons: ['HighPack'] } : {}),
      ...(args.topology || args.faceCount !== undefined
        ? { quality_mesh_option: mapRodinQualityMeshOption(args.topology, args.faceCount, isFast) }
        : {}),
      ...(args.pose && args.pose !== 'default' ? { TAPose: true } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      return { body: { prompt: args.prompt, ...shared } };
    }
    const imageKey = spec.kind === 'rodin-2' ? 'input_image_urls' : 'image_urls';
    return {
      body: {
        [imageKey]: imageRefs,
        ...(args.prompt?.trim() ? { prompt: args.prompt } : {}),
        ...shared,
      },
    };
  }

  if (spec.kind === 'trellis-2') {
    if (imageRefs.length !== 1) {
      return { error: 'fal TRELLIS 2 image-to-3d requires exactly 1 image reference.' };
    }
    const res = args.resolution ?? '1024';
    if (!['512', '1024', '1536'].includes(res)) {
      return { error: 'fal TRELLIS 2 image-to-3d supports 512, 1024, or 1536 resolution.' };
    }
    if (args.textureResolution && !['1024', '2048', '4096'].includes(args.textureResolution)) {
      return { error: 'fal TRELLIS 2 supports 1024, 2048, or 4096 textureResolution.' };
    }
    if (!validIntRange(args.faceCount, 5_000, 2_000_000)) {
      return { error: 'fal TRELLIS 2 supports faceCount between 5,000 and 2,000,000.' };
    }
    return {
      body: {
        image_url: imageRefs[0],
        resolution: res,
        ...(args.textureResolution ? { texture_size: Number(args.textureResolution) } : {}),
        ...(args.faceCount !== undefined ? { decimation_target: args.faceCount } : {}),
        ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
      },
    };
  }

  if (spec.kind === 'trellis-2-retexture') {
    if (!meshUrl) return { error: 'fal TRELLIS 2 retexture requires sourceMesh (.glb).' };
    if (imageRefs.length !== 1) {
      return { error: 'fal TRELLIS 2 retexture requires exactly 1 reference image.' };
    }
    const res = args.resolution ?? '1024';
    if (!['512', '1024'].includes(res)) {
      return { error: 'fal TRELLIS 2 retexture supports 512 or 1024 resolution.' };
    }
    if (args.textureResolution && !['1024', '2048', '4096'].includes(args.textureResolution)) {
      return { error: 'fal TRELLIS 2 retexture supports 1024, 2048, or 4096 textureResolution.' };
    }
    return {
      body: {
        mesh_url: meshUrl,
        image_url: imageRefs[0],
        resolution: res,
        ...(args.textureResolution ? { texture_size: Number(args.textureResolution) } : {}),
        ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
      },
    };
  }

  if (spec.kind === 'idol') {
    if (imageRefs.length !== 1) {
      return { error: 'fal Sperid Labs Idol requires exactly 1 image reference.' };
    }
    return {
      body: {
        image_url: imageRefs[0],
        enable_splat_glb: true,
        ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
      },
    };
  }

  // idol-max
  if (imageRefs.length !== 1) {
    return { error: 'fal Sperid Labs Idol Max requires exactly 1 image reference.' };
  }
  return {
    body: {
      image_url: imageRefs[0],
      enable_pbr: args.pbr ?? false,
      ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
    },
  };
}

const ALLOWED_GLB_CONTENT_TYPES = new Set([
  'model/gltf-binary',
  'application/octet-stream',
  'binary/octet-stream',
]);
const NON_GLB_EXTENSION_PATTERN = /\.(obj|fbx|usdz|mtl|stl|gltf|zip|png|jpe?g|webp|txt)$/i;

function isGlbCompatibleDescriptor(url: string, contentType: unknown, fileName: unknown): boolean {
  if (typeof contentType === 'string' && contentType.trim()) {
    const normalizedType = contentType.split(';', 1)[0]!.trim().toLowerCase();
    if (normalizedType && !ALLOWED_GLB_CONTENT_TYPES.has(normalizedType)) {
      return false;
    }
  }
  if (typeof fileName === 'string' && fileName.trim()) {
    const trimmed = fileName.trim();
    if (NON_GLB_EXTENSION_PATTERN.test(trimmed)) {
      return false;
    }
  }
  try {
    const pathname = new URL(url).pathname;
    if (NON_GLB_EXTENSION_PATTERN.test(pathname)) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

function assetFromCandidate(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string' && isPublicHttpsAssetUrl(value)) {
    if (!isGlbCompatibleDescriptor(value, undefined, undefined)) return null;
    return { url: value, content_type: 'model/gltf-binary' };
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = providerObject(value);
    if (
      typeof obj.url === 'string' &&
      isPublicHttpsAssetUrl(obj.url) &&
      isGlbCompatibleDescriptor(obj.url, obj.content_type, obj.file_name)
    ) {
      return obj;
    }
  }
  return null;
}

/** True when a fal queue response payload contains any recognized glTF 2.0 binary (.glb) mesh output field. */
export function hasFal3dOutput(output: Record<string, unknown>): boolean {
  return extractFal3dAssets(output).length > 0;
}

/**
 * Extracts the primary glTF 2.0 binary (.glb) asset descriptor from a completed fal 3D payload.
 * Rejects non-GLB payloads (such as `.obj` / `model/obj` files returned inside `model_glb`) and
 * handles endpoint-specific schemas including:
 * - rigged endpoints (`rigged_character_glb` / `model_mesh`)
 * - Sperid Labs Idol (`model_splat_glb` / `game_glb`)
 * - Hunyuan 3D v3.1 Rapid (`model_urls.glb` preferred over `model_glb`, which may hold an `.obj`).
 */
export function extractFal3dAssets(
  output: Record<string, unknown>,
  upstreamEndpoint?: string,
): Record<string, unknown>[] {
  const modelUrls = providerObject(output.model_urls);
  const spec = upstreamEndpoint ? FAL_3D_ENDPOINTS.get(upstreamEndpoint) : undefined;
  const candidates: unknown[] =
    spec?.kind === 'meshy-rigging' || spec?.kind === 'hyper3d-rigging'
      ? [
          output.rigged_character_glb,
          output.model_mesh,
          output.model_glb,
          modelUrls.glb,
          output.glb,
        ]
      : spec?.kind === 'idol-max'
        ? [output.game_glb, output.model_glb, output.model_mesh, modelUrls.glb, output.glb]
        : spec?.kind === 'idol'
          ? [output.model_splat_glb, output.model_glb, output.model_mesh, modelUrls.glb, output.glb]
          : spec?.kind === 'hunyuan-31-rapid'
            ? [modelUrls.glb, output.model_glb, output.model_mesh, output.glb]
            : [
                output.model_glb,
                output.model_mesh,
                modelUrls.glb,
                output.glb,
                output.rigged_character_glb,
                output.game_glb,
                output.model_splat_glb,
              ];

  for (const candidate of candidates) {
    const resolved = assetFromCandidate(candidate);
    if (resolved) return [resolved];
  }
  return [];
}
