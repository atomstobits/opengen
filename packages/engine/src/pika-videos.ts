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

interface PikaVideoSpec {
  kind:
    | 'seedance-2.0'
    | 'wan-3.0'
    | 'kling-4.0'
    | 'minimax-h3'
    | 'gemini-omni-1.1'
    | 'grok-1.5'
    | 'grok-v2v';
  operation: Operation;
  resolutions: readonly string[];
  minDuration?: number;
  maxDuration?: number;
  allowAutoDuration?: boolean;
}

const seedance20Ratios = new Set(['1:1', '4:3', '3:4', '16:9', '9:16', '21:9']);
const wan3Ratios = new Set(['16:9', '4:3', '1:1', '3:4', '9:16']);
const kling4Ratios = new Set(['21:9', '16:9', '9:16', '1:1']);
const minimaxH3Ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const grok15Ratios = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);

const specs = new Map<string, PikaVideoSpec>([
  ...(
    [
      ['bytedance/seedance-2.0', ['480p', '720p', '1080p', '4k']],
      ['bytedance/seedance-2.0-fast', ['480p', '720p']],
      ['bytedance/seedance-2.0-mini', ['480p', '720p']],
    ] as const
  ).flatMap(([prefix, resolutions]) =>
    (['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
      (operation) =>
        [
          `${prefix}/${operation}`,
          {
            kind: 'seedance-2.0' as const,
            operation,
            resolutions,
            minDuration: 4,
            maxDuration: 15,
            allowAutoDuration: true,
          },
        ] as const,
    ),
  ),
  ...['alibaba/wan3.0-video', 'alibaba/wan3.0-video-prime'].flatMap((prefix) =>
    (
      [
        ['text-to-video', 'text-to-video'],
        ['image-to-video', 'image-to-video'],
        ['omni-video', 'reference-to-video'],
      ] as const
    ).map(
      ([slug, operation]) =>
        [
          `${prefix}/${slug}`,
          {
            kind: 'wan-3.0' as const,
            operation,
            resolutions: ['480p', '720p', '1080p'],
            minDuration: 2,
            maxDuration: 30,
            allowAutoDuration: true,
          },
        ] as const,
    ),
  ),
  ...(
    [
      ['text-to-video', 'text-to-video'],
      ['image-to-video', 'image-to-video'],
      ['omni-video', 'reference-to-video'],
    ] as const
  ).map(
    ([slug, operation]) =>
      [
        `kling/kling-4.0/${slug}`,
        {
          kind: 'kling-4.0' as const,
          operation,
          resolutions: ['720p', '1080p'],
          minDuration: 3,
          maxDuration: 30,
        },
      ] as const,
  ),
  ...(['text-to-video', 'image-to-video', 'reference-to-video'] as const).map(
    (operation) =>
      [
        `minimax/h3/${operation}`,
        {
          kind: 'minimax-h3' as const,
          operation,
          resolutions: ['768p', '2k'],
          minDuration: 4,
          maxDuration: 15,
        },
      ] as const,
  ),
  ...(
    [
      ['text-to-video', 'text-to-video', ['360p', '720p', '1080p', '4k']],
      ['image-to-video', 'image-to-video', ['360p', '720p', '1080p', '4k']],
      ['reference-to-video', 'reference-to-video', ['360p', '720p', '1080p', '4k']],
      ['video-to-video', 'video-edit', ['720p']],
    ] as const
  ).map(
    ([slug, operation, resolutions]) =>
      [
        `google/gemini-omni-1.1-flash/${slug}`,
        {
          kind: 'gemini-omni-1.1' as const,
          operation,
          resolutions,
        },
      ] as const,
  ),
  [
    'x-ai/grok-imagine-video-1.5/image-to-video',
    {
      kind: 'grok-1.5',
      operation: 'image-to-video',
      resolutions: ['480p', '720p'],
      minDuration: 1,
      maxDuration: 15,
    },
  ],
  [
    'x-ai/grok-imagine-video/video-to-video',
    {
      kind: 'grok-v2v',
      operation: 'video-edit',
      resolutions: ['480p', '720p'],
    },
  ],
]);

export function isPikaExtendedVideoEndpoint(upstream: string): boolean {
  return specs.has(upstream);
}

export function pikaExtendedVideoFields(upstream: string): readonly (keyof GenerationArguments)[] {
  const spec = specs.get(upstream);
  if (!spec) return [];
  if (spec.kind === 'seedance-2.0') {
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'audio',
      'watermark',
      'bitrateMode',
      'seed',
      'count',
      'outputFormat',
      ...(spec.operation === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(spec.operation === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (spec.kind === 'wan-3.0') {
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'audio',
      'seed',
      'watermark',
      'count',
      'outputFormat',
      ...(spec.operation === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(spec.operation === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (spec.kind === 'kling-4.0') {
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(spec.operation === 'image-to-video'
        ? ['firstFrame' as const, 'lastFrame' as const, 'keyframes' as const, 'watermark' as const]
        : []),
      ...(spec.operation === 'reference-to-video'
        ? ['references' as const, 'elements' as const, 'watermark' as const]
        : []),
    ];
  }
  if (spec.kind === 'minimax-h3') {
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'seed',
      'audio',
      'watermark',
      'count',
      'outputFormat',
      ...(spec.operation === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(spec.operation === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (spec.kind === 'gemini-omni-1.1') {
    if (spec.operation === 'video-edit') {
      return [
        'prompt',
        'sourceVideo',
        'resolution',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    }
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'duration',
      'audio',
      'count',
      'outputFormat',
      ...(spec.operation === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(spec.operation === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (spec.kind === 'grok-1.5') {
    return [
      'prompt',
      'duration',
      'resolution',
      'aspectRatio',
      'firstFrame',
      'audio',
      'count',
      'outputFormat',
    ];
  }
  // grok-v2v
  return ['prompt', 'sourceVideo', 'resolution', 'aspectRatio', 'audio', 'count', 'outputFormat'];
}

export function pikaExtendedVideoInput(
  context: Omit<AdapterContext, 'jobId'>,
): { body: Record<string, unknown> } | { error: string } | null {
  const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const spec = specs.get(upstream);
  if (!spec) return null;
  const { input, deployment } = context;
  if (deployment.providerId !== 'pika' || input.operation !== spec.operation) {
    return { error: 'Unsupported Pika video route or operation.' };
  }
  if (input.previousJobId) {
    return {
      error: 'Pika video endpoints require explicit media inputs rather than previousJobId.',
    };
  }
  const args = input.input;
  const issue = adapterInputIssue(context, pikaExtendedVideoFields(upstream));
  if (issue) return { error: issue };
  if (args.count !== undefined && args.count !== 1)
    return { error: 'Pika returns one video per job.' };
  if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') {
    return { error: 'Pika video endpoints return MP4.' };
  }

  const prompt = args.prompt ?? '';

  if (spec.kind === 'seedance-2.0') {
    const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (refIssue) return { error: refIssue };
    if (!prompt.trim()) return { error: 'Pika Seedance 2.0 requires a prompt.' };
    if (prompt.length > 30_000)
      return { error: 'Pika Seedance 2.0 prompt exceeds 30,000 characters.' };
    const res = (args.resolution ?? '').toLowerCase();
    if (!spec.resolutions.includes(res)) {
      return { error: `Unsupported Pika Seedance 2.0 resolution: ${args.resolution ?? 'none'}.` };
    }
    if (
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 4 ||
        numericDuration(input) > 15)
    ) {
      return { error: 'Pika Seedance 2.0 duration must be 4–15 integer seconds or auto.' };
    }
    if (
      args.bitrateMode !== undefined &&
      args.bitrateMode !== 'standard' &&
      args.bitrateMode !== 'high'
    ) {
      return { error: 'Pika Seedance 2.0 bitrateMode supports standard or high.' };
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 2_147_483_647)
    ) {
      return { error: 'Pika Seedance 2.0 seed must be 0–2,147,483,647.' };
    }
    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    if (spec.operation === 'text-to-video') {
      if (args.aspectRatio === 'source')
        return { error: 'Source aspect ratio requires input media.' };
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'auto' &&
        !seedance20Ratios.has(args.aspectRatio)
      ) {
        return { error: 'Unsupported Pika Seedance 2.0 aspect ratio.' };
      }
    } else if (spec.operation === 'image-to-video') {
      if (!args.firstFrame)
        return { error: 'Pika Seedance 2.0 image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Pika Seedance 2.0 image-to-video preserves source aspect ratio.' };
      }
    } else {
      if (!args.references?.length) {
        return { error: 'Pika Seedance 2.0 reference-to-video requires at least one reference.' };
      }
      if (
        imageRefs.length > 9 ||
        videoRefs.length > 3 ||
        audioRefs.length > 3 ||
        args.references.length > 12
      ) {
        return {
          error: 'Pika Seedance 2.0 supports at most 9 images, 3 videos, 3 audio clips (12 total).',
        };
      }
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !seedance20Ratios.has(args.aspectRatio)
      ) {
        return { error: 'Unsupported Pika Seedance 2.0 aspect ratio.' };
      }
    }
    const ratio =
      spec.operation === 'image-to-video' ||
      !args.aspectRatio ||
      args.aspectRatio === 'source' ||
      args.aspectRatio === 'auto'
        ? 'adaptive'
        : args.aspectRatio;
    return {
      body: {
        prompt,
        duration: args.duration ?? 'auto',
        resolution: res,
        ratio,
        generate_audio: args.audio ?? true,
        watermark: args.watermark ?? false,
        ...(args.bitrateMode !== undefined ? { bitrate_mode: args.bitrateMode } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(spec.operation === 'image-to-video'
          ? {
              image_url: frameUrl(input, 'first'),
              ...(args.lastFrame ? { end_image_url: frameUrl(input, 'last') } : {}),
            }
          : {}),
        ...(spec.operation === 'reference-to-video'
          ? {
              ...(imageRefs.length ? { image_urls: imageRefs } : {}),
              ...(videoRefs.length ? { video_urls: videoRefs } : {}),
              ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
            }
          : {}),
      },
    };
  }

  if (spec.kind === 'wan-3.0') {
    const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio', 'document']);
    if (refIssue) return { error: refIssue };
    if (spec.operation === 'text-to-video' && !prompt.trim()) {
      return { error: 'Pika Wan 3.0 text-to-video requires a prompt.' };
    }
    if (prompt.length > 20_000) return { error: 'Pika Wan 3.0 prompt exceeds 20,000 characters.' };
    const res = (args.resolution ?? '').toLowerCase();
    if (!spec.resolutions.includes(res)) {
      return { error: 'Pika Wan 3.0 supports 480p, 720p, and 1080p resolution.' };
    }
    if (
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 2 ||
        numericDuration(input) > 30)
    ) {
      return { error: 'Pika Wan 3.0 duration must be 2–30 integer seconds or auto.' };
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 2_147_483_647)
    ) {
      return { error: 'Pika Wan 3.0 seed must be 0–2,147,483,647.' };
    }
    if (spec.operation === 'text-to-video' && args.aspectRatio === 'source') {
      return { error: 'Source aspect ratio requires input media.' };
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !wan3Ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika Wan 3.0 aspect ratio.' };
    }
    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    const docRefs = referenceUrls(input, 'document');
    if (spec.operation === 'image-to-video' && !args.firstFrame) {
      return { error: 'Pika Wan 3.0 image-to-video requires firstFrame.' };
    }
    if (spec.operation === 'reference-to-video') {
      if (!args.references?.length) {
        return { error: 'Pika Wan 3.0 omni-video requires at least one reference.' };
      }
      if (imageRefs.length > 10)
        return { error: 'Pika Wan 3.0 supports at most 10 reference images.' };
      if (videoRefs.length > 5)
        return { error: 'Pika Wan 3.0 supports at most 5 reference videos.' };
      if (audioRefs.length > 5)
        return { error: 'Pika Wan 3.0 supports at most 5 reference audio clips.' };
      if (docRefs.length > 1)
        return { error: 'Pika Wan 3.0 supports at most 1 document reference.' };
    }
    const ratio =
      !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
        ? 'adaptive'
        : args.aspectRatio;
    return {
      body: {
        ...(prompt ? { prompt } : {}),
        resolution: res,
        ratio,
        duration: args.duration ?? 5,
        audio: args.audio ?? true,
        watermark: args.watermark ?? false,
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(spec.operation === 'image-to-video'
          ? {
              first_frame_url: frameUrl(input, 'first'),
              ...(args.lastFrame ? { last_frame_url: frameUrl(input, 'last') } : {}),
            }
          : {}),
        ...(spec.operation === 'reference-to-video'
          ? {
              ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
              ...(videoRefs.length ? { reference_video_urls: videoRefs } : {}),
              ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
              ...(docRefs.length ? { file_url: docRefs[0] } : {}),
            }
          : {}),
      },
    };
  }

  if (spec.kind === 'kling-4.0') {
    if (args.audio === false) return { error: 'Kling 4.0 native audio cannot be disabled.' };
    const res = (args.resolution ?? '').toLowerCase();
    if (!spec.resolutions.includes(res)) {
      return { error: 'Pika Kling 4.0 supports 720p and 1080p resolution.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 3 ||
      numericDuration(input) > 30
    ) {
      return { error: 'Pika Kling 4.0 requires an integer duration from 3 through 30 seconds.' };
    }
    if (prompt.length > 26_000)
      return { error: 'Pika Kling 4.0 prompt exceeds 26,000 characters.' };

    if (spec.operation === 'text-to-video') {
      if (!prompt.trim()) return { error: 'Pika Kling 4.0 text-to-video requires a prompt.' };
      if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
        return {
          error:
            'Pika Kling 4.0 text-to-video requires an explicit aspect ratio (21:9, 16:9, 9:16, or 1:1).',
        };
      }
      if (args.aspectRatio && !kling4Ratios.has(args.aspectRatio)) {
        return { error: 'Unsupported Pika Kling 4.0 aspect ratio.' };
      }
      return {
        body: {
          prompt,
          duration: args.duration,
          resolution: res,
          aspect_ratio: args.aspectRatio ?? '16:9',
        },
      };
    }

    if (spec.operation === 'image-to-video') {
      const keyframes = args.keyframes ?? [];
      const first = args.firstFrame ?? keyframes.find(({ at }) => at === 'start')?.image;
      const last = args.lastFrame ?? keyframes.find(({ at }) => at === 'end')?.image;
      if (!first) return { error: 'Pika Kling 4.0 image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Pika Kling 4.0 image-to-video preserves source aspect ratio.' };
      }
      const middleFrames = keyframes
        .filter(({ at }) => at !== 'start' && at !== 'end')
        .map((frame) => assetReferenceUrl(frame.image));
      if (middleFrames.length > 9) {
        return { error: 'Pika Kling 4.0 image-to-video supports at most 9 middle keyframes.' };
      }
      return {
        body: {
          image_url: assetReferenceUrl(first),
          ...(prompt ? { prompt } : {}),
          ...(middleFrames.length ? { middle_frame_urls: middleFrames } : {}),
          ...(last ? { last_frame_url: assetReferenceUrl(last) } : {}),
          watermark: args.watermark ?? false,
          duration: args.duration,
          resolution: res,
        },
      };
    }

    // omni-video (reference-to-video)
    const refIssue = referenceTypeIssue(input, ['image', 'video']);
    if (refIssue) return { error: refIssue };
    if (!prompt.trim()) return { error: 'Pika Kling 4.0 omni-video requires a prompt.' };
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !kling4Ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika Kling 4.0 omni-video aspect ratio.' };
    }
    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    if (imageRefs.length > 10)
      return { error: 'Pika Kling 4.0 allows at most 10 reference images.' };
    if (videoRefs.length > 4) return { error: 'Pika Kling 4.0 allows at most 4 reference videos.' };
    const contents: Record<string, unknown>[] = [{ type: 'prompt', text: prompt }];
    for (const url of imageRefs) contents.push({ type: 'refer_image', url });
    for (const url of videoRefs) contents.push({ type: 'feature_video', url });
    for (const [idx, el] of (args.elements ?? []).entries()) {
      const id = el.id?.trim() || `element_${idx + 1}`;
      if (el.video) {
        contents.push({ type: 'video_element', id, video_url: assetReferenceUrl(el.video) });
      } else if (el.images?.length) {
        const [front, ...rest] = el.images;
        contents.push({
          type: 'element',
          id,
          frontal_image_url: assetReferenceUrl(front!),
          ...(rest.length ? { reference_image_urls: rest.map(assetReferenceUrl) } : {}),
        });
      } else {
        return { error: 'Each Kling element requires at least one image or video asset.' };
      }
    }
    if (contents.length < 2) {
      return { error: 'Pika Kling 4.0 omni-video requires at least one reference or element.' };
    }
    return {
      body: {
        contents,
        duration: args.duration,
        resolution: res,
        aspect_ratio:
          !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
            ? 'adaptive'
            : args.aspectRatio,
        watermark: args.watermark ?? false,
      },
    };
  }

  if (spec.kind === 'minimax-h3') {
    if (args.audio === false) return { error: 'Pika MiniMax H3 native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Pika MiniMax H3 requires a prompt.' };
    if (prompt.length > 7_000) return { error: 'Pika MiniMax H3 prompt exceeds 7,000 characters.' };
    const resUpper = (args.resolution ?? '').toUpperCase();
    if (resUpper !== '768P' && resUpper !== '2K') {
      return { error: 'Pika MiniMax H3 supports 768p and 2K resolution.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 4 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Pika MiniMax H3 requires an integer duration from 4 through 15 seconds.' };
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < -1 || args.seed > 4_294_967_295)
    ) {
      return { error: 'Pika MiniMax H3 seed must be between -1 and 4,294,967,295.' };
    }
    const common: Record<string, unknown> = {
      prompt,
      duration: args.duration,
      resolution: resUpper,
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      aigc_watermark: args.watermark ?? false,
    };
    if (spec.operation === 'text-to-video') {
      if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
        return { error: 'Pika MiniMax H3 text-to-video requires an explicit aspect ratio.' };
      }
      if (args.aspectRatio && !minimaxH3Ratios.has(args.aspectRatio)) {
        return { error: 'Unsupported Pika MiniMax H3 aspect ratio.' };
      }
      return { body: { ...common, ratio: args.aspectRatio ?? '16:9' } };
    }
    if (spec.operation === 'image-to-video') {
      if (!args.firstFrame) return { error: 'Pika MiniMax H3 image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Pika MiniMax H3 image-to-video preserves source aspect ratio.' };
      }
      return {
        body: {
          ...common,
          first_frame_image: frameUrl(input, 'first'),
          ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
        },
      };
    }
    const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (refIssue) return { error: refIssue };
    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    if (!args.references?.length) {
      return { error: 'Pika MiniMax H3 reference-to-video requires at least one reference.' };
    }
    if (imageRefs.length > 9 || videoRefs.length > 3 || audioRefs.length > 3) {
      return { error: 'Pika MiniMax H3 supports at most 9 images, 3 videos, and 3 audio clips.' };
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== 'source' &&
      !minimaxH3Ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika MiniMax H3 aspect ratio.' };
    }
    return {
      body: {
        ...common,
        ratio:
          !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
            ? 'adaptive'
            : args.aspectRatio,
        ...(imageRefs.length ? { image_urls: imageRefs } : {}),
        ...(videoRefs.length ? { video_urls: videoRefs } : {}),
        ...(audioRefs.length ? { audio_urls: audioRefs } : {}),
      },
    };
  }

  if (spec.kind === 'gemini-omni-1.1') {
    if (args.audio === false)
      return { error: 'Gemini Omni 1.1 Flash native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Pika Gemini Omni 1.1 Flash requires a prompt.' };
    if (prompt.length > 10_000) {
      return { error: 'Pika Gemini Omni 1.1 Flash prompt exceeds 10,000 characters.' };
    }
    if (spec.operation === 'video-edit') {
      if (!args.sourceVideo)
        return { error: 'Pika Gemini Omni 1.1 Flash video-edit requires sourceVideo.' };
      if (args.resolution && args.resolution.toLowerCase() !== '720p') {
        return { error: 'Pika Gemini Omni 1.1 Flash video-edit inherits source resolution.' };
      }
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Pika Gemini Omni 1.1 Flash video-edit inherits source aspect ratio.' };
      }
      return { body: { prompt, video_url: sourceVideoUrl(input) } };
    }
    if (args.duration !== undefined && args.duration !== 5) {
      return {
        error:
          'Pika Gemini Omni 1.1 Flash uses model-determined duration; omit duration (or use the 5s default) or route via Google/fal/Runway for explicit duration.',
      };
    }
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!spec.resolutions.includes(res)) {
      return { error: 'Pika Gemini Omni 1.1 Flash supports 360p, 720p, 1080p, and 4K resolution.' };
    }
    if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
      return { error: 'Pika Gemini Omni 1.1 Flash requires an explicit 16:9 or 9:16 aspectRatio.' };
    }
    const ratio = args.aspectRatio ?? '16:9';
    if (ratio !== '16:9' && ratio !== '9:16') {
      return { error: 'Pika Gemini Omni 1.1 Flash supports 16:9 or 9:16 aspect ratio.' };
    }
    if (spec.operation === 'image-to-video') {
      if (!args.firstFrame)
        return { error: 'Pika Gemini Omni 1.1 Flash image-to-video requires firstFrame.' };
      const imageUrls = [
        frameUrl(input, 'first'),
        ...(args.lastFrame ? [frameUrl(input, 'last')] : []),
      ];
      return { body: { prompt, aspect_ratio: ratio, resolution: res, image_urls: imageUrls } };
    }
    if (spec.operation === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image']);
      if (refIssue)
        return {
          error: 'Pika Gemini Omni 1.1 Flash reference-to-video supports image references only.',
        };
      const imageRefs = referenceUrls(input, 'image');
      if (imageRefs.length < 1 || imageRefs.length > 6) {
        return {
          error: 'Pika Gemini Omni 1.1 Flash reference-to-video requires 1–6 image references.',
        };
      }
      return { body: { prompt, aspect_ratio: ratio, resolution: res, image_urls: imageRefs } };
    }
    return { body: { prompt, aspect_ratio: ratio, resolution: res } };
  }

  if (spec.kind === 'grok-1.5') {
    if (args.audio === false)
      return { error: 'Grok Imagine Video 1.5 native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Pika Grok Imagine Video 1.5 requires a prompt.' };
    if (!args.firstFrame)
      return { error: 'Pika Grok Imagine Video 1.5 image-to-video requires firstFrame.' };
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!spec.resolutions.includes(res)) {
      return { error: 'Pika Grok Imagine Video 1.5 supports 480p and 720p resolution.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 1 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Pika Grok Imagine Video 1.5 duration must be 1–15 integer seconds.' };
    }
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto' &&
      !grok15Ratios.has(args.aspectRatio)
    ) {
      return { error: 'Unsupported Pika Grok Imagine Video 1.5 aspect ratio.' };
    }
    return {
      body: {
        prompt,
        duration: args.duration,
        image_url: frameUrl(input, 'first'),
        resolution: res,
        ...(args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto'
          ? { aspect_ratio: args.aspectRatio }
          : {}),
      },
    };
  }

  // grok-v2v
  if (args.audio === false) return { error: 'Grok Imagine Video edit audio cannot be disabled.' };
  if (!prompt.trim()) return { error: 'Pika Grok Imagine Video edit requires a prompt.' };
  if (!args.sourceVideo) return { error: 'Pika Grok Imagine Video edit requires sourceVideo.' };
  if (args.resolution && !spec.resolutions.includes(args.resolution.toLowerCase())) {
    return { error: 'Pika Grok Imagine Video edit supports 480p and 720p resolution.' };
  }
  if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
    return { error: 'Pika Grok Imagine Video edit preserves source aspect ratio.' };
  }
  return { body: { prompt, video_url: sourceVideoUrl(input) } };
}
