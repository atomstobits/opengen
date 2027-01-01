import {
  isAudioTask,
  audioTasksFor,
  taskCapabilities,
  audioTaskSources,
  translationLanguages,
  parseDialogue,
  seedAudioId,
} from './audio';
import { CODE_VIDEO_MAX_SCRIPT_CHARS } from './code-video-options';
import { z } from './zod-browser';
import type { Operation, Route } from './index';
import {
  generationWebhookEvents,
  type GenerationArguments,
  type GenerationCapabilities,
  type GenerationRequest,
  type GenerationDefinition,
  type GenerationIssue,
} from './generation-types';
import {
  modelDefinitions,
  nativeH3Definition,
  nativeH3MaxDefinition,
  type ModelDefinition,
} from './generation-models';
import { canonicalModelId } from './model-identity';
import { routeDurationsForOperation, routeResolutionsForOperation } from './route-features';
import { collectGenerationAssets } from './generation-assets';
import { routeInputRuleIssues } from './route-input-rules';
export * from './generation-assets';
export { generationWebhookEvents, defaultGenerationWebhookEvents } from './generation-types';
export type * from './generation-types';
export { routeInputRuleIssues, routeInputRules, supplierNames } from './route-input-rules';

const ids = z.array(z.string().min(1).max(160)).min(1).max(100);
export const routingSchema = z
  .object({
    modelIds: ids.optional(),
    modelProviderExceptions: z
      .array(z.object({ modelId: z.string().min(1).max(160), providerIds: ids }).strict())
      .max(100)
      .optional(),
    authorOnly: z.boolean().optional(),
    providerIds: ids.optional(),
    deploymentIds: ids.optional(),
    endpointRegions: ids.optional(),
    processingRegions: ids.optional(),
    processingScopes: z
      .array(z.enum(['regional', 'mainland-china', 'international', 'global', 'undisclosed']))
      .max(5)
      .optional(),
    fidelity: z.enum(['any', 'native']).optional(),
    preference: z.enum(['cost', 'speed', 'reliability']).optional(),
    fallback: z.boolean().optional(),
  })
  .strict();
export const assetRefSchema = z.union(
  [
    z.object({ assetKey: z.string().min(1).max(300) }).strict(),
    z
      .object({
        url: z
          .url({
            abort: true,
            error: 'Assets require a valid HTTPS URL without embedded credentials.',
          })
          .refine((value) => {
            try {
              const url = new URL(value);
              return url.protocol === 'https:' && !url.username && !url.password;
            } catch {
              return false;
            }
          }, 'Assets require a valid HTTPS URL without embedded credentials.'),
      })
      .strict(),
  ],
  { error: 'Assets require a valid HTTPS URL (without credentials) or a workspace input key.' },
);
const element = z.union([
  z
    .object({
      id: z.string().min(1).max(100),
      description: z.string().max(2000).optional(),
      images: z.array(assetRefSchema).min(1).max(10),
      voice: assetRefSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: z.string().min(1).max(100),
      description: z.string().max(2000).optional(),
      video: assetRefSchema,
      voice: assetRefSchema.optional(),
    })
    .strict(),
]);
const watermarkDescription =
  'OpenGen disables optional provider watermarks by default. Set true only on a route that supports watermarking. Mandatory provider labels may still appear.';

export const generationArgumentSchema = z
  .object({
    prompt: z.string().max(100_000).optional(),
    script: z.string().max(CODE_VIDEO_MAX_SCRIPT_CHARS).optional(),
    negativePrompt: z.string().max(20_000).optional(),
    firstFrame: assetRefSchema.optional(),
    lastFrame: assetRefSchema.optional(),
    sourceVideo: assetRefSchema.optional(),
    sourceMesh: assetRefSchema.optional(),
    mask: assetRefSchema.optional(),
    references: z
      .array(
        z
          .object({
            type: z.enum(['image', 'video', 'audio', 'document', 'mesh']),
            asset: assetRefSchema,
          })
          .strict(),
      )
      .max(70)
      .optional(),
    duration: z.union([z.number().positive().max(300), z.literal('auto')]).optional(),
    resolution: z.string().min(1).max(30).optional(),
    size: z
      .object({
        width: z.number().int().positive().max(16384),
        height: z.number().int().positive().max(16384),
      })
      .strict()
      .optional(),
    aspectRatio: z
      .string()
      .regex(/^(source|auto|\d+(\.\d+)?:\d+(\.\d+)?)$/)
      .optional(),
    count: z.number().int().min(1).max(15).optional(),
    quality: z.string().min(1).max(30).optional(),
    outputFormat: z.enum(['png', 'jpeg', 'webp', 'mp4', 'mp3', 'wav', 'glb']).optional(),
    outputCompression: z.number().int().min(0).max(100).optional(),
    background: z.enum(['auto', 'opaque', 'transparent']).optional(),
    complexity: z.enum(['low', 'medium', 'high']).optional(),
    seed: z.number().int().min(-1).max(Number.MAX_SAFE_INTEGER).optional(),
    audio: z.boolean().optional(),
    draft: z.boolean().optional(),
    draftJobId: z.uuid().optional(),
    codec: z.enum(['auto', 'H264', 'H265']).optional(),
    bitrateMode: z.enum(['standard', 'high']).optional(),
    promptExpansion: z
      .union([z.boolean(), z.enum(['disabled', 'none', 'balanced', 'quality', 'standard', 'fast'])])
      .optional(),
    thinkingLevel: z.enum(['minimal', 'medium', 'high']).optional(),
    systemPrompt: z.string().max(50_000).optional(),
    grounding: z.boolean().optional(),
    targetLanguage: z.enum(translationLanguages).optional(),
    targetAudio: assetRefSchema.optional(),
    layers: z.number().int().min(1).max(100).optional(),
    strength: z.number().min(0).max(1).optional(),
    keyframes: z
      .array(
        z
          .object({
            image: assetRefSchema,
            at: z.union([z.number().nonnegative(), z.enum(['start', 'end'])]).optional(),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    shots: z
      .array(
        z
          .object({
            prompt: z.string().min(1).max(20_000),
            duration: z.number().positive().max(300),
          })
          .strict(),
      )
      .min(1)
      .max(20)
      .optional(),
    elements: z.array(element).max(15).optional(),
    watermark: z.boolean().optional().describe(watermarkDescription),
    promptExtend: z.boolean().optional(),
    thinking: z.boolean().optional(),
    scale: z.number().min(1).max(8).optional(),
    voice: z.string().min(1).max(120).optional(),
    speed: z.number().min(0.25).max(4).optional(),
    geometryQuality: z.enum(['draft', 'standard', 'high', 'ultra']).optional(),
    topology: z.enum(['triangle', 'quad']).optional(),
    faceCount: z.number().int().min(100).max(5_000_000).optional(),
    texture: z.boolean().optional(),
    pbr: z.boolean().optional(),
    textureResolution: z.enum(['512', '1024', '2048', '4096', '8192']).optional(),
    symmetry: z.enum(['off', 'auto', 'on']).optional(),
    pose: z.enum(['default', 'a-pose', 't-pose']).optional(),
    maxDurationSeconds: z.number().int().min(1).max(3600).optional(),
    worldPreset: z.string().min(1).max(100).optional(),
  })
  .strict();
const reuseKeys = z.array(z.string().min(1).max(300)).max(100);
export const reverseVideoSchema = z
  .object({
    project: z
      .string()
      .min(1)
      .max(80)
      .regex(/^\S(?:.*\S)?$/),
    reuseVisuals: reuseKeys
      .optional()
      .describe(
        'Only owned asset keys the user explicitly asked to reuse visually. Otherwise regenerate.',
      ),
    reuseAudio: reuseKeys
      .optional()
      .describe(
        'Only owned asset keys the user explicitly asked to reuse as audio. Otherwise regenerate.',
      ),
  })
  .strict();

const envelopeSchema = z
  .object({
    modelId: z.string().min(1).max(160),
    operation: z.enum([
      'text-to-image',
      'image-edit',
      'image-upscale',
      'background-remove',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'code-to-video',
      'text-to-audio',
      'text-to-speech',
      'voice-cloning',
      'voice-design',
      'image-to-audio',
      'video-dubbing',
      'video-translation',
      'audio-separation',
      'text-to-dialogue',
      'text-to-3d',
      'image-to-3d',
      '3d-retexture',
      '3d-rig',
      'world-session',
    ]),
    reverseVideo: reverseVideoSchema.optional(),
    metadata: z
      .object({
        project: z.string().min(1).max(80).optional(),
        tags: z
          .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/), z.string().min(1).max(160))
          .refine((tags) => Object.keys(tags).length <= 16)
          .optional(),
      })
      .strict()
      .optional(),
    input: generationArgumentSchema,
    billing: z.enum(['managed', 'byok']).optional(),
    feeAcceptance: z
      .object({
        policyId: z.string().min(1).max(200),
        policyVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      })
      .strict()
      .optional(),
    routing: routingSchema.optional(),
    routeId: z.string().min(1).max(200).optional(),
    maxCostMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    previousJobId: z.uuid().optional(),
    queueStartDeadlineAt: z.iso.datetime().optional(),
    webhookUrl: z
      .url({
        abort: true,
        error:
          'webhookUrl requires a valid public HTTPS URL on port 443 without credentials or fragments.',
      })
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.protocol === 'https:' &&
            !url.username &&
            !url.password &&
            !url.hash &&
            (!url.port || url.port === '443')
          );
        } catch {
          return false;
        }
      }, 'webhookUrl requires a valid public HTTPS URL on port 443 without credentials or fragments.')
      .optional(),
    webhookEvents: z
      .array(z.enum(generationWebhookEvents))
      .min(1)
      .max(generationWebhookEvents.length)
      .optional(),
  })
  .strict();

export const generationOperations = envelopeSchema.shape.operation.options;
export const threeDOperations = ['text-to-3d', 'image-to-3d', '3d-retexture', '3d-rig'] as const;
export const worldSessionOperations = ['world-session'] as const;
export function isThreeDOperation(operation: Operation): boolean {
  return (threeDOperations as readonly string[]).includes(operation);
}
export function isWorldSessionOperation(operation: Operation): boolean {
  return operation === 'world-session';
}

export function getGenerationDefinition(
  modelId: string,
  operation: Operation,
): GenerationDefinition | undefined {
  modelId = canonicalModelId(modelId);
  const definition = operationDefinition(modelId, operation, modelDefinitions[modelId]);
  if (definition?.modelSpecificArguments.includes('watermark'))
    definition.defaults.watermark = false;
  return definition;
}

/** Only materialize route-independent defaults in drafts and canonical requests.
 * An explicit watermark value restricts routing. Omission leaves all routes eligible
 * and each supporting adapter sends false after the provider has been chosen.
 */
export function generationRequestDefaults(
  definition: GenerationDefinition | undefined,
): GenerationArguments {
  const { watermark: _watermark, ...defaults } = definition?.defaults ?? {};
  return defaults;
}

function isGoogleOmni(modelId: string): boolean {
  return modelId === 'google/gemini-omni-1.1-flash' || modelId === 'google/gemini-omni-1.2-flash';
}
function isHappyWan(modelId: string): boolean {
  return modelId === 'alibaba/happy-wan' || modelId === 'alibaba/happy-wan-prime';
}
function isSeedance25(modelId: string): boolean {
  return modelId === 'bytedance/seedance-2.5' || modelId === 'bytedance/seedance-2.5-flash';
}
function isSeedance26(modelId: string): boolean {
  return modelId === 'bytedance/seedance-2.6';
}
function isSeedance25Or26(modelId: string): boolean {
  return isSeedance25(modelId) || isSeedance26(modelId);
}
function isKling45Preview(modelId: string): boolean {
  return modelId === 'kling/kling-4.5-preview';
}
function isMuseVideo2(modelId: string): boolean {
  return modelId === 'meta/muse-video-2';
}
function supportsDraftFinalizationModel(modelId: string): boolean {
  return modelId === 'bytedance/seedance-2.5' || isKling45Preview(modelId);
}
/**
 * What this exact request may ask for. Its media can narrow the range of the model. The validator
 * and the hint with the allowed values both read it here, so they cannot disagree. The input may
 * still be unchecked.
 */
export function capabilitiesForRequest(
  request: { modelId: string; operation: string; input: unknown },
  capabilities: GenerationCapabilities,
): { capabilities: GenerationCapabilities; resolutionReason?: string; durationReason?: string } {
  const { modelId, operation } = request;
  const input = (
    request.input && typeof request.input === 'object' ? request.input : {}
  ) as Partial<Record<keyof GenerationArguments, unknown>>;
  const only = (...resolutions: string[]) => ({
    ...capabilities,
    resolutions: capabilities.resolutions.filter((value) => resolutions.includes(value)),
  });
  if (
    modelId === 'google/gemini-omni-1.2-flash' &&
    capabilities.duration &&
    (operation === 'video-extend' || (operation === 'image-to-video' && Boolean(input.lastFrame)))
  )
    return {
      capabilities: { ...capabilities, duration: { ...capabilities.duration, maximum: 10 } },
      durationReason: 'Omni 1.2 video extension and end-frame interpolation support 3–10 seconds.',
    };
  if (
    modelId === 'xai/grok-imagine-video-1.5' &&
    Array.isArray(input.references) &&
    input.references.some((ref: { type?: unknown } | null) => ref?.type === 'image')
  )
    return {
      capabilities: only('480p', '720p'),
      resolutionReason: 'xAI reference generation is qualified only up to 720p.',
    };
  if (supportsDraftFinalizationModel(modelId) && input.draftJobId)
    return {
      // The draft decides the length and the ratio.
      capabilities: { ...only('1080p'), duration: undefined, aspectRatios: [] },
      resolutionReason: 'Draft finalization outputs 1080p only.',
    };
  if (supportsDraftFinalizationModel(modelId) && input.draft === true)
    return {
      capabilities: only('480p'),
      resolutionReason: 'Drafts are made at 480p only. Set input.resolution to 480p.',
    };
  return { capabilities };
}

/**
 * Some models count other scripts more heavily than English. When a prompt is too long, this gives
 * the most characters that the same mix may have, and how many there are.
 */
