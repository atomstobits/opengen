import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  frameUrl,
  numericDuration,
  referenceTypeIssue,
  referenceUrls,
  sourceVideoUrl,
  type AdapterContext,
} from './adapters.js';

const SEEDANCE2_RATIOS: Record<'480p' | '720p' | '1080p' | '4k', Record<string, string>> = {
  '480p': {
    '21:9': '992:432',
    '16:9': '864:496',
    '4:3': '752:560',
    '1:1': '640:640',
    '3:4': '560:752',
    '9:16': '496:864',
  },
  '720p': {
    '21:9': '1470:630',
    '16:9': '1280:720',
    '4:3': '1112:834',
    '1:1': '960:960',
    '3:4': '834:1112',
    '9:16': '720:1280',
  },
  '1080p': {
    '21:9': '2206:946',
    '16:9': '1920:1080',
    '4:3': '1664:1248',
    '1:1': '1440:1440',
    '3:4': '1248:1664',
    '9:16': '1080:1920',
  },
  '4k': {
    '21:9': '3840:1646',
    '16:9': '3840:2160',
    '4:3': '3840:2880',
    '1:1': '3840:3840',
    '3:4': '2880:3840',
    '9:16': '2160:3840',
  },
};

const WAN3_RATIOS: Record<'480p' | '720p' | '1080p', Record<string, string>> = {
  '480p': {
    '16:9': '832:480',
    '4:3': '720:544',
    '1:1': '624:624',
    '3:4': '544:720',
    '9:16': '480:832',
  },
  '720p': {
    '16:9': '1280:720',
    '4:3': '1104:832',
    '1:1': '960:960',
    '3:4': '832:1104',
    '9:16': '720:1280',
  },
  '1080p': {
    '16:9': '1920:1080',
    '4:3': '1648:1248',
    '1:1': '1440:1440',
    '3:4': '1248:1648',
    '9:16': '1080:1920',
  },
};

const GEMINI_OMNI_RATIOS: Record<'360p' | '720p' | '1080p' | '4k', Record<string, string>> = {
  '360p': { '16:9': '640:360', '9:16': '360:640' },
  '720p': { '16:9': '1280:720', '9:16': '720:1280' },
  '1080p': { '16:9': '1920:1080', '9:16': '1080:1920' },
  '4k': { '16:9': '3840:2160', '9:16': '2160:3840' },
};

const GROK_LITE_T2V_RATIOS: Record<'480p' | '720p' | '1080p', Record<string, string>> = {
  '480p': {
    '16:9': '848:480',
    '9:16': '480:848',
    '1:1': '480:480',
    '4:3': '640:480',
    '3:4': '480:640',
    '3:2': '720:480',
    '2:3': '480:720',
  },
  '720p': {
    '16:9': '1280:720',
    '9:16': '720:1280',
    '1:1': '720:720',
    '4:3': '960:720',
    '3:4': '720:960',
    '3:2': '1088:720',
    '2:3': '720:1088',
  },
  '1080p': {
    '16:9': '1904:1072',
    '9:16': '1072:1904',
    '1:1': '1424:1424',
    '4:3': '1648:1232',
    '3:4': '1232:1648',
    '3:2': '1744:1152',
    '2:3': '1152:1744',
  },
};

const HAILUO3_RATIOS = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const GROK15_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);

const RUNWAY_EXTENDED_VIDEO_MODELS = new Set([
  'seedance2',
  'seedance2_fast',
  'seedance2_mini',
  'wan3',
  'wan3_prime',
  'hailuo3',
  'h3_max',
  'gemini_omni_flash_1.2',
  'gemini_omni_flash_1.1',
  'grok_imagine_1_5',
  'grok_imagine_1_5_lite',
]);

/** Seedance keeps the shape of the first frame. The ratio that Runway wants sets only the resolution. */
export const seedanceFrameRatio = (aspectRatio: string | undefined): string =>
  !aspectRatio || aspectRatio === 'source' ? '16:9' : aspectRatio;

export function isRunwayExtendedVideoModel(upstreamModelId: string): boolean {
  return RUNWAY_EXTENDED_VIDEO_MODELS.has(upstreamModelId);
}

