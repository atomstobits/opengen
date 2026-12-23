import { runwayGptImageRatio } from '@media-router/catalog';
import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  referenceTypeIssue,
  referenceUrls,
  type AdapterContext,
} from './adapters.js';
import { firstReferenceShape, nearestShape } from './image-shape.js';

const GPT_IMAGE_RATIOS: Record<'1K' | '2K' | '4K', Record<string, string>> = {
  '1K': {
    '1:1': '1920:1920',
    '4:5': '1536:1920',
    '5:4': '1920:1536',
    '3:4': '1440:1920',
    '4:3': '1920:1440',
    '2:3': '1280:1920',
    '3:2': '1920:1280',
    '9:16': '1088:1920',
    '16:9': '1920:1088',
    '21:9': '2048:880',
  },
  '2K': {
    '1:1': '2560:2560',
    '4:5': '2048:2560',
    '5:4': '2560:2048',
    '3:4': '1920:2560',
    '4:3': '2560:1920',
    '2:3': '1712:2560',
    '3:2': '2560:1712',
    '9:16': '1440:2560',
    '16:9': '2560:1440',
    '21:9': '2912:1248',
  },
  '4K': {
    '1:1': '2880:2880',
    '4:5': '2560:3200',
    '5:4': '3200:2560',
    '3:4': '2448:3264',
    '4:3': '3264:2448',
    '2:3': '2336:3504',
    '3:2': '3504:2336',
    '9:16': '2160:3840',
    '16:9': '3840:2160',
    '21:9': '3840:1648',
  },
};

const NANO_BANANA_21_RATIOS: Record<'1K' | '2K' | '4K', Record<string, string>> = {
  '1K': {
    '1:1': '1024:1024',
    '2:3': '848:1264',
    '3:2': '1264:848',
    '3:4': '896:1200',
    '4:3': '1200:896',
    '4:5': '928:1152',
    '5:4': '1152:928',
    '9:16': '768:1376',
    '16:9': '1376:768',
    '21:9': '1584:672',
    '1:4': '512:2064',
    '4:1': '2064:512',
    '1:8': '352:2928',
    '8:1': '2928:352',
  },
  '2K': {
    '1:1': '2048:2048',
    '2:3': '1696:2528',
    '3:2': '2528:1696',
    '3:4': '1792:2400',
    '4:3': '2400:1792',
    '4:5': '1856:2304',
    '5:4': '2304:1856',
    '9:16': '1536:2752',
    '16:9': '2752:1536',
    '21:9': '3168:1344',
    '1:4': '1024:4128',
    '4:1': '4128:1024',
    '1:8': '704:5856',
    '8:1': '5856:704',
  },
  '4K': {
    '1:1': '4096:4096',
    '2:3': '3392:5056',
    '3:2': '5056:3392',
    '3:4': '3584:4800',
    '4:3': '4800:3584',
    '4:5': '3712:4608',
    '5:4': '4608:3712',
    '9:16': '3072:5504',
    '16:9': '5504:3072',
    '21:9': '6336:2688',
    '1:4': '2048:8256',
    '4:1': '8256:2048',
    '1:8': '1408:11712',
    '8:1': '11712:1408',
  },
};

const GROK_IMAGE_2_RATIOS: Record<'1K' | '2K', Record<string, string>> = {
  '1K': {
    '1:1': '1024:1024',
    '16:9': '1280:720',
    '9:16': '720:1280',
    '4:3': '1152:864',
    '3:4': '864:1152',
    '3:2': '1248:832',
    '2:3': '832:1248',
    '19.5:9': '1248:576',
    '9:19.5': '576:1248',
    '20:9': '1280:576',
    '9:20': '576:1280',
    '2:1': '1408:704',
    '1:2': '704:1408',
  },
  '2K': {
    '1:1': '2048:2048',
    '16:9': '2816:1584',
    '9:16': '1584:2816',
    '4:3': '2368:1776',
    '3:4': '1776:2368',
    '3:2': '2496:1664',
    '2:3': '1664:2496',
    '19.5:9': '2912:1344',
    '9:19.5': '1344:2912',
    '20:9': '3200:1440',
    '9:20': '1440:3200',
    '2:1': '2912:1456',
    '1:2': '1456:2912',
  },
};

const SEEDREAM5_PRO_RATIOS: Record<'1K' | '2K', Record<string, string>> = {
  '1K': {
    '1:1': '1024:1024',
    '4:3': '1184:896',
    '3:4': '896:1184',
    '16:9': '1376:768',
    '9:16': '768:1376',
    '3:2': '1296:864',
    '2:3': '864:1296',
  },
  '2K': {
    '1:1': '2048:2048',
    '4:3': '2304:1728',
    '3:4': '1728:2304',
    '16:9': '2720:1530',
    '9:16': '1530:2720',
    '3:2': '2496:1664',
    '2:3': '1664:2496',
  },
};