function mixedPromptOverrun(
  prompt: string,
  englishMaximum: number,
  otherMaximum: number,
): { limit: number; received: number } | undefined {
  let english = 0;
  let other = 0;
  for (const character of prompt) {
    if (character.codePointAt(0)! <= 0x7f) english += 1;
    else other += 1;
  }
  const used = english * otherMaximum + other * englishMaximum;
  const available = englishMaximum * otherMaximum;
  if (used <= available) return undefined;
  const received = english + other;
  return { limit: Math.floor((received * available) / used), received };
}
const audioOperationNotes = {
  'voice-cloning':
    'Supply only authorized reference audio and the new script. No preset voice is required.',
  'voice-design': 'Describe the new voice in systemPrompt. The prompt contains only the script.',
  'image-to-audio': 'Provide one image and describe the desired soundtrack.',
  'audio-separation':
    'Supply one MP3 or WAV (2–360 seconds, up to 90 MB). Each returned stem is a separate audio output. The number of stems varies.',
  'video-dubbing':
    'Supply a 4–360 second MP4 or MOV, a script and optional authorized voice references. The result is synchronized audio.',
  'video-translation':
    'Supply a 4–360 second MP4 or MOV with Chinese or English speech. Choose targetLanguage. The first output is video, the second is audio.',
  'text-to-dialogue':
    'Write one Voice: line per turn using standard ElevenLabs voices, for example George: Hello. Use 2 or more turns, at most 10 voices and 2,000 spoken characters.',
};
function operationDefinition(
  modelId: string,
  operation: Operation,
  model: ModelDefinition | undefined,
): GenerationDefinition | undefined {
  if (!model) return undefined;
  if (isAudioTask(operation)) {
    if (!audioTasksFor(modelId).includes(operation)) return undefined;
    const available = [...model.commonArguments, ...model.modelSpecificArguments];
    const source = operation === 'video-translation' || operation === 'video-dubbing';
    const requiredAudio = operation === 'voice-cloning' || operation === 'audio-separation';
    const image = operation === 'image-to-audio';
    const refs = requiredAudio || image || operation === 'video-dubbing';
    const capacity = image
      ? 1
      : operation === 'audio-separation'
        ? 1
        : (model.capabilities.references.maximum.audio ?? 1);
    const common: (keyof GenerationArguments)[] = [];
    if (source) common.push('sourceVideo');
    if (refs && requiredAudio) common.push('references');
    if (operation !== 'video-translation') common.push('prompt');
    if (refs && !requiredAudio) common.push('references');
    if (operation === 'video-translation') common.push('targetLanguage');
    if (available.includes('outputFormat')) common.push('outputFormat');
    const specific: (keyof GenerationArguments)[] = [];
    if (
      operation === 'voice-design' ||
      (operation === 'voice-cloning' && available.includes('systemPrompt'))
    )
      specific.push('systemPrompt');
    if (
      !['audio-separation', 'video-translation'].includes(operation) &&
      available.includes('speed')
    )
      specific.push('speed');
    if ((image || operation === 'voice-cloning') && available.includes('watermark'))
      specific.push('watermark');
    if (operation === 'voice-cloning' && available.includes('seed')) specific.push('seed');
    const evidence =
      operation === 'voice-cloning'
        ? model.sources
        : [{ url: audioTaskSources[operation], checkedAt: '2026-12-22' }];
    return {
      modelId,
      operation,
      modality: 'audio',
      commonArguments: common,
      modelSpecificArguments: specific,
      promptRequired: operation !== 'video-translation' && operation !== 'audio-separation',
      promptMaximum:
        operation === 'text-to-dialogue'
          ? 3000
          : operation === 'video-translation'
            ? null
            : model.promptMaximum,
      defaults: available.includes('outputFormat') ? { outputFormat: 'mp3' } : {},
      verification: 'documented',
      sources: evidence,
      capabilities: {
        ...structuredClone(model.capabilities),
        audioTasks: taskCapabilities(modelId, operation),
        outputs:
          operation === 'video-translation'
            ? ['video', 'audio']
            : operation === 'audio-separation'
              ? ['stems']
              : ['audio'],
        references: refs
          ? {
              types: [image ? 'image' : 'audio'],
              maximum: image ? { image: 1 } : { audio: capacity },
              totalMaximum: capacity,
            }
          : { types: [], maximum: {}, totalMaximum: 0 },
      },
      notices: [audioOperationNotes[operation]],
    };
  }
  if (!model.operations.includes(operation)) return undefined;
  if (operation === 'code-to-video') return { ...structuredClone(model), modelId, operation };
  const video = model.modality === 'video';
  const sourceRatioQualified =
    ['image-to-video', 'video-edit', 'video-extend'].includes(operation) &&
    (!isGoogleOmni(modelId) || operation === 'video-extend') &&
    !(isMuseVideo2(modelId) && operation === 'image-to-video');
  const capabilities = structuredClone(model.capabilities);
  if (model.modality === 'audio') capabilities.audioTasks = taskCapabilities(modelId, operation);
  if (video && ['always-on', 'switchable'].includes(capabilities.audio))
    capabilities.audioTasks = ['native-audio'];
  if (modelId === 'minimax/h3-max' && operation !== 'reference-to-video')
    capabilities.frameReferenceMix = false;
  // No supplier takes the media that is left out here. tests/offered-fields.test.ts finds such cases.
  const videoTransform = operation === 'video-edit' || operation === 'video-extend';
  if (isGoogleOmni(modelId) && operation === 'reference-to-video')
    capabilities.frameReferenceMix = false;
  if (
    (modelId.startsWith('kling/kling-4.0') && operation === 'image-to-video') ||
    (modelId === 'google/gemini-omni-1.1-flash' && operation === 'image-to-video') ||
    (isGoogleOmni(modelId) && videoTransform)
  ) {
    const { image } = capabilities.references.maximum;
    capabilities.references = { ...capabilities.references, types: ['image'], maximum: { image } };
  }
  if (modelId === 'xai/grok-imagine-video' && videoTransform) {
    capabilities.references = { types: [], maximum: {}, totalMaximum: 0 };
    capabilities.audio = 'always-on';
  }
  if (modelId === 'google/nano-banana-2-lite' && operation === 'image-edit')
    capabilities.countMaximum = 1;
  if (
    operation === 'text-to-image' ||
    operation === 'text-to-video' ||
    (isGoogleOmni(modelId) && !sourceRatioQualified)
  )
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio !== 'source');
  if (modelId === 'google/nano-banana-2-lite' && operation === 'image-edit')
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio !== 'auto');
  if (
    operation === 'image-to-video' &&
    ((modelId.startsWith('bytedance/seedance-') && !modelId.startsWith('bytedance/seedance-2.')) ||
      modelId.startsWith('kling/kling-4.0') ||
      isKling45Preview(modelId) ||
      modelId === 'alibaba/happy-horse-1.1' ||
      modelId.startsWith('minimax/h3') ||
      modelId === 'fal/h3-max-turbo' ||
      modelId.startsWith('xai/grok-imagine-video-1.5'))
  )
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio === 'source');
  if (isGoogleOmni(modelId) && operation === 'video-extend')
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio === 'source');
  if (
    modelId === 'xai/grok-imagine-video' &&
    (operation === 'video-edit' || operation === 'video-extend')
  )
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio === 'source');
  if (
    operation === 'reference-to-video' &&
    (modelId.startsWith('bytedance/seedance-') ||
      modelId.startsWith('alibaba/wan-3.0') ||
      modelId.startsWith('kling/kling-4.0') ||
      modelId === 'alibaba/happy-horse-1.1' ||
      modelId === 'pika/h3-flex' ||
      modelId === 'xai/grok-imagine-video-1.5' ||
      isMuseVideo2(modelId))
  )
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio !== 'source');
  if (
    (modelId.startsWith('minimax/h3-') || modelId === 'fal/h3-max-turbo') &&
    (operation === 'text-to-video' || operation === 'reference-to-video')
  )
    capabilities.aspectRatios = capabilities.aspectRatios.filter(
      (ratio) =>
        ratio !== 'auto' &&
        // With a first frame, H3 Max keeps the shape of that frame.
        (ratio !== 'source' ||
          (modelId === 'minimax/h3-max' && operation === 'reference-to-video')),
    );
  if (modelId === 'minimax/h3' && operation === 'text-to-video')
    capabilities.aspectRatios = capabilities.aspectRatios.filter((ratio) => ratio !== 'auto');
  if (isHappyWan(modelId) && (operation === 'video-edit' || operation === 'video-extend')) {
    capabilities.aspectRatios = ['source', 'auto'];
    capabilities.references.maximum = {
      ...capabilities.references.maximum,
      video: 9,
    };
    capabilities.references.totalMaximum = 69;
  }
  if (isMuseVideo2(modelId) && operation === 'video-edit') {
    capabilities.references.maximum = {
      ...capabilities.references.maximum,
      video: 4,
    };
    capabilities.references.totalMaximum = 29;
  }
  if (isSeedance25Or26(modelId) && (operation === 'video-edit' || operation === 'video-extend')) {
    const isFlash = modelId === 'bytedance/seedance-2.5-flash';
    capabilities.aspectRatios = ['source', 'auto'];
    capabilities.references.maximum = {
      ...capabilities.references.maximum,
      video: isFlash ? 4 : 9,
    };
    capabilities.references.totalMaximum = isFlash ? 19 : 49;
  }
  const isNanoBanana3Upscale = modelId === 'google/nano-banana-3' && operation === 'image-upscale';
  if (isNanoBanana3Upscale) {
    capabilities.resolutions = ['2K', '4K', '8K'];
    capabilities.aspectRatios = [];
    capabilities.references = { types: ['image'], maximum: { image: 1 }, totalMaximum: 1 };
    capabilities.countMaximum = 1;
  }
  if (modelId === 'microsoft/trellis-2' && operation === '3d-retexture') {
    capabilities.resolutions = ['512', '1024'];
  }
  const forbidden = new Set<string>(
    operation === 'text-to-image' || operation === 'text-to-video'
      ? ['firstFrame', 'lastFrame', 'references', 'sourceVideo', 'sourceMesh', 'mask']
      : operation === 'text-to-speech' || operation === 'text-to-audio'
        ? ['firstFrame', 'lastFrame', 'sourceVideo', 'sourceMesh', 'mask']
        : operation === 'image-to-video'
          ? [
              'sourceVideo',
              'sourceMesh',
              'mask',
              ...(capabilities.frameReferenceMix ? [] : ['references']),
            ]
          : operation === 'reference-to-video'
            ? [
                'sourceVideo',
                'sourceMesh',
                'mask',
                ...(capabilities.frameReferenceMix ? [] : ['firstFrame', 'lastFrame']),
              ]
            : operation === 'image-edit'
              ? ['firstFrame', 'lastFrame', 'sourceVideo', 'sourceMesh']
              : operation === 'image-upscale' || operation === 'background-remove'
                ? ['firstFrame', 'lastFrame', 'sourceVideo', 'sourceMesh', 'mask']
                : operation === 'text-to-3d'
                  ? ['firstFrame', 'lastFrame', 'references', 'sourceVideo', 'sourceMesh', 'mask']
                  : operation === 'image-to-3d'
                    ? ['firstFrame', 'lastFrame', 'sourceVideo', 'sourceMesh', 'mask']
                    : operation === '3d-retexture'
                      ? [
                          'firstFrame',
                          'lastFrame',
                          'sourceVideo',
                          'mask',
                          'geometryQuality',
                          'topology',
                          'faceCount',
                          'texture',
                          'symmetry',
                          'pose',
                        ]
                      : operation === '3d-rig'
                        ? [
                            'firstFrame',
                            'lastFrame',
                            'sourceVideo',
                            'mask',
                            'references',
                            'prompt',
                            'negativePrompt',
                            'geometryQuality',
                            'topology',
                            'faceCount',
                            'texture',
                            'pbr',
                            'textureResolution',
                            'symmetry',
                            'pose',
                          ]
                        : operation === 'world-session'
                          ? ['lastFrame', 'sourceVideo', 'sourceMesh', 'mask']
                          : ['firstFrame', 'lastFrame', 'sourceMesh', 'mask'],
  );
  if (!capabilities.references.types.length) forbidden.add('references');
  if (!capabilities.frames.first) forbidden.add('firstFrame');
  if (!capabilities.frames.last) forbidden.add('lastFrame');
  if (capabilities.audio === 'unsupported') forbidden.add('audio');
  if (modelId === 'google/nano-banana-2-lite' && operation === 'image-edit')
    forbidden.add('outputFormat');
  if (
    (modelId === 'xai/grok-imagine-video' ||
      modelId === 'bfl/flux-3-video' ||
      isHappyWan(modelId) ||
      isSeedance25Or26(modelId)) &&
    operation === 'video-edit'
  )
    forbidden.add('duration');
  if (modelId === 'bfl/flux-3-video' && operation === 'video-edit') {
    forbidden.add('resolution');
    forbidden.add('aspectRatio');
    forbidden.add('audio');
  }
  if (modelId === 'xai/grok-imagine-video' && operation === 'video-extend')
    forbidden.add('resolution');
  if (isNanoBanana3Upscale) {
    forbidden.add('prompt');
    forbidden.add('size');
    forbidden.add('aspectRatio');
    forbidden.add('count');
    forbidden.add('seed');
  }
  if (
    operation === 'image-to-3d' &&
    (modelId.startsWith('tripo/') ||
      modelId.startsWith('meshy/') ||
      modelId.startsWith('tencent/hunyuan-3d-'))
  )
    forbidden.add('prompt');
  const commonArguments = model.commonArguments.filter((field) => !forbidden.has(field));
  const modelSpecificArguments = isNanoBanana3Upscale
    ? []
    : model.modelSpecificArguments.filter((field) =>
        forbidden.has(field)
          ? false
          : field === 'keyframes'
            ? operation === 'image-to-video'
            : field === 'elements'
              ? operation === 'reference-to-video' || operation === 'video-edit'
              : field === 'shots'
                ? operation !== 'video-edit' && operation !== 'video-extend'
                : field === 'watermark' && modelId === 'minimax/h3'
                  ? operation !== 'video-edit' && operation !== 'video-extend'
                  : field === 'promptExpansion' && modelId.startsWith('minimax/h3-image')
                    ? operation === 'text-to-image'
                    : field === 'targetAudio'
                      ? modelId === 'minimax/h3' || operation !== 'reference-to-video'
                      : field === 'codec'
                        ? !isSeedance25(modelId) || !videoTransform
                        : true,
      );
  const omniVideoEdit = isGoogleOmni(modelId) && operation === 'video-edit';
  const xaiVideoEdit = modelId === 'xai/grok-imagine-video' && operation === 'video-edit';
  const seedance25VideoTransform =
    isSeedance25Or26(modelId) && (operation === 'video-edit' || operation === 'video-extend');
  const specializedOp =
    operation === 'text-to-audio' ||
    operation === 'text-to-speech' ||
    operation === 'image-upscale' ||
    operation === 'background-remove' ||
    isThreeDOperation(operation) ||
    operation === 'world-session';
  const specializedDefaults = structuredClone(model.defaults);
  if (specializedOp) {
    for (const field of forbidden) {
      delete specializedDefaults[field as keyof GenerationArguments];
    }
    if (
      operation === 'world-session' &&
      capabilities.session &&
      specializedDefaults.maxDurationSeconds === undefined
    ) {
      specializedDefaults.maxDurationSeconds = capabilities.session.defaultMaxDurationSeconds;
    }
  }
  return {
    ...structuredClone(model),
    modelId,
    operation,
    capabilities,
    commonArguments,
    modelSpecificArguments,
    promptRequired:
      [
        'text-to-image',
        'text-to-video',
        'image-edit',
        'text-to-audio',
        'text-to-speech',
        'text-to-3d',
      ].includes(operation) ||
      (operation === 'world-session' && model.promptRequired) ||
      (operation === 'video-edit' &&
        (modelId === 'bfl/flux-3-video' || modelId.startsWith('kling/kling-4.0'))) ||
      (isSeedance25Or26(modelId) && (operation === 'video-edit' || operation === 'video-extend')) ||
      modelId === 'pika/h3-flex' ||
      isMuseVideo2(modelId),
    defaults: isNanoBanana3Upscale
      ? { resolution: '2K' }
      : specializedOp
        ? specializedDefaults
        : {
            ...(forbidden.has('resolution') ||
            xaiVideoEdit ||
            seedance25VideoTransform ||
            omniVideoEdit ||
            (modelId === 'google/gemini-omni-1.1-flash' && operation === 'video-extend')
              ? {}
              : { resolution: model.defaults.resolution }),
            ...(video &&
            !forbidden.has('duration') &&
            !omniVideoEdit &&
            !(modelId === 'kling/kling-4.0' && operation === 'video-edit')
              ? { duration: 5 }
              : {}),
            ...(operation === 'image-edit' || omniVideoEdit || forbidden.has('aspectRatio')
              ? {}
              : {
                  aspectRatio: sourceRatioQualified ? 'source' : video ? '16:9' : '1:1',
                }),
            ...(modelId.startsWith('openai/gpt-image-') ? { quality: 'medium' } : {}),
          },
  };
}
export const generationModelIds = Object.keys(modelDefinitions);

