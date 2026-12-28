import {
  resolveRouteUpstreamModelId,
  type GenerateInput,
  type Route,
  type Source,
} from '@media-router/contracts';

export interface InputMediaHints {
  sourceAudioDurationSeconds?: number | null;
  /** Container-probed duration of `input.sourceVideo` in seconds (rounded up conservatively). */
  sourceVideoDurationSeconds?: number | null;
  /** Container-probed pixel dimensions of `input.sourceVideo` (width × height). */
  sourceVideoDimensions?: { width: number; height: number } | null;
  /** Container-probed pixel dimensions of image entries in `input.references` in reference order. */
  referenceImageDimensions?: Array<{ width: number; height: number } | null>;
  /** Container-probed durations of video entries in `input.references` in reference order. */
  referenceVideoDurationsSeconds?: Array<number | null>;
  /** Container-probed durations of video entries in `input.elements` in element order. */
  elementVideoDurationsSeconds?: Array<number | null>;
  /** Resolved billable output duration (seconds) of the owned source draft (`input.draftJobId`) or finalized delivery. */
  draftOutputDurationSeconds?: number | null;
  /** Resolved exact measured inherited input-video seconds from the owned source draft (`input.draftJobId`, unpadded). */
  draftInputVideoSeconds?: number | null;
  /** Conservative padded/bounded inherited input-video seconds for draft finalization admission holds. */
  draftInputVideoReservationSeconds?: number | null;
  /** Container-probed pixel dimensions of the delivered output video (for source-derived resolution settlement). */
  deliveredOutputVideoDimensions?: { width: number; height: number } | null;
  /** Container-probed duration of the delivered output video/audio in seconds (for auto/edit/audio settlement). */
  deliveredOutputDurationSeconds?: number | null;
  /** Verified count of delivered output artifacts (for variable-count sequential image batch settlement). */
  deliveredOutputCount?: number | null;
}

export interface BoundedTokenEstimate {
  /** Normal-case expected cost in micro-USD (guidance, UI display, and cost-preference routing). */
  estimatedCostMicros: number;
  /**
   * Internal conservative upper-bound wallet hold in micro-USD (always >= estimatedCostMicros).
   * Omitted when identical to `estimatedCostMicros`. Never exposed directly on external API/MCP responses.
   */
  reservationMicros?: number;
  source: Source;
  notices: string[];
}

export interface ManagedQuoteOptions {
  inputMedia?: InputMediaHints;
  /**
   * `'reservation'` (default) adds conservative headroom (`+1s` clip padding, max duration / 4K
   * ceilings when unmeasured) for admission holds. `'settlement'` uses unpadded measured durations
   * and fails closed (`null`) when required measurements are absent so verified-delivery fallback
   * never bills hold headroom or unmeasured ceilings. If a supplier lists two token rates, it uses
   * the higher one, because the supplier may have billed that.
   */
  settlementMode?: 'reservation' | 'settlement';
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
  high: { '1K': 7_500, '2K': 15_000, '4K': 30_000 },
  auto: { '1K': 7_500, '2K': 15_000, '4K': 30_000 },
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

// Canonical normal-case output tokens from OpenAI's GptImageTokenCalculator (matching published-pricing.ts:
// 1024x1024, 2048x2048, 3840x2160). Every entry stays <= the corresponding ceiling table above.
const gptImage2OutputTypical: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 196, '2K': 397, '4K': 371 },
  medium: { '1K': 1_756, '2K': 3_568, '4K': 3_336 },
  high: { '1K': 7_024, '2K': 14_272, '4K': 13_344 },
  auto: { '1K': 1_756, '2K': 3_568, '4K': 3_336 },
};

const gptImage25OutputTypical: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 196, '2K': 397, '4K': 371 },
  medium: { '1K': 439, '2K': 892, '4K': 865 },
  high: { '1K': 1_756, '2K': 3_568, '4K': 3_336 },
  xhigh: { '1K': 3_122, '2K': 6_343, '4K': 5_930 },
  max: { '1K': 7_024, '2K': 14_272, '4K': 13_344 },
  auto: { '1K': 439, '2K': 892, '4K': 865 },
};

// The calculator gives 2.6 4.2 times the tokens of 2.5 at low quality and 3.3 times at medium.
// From high upwards the two use the same number.
const gptImage26OutputTypical: Record<string, Record<'1K' | '2K' | '4K', number>> = {
  low: { '1K': 823, '2K': 1_667, '4K': 1_558 },
  medium: { '1K': 1_449, '2K': 2_944, '4K': 2_855 },
  high: gptImage25OutputTypical.high!,
  xhigh: gptImage25OutputTypical.xhigh!,
  max: { '1K': 7_024, '2K': 14_272, '4K': 13_344 },
  auto: { '1K': 1_449, '2K': 2_944, '4K': 2_855 },
};

// High-detail tiled image input ceiling (65 base + 16 tiles * 129 = 2,129; 4,096 provides >1.9x margin).
const OPENAI_IMAGE_INPUT_TOKEN_CEILING = 4_096;
const OPENAI_IMAGE_INPUT_TOKEN_TYPICAL = 512;
// fal GPT Image endpoints document $10/1M text output tokens in addition to image output tokens.
const FAL_GPT_TEXT_OUTPUT_TOKEN_CEILING = 1_024;

/**
 * True for Atlas Cloud's GPT Image 2.5 and 2.6. Our estimate counts text output there that the
 * final bill may leave out, and nobody has seen such a bill. Until then, show the estimate but
 * claim no saving with it.
 */
export function estimateAwaitsFirstBill({
  deploymentId,
  modelId,
}: Pick<Route, 'deploymentId' | 'modelId'>): boolean {
  return deploymentId === 'atlascloud-undisclosed' && /^openai\/gpt-image-2\.[56]-/.test(modelId);
}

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

// Gemini tiled image/document/video input token ceilings.
// Gemini PDFs support up to 1,000 pages within a 1,048,576-token context window; reserve
// against the full context ceiling because input preparation bounds bytes rather than page count.
const GOOGLE_IMAGE_INPUT_TOKEN_CEILING = 3_000;
const GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL = 258;
const GOOGLE_DOCUMENT_INPUT_TOKEN_CEILING = 1_048_576;
const GOOGLE_DOCUMENT_INPUT_TOKEN_TYPICAL = 4_096;
const GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND = 6_000;
const GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND_TYPICAL = 300;
const GOOGLE_AUDIO_INPUT_TOKENS_PER_SECOND = 1_000;
const GOOGLE_AUDIO_INPUT_TOKENS_PER_SECOND_TYPICAL = 32;
const GOOGLE_GROUNDING_FEE_NANO_USD = 35_000_000n; // $0.035 per grounded request

const PRICING_AUDIT_DATE = '2026-12-22';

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
  allowUpscale?: boolean;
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
    checkedAt: PRICING_AUDIT_DATE,
    allowBackground: true,
    allowUpscale: true,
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
    checkedAt: PRICING_AUDIT_DATE,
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
    checkedAt: PRICING_AUDIT_DATE,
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
    checkedAt: PRICING_AUDIT_DATE,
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
    checkedAt: PRICING_AUDIT_DATE,
  },
};

interface FalNanoBananaTokenSpec {
  inputNano: bigint;
  thoughtNano: bigint;
  imageNano: bigint;
  imageTokens: Partial<Record<'1K' | '2K' | '4K' | '8K', number>>;
  allowedThinking: readonly ('minimal' | 'medium' | 'high')[];
  defaultThinking: 'minimal' | 'medium' | 'high';
  rateLabel: string;
  checkedAt: string;
}

const falNanoBananaTokenSpecs: Record<string, FalNanoBananaTokenSpec> = {
  'google/nano-banana-3': {
    inputNano: 1_764n,
    thoughtNano: 8_823n,
    imageNano: 35_294n,
    imageTokens: { '1K': 1_120, '2K': 1_680, '4K': 3_780, '8K': 11_340 },
    allowedThinking: ['minimal', 'medium', 'high'],
    defaultThinking: 'medium',
    rateLabel: '$1.764/1M input, $8.823/1M thinking/text output, $35.294/1M image output',
    checkedAt: PRICING_AUDIT_DATE,
  },
  'google/nano-banana-2.1': {
    inputNano: 1_764n,
    thoughtNano: 8_823n,
    imageNano: 35_294n,
    imageTokens: { '1K': 1_120, '2K': 1_680, '4K': 3_840 },
    allowedThinking: ['minimal', 'medium', 'high'],
    defaultThinking: 'medium',
    rateLabel: '$1.764/1M input, $8.823/1M thinking/text output, $35.294/1M image output',
    checkedAt: PRICING_AUDIT_DATE,
  },
  'google/nano-banana-2-lite': {
    inputNano: 313n, // ceil($0.3125 / 1M in nano-USD)
    thoughtNano: 1_875n,
    imageNano: 37_500n,
    imageTokens: { '1K': 1_120 },
    allowedThinking: ['minimal', 'high'],
    defaultThinking: 'high',
    rateLabel: '$0.3125/1M input, $1.875/1M thinking/text output, $37.50/1M image output',
    checkedAt: PRICING_AUDIT_DATE,
  },
};

const nanoBananaThoughtCeiling: Record<'minimal' | 'medium' | 'high', number> = {
  minimal: 2_048,
  medium: 8_192,
  high: 24_576,
};
const nanoBananaThoughtTypical: Record<'minimal' | 'medium' | 'high', number> = {
  minimal: 256,
  medium: 768,
  high: 1_536,
};

const omniVideoTokensPerSecond: Record<'360p' | '720p' | '1080p' | '4K', number> = {
  '360p': 3_200,
  '720p': 6_000,
  '1080p': 12_000,
  '4K': 24_000,
};
// Published Gemini Omni conversions (published-pricing.ts):
// 1,931 / 5,792 / 8,688 / 17,376 tokens/second across 360p / 720p / 1080p / 4K.
const omniVideoTokensPerSecondTypical: Record<'360p' | '720p' | '1080p' | '4K', number> = {
  '360p': 1_931,
  '720p': 5_792,
  '1080p': 8_688,
  '4K': 17_376,
};
const OMNI_THOUGHT_TOKEN_CEILING = 8_192;
const OMNI_THOUGHT_TOKEN_TYPICAL = 512;

const falOmni12PerSecondNanoUsd: Record<'360p' | '720p' | '1080p' | '4K', bigint> = {
  '360p': 27_300_000n,
  '720p': 81_900_000n,
  '1080p': 122_900_000n,
  '4K': 245_700_000n,
};

const minimaxImageOutputCeiling: Record<'1K' | '2K' | '4K', number> = {
  '1K': 5_000,
  '2K': 5_000,
  '4K': 20_000,
};
const minimaxImageTierPixels: Record<'1K' | '2K' | '4K', number> = {
  '1K': 1024 * 1024,
  '2K': 2048 * 2048,
  '4K': 4096 * 4096,
};
// MiniMax bills one output token per 1,024 pixels: its API reference reports 4,080 tokens for
// 2720x1536 and 16,320 for 5440x3072. A smaller size is rendered on a 2048x2048 canvas and resized
// (`min_generation_area` in the MiniMax-H3-Image README), so 1K costs the same as 2K. MiniMax's
// published 1K costs and two settled fal samples (2026-12-16) match that. A settled 1K run with
// prompt expansion off billed about half of it.
const MINIMAX_IMAGE_PIXELS_PER_TOKEN = 1_024;
const MINIMAX_IMAGE_MIN_OUTPUT_TOKENS = 4_096;
const MINIMAX_IMAGE_MIN_OUTPUT_TOKENS_UNEXPANDED = 2_048;
const MINIMAX_PROMPT_ENHANCE_CEILING = 16_384;
const MINIMAX_IMAGE_INPUT_TOKEN_CEILING = 20_000;
// Averages fitted to the 18 example costs on MiniMax's pricing page (read 2026-12-22), which use
// 1024x1024 references. Prompt enhancement is billed as text input and grows with each reference.
const MINIMAX_PROMPT_ENHANCE_TYPICAL = 2_550;
const MINIMAX_PROMPT_ENHANCE_TYPICAL_PER_REFERENCE = 1_000;
const MINIMAX_IMAGE_INPUT_TOKEN_TYPICAL = 1_850;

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

/**
 * Standard 24fps frame pixel area for normal-case Seedance estimates, aligned with BytePlus
 * ModelArk's published 16:9 worked examples (480p: 409,600 px / 9,600 tok/s; 720p: 1280×720 /
 * 21,600 tok/s; 1080p: 1920×1080 / 48,600 tok/s; 4K: 3840×2160 / 194,400 tok/s).
 * Internal wallet reservations continue to use the larger tier-wide `byteplusSeedanceMaxPixels*`
 * ceilings plus 4-frame latent headroom so actual `completion_tokens` never exceeds the hold.
 */
