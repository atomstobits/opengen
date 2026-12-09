import {
  resolveRouteUpstreamModelId,
  type GenerateInput,
  type Route,
  type Source,
} from '@media-router/contracts';

export interface BoundedTokenEstimate {
  estimatedCostMicros: number;
  source: Source;
  notices: string[];
}

const NANO_PER_MICRO = 1_000n;
const PROTOCOL_FRAMING_TOKENS = 64;

const openAIModels = new Set([
  'gpt-image-2',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
]);
const openAI1K2KRatios = new Set(['1:1', '16:9', '9:16', '4:3', '3:4']);
const openAI4KRatios = new Set(['16:9', '9:16']);

const gptImage2OutputCeiling: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 1_000, '2K': 2_500, '4K': 6_000 },
  medium: { '1K': 2_500, '2K': 5_500, '4K': 12_000 },
  high: { '1K': 6_500, '2K': 14_000, '4K': 30_000 },
  auto: { '1K': 6_500, '2K': 14_000, '4K': 30_000 },
};

const gptImage25OutputCeiling: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 1_500, '2K': 3_500, '4K': 8_000 },
  medium: { '1K': 3_500, '2K': 7_500, '4K': 16_000 },
  high: { '1K': 8_000, '2K': 16_000, '4K': 32_000 },
  xhigh: { '1K': 12_000, '2K': 24_000, '4K': 48_000 },
  max: { '1K': 16_000, '2K': 32_000, '4K': 64_000 },
  auto: { '1K': 16_000, '2K': 32_000, '4K': 64_000 },
};

const gptImage26OutputCeiling: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 3_500, '2K': 7_500, '4K': 16_000 },
  medium: { '1K': 6_000, '2K': 12_000, '4K': 24_000 },
  high: { '1K': 8_000, '2K': 16_000, '4K': 32_000 },
  xhigh: { '1K': 12_000, '2K': 24_000, '4K': 48_000 },
  max: { '1K': 16_000, '2K': 32_000, '4K': 64_000 },
  auto: { '1K': 16_000, '2K': 32_000, '4K': 64_000 },
};