function unicodeCharacterCount(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

const UNICODE_COUNTED_TTS_MODELS = new Set([
  'elevenlabs/eleven-v3',
  'elevenlabs/eleven-v4',
  'elevenlabs/eleven-v4-turbo',
  'elevenlabs/multilingual-v2',
]);

export function promptCharacterCount(
  modelId: string,
  operation: Operation,
  text: string,
  route?: Route,
) {
  if (modelId === 'tencent/hunyuan-3d-3.1-rapid' && operation === 'text-to-3d') {
    return unicodeCharacterCount(text);
  }
  if (operation !== 'text-to-speech') return text.length;
  if (route && route.adapter !== 'elevenlabs' && route.adapter !== 'runway') return text.length;
  return UNICODE_COUNTED_TTS_MODELS.has(modelId) ? unicodeCharacterCount(text) : text.length;
}

/**
 * Some models listed these fields until December 2026, although no supplier takes them.
 * A client may still send the value that means the same as leaving the field out.
 */
function changesNothing(
  { modelId, operation, input: args }: GenerationRequest,
  field: string,
): boolean {
  switch (field) {
    case 'references':
      return (
        args.references?.length === 0 &&
        (operation === 'image-to-video'
          ? modelId === 'pika/h3-flex' || modelId === 'xai/grok-imagine-video-1.5'
          : modelId === 'xai/grok-imagine-video' &&
            (operation === 'video-edit' || operation === 'video-extend'))
      );
    case 'promptExpansion':
      return (
        modelId === 'pika/h3-flex' &&
        (args.promptExpansion === false ||
          args.promptExpansion === 'disabled' ||
          args.promptExpansion === 'none')
      );
    case 'outputFormat':
      return (
        args.outputFormat === 'jpeg' &&
        ['bytedance/seedream-4.0', 'bytedance/seedream-4.5', 'google/nano-banana-2-lite'].includes(
          modelId,
        )
      );
    case 'negativePrompt':
      return (
        !args.negativePrompt?.trim() &&
        ['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro'].includes(modelId)
      );
    case 'texture':
      return modelId === 'tencent/hunyuan-3d-3.1-rapid' && args.texture === false;
    case 'pbr':
      return modelId === 'tencent/hunyuan-3d-3.1-rapid' && args.pbr === false;
    default:
      return false;
  }
}

function inputIssues(
  request: GenerationRequest,
  definition: GenerationDefinition,
): GenerationIssue[] {
  const args = request.input,
    allowedHere = capabilitiesForRequest(request, definition.capabilities),
    caps = allowedHere.capabilities,
    issues: GenerationIssue[] = [];
  const issue = (
    code: GenerationIssue['code'],
    field: string,
    message: string,
    limit?: number | string,
    received?: number | string,
  ) =>
    issues.push({
      code,
      field: `input.${field}`,
      message,
      ...(limit === undefined ? {} : { limit }),
      ...(received === undefined ? {} : { received }),
    });
  const allowed = new Set([...definition.commonArguments, ...definition.modelSpecificArguments]);
  for (const key of Object.keys(args))
    if (
      args[key as keyof GenerationArguments] !== undefined &&
      !allowed.has(key as keyof GenerationArguments) &&
      !changesNothing(request, key)
    )
      issue(
        'unsupported_argument',
        key,
        `${key} is not a supported argument for this exact model.`,
      );
  const refs = args.references ?? [];
  const op = request.operation;
  if ((op === 'video-dubbing' || op === 'video-translation') && !args.sourceVideo)
    issue('required_argument', 'sourceVideo', 'A source video is required.');
  if (op === 'video-translation' && !args.targetLanguage)
    issue('required_argument', 'targetLanguage', 'Choose the target language.');
  if (op === 'voice-design' && !args.systemPrompt?.trim())
    issue('required_argument', 'systemPrompt', 'Describe the new voice.');
  if (op === 'text-to-dialogue' && !parseDialogue(args.prompt ?? ''))
    issue('invalid_value', 'prompt', audioOperationNotes['text-to-dialogue']);
  if (['voice-cloning', 'audio-separation', 'image-to-audio'].includes(op) && !refs.length)
    issue('required_argument', 'references', 'Provide a reference asset for this operation.');
  const draftFinalizationPromptExempt =
    supportsDraftFinalizationModel(request.modelId) &&
    Boolean(args.draftJobId) &&
    (request.operation === 'text-to-video' ||
      request.operation === 'video-edit' ||
      request.operation === 'video-extend');
  if (definition.promptRequired && !draftFinalizationPromptExempt && !args.prompt?.trim())
    issue('required_argument', 'prompt', 'This model/operation requires a nonempty prompt.');
  // These two have their own check below, which knows that other scripts count more.
  const countsMixedPrompt =
    request.modelId === 'kling/kling-image-4.0' || isKling45Preview(request.modelId);
  if (args.prompt && definition.promptMaximum !== null && !countsMixedPrompt) {
    const promptLength = promptCharacterCount(request.modelId, request.operation, args.prompt);
    if (promptLength > definition.promptMaximum)
      issue(
        'invalid_value',
        'prompt',
        'Prompt exceeds the documented model ceiling.',
        definition.promptMaximum,
        promptLength,
      );
  }
  if (args.resolution && !caps.resolutions.includes(args.resolution))
    issue(
      'unsupported_resolution',
      'resolution',
      allowedHere.resolutionReason ?? 'Unsupported output resolution for this exact model.',
      caps.resolutions.join(','),
      args.resolution,
    );
  if (args.duration !== undefined && caps.duration) {
    if (
      args.duration === 'auto'
        ? !caps.duration.auto
        : args.duration < caps.duration.minimum ||
          args.duration > caps.duration.maximum ||
          (caps.duration.integer && !Number.isInteger(args.duration))
    )
      issue(
        'unsupported_duration',
        'duration',
        allowedHere.durationReason ?? 'Duration is outside this model capability.',
        `${caps.duration.minimum}–${caps.duration.maximum}${caps.duration.auto ? ' or auto' : ''}`,
        args.duration,
      );
  }
  // Draft finalization refuses any ratio further down, with the reason.
  if (args.aspectRatio && !definition.capabilities.aspectRatios.includes(args.aspectRatio))
    issue(
      'unsupported_aspect_ratio',
      'aspectRatio',
      'Unsupported aspect ratio for this model.',
      definition.capabilities.aspectRatios.join(','),
      args.aspectRatio,
    );
  if (
    args.aspectRatio === 'source' &&
    !args.firstFrame &&
    !args.lastFrame &&
    !args.sourceVideo &&
    !args.keyframes?.length &&
    !request.previousJobId &&
    !(supportsDraftFinalizationModel(request.modelId) && args.draftJobId) &&
    !refs.length
  )
    issue(
      'incompatible_combination',
      'aspectRatio',
      'Source aspect ratio requires source media or an owned continuation.',
    );
  if (request.modelId === 'kling/kling-image-4.0' && typeof args.prompt === 'string') {
    const refCount = refs.filter((ref) => ref.type === 'image').length;
    const overrun =
      refCount >= 8
        ? mixedPromptOverrun(args.prompt, 10_000, 4_200)
        : mixedPromptOverrun(args.prompt, 50_000, 21_000);
    if (overrun) {
      issue(
        'invalid_value',
        'prompt',
        refCount >= 8
          ? 'Kling Image 4.0 prompts with 8–10 references must satisfy English/10,000 + non-English/4,200 <= 1.'
          : 'Kling Image 4.0 prompts must satisfy English/50,000 + non-English/21,000 <= 1.',
        overrun.limit,
        overrun.received,
      );
    }
  }
  if (isKling45Preview(request.modelId) && typeof args.prompt === 'string') {
    const overrun = mixedPromptOverrun(args.prompt, 52_000, 22_000);
    if (overrun) {
      issue(
        'invalid_value',
        'prompt',
        'Kling 4.5 Preview prompts must satisfy English/52,000 + non-English/22,000 <= 1.',
        overrun.limit,
        overrun.received,
      );
    }
  }
  if (request.modelId.startsWith('kling/kling-4.0')) {
    const images =
      (args.firstFrame ? 1 : 0) +
      (args.lastFrame ? 1 : 0) +
      (args.keyframes?.length ?? 0) +
      refs.filter((ref) => ref.type === 'image').length;
    if (images > 10)
      issue(
        'too_many_references',
        'references',
        'Kling keyframes and image references share a combined ten-image budget.',
        10,
        images,
      );
  }
  if (
    request.modelId.startsWith('bytedance/seedance-2.0') &&
    refs.length &&
    refs.every((ref) => ref.type === 'audio')
  )
    issue(
      'incompatible_combination',
      'references',
      'Seedance 2.0 audio references require visual media.',
    );
  if (args.count !== undefined && args.count > caps.countMaximum)
    issue(
      'invalid_value',
      'count',
      'Output count exceeds the model limit.',
      caps.countMaximum,
      args.count,
    );
  if (args.quality && caps.quality && !caps.quality.includes(args.quality))
    issue(
      'invalid_value',
      'quality',
      'Unsupported quality tier for this exact model.',
      caps.quality.join(','),
      args.quality,
    );
  if (args.firstFrame && !caps.frames.first)
    issue(
      'unsupported_argument',
      'firstFrame',
      'This model does not expose a first-frame control.',
    );
  if (args.lastFrame && !caps.frames.last)
    issue('unsupported_argument', 'lastFrame', 'This model does not expose a last-frame control.');
  if (args.lastFrame && !args.firstFrame && !caps.frames.lastOnly)
    issue(
      'incompatible_combination',
      'lastFrame',
      'Last-frame-only generation is not qualified for this model.',
    );
  if (args.keyframes?.length) {
    if (args.keyframes.length > caps.frames.keyframesMaximum)
      issue(
        'too_many_references',
        'keyframes',
        'Too many keyframes.',
        caps.frames.keyframesMaximum,
        args.keyframes.length,
      );
    if (!caps.frames.timed && args.keyframes.some((frame) => typeof frame.at === 'number'))
      issue(
        'unsupported_argument',
        'keyframes.at',
        'This model has no qualified timed-keyframe control.',
      );
    if (
      typeof args.duration === 'number' &&
      args.keyframes.some(
        (frame) => typeof frame.at === 'number' && frame.at > (args.duration as number),
      )
    )
      issue(
        'invalid_value',
        'keyframes.at',
        'A keyframe cannot be placed after the requested duration.',
      );
  }
  if (
    !caps.frameReferenceMix &&
    refs.length &&
    (args.firstFrame || args.lastFrame || args.keyframes?.length)
  )
    issue(
      'incompatible_combination',
      'references',
      'Frame mode and reference mode cannot be combined for this model.',
    );
  for (const type of ['image', 'video', 'audio', 'document', 'mesh'] as const) {
    const count = refs.filter((ref) => ref.type === type).length;
    if (!count) continue;
    if (!caps.references.types.includes(type))
      issue(
        'unsupported_reference_type',
        'references',
        `This model does not qualify ${type} references.`,
        undefined,
        type,
      );
    const max = caps.references.maximum[type];
    if (max !== undefined && count > max)
      issue('too_many_references', 'references', `Too many ${type} references.`, max, count);
  }
  const defaultReferenceTotalMaximum = 50;
  const effectiveTotalMaximum = caps.references.totalMaximum ?? defaultReferenceTotalMaximum;
  if (refs.length > effectiveTotalMaximum)
    issue(
      'too_many_references',
      'references',
      'Combined reference count exceeds the model limit.',
      effectiveTotalMaximum,
      refs.length,
    );
  if (args.audio !== undefined && (caps.audio === 'unsupported' || caps.audio === 'unverified'))
    issue('unsupported_argument', 'audio', 'Native audio control is not qualified for this model.');
  if (caps.audio === 'always-on' && args.audio === false)
    issue('invalid_value', 'audio', 'This model requires native audio enabled.');
  if (
    args.geometryQuality &&
    caps.geometryQuality &&
    !caps.geometryQuality.includes(args.geometryQuality)
  )
    issue(
      'invalid_value',
      'geometryQuality',
      'Unsupported 3D geometryQuality tier for this exact model.',
      caps.geometryQuality.join(','),
      args.geometryQuality,
    );
  if (args.topology && caps.topology && !caps.topology.includes(args.topology))
    issue(
      'invalid_value',
      'topology',
      'Unsupported 3D mesh topology for this exact model.',
      caps.topology.join(','),
      args.topology,
    );
  if (
    args.faceCount !== undefined &&
    caps.faceCount &&
    (args.faceCount < caps.faceCount.minimum || args.faceCount > caps.faceCount.maximum)
  )
    issue(
      'invalid_value',
      'faceCount',
      'Target faceCount is outside this model capability.',
      `${caps.faceCount.minimum}–${caps.faceCount.maximum}`,
      args.faceCount,
    );
  if (
    args.textureResolution &&
    caps.textureResolution &&
    !caps.textureResolution.includes(args.textureResolution)
  )
    issue(
      'invalid_value',
      'textureResolution',
      'Unsupported 3D textureResolution for this exact model.',
      caps.textureResolution.join(','),
      args.textureResolution,
    );
  if (args.symmetry && caps.symmetry && !caps.symmetry.includes(args.symmetry))
    issue(
      'invalid_value',
      'symmetry',
      'Unsupported symmetry mode for this exact model.',
      caps.symmetry.join(','),
      args.symmetry,
    );
  if (args.pose && caps.pose && !caps.pose.includes(args.pose))
    issue(
      'invalid_value',
      'pose',
      'Unsupported character pose mode for this exact model.',
      caps.pose.join(','),
      args.pose,
    );
  if (args.pbr === true && args.texture === false)
    issue(
      'incompatible_combination',
      'pbr',
      'PBR material generation requires texture generation to remain enabled.',
    );
  if (args.maxDurationSeconds !== undefined && caps.session) {
    if (
      args.maxDurationSeconds < caps.session.minBillableSeconds ||
      args.maxDurationSeconds > caps.session.maxDurationSeconds
    ) {
      issue(
        'unsupported_duration',
        'maxDurationSeconds',
        `maxDurationSeconds must be between ${caps.session.minBillableSeconds} and ${caps.session.maxDurationSeconds} seconds for this world model.`,
        `${caps.session.minBillableSeconds}–${caps.session.maxDurationSeconds}`,
        args.maxDurationSeconds,
      );
    }
  }
  const hasFrames = Boolean(args.firstFrame || args.lastFrame || args.keyframes?.length);
  if (isAudioTask(request.operation)) {
    // Task-specific fields and required media are checked above.
  } else if (request.operation === 'text-to-image' || request.operation === 'text-to-video') {
    if (refs.length || hasFrames || args.sourceVideo || args.sourceMesh || args.mask)
      issue(
        'incompatible_combination',
        'references',
        'Text-only generation does not accept source media; select the corresponding media operation.',
      );
  } else if (request.operation === 'text-to-3d') {
    if (refs.length || hasFrames || args.sourceVideo || args.sourceMesh || args.mask)
      issue(
        'incompatible_combination',
        'references',
        'Text-to-3D does not accept source media; select image-to-3d, 3d-retexture, or 3d-rig.',
      );
  } else if (request.operation === 'image-to-3d') {
    if (!refs.some((ref) => ref.type === 'image'))
      issue(
        'required_argument',
        'references',
        'Image-to-3D requires at least one source image reference.',
      );
    if (args.sourceVideo || args.sourceMesh || hasFrames || args.mask)
      issue(
        'incompatible_combination',
        'references',
        'Image-to-3D uses image references rather than video frames, masks, or source meshes.',
      );
  } else if (request.operation === '3d-retexture') {
    if (!args.sourceMesh)
      issue(
        'required_argument',
        'sourceMesh',
        '3D retexturing requires a source .glb mesh asset in input.sourceMesh.',
      );
    if (args.sourceVideo || hasFrames || args.mask)
      issue(
        'incompatible_combination',
        'sourceMesh',
        '3D retexturing does not accept video frames, sourceVideo, or masks.',
      );
    const hasPrompt = Boolean(args.prompt?.trim());
    const hasImageRef = refs.some((ref) => ref.type === 'image');
    if (allowed.has('prompt') && allowed.has('references')) {
      if (!hasPrompt && !hasImageRef)
        issue(
          'required_argument',
          'prompt',
          '3D retexturing requires a text style prompt or at least one image reference.',
        );
    } else if (allowed.has('references') && !hasImageRef) {
      issue(
        'required_argument',
        'references',
        'This 3D retexturing model requires at least one reference image alongside sourceMesh.',
      );
    }
  } else if (request.operation === '3d-rig') {
    if (!args.sourceMesh)
      issue(
        'required_argument',
        'sourceMesh',
        '3D rigging requires a source .glb mesh asset in input.sourceMesh.',
      );
    if (refs.length || args.sourceVideo || hasFrames || args.mask)
      issue('incompatible_combination', 'sourceMesh', '3D rigging accepts input.sourceMesh only.');
  } else if (request.operation === 'world-session') {
    if (
      args.sourceVideo ||
      args.sourceMesh ||
      args.mask ||
      args.lastFrame ||
      args.keyframes?.length
    )
      issue(
        'incompatible_combination',
        'firstFrame',
        'World sessions accept optional seed image/references rather than source videos, meshes, masks, or keyframes.',
      );
  } else if (request.operation === 'text-to-speech' || request.operation === 'text-to-audio') {
    if (hasFrames || args.sourceVideo || args.sourceMesh || args.mask)
      issue(
        'incompatible_combination',
        'references',
        'Text-to-speech does not accept video-frame, sourceVideo, or mask inputs.',
      );
    if (refs.length && !caps.references.types.length)
      issue(
        'incompatible_combination',
        'references',
        'This text-to-speech model does not accept reference media.',
      );
    const hasAudioRef = refs.some((ref) => ref.type === 'audio');
    const hasImageRef = refs.some((ref) => ref.type === 'image');
    if (request.modelId === 'bytedance/seed-audio-1.5' && hasAudioRef && hasImageRef)
      issue(
        'incompatible_combination',
        'references',
        'Seed Audio 1.5 cannot combine image references with audio references in the same request.',
      );
    if (hasAudioRef && args.voice !== undefined)
      issue(
        'incompatible_combination',
        'voice',
        'Cannot combine a voice preset/ID with reference audio voice cloning in the same request.',
      );
  } else if (request.operation === 'image-to-video') {
    if (!hasFrames && !(supportsDraftFinalizationModel(request.modelId) && args.draftJobId))
      issue(
        'required_argument',
        'firstFrame',
        'Image-to-video requires a qualified frame or keyframe input.',
      );
    if (args.sourceVideo || args.mask)
      issue(
        'incompatible_combination',
        'sourceVideo',
        'Image-to-video cannot use source video or masks.',
      );
  } else if (request.operation === 'reference-to-video') {
    if (
      !refs.length &&
      !args.elements?.length &&
      !(request.modelId === 'bytedance/seedance-2.5' && args.draftJobId)
    )
      issue(
        'required_argument',
        'references',
        'Reference-to-video requires at least one reference or qualified element.',
      );
    if (args.sourceVideo || args.mask)
      issue(
        'incompatible_combination',
        'sourceVideo',
        'A source video is different from a reference video.',
      );
  } else if (
    request.operation === 'image-edit' ||
    request.operation === 'image-upscale' ||
    request.operation === 'background-remove'
  ) {
    if (!refs.length)
      issue(
        'required_argument',
        'references',
        request.operation === 'image-upscale'
          ? 'Image upscaling requires a source image reference.'
          : request.operation === 'background-remove'
            ? 'Background removal requires a source image reference.'
            : 'Image editing requires a source reference.',
      );
    if (args.sourceVideo || hasFrames)
      issue(
        'incompatible_combination',
        'firstFrame',
        'Image operations use references, not video-frame roles.',
      );
  } else if (request.operation === 'code-to-video') {
    if (!definition.promptRequired && !args.script?.trim())
      issue('required_argument', 'script', 'Provide the Blender script to render.');
    if (request.previousJobId)
      issues.push({
        code: 'unsupported_argument',
        field: 'previousJobId',
        message: 'To change an earlier video, send its script as input.script with a prompt.',
      });
  } else if (isHappyWan(request.modelId)) {
    if (request.previousJobId)
      issue(
        'unsupported_argument',
        'previousJobId',
        'HappyWan requires an explicit input.sourceVideo asset rather than previousJobId.',
      );
    if (!args.sourceVideo)
      issue(
        'required_argument',
        'sourceVideo',
        'HappyWan video editing/extension requires input.sourceVideo.',
      );
  } else if (isSeedance25Or26(request.modelId)) {
    const label = isSeedance26(request.modelId) ? 'Seedance 2.6' : 'Seedance 2.5';
    if (request.previousJobId)
      issue(
        'unsupported_argument',
        'previousJobId',
        `${label} requires an explicit input.sourceVideo asset rather than previousJobId.`,
      );
    if (!args.sourceVideo && !(request.modelId === 'bytedance/seedance-2.5' && args.draftJobId))
      issue(
        'required_argument',
        'sourceVideo',
        `${label} video editing/extension requires input.sourceVideo.`,
      );
  } else if (isMuseVideo2(request.modelId)) {
    if (request.previousJobId)
      issue(
        'unsupported_argument',
        'previousJobId',
        'Muse Video 2 requires an explicit input.sourceVideo asset rather than previousJobId.',
      );
    if (!args.sourceVideo)
      issue(
        'required_argument',
        'sourceVideo',
        'Muse Video 2 video editing/extension requires input.sourceVideo.',
      );
  } else if (!args.sourceVideo && !request.previousJobId)
    issue(
      'required_argument',
      'sourceVideo',
      'Video editing/extension requires source video or an owned continuation.',
    );
  if (args.mask && !refs.some((ref) => ref.type === 'image'))
    issue('incompatible_combination', 'mask', 'A mask requires a source image.');
  // A wrong resolution is reported above. Only a missing one is left for the next two checks.
  if (
    request.modelId === 'bytedance/seedance-2.5' &&
    args.draft &&
    (!args.resolution || args.audio === true)
  )
    issue(
      'incompatible_combination',
      'draft',
      'Qualified draft generation requires 480p and cannot promise native audio.',
    );
  if (isKling45Preview(request.modelId) && args.draft && !args.resolution)
    issue(
      'incompatible_combination',
      'draft',
      'Kling 4.5 Preview draft mode requires 480p resolution.',
    );
  if (
    supportsDraftFinalizationModel(request.modelId) &&
    args.draft !== undefined &&
    args.draftJobId
  )
    issue('incompatible_combination', 'draftJobId', 'Cannot combine draft and draftJobId.');
  if (request.previousJobId && args.draftJobId)
    issue(
      'incompatible_combination',
      'draftJobId',
      'Cannot combine previousJobId and input.draftJobId.',
    );
  if (supportsDraftFinalizationModel(request.modelId) && args.draftJobId) {
    if (isKling45Preview(request.modelId) && args.prompt !== undefined) {
      issue(
        'incompatible_combination',
        'prompt',
        'Kling 4.5 Preview draft finalization reuses the source draft and does not accept a new prompt.',
      );
    }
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
        issue(
          'incompatible_combination',
          field,
          isKling45Preview(request.modelId)
            ? `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and watermark (on Kling AI and Pika).`
            : `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and codec.`,
        );
      }
    }
  }
  if (args.promptExpansion !== undefined) {
    if (request.modelId === 'bytedance/seedream-5.0-pro') {
      if (args.promptExpansion !== 'standard' && args.promptExpansion !== 'fast')
        issue(
          'invalid_value',
          'promptExpansion',
          'Seedream 5.0 Pro promptExpansion supports standard or fast.',
          'standard,fast',
          String(args.promptExpansion),
        );
    } else if (
      request.modelId === 'alibaba/wan-3.0' ||
      request.modelId === 'alibaba/wan-3.0-prime'
    ) {
      if (typeof args.promptExpansion !== 'boolean')
        issue(
          'invalid_value',
          'promptExpansion',
          'Wan 3.0 promptExpansion must be a boolean.',
          'boolean',
          String(args.promptExpansion),
        );
    } else if (args.promptExpansion === 'standard' || args.promptExpansion === 'fast') {
      issue(
        'invalid_value',
        'promptExpansion',
        'Unsupported promptExpansion value for this model.',
        'boolean,disabled,none,balanced,quality',
        String(args.promptExpansion),
      );
    }
  }
  if (request.modelId.startsWith('openai/gpt-image-') && args.size) {
    const { width, height } = args.size,
      area = width * height;
    if (
      width % 16 ||
      height % 16 ||
      width > 3840 ||
      height > 3840 ||
      area < 655360 ||
      area > 8294400 ||
      width / height < 1 / 3 ||
      width / height > 3
    )
      issue(
        'invalid_value',
        'size',
        'GPT Image dimensions require multiples of 16, edge <=3840, area 655360–8294400 and aspect between 1:3 and 3:1.',
      );
  }
  if (request.modelId.startsWith('minimax/h3-image') && args.size) {
    const { width, height } = args.size,
      area = width * height;
    if (area < 655_360 || area > 20_000_000 || width / height < 1 / 3 || width / height > 3)
      issue(
        'invalid_value',
        'size',
        'MiniMax H3 Image custom dimensions require area 655360–20000000 and aspect between 1:3 and 3:1.',
      );
  }
  if (request.modelId === 'bfl/flux-3-klein' && args.size) {
    const { width, height } = args.size;
    if (width < 256 || width > 4096 || height < 256 || height > 4096)
      issue(
        'invalid_value',
        'size',
        'FLUX 3 Klein custom dimensions require width and height between 256 and 4096.',
      );
  }
  if (request.modelId === 'fal/flux-3-max-video' && args.complexity === 'medium')
    issue(
      'invalid_value',
      'complexity',
      'FLUX 3 Max Video supports low or high complexity.',
      'low,high',
      args.complexity,
    );
  if (
    request.modelId === 'google/nano-banana-pro' &&
    args.thinkingLevel &&
    args.thinkingLevel !== 'high'
  )
    issue(
      'invalid_value',
      'thinkingLevel',
      'Nano Banana Pro supports high thinkingLevel only.',
      'high',
      args.thinkingLevel,
    );
  if (
    (request.modelId === 'google/nano-banana-2' ||
      request.modelId === 'google/nano-banana-2-lite') &&
    args.thinkingLevel === 'medium'
  )
    issue(
      'invalid_value',
      'thinkingLevel',
      'This Nano Banana variant supports minimal or high thinkingLevel.',
      'minimal,high',
      args.thinkingLevel,
    );
  if (request.modelId === 'bfl/flux-3-image' && args.outputFormat === 'webp')
    issue(
      'invalid_value',
      'outputFormat',
      'FLUX 3 Image supports PNG and JPEG output formats.',
      'png,jpeg',
      args.outputFormat,
    );
  if (
    (request.modelId === 'bytedance/seedream-5.0-pro' ||
      request.modelId === 'bytedance/seedream-5.0-flash') &&
    args.background === 'transparent' &&
    (request.operation !== 'image-edit' || refs.length !== 1 || args.outputFormat !== 'png')
  )
    issue(
      'incompatible_combination',
      'background',
      'Qualified Seedream transparency requires one image edit reference and explicit PNG output.',
    );
  if (
    definition.modality === 'image' &&
    args.outputFormat &&
    !['png', 'jpeg', 'webp'].includes(args.outputFormat)
  )
    issue(
      'invalid_value',
      'outputFormat',
      'Image operations support PNG, JPEG, and WebP output formats.',
      'png,jpeg,webp',
      args.outputFormat,
    );
  if (
    definition.modality === 'audio' &&
    args.outputFormat &&
    !['mp3', 'wav'].includes(args.outputFormat)
  )
    issue(
      'invalid_value',
      'outputFormat',
      'Audio generation supports MP3 and WAV output formats.',
      'mp3,wav',
      args.outputFormat,
    );
  if (definition.modality === '3d' && args.outputFormat && args.outputFormat !== 'glb')
    issue(
      'invalid_value',
      'outputFormat',
      '3D model operations output glTF 2.0 binary (.glb) format.',
      'glb',
      args.outputFormat,
    );
  if (
    (request.modelId === 'bytedance/seed-tts-3.0' || request.modelId.startsWith('elevenlabs/')) &&
    args.outputFormat &&
    args.outputFormat !== 'mp3'
  )
    issue(
      'invalid_value',
      'outputFormat',
      'This text-to-speech model supports MP3 output across its documented routes.',
      'mp3',
      args.outputFormat,
    );
  if (
    request.operation === 'background-remove' &&
    args.outputFormat &&
    !['png', 'webp'].includes(args.outputFormat)
  )
    issue(
      'invalid_value',
      'outputFormat',
      'Background removal requires an alpha-capable image format (PNG or WebP).',
      'png,webp',
      args.outputFormat,
    );
  if (
    request.modelId === 'clarity/clarity-upscaler' &&
    args.scale !== undefined &&
    (args.scale < 1 || args.scale > 4)
  )
    issue(
      'invalid_value',
      'scale',
      'Clarity Upscaler supports upscale factors between 1 and 4.',
      '1..4',
      args.scale,
    );
  if (
    (request.modelId === 'minimax/speech-02-hd' ||
      request.modelId === 'minimax/speech-2.8-hd' ||
      request.modelId === 'minimax/speech-2.8-turbo' ||
      request.modelId === 'alibaba/cosyvoice-v3-flash' ||
      request.modelId === 'alibaba/cosyvoice-v3-plus' ||
      request.modelId === 'bytedance/seed-tts-3.0' ||
      request.modelId === 'bytedance/seed-audio-1.5') &&
    args.speed !== undefined &&
    (args.speed < 0.5 || args.speed > 2)
  )
    issue(
      'invalid_value',
      'speed',
      'This text-to-speech model supports speaking speeds between 0.5 and 2.',
      '0.5..2',
      args.speed,
    );
  if (
    request.modelId === 'xai/grok-tts' &&
    args.speed !== undefined &&
    (args.speed < 0.7 || args.speed > 1.5)
  )
    issue(
      'invalid_value',
      'speed',
      'Grok TTS supports speaking speeds between 0.7 and 1.5.',
      '0.7..1.5',
      args.speed,
    );
  if (
    (request.modelId === 'elevenlabs/multilingual-v2' ||
      request.modelId === 'elevenlabs/turbo-v2.5' ||
      request.modelId === 'elevenlabs/flash-v2.5') &&
    args.speed !== undefined &&
    (args.speed < 0.7 || args.speed > 1.2)
  )
    issue(
      'invalid_value',
      'speed',
      'This ElevenLabs model supports speaking speeds between 0.7 and 1.2.',
      '0.7..1.2',
      args.speed,
    );
  if (args.size && args.aspectRatio)
    issue(
      'incompatible_combination',
      'size',
      'Choose exact dimensions or an aspect ratio, not both.',
    );
  if (args.size && args.resolution)
    issue(
      'incompatible_combination',
      'size',
      'Choose exact dimensions or a resolution tier, not both.',
    );
  if (
    request.modelId === 'google/nano-banana-3' &&
    args.background === 'transparent' &&
    args.outputFormat &&
    args.outputFormat !== 'png'
  )
    issue(
      'incompatible_combination',
      'outputFormat',
      'Nano Banana 3 transparent background output requires PNG format.',
      'png',
      args.outputFormat,
    );
  if (
    args.background === 'transparent' &&
    args.outputFormat &&
    !['png', 'webp'].includes(args.outputFormat)
  )
    issue(
      'incompatible_combination',
      'outputFormat',
      'Transparent output requires an alpha-capable format.',
    );
  if (request.webhookEvents?.length && !request.webhookUrl)
    issues.push({
      code: 'incompatible_combination',
      field: 'webhookEvents',
      message: 'webhookEvents requires webhookUrl to be set.',
    });
  return issues;
}
// The existing skill marks jobs with the project prefix or workflow tag.
// A caller may also pass the typed policy directly, including in dry runs.
export function reverseVideoPolicy(request: GenerationRequest) {
  if (request.reverseVideo) return request.reverseVideo;
  const project = request.metadata?.project;
  if (
    project?.startsWith('reverse-plan:') ||
    request.metadata?.tags?.workflow === 'reverse-video'
  ) {
    return { project: project ?? '' };
  }
  return undefined;
}