export function runwayExtendedVideoFields(
  context: Omit<AdapterContext, 'jobId'>,
): (keyof GenerationArguments)[] {
  const model = context.route.upstreamModelId;
  const op = context.input.operation;
  if (model === 'seedance2' || model === 'seedance2_fast' || model === 'seedance2_mini') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'seed',
      'bitrateMode',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  if (model === 'wan3' || model === 'wan3_prime') {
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
  if (model === 'hailuo3') {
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
  if (model === 'h3_max') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'promptExpansion',
      'seed',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
    ];
  }
  if (model === 'gemini_omni_flash_1.2' || model === 'gemini_omni_flash_1.1') {
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'video-edit' ? [] : ['duration' as const]),
      ...(op === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
      ...(op === 'video-edit' || op === 'video-extend'
        ? ['sourceVideo' as const, 'references' as const]
        : []),
    ];
  }
  if (model === 'grok_imagine_1_5') {
    return [
      'prompt',
      'resolution',
      'duration',
      'aspectRatio',
      'audio',
      'count',
      'outputFormat',
      ...(op === 'image-to-video' ? ['firstFrame' as const] : []),
      ...(op === 'reference-to-video' ? ['references' as const] : []),
    ];
  }
  // grok_imagine_1_5_lite
  return [
    'prompt',
    'resolution',
    'duration',
    'aspectRatio',
    'audio',
    'count',
    'outputFormat',
    ...(op === 'image-to-video' ? ['firstFrame' as const] : []),
  ];
}

