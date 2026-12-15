import {
  resolveRouteUpstreamModelId,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  adapterInputIssue,
  assetReferenceUrl,
  referenceTypeIssue,
  referenceUrls,
  type AdapterContext,
} from './adapters.js';

interface PikaImageSpec {
  kind: 'gpt-2.5' | 'gpt-2' | 'nano-banana-2.1' | 'grok-image-2' | 'seedream-5-pro';
  operation: 'text-to-image' | 'image-edit';
  resolutions: readonly string[];
  maxImages: number;
  maxRefs: number;
  ratios: ReadonlySet<string>;
}

const gptRatios = new Set([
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
const nanoBanana21Ratios = new Set([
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
const grokImage2Ratios = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '9:19.5',
  '19.5:9',
  '9:20',
  '20:9',
  '1:2',
  '2:1',
  '21:9',
  '5:2',
  'auto',
]);
const seedream5ProRatios = new Set(['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9']);

const specs = new Map<string, PikaImageSpec>([
  ...[
    ['openai/gpt-image-2.5-sunburst', 'gpt-2.5'],
    ['openai/gpt-image-2.5-flare', 'gpt-2.5'],
    ['openai/gpt-image-2', 'gpt-2'],
  ].flatMap(([prefix, kind]) =>
    (
      [
        ['text-to-image', 'text-to-image'],
        ['image-to-image', 'image-edit'],
      ] as const
    ).map(
      ([slug, operation]) =>
        [
          `${prefix}/${slug}`,
          {
            kind: kind as 'gpt-2.5' | 'gpt-2',
            operation,
            resolutions: ['1K', '2K', '4K'],
            maxImages: 10,
            maxRefs: operation === 'image-edit' ? 16 : 0,
            ratios: gptRatios,
          },
        ] as const,
    ),
  ),
  [
    'google/gemini-nano-banana-2.1/text-to-image',
    {
      kind: 'nano-banana-2.1',
      operation: 'text-to-image',
      resolutions: ['1K', '2K', '4K'],
      maxImages: 1,
      maxRefs: 0,
      ratios: nanoBanana21Ratios,
    },
  ],
  [
    'google/gemini-nano-banana-2.1/image-to-image',
    {
      kind: 'nano-banana-2.1',
      operation: 'image-edit',
      resolutions: ['1K', '2K', '4K'],
      maxImages: 1,
      maxRefs: 16,
      ratios: nanoBanana21Ratios,
    },
  ],
  [
    'x-ai/grok-imagine-image-2.0/text-to-image',
    {
      kind: 'grok-image-2',
      operation: 'text-to-image',
      resolutions: ['1K', '2K'],
      maxImages: 10,
      maxRefs: 0,
      ratios: grokImage2Ratios,
    },
  ],
  [
    'x-ai/grok-imagine-image-2.0/image-to-image',
    {
      kind: 'grok-image-2',
      operation: 'image-edit',
      resolutions: ['1K', '2K'],
      maxImages: 10,
      maxRefs: 5,
      ratios: grokImage2Ratios,
    },
  ],
  [
    'bytedance/seedream-5.0-pro/text-to-image',
    {
      kind: 'seedream-5-pro',
      operation: 'text-to-image',
      resolutions: ['1K', '1.5K', '2K'],
      maxImages: 6,
      maxRefs: 0,
      ratios: seedream5ProRatios,
    },
  ],
  [
    'bytedance/seedream-5.0-pro/image-to-image',
    {
      kind: 'seedream-5-pro',
      operation: 'image-edit',
      resolutions: ['1K', '1.5K', '2K'],
      maxImages: 6,
      maxRefs: 10,
      ratios: seedream5ProRatios,
    },
  ],
]);

export function isPikaImageEndpoint(upstream: string): boolean {
  return specs.has(upstream);
}

export function pikaImageFields(upstream: string): readonly (keyof GenerationArguments)[] {
  const spec = specs.get(upstream);
  if (!spec) return [];
  const editFields: (keyof GenerationArguments)[] =
    spec.operation === 'image-edit' ? ['references'] : [];
  if (spec.kind === 'gpt-2.5' || spec.kind === 'gpt-2') {
    return [
      'prompt',
      'resolution',
      'size',
      'aspectRatio',
      'quality',
      'background',
      'outputFormat',
      'count',
      ...editFields,
      ...(spec.operation === 'image-edit' ? ['mask' as const] : []),
    ];
  }
  if (spec.kind === 'nano-banana-2.1') {
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'outputFormat',
      'thinkingLevel',
      'count',
      ...editFields,
    ];
  }
  if (spec.kind === 'grok-image-2') {
    return ['prompt', 'resolution', 'aspectRatio', 'quality', 'count', ...editFields];
  }
  return ['prompt', 'resolution', 'aspectRatio', 'seed', 'count', ...editFields];
}

export function pikaImageInput(
  context: Omit<AdapterContext, 'jobId'>,
): { body: Record<string, unknown> } | { error: string } | null {
  const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const spec = specs.get(upstream);
  if (!spec) return null;
  if (context.deployment.providerId !== 'pika' || context.input.operation !== spec.operation) {
    return { error: 'Unsupported Pika image route or operation.' };
  }
  const args = context.input.input;
  const issue =
    adapterInputIssue(context, pikaImageFields(upstream)) ??
    referenceTypeIssue(context.input, ['image']);
  if (issue) return { error: issue };

  const prompt = args.prompt ?? '';
  if (!prompt.trim()) return { error: 'This Pika image endpoint requires a non-empty prompt.' };
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > spec.maxImages) {
    return { error: `This Pika image endpoint supports 1–${spec.maxImages} output images.` };
  }
  const refs = referenceUrls(context.input, 'image');
  if (spec.operation === 'text-to-image' && refs.length > 0) {
    return { error: 'Text-to-image does not accept reference images.' };
  }
  if (spec.operation === 'image-edit' && (refs.length < 1 || refs.length > spec.maxRefs)) {
    return {
      error: `This Pika image editing endpoint requires 1–${spec.maxRefs} image references.`,
    };
  }

  if (spec.kind === 'gpt-2.5' || spec.kind === 'gpt-2') {
    if (prompt.length > 32_000) {
      return { error: 'Pika GPT Image prompt must not exceed 32,000 characters.' };
    }
    const format = args.outputFormat ?? 'png';
    if (!['png', 'jpeg', 'webp'].includes(format)) {
      return { error: 'Pika GPT Image supports PNG, JPEG, and WebP output.' };
    }
    if (args.background === 'transparent' && format === 'jpeg') {
      return { error: 'Transparent background requires PNG or WebP output.' };
    }
    const qualities =
      spec.kind === 'gpt-2'
        ? ['auto', 'low', 'medium', 'high']
        : ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
    if (args.quality !== undefined && !qualities.includes(args.quality)) {
      return { error: `Unsupported Pika GPT Image quality: ${args.quality}.` };
    }
    if (args.size) {
      const { width, height } = args.size;
      if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width % 16 !== 0 ||
        height % 16 !== 0 ||
        Math.max(width, height) > 3840 ||
        width * height < 655_360 ||
        width * height > 8_294_400 ||
        width / height < 1 / 3 ||
        width / height > 3
      ) {
        return { error: 'Unsupported Pika GPT Image custom dimensions.' };
      }
    } else {
      const tier = (args.resolution ?? '1K').toUpperCase();
      if (!spec.resolutions.includes(tier)) {
        return { error: 'Pika GPT Image supports 1K, 2K, and 4K resolution.' };
      }
      if (args.aspectRatio === 'source') {
        return {
          error: 'Pika GPT Image does not support source aspect ratio; specify an explicit ratio.',
        };
      }
      if (args.aspectRatio && args.aspectRatio !== 'auto' && !spec.ratios.has(args.aspectRatio)) {
        return { error: 'Unsupported Pika GPT Image aspect ratio.' };
      }
    }
    const wireQuality =
      spec.kind === 'gpt-2.5' && args.quality === 'auto' ? 'medium' : (args.quality ?? 'medium');
    const body: Record<string, unknown> = {
      prompt,
      num_images: count,
      output_format: format,
      quality: wireQuality,
      ...(args.background !== undefined ? { background: args.background } : {}),
      ...(args.size
        ? { size: `${args.size.width}x${args.size.height}` }
        : {
            resolution: (args.resolution ?? '1K').toUpperCase(),
            ...(args.aspectRatio && args.aspectRatio !== 'auto'
              ? { aspect_ratio: args.aspectRatio }
              : { aspect_ratio: '1:1' }),
          }),
      ...(spec.operation === 'image-edit' ? { image_urls: refs } : {}),
      ...(spec.operation === 'image-edit' && args.mask
        ? { mask_image_url: assetReferenceUrl(args.mask) }
        : {}),
    };
    return { body };
  }

  if (spec.kind === 'nano-banana-2.1') {
    const tier = (args.resolution ?? '1K').toUpperCase();
    if (!spec.resolutions.includes(tier)) {
      return { error: 'Pika Nano Banana 2.1 supports 1K, 2K, and 4K resolution.' };
    }
    const format = args.outputFormat ?? 'png';
    if (!['png', 'jpeg', 'webp'].includes(format)) {
      return { error: 'Pika Nano Banana 2.1 supports PNG, JPEG, and WebP output.' };
    }
    if (
      args.thinkingLevel !== undefined &&
      !['minimal', 'medium', 'high'].includes(args.thinkingLevel)
    ) {
      return { error: 'Pika Nano Banana 2.1 thinkingLevel must be minimal, medium, or high.' };
    }
    if (spec.operation === 'text-to-image' && args.aspectRatio === 'source') {
      return { error: 'Source aspect ratio requires input media.' };
    }
    if (
      args.aspectRatio &&
      !(spec.operation === 'image-edit' && args.aspectRatio === 'source') &&
      !spec.ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika Nano Banana 2.1 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        num_images: 1,
        aspect_ratio:
          args.aspectRatio === 'source'
            ? 'auto'
            : (args.aspectRatio ?? (spec.operation === 'image-edit' ? 'auto' : '1:1')),
        output_format: format,
        resolution: tier,
        thinking_level: args.thinkingLevel ?? 'medium',
        ...(spec.operation === 'image-edit' ? { image_urls: refs } : {}),
      },
    };
  }

  if (spec.kind === 'grok-image-2') {
    const tier = (args.resolution ?? '1K').toUpperCase();
    if (!spec.resolutions.includes(tier)) {
      return { error: 'Pika Grok Imagine Image 2.0 supports 1K and 2K resolution.' };
    }
    if (args.quality !== undefined && !['low', 'medium', 'auto'].includes(args.quality)) {
      return { error: 'Pika Grok Imagine Image 2.0 quality must be low, medium, or auto.' };
    }
    if (spec.operation === 'text-to-image' && args.aspectRatio === 'source') {
      return { error: 'Source aspect ratio requires input media.' };
    }
    if (
      args.aspectRatio &&
      !(spec.operation === 'image-edit' && args.aspectRatio === 'source') &&
      !spec.ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika Grok Imagine Image 2.0 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        resolution: tier,
        aspect_ratio:
          args.aspectRatio === 'source'
            ? 'auto'
            : (args.aspectRatio ?? (spec.operation === 'image-edit' ? 'auto' : '1:1')),
        num_images: count,
        ...(args.quality !== undefined ? { quality: args.quality } : {}),
        ...(spec.operation === 'image-edit' ? { image_urls: refs } : {}),
      },
    };
  }

  // seedream-5-pro
  const tier = (args.resolution ?? '1K').toUpperCase();
  if (!spec.resolutions.includes(tier)) {
    return { error: 'Pika Seedream 5.0 Pro supports 1K, 1.5K, and 2K resolution.' };
  }
  if (
    args.seed !== undefined &&
    (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 2_147_483_647)
  ) {
    return { error: 'Pika Seedream 5.0 Pro seed must be an integer from 0 through 2,147,483,647.' };
  }
  if (spec.operation === 'text-to-image' && args.aspectRatio === 'source') {
    return { error: 'Source aspect ratio requires input media.' };
  }
  if (
    args.aspectRatio &&
    args.aspectRatio !== 'auto' &&
    !(spec.operation === 'image-edit' && args.aspectRatio === 'source') &&
    !spec.ratios.has(args.aspectRatio)
  ) {
    return { error: 'Unsupported Pika Seedream 5.0 Pro aspect ratio.' };
  }
  return {
    body: {
      prompt,
      num_images: count,
      size: tier,
      ...(args.aspectRatio && args.aspectRatio !== 'auto' && args.aspectRatio !== 'source'
        ? { aspect_ratio: args.aspectRatio }
        : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(spec.operation === 'image-edit' ? { image_urls: refs } : {}),
    },
  };
}