function reverseVideoIssues(request: GenerationRequest): GenerationIssue[] {
  const policy = reverseVideoPolicy(request);
  if (!policy) return [];
  const invalid = (field: string, message: string): GenerationIssue[] => [
    { field, code: 'invalid_value', message },
  ];
  if (
    !policy.project.trim() ||
    (request.metadata?.project && request.metadata.project !== policy.project)
  )
    return invalid(
      'reverseVideo.project',
      'Use one matching project for every Reverse Video job and render.',
    );
  if (request.previousJobId || request.input.draftJobId)
    return invalid(
      'reverseVideo',
      'Use a verified project asset instead of a continuation or draft in Reverse Video.',
    );
  const refs = collectGenerationAssets(request.input);
  const remote = refs.find((ref) => !ref.asset.assetKey);
  if (remote)
    return invalid(
      'input.' + remote.path,
      'Reverse Video requires private asset keys. Generate a new asset or register explicitly approved reuse.',
    );
  if (
    request.operation.includes('video') &&
    !refs.some((ref) => ref.type === 'image' || ref.type === 'video')
  )
    return invalid(
      'input',
      'Generate a clean image first, then animate it with image-to-video or reference-to-video.',
    );
  return [];
}
function canonicalizeAllowedValue(value: string, allowed: readonly string[] | undefined): string {
  if (!allowed?.length) return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (allowed.includes(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  return allowed.find((candidate) => candidate.toLowerCase() === lower) ?? value;
}

export function canonicalizeGenerationResolution(
  modelId: string,
  operation: Operation,
  resolution: string,
): string {
  const definition = getGenerationDefinition(modelId, operation);
  return canonicalizeAllowedValue(resolution, definition?.capabilities.resolutions);
}

const CANONICAL_OPERATION_SET = new Set<string>(generationOperations);

const OUTPUT_FORMAT_ALIASES: Readonly<Record<string, string>> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  webp: 'webp',
  mp4: 'mp4',
  mp3: 'mp3',
  wav: 'wav',
  glb: 'glb',
};

const CODEC_ALIASES: Readonly<Record<string, string>> = {
  auto: 'auto',
  h264: 'H264',
  h265: 'H265',
};

const LOWERCASE_ENUM_FIELDS: Readonly<Record<string, readonly string[]>> = {
  background: ['auto', 'opaque', 'transparent'],
  complexity: ['low', 'medium', 'high'],
  thinkingLevel: ['minimal', 'medium', 'high'],
  bitrateMode: ['standard', 'high'],
  geometryQuality: ['draft', 'standard', 'high', 'ultra'],
  topology: ['triangle', 'quad'],
  symmetry: ['off', 'auto', 'on'],
  pose: ['default', 'a-pose', 't-pose'],
  promptExpansion: ['disabled', 'none', 'balanced', 'quality', 'standard', 'fast'],
};

export function canonicalizeGenerationOperation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || CANONICAL_OPERATION_SET.has(trimmed)) return trimmed || raw;
  const candidate = trimmed.toLowerCase().replace(/[_\s]+/g, '-');
  return CANONICAL_OPERATION_SET.has(candidate) ? candidate : raw;
}

function canonicalizeResolutionValue(
  value: string,
  allowed: readonly string[] | undefined,
): string {
  if (!allowed?.length) return value;
  const direct = canonicalizeAllowedValue(value, allowed);
  if (direct !== value || allowed.includes(value)) return direct;
  const trimmed = value.trim();
  if (/^\d{3,4}$/.test(trimmed)) {
    const withP = `${trimmed}p`;
    const matched = allowed.find((candidate) => candidate.toLowerCase() === withP);
    if (matched) return matched;
  }
  return value;
}

const ASPECT_RATIO_SYNONYMS: Readonly<Record<string, string>> = {
  square: '1:1',
  landscape: '16:9',
  portrait: '9:16',
};

function canonicalizeAspectRatioValue(
  value: string,
  allowed: readonly string[] | undefined,
): string {
  if (!allowed?.length) return value;
  const direct = canonicalizeAllowedValue(value, allowed);
  if (direct !== value || allowed.includes(value)) return direct;
  const trimmed = value.trim();
  const lowered = trimmed.toLowerCase();
  if (Object.hasOwn(ASPECT_RATIO_SYNONYMS, lowered)) {
    const mapped = ASPECT_RATIO_SYNONYMS[lowered]!;
    const matched = allowed.find((candidate) => candidate.toLowerCase() === mapped.toLowerCase());
    if (matched) return matched;
  }
  const sepMatch = /^(\d+(?:\.\d+)?)\s*[x×/]\s*(\d+(?:\.\d+)?)$/i.exec(trimmed);
  if (sepMatch) {
    const colon = `${sepMatch[1]}:${sepMatch[2]}`;
    const matched = allowed.find((candidate) => candidate.toLowerCase() === colon.toLowerCase());
    if (matched) return matched;
  }
  return value;
}

function canonicalizeDurationValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (trimmed.toLowerCase() === 'auto') return 'auto';
  const match = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)?$/i.exec(trimmed);
  if (!match) return value;
  const numeric = Number(match[1]);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : value;
}

function canonicalizeSizeValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const match = /^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/i.exec(value);
  if (!match) return value;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return value;
  }
  return { width, height };
}

const INPUT_FIELD_ALIASES: Readonly<Record<string, string>> = {
  aspect_ratio: 'aspectRatio',
  output_format: 'outputFormat',
  format: 'outputFormat',
  negative_prompt: 'negativePrompt',
  first_frame: 'firstFrame',
  last_frame: 'lastFrame',
  source_video: 'sourceVideo',
  source_mesh: 'sourceMesh',
  draft_job_id: 'draftJobId',
  bitrate_mode: 'bitrateMode',
  thinking_level: 'thinkingLevel',
  prompt_expansion: 'promptExpansion',
  camera_fixed: 'cameraFixed',
  web_search: 'webSearch',
  num_images: 'count',
  num_outputs: 'count',
  n: 'count',
  generate_audio: 'audio',
  with_audio: 'audio',
  duration_seconds: 'duration',
  duration_sec: 'duration',
  seconds: 'duration',
  length: 'duration',
  voice_id: 'voice',
};

const BOOLEAN_INPUT_FIELDS = new Set<string>([
  'audio',
  'draft',
  'watermark',
  'cameraFixed',
  'webSearch',
]);

const SINGLE_ASSET_URL_FIELDS = new Set<string>([
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'sourceMesh',
]);