function seedanceTypicalPixels(
  resolution: '480p' | '720p' | '1080p' | '4k',
  aspectRatio: string | undefined,
): number {
  const ratio = aspectRatio?.trim();
  if (resolution === '480p') {
    if (ratio === '4:3' || ratio === '3:4') return 400_384;
    if (ratio === '21:9') return 399_360;
    return 409_600;
  }
  if (resolution === '720p') {
    if (ratio === '4:3' || ratio === '3:4') return 927_408;
    if (ratio === '21:9') return 942_080;
    return 921_600;
  }
  if (resolution === '1080p') {
    return 2_073_600;
  }
  return 8_294_400;
}

function byteplusNanoPerToken(
  upstreamModelId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
  hasVideoInput: boolean,
): bigint | null {
  switch (upstreamModelId) {
    case 'dreamina-seedance-2-6-261215':
      if (resolution === '480p') return null;
      return resolution === '4k'
        ? hasVideoInput
          ? 3_200n
          : 5_200n
        : resolution === '1080p'
          ? hasVideoInput
            ? 7_700n
            : 12_800n
          : hasVideoInput
            ? 7_000n
            : 11_700n;
    case 'dreamina-seedance-2-5-260628':
      if (resolution === '4k') return null;
      return resolution === '1080p'
        ? hasVideoInput
          ? 7_000n
          : 11_700n
        : hasVideoInput
          ? 6_400n
          : 10_700n;
    case 'dreamina-seedance-2-5-flash-261115':
      return resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 4_300n
          : 7_000n
        : null;
    case 'dreamina-seedance-2-0-260128':
      return resolution === '4k'
        ? hasVideoInput
          ? 2_400n
          : 4_000n
        : resolution === '1080p'
          ? hasVideoInput
            ? 4_700n
            : 7_700n
          : hasVideoInput
            ? 4_300n
            : 7_000n;
    case 'dreamina-seedance-2-0-fast-260128':
      return resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 3_300n
          : 5_600n
        : null;
    case 'dreamina-seedance-2-0-mini-260615':
      return resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 2_100n
          : 3_500n
        : null;
    case 'seedance-1-0-pro-250528':
      return resolution === '4k' || hasVideoInput ? null : 2_500n;
    case 'seedance-1-0-pro-fast-251015':
      return resolution === '4k' || hasVideoInput ? null : 1_000n;
    default:
      return null;
  }
}

function pikaSeedanceSpec(
  upstreamModelId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
  hasVideoInput: boolean,
): { nanoPerToken: bigint; maxDuration: number; minDuration: number; is1x: boolean } | null {
  if (
    upstreamModelId === 'bytedance/seedance-2.6' ||
    upstreamModelId.startsWith('bytedance/seedance-2.6/')
  ) {
    if (resolution === '480p') return null;
    // Live Pika Seedance 2.6 token tariff (2026-12-18):
    // $11.30/1M at 720p, $12.40/1M at 1080p, $5.00/1M at 4K;
    // with video input: $6.80/1M at 720p, $7.40/1M at 1080p, $3.10/1M at 4K.
    const nano =
      resolution === '4k'
        ? hasVideoInput
          ? 3_100n
          : 5_000n
        : resolution === '1080p'
          ? hasVideoInput
            ? 7_400n
            : 12_400n
          : hasVideoInput
            ? 6_800n
            : 11_300n;
    return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
  }
  if (
    upstreamModelId === 'bytedance/seedance-2.5' ||
    upstreamModelId.startsWith('bytedance/seedance-2.5/')
  ) {
    if (resolution === '4k') return null;
    // Live Pika Seedance 2.5 token tariff (2026-12-14):
    // $10.70/1M at 480p/720p, $11.70/1M at 1080p; with video input: $6.40/1M at 480p/720p, $7.00/1M at 1080p.
    const nano =
      resolution === '1080p'
        ? hasVideoInput
          ? 7_000n
          : 11_700n
        : hasVideoInput
          ? 6_400n
          : 10_700n;
    return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
  }
  if (
    upstreamModelId === 'bytedance/seedance-2.5-flash' ||
    upstreamModelId.startsWith('bytedance/seedance-2.5-flash/')
  ) {
    if (resolution !== '480p' && resolution !== '720p') return null;
    // Live Pika Seedance 2.5 Flash token tariff (2026-12-14): $7.00/1M ($4.30/1M with video input).
    const nano = hasVideoInput ? 4_300n : 7_000n;
    return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
  }
  if (
    upstreamModelId === 'bytedance/seedance-2.0' ||
    upstreamModelId.startsWith('bytedance/seedance-2.0/')
  ) {
    // Published Pika Seedance 2.0 (2026-12-15): $7.00/1M (480p/720p), $7.70/1M (1080p), $4.00/1M (4K);
    // with video input: $4.30 / $4.70 / $2.40 per 1M.
    const nano =
      resolution === '4k'
        ? hasVideoInput
          ? 2_400n
          : 4_000n
        : resolution === '1080p'
          ? hasVideoInput
            ? 4_700n
            : 7_700n
          : hasVideoInput
            ? 4_300n
            : 7_000n;
    return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
  }
  if (
    upstreamModelId === 'bytedance/seedance-2.0-fast' ||
    upstreamModelId.startsWith('bytedance/seedance-2.0-fast/')
  ) {
    if (resolution !== '480p' && resolution !== '720p') return null;
    const nano = hasVideoInput ? 3_300n : 5_600n;
    return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
  }
  if (
    upstreamModelId === 'bytedance/seedance-2.0-mini' ||
    upstreamModelId.startsWith('bytedance/seedance-2.0-mini/')
  ) {
    if (resolution !== '480p' && resolution !== '720p') return null;
    const nano = hasVideoInput ? 2_100n : 3_500n;
    return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
  }
  return null;
}

function falSeedanceSpec(
  modelId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
  hasVideoInput: boolean,
  deploymentId?: string,
): {
  nanoPerToken: bigint;
  /** The billed rate, when the hold uses a higher one. */
  billedNanoPerToken?: bigint;
  maxDuration: number;
  minDuration: number;
  is1x: boolean;
} | null {
  if (deploymentId === 'fal-seedance-us-account-enabled') {
    if (modelId !== 'bytedance/seedance-2.0' || (resolution !== '480p' && resolution !== '720p'))
      return null;
    // US-hosted (2026-12-09 / 2026-12-15): $0.014/1k tokens ($0.0086016/1k with video input).
    const nano = hasVideoInput ? 8_602n : 14_000n;
    return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
  }
  switch (modelId) {
    case 'bytedance/seedance-2.6': {
      if (resolution === '480p') return null;
      // Live fal Seedance 2.6 token tariff (2026-12-22):
      // $0.0234/1k (720p), $0.0256/1k (1080p), $0.0104/1k (4K);
      // with video input: $0.0140/1k (720p), $0.0154/1k (1080p), $0.0064/1k (4K).
      const nano =
        resolution === '4k'
          ? hasVideoInput
            ? 6_400n
            : 10_400n
          : resolution === '1080p'
            ? hasVideoInput
              ? 15_400n
              : 25_600n
            : hasVideoInput
              ? 14_000n
              : 23_400n;
      return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
    }
    case 'bytedance/seedance-2.5': {
      if (resolution === '4k') return null;
      // $0.0214/1k at 480p/720p, $0.0234/1k at 1080p; 0.6x with video input.
      const base = resolution === '1080p' ? 23_400n : 21_400n;
      const nano = hasVideoInput ? (base * 600n + 999n) / 1_000n : base;
      return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
    }
    case 'bytedance/seedance-2.5-flash': {
      if (resolution !== '480p' && resolution !== '720p') return null;
      // $0.014/1k; 0.614x with video input.
      const nano = hasVideoInput ? 8_596n : 14_000n;
      return { nanoPerToken: nano, maxDuration: 30, minDuration: 4, is1x: false };
    }
    case 'bytedance/seedance-2.0': {
      // $0.014/1k at 480p/720p/1080p, $0.008/1k at 4K; with video: $0.0086016/1k or $0.0048/1k.
      const nano =
        resolution === '4k' ? (hasVideoInput ? 4_800n : 8_000n) : hasVideoInput ? 8_602n : 14_000n;
      return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
    }
    case 'bytedance/seedance-2.0-fast': {
      if (resolution !== '480p' && resolution !== '720p') return null;
      // fal's billing field and its $0.2419/s worked example both charge $0.0112/1k (0.6x with video).
      // Hold for the $0.014/1k in an editorial table on the same page; FAL_BILLING_KEY settles exact.
      return {
        nanoPerToken: hasVideoInput ? 8_400n : 14_000n,
        billedNanoPerToken: hasVideoInput ? 6_720n : 11_200n,
        maxDuration: 15,
        minDuration: 4,
        is1x: false,
      };
    }
    case 'bytedance/seedance-2.0-mini': {
      if (resolution !== '480p' && resolution !== '720p') return null;
      const nano = hasVideoInput ? 4_200n : 7_000n;
      return { nanoPerToken: nano, maxDuration: 15, minDuration: 4, is1x: false };
    }
    case 'bytedance/seedance-1.0-pro': {
      if (resolution === '4k' || hasVideoInput) return null;
      return { nanoPerToken: 2_500n, maxDuration: 12, minDuration: 2, is1x: true };
    }
    case 'bytedance/seedance-1.0-pro-fast': {
      if (resolution === '4k' || hasVideoInput) return null;
      return { nanoPerToken: 1_000n, maxDuration: 12, minDuration: 2, is1x: true };
    }
    default:
      return null;
  }
}

/**
 * Authoritative Atlas Cloud Seedance 2.x postpaid video-token rate in nano-USD per token
 * (1,000 nano-USD = $1.00 / 1M tokens). Shared by bounded managed quotes and adapter settlement.
 */
export function atlasCloudSeedanceTokenRateNano(
  modelId: string,
  deploymentId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
  hasVideoInput: boolean,
): bigint | null {
  const isUs = deploymentId === 'atlascloud-us';
  switch (modelId) {
    case 'bytedance/seedance-2.5': {
      if (resolution === '4k') return null;
      if (isUs) {
        if (resolution === '1080p') return hasVideoInput ? 12_672n : 21_186n;
        return hasVideoInput ? 11_520n : 19_260n;
      }
      if (resolution === '1080p') return hasVideoInput ? 8_580n : 14_345n;
      return hasVideoInput ? 7_800n : 13_041n;
    }
    case 'bytedance/seedance-2.5-flash': {
      if (isUs || (resolution !== '480p' && resolution !== '720p')) return null;
      return hasVideoInput ? 4_816n : 7_840n;
    }
    case 'bytedance/seedance-2.0': {
      if (isUs) {
        if (resolution === '4k') return hasVideoInput ? 4_320n : 7_033n;
        if (resolution === '1080p') return hasVideoInput ? 8_514n : 13_860n;
        return hasVideoInput ? 7_740n : 12_600n;
      }
      if (resolution === '4k') return hasVideoInput ? 2_949n : 4_800n;
      if (resolution === '1080p') return hasVideoInput ? 5_676n : 9_240n;
      return hasVideoInput ? 5_160n : 8_400n;
    }
    case 'bytedance/seedance-2.0-fast': {
      if (isUs || (resolution !== '480p' && resolution !== '720p')) return null;
      return hasVideoInput ? 4_224n : 7_168n;
    }
    case 'bytedance/seedance-2.0-mini': {
      if (isUs || (resolution !== '480p' && resolution !== '720p')) return null;
      return hasVideoInput ? 2_688n : 4_480n;
    }
    default:
      return null;
  }
}

function atlasCloudSeedanceSpec(
  modelId: string,
  deploymentId: string,
  resolution: '480p' | '720p' | '1080p' | '4k',
  hasVideoInput: boolean,
): { nanoPerToken: bigint; maxDuration: number; minDuration: number; is1x: boolean } | null {
  const nanoPerToken = atlasCloudSeedanceTokenRateNano(
    modelId,
    deploymentId,
    resolution,
    hasVideoInput,
  );
  if (nanoPerToken === null) return null;
  const is25 = modelId === 'bytedance/seedance-2.5' || modelId === 'bytedance/seedance-2.5-flash';
  return { nanoPerToken, maxDuration: is25 ? 30 : 15, minDuration: 4, is1x: false };
}