const googleImageRatios = new Set([
  '1:1',
  '1:4',
  '4:1',
  '1:8',
  '8:1',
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

interface GoogleImagePricingSpec {
  inputNano: bigint;
  thoughtNano: bigint;
  imageNano: bigint;
  imageTokens: Partial<Record<'0.5K' | '1K' | '2K' | '4K' | '8K', number>>;
  allowedThinking: readonly ('minimal' | 'medium' | 'high')[];
  defaultThinking: 'minimal' | 'medium' | 'high';
  pricingAnchor: string;
  rateLabel: string;
  checkedAt: string;
  allowBackground?: boolean;
}

const googleImagePricingSpecs: Record<string, GoogleImagePricingSpec> = {
  'gemini-nano-banana-3': {
    inputNano: 1_500n,
    thoughtNano: 7_500n,
    imageNano: 30_000n,
    imageTokens: { '1K': 1_120, '2K': 1_680, '4K': 3_780, '8K': 11_340 },
    allowedThinking: ['minimal', 'medium', 'high'],
    defaultThinking: 'medium',
    pricingAnchor: 'gemini-nano-banana-3',
    rateLabel: '$1.50/1M input, $7.50/1M thinking/text output, $30/1M image output',
    checkedAt: '2026-12-09',
    allowBackground: true,
  },
  'gemini-nano-banana-2.1': {
    inputNano: 1_500n,
    thoughtNano: 7_500n,
    imageNano: 30_000n,
    imageTokens: { '1K': 1_120, '2K': 1_680, '4K': 3_840 },
    allowedThinking: ['minimal', 'medium', 'high'],
    defaultThinking: 'medium',
    pricingAnchor: 'gemini-nano-banana-2.1',
    rateLabel: '$1.50/1M input, $7.50/1M thinking/text output, $30/1M image output',
    checkedAt: '2026-11-02',
  },
  'gemini-3-pro-image': {
    inputNano: 2_000n,
    thoughtNano: 12_000n,
    imageNano: 120_000n,
    imageTokens: { '1K': 1_120, '2K': 1_120, '4K': 2_000 },
    allowedThinking: ['high'],
    defaultThinking: 'high',
    pricingAnchor: 'gemini-3-pro-image',
    rateLabel: '$2.00/1M input, $12.00/1M thinking/text output, $120/1M image output',
    checkedAt: '2026-11-14',
  },
  'gemini-3.1-flash-image': {
    inputNano: 500n,
    thoughtNano: 3_000n,
    imageNano: 60_000n,
    imageTokens: { '0.5K': 747, '1K': 1_120, '2K': 1_680, '4K': 2_520 },
    allowedThinking: ['minimal', 'high'],
    defaultThinking: 'high',
    pricingAnchor: 'gemini-3.1-flash-image',
    rateLabel: '$0.50/1M input, $3.00/1M thinking/text output, $60/1M image output',
    checkedAt: '2026-11-14',
  },
  'gemini-3.1-flash-lite-image': {
    inputNano: 250n,
    thoughtNano: 1_500n,
    imageNano: 30_000n,
    imageTokens: { '1K': 1_120 },
    allowedThinking: ['minimal', 'high'],
    defaultThinking: 'high',
    pricingAnchor: 'gemini-3.1-flash-lite-image',
    rateLabel: '$0.25/1M input, $1.50/1M thinking/text output, $30/1M image output',
    checkedAt: '2026-11-14',
  },
};

const nanoBananaThoughtCeiling: Record<'minimal' | 'medium' | 'high', number> = {
  minimal: 2_048,
  medium: 8_192,
  high: 24_576,
};

const omniVideoTokensPerSecond: Record<'360p' | '720p' | '1080p' | '4K', number> = {
  '360p': 3_200,
  '720p': 6_000,
  '1080p': 12_000,
  '4K': 24_000,
};
const OMNI_THOUGHT_TOKEN_CEILING = 8_192;

const falOmni12PerSecondNanoUsd: Record<'360p' | '720p' | '1080p' | '4K', bigint> = {
  '360p': 27_300_000n,
  '720p': 81_900_000n,
  '1080p': 122_900_000n,
  '4K': 245_700_000n,
};

const minimaxImageOutputCeiling: Record<'1K' | '2K' | '4K', number> = {
  '1K': 2_048,
  '2K': 5_000,
  '4K': 20_000,
};
const MINIMAX_PROMPT_ENHANCE_CEILING = 16_384;

const byteplusSeedanceMaxPixels2x: Record<'480p' | '720p' | '1080p' | '4k', number> = {
  '480p': 428_544,
  '720p': 942_080,
  '1080p': 2_088_960,
  '4k': 8_355_840,
};
const byteplusSeedanceMaxPixels1x: Record<'480p' | '720p' | '1080p', number> = {
  '480p': 428_544,
  '720p': 962_560,
  '1080p': 2_088_960,
};

function byteplusNonVideoNanoPerToken(
  upstreamModelId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
): bigint | null {
  switch (upstreamModelId) {
    case 'dreamina-seedance-2-5-260628':
      return resolution === '4k' ? null : resolution === '1080p' ? 11_700n : 10_700n;
    case 'dreamina-seedance-2-5-flash-261115':
      return resolution === '480p' || resolution === '720p' ? 7_000n : null;
    case 'dreamina-seedance-2-0-260128':
      return resolution === '4k' ? 4_000n : resolution === '1080p' ? 7_700n : 7_000n;
    case 'dreamina-seedance-2-0-fast-260128':
      return resolution === '480p' || resolution === '720p' ? 5_600n : null;
    case 'dreamina-seedance-2-0-mini-260615':
      return resolution === '480p' || resolution === '720p' ? 3_500n : null;
    case 'seedance-1-0-pro-250528':
      return resolution === '4k' ? null : 2_500n;
    case 'seedance-1-0-pro-fast-251015':
      return resolution === '4k' ? null : 1_000n;
    default:
      return null;
  }
}

function nanoToMicrosCeil(nanoUsd: bigint): number | null {
  if (nanoUsd < 0n) return null;
  const micros = (nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

/** Conservative UTF-8 byte upper bound for byte-fallback BPE / SentencePiece text inputs. */
function maxTextTokens(...texts: (string | undefined)[]): number {
  let bytes = PROTOCOL_FRAMING_TOKENS;
  for (const text of texts) {
    if (text) bytes += Buffer.byteLength(text, 'utf8');
  }
  return bytes;
}

function openAIBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'openai' ||
    route.deploymentId !== 'openai-undisclosed' ||
    !openAIModels.has(route.upstreamModelId) ||
    input.operation !== 'text-to-image'
  )
    return null;

  const args = input.input;
  if (args.size) return null;
  const tier = (args.resolution ?? '').toUpperCase();
  if (tier !== '1K' && tier !== '2K' && tier !== '4K') return null;
  const ratio = args.aspectRatio ?? '1:1';
  if (tier === '4K' ? !openAI4KRatios.has(ratio) : !openAI1K2KRatios.has(ratio)) return null;

  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 10) return null;
  if (args.outputFormat && !['png', 'jpeg', 'webp'].includes(args.outputFormat)) return null;
  if (
    args.outputCompression !== undefined &&
    (args.outputFormat === undefined || args.outputFormat === 'png')
  )
    return null;
  if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  if (args.complexity !== undefined) {
    if (!route.upstreamModelId.startsWith('gpt-image-2.6-')) return null;
    if (!['low', 'medium', 'high'].includes(args.complexity)) return null;
  }

  const quality = args.quality ?? 'medium';
  const ceilings =
    route.upstreamModelId === 'gpt-image-2'
      ? gptImage2OutputCeiling
      : route.upstreamModelId.startsWith('gpt-image-2.6-')
        ? gptImage26OutputCeiling
        : gptImage25OutputCeiling;
  const perImageOutputTokens = ceilings[quality]?.[tier];
  if (!perImageOutputTokens) return null;

  const promptTokens = maxTextTokens(args.prompt);
  const outputTokens = count * perImageOutputTokens;
  // Standard rates per 1M tokens: $5 text input (5,000 nano-USD/tok), $30 image output (30,000 nano-USD/tok).
  const nanoUsd = BigInt(promptTokens) * 5_000n + BigInt(outputTokens) * 30_000n;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  const url =
    route.upstreamModelId === 'gpt-image-2'
      ? 'https://developers.openai.com/api/docs/pricing#image-generation-models'
      : `https://developers.openai.com/api/docs/models/${route.upstreamModelId}`;

  return {
    estimatedCostMicros,
    source: {
      url,
      checkedAt: route.upstreamModelId.startsWith('gpt-image-2.6-') ? '2026-11-14' : '2026-11-06',
      note: 'Conservative bounded max-token reservation for text-only standard generation ($5/1M text input, $30/1M image output). Image edits and custom pixel dimensions remain unpriced.',
    },
    notices: [
      `Bounded max-token reservation (${promptTokens} prompt-byte ceiling + ${outputTokens} ${tier} ${quality} image-output token ceiling at standard OpenAI token rates); settled against reported token usage on completion and unused reservation is released.`,
    ],
  };
}

function googleNanoBananaBoundedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  const spec = googleImagePricingSpecs[route.upstreamModelId];
  if (
    route.adapter !== 'google' ||
    route.deploymentId !== 'google-undisclosed' ||
    !spec ||
    input.operation !== 'text-to-image'
  )
    return null;

  const args = input.input;
  if (args.size || args.grounding) return null;
  if ((args.count ?? 1) !== 1) return null;
  const allowedOutputFormats =
    route.upstreamModelId === 'gemini-3.1-flash-lite-image' ? ['jpeg'] : ['png', 'jpeg'];
  if (args.outputFormat && !allowedOutputFormats.includes(args.outputFormat)) return null;
  if (args.background !== undefined) {
    if (!spec.allowBackground) return null;
    if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  }
  if (args.aspectRatio && !googleImageRatios.has(args.aspectRatio)) return null;

  const tier = (args.resolution ?? '').toUpperCase() as '0.5K' | '1K' | '2K' | '4K' | '8K';
  const imageTokens = spec.imageTokens[tier];
  if (!imageTokens) return null;

  const thinking = (args.thinkingLevel ?? spec.defaultThinking) as 'minimal' | 'medium' | 'high';
  if (!spec.allowedThinking.includes(thinking)) return null;
  const thoughtTokens = nanoBananaThoughtCeiling[thinking];
  if (!thoughtTokens) return null;

  const inputTokens = maxTextTokens(args.prompt, args.systemPrompt);
  const nanoUsd =
    BigInt(inputTokens) * spec.inputNano +
    BigInt(thoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  return {
    estimatedCostMicros,
    source: {
      url:
        route.upstreamModelId === 'gemini-nano-banana-3'
          ? `https://ai.google.dev/gemini-api/docs/pricing#${spec.pricingAnchor}`
          : `https://aistudio.google.com/docs/pricing#${spec.pricingAnchor}`,
      checkedAt: spec.checkedAt,
      note: `Conservative bounded max-token reservation for single-output text-to-image without grounding (${spec.rateLabel}). Reference/edit operations remain unpriced.`,
    },
    notices: [
      `Bounded max-token reservation (${inputTokens} input-byte ceiling + ${thoughtTokens} ${thinking}-thinking ceiling + ${imageTokens} ${tier} image-output tokens at standard Gemini Developer API rates); settled against reported modality token usage when unambiguous.`,
    ],
  };
}

function pikaNanoBanana3BoundedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'pika' ||
    route.deploymentId !== 'pika-undisclosed' ||
    resolveRouteUpstreamModelId(route, input.operation) !==
      'google/gemini-nano-banana-3/text-to-image' ||
    input.operation !== 'text-to-image'
  )
    return null;

  const args = input.input;
  if (
    args.size ||
    args.grounding !== undefined ||
    args.seed !== undefined ||
    args.systemPrompt !== undefined ||
    args.mask
  )
    return null;
  if ((args.count ?? 1) !== 1) return null;
  if (args.outputFormat && !['png', 'jpeg'].includes(args.outputFormat)) return null;
  if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  if (args.aspectRatio && args.aspectRatio !== 'auto' && !googleImageRatios.has(args.aspectRatio))
    return null;

  const spec = googleImagePricingSpecs['gemini-nano-banana-3']!;
  const tier = (args.resolution ?? '').toUpperCase() as '1K' | '2K' | '4K' | '8K';
  const imageTokens = spec.imageTokens[tier];
  if (!imageTokens) return null;

  const thinking = (args.thinkingLevel ?? spec.defaultThinking) as 'minimal' | 'medium' | 'high';
  if (!spec.allowedThinking.includes(thinking)) return null;
  const thoughtTokens = nanoBananaThoughtCeiling[thinking];
  if (!thoughtTokens) return null;

  const inputTokens = maxTextTokens(args.prompt);
  const nanoUsd =
    BigInt(inputTokens) * spec.inputNano +
    BigInt(thoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  return {
    estimatedCostMicros,
    source: {
      url: 'https://dev.pika.art/models/google/gemini-nano-banana-3/text-to-image',
      checkedAt: '2026-12-09',
      note: `Conservative bounded max-token reservation for single-output Pika Nano Banana 3 text-to-image (${spec.rateLabel}). Image editing remains unpriced.`,
    },
    notices: [
      `Bounded max-token reservation (${inputTokens} input-byte ceiling + ${thoughtTokens} ${thinking}-thinking ceiling + ${imageTokens} ${tier} image-output tokens at Pika published token rates); settled against authoritative Pika billing.charge_micro_usd on completion and unused reservation is released.`,
    ],
  };
}

function googleOmniBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  const is12 = route.upstreamModelId === 'gemini-omni-1.2-flash';
  const is11 = route.upstreamModelId === 'gemini-omni-1.1-flash';
  if (
    route.adapter !== 'google' ||
    route.deploymentId !== 'google-undisclosed' ||
    (!is11 && !is12) ||
    input.operation !== 'text-to-video'
  )
    return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  if (args.audio === false) return null;
  if (args.outputFormat && args.outputFormat !== 'mp4') return null;
  if (args.aspectRatio && !['16:9', '9:16'].includes(args.aspectRatio)) return null;
  if (typeof args.duration !== 'number' || !Number.isInteger(args.duration)) return null;
  const maxDuration = is12 ? 15 : 10;
  if (args.duration < 3 || args.duration > maxDuration) return null;

  const normalizedRes =
    (args.resolution ?? '').toUpperCase() === '4K'
      ? '4K'
      : ((args.resolution ?? '').toLowerCase() as '360p' | '720p' | '1080p');
  const perSecondTokens = omniVideoTokensPerSecond[normalizedRes];
  if (!perSecondTokens) return null;

  const inputTokens = maxTextTokens(args.prompt);
  const videoTokens = args.duration * perSecondTokens;
  const videoOutputNano = is12 ? 12_000n : 17_500n;
  const videoRateLabel = is12 ? '$12/1M' : '$17.50/1M';
  const nanoUsd =
    BigInt(inputTokens) * 1_500n +
    BigInt(OMNI_THOUGHT_TOKEN_CEILING) * 9_000n +
    BigInt(videoTokens) * videoOutputNano;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  return {
    estimatedCostMicros,
    source: {
      url: `https://aistudio.google.com/docs/pricing#${route.upstreamModelId}`,
      checkedAt: is12 ? '2026-11-14' : '2026-11-02',
      note: `Conservative bounded max-token reservation for single-output text-to-video ($1.50/1M input, $9/1M thinking/text output, ${videoRateLabel} video output). Frame, reference, edit and continuation operations remain unpriced.`,
    },
    notices: [
      `Bounded max-token reservation (${inputTokens} input-byte ceiling + ${OMNI_THOUGHT_TOKEN_CEILING} thinking/text ceiling + ${videoTokens} ${normalizedRes} video-output token ceiling for ${args.duration}s at standard Gemini Developer API rates); settled against reported modality token usage when unambiguous.`,
    ],
  };
}