export function normalizeGenerationInputRaw(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const rawModelId = typeof record.modelId === 'string' ? record.modelId : '';
  const trimmedModelId = rawModelId.trim();
  const canonicalId = trimmedModelId ? canonicalModelId(trimmedModelId) : '';
  const rawOperation = typeof record.operation === 'string' ? record.operation : '';
  const canonicalOp = rawOperation ? canonicalizeGenerationOperation(rawOperation) : '';
  const rawInput = record.input;

  let nextRecord: Record<string, unknown> | undefined;
  if (trimmedModelId && trimmedModelId !== rawModelId) {
    nextRecord = { ...record, modelId: trimmedModelId };
  }
  if (canonicalOp && canonicalOp !== rawOperation) {
    nextRecord = { ...(nextRecord ?? record), operation: canonicalOp };
  }
  if (typeof record.routeId === 'string' && record.routeId.trim() !== record.routeId) {
    nextRecord = { ...(nextRecord ?? record), routeId: record.routeId.trim() };
  }

  if (
    !canonicalId ||
    !canonicalOp ||
    !rawInput ||
    typeof rawInput !== 'object' ||
    Array.isArray(rawInput)
  ) {
    return nextRecord ?? value;
  }
  const definition = getGenerationDefinition(canonicalId, canonicalOp as Operation);
  if (!definition) return nextRecord ?? value;
  const acceptedFields = new Set<string>([
    ...definition.commonArguments,
    ...definition.modelSpecificArguments,
  ]);
  let inputRecord = rawInput as Record<string, unknown>;
  let nextInput: Record<string, unknown> | undefined;
  const ensureMutableInput = () => {
    if (!nextInput) {
      nextInput = { ...inputRecord };
      inputRecord = nextInput;
    }
    return nextInput;
  };
  for (const [aliasKey, canonicalKey] of Object.entries(INPUT_FIELD_ALIASES)) {
    if (
      aliasKey in inputRecord &&
      inputRecord[aliasKey] !== undefined &&
      acceptedFields.has(canonicalKey) &&
      inputRecord[canonicalKey] === undefined
    ) {
      const target = ensureMutableInput();
      target[canonicalKey] = target[aliasKey];
      delete target[aliasKey];
    }
  }
  if (
    acceptedFields.has('size') &&
    inputRecord.size === undefined &&
    inputRecord.width !== undefined &&
    inputRecord.height !== undefined
  ) {
    const parseDimension = (raw: unknown): number | null => {
      if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
      if (typeof raw === 'string' && /^\s*\d{2,5}\s*$/.test(raw)) {
        const parsed = Number(raw.trim());
        return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
      }
      return null;
    };
    const width = parseDimension(inputRecord.width);
    const height = parseDimension(inputRecord.height);
    if (width !== null && height !== null) {
      const target = ensureMutableInput();
      target.size = { width, height };
      delete target.width;
      delete target.height;
    }
  }
  if ('image_size' in inputRecord && inputRecord.image_size !== undefined) {
    const rawImageSize = inputRecord.image_size;
    const isDimensionValue =
      (typeof rawImageSize === 'object' && rawImageSize !== null && !Array.isArray(rawImageSize)) ||
      (typeof rawImageSize === 'string' && canonicalizeSizeValue(rawImageSize) !== rawImageSize);
    const targetKey = isDimensionValue
      ? acceptedFields.has('size') && inputRecord.size === undefined
        ? 'size'
        : acceptedFields.has('resolution') && inputRecord.resolution === undefined
          ? 'resolution'
          : undefined
      : acceptedFields.has('resolution') && inputRecord.resolution === undefined
        ? 'resolution'
        : acceptedFields.has('size') && inputRecord.size === undefined
          ? 'size'
          : undefined;
    if (targetKey) {
      const target = ensureMutableInput();
      target[targetKey] = target.image_size;
      delete target.image_size;
    }
  }
  const setField = (key: string, nextVal: unknown) => {
    if (nextVal !== inputRecord[key]) {
      const target = ensureMutableInput();
      target[key] = nextVal;
    }
  };
  if (typeof inputRecord.count === 'string' && acceptedFields.has('count')) {
    const trimmedCount = inputRecord.count.trim();
    if (/^\d+$/.test(trimmedCount)) {
      setField('count', Number(trimmedCount));
    }
  }
  for (const boolField of BOOLEAN_INPUT_FIELDS) {
    if (!acceptedFields.has(boolField)) continue;
    const rawBool = inputRecord[boolField];
    if (typeof rawBool === 'string') {
      const lowered = rawBool.trim().toLowerCase();
      if (lowered === 'true') setField(boolField, true);
      else if (lowered === 'false') setField(boolField, false);
    }
  }
  for (const assetField of SINGLE_ASSET_URL_FIELDS) {
    if (!acceptedFields.has(assetField)) continue;
    const rawAsset = inputRecord[assetField];
    if (typeof rawAsset === 'string') {
      const trimmedUrl = rawAsset.trim();
      if (/^https:\/\/\S+$/i.test(trimmedUrl)) {
        setField(assetField, { url: trimmedUrl });
      }
    }
  }
  if (typeof inputRecord.resolution === 'string') {
    setField(
      'resolution',
      canonicalizeResolutionValue(inputRecord.resolution, definition.capabilities.resolutions),
    );
  }
  if (typeof inputRecord.quality === 'string') {
    setField(
      'quality',
      canonicalizeAllowedValue(inputRecord.quality, definition.capabilities.quality),
    );
  }
  if (typeof inputRecord.aspectRatio === 'string') {
    setField(
      'aspectRatio',
      canonicalizeAspectRatioValue(inputRecord.aspectRatio, definition.capabilities.aspectRatios),
    );
  }
  if (typeof inputRecord.duration === 'string') {
    setField('duration', canonicalizeDurationValue(inputRecord.duration));
  }
  if (typeof inputRecord.size === 'string' && acceptedFields.has('size')) {
    const parsedSize = canonicalizeSizeValue(inputRecord.size);
    if (parsedSize !== inputRecord.size) {
      setField('size', parsedSize);
    }
  }
  if (typeof inputRecord.outputFormat === 'string') {
    const mapped = OUTPUT_FORMAT_ALIASES[inputRecord.outputFormat.trim().toLowerCase()];
    if (mapped) setField('outputFormat', mapped);
  }
  if (typeof inputRecord.codec === 'string') {
    const mapped = CODEC_ALIASES[inputRecord.codec.trim().toLowerCase()];
    if (mapped) setField('codec', mapped);
  }
  for (const [field, allowedValues] of Object.entries(LOWERCASE_ENUM_FIELDS)) {
    const rawVal = inputRecord[field];
    if (typeof rawVal === 'string') {
      const lowered = rawVal.trim().toLowerCase();
      if (allowedValues.includes(lowered)) {
        setField(field, lowered);
      }
    }
  }
  if (!nextInput && !nextRecord) return value;
  return {
    ...(nextRecord ?? record),
    ...(nextInput ? { input: nextInput } : {}),
  };
}

export function validateGenerationInput(request: GenerationRequest): GenerationIssue[] {
  request = { ...request, modelId: canonicalModelId(request.modelId) };
  const definition = getGenerationDefinition(request.modelId, request.operation);
  return definition
    ? [...inputIssues(request, definition), ...reverseVideoIssues(request)]
    : [
        {
          code: 'unsupported_operation',
          field: 'operation',
          message: 'The exact model/operation has no registered generation schema.',
        },
      ];
}
export const generationSchema = envelopeSchema.superRefine((request, context) => {
  for (const issue of validateGenerationInput(request as GenerationRequest))
    context.addIssue({
      code: 'custom',
      path: issue.field.split('.'),
      message: issue.message,
      params: { generationIssue: issue },
    });
});
export function parseGenerationRequest(value: unknown): GenerationRequest {
  const result = envelopeSchema.safeParse(normalizeGenerationInputRaw(value));
  if (!result.success)
    throw new GenerationValidationError(
      result.error.issues.flatMap<GenerationIssue>((issue) =>
        issue.code === 'unrecognized_keys'
          ? issue.keys.map((key) => ({
              code: 'unsupported_argument' as const,
              field: [...issue.path, key].join('.'),
              message: 'Unknown argument is not part of the canonical schema.',
            }))
          : [
              {
                code: 'invalid_value' as const,
                field: issue.path.join('.'),
                message: issue.message,
              },
            ],
      ),
    );
  const parsed = {
    ...result.data,
    modelId: canonicalModelId(result.data.modelId),
  } as GenerationRequest;
  const definition = getGenerationDefinition(parsed.modelId, parsed.operation);
  if (!definition)
    throw new GenerationValidationError([
      {
        code: 'unsupported_operation',
        field: 'operation',
        message: 'The exact model/operation has no registered generation schema.',
      },
    ]);
  const normalized: GenerationRequest = {
    ...parsed,
    input: {
      ...(parsed.input.draftJobId ? {} : generationRequestDefaults(definition)),
      ...parsed.input,
      ...(parsed.input.draftJobId && !parsed.input.resolution ? { resolution: '1080p' } : {}),
    },
  };
  if (parsed.input.size) {
    if (!parsed.input.resolution) delete normalized.input.resolution;
    if (!parsed.input.aspectRatio) delete normalized.input.aspectRatio;
  }
  const issues = [...inputIssues(normalized, definition), ...reverseVideoIssues(normalized)];
  if (issues.length) throw new GenerationValidationError(issues);
  return normalized;
}
export function formatGenerationIssue(issue: GenerationIssue): string {
  const details: string[] = [];
  if (issue.limit !== undefined && String(issue.limit).trim() !== '') {
    const label =
      issue.code === 'too_many_references' || typeof issue.limit === 'number' ? 'limit' : 'allowed';
    details.push(`${label}: ${String(issue.limit)}`);
  }
  if (issue.received !== undefined && String(issue.received).trim() !== '') {
    details.push(`received: ${String(issue.received)}`);
  }
  if (details.length === 0) return `${issue.field}: ${issue.message}`;
  const base = `${issue.field}: ${issue.message}`.replace(/\.$/, '');
  return `${base} (${details.join('; ')})`;
}

export function formatGenerationValidationMessage(issues: readonly GenerationIssue[]): string {
  return issues.map(formatGenerationIssue).join('; ');
}

export class GenerationValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'invalid_generation';
  constructor(readonly issues: GenerationIssue[]) {
    super(formatGenerationValidationMessage(issues));
    this.name = 'GenerationValidationError';
  }
}
const argumentDescriptions: Partial<Record<keyof GenerationArguments, string>> = {
  prompt: 'Primary text description or script for the generation.',
  negativePrompt: 'Concepts or artifacts to avoid in the generated output.',
  firstFrame: 'Initial frame image conditioning the start of the video.',
  lastFrame: 'Ending frame image conditioning the final frame of the video.',
  sourceVideo: 'Source video asset for editing or extension.',
  sourceMesh: 'Source glTF 2.0 binary (.glb) 3D mesh asset for retexturing or rigging.',
  mask: 'PNG alpha mask image where transparent regions indicate areas to edit.',
  references: 'Ordered reference images, videos, audio clips, PDF documents, or 3D meshes.',
  duration: 'Target output clip duration in seconds, or auto where supported.',
  resolution: 'Output resolution tier (for example 720p, 1080p, 1K, or 2K).',
  size: 'Exact output pixel dimensions (width × height), mutually exclusive with resolution and aspectRatio.',
  aspectRatio: 'Output aspect ratio, auto, or source to preserve input proportions.',
  count: 'Number of output variations to generate in one request.',
  quality: 'Model quality or fidelity tier.',
  outputFormat: 'Container or image format for the generated output.',
  outputCompression: 'Lossy compression level (0–100) for JPEG or WebP outputs.',
  background: 'Background handling mode (auto, opaque, or transparent).',
  complexity: 'Model reasoning or visual complexity level.',
  seed: 'Deterministic random seed (-1 or unset for random).',
  audio: 'Generate synchronized native audio alongside video.',
  draft: 'Generate a lower-cost 480p preview draft before 1080p finalization.',
  draftJobId:
    'Owned completed draft job ID (Seedance 2.5 or Kling 4.5 Preview) to finalize at 1080p (inherits duration, aspectRatio, audio, and source media from the draft).',
  codec: 'Video encoding codec (auto, H264, or H265).',
  bitrateMode: 'Video bitrate target mode (standard or high).',
  promptExpansion: 'Prompt enhancement setting to expand or enrich the input prompt.',
  thinkingLevel: 'Visual reasoning depth for Nano Banana models.',
  systemPrompt: 'System-level style or voice delivery instructions.',
  grounding: 'Enable web search grounding during generation.',
  targetLanguage: 'Target language code for translating English or Chinese speech.',
  targetAudio: 'Target audio track for synchronization or voice reference.',
  layers: 'Number of decomposed image layers to output.',
  strength: 'Transformation strength relative to the source input (0–1).',
  keyframes: 'Ordered or timed keyframe images anchoring intermediate video moments.',
  shots: 'Ordered multi-shot prompts and durations for multi-scene video generation.',
  elements: 'Reusable subject or character elements referenced by @Element tags in the prompt.',
  promptExtend: 'Automatically expand and refine the prompt.',
  thinking: 'Enable model chain-of-thought visual planning before generation.',
  scale: 'Upscaling multiplier applied to the source image dimensions.',
  voice: 'Speaker voice preset or custom voice ID for text-to-speech.',
  speed: 'Speaking rate multiplier for text-to-speech.',
  geometryQuality: '3D geometry fidelity tier (draft, standard, high, or ultra where supported).',
  topology: '3D mesh polygon topology (triangle or quad where supported for .glb output).',
  faceCount: 'Target polygon face budget for 3D mesh generation.',
  texture: 'Generate surface textures (set false for untextured white-mesh geometry only).',
  pbr: 'Generate PBR metallic, roughness, and normal material maps.',
  textureResolution: 'Texture atlas resolution for 3D generation or retexturing (512–8192).',
  symmetry: 'Mesh symmetry enforcement mode (off, auto, or on).',
  pose: 'Character rest pose hint (default, a-pose, or t-pose) for rig-ready humanoids.',
  maxDurationSeconds:
    'Hard server-enforced active duration ceiling in seconds for interactive world sessions (bounds wallet hold; unused time is refunded on stop).',
  worldPreset: 'Optional built-in world environment or game preset identifier.',
};

/** Only these have a supplier with levels of prompt expansion. The others can turn it on or off. */
const promptExpansionLevelModels = new Set(['minimax/h3', 'minimax/h3-max', 'fal/h3-max-turbo']);

