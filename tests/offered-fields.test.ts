import { expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  generationOperations,
  GenerationValidationError,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  type GenerationArguments,
  type GenerationDefinition,
} from '@media-router/contracts/generation';
import type { Operation } from '@media-router/contracts';
import { liveRoutes, refusals } from './helpers/route-refusals';

type Field = keyof GenerationArguments;
const asset = { url: 'https://example.com/file' };
const meshAsset = { url: 'https://example.com/mesh.glb' };
const reference = (type: 'image' | 'video' | 'audio' | 'document' | 'mesh') => ({
  type,
  asset: type === 'mesh' ? meshAsset : asset,
});
const draftJobId = '6d0ab1c0-5b8f-4c55-9d43-0c1f4be0a001';

/** Small requests to add a field to. They differ in the media that the operation starts from. */
function starts({ operation, ...definition }: GenerationDefinition): GenerationArguments[] {
  const prompt = operation === 'text-to-dialogue' ? 'George: Hello.\nBella: Hi.' : 'A calm sea.';
  const requests = (): GenerationArguments[] => {
    switch (operation) {
      case 'image-to-video':
        return [{ prompt, firstFrame: asset }, { prompt }];
      case 'reference-to-video':
        return [{ prompt, references: [reference('image')] }, { prompt }];
      case 'video-edit':
      case 'video-extend':
      case 'video-dubbing':
        return [{ prompt, sourceVideo: asset }];
      case 'video-translation':
        return [{ sourceVideo: asset, targetLanguage: 'en' }];
      case 'image-edit':
      case 'image-to-audio':
        return [{ prompt, references: [reference('image')] }];
      case 'image-upscale':
      case 'background-remove':
        return [{ references: [reference('image')] }];
      case 'voice-cloning':
        return [{ prompt, references: [reference('audio')] }];
      case 'audio-separation':
        return [{ references: [reference('audio')] }];
      case 'voice-design':
        return [{ prompt, systemPrompt: 'A warm voice.' }];
      case 'image-to-3d':
        return [{ references: [reference('image')] }];
      case '3d-retexture':
        return [
          { sourceMesh: meshAsset, references: [reference('image')] },
          { sourceMesh: meshAsset, prompt },
        ];
      case '3d-rig':
        return [{ sourceMesh: meshAsset }];
      case 'code-to-video':
        return [definition.promptRequired ? { prompt } : { script: 'import bpy' }];
      case 'world-session':
        return [
          { prompt, maxDurationSeconds: 60 },
          { firstFrame: asset, maxDurationSeconds: 60 },
        ];
      default:
        return [{ prompt }];
    }
  };
  return definition.modelSpecificArguments.includes('draftJobId')
    ? [...requests(), { draftJobId }]
    : requests();
}

/** The same request at other shapes, sizes and lengths, because a supplier may take only some. */
function settings({ capabilities }: GenerationDefinition): GenerationArguments[] {
  const { aspectRatios, resolutions, duration } = capabilities;
  const lengths = duration ? [8, duration.minimum, duration.maximum] : [];
  return [{}, ...lengths.map((duration) => ({ duration }))].flatMap((length) =>
    [{}, ...resolutions.map((resolution) => ({ resolution }))].flatMap((resolution) =>
      [{}, ...aspectRatios.map((aspectRatio) => ({ aspectRatio }))].map((aspectRatio) => ({
        ...length,
        ...resolution,
        ...aspectRatio,
      })),
    ),
  );
}