export function nanoToMicrosCeil(nanoUsd: bigint): number | null {
  if (nanoUsd < 0n) return null;
  const micros = (nanoUsd + NANO_PER_MICRO - 1n) / NANO_PER_MICRO;
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

/** Conservative UTF-8 byte upper bound for byte-fallback BPE / SentencePiece text inputs. */
export function maxTextTokens(...texts: (string | undefined)[]): number {
  let bytes = PROTOCOL_FRAMING_TOKENS;
  for (const text of texts) {
    if (text) bytes += Buffer.byteLength(text, 'utf8');
  }
  return bytes;
}

/** Typical BPE / SentencePiece text token estimate (~4 UTF-8 bytes per token) for normal-case guidance. */
export function typicalTextTokens(...texts: (string | undefined)[]): number {
  let bytes = 0;
  for (const text of texts) {
    if (text) bytes += Buffer.byteLength(text, 'utf8');
  }
  return Math.max(1, Math.ceil(bytes / 4));
}

function typicalReferenceVideoSeconds(
  videoRefCount: number,
  inputMedia: InputMediaHints | undefined,
  fallbackPerClipSeconds: number,
  maxTotalSeconds: number,
): number {
  if (videoRefCount <= 0) return 0;
  let total = 0;
  let allMeasured = true;
  for (let i = 0; i < videoRefCount; i++) {
    const probed = inputMedia?.referenceVideoDurationsSeconds?.[i];
    if (typeof probed === 'number' && Number.isFinite(probed) && probed > 0) {
      total += Math.ceil(probed);
    } else {
      allMeasured = false;
      total += fallbackPerClipSeconds;
    }
  }
  if (!allMeasured) {
    total = Math.min(total, maxTotalSeconds);
  }
  return total;
}

/**
 * Conservatively bounds an input video's duration in integer seconds.
 * When a container-probed duration is available, adds 1s ceiling headroom to cover provider
 * rounding; otherwise falls back to `maxClipSeconds`.
 */
export function boundedVideoInputSeconds(
  measuredSeconds: number | null | undefined,
  maxClipSeconds: number,
): { seconds: number; measured: boolean } {
  if (
    typeof measuredSeconds === 'number' &&
    Number.isFinite(measuredSeconds) &&
    measuredSeconds > 0
  ) {
    return { seconds: Math.ceil(measuredSeconds) + 1, measured: true };
  }
  return { seconds: maxClipSeconds, measured: false };
}

function sumReferenceVideoSeconds(
  videoRefCount: number,
  inputMedia: InputMediaHints | undefined,
  maxPerClipSeconds: number,
  maxTotalSeconds?: number,
): { seconds: number; allMeasured: boolean } {
  if (videoRefCount <= 0) return { seconds: 0, allMeasured: true };
  let total = 0;
  let allMeasured = true;
  for (let i = 0; i < videoRefCount; i++) {
    const probed = inputMedia?.referenceVideoDurationsSeconds?.[i];
    const bound = boundedVideoInputSeconds(probed, maxPerClipSeconds);
    if (!bound.measured) allMeasured = false;
    total += bound.seconds;
  }
  if (!allMeasured && maxTotalSeconds !== undefined) {
    total = Math.min(total, maxTotalSeconds);
  }
  return { seconds: total, allMeasured };
}

function openAITierFromArgs(
  args: GenerateInput['input'],
  extraRatios?: ReadonlySet<string>,
): '1K' | '2K' | '4K' | null {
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
      return null;
    }
    const area = width * height;
    return area <= 1_048_576 ? '1K' : area <= 4_194_304 ? '2K' : '4K';
  }
  const tier = (args.resolution ?? '').toUpperCase();
  if (tier !== '1K' && tier !== '2K' && tier !== '4K') return null;
  const ratio = args.aspectRatio ?? '1:1';
  if (extraRatios && (ratio === 'auto' || extraRatios.has(ratio))) return tier;
  if (tier === '4K' ? !openAI4KRatios.has(ratio) : !openAI1K2KRatios.has(ratio)) return null;
  return tier;
}

const pikaGptImageRatios = new Set([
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
const atlasCloudGptImageRatios = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '21:9',
]);

const ATLAS_GPT_IMAGE_EXPLICIT_SIZES = new Set([
  '1024x1024',
  '1024x768',
  '768x1024',
  '1024x1536',
  '1536x1024',
  '2048x2048',
  '2048x1152',
  '1152x2048',
  '2560x1088',
  '1088x2560',
  '2880x2160',
  '2160x2880',
  '3840x2160',
  '2160x3840',
]);

const ATLAS_GPT_IMAGE_TIER_SIZES: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1024x1024',
    '4:3': '1024x768',
    '3:4': '768x1024',
    '2:3': '1024x1536',
    '3:2': '1536x1024',
  },
  '2K': {
    '1:1': '2048x2048',
    '16:9': '2048x1152',
    '9:16': '1152x2048',
    '4:3': '2880x2160',
    '3:4': '2160x2880',
    '21:9': '2560x1088',
  },
  '4K': {
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '4:3': '2880x2160',
    '3:4': '2160x2880',
  },
};

export interface AtlasCloudGptImageResolvedSize {
  size: string;
  width: number | null;
  height: number | null;
  dynamic: boolean;
}

/**
 * Single source of truth for Atlas Cloud GPT Image output dimensions shared across wire payload
 * building, standard token-ceiling reservations, and Developer pixel-tier reservation/settlement.
 */
export function resolveAtlasCloudGptImageSize(
  args: GenerateInput['input'],
  isGpt2: boolean,
): AtlasCloudGptImageResolvedSize | null {
  if (args.size) {
    const key = `${args.size.width}x${args.size.height}`;
    if (!ATLAS_GPT_IMAGE_EXPLICIT_SIZES.has(key)) return null;
    return { size: key, width: args.size.width, height: args.size.height, dynamic: false };
  }
  const ratio = args.aspectRatio ?? '1:1';
  if (ratio === 'auto' || ratio === 'source') {
    if (isGpt2) return null;
    return { size: 'auto', width: null, height: null, dynamic: true };
  }
  const res = (args.resolution ?? '1K').toUpperCase();
  const mapped = ATLAS_GPT_IMAGE_TIER_SIZES[res]?.[ratio];
  if (!mapped) return null;
  const [wStr, hStr] = mapped.split('x');
  const width = Number(wStr);
  const height = Number(hStr);
  return { size: mapped, width, height, dynamic: false };
}

function openAICeilingTable(modelId: string) {
  if (modelId === 'gpt-image-2' || modelId === 'openai/gpt-image-2') return gptImage2OutputCeiling;
  if (modelId.includes('2.6')) return gptImage26OutputCeiling;
  return gptImage25OutputCeiling;
}

function openAITypicalTable(modelId: string) {
  if (modelId === 'gpt-image-2' || modelId === 'openai/gpt-image-2') return gptImage2OutputTypical;
  if (modelId.includes('2.6')) return gptImage26OutputTypical;
  return gptImage25OutputTypical;
}

function openAIBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  const isDirect =
    route.adapter === 'openai' &&
    route.deploymentId === 'openai-undisclosed' &&
    openAIModels.has(route.upstreamModelId);
  const isFal =
    route.adapter === 'fal' &&
    route.deploymentId === 'fal-undisclosed' &&
    route.modelId.startsWith('openai/gpt-image-');
  const isPika =
    route.adapter === 'pika' &&
    route.deploymentId === 'pika-undisclosed' &&
    route.modelId.startsWith('openai/gpt-image-');
  const isAtlasCloud =
    route.adapter === 'atlascloud' &&
    route.modelId.startsWith('openai/gpt-image-') &&
    (route.deploymentId === 'atlascloud-undisclosed' ||
      (route.deploymentId === 'atlascloud-developer-undisclosed' &&
        route.modelId === 'openai/gpt-image-2'));
  if (!isDirect && !isFal && !isPika && !isAtlasCloud) return null;
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;

  const args = input.input;
  const isAtlasGpt2 = isAtlasCloud && route.modelId === 'openai/gpt-image-2';
  let tier = openAITierFromArgs(
    args,
    isPika ? pikaGptImageRatios : isAtlasCloud ? atlasCloudGptImageRatios : undefined,
  );
  if (isAtlasCloud) {
    const resolvedAtlasSize = resolveAtlasCloudGptImageSize(args, isAtlasGpt2);
    if (!resolvedAtlasSize) return null;
    if (resolvedAtlasSize.dynamic) {
      tier = '4K';
    } else if (resolvedAtlasSize.width !== null && resolvedAtlasSize.height !== null) {
      // Derive the token tier from every resolved Atlas Cloud output dimension so shorthand
      // requests (e.g. 1K 3:2 -> 1536x1024 = 2K, 2K 4:3 -> 2880x2160 = 4K) match explicit size.
      const area = resolvedAtlasSize.width * resolvedAtlasSize.height;
      tier = area <= 1_048_576 ? '1K' : area <= 4_194_304 ? '2K' : '4K';
    }
  }
  if (!tier) return null;

  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > (isAtlasGpt2 ? 1 : 10)) return null;
  if (args.outputFormat) {
    const allowedFormats = isAtlasGpt2 ? ['png', 'jpeg'] : ['png', 'jpeg', 'webp'];
    if (!allowedFormats.includes(args.outputFormat)) return null;
  }
  if (
    args.outputCompression !== undefined &&
    (isPika || isAtlasCloud || args.outputFormat === undefined || args.outputFormat === 'png')
  )
    return null;
  if (isAtlasGpt2 && (args.background !== undefined || args.mask !== undefined)) return null;
  if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  if (args.complexity !== undefined) {
    if (!route.modelId.includes('2.6')) return null;
    if (!['low', 'medium', 'high'].includes(args.complexity)) return null;
  }

  const quality = args.quality ?? 'medium';
  const ceilings = openAICeilingTable(route.modelId);
  const perImageOutputTokens = ceilings[quality]?.[tier];
  const typicalPerImageOutputTokens = openAITypicalTable(route.modelId)[quality]?.[tier];
  if (!perImageOutputTokens || !typicalPerImageOutputTokens) return null;

  const imageInputs = (args.references?.length ?? 0) + (args.mask ? 1 : 0);
  if (input.operation === 'image-edit' && (args.references?.length ?? 0) < 1) return null;

  const promptTokens = maxTextTokens(args.prompt);
  const inputImageTokens = imageInputs * OPENAI_IMAGE_INPUT_TOKEN_CEILING;
  const outputTokens = count * perImageOutputTokens;
  const falTextOutNano = isFal ? BigInt(FAL_GPT_TEXT_OUTPUT_TOKEN_CEILING) * 10_000n : 0n;
  const atlasReasoningNano = estimateAwaitsFirstBill(route) ? BigInt(count) * 8_192n * 6_500n : 0n;
  // Standard rates per 1M tokens:
  // Direct/fal: $5 text input, $8 image input, $30 image output (+ $10 text out on fal).
  // Pika 2.5: $4.75 text input, $7.60 image input, $28.50 image output.
  // Pika GPT Image 2: $3.75 text / $22.50 out on t2i; $5.00 text / $8.00 image / $30.00 out on edit.
  // Atlas Cloud: GPT Image 2 ($5/$8/$30 std, $2.50/$4/$15 dev); GPT Image 2.5/2.6 ($3.25/$5.20/$19.50 + $6.50 reasoning).
  const textInNano = isAtlasCloud
    ? route.modelId === 'openai/gpt-image-2'
      ? route.deploymentId === 'atlascloud-developer-undisclosed'
        ? 2_500n
        : 5_000n
      : 3_250n
    : isPika
      ? route.modelId === 'openai/gpt-image-2'
        ? input.operation === 'image-edit'
          ? 5_000n
          : 3_750n
        : 4_750n
      : 5_000n;
  const imageInNano = isAtlasCloud
    ? route.modelId === 'openai/gpt-image-2'
      ? route.deploymentId === 'atlascloud-developer-undisclosed'
        ? 4_000n
        : 8_000n
      : 5_200n
    : isPika
      ? route.modelId === 'openai/gpt-image-2'
        ? 8_000n
        : 7_600n
      : 8_000n;
  const imageOutNano = isAtlasCloud
    ? route.modelId === 'openai/gpt-image-2'
      ? route.deploymentId === 'atlascloud-developer-undisclosed'
        ? 15_000n
        : 30_000n
      : 19_500n
    : isPika
      ? route.modelId === 'openai/gpt-image-2'
        ? input.operation === 'image-edit'
          ? 30_000n
          : 22_500n
        : 28_500n
      : 30_000n;
  const reserveNanoUsd =
    BigInt(promptTokens) * textInNano +
    BigInt(inputImageTokens) * imageInNano +
    BigInt(outputTokens) * imageOutNano +
    falTextOutNano +
    atlasReasoningNano;
  let reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;
  if (isFal) {
    // fal GPT Image totals round up to $0.0001 (100 micros).
    reservationMicros = Math.ceil(reservationMicros / 100) * 100;
  }

  const normalPromptTokens = typicalTextTokens(args.prompt);
  const normalInputImageTokens = imageInputs * OPENAI_IMAGE_INPUT_TOKEN_TYPICAL;
  const normalOutputTokens = count * typicalPerImageOutputTokens;
  const normalNanoUsd =
    BigInt(normalPromptTokens) * textInNano +
    BigInt(normalInputImageTokens) * imageInNano +
    BigInt(normalOutputTokens) * imageOutNano +
    atlasReasoningNano;
  let normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  if (isFal) {
    normalMicros = Math.ceil(normalMicros / 100) * 100;
  }
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  const url = isAtlasCloud
    ? 'https://www.atlascloud.ai/pricing/models'
    : isPika
      ? `https://dev.pika.art/models/${upstream}`
      : isFal
        ? `https://fal.ai/models/${upstream}`
        : route.upstreamModelId === 'gpt-image-2'
          ? 'https://developers.openai.com/api/docs/pricing#image-generation-models'
          : `https://developers.openai.com/api/docs/models/${route.upstreamModelId}`;

  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url,
      checkedAt: PRICING_AUDIT_DATE,
      note: isAtlasCloud
        ? `Token-billed Atlas Cloud ${input.operation} ($${(Number(textInNano) / 1000).toFixed(2)}/1M text input, $${(Number(imageInNano) / 1000).toFixed(2)}/1M image input, $${(Number(imageOutNano) / 1000).toFixed(2)}/1M image output).`
        : isPika
          ? `Token-billed Pika ${input.operation} ($${(Number(textInNano) / 1000).toFixed(2)}/1M text input, $${(Number(imageInNano) / 1000).toFixed(2)}/1M image input, $${(Number(imageOutNano) / 1000).toFixed(2)}/1M image output).`
          : `Token-billed ${input.operation} ($5/1M text input, $8/1M image input, $30/1M image output${isFal ? ', $10/1M text output' : ''}).`,
    },
    notices: [
      `Estimated token cost (~${normalPromptTokens} prompt${normalInputImageTokens > 0 ? ` + ~${normalInputImageTokens} image-input` : ''} + ~${normalOutputTokens} ${tier} ${quality} image-output${atlasReasoningNano > 0n ? ` + ${count * 8_192} reasoning/text-output ($6.50/1M)` : ''} tokens at standard ${isAtlasCloud ? 'Atlas Cloud GPT Image' : isPika ? 'Pika GPT Image' : isFal ? 'fal GPT Image' : 'OpenAI'} token rates); settled against ${isAtlasCloud ? 'agreed published/bounded tariff' : isPika ? 'authoritative Pika billing.charge_micro_usd' : 'exact reported usage'} on completion.${atlasReasoningNano > 0n ? ' No final Atlas Cloud bill for this model has been seen yet; it may be lower.' : ''}`,
    ],
  };
}