/** The listed ratio nearest to the first reference, for an edit that names none. */
function nearestRatio(
  { input, measuredInputs }: Omit<AdapterContext, 'jobId'>,
  listed: Record<string, string>,
): string {
  const shape = input.operation === 'image-edit' ? firstReferenceShape(measuredInputs) : undefined;
  return shape ? nearestShape(Object.keys(listed), shape) : '1:1';
}

const RUNWAY_IMAGE_MODELS = new Set([
  'gpt_image_2_5_sunburst',
  'gpt_image_2_5_flare',
  'gpt_image_2',
  'nano_banana_2.1',
  'grok_imagine_image_2',
  'seedream5_pro',
]);

export function isRunwayImageModel(upstreamModelId: string): boolean {
  return RUNWAY_IMAGE_MODELS.has(upstreamModelId);
}

export function runwayImageFields(
  context: Omit<AdapterContext, 'jobId'>,
): (keyof GenerationArguments)[] {
  const model = context.route.upstreamModelId;
  const editFields: (keyof GenerationArguments)[] =
    context.input.operation === 'image-edit' ? ['references'] : [];
  if (
    model === 'gpt_image_2_5_sunburst' ||
    model === 'gpt_image_2_5_flare' ||
    model === 'gpt_image_2'
  ) {
    return ['prompt', 'resolution', 'aspectRatio', 'quality', 'background', 'count', ...editFields];
  }
  if (model === 'nano_banana_2.1') {
    return ['prompt', 'resolution', 'aspectRatio', 'thinkingLevel', 'count', ...editFields];
  }
  if (model === 'grok_imagine_image_2') {
    return ['prompt', 'resolution', 'aspectRatio', 'quality', 'count', ...editFields];
  }
  return [
    'prompt',
    'resolution',
    'aspectRatio',
    'outputFormat',
    'grounding',
    'count',
    ...editFields,
  ];
}