function falGoogleOmni12BoundedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'fal' ||
    route.deploymentId !== 'fal-undisclosed' ||
    resolveRouteUpstreamModelId(route, input.operation) !==
      'google/gemini-omni-flash/v1.2/text-to-video' ||
    input.operation !== 'text-to-video'
  )
    return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  if (args.audio === false) return null;
  if (args.aspectRatio && !['16:9', '9:16'].includes(args.aspectRatio)) return null;
  if (typeof args.duration !== 'number' || !Number.isInteger(args.duration)) return null;
  if (args.duration < 3 || args.duration > 15) return null;

  const normalizedRes =
    (args.resolution ?? '').toUpperCase() === '4K'
      ? '4K'
      : ((args.resolution ?? '').toLowerCase() as '360p' | '720p' | '1080p');
  const perSecondNano = falOmni12PerSecondNanoUsd[normalizedRes];
  if (!perSecondNano) return null;

  const inputTokens = maxTextTokens(args.prompt);
  const nanoUsd = BigInt(inputTokens) * 1_500n + BigInt(args.duration) * perSecondNano;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  return {
    estimatedCostMicros,
    source: {
      url: 'https://fal.ai/models/google/gemini-omni-flash/v1.2/text-to-video',
      checkedAt: '2026-11-14',
      note: 'Conservative bounded reservation combining fal Gemini Omni Flash v1.2 output-second list rates ($0.0273/$0.0819/$0.1229/$0.2457 per second at 360p/720p/1080p/4K) with $1.50/1M input-token ceiling.',
    },
    notices: [
      `Bounded reservation (${inputTokens} input-byte ceiling at $1.50/1M tokens + ${args.duration}s ${normalizedRes} output video at fal list rates).`,
    ],
  };
}

function minimaxImageBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  const isStandard = route.upstreamModelId === 'MiniMax-H3-Image';
  const isHighspeed = route.upstreamModelId === 'MiniMax-H3-Image-Highspeed';
  if (
    route.adapter !== 'minimax' ||
    route.deploymentId !== 'minimax-undisclosed' ||
    (!isStandard && !isHighspeed) ||
    input.operation !== 'text-to-image'
  )
    return null;

  const args = input.input;
  if (args.size) return null;
  const tier = (args.resolution ?? '').toUpperCase() as '1K' | '2K' | '4K';
  const perImageOutputTokens = minimaxImageOutputCeiling[tier];
  if (!perImageOutputTokens) return null;

  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 10) return null;
  if (args.outputFormat && !['png', 'jpeg', 'webp'].includes(args.outputFormat)) return null;
  if (
    args.outputCompression !== undefined &&
    (args.outputFormat === undefined || args.outputFormat === 'png')
  )
    return null;

  const expansionDisabled =
    args.promptExpansion === false ||
    args.promptExpansion === 'none' ||
    args.promptExpansion === 'disabled';
  if (
    expansionDisabled &&
    (!args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source')
  )
    return null;
  if (args.aspectRatio === 'source') return null;

  const textTokens =
    maxTextTokens(args.prompt) + (expansionDisabled ? 0 : MINIMAX_PROMPT_ENHANCE_CEILING);
  const outputTokens = count * perImageOutputTokens;
  const imageOutNano = isHighspeed ? 7_600n : 3_800n;
  const outRateLabel = isHighspeed ? '$7.60/1M' : '$3.80/1M';
  const nanoUsd = BigInt(textTokens) * 2_300n + BigInt(outputTokens) * imageOutNano;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  return {
    estimatedCostMicros,
    source: {
      url: 'https://platform.minimax.io/docs/pricing/overview#image',
      checkedAt: '2026-11-14',
      note: `Conservative bounded max-token reservation for text-to-image ($2.30/1M text input including prompt enhancement, ${outRateLabel} image output; excluding temporary 4K promotional discounts). Image edits and custom pixel dimensions remain unpriced.`,
    },
    notices: [
      `Bounded max-token reservation (${textTokens} text/enhancement token ceiling + ${outputTokens} ${tier} image-output token ceiling at standard MiniMax token rates); settled against reported usage on completion and unused reservation is released.`,
    ],
  };
}

function byteplusVideoBoundedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'byteplus' ||
    route.deploymentId !== 'byteplus-modelark-ap-southeast-1' ||
    !['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation)
  )
    return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1 || args.draft) return null;
  if (args.outputFormat && args.outputFormat !== 'mp4') return null;
  if (args.sourceVideo) return null;
  if (args.references?.some((ref) => ref.type === 'video' || ref.type === 'document')) return null;
  if (typeof args.duration !== 'number' || !Number.isInteger(args.duration)) return null;

  const is1x = route.upstreamModelId.startsWith('seedance-1-0-pro');
  if (is1x && input.operation === 'reference-to-video') return null;
  const maxDuration = route.upstreamModelId.includes('2-5-') ? 30 : is1x ? 12 : 15;
  const minDuration = is1x ? 2 : 4;
  if (args.duration < minDuration || args.duration > maxDuration) return null;

  const normalizedRes = (args.resolution ?? '').toLowerCase() as '480p' | '720p' | '1080p' | '4k';
  const maxPixels = is1x
    ? normalizedRes === '4k'
      ? undefined
      : byteplusSeedanceMaxPixels1x[normalizedRes]
    : byteplusSeedanceMaxPixels2x[normalizedRes];
  const nanoPerToken = byteplusNonVideoNanoPerToken(route.upstreamModelId, normalizedRes);
  if (!maxPixels || nanoPerToken === null) return null;

  // Seedance VAE latent frame counts follow 25 + 4n (e.g. 5s @ 24fps = 121 frames, not 120);
  // include one 4-frame latent block ceiling so completion_tokens never exceeds reservation.
  const maxFrames = 24 * args.duration + 4;
  const maxTokens = Math.ceil((maxPixels * maxFrames) / 1024);
  const nanoUsd = BigInt(maxTokens) * nanoPerToken;
  const estimatedCostMicros = nanoToMicrosCeil(nanoUsd);
  if (estimatedCostMicros === null) return null;

  const perMillionUsd = (Number(nanoPerToken) / 1_000).toFixed(2);
  return {
    estimatedCostMicros,
    source: {
      url: 'https://docs.byteplus.com/en/docs/modelark/model-pricing',
      checkedAt:
        route.upstreamModelId === 'dreamina-seedance-2-5-flash-261115'
          ? '2026-11-27'
          : '2026-11-06',
      note: `Conservative bounded max-token reservation for non-video-input ModelArk Seedance generation ($${perMillionUsd}/1M tokens at ${normalizedRes}). Video-reference tasks incur variable input-video token charges and remain unpriced.`,
    },
    notices: [
      `Bounded max-token reservation (${maxTokens} ${normalizedRes} 24fps video-token ceiling for ${args.duration}s at $${perMillionUsd}/1M ModelArk tokens); settled against reported completion_tokens on completion and unused reservation is released.`,
    ],
  };
}

/**
 * Deterministic conservative token ceilings for first-party token-priced routes.
 * Flat per-output `route.rates` remain empty on token-billed routes so public tables never
 * misrepresent variable token billing as a fixed per-image or per-second list fee.
 */
export function boundedTokenEstimate(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  return (
    openAIBoundedQuote(route, input) ??
    googleNanoBananaBoundedQuote(route, input) ??
    pikaNanoBanana3BoundedQuote(route, input) ??
    googleOmniBoundedQuote(route, input) ??
    falGoogleOmni12BoundedQuote(route, input) ??
    minimaxImageBoundedQuote(route, input) ??
    byteplusVideoBoundedQuote(route, input)
  );
}