function googleInputMediaTokenTypical(
  input: GenerateInput,
  inputMedia: InputMediaHints | undefined,
  maxVideoClipSec: number,
): number {
  const args = input.input;
  let tokens = 0;
  if (args.firstFrame) tokens += GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL;
  if (args.lastFrame) tokens += GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL;
  if (args.mask) tokens += GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL;
  if (args.keyframes?.length) tokens += args.keyframes.length * GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL;
  if (args.sourceVideo) {
    const probed = inputMedia?.sourceVideoDurationSeconds;
    const seconds =
      typeof probed === 'number' && Number.isFinite(probed) && probed > 0
        ? Math.min(maxVideoClipSec, Math.ceil(probed))
        : Math.min(maxVideoClipSec, 5);
    tokens += seconds * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND_TYPICAL;
  } else if (input.previousJobId) {
    tokens += Math.min(maxVideoClipSec, 5) * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND_TYPICAL;
  }
  let videoIndex = 0;
  for (const ref of args.references ?? []) {
    if (ref.type === 'image') {
      tokens += GOOGLE_IMAGE_INPUT_TOKEN_TYPICAL;
    } else if (ref.type === 'document') {
      tokens += GOOGLE_DOCUMENT_INPUT_TOKEN_TYPICAL;
    } else if (ref.type === 'video') {
      const probed = inputMedia?.referenceVideoDurationsSeconds?.[videoIndex];
      const seconds =
        typeof probed === 'number' && Number.isFinite(probed) && probed > 0
          ? Math.min(maxVideoClipSec, Math.ceil(probed))
          : Math.min(maxVideoClipSec, 5);
      tokens += seconds * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND_TYPICAL;
      videoIndex += 1;
    } else if (ref.type === 'audio') {
      tokens += Math.min(maxVideoClipSec, 5) * GOOGLE_AUDIO_INPUT_TOKENS_PER_SECOND_TYPICAL;
    }
  }
  return tokens;
}

function googleInputMediaTokenCeiling(
  input: GenerateInput,
  inputMedia: InputMediaHints | undefined,
  maxVideoClipSec: number,
): { tokens: number; unmeasuredVideo: boolean } {
  const args = input.input;
  let tokens = 0;
  let unmeasuredVideo = false;
  if (args.firstFrame) tokens += GOOGLE_IMAGE_INPUT_TOKEN_CEILING;
  if (args.lastFrame) tokens += GOOGLE_IMAGE_INPUT_TOKEN_CEILING;
  if (args.mask) tokens += GOOGLE_IMAGE_INPUT_TOKEN_CEILING;
  if (args.keyframes?.length) tokens += args.keyframes.length * GOOGLE_IMAGE_INPUT_TOKEN_CEILING;
  if (args.sourceVideo) {
    const bound = boundedVideoInputSeconds(inputMedia?.sourceVideoDurationSeconds, maxVideoClipSec);
    if (!bound.measured) unmeasuredVideo = true;
    tokens += bound.seconds * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND;
  } else if (input.previousJobId) {
    unmeasuredVideo = true;
    tokens += maxVideoClipSec * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND;
  }
  let videoIndex = 0;
  for (const ref of args.references ?? []) {
    if (ref.type === 'image') {
      tokens += GOOGLE_IMAGE_INPUT_TOKEN_CEILING;
    } else if (ref.type === 'document') {
      tokens += GOOGLE_DOCUMENT_INPUT_TOKEN_CEILING;
    } else if (ref.type === 'video') {
      const bound = boundedVideoInputSeconds(
        inputMedia?.referenceVideoDurationsSeconds?.[videoIndex],
        maxVideoClipSec,
      );
      if (!bound.measured) unmeasuredVideo = true;
      tokens += bound.seconds * GOOGLE_VIDEO_INPUT_TOKENS_PER_SECOND;
      videoIndex += 1;
    } else if (ref.type === 'audio') {
      tokens += maxVideoClipSec * GOOGLE_AUDIO_INPUT_TOKENS_PER_SECOND;
    }
  }
  return { tokens, unmeasuredVideo };
}

function googleNanoBananaBoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  const spec = googleImagePricingSpecs[route.upstreamModelId];
  if (route.adapter !== 'google' || route.deploymentId !== 'google-undisclosed' || !spec) {
    return null;
  }
  const allowedOps: readonly string[] = spec.allowUpscale
    ? ['text-to-image', 'image-edit', 'image-upscale']
    : ['text-to-image', 'image-edit'];
  if (!allowedOps.includes(input.operation)) return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  const allowedOutputFormats =
    route.upstreamModelId === 'gemini-3.1-flash-lite-image' ? ['jpeg'] : ['png', 'jpeg'];
  if (args.outputFormat && !allowedOutputFormats.includes(args.outputFormat)) return null;
  if (args.background !== undefined) {
    if (!spec.allowBackground) return null;
    if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  }
  if (args.aspectRatio && args.aspectRatio !== 'source' && !googleImageRatios.has(args.aspectRatio))
    return null;

  const tier = (
    args.resolution ?? (input.operation === 'image-upscale' ? '2K' : '')
  ).toUpperCase() as '0.5K' | '1K' | '2K' | '4K' | '8K';
  if (input.operation === 'image-upscale' && !['2K', '4K', '8K'].includes(tier)) return null;
  const imageTokens = spec.imageTokens[tier];
  if (!imageTokens) return null;

  const thinking = (
    input.operation === 'image-upscale' ? 'minimal' : (args.thinkingLevel ?? spec.defaultThinking)
  ) as 'minimal' | 'medium' | 'high';
  if (!spec.allowedThinking.includes(thinking)) return null;
  const thoughtTokens = nanoBananaThoughtCeiling[thinking];
  if (!thoughtTokens) return null;

  const textTokens = maxTextTokens(args.prompt, args.systemPrompt);
  const mediaInput = googleInputMediaTokenCeiling(input, options?.inputMedia, 60);
  const inputTokens = textTokens + mediaInput.tokens;
  const groundingNano = args.grounding ? GOOGLE_GROUNDING_FEE_NANO_USD : 0n;
  const reserveNanoUsd =
    BigInt(inputTokens) * spec.inputNano +
    BigInt(thoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano +
    groundingNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  const normalInputTokens =
    typicalTextTokens(args.prompt, args.systemPrompt) +
    googleInputMediaTokenTypical(input, options?.inputMedia, 60);
  const normalThoughtTokens = nanoBananaThoughtTypical[thinking];
  const normalNanoUsd =
    BigInt(normalInputTokens) * spec.inputNano +
    BigInt(normalThoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano +
    groundingNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url:
        route.upstreamModelId === 'gemini-nano-banana-3'
          ? `https://ai.google.dev/gemini-api/docs/pricing#${spec.pricingAnchor}`
          : `https://aistudio.google.com/docs/pricing#${spec.pricingAnchor}`,
      checkedAt: spec.checkedAt,
      note: `Token-billed ${input.operation} (${spec.rateLabel}).`,
    },
    notices: [
      `Estimated token cost (~${normalInputTokens} input + ~${normalThoughtTokens} ${thinking}-thinking + ${imageTokens} ${tier} image-output tokens${args.grounding ? ' + grounding fee' : ''} at standard Gemini Developer API rates); settled against reported modality token usage on completion.`,
    ],
  };
}

function falNanoBananaTokenBoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'fal' || route.deploymentId !== 'fal-undisclosed') return null;
  const spec = falNanoBananaTokenSpecs[route.modelId];
  if (!spec) return null;
  if (!['text-to-image', 'image-edit', 'image-upscale'].includes(input.operation)) return null;

  const args = input.input;
  const count = args.count ?? 1;
  const maxCount = input.operation === 'image-upscale' ? 1 : 4;
  if (!Number.isInteger(count) || count < 1 || count > maxCount) return null;
  if (args.outputFormat && !['png', 'jpeg', 'webp'].includes(args.outputFormat)) return null;
  if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  if (
    args.aspectRatio &&
    args.aspectRatio !== 'auto' &&
    args.aspectRatio !== 'source' &&
    !googleImageRatios.has(args.aspectRatio)
  )
    return null;

  const tier = (
    args.resolution ?? (input.operation === 'image-upscale' ? '2K' : '1K')
  ).toUpperCase() as '1K' | '2K' | '4K' | '8K';
  if (input.operation === 'image-upscale' && !['2K', '4K', '8K'].includes(tier)) return null;
  const perImageTokens = spec.imageTokens[tier];
  if (!perImageTokens) return null;

  const thinking = (
    input.operation === 'image-upscale' ? 'minimal' : (args.thinkingLevel ?? spec.defaultThinking)
  ) as 'minimal' | 'medium' | 'high';
  if (!spec.allowedThinking.includes(thinking)) return null;
  const thoughtTokens = nanoBananaThoughtCeiling[thinking];

  const textTokens = maxTextTokens(args.prompt, args.systemPrompt);
  const mediaInput = googleInputMediaTokenCeiling(input, options?.inputMedia, 60);
  const inputTokens = textTokens + mediaInput.tokens;
  const groundingNano = args.grounding ? GOOGLE_GROUNDING_FEE_NANO_USD : 0n;
  const reserveNanoUsd =
    BigInt(inputTokens) * spec.inputNano +
    BigInt(thoughtTokens) * spec.thoughtNano * BigInt(count) +
    BigInt(perImageTokens) * spec.imageNano * BigInt(count) +
    groundingNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  const normalInputTokens =
    typicalTextTokens(args.prompt, args.systemPrompt) +
    googleInputMediaTokenTypical(input, options?.inputMedia, 60);
  const normalThoughtTokens = nanoBananaThoughtTypical[thinking];
  const normalNanoUsd =
    BigInt(normalInputTokens) * spec.inputNano +
    BigInt(normalThoughtTokens) * spec.thoughtNano * BigInt(count) +
    BigInt(perImageTokens) * spec.imageNano * BigInt(count) +
    groundingNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: spec.checkedAt,
      note: `Token-billed fal ${input.operation} (${spec.rateLabel}).`,
    },
    notices: [
      `Estimated token cost (~${normalInputTokens} input + ~${normalThoughtTokens * count} ${thinking}-thinking + ${perImageTokens * count} ${tier} image-output tokens at fal token rates); settled against fal billing events when configured.`,
    ],
  };
}