let cachedArgumentJsonSchema: Record<string, unknown> | undefined;
function baseArgumentJsonSchema(): Record<string, unknown> {
  cachedArgumentJsonSchema ??= z.toJSONSchema(generationArgumentSchema) as Record<string, unknown>;
  return structuredClone(cachedArgumentJsonSchema);
}
export function getGenerationSchema(
  modelId: string,
  operation: Operation,
): Record<string, unknown> | undefined {
  modelId = canonicalModelId(modelId);
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition) return undefined;
  const caps = definition.capabilities;
  const keys = new Set([...definition.commonArguments, ...definition.modelSpecificArguments]);
  if (!caps.frames.first) keys.delete('firstFrame');
  if (!caps.frames.last) keys.delete('lastFrame');
  const json = baseArgumentJsonSchema();
  const all = json.properties as Record<string, Record<string, unknown>>;
  const properties: Record<string, Record<string, unknown>> = Object.fromEntries(
    [...keys].map((key) => [
      key,
      {
        ...all[key],
        ...(argumentDescriptions[key] ? { description: argumentDescriptions[key] } : {}),
        ...(key in definition.defaults ? { default: definition.defaults[key] } : {}),
      },
    ]),
  );
  const supportsDraftJobContinuation =
    supportsDraftFinalizationModel(modelId) && keys.has('draftJobId');
  const conditionalDraftPrompt =
    supportsDraftJobContinuation &&
    definition.promptRequired &&
    (operation === 'text-to-video' || operation === 'video-edit' || operation === 'video-extend');
  const required = definition.promptRequired && !conditionalDraftPrompt ? ['prompt'] : [];
  const nonempty = (field: 'references' | 'elements' | 'keyframes') => ({
    required: [field],
    properties: { [field]: { minItems: 1 } },
  });
  const frames = [
    ...(keys.has('firstFrame') ? [{ required: ['firstFrame'] }] : []),
    ...(caps.frames.lastOnly && keys.has('lastFrame') ? [{ required: ['lastFrame'] }] : []),
    ...(keys.has('keyframes') ? [nonempty('keyframes')] : []),
  ];
  const allOf: Record<string, unknown>[] = [
    { not: { required: ['size', 'resolution'] } },
    { not: { required: ['size', 'aspectRatio'] } },
  ];
  if (conditionalDraftPrompt) {
    allOf.push({
      anyOf: [
        {
          required: ['prompt'],
          properties: {
            prompt: { minLength: 1, pattern: /\S/.source },
          },
        },
        { required: ['draftJobId'] },
      ],
    });
  } else if (definition.promptRequired) {
    properties.prompt = { ...properties.prompt, minLength: 1, pattern: /\S/.source };
  }
  if (operation === 'code-to-video') {
    if (!definition.promptRequired) required.push('script');
    properties.script = {
      ...properties.script,
      ...(definition.promptRequired ? {} : { minLength: 1, pattern: /\S/.source }),
      description: definition.promptRequired
        ? 'Optional Blender Python script to change. The prompt then says what to change.'
        : 'Blender Python script that builds the scene, its camera and its animation. OpenGen sets the size, the length and the render engine.',
    };
    if (properties.prompt && definition.promptMaximum !== null)
      properties.prompt = { ...properties.prompt, maxLength: definition.promptMaximum };
    properties.resolution = { ...properties.resolution, enum: caps.resolutions };
    if (caps.duration)
      properties.duration = {
        type: 'integer',
        minimum: caps.duration.minimum,
        maximum: caps.duration.maximum,
        default: definition.defaults.duration,
        description: 'Length of the video in whole seconds.',
      };
  }
  if (isAudioTask(operation)) {
    if (properties.prompt)
      properties.prompt = { ...properties.prompt, description: audioOperationNotes[operation] };
    if (operation === 'voice-design') {
      required.push('systemPrompt');
      properties.systemPrompt = {
        ...properties.systemPrompt,
        minLength: 1,
        pattern: '\\S',
        description: 'Describe the desired voice timbre, accent and delivery.',
      };
    }
    if (operation === 'video-translation') required.push('targetLanguage');
    if (operation === 'video-translation' || operation === 'video-dubbing')
      required.push('sourceVideo');
  }
  if (modelId === 'xai/grok-tts' && properties.voice)
    properties.voice = {
      ...properties.voice,
      description:
        'Choose a preset or use an authorized custom voice ID on the direct xAI route with an account that owns the voice.',
    };
  if (properties.sourceVideo && isAudioTask(operation))
    properties.sourceVideo = {
      ...properties.sourceVideo,
      description: audioOperationNotes[operation],
    };
  if (operation === 'text-to-audio')
    properties.prompt = {
      ...properties.prompt,
      description:
        'Describe dialogue, music, sound effects or ambience. Request one mixed track or run a separate generation for each layer.',
    };
  if (properties.aspectRatio && caps.aspectRatios.length)
    properties.aspectRatio = { ...properties.aspectRatio, enum: caps.aspectRatios };
  if (properties.promptExpansion) {
    if (modelId === 'bytedance/seedream-5.0-pro') {
      properties.promptExpansion = {
        type: 'string',
        enum: ['standard', 'fast'],
        description: 'Prompt enhancement mode (standard or fast).',
      };
    } else if (modelId === 'alibaba/wan-3.0' || modelId === 'alibaba/wan-3.0-prime') {
      properties.promptExpansion = {
        type: 'boolean',
        description: 'Automatically expand and enrich the prompt before video generation.',
      };
    } else {
      properties.promptExpansion = {
        oneOf: [
          { type: 'boolean' },
          {
            type: 'string',
            enum: [
              'disabled',
              'none',
              ...(promptExpansionLevelModels.has(modelId) ? ['balanced', 'quality'] : []),
            ],
          },
        ],
        description: properties.promptExpansion.description ?? argumentDescriptions.promptExpansion,
      };
    }
  }
  if (
    properties.thinking &&
    (modelId === 'alibaba/wan-3.0' || modelId === 'alibaba/wan-3.0-prime')
  ) {
    properties.thinking = {
      type: 'boolean',
      description: 'Enable Wan 3.0 chain-of-thought visual planning (thinking).',
    };
  }
  if (properties.complexity && modelId === 'fal/flux-3-max-video')
    properties.complexity = { ...properties.complexity, enum: ['low', 'high'] };
  if (properties.thinkingLevel && modelId === 'google/nano-banana-pro')
    properties.thinkingLevel = { ...properties.thinkingLevel, enum: ['high'] };
  if (
    properties.thinkingLevel &&
    (modelId === 'google/nano-banana-2' || modelId === 'google/nano-banana-2-lite')
  )
    properties.thinkingLevel = { ...properties.thinkingLevel, enum: ['minimal', 'high'] };
  if (properties.scale && modelId === 'clarity/clarity-upscaler')
    properties.scale = { ...properties.scale, minimum: 1, maximum: 4 };
  if (
    properties.speed &&
    (modelId === 'minimax/speech-02-hd' ||
      modelId === 'minimax/speech-2.8-hd' ||
      modelId === 'minimax/speech-2.8-turbo' ||
      modelId === 'alibaba/cosyvoice-v3-flash' ||
      modelId === 'alibaba/cosyvoice-v3-plus' ||
      modelId === 'bytedance/seed-tts-3.0' ||
      modelId === 'bytedance/seed-audio-1.5')
  )
    properties.speed = { ...properties.speed, minimum: 0.5, maximum: 2 };
  if (properties.speed && modelId === 'xai/grok-tts')
    properties.speed = { ...properties.speed, minimum: 0.7, maximum: 1.5 };
  if (
    properties.speed &&
    (modelId === 'elevenlabs/multilingual-v2' ||
      modelId === 'elevenlabs/turbo-v2.5' ||
      modelId === 'elevenlabs/flash-v2.5')
  )
    properties.speed = { ...properties.speed, minimum: 0.7, maximum: 1.2 };
  if (properties.outputFormat) {
    if (modelId === 'bfl/flux-3-image')
      properties.outputFormat = { ...properties.outputFormat, enum: ['png', 'jpeg'] };
    else if (modelId === 'bytedance/seed-tts-3.0' || modelId.startsWith('elevenlabs/'))
      properties.outputFormat = { ...properties.outputFormat, enum: ['mp3'] };
    else if (definition.modality === 'audio')
      properties.outputFormat = { ...properties.outputFormat, enum: ['mp3', 'wav'] };
    else if (definition.modality === '3d')
      properties.outputFormat = { ...properties.outputFormat, enum: ['glb'] };
    else if (operation === 'background-remove')
      properties.outputFormat = { ...properties.outputFormat, enum: ['png', 'webp'] };
    else if (definition.modality === 'image')
      properties.outputFormat = { ...properties.outputFormat, enum: ['png', 'jpeg', 'webp'] };
  }
  if (properties.geometryQuality && caps.geometryQuality?.length)
    properties.geometryQuality = { ...properties.geometryQuality, enum: caps.geometryQuality };
  if (properties.topology && caps.topology?.length)
    properties.topology = { ...properties.topology, enum: caps.topology };
  if (properties.faceCount && caps.faceCount)
    properties.faceCount = {
      ...properties.faceCount,
      minimum: caps.faceCount.minimum,
      maximum: caps.faceCount.maximum,
    };
  if (properties.textureResolution && caps.textureResolution?.length)
    properties.textureResolution = {
      ...properties.textureResolution,
      enum: caps.textureResolution,
    };
  if (properties.symmetry && caps.symmetry?.length)
    properties.symmetry = { ...properties.symmetry, enum: caps.symmetry };
  if (properties.pose && caps.pose?.length)
    properties.pose = { ...properties.pose, enum: caps.pose };
  if (properties.maxDurationSeconds && caps.session)
    properties.maxDurationSeconds = {
      ...properties.maxDurationSeconds,
      minimum: caps.session.minBillableSeconds,
      maximum: caps.session.maxDurationSeconds,
    };
  if (properties.references) {
    const reference = properties.references.items as Record<string, unknown>;
    const fields = reference.properties as Record<string, unknown>;
    const maximum = caps.references.totalMaximum ?? 50;
    const limits = Object.entries(caps.references.maximum)
      .filter(([, maximum]) => maximum !== undefined)
      .map(([type, maxContains]) => ({
        contains: { required: ['type'], properties: { type: { const: type } } },
        minContains: 0,
        maxContains,
      }));
    properties.references = {
      ...properties.references,
      ...(isAudioTask(operation)
        ? {
            description:
              operation === 'video-dubbing'
                ? 'Optionally add up to six authorized audio samples to guide the performance.'
                : audioOperationNotes[operation],
          }
        : {}),
      ...(modelId === seedAudioId && !isAudioTask(operation)
        ? {
            description:
              'Use up to six authorized audio clips or one image. Audio and image references cannot be combined.',
            not: {
              allOf: ['audio', 'image'].map((type) => ({
                contains: { required: ['type'], properties: { type: { const: type } } },
              })),
            },
          }
        : {}),
      maxItems: Math.min(properties.references.maxItems as number, maximum),
      items: { ...reference, properties: { ...fields, type: { enum: caps.references.types } } },
      // A missing per-type maximum stays unknown; the total array bound still enforces the model cap (default 50).
      ...(limits.length ? { allOf: limits } : {}),
    };
  }
  if (properties.keyframes) {
    const frame = properties.keyframes.items as Record<string, unknown>;
    properties.keyframes = {
      ...properties.keyframes,
      maxItems: Math.min(properties.keyframes.maxItems as number, caps.frames.keyframesMaximum),
      ...(caps.frames.timed
        ? {}
        : {
            items: {
              ...frame,
              properties: { ...(frame.properties as object), at: { enum: ['start', 'end'] } },
            },
          }),
    };
  }
  if (properties.audio && caps.audio === 'always-on')
    properties.audio = { ...properties.audio, const: true };
  if (properties.count)
    properties.count = {
      ...properties.count,
      ...(caps.countMaximum === 1 ? { const: 1 } : {}),
      maximum: caps.countMaximum,
    };
  if (supportsDraftJobContinuation) {
    const immutableWhenFinalizing = [
      ...(isKling45Preview(modelId) ? ['prompt'] : []),
      'draft',
      'duration',
      'aspectRatio',
      'audio',
      'bitrateMode',
      'seed',
      'firstFrame',
      'lastFrame',
      'references',
      'sourceVideo',
    ].filter((field) => keys.has(field as keyof GenerationArguments));
    allOf.push({
      if: { required: ['draftJobId'] },
      then: {
        properties: {
          resolution: { enum: ['1080p'] },
        },
        ...(immutableWhenFinalizing.length
          ? {
              not: {
                anyOf: immutableWhenFinalizing.map((field) => ({ required: [field] })),
              },
            }
          : {}),
      },
    });
    if (isKling45Preview(modelId) && keys.has('draft')) {
      allOf.push({
        if: {
          required: ['draft'],
          properties: { draft: { const: true } },
        },
        then: {
          required: ['resolution'],
          properties: { resolution: { enum: ['480p'] } },
        },
      });
    }
  }
  if (operation === 'image-to-video') {
    if (
      keys.has('firstFrame') &&
      !caps.frames.lastOnly &&
      !keys.has('keyframes') &&
      !supportsDraftJobContinuation
    )
      required.push('firstFrame');
    else
      allOf.push({
        anyOf: [...frames, ...(supportsDraftJobContinuation ? [{ required: ['draftJobId'] }] : [])],
      });
  }
  if (keys.has('lastFrame') && !caps.frames.lastOnly && !required.includes('firstFrame'))
    allOf.push({ if: { required: ['lastFrame'] }, then: { required: ['firstFrame'] } });
  if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'background-remove' ||
    operation === 'image-to-3d'
  ) {
    required.push('references');
    properties.references = { ...properties.references, minItems: 1 };
  }
  if (['voice-cloning', 'image-to-audio', 'audio-separation'].includes(operation)) {
    required.push('references');
    properties.references = { ...properties.references, minItems: 1 };
  }
  if (operation === '3d-retexture') {
    required.push('sourceMesh');
    if (keys.has('prompt') && keys.has('references')) {
      allOf.push({
        anyOf: [
          {
            required: ['prompt'],
            properties: { prompt: { minLength: 1, pattern: /\S/.source } },
          },
          nonempty('references'),
        ],
      });
    } else if (keys.has('references')) {
      required.push('references');
      properties.references = { ...properties.references, minItems: 1 };
    }
  }
  if (operation === '3d-rig') {
    required.push('sourceMesh');
  }
  if (operation === 'reference-to-video')
    allOf.push({
      anyOf: [
        ...(keys.has('references') ? [nonempty('references')] : []),
        ...(keys.has('elements') ? [nonempty('elements')] : []),
        ...(supportsDraftJobContinuation ? [{ required: ['draftJobId'] }] : []),
      ],
    });
  if (
    (isHappyWan(modelId) || isMuseVideo2(modelId)) &&
    (operation === 'video-edit' || operation === 'video-extend')
  ) {
    required.push('sourceVideo');
  }
  if (isSeedance25Or26(modelId) && (operation === 'video-edit' || operation === 'video-extend')) {
    if (supportsDraftJobContinuation) {
      allOf.push({
        anyOf: [{ required: ['sourceVideo'] }, { required: ['draftJobId'] }],
      });
    } else {
      required.push('sourceVideo');
    }
  }
  if (keys.has('mask'))
    allOf.push({
      if: { required: ['mask'] },
      then: {
        required: ['references'],
        properties: {
          references: {
            contains: { required: ['type'], properties: { type: { const: 'image' } } },
            minContains: 1,
          },
        },
      },
    });
  return {
    ...json,
    allOf,
    properties,
    required,
    'x-opengen': {
      modelId,
      operation,
      capabilities: caps,
      notices: [
        ...definition.notices,
        ...(['video-edit', 'video-extend'].includes(operation)
          ? [
              isHappyWan(modelId)
                ? 'HappyWan video editing and extension require an explicit input.sourceVideo asset; previousJobId continuation is not supported.'
                : isMuseVideo2(modelId)
                  ? 'Muse Video 2 video editing and extension require an explicit input.sourceVideo asset; previousJobId continuation is not supported.'
                  : isSeedance25Or26(modelId)
                    ? supportsDraftJobContinuation
                      ? 'Seedance 2.5 video editing and extension require input.sourceVideo or an owned input.draftJobId; previousJobId continuation is not supported.'
                      : isSeedance26(modelId)
                        ? 'Seedance 2.6 video editing and extension require an explicit input.sourceVideo asset; previousJobId continuation is not supported.'
                        : 'Seedance 2.5 Flash video editing and extension require an explicit input.sourceVideo asset; previousJobId continuation is not supported.'
                    : 'This schema describes input arguments only. The full request requires input.sourceVideo or an owned top-level previousJobId; continuation ownership, model and original deployment are checked by the executor.',
            ]
          : []),
        ...(caps.aspectRatios.includes('source')
          ? [
              'aspectRatio source requires source media or an owned top-level previousJobId. An arguments-only schema cannot validate that outer request context.',
            ]
          : []),
        'Runtime validation also checks model-specific combinations, media contents and regional route restrictions.',
      ],
      sources: definition.sources,
    },
  };
}

// Per-operation support mirrors each adapter's inputFields; covered by a catalog-wide parity test.
export function routeSupportsWatermark(route: Route, operation: Operation): boolean {
  if (!route.operations.includes(operation)) return false;
  const model = canonicalModelId(route.modelId);
  const adapter = route.adapter;
  switch (model) {
    case 'bytedance/seedance-2.6':
      return adapter === 'byteplus' || adapter === 'pika';
    case 'bytedance/seedance-2.5':
    case 'bytedance/seedance-2.5-flash':
    case 'bytedance/seedance-2.0':
    case 'bytedance/seedance-2.0-fast':
    case 'bytedance/seedance-2.0-mini':
      return (
        adapter === 'byteplus' ||
        adapter === 'pika' ||
        (adapter === 'replicate' && model === 'bytedance/seedance-2.5') ||
        (adapter === 'atlascloud' && route.deploymentId !== 'atlascloud-us')
      );
    case 'bytedance/seedance-1.0-pro':
    case 'bytedance/seedance-1.0-pro-fast':
    case 'bytedance/seed-audio-1.5':
    case 'bytedance/seedream-4.0':
    case 'bytedance/seedream-4.5':
      return adapter === 'byteplus';
    case 'bytedance/seedream-5.0-lite':
    case 'bytedance/seedream-5.0-flash':
    case 'bytedance/seedream-5.0-pro':
    case 'bytedance/seedream-5.5':
      return adapter === 'byteplus' || adapter === 'fal';
    case 'kling/kling-4.5-preview':
      return adapter === 'kling' || adapter === 'pika';
    case 'kling/kling-4.0':
      return (
        adapter === 'kling' ||
        (adapter === 'pika' &&
          (operation === 'image-to-video' || operation === 'reference-to-video'))
      );
    case 'kling/kling-4.0-flash':
    case 'kling/kling-image-4.0':
      return adapter === 'kling';
    case 'alibaba/happy-wan':
    case 'alibaba/happy-wan-prime':
      return adapter === 'alibaba' || adapter === 'pika' || adapter === 'atlascloud';
    case 'alibaba/wan-3.0':
    case 'alibaba/wan-3.0-prime':
      return adapter === 'alibaba' || adapter === 'pika';
    case 'alibaba/happy-horse-1.1':
    case 'qwen/image-2.1-turbo':
    case 'alibaba/qwen-image-2.1-pro':
    case 'alibaba/qwen-image-3.0-pro':
      return adapter === 'alibaba';
    case 'minimax/h3':
      return adapter === 'pika' && operation !== 'video-edit' && operation !== 'video-extend';
    default:
      return false;
  }
}