const element = { id: 'hero', images: [asset, asset] };
/** What to send for a field without a list of values, with what it needs beside it. */
const samples: Partial<Record<Field, GenerationArguments[]>> = {
  prompt: [{ prompt: 'A calm sea.' }, { prompt: 'George: Hello.\nBella: Hi.' }],
  negativePrompt: [{ negativePrompt: 'blur' }],
  script: [{ script: 'import bpy' }],
  systemPrompt: [{ systemPrompt: 'Speak slowly.' }],
  firstFrame: [{ firstFrame: asset }],
  lastFrame: [{ firstFrame: asset, lastFrame: asset }, { lastFrame: asset }],
  sourceVideo: [{ sourceVideo: asset }],
  mask: [{ mask: asset }],
  targetAudio: [{ targetAudio: asset }],
  duration: [{ duration: 5 }, { duration: 10 }],
  size: [{ size: { width: 1024, height: 1024 } }, { size: { width: 2048, height: 2048 } }],
  outputCompression: [{ outputCompression: 80, outputFormat: 'jpeg' }],
  seed: [{ seed: 7 }],
  draft: [{ draft: true, resolution: '480p' }],
  draftJobId: [{ draftJobId }],
  promptExpansion: [{ promptExpansion: true }],
  layers: [{ layers: 3 }],
  strength: [{ strength: 0.5 }],
  keyframes: [
    { keyframes: [{ image: asset }] },
    { keyframes: [{ image: asset, at: 1 }] },
    { keyframes: [{ image: asset, at: 'start' }] },
  ],
  shots: [{ shots: [{ prompt: 'A wave.', duration: 5 }] }],
  elements: [
    { prompt: '@hero walks.', elements: [element] },
    { prompt: '@Element1 walks.', elements: [element] },
  ],
  scale: [{ scale: 2 }],
  voice: ['alloy', 'George', 'longanyang', 'Cherry', 'Serena'].map((voice) => ({ voice })),
  speed: [{ speed: 1.1 }],
  watermark: [{ watermark: true }],
  grounding: [{ grounding: true }],
  promptExtend: [{ promptExtend: true }],
  thinking: [{ thinking: true }, { thinking: true, promptExtend: true }],
  sourceMesh: [{ sourceMesh: meshAsset }],
  faceCount: [{ faceCount: 20_000 }, { faceCount: 100_000 }, { faceCount: 500_000 }],
  texture: [{ texture: true }, { texture: false, pbr: false }],
  pbr: [{ pbr: true }, { pbr: false }],
  symmetry: [{ symmetry: 'auto' }, { symmetry: 'on' }, { symmetry: 'off' }],
  pose: [{ pose: 'a-pose' }, { pose: 't-pose' }, { pose: 'default' }],
  topology: [{ topology: 'triangle' }, { topology: 'quad' }],
  geometryQuality: [
    { geometryQuality: 'draft' },
    { geometryQuality: 'standard' },
    { geometryQuality: 'high' },
    { geometryQuality: 'ultra' },
  ],
  textureResolution: [
    { textureResolution: '1024' },
    { textureResolution: '2048' },
    { textureResolution: '4096' },
  ],
  maxDurationSeconds: [{ maxDurationSeconds: 60 }],
  worldPreset: [{ worldPreset: 'default' }],
};

/** What a field offers. A route has to take each entry, in one of the ways that the entry lists. */
function offers(field: Field, definition: GenerationDefinition): [string, GenerationArguments[]][] {
  const { modelId, operation, capabilities } = definition;
  if (field === 'references')
    return capabilities.references.types.map((type) => [
      `references ${type}`,
      [{ references: [reference(type)] }],
    ]);
  if (field === 'aspectRatio')
    return capabilities.aspectRatios.map((aspectRatio) => [
      `aspectRatio ${aspectRatio}`,
      [{ aspectRatio }],
    ]);
  const schema = getGenerationSchema(modelId, operation)!.properties as Record<
    string,
    { enum?: string[]; const?: unknown; maximum?: number }
  >;
  // The definition lists it, but no request may send it.
  if (!schema[field]) return [[field, []]];
  if (field === 'count') {
    const count = schema.count!.maximum!;
    return [[`count ${count}`, [{ count }]]];
  }
  if (field === 'audio')
    return (schema.audio!.const === undefined ? [true, false] : [true]).map((audio) => [
      `audio ${audio}`,
      [{ audio }],
    ]);
  const values =
    schema[field].enum ??
    (field === 'resolution' ? capabilities.resolutions : undefined) ??
    (field === 'quality' ? capabilities.quality : undefined);
  if (!values) {
    if (!samples[field]) throw new Error(`Say in samples what to send for ${field}.`);
    return [[field, samples[field]]];
  }
  // Every supplier that makes only JPEG accepts JPEG. That is no choice of format.
  const chosen = values.length > 1 ? values.filter((value) => value !== 'jpeg') : values;
  return [[field, chosen.map((value) => ({ [field]: value }))]];
}