function pikaNanoBanana3BoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'pika' || route.deploymentId !== 'pika-undisclosed') return null;
  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  const isNb3 =
    upstream === 'google/gemini-nano-banana-3/text-to-image' ||
    upstream === 'google/gemini-nano-banana-3/image-to-image';
  const isNb21 =
    upstream === 'google/gemini-nano-banana-2.1/text-to-image' ||
    upstream === 'google/gemini-nano-banana-2.1/image-to-image';
  if (!isNb3 && !isNb21) return null;
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;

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
  const allowedFormats = isNb21 ? ['png', 'jpeg', 'webp'] : ['png', 'jpeg'];
  if (args.outputFormat && !allowedFormats.includes(args.outputFormat)) return null;
  if (args.background !== undefined && !isNb3) return null;
  if (args.background === 'transparent' && args.outputFormat === 'jpeg') return null;
  if (
    args.aspectRatio &&
    args.aspectRatio !== 'auto' &&
    args.aspectRatio !== 'source' &&
    !googleImageRatios.has(args.aspectRatio)
  )
    return null;

  const spec = isNb3
    ? googleImagePricingSpecs['gemini-nano-banana-3']!
    : googleImagePricingSpecs['gemini-nano-banana-2.1']!;
  const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K' | '4K' | '8K';
  const imageTokens = spec.imageTokens[tier];
  if (!imageTokens) return null;

  const thinking = (args.thinkingLevel ?? spec.defaultThinking) as 'minimal' | 'medium' | 'high';
  if (!spec.allowedThinking.includes(thinking)) return null;
  const thoughtTokens = nanoBananaThoughtCeiling[thinking];
  if (!thoughtTokens) return null;

  const textTokens = maxTextTokens(args.prompt);
  const mediaInput = googleInputMediaTokenCeiling(input, options?.inputMedia, 60);
  const inputTokens = textTokens + mediaInput.tokens;
  const reserveNanoUsd =
    BigInt(inputTokens) * spec.inputNano +
    BigInt(thoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  const normalInputTokens =
    typicalTextTokens(args.prompt) + googleInputMediaTokenTypical(input, options?.inputMedia, 60);
  const normalThoughtTokens = nanoBananaThoughtTypical[thinking];
  const normalNanoUsd =
    BigInt(normalInputTokens) * spec.inputNano +
    BigInt(normalThoughtTokens) * spec.thoughtNano +
    BigInt(imageTokens) * spec.imageNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: `https://dev.pika.art/models/${upstream}`,
      checkedAt: isNb3 ? '2026-12-09' : '2026-11-14',
      note: `Token-billed single-output Pika Nano Banana ${isNb3 ? '3' : '2.1'} ${input.operation} (${spec.rateLabel}).`,
    },
    notices: [
      `Estimated token cost (~${normalInputTokens} input + ~${normalThoughtTokens} ${thinking}-thinking + ${imageTokens} ${tier} image-output tokens at Pika published token rates); settled against authoritative Pika billing.charge_micro_usd on completion.`,
    ],
  };
}

function googleOmniBoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  const isGoogle = route.adapter === 'google' && route.deploymentId === 'google-undisclosed';
  const isPikaOmni11 =
    route.adapter === 'pika' &&
    route.deploymentId === 'pika-undisclosed' &&
    route.modelId === 'google/gemini-omni-1.1-flash';
  const is12 = isGoogle && route.upstreamModelId === 'gemini-omni-1.2-flash';
  const is11 = (isGoogle && route.upstreamModelId === 'gemini-omni-1.1-flash') || isPikaOmni11;
  if (
    (!is11 && !is12) ||
    !(
      isPikaOmni11
        ? ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit']
        : ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend']
    ).includes(input.operation)
  )
    return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  if (args.audio === false) return null;
  if (args.outputFormat && args.outputFormat !== 'mp4') return null;
  if (
    args.aspectRatio &&
    args.aspectRatio !== 'source' &&
    !(isPikaOmni11 && args.aspectRatio === 'auto') &&
    !['16:9', '9:16'].includes(args.aspectRatio)
  )
    return null;

  const maxDuration = is12 ? 15 : 10;
  let outputDuration: number;
  let durationFromSource = false;
  if (isPikaOmni11 && input.operation !== 'video-edit') {
    // Pika Gemini Omni 1.1 Flash chooses duration dynamically up to 10s; reserve for 10s ceiling.
    outputDuration = maxDuration;
  } else if (isPikaOmni11 && input.operation === 'video-edit' && args.duration !== undefined) {
    return null;
  } else if (typeof args.duration === 'number') {
    if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > maxDuration)
      return null;
    outputDuration = args.duration;
  } else if (args.duration === undefined && input.operation === 'video-edit') {
    const bound = boundedVideoInputSeconds(
      options?.inputMedia?.sourceVideoDurationSeconds,
      maxDuration,
    );
    outputDuration = Math.min(maxDuration, Math.max(3, bound.seconds));
    durationFromSource = true;
  } else {
    return null;
  }

  const normalizedRes =
    (args.resolution ?? '720p').toUpperCase() === '4K'
      ? '4K'
      : ((args.resolution ?? '720p').toLowerCase() as '360p' | '720p' | '1080p');
  // Pika video-edit inherits source video resolution (up to 4K), so reserve conservatively at 4K.
  const reserveRes = isPikaOmni11 && input.operation === 'video-edit' ? '4K' : normalizedRes;
  const perSecondTokens = omniVideoTokensPerSecond[reserveRes];
  if (!perSecondTokens) return null;

  const textTokens = maxTextTokens(args.prompt);
  const mediaInput = googleInputMediaTokenCeiling(input, options?.inputMedia, maxDuration);
  const inputTokens = textTokens + mediaInput.tokens;
  const videoTokens = outputDuration * perSecondTokens;
  // Effective December 3, 2026, Google automatically routes gemini-omni-1.1-flash to gemini-omni-1.2-flash and bills at $12/1M video output.
  // Pika also updated gemini-omni-1.1-flash to $12/1M video output (verified 2026-12-15).
  const videoOutputNano = 12_000n;
  const videoRateLabel = '$12/1M';
  const reserveNanoUsd =
    BigInt(inputTokens) * 1_500n +
    BigInt(OMNI_THOUGHT_TOKEN_CEILING) * 9_000n +
    BigInt(videoTokens) * videoOutputNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  const normalOutputDuration =
    typeof args.duration === 'number'
      ? args.duration
      : (() => {
          const probed = options?.inputMedia?.sourceVideoDurationSeconds;
          if (typeof probed === 'number' && Number.isFinite(probed) && probed > 0) {
            return Math.min(maxDuration, Math.max(3, Math.ceil(probed)));
          }
          return 5;
        })();
  const normalInputTokens =
    typicalTextTokens(args.prompt) +
    googleInputMediaTokenTypical(input, options?.inputMedia, maxDuration);
  const normalVideoTokens = normalOutputDuration * omniVideoTokensPerSecondTypical[normalizedRes];
  const normalNanoUsd =
    BigInt(normalInputTokens) * 1_500n +
    BigInt(OMNI_THOUGHT_TOKEN_TYPICAL) * 9_000n +
    BigInt(normalVideoTokens) * videoOutputNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: isPikaOmni11
        ? `https://dev.pika.art/models/${resolveRouteUpstreamModelId(route, input.operation)}`
        : `https://aistudio.google.com/docs/pricing#${route.upstreamModelId}`,
      checkedAt: PRICING_AUDIT_DATE,
      note: `Token-billed ${input.operation} ($1.50/1M input, $9/1M thinking/text output, ${videoRateLabel} video output${!isPikaOmni11 && !is12 ? '; gemini-omni-1.1-flash auto-routes to gemini-omni-1.2-flash rates effective Dec 3, 2026' : ''}).`,
    },
    notices: [
      `Estimated token cost (~${normalInputTokens} input + ~${OMNI_THOUGHT_TOKEN_TYPICAL} thinking/text + ~${normalVideoTokens} ${normalizedRes} video-output tokens for ${normalOutputDuration}s${durationFromSource ? ' source-derived' : ''} at ${isPikaOmni11 ? 'Pika' : 'standard Gemini Developer API'} rates); settled against ${isPikaOmni11 ? 'authoritative Pika billing.charge_micro_usd' : 'reported modality token usage'} on completion.`,
    ],
  };
}

function falGoogleOmni12BoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'fal' || route.deploymentId !== 'fal-undisclosed') return null;
  if (route.modelId !== 'google/gemini-omni-1.2-flash') return null;
  if (
    ![
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ].includes(input.operation)
  )
    return null;

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  if (args.audio === false) return null;
  if (
    args.aspectRatio &&
    args.aspectRatio !== 'source' &&
    args.aspectRatio !== 'auto' &&
    !['16:9', '9:16'].includes(args.aspectRatio)
  )
    return null;

  let outputDuration: number;
  if (input.operation === 'video-edit' && args.duration !== undefined) {
    return null;
  } else if (typeof args.duration === 'number') {
    if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > 15) return null;
    outputDuration = args.duration;
  } else if (args.duration === undefined && input.operation === 'video-edit') {
    const bound = boundedVideoInputSeconds(options?.inputMedia?.sourceVideoDurationSeconds, 15);
    outputDuration = Math.min(15, Math.max(3, bound.seconds));
  } else {
    return null;
  }

  const normalizedRes =
    (args.resolution ?? '720p').toUpperCase() === '4K'
      ? '4K'
      : ((args.resolution ?? '720p').toLowerCase() as '360p' | '720p' | '1080p');
  const perSecondNano = falOmni12PerSecondNanoUsd[normalizedRes];
  if (!perSecondNano) return null;

  const textTokens = maxTextTokens(args.prompt);
  const mediaInput = googleInputMediaTokenCeiling(input, options?.inputMedia, 15);
  const inputTokens = textTokens + mediaInput.tokens;
  const reserveNanoUsd = BigInt(inputTokens) * 1_500n + BigInt(outputDuration) * perSecondNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  const normalOutputDuration =
    typeof args.duration === 'number'
      ? args.duration
      : (() => {
          const probed = options?.inputMedia?.sourceVideoDurationSeconds;
          if (typeof probed === 'number' && Number.isFinite(probed) && probed > 0) {
            return Math.min(15, Math.max(3, Math.ceil(probed)));
          }
          return 5;
        })();
  const normalInputTokens =
    typicalTextTokens(args.prompt) + googleInputMediaTokenTypical(input, options?.inputMedia, 15);
  const normalNanoUsd =
    BigInt(normalInputTokens) * 1_500n + BigInt(normalOutputDuration) * perSecondNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: PRICING_AUDIT_DATE,
      note: 'fal Gemini Omni Flash v1.2 output-second list rates ($0.0273/$0.0819/$0.1229/$0.2457 per second at 360p/720p/1080p/4K) plus $1.50/1M input tokens.',
    },
    notices: [
      `Estimated cost (~${normalInputTokens} input tokens at $1.50/1M + ${normalOutputDuration}s ${normalizedRes} output video at fal list rates).`,
    ],
  };
}

function minimaxImageOutputTokens(
  args: GenerateInput['input'],
  expansionDisabled: boolean,
): {
  tierLabel: string;
  perImageOutputTokens: number;
  typicalPerImageOutputTokens: number;
} | null {
  const typicalTokensForArea = (area: number) =>
    Math.max(
      expansionDisabled
        ? MINIMAX_IMAGE_MIN_OUTPUT_TOKENS_UNEXPANDED
        : MINIMAX_IMAGE_MIN_OUTPUT_TOKENS,
      Math.ceil(area / MINIMAX_IMAGE_PIXELS_PER_TOKEN),
    );
  if (args.size) {
    const { width, height } = args.size;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width * height < 655_360 ||
      width * height > 20_000_000 ||
      width / height < 1 / 3 ||
      width / height > 3
    )
      return null;
    const area = width * height;
    const tokens =
      area <= 4_500_000
        ? minimaxImageOutputCeiling['2K']
        : Math.max(minimaxImageOutputCeiling['4K'], Math.ceil(area / 800));
    return {
      tierLabel: `${width}x${height}`,
      perImageOutputTokens: tokens,
      typicalPerImageOutputTokens: typicalTokensForArea(area),
    };
  }
  const tier = (args.resolution ?? '2K').toUpperCase() as '1K' | '2K' | '4K';
  const perImageOutputTokens = minimaxImageOutputCeiling[tier];
  if (!perImageOutputTokens) return null;
  return {
    tierLabel: tier,
    perImageOutputTokens,
    typicalPerImageOutputTokens: typicalTokensForArea(minimaxImageTierPixels[tier]),
  };
}

function minimaxImageBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  const isDirect =
    route.adapter === 'minimax' &&
    route.deploymentId === 'minimax-undisclosed' &&
    (route.upstreamModelId === 'MiniMax-H3-Image' ||
      route.upstreamModelId === 'MiniMax-H3-Image-Highspeed');
  const isFal =
    route.adapter === 'fal' &&
    route.deploymentId === 'fal-undisclosed' &&
    (route.modelId === 'minimax/h3-image' || route.modelId === 'minimax/h3-image-highspeed');
  if (!isDirect && !isFal) return null;
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;

  const isHighspeed = route.modelId === 'minimax/h3-image-highspeed';
  const args = input.input;
  // Image edits always apply prompt enhancement; only text-to-image can turn it off.
  const expansionDisabled =
    input.operation === 'text-to-image' &&
    (args.promptExpansion === false ||
      args.promptExpansion === 'none' ||
      args.promptExpansion === 'disabled');
  const resolved = minimaxImageOutputTokens(args, expansionDisabled);
  if (!resolved) return null;

  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 10) return null;
  if (args.outputFormat && !['png', 'jpeg', 'webp'].includes(args.outputFormat)) return null;
  if (
    args.outputCompression !== undefined &&
    (args.outputFormat === undefined || args.outputFormat === 'png')
  )
    return null;

  if (
    isDirect &&
    input.operation === 'text-to-image' &&
    expansionDisabled &&
    !args.size &&
    (!args.aspectRatio || args.aspectRatio === 'auto' || args.aspectRatio === 'source')
  )
    return null;
  if (input.operation === 'text-to-image' && args.aspectRatio === 'source') return null;

  const refImageCount = args.references?.length ?? 0;
  if (input.operation === 'image-edit' && refImageCount < 1) return null;

  // Input tokens are billed for each output image: MiniMax's edit reference reports exactly twice
  // the text and image input tokens for n = 2.
  const textTokens =
    count * (maxTextTokens(args.prompt) + (expansionDisabled ? 0 : MINIMAX_PROMPT_ENHANCE_CEILING));
  const inputImageTokens = count * refImageCount * MINIMAX_IMAGE_INPUT_TOKEN_CEILING;
  const outputTokens = count * resolved.perImageOutputTokens;
  const imageInNano = isHighspeed ? 3_000n : 1_500n;
  const imageOutNano = isHighspeed ? 7_600n : 3_800n;
  const outRateLabel = isHighspeed ? '$7.60/1M' : '$3.80/1M';
  const reserveNanoUsd =
    BigInt(textTokens) * 2_300n +
    BigInt(inputImageTokens) * imageInNano +
    BigInt(outputTokens) * imageOutNano;
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  // fal generates all images "from one expanded prompt"; MiniMax expands it for each image.
  const normalTextTokens =
    (isFal ? 1 : count) *
    (typicalTextTokens(args.prompt) +
      (expansionDisabled
        ? 0
        : MINIMAX_PROMPT_ENHANCE_TYPICAL +
          refImageCount * MINIMAX_PROMPT_ENHANCE_TYPICAL_PER_REFERENCE));
  const normalInputImageTokens = count * refImageCount * MINIMAX_IMAGE_INPUT_TOKEN_TYPICAL;
  const normalOutputTokens = count * resolved.typicalPerImageOutputTokens;
  const normalNanoUsd =
    BigInt(normalTextTokens) * 2_300n +
    BigInt(normalInputImageTokens) * imageInNano +
    BigInt(normalOutputTokens) * imageOutNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: isFal
        ? `https://fal.ai/models/${upstream}`
        : 'https://platform.minimax.io/docs/pricing/overview#image',
      checkedAt: PRICING_AUDIT_DATE,
      note: `Token-billed ${input.operation} ($2.30/1M text input including prompt enhancement, ${isHighspeed ? '$3.00/1M' : '$1.50/1M'} image input, ${outRateLabel} image output; excluding temporary 4K promotional discounts).`,
    },
    notices: [
      `Estimated token cost (~${normalTextTokens} text${normalInputImageTokens > 0 ? ` + ~${normalInputImageTokens} image-input` : ''} + ~${normalOutputTokens} ${resolved.tierLabel} image-output tokens at standard ${isFal ? 'fal MiniMax' : 'MiniMax'} token rates); settled against reported usage on completion.`,
    ],
  };
}

export type AtlasCloudMiniMaxImageSizeResult =
  | {
      ok: true;
      size: string;
      pixels: number;
      reservationPixels: number;
      tierLabel: string;
      isAuto: boolean;
    }
  | { ok: false; error: string };

/**
 * Resolves exact Atlas Cloud MiniMax H3 Image / Highspeed / Developer `size` (`width*height` or `"auto"`),
 * honoring `args.aspectRatio`, `args.resolution`, `args.size`, and Atlas Cloud's documented pixel/ratio/32px bounds.
 * Shared across `atlasCloudMiniMaxImageBoundedQuote()`, `managed-pricing.ts`, and `atlascloud-payloads.ts`
 * so submitted dimensions and reserved pixel surcharges always agree.
 */
export function resolveAtlasCloudMiniMaxImageSize(
  args: GenerateInput['input'],
  operation: 'text-to-image' | 'image-edit',
  isDeveloper: boolean,
): AtlasCloudMiniMaxImageSizeResult {
  const minDim = isDeveloper ? 480 : 468;
  const maxDim = isDeveloper ? 7712 : 7745;

  if (args.size) {
    const { width, height } = args.size;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < minDim ||
      height < minDim ||
      width > maxDim ||
      height > maxDim
    ) {
      return { ok: false, error: `MiniMax H3 Image dimensions must be ${minDim}–${maxDim}.` };
    }
    if (isDeveloper && (width % 32 !== 0 || height % 32 !== 0)) {
      return {
        ok: false,
        error: 'Atlas Cloud MiniMax H3 Image Developer dimensions must be multiples of 32.',
      };
    }
    const pixels = width * height;
    const ratio = width / height;
    if (pixels < 655_360 || pixels > 20_000_000) {
      return {
        ok: false,
        error: 'MiniMax H3 Image area must be between 655,360 and 20,000,000 pixels.',
      };
    }
    if (ratio < 1 / 3 || ratio > 3) {
      return { ok: false, error: 'MiniMax H3 Image aspect ratio must be between 1:3 and 3:1.' };
    }
    return {
      ok: true,
      size: `${width}*${height}`,
      pixels,
      reservationPixels: pixels,
      tierLabel: `${width}x${height}`,
      isAuto: false,
    };
  }

  const expansionDisabled =
    args.promptExpansion === false ||
    args.promptExpansion === 'none' ||
    args.promptExpansion === 'disabled';

  if (args.aspectRatio === 'source') {
    if (operation === 'text-to-image') {
      return { ok: false, error: 'Source aspect ratio requires an input image.' };
    }
    if (args.resolution && args.resolution.toUpperCase() !== '4K') {
      return {
        ok: false,
        error:
          'Atlas Cloud MiniMax H3 Image source aspect ratio ("auto") renders at 4K only; omit resolution, select 4K, or specify an explicit aspectRatio or size.',
      };
    }
    return {
      ok: true,
      size: 'auto',
      pixels: 4096 * 4096,
      reservationPixels: 20_000_000,
      tierLabel: '4K (auto)',
      isAuto: true,
    };
  }

  if (args.aspectRatio === 'auto') {
    if (operation === 'text-to-image') {
      if (isDeveloper) {
        return {
          ok: false,
          error:
            'Atlas Cloud MiniMax H3 Image Developer text-to-image does not support aspectRatio "auto"; omit aspectRatio or pass an explicit ratio or size.',
        };
      }
      if (expansionDisabled) {
        return {
          ok: false,
          error:
            'Atlas Cloud MiniMax H3 Image aspectRatio "auto" requires promptExpansion enabled; pass an explicit aspectRatio or size.',
        };
      }
    }
    if (args.resolution && args.resolution.toUpperCase() !== '4K') {
      return {
        ok: false,
        error:
          'Atlas Cloud MiniMax H3 Image aspectRatio "auto" renders at 4K only; omit resolution, select 4K, or specify an explicit aspectRatio or size.',
      };
    }
    return {
      ok: true,
      size: 'auto',
      pixels: 4096 * 4096,
      reservationPixels: 20_000_000,
      tierLabel: '4K (auto)',
      isAuto: true,
    };
  }

  const res = (args.resolution ?? '2K').toUpperCase();
  if (!['1K', '2K', '4K'].includes(res)) {
    return { ok: false, error: 'MiniMax H3 Image supports 1K, 2K, 4K.' };
  }
  const targetSide = res === '1K' ? 1024 : res === '4K' ? 4096 : 2048;

  if (!args.aspectRatio || args.aspectRatio === '1:1') {
    const pixels = targetSide * targetSide;
    return {
      ok: true,
      size: `${targetSide}*${targetSide}`,
      pixels,
      reservationPixels: pixels,
      tierLabel: res,
      isAuto: false,
    };
  }

  const match = /^(\d+):(\d+)$/.exec(args.aspectRatio);
  if (!match) {
    return { ok: false, error: `Unsupported MiniMax H3 Image aspectRatio ${args.aspectRatio}.` };
  }
  const rw = Number(match[1]);
  const rh = Number(match[2]);
  if (!Number.isInteger(rw) || !Number.isInteger(rh) || rw <= 0 || rh <= 0) {
    return { ok: false, error: `Unsupported MiniMax H3 Image aspectRatio ${args.aspectRatio}.` };
  }
  if (rw / rh < 1 / 3 || rw / rh > 3) {
    return { ok: false, error: 'MiniMax H3 Image aspect ratio must be between 1:3 and 3:1.' };
  }

  const targetArea = targetSide * targetSide;
  let w = Math.round(Math.sqrt(targetArea * (rw / rh)) / 32) * 32;
  let h = Math.round(Math.sqrt(targetArea * (rh / rw)) / 32) * 32;
  if (w > h * 3) w = h * 3;
  if (h > w * 3) h = w * 3;
  const pixels = w * h;
  if (
    w < minDim ||
    h < minDim ||
    w > maxDim ||
    h > maxDim ||
    pixels < 655_360 ||
    pixels > 20_000_000 ||
    w / h < 1 / 3 ||
    w / h > 3
  ) {
    return {
      ok: false,
      error: `MiniMax H3 Image ${res} at ${args.aspectRatio} exceeds supported dimension bounds.`,
    };
  }
  return {
    ok: true,
    size: `${w}*${h}`,
    pixels,
    reservationPixels: pixels,
    tierLabel: `${res} (${w}x${h})`,
    isAuto: false,
  };
}

function atlasCloudMiniMaxImageBoundedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'atlascloud' ||
    route.deploymentId !== 'atlascloud-undisclosed' ||
    (route.modelId !== 'minimax/h3-image' && route.modelId !== 'minimax/h3-image-highspeed')
  ) {
    return null;
  }
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 10) return null;
  const outputFormat = args.outputFormat ?? 'jpeg';
  if (!['png', 'jpeg', 'webp'].includes(outputFormat)) return null;
  if (args.outputCompression !== undefined && outputFormat === 'png') {
    return null;
  }
  const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
  if (input.operation === 'image-edit' && refImages < 1) return null;
  if (args.references && refImages !== args.references.length) return null;

  const resolvedSize = resolveAtlasCloudMiniMaxImageSize(args, input.operation, false);
  if (!resolvedSize.ok) return null;

  const isHighspeed = route.modelId === 'minimax/h3-image-highspeed';
  const basePerPicMicros =
    input.operation === 'image-edit'
      ? isHighspeed
        ? 41_184
        : 23_922
      : isHighspeed
        ? 32_598
        : 20_997;
  const extraMpMicros = isHighspeed ? 6_687 : 3_348;
  const extraRefMicros = isHighspeed ? 7_110 : 4_545;

  const typicalExtraMp = Math.max(0, (resolvedSize.pixels - 2048 * 2048) / 1_000_000);
  const reserveExtraMp = Math.max(0, (resolvedSize.reservationPixels - 2048 * 2048) / 1_000_000);
  const tierLabel = resolvedSize.tierLabel;

  // Atlas Cloud estimates a fixed per-image base plus the prompt's own tokens, then settles on the
  // reported tokens, which include prompt expansion. Edits always expand the prompt.
  const expansionDisabled =
    input.operation === 'text-to-image' &&
    (args.promptExpansion === false ||
      args.promptExpansion === 'none' ||
      args.promptExpansion === 'disabled');
  const extraRefs = input.operation === 'image-edit' ? Math.max(0, refImages - 1) : 0;
  const typicalImageMicros = (basePerPicMicros + Math.ceil(typicalExtraMp * extraMpMicros)) * count;
  const reserveImageMicros = (basePerPicMicros + Math.ceil(reserveExtraMp * extraMpMicros)) * count;
  const refMicros = extraRefs * extraRefMicros * count;

  const maxTokens =
    count * (maxTextTokens(args.prompt) + (expansionDisabled ? 0 : MINIMAX_PROMPT_ENHANCE_CEILING));
  const typicalTokens = count * typicalTextTokens(args.prompt);
  const reserveTextMicros = nanoToMicrosCeil(BigInt(maxTokens) * 2_070n);
  const typicalTextMicros = nanoToMicrosCeil(BigInt(typicalTokens) * 2_070n);
  if (reserveTextMicros === null || typicalTextMicros === null) return null;

  const reservationMicros = reserveImageMicros + refMicros + reserveTextMicros;
  const estimatedCostMicros = Math.min(
    typicalImageMicros + refMicros + typicalTextMicros,
    reservationMicros,
  );
  if (!Number.isSafeInteger(reservationMicros) || !Number.isSafeInteger(estimatedCostMicros)) {
    return null;
  }
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: 'https://www.atlascloud.ai/pricing/models',
      checkedAt: '2026-12-16',
      note: `Published Atlas Cloud ${isHighspeed ? 'MiniMax H3 Image Highspeed' : 'MiniMax H3 Image'} hybrid tariff (-10%: $${(basePerPicMicros / 1_000_000).toFixed(6)}/pic <=2K, +$${(extraMpMicros / 1_000_000).toFixed(6)}/MP above 2K, +$2.07/1M text input tokens).`,
    },
    notices: [
      `Estimated Atlas Cloud MiniMax H3 Image cost (${count} ${tierLabel} output${count === 1 ? '' : 's'}${extraRefs > 0 ? ` + ${extraRefs} extra ref image(s)` : ''} + ~${typicalTokens} text tokens at $2.07/1M).`,
    ],
  };
}

function seedanceVideoBoundedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  const isBytePlus =
    route.adapter === 'byteplus' && route.deploymentId === 'byteplus-modelark-ap-southeast-1';
  const isFal =
    route.adapter === 'fal' &&
    (route.deploymentId === 'fal-undisclosed' ||
      route.deploymentId === 'fal-seedance-us-account-enabled') &&
    route.modelId.startsWith('bytedance/seedance-');
  const isPika =
    route.adapter === 'pika' &&
    route.deploymentId === 'pika-undisclosed' &&
    route.modelId.startsWith('bytedance/seedance-');
  const isAtlasCloud =
    route.adapter === 'atlascloud' &&
    (route.deploymentId === 'atlascloud-undisclosed' || route.deploymentId === 'atlascloud-us') &&
    route.modelId.startsWith('bytedance/seedance-2.');
  if (!isBytePlus && !isFal && !isPika && !isAtlasCloud) return null;
  const isBytePlus26 = isBytePlus && route.modelId === 'bytedance/seedance-2.6';
  const isFal26 = isFal && route.modelId === 'bytedance/seedance-2.6';
  const isPika25Or26 =
    isPika &&
    (route.modelId === 'bytedance/seedance-2.6' ||
      route.modelId === 'bytedance/seedance-2.5' ||
      route.modelId === 'bytedance/seedance-2.5-flash');
  const isAtlas25 =
    isAtlasCloud &&
    (route.modelId === 'bytedance/seedance-2.5' ||
      route.modelId === 'bytedance/seedance-2.5-flash');
  const allowedOps =
    isBytePlus26 || isFal26 || isPika25Or26 || isAtlas25
      ? ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend']
      : ['text-to-video', 'image-to-video', 'reference-to-video'];
  if (!allowedOps.includes(input.operation)) {
    return null;
  }

  const args = input.input;
  if ((args.count ?? 1) !== 1) return null;
  if (args.outputFormat && args.outputFormat !== 'mp4') return null;
  if (!isBytePlus26 && !isFal26 && !isPika && !isAtlas25 && args.sourceVideo) return null;
  if (route.modelId === 'bytedance/seedance-2.6' && (args.draft || args.draftJobId)) return null;
  if (
    isAtlasCloud &&
    (args.draft || args.draftJobId) &&
    !(route.modelId === 'bytedance/seedance-2.5' && route.deploymentId === 'atlascloud-undisclosed')
  ) {
    return null;
  }
  if (args.references?.some((ref) => ref.type === 'document')) return null;

  const videoRefCount = (args.references ?? []).filter((ref) => ref.type === 'video').length;
  const hasSourceVideo = Boolean(args.sourceVideo);
  const inputVideoCount = (hasSourceVideo ? 1 : 0) + videoRefCount;
  const isDraftFinalization = Boolean(args.draftJobId);
  const hasVideoInput = inputVideoCount > 0;
  const normalizedRes = (
    args.draft ? '480p' : isDraftFinalization ? '1080p' : (args.resolution ?? '720p')
  ).toLowerCase() as '480p' | '720p' | '1080p' | '4k';

  let nanoPerToken: bigint | null;
  let withVideoNanoPerToken: bigint | null = null;
  let billedNanoPerToken: bigint | undefined;
  let maxDuration: number;
  let minDuration: number;
  let is1x: boolean;

  if (isBytePlus) {
    is1x = route.upstreamModelId.startsWith('seedance-1-0-pro');
    if (is1x && input.operation === 'reference-to-video') return null;
    maxDuration =
      route.upstreamModelId.includes('2-6-') || route.upstreamModelId.includes('2-5-')
        ? 30
        : is1x
          ? 12
          : 15;
    minDuration = is1x ? 2 : 4;
    nanoPerToken = byteplusNanoPerToken(route.upstreamModelId, normalizedRes, hasVideoInput);
    if (isDraftFinalization) {
      withVideoNanoPerToken = byteplusNanoPerToken(route.upstreamModelId, normalizedRes, true);
    }
  } else if (isPika) {
    const spec = pikaSeedanceSpec(route.upstreamModelId, normalizedRes, hasVideoInput);
    if (!spec) return null;
    nanoPerToken = spec.nanoPerToken;
    maxDuration = spec.maxDuration;
    minDuration = spec.minDuration;
    is1x = spec.is1x;
    if (isDraftFinalization) {
      withVideoNanoPerToken =
        pikaSeedanceSpec(route.upstreamModelId, normalizedRes, true)?.nanoPerToken ?? null;
    }
  } else if (isAtlasCloud) {
    const spec = atlasCloudSeedanceSpec(
      route.modelId,
      route.deploymentId,
      normalizedRes,
      hasVideoInput,
    );
    if (!spec) return null;
    nanoPerToken = spec.nanoPerToken;
    maxDuration = spec.maxDuration;
    minDuration = spec.minDuration;
    is1x = spec.is1x;
    if (isDraftFinalization) {
      withVideoNanoPerToken =
        atlasCloudSeedanceSpec(route.modelId, route.deploymentId, normalizedRes, true)
          ?.nanoPerToken ?? null;
    }
  } else {
    const spec = falSeedanceSpec(route.modelId, normalizedRes, hasVideoInput, route.deploymentId);
    if (!spec) return null;
    ({ nanoPerToken, billedNanoPerToken } = spec);
    maxDuration = spec.maxDuration;
    minDuration = spec.minDuration;
    is1x = spec.is1x;
    if (isDraftFinalization) {
      withVideoNanoPerToken =
        falSeedanceSpec(route.modelId, normalizedRes, true, route.deploymentId)?.nanoPerToken ??
        null;
    }
  }

  if (nanoPerToken === null) return null;

  const sourceVideoBound = hasSourceVideo
    ? boundedVideoInputSeconds(options?.inputMedia?.sourceVideoDurationSeconds, maxDuration)
    : { seconds: 0, measured: true };

  let outputDuration: number;
  let normalOutputDuration: number;
  if (typeof args.duration === 'number') {
    if (
      !Number.isInteger(args.duration) ||
      args.duration < minDuration ||
      args.duration > maxDuration
    )
      return null;
    outputDuration = args.duration;
    normalOutputDuration = args.duration;
  } else if (input.operation === 'video-edit' && args.duration === undefined && hasSourceVideo) {
    outputDuration = Math.min(maxDuration, Math.max(minDuration, sourceVideoBound.seconds));
    const probed = options?.inputMedia?.sourceVideoDurationSeconds;
    normalOutputDuration =
      typeof probed === 'number' && Number.isFinite(probed) && probed > 0
        ? Math.min(maxDuration, Math.max(minDuration, Math.ceil(probed)))
        : 5;
  } else if (args.duration === 'auto' || args.duration === undefined) {
    if (is1x) return null;
    outputDuration = maxDuration;
    normalOutputDuration = 5;
  } else {
    return null;
  }

  const maxPixels = is1x
    ? normalizedRes === '4k'
      ? undefined
      : byteplusSeedanceMaxPixels1x[normalizedRes]
    : byteplusSeedanceMaxPixels2x[normalizedRes];
  if (!maxPixels) return null;

  // Input videos are capped by Seedance's documented combined reference video ceiling (maxDuration total).
  const refVideoInput = sumReferenceVideoSeconds(
    videoRefCount,
    options?.inputMedia,
    maxDuration,
    maxDuration,
  );
  // Atlas Cloud bills Seedance 2.5 for at least two seconds of input per three seconds of output.
  const minInputSeconds = (outputSeconds: number) =>
    isAtlas25 && hasVideoInput ? Math.ceil((outputSeconds * 2) / 3) : 0;
  const combinedInputVideoSeconds = Math.max(
    minInputSeconds(outputDuration),
    Math.min(maxDuration, sourceVideoBound.seconds + refVideoInput.seconds),
  );
  // BytePlus ModelArk's published billing formula is `width × height × 24 × duration ÷ 1,024`
  // (e.g. 5s = 120 frames: 48,000 tokens / $0.5136 ≈ $0.514 at 480p; 108,000 tokens / $1.1556 ≈ $1.156 at 720p).
  // For internal wallet reservations, pad one conservative 4-frame VAE block per video stream on top of
  // tier-wide `byteplusSeedanceMaxPixels*` in case an upstream codec emits extra latent frames, so actual
  // `completion_tokens` never exceeds the wallet hold.
  const totalSeconds = outputDuration + combinedInputVideoSeconds;
  const maxFrames = 24 * totalSeconds + 4 * (1 + inputVideoCount);
  const maxTokens = Math.ceil((maxPixels * maxFrames) / 1024);
  let reserveNanoUsd = BigInt(maxTokens) * nanoPerToken;

  // Draft finalization inherits any video references from the source draft without resending them.
  // Reserve the larger of no-video output vs max combined input+output video tokens at the with-video rate.
  if (isDraftFinalization && withVideoNanoPerToken !== null) {
    const draftCombinedSeconds = outputDuration + maxDuration;
    // Allow up to 10 inherited reference video streams (+ 1 output stream) for conservative 4-frame headroom.
    const draftCombinedFrames = 24 * draftCombinedSeconds + 4 * 11;
    const draftCombinedTokens = Math.ceil((maxPixels * draftCombinedFrames) / 1024);
    const draftWithVideoNano = BigInt(draftCombinedTokens) * withVideoNanoPerToken;
    if (draftWithVideoNano > reserveNanoUsd) {
      reserveNanoUsd = draftWithVideoNano;
    }
  }
  const reservationMicros = nanoToMicrosCeil(reserveNanoUsd);
  if (reservationMicros === null) return null;

  // Normal-case expected cost follows BytePlus ModelArk's published `width × height × 24 × duration ÷ 1,024`
  // formula (matching ModelArk's $0.514 / $1.156 / $2.843 5s worked examples, fal, and Pika) without the
  // reservation-only 4-frame latent safety padding above.
  const normalPixels = seedanceTypicalPixels(normalizedRes, args.aspectRatio);
  const normalSourceSeconds = hasSourceVideo
    ? (() => {
        const probed = options?.inputMedia?.sourceVideoDurationSeconds;
        return typeof probed === 'number' && Number.isFinite(probed) && probed > 0
          ? Math.min(maxDuration, Math.ceil(probed))
          : 5;
      })()
    : 0;
  const normalRefSeconds =
    videoRefCount > 0
      ? typicalReferenceVideoSeconds(
          videoRefCount,
          options?.inputMedia,
          normalOutputDuration,
          maxDuration,
        )
      : 0;
  const normalInputSeconds = hasVideoInput
    ? Math.max(
        minInputSeconds(normalOutputDuration),
        Math.min(combinedInputVideoSeconds, maxDuration, normalSourceSeconds + normalRefSeconds),
      )
    : 0;
  const normalTotalSeconds = normalOutputDuration + normalInputSeconds;
  const normalFrames = 24 * normalTotalSeconds;
  const normalTokens = Math.ceil((normalPixels * normalFrames) / 1024);
  const billedNano =
    options?.settlementMode === 'settlement' ? nanoPerToken : (billedNanoPerToken ?? nanoPerToken);
  const normalNanoUsd = BigInt(normalTokens) * billedNano;
  const normalMicros = nanoToMicrosCeil(normalNanoUsd);
  if (normalMicros === null) return null;
  const estimatedCostMicros = Math.min(normalMicros, reservationMicros);

  const perMillionUsd = (Number(billedNano) / 1_000).toFixed(2);
  const higherRateNotice =
    nanoPerToken > billedNano
      ? ` fal’s page also lists $${(Number(nanoPerToken) / 1_000).toFixed(2)}/1M, so the final charge can be higher, up to the hold.`
      : '';
  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  const providerLabel = isAtlasCloud ? 'Atlas Cloud' : isFal ? 'fal' : isPika ? 'Pika' : 'ModelArk';
  return {
    estimatedCostMicros,
    reservationMicros,
    source: isAtlasCloud
      ? {
          url: 'https://www.atlascloud.ai/pricing/models',
          checkedAt: '2026-12-16',
          note: `Token-billed Atlas Cloud Seedance ${input.operation} ($${perMillionUsd}/1M tokens at ${normalizedRes}${hasVideoInput ? ', video-input rate on combined input+output video tokens' : ''}); settled from reported completion_tokens.`,
        }
      : isFal
        ? {
            url: `https://fal.ai/models/${upstream}`,
            checkedAt: PRICING_AUDIT_DATE,
            note: `Token-billed fal Seedance ${input.operation} ($${perMillionUsd}/1M tokens at ${normalizedRes}${hasVideoInput ? ', video-input rate on combined input+output video tokens' : ''}).`,
          }
        : isPika
          ? {
              url: `https://dev.pika.art/models/${upstream}`,
              checkedAt: PRICING_AUDIT_DATE,
              note: `Token-billed Pika Seedance ${input.operation} ($${perMillionUsd}/1M tokens at ${normalizedRes}${hasVideoInput ? ', video-input rate on combined input+output video tokens' : ''}); settled against authoritative Pika billing.charge_micro_usd.`,
            }
          : {
              url: 'https://docs.byteplus.com/en/docs/modelark/model-pricing',
              checkedAt: PRICING_AUDIT_DATE,
              note: `Token-billed ModelArk Seedance ${input.operation} ($${perMillionUsd}/1M tokens at ${normalizedRes}${hasVideoInput ? ', video-input rate on combined input+output video tokens' : ''}).`,
            },
    notices: [
      `Estimated token cost (~${normalTokens} ${normalizedRes} 24fps video tokens for ${normalTotalSeconds}s${hasVideoInput ? ` combined output (${normalOutputDuration}s) + input video (${normalInputSeconds}s)` : ''} at $${perMillionUsd}/1M ${providerLabel} tokens); settled against reported usage on completion.${higherRateNotice}`,
    ],
  };
}

