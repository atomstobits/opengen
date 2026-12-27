import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  referenceTypeIssue,
  referenceUrls,
  type AdapterContext,
} from './adapters.js';

const RUNWAY_3D_MODELS = new Set(['trellis_2', 'tripo3d_h3_1', 'hunyuan_3d_3_1_pro']);
const TRIPO_VIEW_TYPES = ['front', 'left', 'back', 'right'] as const;
// The order in which fal names the views of the same model, so a job means the same on both.
const HUNYUAN_VIEW_TYPES = [
  'front',
  'back',
  'left',
  'right',
  'top',
  'bottom',
  'left_front',
  'right_front',
] as const;

export function isRunway3dModel(upstreamModelId: string): boolean {
  return RUNWAY_3D_MODELS.has(upstreamModelId);
}

export function runway3dFields(
  context: Omit<AdapterContext, 'jobId'>,
): (keyof GenerationArguments)[] {
  const model = context.route.upstreamModelId;
  const op = context.input.operation;
  if (model === 'trellis_2') {
    return ['references', 'resolution', 'outputFormat', 'count', 'textureResolution', 'faceCount'];
  }
  if (model === 'tripo3d_h3_1') {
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
  }
  if (model === 'hunyuan_3d_3_1_pro') {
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
  return [];
}

export type Runway3dInputResult =
  | { endpoint: 'text_to_mesh' | 'image_to_mesh'; body: Record<string, unknown> }
  | { error: string }
  | null;

export function runway3dInput(context: Omit<AdapterContext, 'jobId'>): Runway3dInputResult {
  const { input, route, deployment } = context;
  const model = route.upstreamModelId;
  if (!isRunway3dModel(model)) return null;
  if (deployment.providerId !== 'runway') return { error: 'Unsupported Runway deployment.' };
  if (input.previousJobId) {
    return { error: 'Runway 3D mesh routes do not support previousJobId continuation.' };
  }

  const issue = adapterInputIssue(context, runway3dFields(context));
  if (issue) return { error: issue };

  const args = input.input;
  const op = input.operation;
  if (args.count !== undefined && args.count !== 1) {
    return { error: 'Runway 3D mesh routes return one glTF 2.0 binary (.glb) model per job.' };
  }
  if (args.outputFormat !== undefined && args.outputFormat !== 'glb') {
    return { error: 'Runway 3D mesh routes output glTF 2.0 binary (.glb).' };
  }
  if (args.pbr === true && args.texture === false) {
    return { error: 'PBR materials require texture generation to remain enabled.' };
  }
  if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < -1)) {
    return { error: 'Seed must be an integer >= -1.' };
  }
  if (args.references?.length) {
    const refIssue = referenceTypeIssue(input, ['image']);
    if (refIssue) return { error: refIssue };
  }
  const imageRefs = referenceUrls(input, 'image');

  if (model === 'trellis_2') {
    if (op !== 'image-to-3d') {
      return { error: 'Runway trellis_2 supports image-to-3d only.' };
    }
    if (imageRefs.length !== 1) {
      return { error: 'Runway trellis_2 requires exactly 1 reference image.' };
    }
    const res = args.resolution ?? '1024';
    if (!['512', '1024', '1536'].includes(res)) {
      return { error: 'Runway trellis_2 supports 512, 1024, or 1536 resolution.' };
    }
    if (args.textureResolution && !['1024', '2048', '4096'].includes(args.textureResolution)) {
      return { error: 'Runway trellis_2 supports 1024, 2048, or 4096 textureResolution.' };
    }
    if (
      args.faceCount !== undefined &&
      (!Number.isInteger(args.faceCount) || args.faceCount < 5_000 || args.faceCount > 2_000_000)
    ) {
      return { error: 'Runway trellis_2 supports faceCount between 5,000 and 2,000,000.' };
    }
    return {
      endpoint: 'image_to_mesh',
      body: {
        model: 'trellis_2',
        imageUri: imageRefs[0]!,
        resolution: Number(res),
        ...(args.textureResolution ? { textureSize: Number(args.textureResolution) } : {}),
        ...(args.faceCount !== undefined ? { decimationTarget: args.faceCount } : {}),
      },
    };
  }

  if (model === 'tripo3d_h3_1') {
    if (op !== 'text-to-3d' && op !== 'image-to-3d') {
      return { error: 'Runway tripo3d_h3_1 supports text-to-3d and image-to-3d only.' };
    }
    if (args.topology === 'quad') {
      return {
        error: 'Runway tripo3d_h3_1 does not support quad topology; use triangle topology.',
      };
    }
    if (args.topology && args.topology !== 'triangle') {
      return { error: 'Runway tripo3d_h3_1 supports triangle topology only.' };
    }
    if (args.geometryQuality && !['standard', 'high'].includes(args.geometryQuality)) {
      return { error: 'Runway tripo3d_h3_1 supports standard or high geometryQuality.' };
    }
    if (args.textureResolution && !['1024', '2048'].includes(args.textureResolution)) {
      return { error: 'Runway tripo3d_h3_1 supports 1024 or 2048 textureResolution.' };
    }
    const maxFaces = args.geometryQuality === 'high' ? 2_000_000 : 1_500_000;
    if (
      args.faceCount !== undefined &&
      (!Number.isInteger(args.faceCount) || args.faceCount < 1_000 || args.faceCount > maxFaces)
    ) {
      return {
        error:
          args.geometryQuality === 'high'
            ? 'Runway tripo3d_h3_1 detailed geometry supports faceCount between 1,000 and 2,000,000.'
            : 'Runway tripo3d_h3_1 standard geometry supports faceCount between 1,000 and 1,500,000 (use geometryQuality "high" for up to 2,000,000).',
      };
    }
    const textureEnabled = args.texture !== false;
    const shared: Record<string, unknown> = {
      model: 'tripo3d_h3_1',
      texture: textureEnabled,
      pbr: textureEnabled ? (args.pbr ?? true) : false,
      geometryQuality: args.geometryQuality === 'high' ? 'detailed' : 'standard',
      ...(textureEnabled
        ? { textureQuality: args.textureResolution === '2048' ? 'detailed' : 'standard' }
        : {}),
      ...(args.faceCount !== undefined ? { faceLimit: args.faceCount } : {}),
      ...(args.seed !== undefined && args.seed >= 0 ? { modelSeed: args.seed } : {}),
    };
    if (op === 'text-to-3d') {
      if (!args.prompt?.trim()) {
        return { error: 'Runway tripo3d_h3_1 text-to-3d requires a prompt.' };
      }
      if (args.prompt.length > 1_024) {
        return { error: 'Runway tripo3d_h3_1 prompt exceeds 1,024 characters.' };
      }
      return { endpoint: 'text_to_mesh', body: { ...shared, promptText: args.prompt } };
    }
    if (imageRefs.length < 1 || imageRefs.length > 4) {
      return { error: 'Runway tripo3d_h3_1 image-to-3d requires 1–4 image references.' };
    }
    return {
      endpoint: 'image_to_mesh',
      body: {
        ...shared,
        referenceImages: imageRefs.map((uri, index) => ({
          uri,
          type: TRIPO_VIEW_TYPES[index]!,
        })),
      },
    };
  }

  // hunyuan_3d_3_1_pro
  if (op !== 'text-to-3d' && op !== 'image-to-3d') {
    return { error: 'Runway hunyuan_3d_3_1_pro supports text-to-3d and image-to-3d only.' };
  }
  if (
    args.faceCount !== undefined &&
    (!Number.isInteger(args.faceCount) || args.faceCount < 40_000 || args.faceCount > 1_500_000)
  ) {
    return { error: 'Runway hunyuan_3d_3_1_pro supports faceCount between 40,000 and 1,500,000.' };
  }
  const textureEnabled = args.texture !== false;
  const shared: Record<string, unknown> = {
    model: 'hunyuan_3d_3_1_pro',
    generateType: textureEnabled ? 'Normal' : 'Geometry',
    enablePbr: textureEnabled ? (args.pbr ?? false) : false,
    ...(args.faceCount !== undefined ? { faceCount: args.faceCount } : {}),
    ...(args.seed !== undefined && args.seed >= 0 ? { seed: args.seed } : {}),
  };
  if (op === 'text-to-3d') {
    if (!args.prompt?.trim()) {
      return { error: 'Runway hunyuan_3d_3_1_pro text-to-3d requires a prompt.' };
    }
    if (args.prompt.length > 1_024) {
      return { error: 'Runway hunyuan_3d_3_1_pro prompt exceeds 1,024 characters.' };
    }
    return { endpoint: 'text_to_mesh', body: { ...shared, promptText: args.prompt } };
  }
  if (imageRefs.length < 1 || imageRefs.length > 8) {
    return { error: 'Runway hunyuan_3d_3_1_pro image-to-3d requires 1–8 image references.' };
  }
  return {
    endpoint: 'image_to_mesh',
    body: {
      ...shared,
      referenceImages: imageRefs.map((uri, index) => ({ uri, type: HUNYUAN_VIEW_TYPES[index]! })),
    },
  };
}