export function validateRouteInput(request: GenerationRequest, route: Route): GenerationIssue[] {
  request = { ...request, modelId: canonicalModelId(request.modelId) };
  const nativeOverride =
    route.adapter === 'minimax' && request.modelId === 'minimax/h3-max'
      ? operationDefinition(request.modelId, request.operation, nativeH3MaxDefinition)
      : route.adapter === 'minimax' && request.modelId === 'minimax/h3'
        ? operationDefinition(request.modelId, request.operation, nativeH3Definition)
        : undefined;
  const issues = nativeOverride
    ? inputIssues(request, nativeOverride)
    : validateGenerationInput(request);
  if (canonicalModelId(route.modelId) !== request.modelId)
    issues.push({
      code: 'route_model_mismatch',
      field: 'modelId',
      message: 'The route serves a different exact variant.',
    });
  if (!route.operations.includes(request.operation))
    issues.push({
      code: 'unsupported_operation',
      field: 'operation',
      message: 'This regional route does not advertise the operation.',
    });
  const args = request.input;
  if (
    args.watermark !== undefined &&
    !routeSupportsWatermark(route, request.operation) &&
    !issues.some((issue) => issue.field === 'input.watermark')
  ) {
    issues.push({
      code: 'unsupported_argument',
      field: 'input.watermark',
      message:
        'This provider route does not support watermark configuration. Omit watermark or choose a supporting route.',
    });
  }
  const supplierIssues = routeInputRuleIssues(request, route);
  const allowedResolutions = routeResolutionsForOperation(route, request.operation);
  const runwaySeedanceVideoTransform =
    isSeedance25Or26(request.modelId) &&
    route.adapter === 'runway' &&
    (request.operation === 'video-edit' || request.operation === 'video-extend');
  const runwaySeedanceDraftResAllowed =
    runwaySeedanceVideoTransform &&
    request.modelId === 'bytedance/seedance-2.5' &&
    ((args.draft === true && args.resolution === '480p') ||
      (Boolean(args.draftJobId) && args.resolution === '1080p'));
  if (
    args.resolution &&
    !allowedResolutions.includes(args.resolution) &&
    !runwaySeedanceDraftResAllowed &&
    // The supplier's own reason says more, for example that an edit keeps the resolution.
    !supplierIssues.some(({ field }) => field === 'input.resolution')
  )
    issues.push({
      code: 'unsupported_resolution',
      field: 'input.resolution',
      message: runwaySeedanceVideoTransform
        ? isSeedance26(request.modelId)
          ? 'Runway Seedance 2.6 video-edit and video-extend derive output resolution from the source video (720p or 1080p); omit resolution, or route via BytePlus, Pika, or fal to select an output resolution.'
          : 'Runway Seedance 2.5 video-edit and video-extend derive output resolution from the source video; omit resolution (or use draft: true at 480p on Seedance 2.5), or route via Pika to select an output resolution.'
        : 'The route does not support the requested resolution.',
      received: args.resolution,
      limit: allowedResolutions.join(','),
    });
  const falMax = request.modelId === 'minimax/h3-max' && route.adapter === 'fal';
  const falH3 = request.modelId === 'minimax/h3' && route.adapter === 'fal';
  const allowedDurations = routeDurationsForOperation(route, request.operation);
  if (typeof args.duration === 'number' && !falMax && !allowedDurations.includes(args.duration))
    issues.push({
      code: 'unsupported_duration',
      field: 'input.duration',
      message: 'The route does not support the requested duration.',
      received: args.duration,
    });
  if ((falMax || falH3) && (args.references?.length ?? 0) > 12)
    issues.push({
      code: 'too_many_references',
      field: 'input.references',
      message: 'This fal endpoint supports at most 12 combined references.',
      limit: 12,
      received: args.references!.length,
    });
  // These documented native APIs expose strict frame or omni modes, never a silent merge.
  if (
    (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
    request.input.references?.length &&
    (args.firstFrame || args.lastFrame || args.keyframes?.length)
  )
    issues.push({
      code: 'incompatible_combination',
      field: 'input.references',
      message: 'This provider prohibits combining strict frames with references.',
    });
  if (
    (route.adapter === 'runway' || route.adapter === 'replicate') &&
    (request.modelId === 'alibaba/wan-3.0' || request.modelId === 'alibaba/wan-3.0-prime') &&
    args.duration === 'auto'
  ) {
    issues.push({
      code: 'unsupported_duration',
      field: 'input.duration',
      message: `${route.adapter === 'runway' ? 'Runway' : 'Replicate'} Wan 3.0 routes require an integer duration from 2 through 30 seconds.`,
      received: 'auto',
    });
  }
  if ((route.adapter === 'runway' || route.adapter === 'replicate') && args.mask !== undefined) {
    issues.push({
      code: 'unsupported_argument',
      field: 'input.mask',
      message: `${route.adapter === 'runway' ? 'Runway' : 'Replicate'} image editing does not support mask images.`,
    });
  }
  if (isSeedance26(request.modelId) && route.adapter === 'byteplus') {
    for (const field of ['codec', 'bitrateMode'] as const) {
      if (args[field] !== undefined)
        issues.push({
          code: 'unsupported_argument',
          field: `input.${field}`,
          message: `BytePlus Seedance 2.6 does not support ${field}.`,
        });
    }
    if (args.seed !== undefined && (args.seed < 0 || args.seed > 2_147_483_647))
      issues.push({
        code: 'invalid_value',
        field: 'input.seed',
        message: 'BytePlus Seedance 2.6 seed must be an integer from 0 through 2,147,483,647.',
        limit: '0..2147483647',
        received: args.seed,
      });
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      issues.push({
        code: 'invalid_value',
        field: 'input.outputFormat',
        message: 'BytePlus Seedance 2.6 outputs MP4 through OpenGen.',
        limit: 'mp4',
        received: args.outputFormat,
      });
    if (args.count !== undefined && args.count !== 1)
      issues.push({
        code: 'invalid_value',
        field: 'input.count',
        message: 'BytePlus Seedance 2.6 returns one video per job.',
        limit: 1,
        received: args.count,
      });
  }
  if (isSeedance26(request.modelId) && route.adapter === 'fal') {
    if (
      args.seed !== undefined &&
      (request.operation === 'text-to-video' || request.operation === 'image-to-video')
    )
      issues.push({
        code: 'unsupported_argument',
        field: 'input.seed',
        message:
          'fal Seedance 2.6 exposes seed only on reference-to-video, video-edit, and video-extend.',
      });
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      issues.push({
        code: 'invalid_value',
        field: 'input.outputFormat',
        message: 'fal Seedance 2.6 outputs MP4 through OpenGen.',
        limit: 'mp4',
        received: args.outputFormat,
      });
    if (args.count !== undefined && args.count !== 1)
      issues.push({
        code: 'invalid_value',
        field: 'input.count',
        message: 'fal Seedance 2.6 returns one video per job.',
        limit: 1,
        received: args.count,
      });
  }
  if (isSeedance25Or26(request.modelId) && route.adapter === 'pika') {
    const pikaLabel = isSeedance26(request.modelId) ? 'Pika Seedance 2.6' : 'Pika Seedance 2.5';
    if (args.codec !== undefined)
      issues.push({
        code: 'unsupported_argument',
        field: 'input.codec',
        message: `${pikaLabel} does not support codec selection.`,
      });
    if (!args.draftJobId) {
      if (!(args.prompt ?? '').trim())
        issues.push({
          code: 'required_argument',
          field: 'input.prompt',
          message: `${pikaLabel} requires a non-empty prompt.`,
        });
      if ((args.prompt ?? '').length > 30_000)
        issues.push({
          code: 'invalid_value',
          field: 'input.prompt',
          message: `${pikaLabel} limits prompts to 30,000 characters.`,
          limit: 30_000,
          received: (args.prompt ?? '').length,
        });
    }
    if (args.seed !== undefined && (args.seed < 0 || args.seed > 2_147_483_647))
      issues.push({
        code: 'invalid_value',
        field: 'input.seed',
        message: `${pikaLabel} seed must be an integer from 0 through 2,147,483,647.`,
        limit: '0..2147483647',
        received: args.seed,
      });
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      issues.push({
        code: 'invalid_value',
        field: 'input.outputFormat',
        message: `${pikaLabel} outputs MP4.`,
        limit: 'mp4',
        received: args.outputFormat,
      });
    if (
      request.operation === 'image-to-video' &&
      !args.draftJobId &&
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto'
    )
      issues.push({
        code: 'invalid_value',
        field: 'input.aspectRatio',
        message: `${pikaLabel} image-to-video preserves source aspect ratio.`,
        limit: 'source|auto',
        received: args.aspectRatio,
      });
    if (request.operation === 'video-extend' && !args.draftJobId && args.duration === 'auto')
      issues.push({
        code: 'unsupported_duration',
        field: 'input.duration',
        message: `${pikaLabel} video-extend requires an explicit integer duration from 4 through 30 seconds rather than auto.`,
        limit: '4..30',
        received: args.duration,
      });
    if (args.count !== undefined && args.count !== 1)
      issues.push({
        code: 'invalid_value',
        field: 'input.count',
        message: `${pikaLabel} returns one video per job.`,
        limit: 1,
        received: args.count,
      });
  }
  if (
    request.modelId.startsWith('bytedance/seedance-2.') &&
    request.operation === 'image-to-video' &&
    (route.adapter === 'byteplus' ||
      route.adapter === 'fal' ||
      route.adapter === 'pika' ||
      route.adapter === 'replicate') &&
    args.aspectRatio &&
    args.aspectRatio !== 'source' &&
    !(route.adapter === 'pika' && args.aspectRatio === 'auto')
  ) {
    issues.push({
      code: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
      message: `${route.adapter} Seedance image-to-video preserves source aspect ratio; use aspectRatio "source".`,
      limit: 'source',
      received: args.aspectRatio,
    });
  }
  if (request.modelId.startsWith('bytedance/seedance-2.') && route.adapter === 'runway') {
    if (!args.draftJobId && request.operation === 'image-to-video' && args.aspectRatio === 'auto')
      issues.push({
        code: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
        message:
          'Runway Seedance image-to-video keeps the shape of firstFrame. Set aspectRatio to source.',
        limit: 'source',
        received: args.aspectRatio,
      });
    if (
      !args.draftJobId &&
      (request.operation === 'text-to-video' || request.operation === 'reference-to-video') &&
      args.aspectRatio === 'auto'
    )
      issues.push({
        code: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
        message:
          'Runway Seedance requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16) rather than auto.',
        limit: '21:9,16:9,4:3,1:1,3:4,9:16',
        received: args.aspectRatio,
      });
  }
  if (
    route.adapter === 'runway' &&
    (request.modelId === 'alibaba/wan-3.0' || request.modelId === 'alibaba/wan-3.0-prime') &&
    request.operation === 'image-to-video' &&
    args.aspectRatio &&
    args.aspectRatio !== 'source' &&
    args.aspectRatio !== 'auto'
  ) {
    issues.push({
      code: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
      message: 'Runway Wan 3.0 image-to-video preserves first-frame aspect ratio.',
      limit: 'source,auto',
      received: args.aspectRatio,
    });
  }
  if (
    route.adapter === 'runway' &&
    request.modelId === 'minimax/h3' &&
    request.operation === 'text-to-video' &&
    (args.aspectRatio === 'auto' || args.aspectRatio === 'source')
  ) {
    issues.push({
      code: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
      message: 'Runway MiniMax H3 text-to-video requires a concrete aspectRatio.',
      limit: '21:9,16:9,4:3,1:1,3:4,9:16',
      received: args.aspectRatio,
    });
  }
  if (
    (route.adapter === 'runway' || route.adapter === 'pika') &&
    request.modelId === 'google/gemini-omni-1.1-flash' &&
    request.operation !== 'video-edit' &&
    request.operation !== 'video-extend' &&
    (args.aspectRatio === 'auto' || args.aspectRatio === 'source')
  ) {
    issues.push({
      code: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
      message: `${route.adapter} Gemini Omni 1.1 Flash requires an explicit 16:9 or 9:16 aspectRatio.`,
      limit: '16:9,9:16',
      received: args.aspectRatio,
    });
  }
  if (isSeedance25Or26(request.modelId) && route.adapter === 'runway') {
    const runwayLabel = isSeedance26(request.modelId)
      ? 'Runway Seedance 2.6'
      : 'Runway Seedance 2.5';
    for (const field of ['codec', 'bitrateMode'] as const) {
      if (args[field] !== undefined)
        issues.push({
          code: 'unsupported_argument',
          field: `input.${field}`,
          message: `${runwayLabel} does not support ${field}.`,
        });
    }
    if ((args.prompt ?? '').length > 15_000)
      issues.push({
        code: 'invalid_value',
        field: 'input.prompt',
        message: `${runwayLabel} limits prompts to 15,000 characters.`,
        limit: 15_000,
        received: (args.prompt ?? '').length,
      });
    if (args.seed !== undefined && (args.seed < 0 || args.seed > 4_294_967_295))
      issues.push({
        code: 'invalid_value',
        field: 'input.seed',
        message: `${runwayLabel} seed must be an integer from 0 through 4,294,967,295.`,
        limit: '0..4294967295',
        received: args.seed,
      });
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      issues.push({
        code: 'invalid_value',
        field: 'input.outputFormat',
        message: `${runwayLabel} outputs MP4.`,
        limit: 'mp4',
        received: args.outputFormat,
      });
    if (args.count !== undefined && args.count !== 1)
      issues.push({
        code: 'invalid_value',
        field: 'input.count',
        message: `${runwayLabel} returns one video per job.`,
        limit: 1,
        received: args.count,
      });
  }
  if (isHappyWan(request.modelId) && (route.adapter === 'fal' || route.adapter === 'pika')) {
    if (!(args.prompt ?? '').trim())
      issues.push({
        code: 'required_argument',
        field: 'input.prompt',
        message: 'This route requires a non-empty prompt.',
      });
    // https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=alibaba/happy-wan/text-to-video
    const promptMax = route.adapter === 'fal' ? 25_000 : 20_000;
    if ((args.prompt ?? '').length > promptMax)
      issues.push({
        code: 'invalid_value',
        field: 'input.prompt',
        message: `This route limits prompts to ${promptMax.toLocaleString('en-US')} characters.`,
        limit: promptMax,
        received: (args.prompt ?? '').length,
      });
  }
  if (request.modelId === 'google/nano-banana-3') {
    const refs = args.references ?? [];
    if (route.adapter === 'google') {
      if (args.outputFormat === 'webp')
        issues.push({
          code: 'invalid_value',
          field: 'input.outputFormat',
          message: 'Google Nano Banana 3 supports PNG and JPEG output only.',
          limit: 'png,jpeg',
          received: args.outputFormat,
        });
      if (args.count !== undefined && args.count !== 1)
        issues.push({
          code: 'invalid_value',
          field: 'input.count',
          message: 'This Google adapter returns one output per job.',
          limit: 1,
          received: args.count,
        });
      if (args.aspectRatio === 'auto')
        issues.push({
          code: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          message:
            'Google Nano Banana 3 does not accept auto aspectRatio; omit aspectRatio or choose an explicit ratio.',
          received: args.aspectRatio,
        });
      if (args.aspectRatio === 'source' && refs.length !== 1)
        issues.push({
          code: 'incompatible_combination',
          field: 'input.aspectRatio',
          message: 'Source aspect ratio requires exactly one source image on this Google adapter.',
        });
      if (refs.some((ref) => ref.type !== 'image'))
        issues.push({
          code: 'unsupported_reference_type',
          field: 'input.references',
          message: 'This Google Nano Banana 3 adapter accepts image references only.',
        });
      if (args.mask && refs.length + 1 > 14)
        issues.push({
          code: 'too_many_references',
          field: 'input.references',
          message:
            'Google Nano Banana 3 masked edits share the 14-image limit with the binary PNG mask (at most 13 reference images plus 1 mask).',
          limit: 13,
          received: refs.length,
        });
    } else if (route.adapter === 'fal') {
      const imageRefs = refs.filter((ref) => ref.type === 'image').length;
      const videoRefs = refs.filter((ref) => ref.type === 'video').length;
      const docRefs = refs.filter((ref) => ref.type === 'document').length;
      if (args.mask && imageRefs + 1 > 14)
        issues.push({
          code: 'too_many_references',
          field: 'input.references',
          message:
            'fal Nano Banana 3 masked edits share the 14-image limit with the mask (at most 13 reference images plus 1 mask).',
          limit: 13,
          received: imageRefs,
        });
      if (videoRefs > 1)
        issues.push({
          code: 'too_many_references',
          field: 'input.references',
          message: 'fal Nano Banana 3 edit supports at most 1 video reference.',
          limit: 1,
          received: videoRefs,
        });
      if (docRefs > 1)
        issues.push({
          code: 'too_many_references',
          field: 'input.references',
          message: 'fal Nano Banana 3 edit supports at most 1 PDF document reference.',
          limit: 1,
          received: docRefs,
        });
    } else if (route.adapter === 'pika') {
      if (args.outputFormat === 'webp')
        issues.push({
          code: 'invalid_value',
          field: 'input.outputFormat',
          message: 'Pika Nano Banana 3 supports PNG and JPEG output only.',
          limit: 'png,jpeg',
          received: args.outputFormat,
        });
      if (args.count !== undefined && args.count !== 1)
        issues.push({
          code: 'invalid_value',
          field: 'input.count',
          message: 'Pika Nano Banana 3 returns one output per job.',
          limit: 1,
          received: args.count,
        });
      for (const field of ['mask', 'seed', 'systemPrompt', 'grounding'] as const) {
        if (args[field] !== undefined)
          issues.push({
            code: 'unsupported_argument',
            field: `input.${field}`,
            message: `Pika Nano Banana 3 does not support ${field}.`,
          });
      }
      if (refs.some((ref) => ref.type !== 'image'))
        issues.push({
          code: 'unsupported_reference_type',
          field: 'input.references',
          message: 'Pika Nano Banana 3 accepts image references only.',
        });
    } else if (route.adapter === 'replicate') {
      const replicateRatios = new Set([
        'source',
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
      ]);
      if (args.outputFormat === 'webp')
        issues.push({
          code: 'invalid_value',
          field: 'input.outputFormat',
          message: 'Replicate Nano Banana 3 supports PNG and JPEG output only.',
          limit: 'png,jpeg',
          received: args.outputFormat,
        });
      if (args.outputFormat === 'png' && args.background !== 'transparent')
        issues.push({
          code: 'incompatible_combination',
          field: 'input.outputFormat',
          message:
            'Replicate Nano Banana 3 currently delivers JPEG bytes for non-transparent PNG requests; use outputFormat "jpeg" or route opaque PNG through Google, fal, or Pika.',
          limit: 'jpeg',
          received: args.outputFormat,
        });
      if (args.count !== undefined && args.count !== 1)
        issues.push({
          code: 'invalid_value',
          field: 'input.count',
          message: 'Replicate Nano Banana 3 returns one output per job.',
          limit: 1,
          received: args.count,
        });
      if (args.thinkingLevel === 'medium')
        issues.push({
          code: 'invalid_value',
          field: 'input.thinkingLevel',
          message: 'Replicate Nano Banana 3 supports minimal or high thinkingLevel only.',
          limit: 'minimal,high',
          received: args.thinkingLevel,
        });
      if (args.background === 'opaque')
        issues.push({
          code: 'invalid_value',
          field: 'input.background',
          message:
            'Replicate Nano Banana 3 exposes transparent_background (auto or transparent) and does not expose an explicit opaque override.',
          limit: 'auto,transparent',
          received: args.background,
        });
      if (args.aspectRatio && !replicateRatios.has(args.aspectRatio))
        issues.push({
          code: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          message:
            'Replicate Nano Banana 3 supports 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9 (plus source on image-edit).',
          limit: '1:1,2:3,3:2,3:4,4:3,4:5,5:4,9:16,16:9,21:9',
          received: args.aspectRatio,
        });
      for (const field of ['mask', 'seed', 'systemPrompt', 'grounding'] as const) {
        if (args[field] !== undefined)
          issues.push({
            code: 'unsupported_argument',
            field: `input.${field}`,
            message: `Replicate Nano Banana 3 does not support ${field}.`,
          });
      }
      if (refs.some((ref) => ref.type !== 'image'))
        issues.push({
          code: 'unsupported_reference_type',
          field: 'input.references',
          message: 'Replicate Nano Banana 3 accepts image references only.',
        });
    }
  }
  if (isKling45Preview(request.modelId)) {
    if (route.adapter === 'replicate') {
      if (args.draft) {
        issues.push({
          code: 'unsupported_argument',
          field: 'input.draft',
          message:
            'Replicate Kling 4.5 Preview supports 480p direct runs without draft-to-video finalization; omit draft or route via Kling AI, fal, Pika, or Runway.',
        });
      }
      if (args.draftJobId) {
        issues.push({
          code: 'unsupported_argument',
          field: 'input.draftJobId',
          message:
            'Replicate Kling 4.5 Preview does not support draft-to-video finalization; finalize on the original Kling AI, fal, Pika, or Runway deployment.',
        });
      }
    }
    if (
      !args.draftJobId &&
      args.duration === 'auto' &&
      (route.adapter === 'pika' || route.adapter === 'replicate')
    ) {
      issues.push({
        code: 'unsupported_duration',
        field: 'input.duration',
        message: `${route.adapter === 'pika' ? 'Pika' : 'Replicate'} Kling 4.5 Preview requires an explicit integer duration from 3 through 45 seconds rather than auto.`,
        limit: '3–45',
        received: 'auto',
      });
    }
    if (!args.draftJobId && request.operation === 'text-to-video' && args.aspectRatio) {
      if (route.adapter === 'pika' && args.aspectRatio === 'auto') {
        issues.push({
          code: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          message:
            'Pika Kling 4.5 Preview text-to-video requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16) rather than auto.',
          limit: '21:9,16:9,4:3,1:1,3:4,9:16',
          received: args.aspectRatio,
        });
      } else if (
        route.adapter === 'replicate' &&
        !['16:9', '9:16', '1:1', '21:9'].includes(args.aspectRatio)
      ) {
        issues.push({
          code: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          message:
            'Replicate Kling 4.5 Preview text-to-video supports 16:9, 9:16, 1:1, and 21:9 aspect ratios only.',
          limit: '16:9,9:16,1:1,21:9',
          received: args.aspectRatio,
        });
      }
    }
    if (
      !args.draftJobId &&
      request.operation === 'image-to-video' &&
      (route.adapter === 'kling' || route.adapter === 'replicate')
    ) {
      if (!args.firstFrame) {
        issues.push({
          code: 'required_argument',
          field: 'input.firstFrame',
          message: `${route.adapter === 'kling' ? 'Kling AI' : 'Replicate'} Kling 4.5 Preview image-to-video requires firstFrame (standalone lastFrame is supported on fal, Pika, and Runway).`,
        });
      }
      if (!(args.prompt ?? '').trim()) {
        issues.push({
          code: 'required_argument',
          field: 'input.prompt',
          message: `${route.adapter === 'kling' ? 'Kling AI' : 'Replicate'} Kling 4.5 Preview image-to-video requires a non-empty prompt.`,
        });
      }
    }
    if (args.count !== undefined && args.count !== 1) {
      issues.push({
        code: 'invalid_value',
        field: 'input.count',
        message: 'Kling 4.5 Preview returns one video per job.',
        limit: 1,
        received: args.count,
      });
    }
  }
  if (
    route.adapter === 'runway' &&
    route.upstreamModelId === 'kling_4' &&
    request.operation === 'video-edit' &&
    args.duration !== undefined
  ) {
    issues.push({
      code: 'unsupported_duration',
      field: 'input.duration',
      message:
        'Runway Kling 4.0 video-edit preserves source video duration and does not accept an explicit duration.',
      received: args.duration,
    });
  }
  if (
    route.adapter === 'runway' &&
    route.upstreamModelId === 'gemini_omni_flash_1.1' &&
    (request.operation === 'video-edit' || request.operation === 'video-extend') &&
    args.resolution !== undefined &&
    (!args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto')
  ) {
    issues.push({
      code: 'unsupported_resolution',
      field: 'input.resolution',
      message:
        'Runway Gemini Omni 1.1 Flash video-edit/video-extend derives output resolution from the source video when aspectRatio is source/omitted; omit resolution or pass an explicit 16:9 or 9:16 aspectRatio.',
      received: args.resolution,
    });
  }
  if (
    route.modelId.startsWith('openai/gpt-image-') &&
    (route.adapter === 'openai' ||
      route.adapter === 'fal' ||
      route.adapter === 'replicate' ||
      route.adapter === 'atlascloud') &&
    args.resolution?.toUpperCase() === '4K' &&
    args.aspectRatio !== '16:9' &&
    args.aspectRatio !== '9:16'
  ) {
    issues.push({
      code: 'incompatible_combination',
      field: 'input.aspectRatio',
      message: 'GPT Image 4K requires 16:9 (3840x2160) or 9:16 (2160x3840) aspectRatio.',
      limit: '16:9,9:16',
      received: args.aspectRatio ?? '1:1',
    });
  }
  if (
    route.modelId === 'xai/grok-imagine-image-2.0' &&
    route.adapter === 'xai' &&
    args.resolution?.toUpperCase() === '1.5K'
  ) {
    issues.push({
      code: 'unsupported_resolution',
      field: 'input.resolution',
      message:
        'xAI direct images support 1K and 2K resolution only (1.5K is unsupported by this adapter).',
      limit: '1K,2K',
      received: args.resolution,
    });
  }
  if (route.adapter === 'atlascloud') {
    if (route.modelId === 'bfl/flux-3-video' && args.duration === 'auto') {
      issues.push({
        code: 'unsupported_duration',
        field: 'input.duration',
        message:
          'Atlas Cloud FLUX 3 Video requires an explicit integer duration from 5 through 20 seconds.',
        received: args.duration,
      });
    }
    if (
      route.modelId.startsWith('openai/gpt-image-') &&
      !args.size &&
      (args.resolution ?? '1K').toUpperCase() === '1K' &&
      (args.aspectRatio === '16:9' || args.aspectRatio === '9:16')
    ) {
      issues.push({
        code: 'incompatible_combination',
        field: 'input.aspectRatio',
        message:
          'Atlas Cloud GPT Image has no 1K 16:9/9:16 preset; use 2K (2048x1152 / 1152x2048), 4K (3840x2160 / 2160x3840), or an explicit size.',
        limit: '1:1,4:3,3:4',
        received: args.aspectRatio,
      });
    }
    if (
      args.mask !== undefined &&
      (route.modelId === 'openai/gpt-image-2' ||
        (route.deploymentId === 'atlascloud-developer-undisclosed' &&
          (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
            route.modelId === 'openai/gpt-image-2.5-flare')))
    ) {
      issues.push({
        code: 'unsupported_argument',
        field: 'input.mask',
        message: 'This Atlas Cloud GPT Image route does not support mask images.',
      });
    }
    if (
      route.deploymentId === 'atlascloud-developer-undisclosed' &&
      (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
        route.modelId === 'openai/gpt-image-2.5-flare') &&
      args.quality !== undefined &&
      args.quality !== 'auto' &&
      args.quality !== 'medium'
    ) {
      issues.push({
        code: 'invalid_value',
        field: 'input.quality',
        message:
          'Atlas Cloud GPT Image 2.5 Developer uses fixed default quality; omit quality or pass auto/medium.',
        limit: 'auto,medium',
        received: args.quality,
      });
    }
    if (
      route.modelId === 'bria/remove-background' &&
      args.outputFormat !== undefined &&
      args.outputFormat !== 'png'
    ) {
      issues.push({
        code: 'invalid_value',
        field: 'input.outputFormat',
        message: 'Atlas Cloud BRIA background removal outputs PNG only.',
        limit: 'png',
        received: args.outputFormat,
      });
    }
    if (route.deploymentId === 'atlascloud-us' && (args.draft || args.draftJobId)) {
      issues.push({
        code: 'unsupported_argument',
        field: args.draft ? 'input.draft' : 'input.draftJobId',
        message: 'Atlas Cloud US-hosted Seedance 2.5 does not support draft mode.',
      });
    }
    if (
      route.modelId === 'bytedance/seedance-2.5' &&
      route.deploymentId !== 'atlascloud-us' &&
      args.draftJobId
    ) {
      for (const field of [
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
        if (args[field] !== undefined) {
          issues.push({
            code: 'incompatible_combination',
            field: `input.${field}`,
            message: `Atlas Cloud Seedance 2.5 draft finalization inherits ${field} from the source draft and only accepts resolution ("1080p"), outputFormat ("mp4"), and watermark.`,
          });
        }
      }
    }
    if (route.modelId === 'minimax/h3-image' || route.modelId === 'minimax/h3-image-highspeed') {
      const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
      const expansionDisabled =
        args.promptExpansion === false ||
        args.promptExpansion === 'none' ||
        args.promptExpansion === 'disabled';
      if (args.outputCompression !== undefined && args.outputFormat === 'png') {
        issues.push({
          code: 'incompatible_combination',
          field: 'input.outputCompression',
          message:
            'Atlas Cloud MiniMax H3 Image outputCompression applies only to jpeg (default) or webp outputs, not png.',
          received: args.outputFormat,
        });
      }
      if (args.size && isDev && (args.size.width % 32 !== 0 || args.size.height % 32 !== 0)) {
        issues.push({
          code: 'invalid_value',
          field: 'input.size',
          message: 'Atlas Cloud MiniMax H3 Image Developer dimensions must be multiples of 32.',
        });
      }
      if (!args.size && (args.aspectRatio === 'auto' || args.aspectRatio === 'source')) {
        if (request.operation === 'text-to-image' && isDev) {
          issues.push({
            code: 'unsupported_aspect_ratio',
            field: 'input.aspectRatio',
            message:
              'Atlas Cloud MiniMax H3 Image Developer text-to-image does not support aspectRatio "auto"; omit aspectRatio or pass an explicit ratio or size.',
            received: args.aspectRatio,
          });
        } else if (
          request.operation === 'text-to-image' &&
          args.aspectRatio === 'auto' &&
          expansionDisabled
        ) {
          issues.push({
            code: 'incompatible_combination',
            field: 'input.aspectRatio',
            message:
              'Atlas Cloud MiniMax H3 Image aspectRatio "auto" requires promptExpansion enabled; pass an explicit aspectRatio or size.',
            received: args.aspectRatio,
          });
        } else if (args.resolution && args.resolution.toUpperCase() !== '4K') {
          issues.push({
            code: 'incompatible_combination',
            field: 'input.aspectRatio',
            message:
              'Atlas Cloud MiniMax H3 Image auto/source aspect ratio renders at 4K only; omit resolution, select 4K, or specify an explicit aspectRatio or size.',
            limit: '4K',
            received: `${args.resolution}/${args.aspectRatio}`,
          });
        }
      }
    }
  }
  if (isMuseVideo2(request.modelId)) {
    const videoRefs = (args.references ?? []).filter((ref) => ref.type === 'video');
    if (route.adapter === 'fal') {
      // https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=meta/muse-video-2/image-to-video
      const falPromptMax = request.operation === 'image-to-video' ? 31_964 : 32_000;
      if (typeof args.prompt === 'string' && args.prompt.length > falPromptMax) {
        issues.push({
          code: 'invalid_value',
          field: 'input.prompt',
          message: `fal Muse Video 2 ${request.operation} limits prompts to ${falPromptMax.toLocaleString('en-US')} characters.`,
          limit: falPromptMax,
          received: args.prompt.length,
        });
      }
      if (
        (request.operation === 'reference-to-video' || request.operation === 'video-extend') &&
        videoRefs.length > 0
      ) {
        issues.push({
          code: 'unsupported_reference_type',
          field: 'input.references',
          message:
            'fal Muse Video 2 reference-to-video and continue-video accept image and audio references only; use video-edit (video-to-video) or the official Meta route for video references.',
        });
      }
    } else if (route.adapter === 'meta') {
      if (request.operation === 'image-to-video' && args.aspectRatio === 'source') {
        issues.push({
          code: 'unsupported_argument',
          field: 'input.aspectRatio',
          message:
            'Official Meta Muse Video 2 image-to-video requires an explicit aspectRatio (16:9, 9:16, 4:3, 3:4, 1:1, or 21:9); source aspect-ratio matching is supported on fal.',
        });
      }
      if (
        (request.operation === 'video-edit' || request.operation === 'video-extend') &&
        args.aspectRatio === 'source' &&
        videoRefs.length > 0
      ) {
        issues.push({
          code: 'incompatible_combination',
          field: 'input.aspectRatio',
          message:
            'Official Meta Muse Video 2 supports source aspect-ratio preservation only with a single input video; pass an explicit aspectRatio when combining extra video references.',
        });
      }
    } else if (route.adapter === 'pika') {
      if (args.aspectRatio === 'source') {
        issues.push({
          code: 'unsupported_argument',
          field: 'input.aspectRatio',
          message:
            'Pika Muse Video 2 requires an explicit aspectRatio (16:9, 9:16, 4:3, 3:4, 1:1, or 21:9); source aspect-ratio matching is not supported on Pika.',
        });
      }
      if (
        (request.operation === 'reference-to-video' || request.operation === 'video-extend') &&
        videoRefs.length > 0
      ) {
        issues.push({
          code: 'unsupported_reference_type',
          field: 'input.references',
          message:
            'Pika Muse Video 2 reference-to-video and video-extension accept image and audio references only; use video-edit (video-to-video) or the official Meta route for video references.',
        });
      }
    }
  }
  if (
    (request.operation === 'text-to-speech' || request.operation === 'text-to-audio') &&
    typeof args.prompt === 'string'
  ) {
    const routePromptLimit =
      (request.modelId === 'elevenlabs/eleven-v4' ||
        request.modelId === 'elevenlabs/eleven-v4-turbo') &&
      ['atlascloud', 'pika'].includes(route.adapter ?? '')
        ? { limit: 10000, label: 'Eleven v4 aggregator' }
        : (request.modelId === 'elevenlabs/eleven-v4' ||
              request.modelId === 'elevenlabs/eleven-v4-turbo') &&
            route.deploymentId === 'runway-undisclosed'
          ? { limit: 2_500, label: 'Runway Eleven v4' }
          : (request.modelId === 'elevenlabs/eleven-v4' ||
                request.modelId === 'elevenlabs/eleven-v4-turbo') &&
              route.deploymentId === 'fal-undisclosed'
            ? { limit: 5_000, label: 'fal Eleven v4' }
            : request.modelId === 'elevenlabs/multilingual-v2' &&
                route.deploymentId === 'runway-undisclosed'
              ? { limit: 1_000, label: 'Runway Eleven Multilingual v2' }
              : request.modelId === 'elevenlabs/multilingual-v2' &&
                  route.deploymentId === 'fal-undisclosed'
                ? { limit: 5_000, label: 'fal Eleven Multilingual v2' }
                : request.modelId === 'elevenlabs/turbo-v2.5' &&
                    route.deploymentId === 'fal-undisclosed'
                  ? { limit: 5_000, label: 'fal Eleven Turbo v2.5' }
                  : request.modelId === 'xai/grok-tts' && route.deploymentId === 'fal-undisclosed'
                    ? { limit: 15_000, label: 'fal xAI TTS v1' }
                    : request.modelId === 'xai/grok-tts' &&
                        route.deploymentId === 'atlascloud-undisclosed'
                      ? { limit: 15_000, label: 'Atlas Cloud xAI TTS v1' }
                      : null;
    const promptChars =
      route.deploymentId === 'runway-undisclosed'
        ? unicodeCharacterCount(args.prompt)
        : args.prompt.length;
    if (routePromptLimit && promptChars > routePromptLimit.limit) {
      issues.push({
        code: 'invalid_value',
        field: 'input.prompt',
        message: `${routePromptLimit.label} supports prompts up to ${routePromptLimit.limit.toLocaleString('en-US')} characters.`,
        limit: routePromptLimit.limit,
        received: promptChars,
      });
    }
  }
  issues.push(...supplierIssues);
  return issues;
}