const OPENAI_TTS_MAX_OUTPUT_TOKENS = 16_384;

function openAITtsBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'openai' ||
    route.upstreamModelId !== 'gpt-4o-mini-tts' ||
    input.operation !== 'text-to-speech'
  ) {
    return null;
  }
  const args = input.input;
  const prompt = args.prompt ?? '';
  if (!prompt.trim() || prompt.length > 4_096) return null;
  if (args.systemPrompt !== undefined && args.systemPrompt.length > 4_096) return null;
  if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat)) return null;
  const speed = args.speed ?? 1;
  if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) return null;
  // OpenAI /v1/audio/speech (stream_format: "sse") bills $0.60/1M text input tokens + $12.00/1M
  // audio output tokens (~25 tok/s) and reports exact usage in speech.audio.done.
  // Normal-case estimate uses UTF-8 byte heuristic (~12 bytes/sec, scaled by 1/speed).
  // Reservation enforces conservative upper bounds: UTF-8 byte-level text ceiling (maxTextTokens)
  // plus gpt-4o-mini's full 16,384 audio output-token ceiling so non-Latin scripts and slow
  // delivery instructions never under-reserve.
  const typicalText = typicalTextTokens(prompt, args.systemPrompt);
  const typicalSpeechSeconds = Math.max(
    1,
    Math.ceil(Buffer.byteLength(prompt, 'utf8') / 12 / speed),
  );
  const typicalAudioTokens = Math.min(OPENAI_TTS_MAX_OUTPUT_TOKENS, typicalSpeechSeconds * 25);
  const estimatedMicros = nanoToMicrosCeil(
    BigInt(typicalText) * 600n + BigInt(typicalAudioTokens) * 12_000n,
  );
  const maxText = maxTextTokens(prompt, args.systemPrompt);
  const reservationRaw = nanoToMicrosCeil(
    BigInt(maxText) * 600n + BigInt(OPENAI_TTS_MAX_OUTPUT_TOKENS) * 12_000n,
  );
  if (estimatedMicros === null || reservationRaw === null) return null;
  const reservationMicros = Math.max(estimatedMicros, reservationRaw);
  return {
    estimatedCostMicros: estimatedMicros,
    reservationMicros,
    source: {
      url: 'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
      checkedAt: '2026-12-14',
      note: 'Token-billed OpenAI /v1/audio/speech ($0.60/1M text input + $12.00/1M audio output tokens; settled from authoritative SSE speech.audio.done usage).',
    },
    notices: [
      `Estimated OpenAI GPT-4o mini TTS token cost (~${typicalText} text input tokens + ~${typicalSpeechSeconds}s / ${typicalAudioTokens} audio output tokens at speed ${speed}×); settled from authoritative OpenAI SSE token usage.`,
    ],
  };
}

function seed3dTokenBoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (route.modelId !== 'bytedance/seed3d-3.0' || route.adapter !== 'fal') return null;
  if (input.operation !== 'image-to-3d' && input.operation !== '3d-retexture') return null;
  const args = input.input;
  const count = args.count ?? 1;
  const is8k = args.textureResolution === '8192';
  // Published fal Seed3D 3.0 token tariff ($0.012 / 1K tokens = 12 micro-USD/token).
  const microPerToken = 12;
  let expectedTokens: number;
  let tierLabel: string;
  if (input.operation === '3d-retexture') {
    expectedTokens = is8k ? 36_000 : 24_000;
    tierLabel = `3d-retexture (${is8k ? '8K' : '4K'})`;
  } else {
    const quality = args.geometryQuality ?? 'standard';
    const geoTokens =
      quality === 'draft'
        ? 14_000
        : quality === 'high'
          ? 34_000
          : quality === 'ultra'
            ? 182_000
            : 18_000;
    const texTokens = args.texture === false ? 0 : is8k ? 36_000 : 24_000;
    expectedTokens = geoTokens + texTokens;
    tierLabel = `${quality} geometry${args.texture === false ? ' (untextured)' : ` + ${is8k ? '8K' : '4K'} texture`}`;
  }
  const estimatedCostMicros = expectedTokens * microPerToken * count;
  const reservationMicros = Math.ceil(estimatedCostMicros * 1.15);
  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-12-16',
      note: 'Token-billed fal ByteDance Seed3D 3.0 ($0.012 / 1K tokens; 15% conservative hold settled via FAL_BILLING_KEY).',
    },
    notices: [
      `Estimated fal Seed3D 3.0 token cost (~${(expectedTokens / 1_000).toFixed(0)}K tokens for ${tierLabel} at $0.012/1K tokens); holds 15% variance buffer and settles against FAL_BILLING_KEY actual usage.`,
    ],
  };
}

/**
 * Server-enforced cumulative steering & action limits for managed Google Genie 4 sessions.
 * The managed server WebSocket relay enforces these exact bounds before forwarding client events,
 * and `googleGenie4BoundedQuote` derives its reservation upper bound directly from them so no
 * client can incur input-token charges beyond the held reservation.
 */
export const GENIE_MAX_STEERING_INPUT_TOKENS = 2_048;
export const GENIE_MAX_STEERING_MESSAGE_BYTES = 400;
export const GENIE_MAX_USER_ACTION_EVENTS = 1_200;
// Longest canonical user_action JSON payload is 71 ASCII bytes; 80 tokens/action covers 1 tok/byte.
export const GENIE_USER_ACTION_MAX_TOKENS = 80;

function googleGenie4BoundedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (
    route.modelId !== 'google/genie-4' ||
    route.adapter !== 'google' ||
    input.operation !== 'world-session'
  ) {
    return null;
  }
  const args = input.input;
  const effectiveMaxSeconds = Math.max(1, Math.min(120, args.maxDurationSeconds ?? 60));
  const prompt = args.prompt ?? '';
  const seedImageTokens = args.firstFrame ? 1_120n : 0n;
  const typicalInput = BigInt(typicalTextTokens(prompt)) + seedImageTokens;
  const enforcedRelayInputBudget =
    BigInt(GENIE_MAX_STEERING_INPUT_TOKENS) +
    BigInt(GENIE_MAX_USER_ACTION_EVENTS) * BigInt(GENIE_USER_ACTION_MAX_TOKENS);
  const maxInput = BigInt(maxTextTokens(prompt)) + seedImageTokens + enforcedRelayInputBudget;
  // Published Genie 4 rates (2026-12-16): $1.50/1M input (1,500 nano/tok), $9.00/1M text out (9,000 nano/tok),
  // $17.50/1M video+audio output (17,500 nano/tok) at 240 tok/frame * 24 fps = 5,760 tok/s ($0.1008/s).
  const expectedVideoTokens = BigInt(effectiveMaxSeconds) * 5_760n;
  const reserveVideoTokens = BigInt(effectiveMaxSeconds + 2) * 5_760n;
  const estimatedCostMicros = nanoToMicrosCeil(
    expectedVideoTokens * 17_500n + typicalInput * 1_500n,
  );
  const reservationRaw = nanoToMicrosCeil(
    reserveVideoTokens * 17_500n + maxInput * 1_500n + 1_024n * 9_000n,
  );
  if (estimatedCostMicros === null || reservationRaw === null) return null;
  const reservationMicros = Math.max(estimatedCostMicros, reservationRaw);
  return {
    estimatedCostMicros,
    reservationMicros,
    source: {
      url: 'https://ai.google.dev/gemini-api/docs/pricing.md.txt',
      checkedAt: '2026-12-16',
      note: 'Token-billed Google DeepMind Genie 4 ($1.50/1M input, $9.00/1M text output, $17.50/1M video output @ 5,760 tok/s = $0.1008/s; hard 120s cap; server-metered steering budget).',
    },
    notices: [
      `Maximum Genie 4 session cost for up to ${effectiveMaxSeconds}s (5,760 video output tok/s at $17.50/1M ≈ $0.1008/s, plus 2s teardown & server-enforced steering/action input cap of ${GENIE_MAX_STEERING_INPUT_TOKENS} text tokens and ${GENIE_MAX_USER_ACTION_EVENTS} key actions); settled against reported Interactions API usage and unused hold is released on stop.`,
    ],
  };
}

/**
 * Deterministic conservative token ceilings for token-priced routes.
 * Flat per-output `route.rates` remain empty on token-billed routes so public tables never
 * misrepresent variable token billing as a fixed per-image or per-second list fee.
 */
export function boundedTokenEstimate(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  return (
    openAIBoundedQuote(route, input) ??
    openAITtsBoundedQuote(route, input) ??
    googleNanoBananaBoundedQuote(route, input, options) ??
    falNanoBananaTokenBoundedQuote(route, input, options) ??
    pikaNanoBanana3BoundedQuote(route, input, options) ??
    googleOmniBoundedQuote(route, input, options) ??
    falGoogleOmni12BoundedQuote(route, input, options) ??
    minimaxImageBoundedQuote(route, input) ??
    atlasCloudMiniMaxImageBoundedQuote(route, input) ??
    seedanceVideoBoundedQuote(route, input, options) ??
    seed3dTokenBoundedQuote(route, input) ??
    googleGenie4BoundedQuote(route, input)
  );
}