export function runwayImageInput(
  context: Omit<AdapterContext, 'jobId'>,
): { body: Record<string, unknown> } | { error: string } | null {
  const model = context.route.upstreamModelId;
  if (!RUNWAY_IMAGE_MODELS.has(model)) return null;
  const { input, deployment } = context;
  if (deployment.providerId !== 'runway') return { error: 'Unsupported Runway deployment.' };
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') {
    return { error: `Runway ${model} supports text-to-image and image-edit only.` };
  }
  const issue =
    adapterInputIssue(context, runwayImageFields(context)) ?? referenceTypeIssue(input, ['image']);
  if (issue) return { error: issue };

  const args = input.input;
  const prompt = args.prompt ?? '';
  if (!prompt.trim()) return { error: `Runway ${model} requires a prompt.` };
  const refs = referenceUrls(input, 'image');
  if (input.operation === 'text-to-image' && refs.length > 0) {
    return { error: 'Text-to-image does not accept reference images.' };
  }

  if (
    model === 'gpt_image_2_5_sunburst' ||
    model === 'gpt_image_2_5_flare' ||
    model === 'gpt_image_2'
  ) {
    if (prompt.length > 32_000)
      return { error: `Runway ${model} prompt exceeds 32,000 characters.` };
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 10) {
      return { error: `Runway ${model} outputCount must be 1–10.` };
    }
    if (input.operation === 'image-edit' && (refs.length < 1 || refs.length > 16)) {
      return { error: `Runway ${model} image editing requires 1–16 reference images.` };
    }
    if (model === 'gpt_image_2_5_flare' && args.background === 'transparent') {
      return { error: 'Runway gpt_image_2_5_flare supports opaque or auto background only.' };
    }
    const allowedQualities =
      model === 'gpt_image_2'
        ? ['low', 'medium', 'high', 'auto']
        : ['low', 'medium', 'high', 'xhigh', 'max'];
    if (args.quality !== undefined && !allowedQualities.includes(args.quality)) {
      return { error: `Unsupported Runway ${model} quality.` };
    }
    const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K' | '4K';
    if (!GPT_IMAGE_RATIOS[tier]) {
      return { error: `Runway ${model} supports 1K, 2K, and 4K resolution.` };
    }
    // Runway bills "auto" at 4K rates, so an edit that names no ratio gets a listed one.
    const shape = runwayGptImageRatio(
      input,
      context.measuredInputs?.find(({ path }) => path === 'references[0].asset'),
    );
    const ratio = shape === 'auto' ? shape : GPT_IMAGE_RATIOS[tier][shape];
    if (!ratio) return { error: `Unsupported Runway ${model} aspect ratio.` };
    return {
      body: {
        model,
        promptText: prompt,
        ratio,
        quality: args.quality ?? 'high',
        ...(args.background !== undefined ? { background: args.background } : {}),
        ...(count > 1 ? { outputCount: count } : {}),
        ...(refs.length ? { referenceImages: refs.map((uri) => ({ uri })) } : {}),
      },
    };
  }

  if (model === 'nano_banana_2.1') {
    if (prompt.length > 45_000)
      return { error: 'Runway nano_banana_2.1 prompt exceeds 45,000 characters.' };
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 4) {
      return { error: 'Runway nano_banana_2.1 outputCount must be 1–4.' };
    }
    if (input.operation === 'image-edit' && (refs.length < 1 || refs.length > 14)) {
      return { error: 'Runway nano_banana_2.1 image editing requires 1–14 reference images.' };
    }
    if (
      args.thinkingLevel !== undefined &&
      !['minimal', 'medium', 'high'].includes(args.thinkingLevel)
    ) {
      return { error: 'Runway nano_banana_2.1 thinkingLevel must be minimal, medium, or high.' };
    }
    const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K' | '4K';
    if (!NANO_BANANA_21_RATIOS[tier]) {
      return { error: 'Runway nano_banana_2.1 supports 1K, 2K, and 4K resolution.' };
    }
    if (args.aspectRatio === 'source') {
      return { error: 'Runway nano_banana_2.1 requires an explicit aspect ratio.' };
    }
    const listed = NANO_BANANA_21_RATIOS[tier];
    const ratio =
      listed[
        !args.aspectRatio || args.aspectRatio === 'auto'
          ? nearestRatio(context, listed)
          : args.aspectRatio
      ];
    if (!ratio) return { error: 'Unsupported Runway nano_banana_2.1 aspect ratio.' };
    return {
      body: {
        model,
        promptText: prompt,
        ratio,
        ...(args.thinkingLevel !== undefined ? { thinkingLevel: args.thinkingLevel } : {}),
        ...(count > 1 ? { outputCount: count } : {}),
        ...(refs.length ? { referenceImages: refs.map((uri) => ({ uri })) } : {}),
      },
    };
  }

  if (model === 'grok_imagine_image_2') {
    if (prompt.length > 2_500) {
      return { error: 'Runway grok_imagine_image_2 prompt exceeds 2,500 characters.' };
    }
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 4) {
      return { error: 'Runway grok_imagine_image_2 outputCount must be 1–4.' };
    }
    if (input.operation === 'image-edit' && (refs.length < 1 || refs.length > 3)) {
      return { error: 'Runway grok_imagine_image_2 image editing requires 1–3 reference images.' };
    }
    if (args.quality !== undefined && !['low', 'medium', 'auto'].includes(args.quality)) {
      return { error: 'Runway grok_imagine_image_2 supports low or medium quality.' };
    }
    const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K';
    if (!GROK_IMAGE_2_RATIOS[tier]) {
      return { error: 'Runway grok_imagine_image_2 supports 1K and 2K resolution.' };
    }
    let ratio: string;
    if (
      args.aspectRatio === 'auto' ||
      (input.operation === 'image-edit' && (args.aspectRatio ?? 'source') === 'source')
    ) {
      ratio = tier === '2K' ? 'auto_2k' : 'auto_1k';
    } else {
      const mapped = GROK_IMAGE_2_RATIOS[tier][args.aspectRatio ?? '1:1'];
      if (!mapped) return { error: 'Unsupported Runway grok_imagine_image_2 aspect ratio.' };
      ratio = mapped;
    }
    return {
      body: {
        model,
        promptText: prompt,
        ratio,
        quality: args.quality === 'low' ? 'low' : 'medium',
        ...(input.operation === 'image-edit' ? { edit: true } : {}),
        ...(count > 1 ? { outputCount: count } : {}),
        ...(refs.length ? { referenceImages: refs.map((uri) => ({ uri })) } : {}),
      },
    };
  }

  // seedream5_pro
  if (prompt.length > 4_000)
    return { error: 'Runway seedream5_pro prompt exceeds 4,000 characters.' };
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    return { error: 'Runway seedream5_pro outputCount must be 1–4.' };
  }
  if (input.operation === 'image-edit' && (refs.length < 1 || refs.length > 10)) {
    return { error: 'Runway seedream5_pro image editing requires 1–10 reference images.' };
  }
  if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat)) {
    return { error: 'Runway seedream5_pro supports png and jpeg outputFormat.' };
  }
  const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K';
  if (!SEEDREAM5_PRO_RATIOS[tier]) {
    return { error: 'Runway seedream5_pro supports 1K and 2K resolution.' };
  }
  let ratio: string;
  if (
    args.aspectRatio === 'auto' ||
    (input.operation === 'image-edit' && (args.aspectRatio ?? 'source') === 'source')
  ) {
    ratio = tier === '2K' ? 'auto_2k' : 'auto_1k';
  } else {
    const mapped = SEEDREAM5_PRO_RATIOS[tier][args.aspectRatio ?? '1:1'];
    if (!mapped) return { error: 'Unsupported Runway seedream5_pro aspect ratio.' };
    ratio = mapped;
  }
  return {
    body: {
      model,
      promptText: prompt,
      ratio,
      ...(args.outputFormat !== undefined ? { outputFormat: args.outputFormat } : {}),
      ...(args.grounding !== undefined ? { grounding: args.grounding } : {}),
      ...(count > 1 ? { outputCount: count } : {}),
      ...(refs.length ? { referenceImages: refs.map((uri) => ({ uri })) } : {}),
    },
  };
}