export function runwayExtendedVideoInput(context: Omit<AdapterContext, 'jobId'>):
  | {
      endpoint: 'text_to_video' | 'image_to_video' | 'video_to_video';
      body: Record<string, unknown>;
    }
  | { error: string }
  | null {
  const model = context.route.upstreamModelId;
  if (!RUNWAY_EXTENDED_VIDEO_MODELS.has(model)) return null;
  const { input, deployment } = context;
  if (deployment.providerId !== 'runway') return { error: 'Unsupported Runway deployment.' };
  if (input.previousJobId) {
    return { error: `Runway ${model} requires explicit media assets rather than previousJobId.` };
  }
  const issue = adapterInputIssue(context, runwayExtendedVideoFields(context));
  if (issue) return { error: issue };

  const args = input.input;
  const op = input.operation;
  const prompt = args.prompt ?? '';
  if (args.count !== undefined && args.count !== 1)
    return { error: 'Runway returns one video per job.' };
  if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') {
    return { error: 'Runway video models return MP4.' };
  }

  // 1. Seedance 2.0 / 2.0 Fast / 2.0 Mini
  if (model === 'seedance2' || model === 'seedance2_fast' || model === 'seedance2_mini') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error: `Runway ${model} supports text-to-video, image-to-video, and reference-to-video.`,
      };
    }
    const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (refIssue) return { error: refIssue };
    if (op === 'text-to-video' && !prompt.trim())
      return { error: `Runway ${model} text-to-video requires a prompt.` };
    if (prompt.length > 10_000)
      return { error: `Runway ${model} prompt exceeds 10,000 characters.` };
    const res = (args.resolution ?? '720p').toLowerCase() as '480p' | '720p' | '1080p' | '4k';
    const allowedRes = model === 'seedance2' ? ['480p', '720p', '1080p', '4k'] : ['480p', '720p'];
    if (!allowedRes.includes(res)) {
      return { error: `Unsupported Runway ${model} resolution: ${args.resolution ?? 'none'}.` };
    }
    if (
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 4 ||
        numericDuration(input) > 15)
    ) {
      return { error: `Runway ${model} duration must be 4–15 integer seconds or auto.` };
    }
    if (
      args.bitrateMode !== undefined &&
      args.bitrateMode !== 'standard' &&
      args.bitrateMode !== 'high'
    ) {
      return { error: `Runway ${model} bitrateMode supports standard or high.` };
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 4_294_967_295)
    ) {
      return { error: `Runway ${model} seed must be 0–4,294,967,295.` };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) return { error: `Runway ${model} image-to-video requires firstFrame.` };
      const ratio = SEEDANCE2_RATIOS[res]?.[seedanceFrameRatio(args.aspectRatio)];
      if (!ratio)
        return {
          error: `Runway ${model} image-to-video keeps the shape of firstFrame. Set aspectRatio to source.`,
        };
      const promptImage = args.lastFrame
        ? [
            { uri: frameUrl(input, 'first'), position: 'first' },
            { uri: frameUrl(input, 'last'), position: 'last' },
          ]
        : frameUrl(input, 'first');
      return {
        endpoint: 'image_to_video',
        body: {
          model,
          ...(prompt.trim() ? { promptText: prompt } : {}),
          duration: args.duration ?? 'auto',
          ratio,
          audio: args.audio ?? true,
          ...(args.seed !== undefined ? { seed: args.seed } : {}),
          ...(args.bitrateMode !== undefined ? { bitrate: args.bitrateMode } : {}),
          promptImage,
        },
      };
    }
    if (args.aspectRatio === 'source')
      return { error: 'Source aspect ratio requires input media.' };
    if (args.aspectRatio === 'auto') {
      return {
        error: `Runway ${model} requires an explicit aspectRatio (21:9, 16:9, 4:3, 1:1, 3:4, or 9:16) rather than auto.`,
      };
    }
    const ratio = SEEDANCE2_RATIOS[res]?.[args.aspectRatio ?? '16:9'];
    if (!ratio) return { error: `Unsupported Runway ${model} aspect ratio.` };
    const common: Record<string, unknown> = {
      model,
      ...(prompt.trim() ? { promptText: prompt } : {}),
      duration: args.duration ?? 'auto',
      ratio,
      audio: args.audio ?? true,
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(args.bitrateMode !== undefined ? { bitrate: args.bitrateMode } : {}),
    };
    if (op === 'reference-to-video') {
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      if (!args.references?.length) {
        return { error: `Runway ${model} reference-to-video requires at least one reference.` };
      }
      if (
        imageRefs.length > 9 ||
        videoRefs.length > 3 ||
        audioRefs.length > 3 ||
        args.references.length > 12
      ) {
        return {
          error: `Runway ${model} allows at most 9 images, 3 videos, and 3 audio clips (12 total).`,
        };
      }
      return {
        endpoint: 'text_to_video',
        body: {
          ...common,
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(videoRefs.length
            ? { referenceVideos: videoRefs.map((uri) => ({ type: 'video', uri })) }
            : {}),
          ...(audioRefs.length
            ? { referenceAudio: audioRefs.map((uri) => ({ type: 'audio', uri })) }
            : {}),
        },
      };
    }
    return { endpoint: 'text_to_video', body: common };
  }

  // 2. Wan 3.0 & Wan 3.0 Prime
  if (model === 'wan3' || model === 'wan3_prime') {
    if (op !== 'text-to-video' && op !== 'image-to-video') {
      return { error: `Runway ${model} supports text-to-video and image-to-video.` };
    }
    if (!prompt.trim()) return { error: `Runway ${model} requires a prompt.` };
    if (prompt.length > 20_000)
      return { error: `Runway ${model} prompt exceeds 20,000 characters.` };
    const res = (args.resolution ?? '720p').toLowerCase() as '480p' | '720p' | '1080p';
    if (!WAN3_RATIOS[res]) return { error: `Runway ${model} supports 480p, 720p, and 1080p.` };
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 2 ||
      numericDuration(input) > 30
    ) {
      return { error: `Runway ${model} duration must be 2–30 integer seconds.` };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) return { error: `Runway ${model} image-to-video requires firstFrame.` };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return {
          error: `Runway ${model} image-to-video preserves first-frame aspect ratio via auto_${res}.`,
        };
      }
      const promptImage = args.lastFrame
        ? [
            { uri: frameUrl(input, 'first'), position: 'first' },
            { uri: frameUrl(input, 'last'), position: 'last' },
          ]
        : frameUrl(input, 'first');
      return {
        endpoint: 'image_to_video',
        body: {
          model,
          promptImage,
          promptText: prompt,
          duration: args.duration,
          ratio: `auto_${res}`,
          ...(args.audio !== undefined ? { audio: args.audio } : {}),
        },
      };
    }
    if (args.aspectRatio === 'source')
      return { error: 'Source aspect ratio requires input media.' };
    let ratio: string;
    if (!args.aspectRatio || args.aspectRatio === 'auto') {
      ratio = `auto_${res}`;
    } else {
      const mapped = WAN3_RATIOS[res][args.aspectRatio];
      if (!mapped) return { error: `Unsupported Runway ${model} aspect ratio.` };
      ratio = mapped;
    }
    return {
      endpoint: 'text_to_video',
      body: {
        model,
        promptText: prompt,
        duration: args.duration,
        ratio,
        ...(args.audio !== undefined ? { audio: args.audio } : {}),
      },
    };
  }

  // 3. MiniMax H3 (hailuo3)
  if (model === 'hailuo3') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error: 'Runway hailuo3 supports text-to-video, image-to-video, and reference-to-video.',
      };
    }
    if (args.audio === false) return { error: 'Runway hailuo3 native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Runway hailuo3 requires a prompt.' };
    if (prompt.length > 6_000) return { error: 'Runway hailuo3 prompt exceeds 6,000 characters.' };
    const resLower = (args.resolution ?? '768p').toLowerCase();
    if (resLower !== '768p' && resLower !== '2k') {
      return { error: 'Runway hailuo3 supports 768p and 2K resolution.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 5 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Runway hailuo3 requires an integer duration from 5 through 15 seconds.' };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) return { error: 'Runway hailuo3 image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Runway hailuo3 image-to-video preserves source aspect ratio.' };
      }
      const promptImage = args.lastFrame
        ? [
            { uri: frameUrl(input, 'first'), position: 'first' },
            { uri: frameUrl(input, 'last'), position: 'last' },
          ]
        : frameUrl(input, 'first');
      return {
        endpoint: 'image_to_video',
        body: {
          model,
          promptText: prompt,
          resolution: resLower,
          duration: args.duration,
          ratio: 'adaptive',
          promptImage,
        },
      };
    }
    if (op === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (refIssue) return { error: refIssue };
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      if (!args.references?.length) {
        return { error: 'Runway hailuo3 reference-to-video requires at least one reference.' };
      }
      if (imageRefs.length > 9 || videoRefs.length > 3 || audioRefs.length > 3) {
        return { error: 'Runway hailuo3 supports at most 9 images, 3 videos, and 3 audio clips.' };
      }
      const ratio =
        !args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source'
          ? 'adaptive'
          : args.aspectRatio;
      if (ratio !== 'adaptive' && !HAILUO3_RATIOS.has(ratio)) {
        return { error: 'Unsupported Runway hailuo3 aspect ratio.' };
      }
      return {
        endpoint: 'text_to_video',
        body: {
          model,
          promptText: prompt,
          resolution: resLower,
          duration: args.duration,
          ratio,
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(videoRefs.length
            ? { referenceVideos: videoRefs.map((uri) => ({ type: 'video', uri })) }
            : {}),
          ...(audioRefs.length
            ? { referenceAudio: audioRefs.map((uri) => ({ type: 'audio', uri })) }
            : {}),
        },
      };
    }
    if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
      return { error: 'Runway hailuo3 text-to-video requires a concrete aspectRatio.' };
    }
    const ratio = args.aspectRatio ?? '16:9';
    if (!HAILUO3_RATIOS.has(ratio)) {
      return { error: 'Unsupported Runway hailuo3 aspect ratio.' };
    }
    return {
      endpoint: 'text_to_video',
      body: {
        model,
        promptText: prompt,
        resolution: resLower,
        duration: args.duration,
        ratio,
      },
    };
  }

  // 4. MiniMax H3 Max (h3_max)
  if (model === 'h3_max') {
    if (op !== 'text-to-video' && op !== 'image-to-video') {
      return { error: 'Runway h3_max supports text-to-video and image-to-video.' };
    }
    if (args.audio === false) return { error: 'Runway h3_max native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Runway h3_max requires a prompt.' };
    if (prompt.length > 6_000) return { error: 'Runway h3_max prompt exceeds 6,000 characters.' };
    const res = (args.resolution ?? '768p').toLowerCase();
    if (res !== '480p' && res !== '768p') {
      return { error: 'Runway h3_max supports 480p and 768p resolution.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 5 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Runway h3_max requires an integer duration from 5 through 15 seconds.' };
    }
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 4_294_967_295)
    ) {
      return { error: 'Runway h3_max seed must be 0–4,294,967,295.' };
    }
    let promptExpansionMode: 'disabled' | 'balanced' | 'quality' | undefined;
    if (args.promptExpansion !== undefined) {
      if (
        args.promptExpansion === false ||
        args.promptExpansion === 'none' ||
        args.promptExpansion === 'disabled'
      ) {
        promptExpansionMode = 'disabled';
      } else if (args.promptExpansion === true || args.promptExpansion === 'balanced') {
        promptExpansionMode = 'balanced';
      } else if (args.promptExpansion === 'quality') {
        promptExpansionMode = 'quality';
      } else {
        return { error: 'Runway h3_max promptExpansion supports disabled, balanced, or quality.' };
      }
    }
    const common: Record<string, unknown> = {
      model,
      promptText: prompt,
      resolution: res,
      duration: args.duration,
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(promptExpansionMode ? { promptExpansionMode } : {}),
    };
    if (op === 'image-to-video') {
      if (!args.firstFrame) return { error: 'Runway h3_max image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Runway h3_max image-to-video preserves source aspect ratio.' };
      }
      const promptImage = args.lastFrame
        ? [
            { uri: frameUrl(input, 'first'), position: 'first' },
            { uri: frameUrl(input, 'last'), position: 'last' },
          ]
        : frameUrl(input, 'first');
      return { endpoint: 'image_to_video', body: { ...common, promptImage } };
    }
    if (args.aspectRatio && args.aspectRatio !== '16:9' && args.aspectRatio !== 'auto') {
      return {
        error:
          'Runway h3_max text-to-video does not expose custom aspect ratios beyond default 16:9.',
      };
    }
    return { endpoint: 'text_to_video', body: common };
  }

  // 5. Gemini Omni 1.2 Flash & 1.1 Flash
  if (model === 'gemini_omni_flash_1.2' || model === 'gemini_omni_flash_1.1') {
    const is12 = model === 'gemini_omni_flash_1.2';
    const maxDur = is12 ? 15 : 10;
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(op)
    ) {
      return { error: `Unsupported Runway ${model} operation.` };
    }
    if (args.audio === false) return { error: `Runway ${model} native audio cannot be disabled.` };
    if (!prompt.trim()) return { error: `Runway ${model} requires a prompt.` };
    if (prompt.length > 4_000) return { error: `Runway ${model} prompt exceeds 4,000 characters.` };
    const res = (args.resolution ?? '720p').toLowerCase() as '360p' | '720p' | '1080p' | '4k';
    if (!GEMINI_OMNI_RATIOS[res]) {
      return { error: `Runway ${model} supports 360p, 720p, 1080p, and 4K resolution.` };
    }
    if (
      op !== 'video-edit' &&
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 3 ||
        numericDuration(input) > maxDur)
    ) {
      return { error: `Runway ${model} duration must be 3–${maxDur} integer seconds or auto.` };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame) return { error: `Runway ${model} image-to-video requires firstFrame.` };
      if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
        return { error: `Runway ${model} requires an explicit 16:9 or 9:16 aspectRatio.` };
      }
      const ratioKey = args.aspectRatio ?? '16:9';
      const ratio = GEMINI_OMNI_RATIOS[res][ratioKey];
      if (!ratio) return { error: `Runway ${model} supports 16:9 or 9:16 aspect ratio.` };
      const promptImage = args.lastFrame
        ? [
            { uri: frameUrl(input, 'first'), position: 'first' },
            { uri: frameUrl(input, 'last'), position: 'last' },
          ]
        : frameUrl(input, 'first');
      return {
        endpoint: 'image_to_video',
        body: {
          model,
          promptImage,
          promptText: prompt,
          ratio,
          duration: args.duration ?? 'auto',
        },
      };
    }
    if (op === 'video-edit' || op === 'video-extend') {
      if (!args.sourceVideo) return { error: `Runway ${model} ${op} requires sourceVideo.` };
      const refIssue = referenceTypeIssue(input, ['image']);
      if (refIssue) return { error: `Runway ${model} ${op} supports image references only.` };
      const imageRefs = referenceUrls(input, 'image');
      if (imageRefs.length > 5)
        return { error: `Runway ${model} allows at most 5 reference images.` };
      let ratio: string | undefined;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        ratio = GEMINI_OMNI_RATIOS[res][args.aspectRatio];
        if (!ratio) return { error: `Runway ${model} supports 16:9 or 9:16 aspect ratio.` };
      } else if (!is12 && args.resolution !== undefined) {
        return {
          error:
            'Runway gemini_omni_flash_1.1 video-edit/video-extend derives output resolution from the source video when aspectRatio is source/omitted; omit resolution or pass an explicit 16:9 or 9:16 aspectRatio.',
        };
      }
      return {
        endpoint: 'video_to_video',
        body: {
          model,
          videoUri: sourceVideoUrl(input),
          promptText: prompt,
          mode: op === 'video-edit' ? 'edit' : 'extend',
          ...(is12 ? { resolution: res } : {}),
          ...(ratio ? { ratio } : {}),
          duration: op === 'video-edit' ? 'auto' : (args.duration ?? 'auto'),
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
        },
      };
    }
    // t2v / r2v
    if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
      return { error: `Runway ${model} requires an explicit 16:9 or 9:16 aspectRatio.` };
    }
    const ratioKey = args.aspectRatio ?? '16:9';
    const ratio = GEMINI_OMNI_RATIOS[res][ratioKey];
    if (!ratio) return { error: `Runway ${model} supports 16:9 or 9:16 aspect ratio.` };
    if (op === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image', 'video']);
      if (refIssue) return { error: `Runway ${model} supports image and video references only.` };
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      if (!args.references?.length) {
        return { error: `Runway ${model} reference-to-video requires at least one reference.` };
      }
      if (imageRefs.length > 5)
        return { error: `Runway ${model} allows at most 5 reference images.` };
      if (videoRefs.length > 3)
        return { error: `Runway ${model} allows at most 3 reference videos.` };
      return {
        endpoint: 'text_to_video',
        body: {
          model,
          promptText: prompt,
          ratio,
          duration: args.duration ?? 'auto',
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(videoRefs.length ? { referenceVideos: videoRefs.map((uri) => ({ uri })) } : {}),
        },
      };
    }
    return {
      endpoint: 'text_to_video',
      body: { model, promptText: prompt, ratio, duration: args.duration ?? 'auto' },
    };
  }

  // 6. Grok Imagine Video 1.5
  if (model === 'grok_imagine_1_5') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(op)) {
      return {
        error:
          'Runway grok_imagine_1_5 supports text-to-video, image-to-video, and reference-to-video.',
      };
    }
    if (args.audio === false)
      return { error: 'Runway grok_imagine_1_5 native audio cannot be disabled.' };
    if (!prompt.trim()) return { error: 'Runway grok_imagine_1_5 requires a prompt.' };
    if (prompt.length > 2_500)
      return { error: 'Runway grok_imagine_1_5 prompt exceeds 2,500 characters.' };
    const res = (args.resolution ?? '720p').toLowerCase();
    if (!['480p', '720p', '1080p'].includes(res)) {
      return { error: 'Runway grok_imagine_1_5 supports 480p, 720p, and 1080p.' };
    }
    if (
      !Number.isInteger(args.duration) ||
      numericDuration(input) < 1 ||
      numericDuration(input) > 15
    ) {
      return { error: 'Runway grok_imagine_1_5 duration must be 1–15 integer seconds.' };
    }
    if (op === 'image-to-video') {
      if (!args.firstFrame)
        return { error: 'Runway grok_imagine_1_5 image-to-video requires firstFrame.' };
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
        return { error: 'Runway grok_imagine_1_5 image-to-video preserves source aspect ratio.' };
      }
      return {
        endpoint: 'image_to_video',
        body: {
          model,
          promptImage: frameUrl(input, 'first'),
          promptText: prompt,
          resolution: res,
          duration: args.duration,
        },
      };
    }
    if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
      return { error: 'Runway grok_imagine_1_5 requires an explicit aspectRatio.' };
    }
    const ratio = args.aspectRatio ?? '16:9';
    if (!GROK15_RATIOS.has(ratio)) {
      return { error: 'Unsupported Runway grok_imagine_1_5 aspect ratio.' };
    }
    if (op === 'reference-to-video') {
      const refIssue = referenceTypeIssue(input, ['image', 'audio']);
      if (refIssue)
        return { error: 'Runway grok_imagine_1_5 supports image and audio references only.' };
      const imageRefs = referenceUrls(input, 'image');
      const audioRefs = referenceUrls(input, 'audio');
      if (!args.references?.length) {
        return {
          error: 'Runway grok_imagine_1_5 reference-to-video requires at least one reference.',
        };
      }
      if (imageRefs.length > 7)
        return { error: 'Runway grok_imagine_1_5 allows at most 7 reference images.' };
      if (audioRefs.length > 3)
        return { error: 'Runway grok_imagine_1_5 allows at most 3 reference audio clips.' };
      return {
        endpoint: 'text_to_video',
        body: {
          model,
          promptText: prompt,
          resolution: res,
          duration: args.duration,
          ratio,
          ...(imageRefs.length ? { references: imageRefs.map((uri) => ({ uri })) } : {}),
          ...(audioRefs.length
            ? { referenceAudio: audioRefs.map((uri) => ({ type: 'audio', uri })) }
            : {}),
        },
      };
    }
    return {
      endpoint: 'text_to_video',
      body: { model, promptText: prompt, resolution: res, duration: args.duration, ratio },
    };
  }

  // 7. Grok Imagine Video 1.5 Lite
  if (op !== 'text-to-video' && op !== 'image-to-video') {
    return { error: 'Runway grok_imagine_1_5_lite supports text-to-video and image-to-video.' };
  }
  if (args.audio === false)
    return { error: 'Runway grok_imagine_1_5_lite native audio cannot be disabled.' };
  if (!prompt.trim()) return { error: 'Runway grok_imagine_1_5_lite requires a prompt.' };
  if (prompt.length > 2_500) {
    return { error: 'Runway grok_imagine_1_5_lite prompt exceeds 2,500 characters.' };
  }
  const res = (args.resolution ?? '720p').toLowerCase() as '480p' | '720p' | '1080p';
  if (!GROK_LITE_T2V_RATIOS[res]) {
    return { error: 'Runway grok_imagine_1_5_lite supports 480p, 720p, and 1080p.' };
  }
  if (
    !Number.isInteger(args.duration) ||
    numericDuration(input) < 1 ||
    numericDuration(input) > 15
  ) {
    return { error: 'Runway grok_imagine_1_5_lite duration must be 1–15 integer seconds.' };
  }
  if (op === 'image-to-video') {
    if (!args.firstFrame)
      return { error: 'Runway grok_imagine_1_5_lite image-to-video requires firstFrame.' };
    if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto') {
      return {
        error: 'Runway grok_imagine_1_5_lite image-to-video preserves source aspect ratio.',
      };
    }
    return {
      endpoint: 'image_to_video',
      body: {
        model,
        promptImage: frameUrl(input, 'first'),
        promptText: prompt,
        duration: args.duration,
        ratio: `auto_${res}`,
      },
    };
  }
  if (args.aspectRatio === 'source' || args.aspectRatio === 'auto') {
    return { error: 'Runway grok_imagine_1_5_lite requires an explicit aspectRatio.' };
  }
  const ratioKey = args.aspectRatio ?? '16:9';
  const ratio = GROK_LITE_T2V_RATIOS[res][ratioKey];
  if (!ratio) return { error: 'Unsupported Runway grok_imagine_1_5_lite aspect ratio.' };
  return {
    endpoint: 'text_to_video',
    body: { model, promptText: prompt, duration: args.duration, ratio },
  };
}