/** Undefined if a route takes the field, otherwise the first reason against it. */
function objection(definition: GenerationDefinition, sent: GenerationArguments[]) {
  const { modelId, operation } = definition;
  let first: string | undefined;
  for (const setting of settings(definition))
    for (const start of starts(definition))
      for (const field of sent) {
        const input = { ...start, ...setting, ...field };
        const together = [...(start.references ?? []), ...(field.references ?? [])];
        for (const request of field.references
          ? [input, { ...input, references: together }]
          : [input])
          try {
            const found = refusals({ modelId, operation, input: request });
            if (found.includes(null)) return undefined;
            first ??= found.join(' | ');
          } catch (error) {
            if (!(error instanceof GenerationValidationError)) throw error;
            first ??= error.message;
          }
      }
  return first ?? 'The schema does not have it.';
}

const pairs = catalog.models.flatMap(({ id }) =>
  generationOperations
    .filter((operation: Operation) => liveRoutes(id, operation).length)
    .map((operation) => getGenerationDefinition(id, operation)!),
);

it('offers only what a route takes', () => {
  expect(pairs.length).toBeGreaterThan(150);
  const dead = pairs.flatMap((definition) =>
    [...definition.commonArguments, ...definition.modelSpecificArguments].flatMap((field) =>
      offers(field, definition).flatMap(([name, sent]) => {
        const reason = objection(definition, sent);
        return reason ? [`${definition.modelId} ${definition.operation} ${name}: ${reason}`] : [];
      }),
    ),
  );
  expect(dead).toEqual([]);
}, 60_000);

it.each<[string, Operation, GenerationArguments]>([
  ['kling/kling-4.0', 'text-to-video', { count: 1, audio: true }],
  ['xai/grok-imagine-video', 'video-edit', { audio: true, references: [] }],
  ['xai/grok-imagine-video-1.5', 'image-to-video', { references: [] }],
  ['pika/h3-flex', 'image-to-video', { references: [], promptExpansion: false }],
  ['pika/h3-flex', 'text-to-video', { promptExpansion: 'disabled' }],
  ['pika/h3-flex', 'reference-to-video', { promptExpansion: 'none' }],
  ['bytedance/seedream-4.0', 'text-to-image', { outputFormat: 'jpeg' }],
  ['bytedance/seedream-4.5', 'image-edit', { outputFormat: 'jpeg' }],
  ['google/nano-banana-2-lite', 'image-edit', { outputFormat: 'jpeg' }],
  ['qwen/image-2.1-turbo', 'text-to-image', { negativePrompt: '' }],
  ['alibaba/qwen-image-2.1-pro', 'image-edit', { negativePrompt: '' }],
  // The examples of Alibaba Cloud send one space.
  ['alibaba/qwen-image-2.1-pro', 'text-to-image', { negativePrompt: ' ' }],
  ['tencent/hunyuan-3d-3.1-rapid', 'text-to-3d', { texture: false, pbr: false }],
  ['tencent/hunyuan-3d-3.1-rapid', 'image-to-3d', { texture: false, pbr: false }],
])('still takes %s %s with %j, which changes nothing', (modelId, operation, input) => {
  const definition = getGenerationDefinition(modelId, operation)!;
  // A model whose only route has closed takes nothing any more.
  if (liveRoutes(modelId, operation).length) expect(objection(definition, [input])).toBeUndefined();
});

it.each<[string, Operation, GenerationArguments, string]>([
  ['pika/h3-flex', 'text-to-video', { promptExpansion: true }, 'promptExpansion'],
  ['bytedance/seedream-4.5', 'text-to-image', { outputFormat: 'png' }, 'outputFormat'],
  ['qwen/image-2.1-turbo', 'text-to-image', { negativePrompt: 'blur' }, 'negativePrompt'],
  ['google/nano-banana-2', 'text-to-image', { size: { width: 1024, height: 1024 } }, 'size'],
  [
    'xai/grok-imagine-video-1.5',
    'image-to-video',
    { firstFrame: asset, keyframes: [{ image: asset, at: 1 }] },
    'keyframes',
  ],
  ['tencent/hunyuan-3d-3.1-rapid', 'text-to-3d', { texture: true }, 'texture'],
  ['tencent/hunyuan-3d-3.1-rapid', 'text-to-3d', { pbr: true }, 'pbr'],
])('refuses %s %s with %j before it looks for a route', (modelId, operation, input, field) => {
  expect(() =>
    parseGenerationRequest({ modelId, operation, input: { prompt: 'A calm sea.', ...input } }),
  ).toThrow(`${field} is not a supported argument for this exact model.`);
});
