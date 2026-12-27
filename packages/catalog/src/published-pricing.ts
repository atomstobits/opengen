import { canonicalModelId, type Rate, type Route } from '@media-router/contracts';

type PublishedPricing = NonNullable<Route['publishedPricing']>;
type PublishedOutputRate = NonNullable<PublishedPricing['outputRates']>[number];
type PublishedQuality = NonNullable<PublishedOutputRate['quality']>;
const pricingAuditDate = '2026-12-22';
const elevenLabsPricing = 'https://elevenlabs.io/pricing/api';
const regionUnknown = 'No region-specific tariff or inference/storage residency was verified.';
const tariff = (
  summary: string,
  url: string,
  conditions: string[],
  checkedOn = pricingAuditDate,
  outputRates?: PublishedPricing['outputRates'],
): PublishedPricing => ({
  summary,
  source: { url, checkedAt: checkedOn },
  conditions: [...conditions, regionUnknown],
  ...(outputRates && { outputRates }),
});
const regionalTariff = (
  summary: string,
  url: string,
  conditions: string[],
  checkedOn = pricingAuditDate,
  outputRates?: PublishedPricing['outputRates'],
): PublishedPricing => ({
  summary,
  source: { url, checkedAt: checkedOn },
  conditions,
  ...(outputRates && { outputRates }),
});
const checkedAt = pricingAuditDate;
const recheckedAt = pricingAuditDate;
const officialCheckedAt = pricingAuditDate;
const flashCheckedAt = pricingAuditDate;
const phase4CheckedAt = pricingAuditDate;
const happyWanCheckedAt = pricingAuditDate;
const nanoBanana3CheckedAt = pricingAuditDate;
const ttsCatalogCheckedAt = pricingAuditDate;
const seedAudioCheckedAt = pricingAuditDate;
const elevenLabsCheckedAt = pricingAuditDate;
const museVideoCheckedAt = pricingAuditDate;
const metaPricingUrl = 'https://dev.meta.ai/docs/pricing-rate-limits';
const threeDWorldCheckedAt = '2026-12-16';
const falHunyuan3dCheckedAt = '2026-12-27';
const outputRates = (unit: Rate['unit'], amounts: [string, number][], note?: string): Rate[] =>
  amounts.map(([resolution, usdMicros]) => ({
    resolution,
    unit,
    usdMicros,
    ...(note ? { note } : {}),
  }));
const approxVideoRates = (
  amounts: [string, number][],
  note = 'Provider worked example without video input. Actual billing follows the published token formula.',
): PublishedPricing['outputRates'] =>
  outputRates('output-second', amounts, note).map((rate) => ({
    ...rate,
    approximate: true,
  }));
const approxImageRates = (
  amounts: [string, number][],
  note: string,
  quality?: PublishedQuality,
): PublishedPricing['outputRates'] =>
  outputRates('image', amounts, note).map((rate) => ({
    ...rate,
    approximate: true,
    ...(quality ? { quality } : {}),
  }));
const qualityImageRates = (
  quality: PublishedQuality,
  amounts: [string, number][],
  note?: string,
): PublishedPricing['outputRates'] =>
  outputRates('image', amounts, note).map((rate) => ({
    ...rate,
    quality,
  }));

const minimax = 'https://platform.minimax.io/docs/pricing/overview#video';
const minimaxImage = 'https://platform.minimax.io/docs/pricing/overview#image';
const xai = 'https://docs.x.ai/developers/pricing#imagine-api';
const google = 'https://aistudio.google.com/docs/pricing';
const byteplusPricing =
  'https://console.byteplus.com/ark/region%3Aap-southeast-1/docs/model-pricing';
const byteplusPricingDocs = 'https://docs.byteplus.com/en/docs/modelark/model-pricing';
const alibabaPricing = 'https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio';
const alibabaModelPricing = 'https://www.alibabacloud.com/help/en/model-studio/model-pricing';
const wanStandard = 'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video';
const wanPrime = 'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video-prime';
const happyWanStandard = 'https://www.alibabacloud.com/help/en/model-studio/happywan';
const happyWanPrime = 'https://www.alibabacloud.com/help/en/model-studio/happywan-prime';
const klingPricing = 'https://kling.ai/document-api/pricing/base/video';
const klingImagePricing = 'https://kling.ai/document-api/pricing/base/image';
const bflPricing = 'https://docs.bfl.ai/quick_start/pricing';
const runwayPricing = 'https://docs.dev.runwayml.com/guides/pricing/';

const gptImage2LowTokens: [string, number][] = [
  ['1K', 196],
  ['2K', 397],
  ['4K', 371],
];
const gptImage2Tokens: [string, number][] = [
  ['1K', 1_756],
  ['2K', 3_568],
  ['4K', 3_336],
];
const gptImage2HighTokens: [string, number][] = [
  ['1K', 7_024],
  ['2K', 14_272],
  ['4K', 13_344],
];
const gptImage25Tokens: [string, number][] = [
  ['1K', 439],
  ['2K', 892],
  ['4K', 865],
];
const gptImage26LowTokens: [string, number][] = [
  ['1K', 823],
  ['2K', 1_667],
  ['4K', 1_558],
];
const gptImage26Tokens: [string, number][] = [
  ['1K', 1_449],
  ['2K', 2_944],
  ['4K', 2_855],
];
const gptImageApproxRates = (
  tokensByResolution: [string, number][],
  usdPerMillionOutputTokens: number,
  note: string,
  quality: PublishedQuality = 'medium',
) =>
  approxImageRates(
    tokensByResolution.map(([resolution, tokens]) => [
      resolution,
      Math.round((tokens * usdPerMillionOutputTokens) / 100) * 100,
    ]),
    note,
    quality,
  );
const gptImageFamilyApproxRates = (
  family: 'gpt-image-2' | 'gpt-image-2.5' | 'gpt-image-2.6',
  usdPerMillionOutputTokens: number,
  notes: { medium: string; low?: string; high?: string; max?: string },
): PublishedPricing['outputRates'] => {
  if (family === 'gpt-image-2.6') {
    return [
      ...gptImageApproxRates(gptImage26Tokens, usdPerMillionOutputTokens, notes.medium, 'medium')!,
      ...(notes.low
        ? gptImageApproxRates(gptImage26LowTokens, usdPerMillionOutputTokens, notes.low, 'low')!
        : []),
    ];
  }
  if (family === 'gpt-image-2') {
    return [
      ...gptImageApproxRates(gptImage2Tokens, usdPerMillionOutputTokens, notes.medium, 'medium')!,
      ...(notes.low
        ? gptImageApproxRates(gptImage2LowTokens, usdPerMillionOutputTokens, notes.low, 'low')!
        : []),
      ...(notes.high
        ? gptImageApproxRates(gptImage2HighTokens, usdPerMillionOutputTokens, notes.high, 'high')!
        : []),
    ];
  }
  return [
    ...gptImageApproxRates(gptImage25Tokens, usdPerMillionOutputTokens, notes.medium, 'medium')!,
    ...(notes.low
      ? gptImageApproxRates(gptImage2LowTokens, usdPerMillionOutputTokens, notes.low, 'low')!
      : []),
    ...(notes.high
      ? gptImageApproxRates(gptImage2Tokens, usdPerMillionOutputTokens, notes.high, 'high')!
      : []),
    ...(notes.max
      ? gptImageApproxRates(gptImage2HighTokens, usdPerMillionOutputTokens, notes.max, 'max')!
      : []),
  ];
};

const openai = (model: string) => {
  const isGpt2 = model === 'gpt-image-2';
  const isGpt26 = model.startsWith('gpt-image-2.6-');
  return tariff(
    'Standard USD per 1M tokens: $5 text input; $8 image input; $30 image output.',
    isGpt2
      ? 'https://developers.openai.com/api/docs/pricing#image-generation-models'
      : `https://developers.openai.com/api/docs/models/${model}`,
    [
      'Cached text and image inputs cost $1.25 and $2 per 1M tokens. Batch has separate rates.',
      'Size, quality and actual token consumption determine the total. Text-to-image and image-edit managed quotes reserve a conservative max-token bound and settle exact reported token usage on completion.',
      ...(isGpt2
        ? ['OpenAI marks gpt-image-2 as Deprecated on its model documentation page.']
        : []),
    ],
    pricingAuditDate,
    gptImageFamilyApproxRates(
      isGpt2 ? 'gpt-image-2' : isGpt26 ? 'gpt-image-2.6' : 'gpt-image-2.5',
      30,
      {
        low: isGpt26
          ? 'Low-quality canonical image-output token equivalent (4.2× GPT Image 2.5 low tokens: 823 / 1,667 / 1,558 at 1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator at $30 / 1M output tokens; prompt/reference tokens add cost.'
          : 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator at $30 / 1M output tokens; prompt/reference tokens add cost.',
        medium: isGpt2
          ? 'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator; low quality is ≈$0.0059 / $0.0119 / $0.0111, high quality is ≈$0.2107 / $0.4282 / $0.4003 and prompt/reference tokens add cost.'
          : isGpt26
            ? 'Medium-quality canonical image-output token equivalent (3.3× GPT Image 2.5 medium tokens at $30 / 1M output tokens); low quality is ≈$0.0247 / $0.0500 / $0.0467, and quality, complexity and prompt/reference tokens determine total cost.'
            : 'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator; low quality is ≈$0.0059 / $0.0119 / $0.0111, high quality is ≈$0.0527 / $0.107 / $0.1001, max is ≈$0.2107 / $0.4282 / $0.4003, and prompt/reference tokens add cost.',
        high: isGpt2
          ? 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator at $30 / 1M output tokens; prompt/reference tokens add cost.'
          : isGpt26
            ? undefined
            : 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator at $30 / 1M output tokens; prompt/reference tokens add cost.',
        max:
          isGpt2 || isGpt26
            ? undefined
            : 'Max-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) from OpenAI’s GptImageTokenCalculator at $30 / 1M output tokens; prompt/reference tokens add cost.',
      },
    ),
  );
};

const falGptImage = (url: string, family: 'gpt-image-2' | 'gpt-image-2.6' | 'gpt-image-2.5') =>
  tariff(
    family === 'gpt-image-2.6'
      ? 'Per 1M tokens: $5 text input; $10 text output; $8 image input; $30 image output.'
      : 'Per 1M tokens: $5 text input ($1.25 cached); $8 image input ($2 cached); $30 image output.',
    url,
    family === 'gpt-image-2.6'
      ? [
          'GPT Image 2.6 increases low/medium output tokens relative to 2.5 (4.2x low, 3.3x medium); totals round up to $0.0001.',
          'Size, quality, prompt length and reference images determine token consumption; no fixed per-image fee applies.',
        ]
      : [
          'Endpoint billing notes also list $10 per 1M text output tokens; totals round up to $0.0001.',
          'Quality (default high on fal, medium in adapter), size, prompt length and reference images determine total cost.',
        ],
    recheckedAt,
    gptImageFamilyApproxRates(family, 30, {
      low:
        family === 'gpt-image-2.6'
          ? 'Low-quality canonical image-output token equivalent (4.2× GPT Image 2.5 low tokens at $30 / 1M output tokens); prompt and reference tokens add cost.'
          : 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160 at $30 / 1M output tokens); prompt and reference tokens add cost.',
      medium:
        family === 'gpt-image-2'
          ? 'Adapter medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; low is ≈$0.0059 / $0.0119 / $0.0111 and upstream high default is ≈$0.2107 / $0.4282 / $0.4003 plus prompt/reference tokens.'
          : family === 'gpt-image-2.6'
            ? 'Adapter medium-quality canonical image-output token equivalent (3.3× GPT Image 2.5 medium tokens at $30 / 1M output tokens); low is ≈$0.0247 / $0.0500 / $0.0467, and quality, reasoning_effort and prompt/reference tokens add cost.'
            : 'Adapter medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens (fal short-prompt 1K/4K text-to-image examples: $0.0133 / $0.0260); low is ≈$0.0059 / $0.0119 / $0.0111 and upstream high default is ≈$0.0528 / $0.107 / $0.1003 plus input tokens.',
      high:
        family === 'gpt-image-2.6'
          ? undefined
          : 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; prompt and reference tokens add cost.',
      max:
        family === 'gpt-image-2.5'
          ? 'Max-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; prompt and reference tokens add cost.'
          : undefined,
    }),
  );

const falSeedance = tariff(
  '$0.014 per 1,000 video tokens at 480p / 720p / 1080p; $0.008 at 4K.',
  'https://fal.ai/models/bytedance/seedance-2.0/text-to-video',
  [
    'With video references, the rate is $0.0086016 per 1,000 tokens at 480p–1080p ($0.0048 at 4K) on combined input and output video tokens.',
    'Token count depends on actual output width × height × duration × 24 ÷ 1,024. Published per-second examples do not apply to every aspect ratio.',
  ],
  recheckedAt,
  approxVideoRates(
    [
      ['480p', 140_600],
      ['720p', 303_400],
      ['1080p', 682_000],
      ['4K', 1_555_200],
    ],
    '16:9 token-formula equivalent without video references (720p/1080p match fal’s worked examples). Actual billing follows generated video tokens.',
  ),
);

const falSeedanceFast = tariff(
  '$0.0112 per 1,000 video tokens ($0.00672 with video inputs) in the endpoint billing field.',
  'https://fal.ai/models/bytedance/seedance-2.0/fast/text-to-video',
  [
    'An editorial table on the same page lists $0.014 per 1,000 tokens instead. Preserve this discrepancy; no complete request quote is implied.',
    'With video inputs, the token price is multiplied by 0.6 across combined input and output video tokens (about $0.14515 / second at 720p).',
  ],
  recheckedAt,
  approxVideoRates(
    [
      ['480p', 112_500],
      ['720p', 241_900],
    ],
    '16:9 token-formula equivalent without video references at $0.0112 / 1,000 tokens (720p matches fal’s worked example). Actual billing follows generated video tokens.',
  ),
);

const falSeedanceMini = tariff(
  '$0.007 per 1,000 video tokens at 480p / 720p ($0.0042 with video references).',
  'https://fal.ai/models/bytedance/seedance-2.0/mini/text-to-video',
  [
    'With video references, $0.0042 per 1,000 tokens applies to combined input and output video token usage; image references alone do not reduce the token rate.',
    'Actual frame dimensions and duration determine token consumption.',
  ],
  recheckedAt,
  approxVideoRates([
    ['480p', 72_100],
    ['720p', 154_700],
  ]),
);

const falSeedance26 = tariff(
  '$0.0234 per 1,000 video tokens at 720p; $0.0256 at 1080p; $0.0104 at 4K (with video input: $0.0140 / $0.0154 / $0.0064).',
  'https://fal.ai/models/bytedance/seedance-2.6/text-to-video',
  [
    'With video inputs, the request bills $0.0140 per 1,000 tokens at 720p, $0.0154 at 1080p, and $0.0064 at 4K across combined input and output video duration.',
    'Nominal 16:9 24fps token-formula equivalents without video input are $0.5054/s (720p), $1.2442/s (1080p), and $2.0218/s (4K); exact billing follows actual frame dimensions and token usage.',
  ],
  pricingAuditDate,
  approxVideoRates([
    ['720p', 505_440],
    ['1080p', 1_244_160],
    ['4K', 2_021_760],
  ]),
);

const falSeedance25 = tariff(
  '$0.0214 per 1,000 video tokens at 480p / 720p; ≈$0.0234 at 1080p ($0.0094 at 4K).',
  'https://fal.ai/models/bytedance/seedance-2.5/text-to-video',
  [
    'With video inputs, the request bills $0.0128 per 1,000 tokens at 480p/720p, $0.0140 at 1080p, and $0.0058 at 4K across combined input and output video duration.',
    'Published approximate per-second examples without video input are $0.2205 (480p), $0.4730 (720p), $1.164 (1080p), and $1.840 (4K); exact billing follows actual frame dimensions and token usage.',
  ],
  pricingAuditDate,
  approxVideoRates([
    ['480p', 220_500],
    ['720p', 473_000],
    ['1080p', 1_164_000],
  ]),
);

const falSeedance25Flash = tariff(
  '$0.014 per 1,000 video tokens at 480p / 720p (0.614× multiplier with video inputs).',
  'https://fal.ai/models/bytedance/seedance-2.5/flash/text-to-video',
  [
    'With video inputs, the token rate is multiplied by 0.614 across combined input and output video duration (roughly $0.1857 / second at 720p).',
    'The source labels per-second figures approximate ($0.1345/s at 480p; $0.3024/s at 720p); exact request pricing depends on actual frame dimensions and token usage.',
  ],
  flashCheckedAt,
  approxVideoRates([
    ['480p', 134_500],
    ['720p', 302_400],
  ]),
);

const falSeedance1Pro = tariff(
  '$0.0025 per 1,000 video tokens at 480p / 720p / 1080p.',
  'https://fal.ai/models/fal-ai/bytedance/seedance/v1/pro/text-to-video',
  [
    'Token count follows (width × height × fps × duration) ÷ 1,024; 5s 1080p 16:9 is approximately $0.62.',
    'Actual output dimensions determine token consumption. fal marks this endpoint deprecated on its model page.',
  ],
  pricingAuditDate,
  approxVideoRates(
    [
      ['480p', 25_100],
      ['720p', 56_400],
      ['1080p', 122_400],
    ],
    '24fps token-formula equivalent at $0.0025 / 1,000 video tokens. Actual billing follows generated video tokens.',
  ),
);

const falSeedance1ProFast = tariff(
  '$0.001 per 1,000 video tokens at 480p / 720p / 1080p.',
  'https://fal.ai/models/fal-ai/bytedance/seedance/v1/pro/fast/text-to-video',
  [
    'Token count follows (width × height × fps × duration) ÷ 1,024; 5s 1080p 16:9 is approximately $0.245.',
    'Actual output dimensions determine token consumption. fal marks this endpoint deprecated on its model page.',
  ],
  pricingAuditDate,
  approxVideoRates(
    [
      ['480p', 10_000],
      ['720p', 22_600],
      ['1080p', 49_000],
    ],
    '24fps token-formula equivalent at $0.001 / 1,000 video tokens. Actual billing follows generated video tokens.',
  ),
);

const falSeedream = tariff(
  'Tentative: $0.0675 / output image through 1536² pixels; $0.135 through 2048².',
  'https://fal.ai/models/bytedance/seedream/v5/pro/text-to-image',
  [
    'The provider explicitly says final pricing is not yet confirmed.',
    'Editing includes the first input image, then adds $0.0045 per additional input image per output.',
  ],
  recheckedAt,
  approxImageRates(
    [
      ['1K', 67_500],
      ['1.5K', 67_500],
      ['2K', 135_000],
    ],
    'Tentative output-image rate before multi-image edit surcharges; final provider pricing is unconfirmed.',
  ),
);

const pikaGpt25 = (variant: 'flare' | 'sunburst', op: 'text-to-image' | 'image-to-image') =>
  tariff(
    op === 'image-to-image'
      ? 'Per 1M tokens: $4.75 text input; $7.60 image input; $28.50 image output.'
      : 'Per 1M tokens: $4.75 text input; $28.50 image output.',
    `https://dev.pika.art/models/openai/gpt-image-2.5-${variant}/${op}`,
    [
      'Token consumption depends on prompt length, quality (low through max), output dimensions and reference images.',
    ],
    recheckedAt,
    gptImageFamilyApproxRates('gpt-image-2.5', 28.5, {
      low:
        op === 'image-to-image'
          ? 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt ($4.75/1M) and input-image ($7.60/1M) tokens add cost.'
          : 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt tokens ($4.75/1M) add cost.',
      medium:
        op === 'image-to-image'
          ? 'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt ($4.75/1M) and input-image ($7.60/1M) tokens add cost.'
          : 'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; low is ≈$0.0056 / $0.0113 / $0.0106, high is ≈$0.05 / $0.1017 / $0.0951 and prompt tokens ($4.75/1M) add cost.',
      high:
        op === 'image-to-image'
          ? 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt ($4.75/1M) and input-image ($7.60/1M) tokens add cost.'
          : 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt tokens ($4.75/1M) add cost.',
      max:
        op === 'image-to-image'
          ? 'Max-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt ($4.75/1M) and input-image ($7.60/1M) tokens add cost.'
          : 'Max-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $28.50 / 1M output tokens; prompt tokens ($4.75/1M) add cost.',
    }),
  );

// Exact deployment + endpoint/variant keys prevent applying a provider's global tariff to an unqualified regional offering.
const published: Record<string, PublishedPricing> = {
  // BytePlus ModelArk Singapore
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.6': regionalTariff(
    'Without video input, ModelArk charges $11.70 per million tokens at 720p, $12.80 at 1080p, and $5.20 at 4K. With video input, the corresponding rates are $7.00, $7.70, and $3.20.',
    byteplusPricingDocs,
    [
      'The per-second figures are 16:9 24fps token-formula equivalents without video input ($0.2527 / $0.6221 / $1.0109 per second across 720p / 1080p / 4K; 480p and Draft mode are not supported).',
      'Managed billing settles exact reported completion_tokens (using an internal conservative hold ceiling for wallet protection).',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['720p', 252_720],
        ['1080p', 622_080],
        ['4K', 1_010_880],
      ],
      '16:9 24fps token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows reported completion_tokens.',
    ),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.5': regionalTariff(
    'Without video input, ModelArk charges $10.70 per million tokens at 480p/720p, $11.70 at 1080p, and $4.70 at 4K. With video input, the corresponding rates are $6.40, $7.00, and $2.90.',
    'https://docs.byteplus.com/en/docs/modelark/model-pricing#dreamina-seedance-2-5-price-examples',
    [
      'The per-second figures are 16:9 24fps token-formula equivalents without video input ($0.514 / $1.156 / $2.843 for 5s; $0.103 / $0.231 / $0.569 per second across 480p/720p/1080p; 4K worked example is $0.914/s).',
      'Managed billing settles exact reported completion_tokens (using an internal conservative hold ceiling for wallet protection).',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 102_720],
      ['720p', 231_120],
      ['1080p', 568_620],
    ]).map((rate) => ({ ...rate, approximate: true })),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.5-flash': regionalTariff(
    'Without video input, ModelArk charges $7.00 per million tokens at 480p and 720p ($4.30 with video input).',
    byteplusPricingDocs,
    [
      'Per-second figures are ModelArk 16:9 5-second worked examples without video input ($0.34 at 480p; $0.76 at 720p; $0.07 and $0.15 per second).',
      'Managed quotes reserve a conservative max-token bound across non-video and video-reference tasks ($0.37–$1.45 at 480p; $0.84–$3.25 at 720p for 5s output with 2–30s input) and settle exact reported completion_tokens.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    flashCheckedAt,
    approxVideoRates([
      ['480p', 70_000],
      ['720p', 150_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.0': regionalTariff(
    'Without video input, ModelArk charges $7.00 per million tokens at 480p/720p, $7.70 at 1080p and $4.00 at 4K. With video input, the rates are $4.30, $4.70 and $2.40.',
    byteplusPricingDocs,
    [
      'Per-second figures are ModelArk 16:9 5-second worked examples without video input ($0.35 / $0.75 / $1.85 / $3.90 divided by 5s).',
      'Managed quotes reserve a conservative max-token bound (covering both non-video and video-reference tasks, tightened when uploaded video references expose container duration) and settle exact reported completion_tokens.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    recheckedAt,
    approxVideoRates([
      ['480p', 70_000],
      ['720p', 150_000],
      ['1080p', 370_000],
      ['4K', 780_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.0-fast': regionalTariff(
    'Without video input, ModelArk charges $5.60 per million tokens at 480p/720p ($3.30 with video input).',
    byteplusPricingDocs,
    [
      'Per-second figures are ModelArk 16:9 5-second worked examples without video input ($0.30 at 480p; $0.60 at 720p).',
      'Managed quotes reserve a conservative max-token bound (covering both non-video and video-reference tasks, tightened when uploaded video references expose container duration) and settle exact reported completion_tokens.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    recheckedAt,
    approxVideoRates([
      ['480p', 60_000],
      ['720p', 120_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-2.0-mini': regionalTariff(
    'Without video input, ModelArk charges $3.50 per million tokens at 480p/720p ($2.10 with video input).',
    byteplusPricingDocs,
    [
      'Per-second figures are ModelArk 16:9 5-second worked examples without video input ($0.20 at 480p; $0.40 at 720p).',
      'Managed quotes reserve a conservative max-token bound (covering both non-video and video-reference tasks, tightened when uploaded video references expose container duration) and settle exact reported completion_tokens.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    recheckedAt,
    approxVideoRates([
      ['480p', 40_000],
      ['720p', 80_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-1.0-pro': regionalTariff(
    'ModelArk charges $2.50 per million video tokens across 480p, 720p and 1080p.',
    byteplusPricingDocs,
    [
      'Managed quotes reserve a conservative max-token bound and settle exact reported completion_tokens on completion.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 25_100],
        ['720p', 56_400],
        ['1080p', 122_400],
      ],
      '24fps ModelArk token-formula equivalent at $2.50 / 1M video tokens. Actual billing follows reported completion_tokens.',
    ),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedance-1.0-pro-fast': regionalTariff(
    'ModelArk charges $1.00 per million video tokens across 480p, 720p and 1080p.',
    byteplusPricingDocs,
    [
      'Managed quotes reserve a conservative max-token bound and settle exact reported completion_tokens on completion.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 10_000],
        ['720p', 22_600],
        ['1080p', 49_000],
      ],
      '24fps ModelArk token-formula equivalent at $1.00 / 1M video tokens. Actual billing follows reported completion_tokens.',
    ),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-5.5': regionalTariff(
    'Output image: $0.02 at 1K / 1.5K (≤2,601,123 px); $0.035 at 2K (≤4,624,220 px); $0.079 for custom pixel size above 2K up to 8,294,400 px (named resolution tiers: 1K, 1.5K, 2K). Image editing adds $0.008 per input image.',
    byteplusPricingDocs,
    [
      'Text-to-image has a complete single-output estimate across named 1K–2K resolution tiers and custom pixel sizes up to 8,294,400 px (2880², $0.079); image editing adds $0.008 per input image.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates(
      'image',
      [
        ['1K', 20_000],
        ['1.5K', 20_000],
        ['2K', 35_000],
      ],
      'Output-image list rate; image edits add $0.008 per input image.',
    ),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-5.0-pro': regionalTariff(
    '$0.045 / output image at 1K and 1.5K; $0.09 at 2K (+$0.003 / input image when editing).',
    byteplusPricing,
    [
      'Text-to-image single-output rates are fixed; multi-image editing (+$0.003 / input image) and layer decomposition ($0.0225 / $0.045 per layer) use bounded managed reservations.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    recheckedAt,
    outputRates(
      'image',
      [
        ['1K', 45_000],
        ['1.5K', 45_000],
        ['2K', 90_000],
      ],
      'Output-image list rate; image edits add $0.003 per input image.',
    ),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-5.0-flash': regionalTariff(
    'Flat $0.018 / output image across 1K, 1.5K and 2K.',
    byteplusPricing,
    [
      'Text-to-image single-output list rate is fixed; image editing input charges are covered by bounded managed quotes.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['1K', 18_000],
      ['1.5K', 18_000],
      ['2K', 18_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-5.0-lite': regionalTariff(
    'Flat $0.035 / output image across 2K, 3K and 4K.',
    byteplusPricing,
    [
      'Text-to-image single-output list rate is fixed; image editing input charges are covered by bounded managed quotes.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['2K', 35_000],
      ['3K', 35_000],
      ['4K', 35_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-4.5': regionalTariff(
    'Flat $0.04 / output image across 2K and 4K.',
    byteplusPricing,
    [
      'Text-to-image single-output list rate is fixed; image editing input charges are covered by bounded managed quotes.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['2K', 40_000],
      ['4K', 40_000],
    ]),
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seedream-4.0': regionalTariff(
    'Flat $0.03 / output image across 1K, 2K and 4K.',
    byteplusPricing,
    [
      'Text-to-image single-output list rate is fixed; image editing input charges are covered by bounded managed quotes.',
      'Singapore API endpoint; processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['1K', 30_000],
      ['2K', 30_000],
      ['4K', 30_000],
    ]),
  ),

  // Alibaba Model Studio regional Wan 3.0 & Qwen Image offerings
  ...Object.fromEntries(
    [
      'cn-beijing',
      'ap-southeast-1',
      'ap-northeast-1',
      'eu-central-1',
      'us-east-1',
      'cn-hongkong',
    ].flatMap((code) => {
      const sg = code === 'ap-southeast-1';
      const std = sg ? [50_000, 100_000, 200_000] : [41_256, 82_513, 165_025];
      const prm = sg ? [68_000, 140_000, 280_000] : [63_600, 127_199, 254_399];
      const qwenTurbo = sg ? 16_000 : 14_133;
      const qwen21Pro = sg ? 40_000 : 35_333;
      const qwen30Pro = sg ? [40_000, 75_000] : [34_380, 68_761];
      const qwen3InputAddon = sg ? '$0.003' : '$0.00275';
      return [
        [
          `alibaba-model-studio-${code}|alibaba/wan-3.0`,
          regionalTariff(
            sg
              ? 'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.'
              : 'Output video: $0.041256 / second at 480p; $0.082513 at 720p; $0.165025 at 1080p.',
            wanStandard,
            [
              'Regional list tariff, excluding promotional offers. Reference-video inputs incur additional duration charges and are not priced by the text/image-to-video quote.',
            ],
            pricingAuditDate,
            outputRates('output-second', [
              ['480p', std[0]!],
              ['720p', std[1]!],
              ['1080p', std[2]!],
            ]),
          ),
        ],
        [
          `alibaba-model-studio-${code}|alibaba/wan-3.0-prime`,
          regionalTariff(
            sg
              ? 'Output video: $0.068 / second at 480p; $0.14 at 720p; $0.28 at 1080p.'
              : 'Output video: $0.0636 / second at 480p; $0.127199 at 720p; $0.254399 at 1080p.',
            wanPrime,
            [
              'Regional list tariff, excluding promotional offers. Reference-video inputs incur additional duration charges and are not priced by the text/image-to-video quote.',
            ],
            pricingAuditDate,
            outputRates('output-second', [
              ['480p', prm[0]!],
              ['720p', prm[1]!],
              ['1080p', prm[2]!],
            ]),
          ),
        ],
        [
          `alibaba-model-studio-${code}|qwen/image-2.1-turbo`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.016 / output image at 1K and 2K.'
              : 'Model Studio regional tariff: $0.014133 / output image at 1K and 2K.',
            alibabaPricing,
            [
              'Text-to-image single-output list rate is fixed; image edits, thinking modes and custom dimensions use bounded managed quotes.',
            ],
            pricingAuditDate,
            outputRates('image', [
              ['1K', qwenTurbo],
              ['2K', qwenTurbo],
            ]),
          ),
        ],
        [
          `alibaba-model-studio-${code}|alibaba/qwen-image-2.1-pro`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.04 / output image at 1K and 2K.'
              : 'Model Studio regional tariff: $0.035333 / output image at 1K and 2K.',
            alibabaPricing,
            [
              'Text-to-image single-output list rate is fixed; image edits, thinking modes and custom dimensions use bounded managed quotes.',
            ],
            pricingAuditDate,
            outputRates('image', [
              ['1K', qwen21Pro],
              ['2K', qwen21Pro],
            ]),
          ),
        ],
        [
          `alibaba-model-studio-${code}|alibaba/qwen-image-3.0-pro`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.04 / output image at 1K; $0.075 at 2K (+$0.003 / input image).'
              : 'Model Studio regional tariff: $0.03438 / output image at 1K; $0.068761 at 2K (+$0.00275 / input image).',
            alibabaPricing,
            [
              `Text-to-image single-output list rate is fixed; image edits add ${qwen3InputAddon} per input image in bounded managed quotes.`,
            ],
            pricingAuditDate,
            outputRates('image', [
              ['1K', qwen30Pro[0]!],
              ['2K', qwen30Pro[1]!],
            ]),
          ),
        ],
      ];
    }),
  ),
  // Alibaba Model Studio regional HappyHorse 1.1 offerings (five documented regions; cn-hongkong is not listed).
  ...Object.fromEntries(
    ['cn-beijing', 'ap-southeast-1', 'ap-northeast-1', 'eu-central-1', 'us-east-1'].map((code) => {
      const sg = code === 'ap-southeast-1';
      const rates: [string, number][] = sg
        ? [
            ['480p', 70_000],
            ['720p', 140_000],
            ['1080p', 180_000],
          ]
        : [
            ['480p', 61_885],
            ['720p', 123_769],
            ['1080p', 165_026],
          ];
      return [
        `alibaba-model-studio-${code}|alibaba/happy-horse-1.1`,
        regionalTariff(
          sg
            ? 'Singapore International: $0.07 / second at 480p; $0.14 at 720p; $0.18 at 1080p.'
            : 'Model Studio regional tariff: $0.061885 / second at 480p; $0.123769 at 720p; $0.165026 at 1080p.',
          alibabaModelPricing,
          [
            sg
              ? 'Identical output-second list rates across happyhorse-1.1-t2v, happyhorse-1.1-i2v and happyhorse-1.1-r2v; input media is unbilled, native audio is included, failed requests are unbilled, and Singapore includes 10s free quota (90 days).'
              : 'Published list rates are $0.0618845 / $0.123769 / $0.165026 per output second (CNY 0.45 / 0.90 / 1.20) across happyhorse-1.1-t2v, happyhorse-1.1-i2v and happyhorse-1.1-r2v; 480p is rounded upward to integer micro-USD ($0.061885). Input media is unbilled and native audio is included.',
            'Hong Kong (cn-hongkong) is not listed for HappyHorse 1.1; processing and storage residency commitments remain unqualified.',
          ],
          officialCheckedAt,
          outputRates('output-second', rates),
        ),
      ];
    }),
  ),
  // Alibaba Model Studio regional HappyWan & HappyWan Prime offerings across Singapore and Virginia Model Studio deployments.
  ...Object.fromEntries(
    ['ap-southeast-1', 'us-east-1'].flatMap((code) => {
      const sg = code === 'ap-southeast-1';
      const std = sg ? [50_000, 100_000, 200_000] : [41_256, 82_513, 165_025];
      const prm = sg ? [68_000, 140_000, 280_000] : [63_600, 127_199, 254_399];
      return [
        [
          `alibaba-model-studio-${code}|alibaba/happy-wan`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.'
              : 'Model Studio regional tariff: $0.041256 / second at 480p; $0.082513 at 720p; $0.165025 at 1080p.',
            happyWanStandard,
            [
              sg
                ? 'Output and input videos are both billed at $0.05 / $0.10 / $0.20 per second by output resolution (480p / 720p / 1080p); audio on/off costs the same, images and audio inputs are unbilled, and no free quota is offered.'
                : 'Output and input videos are both billed at $0.041256 / $0.082513 / $0.165025 per second (CNY 0.30 / 0.60 / 1.20) by output resolution (480p / 720p / 1080p); audio on/off costs the same, images and audio inputs are unbilled, and no free quota is offered.',
              'Regional list tariff excluding promotions; processing and storage residency commitments remain unqualified.',
            ],
            happyWanCheckedAt,
            outputRates('output-second', [
              ['480p', std[0]!],
              ['720p', std[1]!],
              ['1080p', std[2]!],
            ]),
          ),
        ],
        [
          `alibaba-model-studio-${code}|alibaba/happy-wan-prime`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.068 / second output at 480p; $0.14 at 720p; $0.28 at 1080p.'
              : 'Model Studio regional tariff: $0.0636 / second output at 480p; $0.127199 at 720p; $0.254399 at 1080p.',
            happyWanPrime,
            [
              sg
                ? 'Output video is billed at $0.068 / $0.14 / $0.28 per second and input video is billed at $0.0408 / $0.084 / $0.168 per second by output resolution (480p / 720p / 1080p); audio on/off costs the same and no free quota is offered.'
                : 'Output video is billed at $0.0636 / $0.127199 / $0.254399 per second (CNY 0.45 / 0.90 / 1.80) and input video is billed at $0.03816 / $0.076319 / $0.152639 per second (CNY 0.27 / 0.54 / 1.08) by output resolution (480p / 720p / 1080p); audio on/off costs the same and no free quota is offered.',
              'Regional list tariff excluding promotions; processing and storage residency commitments remain unqualified.',
            ],
            happyWanCheckedAt,
            outputRates('output-second', [
              ['480p', prm[0]!],
              ['720p', prm[1]!],
              ['1080p', prm[2]!],
            ]),
          ),
        ],
      ];
    }),
  ),

  'kling-ap-southeast-1|kling/kling-image-4.0': regionalTariff(
    'Balance USD output image: $0.063 at 2K (16 Units); $0.094 at 4K (24 Units); $0.157 at 8K (40 Units), plus $0.003 (0.8 Units) per input reference image.',
    klingImagePricing,
    [
      'Formula: Total cost = Reference images and elements × $0.003 + Output images × Output unit price (2K $0.063 / 4K $0.094 / 8K $0.157).',
      'Prepaid Flagship resource packages discount unit cost; official Singapore API endpoint (api-singapore.klingai.com) with unqualified processing/storage residency.',
    ],
    nanoBanana3CheckedAt,
    outputRates(
      'image',
      [
        ['2K', 63_000],
        ['4K', 94_000],
        ['8K', 157_000],
      ],
      'Balance USD output-image rate without reference images (16 / 24 / 40 Units); reference images on image-edit add $0.003 (0.8 Units) per input image.',
    ),
  ),
  // Kling AI first-party Singapore API (api-singapore.klingai.com)
  'kling-ap-southeast-1|kling/kling-4.5-preview': regionalTariff(
    'Balance USD list price: $0.066 / second at 480p (Draft Mode, 0.42 Units/s); $0.246 / second at 1080p direct or draft-to-video (1.57 Units/s).',
    klingPricing,
    [
      'Published Balance USD list prices apply ($0.066/s at 480p, 0.42 Units/s; $0.246/s at 1080p, 1.57 Units/s).',
      'Draft Mode bills two independent steps: 480p draft generation at the 480p rate and optional 1080p draft-to-video conversion (within 14 days) at the 1080p rate.',
      'Singapore API endpoint (api-singapore.klingai.com); processing and storage residency commitments remain unqualified.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 66_000],
        ['1080p', 246_000],
      ],
      'Balance USD list output-second rate (0.42 / 1.57 Units/s). Draft-to-video finalization bills at the 1080p rate.',
    ),
  ),
  'kling-ap-southeast-1|kling/kling-4.0': regionalTariff(
    'Balance USD without video input: $0.157 / second at 720p; $0.235 at 1080p; $0.549 at 4K (1.0 / 1.5 / 3.5 Units/s).',
    klingPricing,
    [
      'With input video (reference video, base video to edit, or video character element): $0.094 / $0.141 / $0.329 per second at 720p / 1080p / 4K billed on output duration plus max(input duration, output duration).',
      'Optional 10-bit HDR output adds $0.047/s at 1080p or $0.078/s at 4K (unsupported at 720p). Prepaid Flagship packages discount unit cost ($0.1413–$0.15386/unit).',
      'Singapore API endpoint (api-singapore.klingai.com); processing and storage residency commitments remain unqualified.',
    ],
    officialCheckedAt,
    outputRates(
      'output-second',
      [
        ['720p', 157_000],
        ['1080p', 235_000],
        ['4K', 549_000],
      ],
      'Balance USD output-second rate without video input (1.0 / 1.5 / 3.5 Units/s). With input video: $0.094/$0.141/$0.329 per second across output + max(input, output). Optional HDR adds $0.047/s (1080p) or $0.078/s (4K).',
    ),
  ),
  'kling-ap-southeast-1|kling/kling-4.0-flash': regionalTariff(
    'Balance USD without video input: $0.094 / second at 720p (0.6 Units/s).',
    klingPricing,
    [
      'With input video (reference video, base video to edit, or video character element): $0.063 / second (0.4 Units/s) billed on output duration plus max(input duration, output duration).',
      '720p SDR only; prepaid Flagship packages discount unit cost ($0.1413–$0.15386/unit).',
      'Singapore API endpoint (api-singapore.klingai.com); processing and storage residency commitments remain unqualified.',
    ],
    officialCheckedAt,
    outputRates(
      'output-second',
      [['720p', 94_000]],
      'Balance USD output-second rate without video input (0.6 Units/s). With input video: $0.063/s across output + max(input, output).',
    ),
  ),

  // Black Forest Labs first-party API (api.bfl.ai/v1)
  'bfl-undisclosed|bfl/flux-3-video': tariff(
    'Output video (t2v/i2v): $0.15 / second at 720p (hd); $0.24 at 1080p (fhd); $0.28 at 1440p (qhd); $0.41 at 2160p (uhd).',
    bflPricing,
    [
      '1 BFL credit = $0.01 USD (15 / 24 / 28 / 41 credits/s for t2v/i2v; draft mode renders at hd for $0.06/s). Native audio is included.',
      'Video continuation (v2v, 5–15s) bills $0.21 / $0.27 / $0.31 / $0.45 per second across hd/fhd/qhd/uhd ($0.12/s draft). Separate FLUX Video Edit [fast] (/v1/flux-tools/video-edit-v1) bills $0.03/s.',
    ],
    officialCheckedAt,
    outputRates(
      'output-second',
      [
        ['720p', 150_000],
        ['1080p', 240_000],
        ['1440p', 280_000],
        ['2160p', 410_000],
      ],
      'Official BFL t2v/i2v output-second list rate (15 / 24 / 28 / 41 credits/s at $0.01/credit). Video continuation (v2v) bills $0.21/$0.27/$0.31/$0.45 per second; FLUX Video Edit bills $0.03/s.',
    ),
  ),
  'bfl-undisclosed|bfl/flux-3-image': tariff(
    'Per output image: $0.041 at 768sq; $0.048 at 1K; $0.07 at 1.5K; $0.10 at 2K; $0.607 at 4K.',
    bflPricing,
    [
      '1 BFL credit = $0.01 USD (4.1 / 4.8 / 7 / 10 / 60.7 credits). Text-to-image and multi-reference editing (1–10 images) share the same output-tier price; references add no extra charge.',
      'Custom width/height or match_input dimensions bill at the smallest tier with at least that pixel count (above ~4 MP bills at 4K).',
    ],
    officialCheckedAt,
    outputRates('image', [
      ['768sq', 41_000],
      ['1K', 48_000],
      ['1.5K', 70_000],
      ['2K', 100_000],
      ['4K', 607_000],
    ]),
  ),
  'bfl-undisclosed|bfl/flux-3-klein': tariff(
    'Per output image: $0.008 at 768sq; $0.009 at 1K; $0.011 at 1.5K; $0.014 at 2K; $0.036 at 4K.',
    bflPricing,
    [
      '1 BFL credit = $0.01 USD (0.8 / 0.9 / 1.1 / 1.4 / 3.6 credits). Text-to-image and multi-reference editing (1–10 images) share the same output-tier price.',
      'Serves the distilled 5.6B checkpoint (open weights also available under the FLUX Kommunity License).',
    ],
    officialCheckedAt,
    outputRates('image', [
      ['768sq', 8_000],
      ['1K', 9_000],
      ['1.5K', 11_000],
      ['2K', 14_000],
      ['4K', 36_000],
    ]),
  ),

  // MiniMax first-party
  'minimax-undisclosed|minimax/h3': tariff(
    'Output video: $0.08 / second at 768P; $0.13 at 2K.',
    minimax,
    [
      'Input video adds the matching per-second rate. Five input images are free, then $0.04 / image; audio input is free.',
      'Text-to-video without input media uses the exact output-second list rate; media inputs and special modes use bounded managed reservations. List estimates are not settled charges or provider ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['768p', 80_000],
      ['2K', 130_000],
    ]),
  ),
  'minimax-undisclosed|minimax/h3-highspeed': tariff(
    'Output video: $0.04 / second at 480P; $0.06 at 768P.',
    minimax,
    [
      'Input video adds the matching per-second rate. Five input images are free, then $0.03 / image; audio input is free.',
      'Text-to-video without input media uses the exact output-second list rate; media inputs and special modes use bounded managed reservations. List estimates are not settled charges or provider ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 40_000],
      ['768p', 60_000],
    ]),
  ),
  'minimax-undisclosed|minimax/h3-lite': tariff(
    'Output video: $0.025 / second at 480P; $0.04 at 768P.',
    minimax,
    [
      'Input video adds the matching per-second rate. Five input images are free, then $0.02 / image; audio input is free.',
      'Text-to-video without input media uses the exact output-second list rate; media inputs and special modes use bounded managed reservations. List estimates are not settled charges or provider ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 25_000],
      ['768p', 40_000],
    ]),
  ),
  'minimax-undisclosed|minimax/h3-max': tariff(
    'Output video: $0.05 / second at 480P; $0.08 at 768P.',
    minimax,
    [
      'Input video adds $0.0553 / second at 480P or $0.143 at 768P. Two images are free, then $0.074 / image; audio input is free.',
      'Text-to-video without input media and with prompt expansion disabled uses the exact output-second list rate; media inputs and other expansion modes use bounded managed reservations. List estimates are not settled charges or provider ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['768p', 80_000],
    ]),
  ),
  'minimax-undisclosed|minimax/h3-image': tariff(
    'Per 1M tokens: $2.30 text input (including prompt enhancement); $1.50 image input; $3.80 image output.',
    minimaxImage,
    [
      'Limited-time 50% promotional discount on 4K outputs (≥16,600,000 pixels) is excluded from managed reservations.',
      'Text-to-image, image-edit, and custom pixel dimension managed quotes reserve a conservative max-token bound and settle exact reported token usage on completion.',
    ],
    pricingAuditDate,
    approxImageRates(
      [
        ['1K', 21_790],
        ['2K', 23_330],
        ['4K', 68_790],
      ],
      'MiniMax’s published cost per image, prompt enhancement included. Reference images ($1.50/1M tokens) add cost.',
    ),
  ),
  'minimax-undisclosed|minimax/h3-image-highspeed': tariff(
    'Per 1M tokens: $2.30 text input (including prompt enhancement); $3.00 image input; $7.60 image output.',
    minimaxImage,
    [
      'Limited-time 50% promotional discount on 4K outputs (≥16,600,000 pixels) is excluded from managed reservations.',
      'Text-to-image, image-edit, and custom pixel dimension managed quotes reserve a conservative max-token bound and settle exact reported token usage on completion.',
    ],
    pricingAuditDate,
    approxImageRates(
      [
        ['1K', 35_290],
        ['2K', 36_220],
        ['4K', 130_010],
      ],
      'MiniMax’s published cost per image, prompt enhancement included. Reference images ($3.00/1M tokens) add cost.',
    ),
  ),

  // xAI first-party
  'xai-undisclosed|xai/grok-imagine-video-1.5': tariff(
    'Output video: $0.08 / second at 480p; $0.14 at 720p; $0.25 at 1080p.',
    xai,
    [
      'Input images add $0.01 each. Text-to-video uses the exact output-second tariff, while image-to-video and reference-to-video include per-image input surcharges in bounded managed quotes.',
      'The US regional endpoint does not serve image/video APIs; these prices describe the global media API.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 80_000],
      ['720p', 140_000],
      ['1080p', 250_000],
    ]),
  ),
  'xai-undisclosed|xai/grok-imagine-video-1.5-lite': tariff(
    'Output video: $0.02 / second at 480p; $0.03 at 720p; $0.14 at 1080p.',
    xai,
    [
      'Input images add $0.01 each. Text-to-video without input media uses the exact output-second tariff, while image-to-video includes the input-image surcharge in bounded managed quotes; Lite 1080p is upscaled, not a native-resolution guarantee.',
      'The US regional endpoint does not serve image/video APIs; these prices describe the global media API.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 20_000],
      ['720p', 30_000],
      ['1080p', 140_000],
    ]),
  ),
  'xai-undisclosed|xai/grok-imagine-video': tariff(
    'Output video: $0.05 / second at 480p; $0.07 at 720p (+$0.01 / second of input video).',
    xai,
    [
      'Video edit and extension requests add $0.01 per second of input video ($0.002 per input image) in addition to output video duration; managed quotes reserve a conservative bound tightened when sourceVideo container duration is known.',
      'The US regional endpoint does not serve image/video APIs; these prices describe the global media API.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['720p', 70_000],
      ],
      'Published output-video component; source-video edit/extension adds $0.01 per second of input video.',
    ),
  ),
  'xai-undisclosed|xai/grok-imagine-image-2.0': tariff(
    'Per output image: low 1K $0.04 / 1.5K $0.05 / 2K $0.06; medium 1K $0.06 / 1.5K $0.07 / 2K $0.08.',
    xai,
    [
      'Input images add $0.01 each. The adapter selects low for text generation and medium for edits.',
      '1.5K has a published tariff ($0.05 low / $0.07 medium) but is not supported by this adapter. The US regional endpoint does not serve media APIs.',
      'Single text-generated images at absent/low quality and 1K/2K use fixed output-tier tariffs; medium/auto quality and image edits (+$0.01 per input image) use bounded managed reservations settled against authoritative xAI billing.',
    ],
    pricingAuditDate,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 40_000],
          ['1.5K', 50_000],
          ['2K', 60_000],
        ],
        'Low-quality text-to-image output tariff; medium quality is $0.06/$0.07/$0.08 and edits add $0.01 per input image.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 60_000],
          ['1.5K', 70_000],
          ['2K', 80_000],
        ],
        'Medium-quality output tariff; edits add $0.01 per input image.',
      )!,
    ],
  ),

  // Google first-party
  'google-undisclosed|google/gemini-omni-1.2-flash': tariff(
    'Per 1M tokens: $1.50 input; $9 text/thinking output; $12 video output.',
    google + '#gemini-omni-1.2-flash',
    [
      'Standard processing converts video output at 1,931 / 5,792 / 8,688 / 17,376 tokens per second across 360p / 720p / 1080p / 4K (~$0.023 / $0.070 / $0.104 / $0.209 per video second before input and thinking tokens).',
      'Managed quotes across text-to-video, image-to-video, reference-to-video, video-edit, and video-extend reserve a conservative max-token bound and settle exact reported modality usage.',
    ],
    recheckedAt,
    approxVideoRates(
      [
        ['360p', 23_200],
        ['720p', 69_500],
        ['1080p', 104_300],
        ['4K', 208_500],
      ],
      'Published video-output token equivalent (1,931 / 5,792 / 8,688 / 17,376 tokens/sec at $12 / 1M); input ($1.50/1M) and text/thinking ($9/1M) tokens add cost.',
    ),
  ),
  'google-undisclosed|google/gemini-omni-1.1-flash': tariff(
    'Per 1M tokens: $1.50 input; $9 text output; $12.00 video output (auto-routed to gemini-omni-1.2-flash effective Dec 3, 2026).',
    google + '#gemini-omni-1.1-flash',
    [
      'Effective December 3, 2026, Google automatically routes all gemini-omni-1.1-flash API requests to gemini-omni-1.2-flash and bills at gemini-omni-1.2-flash rates ($12.00/1M video output instead of the legacy $17.50/1M rate).',
      'Standard processing. Published video-output token conversions are 1,931 / 5,792 / 8,688 / 17,376 tokens per second at 360p / 720p / 1080p / 4K; input and text/thinking costs are additional.',
      'The approximate per-second figures are video-output components, not complete generation prices. Managed quotes across text-to-video, frame, reference, edit, and continuation operations reserve a conservative max-token bound.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['360p', 23_200],
        ['720p', 69_500],
        ['1080p', 104_300],
        ['4K', 208_500],
      ],
      'Published video-output token equivalent (1,931 / 5,792 / 8,688 / 17,376 tokens/sec at $12 / 1M via Dec 3, 2026 auto-routing to gemini-omni-1.2-flash); input ($1.50/1M) and text/thinking ($9/1M) tokens add cost.',
    ),
  ),
  'google-undisclosed|google/nano-banana-3': tariff(
    'Per 1M tokens: $1.50 input; $7.50 text/thinking output; $30.00 image output.',
    google + '#gemini-nano-banana-3',
    [
      'Standard image-output components: 1,120 tokens ($0.0336) at 1K, 1,680 ($0.0504) at 2K, 3,780 ($0.1134) at 4K, and 11,340 ($0.3402) at 8K. Input and thinking add cost; single-output text-to-image managed quotes reserve a conservative max-token bound.',
      'Batch and search grounding have separate pricing. This adapter uses standard Interactions without grounding; text-to-image, image editing, and 2K–8K direct upsampling use bounded max-token managed reservations.',
    ],
    nanoBanana3CheckedAt,
    approxImageRates(
      [
        ['1K', 33_600],
        ['2K', 50_400],
        ['4K', 113_400],
        ['8K', 340_200],
      ],
      'Published image-output token equivalent (1,120 / 1,680 / 3,780 / 11,340 tokens at $30/1M); prompt input and thinking tokens add cost.',
    ),
  ),
  'google-undisclosed|google/nano-banana-2.1': tariff(
    'Per 1M tokens: $1.50 input; $7.50 text/thinking output; $30 image output.',
    google + '#gemini-nano-banana-2.1',
    [
      'Standard image-output components: $0.0336 at 1K, $0.0504 at 2K, approximately $0.113 at 4K. Input and thinking add cost; single-output text-to-image managed quotes reserve a conservative max-token bound.',
      'Batch and search grounding have separate pricing. This adapter uses standard Interactions without grounding; text-to-image and reference/edit operations use bounded max-token managed reservations.',
    ],
    checkedAt,
    approxImageRates(
      [
        ['1K', 33_600],
        ['2K', 50_400],
        ['4K', 113_000],
      ],
      'Published image-output token equivalent; prompt input and thinking tokens add cost.',
    ),
  ),
  'google-undisclosed|google/nano-banana-pro': tariff(
    'Per 1M tokens: $2.00 input; $12.00 text/thinking output; $120.00 image output.',
    google + '#gemini-3-pro-image',
    [
      'Standard image-output components: 1,120 tokens ($0.1344) at 1K and 2K; 2,000 tokens ($0.24) at 4K. Input and thinking add cost; single-output text-to-image managed quotes reserve a conservative max-token bound.',
      'Search grounding and reference/edit operations carry separate charges included in bounded max-token managed reservations.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 134_400],
        ['2K', 134_400],
        ['4K', 240_000],
      ],
      'Published image-output token equivalent (1,120 / 1,120 / 2,000 tokens at $120 / 1M); input ($2/1M) and thinking ($12/1M) tokens add cost.',
    ),
  ),
  'google-undisclosed|google/nano-banana-2': tariff(
    'Per 1M tokens: $0.50 input; $3.00 text/thinking output; $60.00 image output.',
    google + '#gemini-3.1-flash-image',
    [
      'Standard image-output components: 747 tokens ($0.0448) at 0.5K, 1,120 ($0.0672) at 1K, 1,680 ($0.1008) at 2K and 2,520 ($0.1512) at 4K. Single-output text-to-image managed quotes reserve a conservative max-token bound.',
      'Search grounding and reference/edit operations carry separate charges included in bounded max-token managed reservations.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['0.5K', 44_800],
        ['1K', 67_200],
        ['2K', 100_800],
        ['4K', 151_200],
      ],
      'Published image-output token equivalent (747 / 1,120 / 1,680 / 2,520 tokens at $60 / 1M); input ($0.50/1M) and thinking ($3/1M) tokens add cost.',
    ),
  ),
  'google-undisclosed|google/nano-banana-2-lite': tariff(
    'Per 1M tokens: $0.25 input; $1.50 text/thinking output; $30.00 image output.',
    google + '#gemini-3.1-flash-lite-image',
    [
      'Standard 1K image-output component is 1,120 tokens ($0.0336). Input and thinking add cost; single-output text-to-image managed quotes reserve a conservative max-token bound.',
      'Reference/edit operations use bounded max-token managed reservations.',
    ],
    recheckedAt,
    approxImageRates(
      [['1K', 33_600]],
      'Published 1K image-output token equivalent (1,120 tokens at $30 / 1M); input ($0.25/1M) and thinking ($1.50/1M) tokens add cost.',
    ),
  ),

  // OpenAI first-party
  'openai-undisclosed|openai/gpt-image-2': openai('gpt-image-2'),
  'openai-undisclosed|openai/gpt-image-2.5-flare': openai('gpt-image-2.5-flare'),
  'openai-undisclosed|openai/gpt-image-2.5-sunburst': openai('gpt-image-2.5-sunburst'),
  'openai-undisclosed|openai/gpt-image-2.6-flare': openai('gpt-image-2.6-flare'),
  'openai-undisclosed|openai/gpt-image-2.6-sunburst': openai('gpt-image-2.6-sunburst'),

  // fal aggregator routes
  'fal-undisclosed|openai/gpt-image-2': falGptImage(
    'https://fal.ai/models/openai/gpt-image-2',
    'gpt-image-2',
  ),
  'fal-undisclosed|openai/gpt-image-2/edit': falGptImage(
    'https://fal.ai/models/openai/gpt-image-2/edit',
    'gpt-image-2',
  ),
  'fal-undisclosed|openai/gpt-image-2.5-flare': falGptImage(
    'https://fal.ai/gpt-image-2.5',
    'gpt-image-2.5',
  ),
  'fal-undisclosed|openai/gpt-image-2.5-sunburst': falGptImage(
    'https://fal.ai/gpt-image-2.5',
    'gpt-image-2.5',
  ),
  'fal-undisclosed|openai/gpt-image-2.6-flare': falGptImage(
    'https://fal.ai/models/openai/gpt-image-2.6/flare/text-to-image',
    'gpt-image-2.6',
  ),
  'fal-undisclosed|openai/gpt-image-2.6-sunburst': falGptImage(
    'https://fal.ai/models/openai/gpt-image-2.6/sunburst/text-to-image',
    'gpt-image-2.6',
  ),
  'fal-undisclosed|bytedance/seedream-5.5': tariff(
    'Output image: $0.03 at 1K / 1.5K (≤2,601,123 px); $0.0525 at 2K (≤4,624,220 px); $0.1185 for custom pixel size above 2K up to 8,294,400 px (named resolution tiers: 1K, 1.5K, 2K). Editing adds $0.012 per input image per output.',
    'https://fal.ai/models/bytedance/seedream/v5.5/text-to-image',
    [
      'Text-to-image uses fixed output-tier list estimates across named 1K–2K resolution tiers ($0.03 up to 2,601,123 px, $0.0525 up to 4,624,220 px) and custom pixel size up to 8,294,400 px ($0.1185); image editing includes $0.012 per input image per generated output in bounded managed quotes.',
    ],
    pricingAuditDate,
    outputRates(
      'image',
      [
        ['1K', 30_000],
        ['1.5K', 30_000],
        ['2K', 52_500],
      ],
      'Output-image list rate; image editing adds $0.012 per input image per output.',
    ),
  ),
  'fal-undisclosed|bytedance/seedream-5.0-pro': falSeedream,
  'fal-undisclosed|bytedance/seedream-5.0-flash': tariff(
    '$0.027 / output image across 1K, 1.5K and 2K.',
    'https://fal.ai/models/bytedance/seedream/v5/flash/text-to-image',
    [
      'Published fal endpoint billing unit price is $0.027 per generated image across text-to-image and image editing.',
    ],
    recheckedAt,
    outputRates('image', [
      ['1K', 27_000],
      ['1.5K', 27_000],
      ['2K', 27_000],
    ]),
  ),
  'fal-undisclosed|bytedance/seedream-5.0-lite': tariff(
    '$0.035 / output image across 2K, 3K and 4K.',
    'https://fal.ai/models/bytedance/seedream/v5/lite/text-to-image',
    [
      'Text-to-image uses the $0.035 per-image list tariff; image editing uses bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['2K', 35_000],
      ['3K', 35_000],
      ['4K', 35_000],
    ]),
  ),
  'fal-undisclosed|bytedance/seedream-4.5': tariff(
    '$0.04 / output image across 2K and 4K.',
    'https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/text-to-image',
    [
      'Text-to-image uses the $0.04 per-image list tariff; image editing uses bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['2K', 40_000],
      ['4K', 40_000],
    ]),
  ),
  'fal-undisclosed|bytedance/seedream-4.0': tariff(
    '$0.03 / output image across 1K, 2K and 4K.',
    'https://fal.ai/models/fal-ai/bytedance/seedream/v4/text-to-image',
    [
      'Published fal endpoint billing unit price is $0.03 per generated image across 1K, 2K and 4K.',
      'fal marks this endpoint deprecated on its model page.',
    ],
    recheckedAt,
    outputRates('image', [
      ['1K', 30_000],
      ['2K', 30_000],
      ['4K', 30_000],
    ]),
  ),
  'fal-undisclosed|kling/kling-image-4.0': tariff(
    'Output image: $0.063 at 2K; $0.094 at 4K; $0.157 at 8K, plus $0.003 per reference image or element on image-to-image.',
    'https://fal.ai/models/kling/v4/text-to-image',
    [
      'Text-to-image bills $0.063 (2K), $0.094 (4K), or $0.157 (8K) per returned image; image-to-image adds $0.003 per reference image or element.',
      'Failed requests are not charged.',
    ],
    nanoBanana3CheckedAt,
    outputRates(
      'image',
      [
        ['2K', 63_000],
        ['4K', 94_000],
        ['8K', 157_000],
      ],
      'Published fal Kling Image 4.0 per-image tariff; image-to-image adds $0.003 per reference image.',
    ),
  ),
  'fal-undisclosed|google/nano-banana-3': tariff(
    'Per 1M tokens: $1.764 input; $8.823 text/thinking output; $35.294 image output.',
    'https://fal.ai/models/google/nano-banana-3',
    [
      'Token-billed across text-to-image and image editing; output resolution, prompt length, reference media, and thinking consumption affect the final charge.',
      'Image-output token equivalents at $35.294/1M tokens: 1,120 tokens (≈$0.03953) at 1K, 1,680 (≈$0.059294) at 2K, 3,780 (≈$0.133412) at 4K, and 11,340 (≈$0.400234) at 8K before input and thinking tokens.',
    ],
    nanoBanana3CheckedAt,
    approxImageRates(
      [
        ['1K', 39_530],
        ['2K', 59_294],
        ['4K', 133_412],
        ['8K', 400_234],
      ],
      'Published image-output token equivalent at $35.294/1M tokens; prompt input ($1.764/1M) and thinking ($8.823/1M) tokens add cost.',
    ),
  ),
  'fal-undisclosed|google/nano-banana-2.1': tariff(
    'Per 1M tokens: $1.764 input; $8.823 text/thinking output; $35.294 image output.',
    'https://fal.ai/models/google/nano-banana-2.1',
    [
      'Output resolution, prompt length, reference images and thinking consumption affect the total. Published example totals are not fixed per-image charges.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 40_000],
        ['2K', 59_000],
        ['4K', 134_000],
      ],
      'Representative short-prompt medium-thinking example; actual billing follows token consumption.',
    ),
  ),
  'fal-undisclosed|google/nano-banana-pro': tariff(
    'Output image: $0.15 at 1K and 2K; $0.30 at 4K (+$0.015 with web search grounding).',
    'https://fal.ai/models/fal-ai/nano-banana-pro',
    [
      'Single-output 1K text-to-image without grounding uses the $0.15 list estimate; 4K outputs bill at 2× the standard rate ($0.30), web search adds $0.015, and edits use bounded managed reservations.',
    ],
    recheckedAt,
    outputRates(
      'image',
      [
        ['1K', 150_000],
        ['2K', 150_000],
        ['4K', 300_000],
      ],
      'Base output-image rate without web search grounding (+$0.015).',
    ),
  ),
  'fal-undisclosed|google/nano-banana-2': tariff(
    'Output image: $0.06 at 0.5K; $0.08 at 1K; $0.12 at 2K; $0.16 at 4K (+$0.015 web search; +$0.002 high thinking).',
    'https://fal.ai/models/fal-ai/nano-banana-2',
    [
      '0.5K, 2K and 4K bill at 0.75×, 1.5× and 2× the $0.08 1K base rate; single-output 1K text-to-image without grounding uses the $0.08 list estimate while other tiers, grounding, high thinking and edits use bounded managed reservations.',
    ],
    recheckedAt,
    outputRates(
      'image',
      [
        ['0.5K', 60_000],
        ['1K', 80_000],
        ['2K', 120_000],
        ['4K', 160_000],
      ],
      'Base output-image rate without web search (+$0.015) or high thinking (+$0.002).',
    ),
  ),
  'fal-undisclosed|google/nano-banana-2-lite': tariff(
    'Per 1M tokens: $0.3125 text/image input; $1.875 text/thinking output; $37.50 image output.',
    'https://fal.ai/models/google/nano-banana-2-lite',
    [
      'Prompt and thinking token consumption vary per request; fixed 1K image-output component is 1,120 tokens ($0.042) before input and thinking tokens.',
    ],
    recheckedAt,
    approxImageRates(
      [['1K', 42_000]],
      '1K image-output token equivalent (1,120 tokens at $37.50 / 1M); input ($0.3125/1M) and thinking ($1.875/1M) tokens add cost.',
    ),
  ),
  'fal-undisclosed|google/gemini-omni-1.2-flash': tariff(
    'Output video: $0.0273 / second at 360p; $0.0819 at 720p; $0.1229 at 1080p; $0.2457 at 4K, plus $1.50 / 1M input tokens.',
    'https://fal.ai/models/google/gemini-omni-flash/v1.2/text-to-video',
    [
      'Managed quotes combine the output-second list rate with a conservative prompt and media input token bound across text-to-video, frame, reference, edit, and extend operations.',
    ],
    recheckedAt,
    approxVideoRates(
      [
        ['360p', 27_300],
        ['720p', 81_900],
        ['1080p', 122_900],
        ['4K', 245_700],
      ],
      'Output-second component before $1.50 / 1M prompt/media input tokens.',
    ),
  ),
  'fal-undisclosed|google/gemini-omni-1.1-flash': tariff(
    'Output video: $0.03 / second at 360p; $0.10 at 720p; $0.15 at 1080p; $0.30 at 4K.',
    'https://fal.ai/models/google/gemini-omni-flash/v1.1/text-to-video',
    [
      'Text-to-video and image-to-video have fixed output-second list estimates; reference-to-video and source-derived video editing use bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['360p', 30_000],
      ['720p', 100_000],
      ['1080p', 150_000],
      ['4K', 300_000],
    ]),
  ),
  'fal-undisclosed|bytedance/seedance-2.0': falSeedance,
  'fal-undisclosed|bytedance/seedance-2.0-fast': falSeedanceFast,
  'fal-undisclosed|bytedance/seedance-2.0-mini': falSeedanceMini,
  'fal-undisclosed|bytedance/seedance-2.6': falSeedance26,
  'fal-undisclosed|bytedance/seedance-2.5': falSeedance25,
  'fal-undisclosed|bytedance/seedance-2.5-flash': falSeedance25Flash,
  'fal-undisclosed|bytedance/seedance-1.0-pro': falSeedance1Pro,
  'fal-undisclosed|bytedance/seedance-1.0-pro-fast': falSeedance1ProFast,
  'fal-seedance-us-account-enabled|bytedance/seedance-2.0': regionalTariff(
    'US-hosted: $0.014 per 1,000 video tokens at 480p / 720p; $0.0154 at 1080p; $0.008 at 4K.',
    'https://fal.ai/models/bytedance/seedance-2.0/us/text-to-video',
    [
      'Dedicated US-inference endpoint requires approved US-company account onboarding; 1080p bills $0.0154 per 1,000 tokens (≈$0.7484/s) and 4K bills $0.008 per 1,000 tokens (≈$1.5552/s).',
      'Token count follows width × height × duration × 24 ÷ 1,024; exact charges depend on actual output dimensions and video-reference duration.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 140_600],
        ['720p', 302_400],
      ],
      'US-hosted worked example without video inputs; requires account-enabled US access.',
    ),
  ),
  'fal-undisclosed|minimax/h3-max': tariff(
    'Standard output video: $0.05 / second at 480p; $0.08 at 768p; $0.16 at 1080p.',
    'https://fal.ai/models/minimax/h3-max/text-to-video',
    [
      'Quotes conservatively use standard list rates without promotional discounts.',
      'Reference tokens beyond the included quota have additional charges; text-to-video without input media and with prompt expansion disabled uses the exact output-second tariff while media inputs, excess reference tokens, and prompt expansion use bounded managed reservations.',
      'Billing follows generated video seconds; output can run about 0.7 seconds longer than requested. Requested-duration estimates are not settled charges or guaranteed ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['768p', 80_000],
      ['1080p', 160_000],
    ]),
  ),
  'fal-undisclosed|minimax/h3-max/image-to-video': tariff(
    'Standard output video: $0.05 / second at 480p; $0.08 at 768p; $0.16 at 1080p.',
    'https://fal.ai/models/minimax/h3-max/image-to-video',
    [
      'Actual generated clip duration determines billing; image-to-video execution quotes use conservative bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['768p', 80_000],
      ['1080p', 160_000],
    ]),
  ),
  'fal-undisclosed|minimax/h3-max/reference-to-video': tariff(
    'Output video: $0.05 / second at 480p; $0.08 at 768p; $0.16 at 1080p (+$0.02 / 1,000 reference tokens above 4,096).',
    'https://fal.ai/models/minimax/h3-max/reference-to-video',
    [
      'Includes 4,096 reference tokens per request; additional reference tokens cost $0.02 per 1,000 tokens, prorated.',
      'If reference images are omitted, auto-generated reference images add roughly $0.02–$0.04 each.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['768p', 80_000],
        ['1080p', 160_000],
      ],
      'Output-video component before reference-token usage above 4,096 tokens.',
    ),
  ),
  'fal-undisclosed|fal/h3-max-turbo': tariff(
    'Standard output video: $0.025 / second at 480p; $0.04 at 768p; $0.08 at 1080p.',
    'https://fal.ai/models/minimax/h3-max-turbo/text-to-video',
    [
      'Quotes conservatively use standard rates without promotional discounts.',
      'Text-to-video without input media and with prompt expansion disabled uses the exact output-second tariff; reference/edit inputs and prompt expansion use bounded managed reservations.',
      'Billing follows generated video seconds; output can run about 0.7 seconds longer than requested. Requested-duration estimates are not settled charges or guaranteed ceilings.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 25_000],
      ['768p', 40_000],
      ['1080p', 80_000],
    ]),
  ),
  'fal-undisclosed|minimax/h3-max-turbo/image-to-video': tariff(
    'Standard output video: $0.025 / second at 480p; $0.04 at 768p; $0.08 at 1080p.',
    'https://fal.ai/models/minimax/h3-max-turbo/image-to-video',
    [
      'Billing follows generated video seconds; image-to-video execution quotes use conservative bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 25_000],
      ['768p', 40_000],
      ['1080p', 80_000],
    ]),
  ),
  'fal-undisclosed|minimax/h3-max-turbo/reference-to-video': tariff(
    'Output video: $0.05 / second at 480p; $0.08 at 768p; $0.16 at 1080p (+$0.02 / 1,000 reference tokens above 4,096).',
    'https://fal.ai/models/minimax/h3-max-turbo/reference-to-video',
    [
      'Includes 4,096 reference tokens per request; additional reference tokens cost $0.02 per 1,000 tokens.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['768p', 80_000],
        ['1080p', 160_000],
      ],
      'Output-video component before reference-token charges beyond 4,096 tokens.',
    ),
  ),
  'fal-undisclosed|minimax/h3': tariff(
    'Output video: $0.05 / second at 480p; $0.06 at 768p; $0.13 at 2K; $0.16 at 4K.',
    'https://fal.ai/models/minimax/h3/text-to-video',
    [
      'Text-to-video and image-to-video with prompt expansion disabled use output-second list estimates; reference-to-video includes up to 5 reference images, then adds $0.08 per additional reference image.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['768p', 60_000],
      ['2K', 130_000],
      ['4K', 160_000],
    ]),
  ),
  'fal-undisclosed|minimax/h3-image': tariff(
    'Per 1M tokens: $2.30 text input; $1.50 image input; $3.80 image output.',
    'https://fal.ai/models/minimax/h3-image/text-to-image',
    [
      'Prompt enhancement and actual delivered pixel dimensions determine token charges; no fixed per-image rate applies.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 21_790],
        ['2K', 23_330],
        ['4K', 68_790],
      ],
      'MiniMax’s published cost per image, prompt enhancement included; fal bills the same token rates. Reference images ($1.50/1M tokens) add cost.',
    ),
  ),
  'fal-undisclosed|minimax/h3-image-highspeed': tariff(
    'Per 1M tokens: $2.30 text input (including prompt enhancement); $3.00 image input; $7.60 image output.',
    'https://fal.ai/models/minimax/h3-image/highspeed/text-to-image',
    [
      'Prompt enhancement and actual delivered pixel dimensions determine token charges; no fixed per-image rate applies.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 35_290],
        ['2K', 36_220],
        ['4K', 130_010],
      ],
      'MiniMax’s published cost per image, prompt enhancement included; fal bills the same token rates. Reference images ($3.00/1M tokens) add cost.',
    ),
  ),
  'fal-undisclosed|kling/kling-4.5-preview': tariff(
    'Output video: $0.066 / second at 480p (Draft Mode); $0.246 / second at 1080p (direct or draft-to-video conversion).',
    'https://fal.ai/models/kling/v4.5-preview/text-to-video',
    [
      'Generating a 480p draft bills $0.066/s; converting that draft to 1080p via kling/v4.5-preview/draft-to-video within 14 days bills separately at $0.246/s.',
      'Native synchronized audio is always included at no separate add-on charge.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 66_000],
        ['1080p', 246_000],
      ],
      'Output-second rate for text-to-video and image-to-video; draft-to-video finalization bills $0.246/s at 1080p.',
    ),
  ),
  'fal-undisclosed|kling/kling-4.0': tariff(
    'Output video without video input: $0.157 / second at 720p; $0.235 at 1080p ($0.549 at 4K). With video input: $0.094 / $0.141 / $0.329 across active input and output seconds.',
    'https://fal.ai/models/kling/v4/text-to-video',
    [
      'Text-to-video and image-to-video use output-second list estimates; reference-to-video and video-edit use bounded managed reservations accounting for video-input duration billing.',
      'fal also documents 4K ($0.549/s without video input; $0.329/s with video input) and HDR add-ons (+$0.047/s at 1080p, +$0.078/s at 4K).',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['720p', 157_000],
        ['1080p', 235_000],
      ],
      'Output rate without video references; video-reference requests bill $0.094/$0.141 per second across input + output length.',
    ),
  ),
  'fal-undisclosed|kling/kling-4.0-flash': tariff(
    'Output video without video input: $0.094 / second at 720p. With video input: $0.063 / second billed on output duration plus max(input video duration, output duration).',
    'https://fal.ai/models/kling/v4/flash/text-to-video',
    [
      'Text-to-video and image-to-video use the $0.094 / second list estimate; reference-to-video and video-edit use bounded managed reservations accounting for video-input duration billing.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [['720p', 94_000]],
      'Output rate without video input; video-input requests bill $0.063/sec on output + max(input, output).',
    ),
  ),
  'fal-undisclosed|alibaba/wan-3.0': tariff(
    'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.',
    'https://fal.ai/models/alibaba/wan-3.0/text-to-video',
    [
      'Provider states pricing is subject to change. Reference-to-video uses bounded managed reservations accounting for input surcharges.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]),
  ),
  'fal-undisclosed|alibaba/wan-3.0-prime': tariff(
    'Output video: $0.068 / second at 480p; $0.14 at 720p; $0.28 at 1080p.',
    'https://fal.ai/models/alibaba/wan-3.0-prime/text-to-video',
    [
      'Provider states pricing is subject to change. Reference-to-video uses bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 68_000],
      ['720p', 140_000],
      ['1080p', 280_000],
    ]),
  ),
  'fal-undisclosed|alibaba/happy-wan': tariff(
    'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.',
    'https://fal.ai/models/alibaba/happy-wan/text-to-video',
    [
      'Audio, input frames, reference images, and reference audio incur no additional charge.',
      'Reference-to-video, video editing, and video extension also bill source and reference video duration at the output-resolution rate ($0.05 / $0.10 / $0.20 per second) using bounded managed reservations.',
      'Limited-time 50% promotional discount through December 14, 2026 00:00 UTC is excluded from list rates and managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]),
  ),
  'meta-undisclosed|meta/muse-video-2': tariff(
    'Output video: $0.08 / second at 720p (+$0.08 / second of input video on edits, continuations, or video references).',
    metaPricingUrl,
    [
      'Muse Video 2 (muse-video-2.0) bills $0.08 per generated output second at 720p (4–30s); native audio, reference images (up to 20), and reference audio clips (up to 5) are included at no extra cost.',
      'Requests sending input video (reference_videos or previous_video; each clip >= 4s, all input videos <= 30s total) are also billed $0.08 per second of input video processed.',
      'Meta Model API runs in Standard mode only (API content is not used for training); Muse Video 2 is excluded from Zero Data Retention (ZDR) and keeps finished videos for 30 days.',
    ],
    museVideoCheckedAt,
    outputRates('output-second', [['720p', 80_000]]),
  ),
  'fal-undisclosed|meta/muse-video-2': tariff(
    'Output video: $0.08 / second at 720p (+$0.08 / second of input video on video-to-video and continue-video).',
    'https://fal.ai/models/meta/muse-video-2/text-to-video',
    [
      'Text-to-video, image-to-video, and reference-to-video bill $0.08 per generated second at 720p (4–30s); native audio, reference images (up to 20), and reference audio clips (up to 5) incur no additional charge.',
      'Video-to-video (video-edit) and continue-video (video-extend) also bill $0.08 per second of input video processed (up to 30s total), reserved conservatively under managed billing and settled against fal billing events when configured.',
    ],
    museVideoCheckedAt,
    outputRates('output-second', [['720p', 80_000]]),
  ),
  'pika-undisclosed|meta/muse-video-2': tariff(
    'Output video: $0.088 / second at 720p (+$0.088 / second of input video on video-to-video and video-extension).',
    'https://dev.pika.art/models/meta/muse-video-2.0/text-to-video/pricing',
    [
      'Text-to-video, image-to-video, and reference-to-video bill $0.088 per generated second at 720p (4–30s); native audio, reference images (up to 20), and reference audio clips (up to 5) incur no additional charge.',
      'Video-to-video (video-edit) and video-extension (video-extend) also bill $0.088 per second of input video processed (up to 30s total), reserved conservatively under managed billing and settled against authoritative Pika billing.charge_micro_usd.',
    ],
    pricingAuditDate,
    outputRates('output-second', [['720p', 88_000]]),
  ),
  'fal-undisclosed|alibaba/happy-horse-1.1': tariff(
    'Output video: $0.14 / second at 720p; $0.18 at 1080p.',
    'https://fal.ai/models/alibaba/happy-horse/v1.1/text-to-video',
    [
      'Text-to-video and image-to-video use the $0.14/s (720p) and $0.18/s (1080p) list estimates; reference-to-video uses bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['720p', 140_000],
      ['1080p', 180_000],
    ]),
  ),
  'fal-undisclosed|fal/qwen-image-3': tariff(
    'Output image: $0.04 at 1K; $0.075 at 2K.',
    'https://fal.ai/models/alibaba/qwen-image-3/text-to-image',
    [
      'Text-to-image uses fixed output-tier list estimates; image-edit reference billing uses bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['1K', 40_000],
      ['2K', 75_000],
    ]),
  ),
  'fal-undisclosed|bfl/flux-3-image': tariff(
    'Per output image: $0.041 at 768sq; $0.048 at 1K; $0.07 at 1.5K; $0.10 at 2K; $0.607 at 4K.',
    'https://fal.ai/models/blackforestlabs/flux-3/text-to-image',
    [
      'Price depends only on the selected resolution tier; aspect ratio and the number of reference images (up to 10) do not change the price.',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['768sq', 41_000],
      ['1K', 48_000],
      ['1.5K', 70_000],
      ['2K', 100_000],
      ['4K', 607_000],
    ]),
  ),
  'fal-undisclosed|bfl/flux-3-klein': tariff(
    'Per output image: $0.008 at 768sq; $0.009 at 1K; $0.011 at 1.5K; $0.014 at 2K; $0.036 at 4K.',
    'https://fal.ai/models/blackforestlabs/flux-3/klein/text-to-image',
    [
      'Published fal per-tier list rates apply identically to text-to-image and image editing ($0.008 at 768×768, $0.009 at 1K, $0.011 at 1.5K, $0.014 at 2K, $0.036 at 4K).',
    ],
    pricingAuditDate,
    outputRates('image', [
      ['1K', 9_000],
      ['2K', 14_000],
      ['4K', 36_000],
    ]),
  ),
  'fal-undisclosed|bfl/flux-3-video': tariff(
    'Output video: $0.17 / second at 720p; $0.29 at 1080p; $0.32 at 1440p; $0.47 at 2160p.',
    'https://fal.ai/models/blackforestlabs/flux-3/text-to-video',
    [
      'Text-to-video and image-to-video with fixed numeric duration use regular output-second list rates; auto duration, video-edit ($0.03/s), and video-extend ($0.41/s at 720p, $0.53/s at 1080p) use bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['720p', 170_000],
      ['1080p', 290_000],
      ['1440p', 320_000],
      ['2160p', 470_000],
    ]),
  ),
  'fal-undisclosed|blackforestlabs/flux-3/edit-video': tariff(
    'Video editing output: $0.03 / second of generated video (720p).',
    'https://fal.ai/models/blackforestlabs/flux-3/edit-video',
    [
      'Source-derived video editing duration uses bounded managed reservations tightened when sourceVideo container duration is known.',
    ],
    pricingAuditDate,
    outputRates('output-second', [['', 30_000]]),
  ),
  'fal-undisclosed|blackforestlabs/flux-3/extend-video': tariff(
    'Video extension output: $0.41 / second at 720p; $0.53 at 1080p.',
    'https://fal.ai/models/blackforestlabs/flux-3/extend-video',
    [
      'Published fal FLUX 3 extend-video rates are $0.41/s at 720p and $0.53/s at 1080p; execution quotes use bounded managed reservations.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['720p', 410_000],
      ['1080p', 530_000],
    ]),
  ),
  'fal-undisclosed|fal/flux-3-max-video': tariff(
    'Output video: $0.17 / second at 720p; $0.29 at 1080p; $0.40 at 2K; $0.80 at 4K.',
    'https://fal.ai/models/blackforestlabs/flux-3-max/text-to-video',
    [
      'Published fal FLUX 3 Max Video list rates across 720p, 1080p, 2K, and 4K for text-to-video and image-to-video.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['720p', 170_000],
      ['1080p', 290_000],
      ['2K', 400_000],
      ['4K', 800_000],
    ]),
  ),
  'fal-undisclosed|xai/grok-imagine-video-1.5': tariff(
    'Output video: $0.08 / second at 480p; $0.14 at 720p; $0.25 at 1080p (+$0.01 / input or reference image).',
    'https://fal.ai/models/xai/grok-imagine-video/v1.5/text-to-video',
    [
      'Image-to-video and reference-to-video add $0.01 per input image (1–7 supported); reference audio is included at no extra cost. Reference-to-video supports 480p and 720p.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 80_000],
        ['720p', 140_000],
        ['1080p', 250_000],
      ],
      'Output-second rate; image/reference inputs add $0.01 per image.',
    ),
  ),
  'fal-undisclosed|xai/grok-imagine-video-1.5-lite': tariff(
    'Output video: $0.02 / second at 480p; $0.03 at 720p; $0.14 at 1080p (+$0.01 / input image).',
    'https://fal.ai/models/xai/grok-imagine-video/v1.5/lite/text-to-video',
    ['Image-to-video adds $0.01 per input image; 1080p uses upscaling.'],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 20_000],
        ['720p', 30_000],
        ['1080p', 140_000],
      ],
      'Output-second rate; image-to-video adds $0.01 per input image.',
    ),
  ),
  'fal-undisclosed|xai/grok-imagine-video': tariff(
    'Output video: $0.05 / second at 480p; $0.07 at 720p (+$0.01 / second of input video).',
    'https://fal.ai/models/xai/grok-imagine-video/edit-video',
    [
      'Video edit and video extension bill output duration by resolution plus $0.01 per second of source input video.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['720p', 70_000],
      ],
      'Output-video component; source input video adds $0.01 per second.',
    ),
  ),
  'fal-undisclosed|xai/grok-imagine-image-2.0': tariff(
    'Per output image: low 1K $0.04 / 2K $0.06; medium 1K $0.06 / 2K $0.08 (+$0.01 / input image on edit).',
    'https://fal.ai/models/xai/grok-imagine-image/v2.0/text-to-image',
    [
      'Single text-generated images at low/default quality (1K and 2K) have fixed output-tier estimates; 1.5K (accepted by the fal schema without a separate published fal tariff line), medium/auto quality, and image edits (+$0.01 per input image) use bounded managed reservations.',
    ],
    pricingAuditDate,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 40_000],
          ['2K', 60_000],
        ],
        'Low-quality output rate published by fal; medium quality is $0.06 (1K) / $0.08 (2K) and edits add $0.01 per input image.',
      )!,
      ...approxImageRates(
        [['1.5K', 50_000]],
        'Estimated xAI pass-through low-quality list rate: fal accepts 1.5K in its schema without publishing a separate 1.5K line; managed runs reserve the conservative 2K ceiling ($0.06) and settle against authoritative fal billing.',
        'low',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 60_000],
          ['2K', 80_000],
        ],
        'Medium-quality output rate published by fal; edits add $0.01 per input image.',
      )!,
      ...approxImageRates(
        [['1.5K', 70_000]],
        'Estimated xAI pass-through medium-quality list rate: fal accepts 1.5K in its schema without publishing a separate 1.5K line; managed runs reserve the conservative 2K ceiling ($0.08) and settle against authoritative fal billing.',
        'medium',
      )!,
    ],
  ),

  // Pika aggregator routes
  'pika-undisclosed|pika/h3-flex': tariff(
    'Output video: $0.01 / second at 480p; $0.02 at 768p; $0.035 at 1080p; $0.04 at 2K; $0.08 at 4K.',
    'https://dev.pika.art/models/pika/pika-h3-flex/text-to-video/pricing',
    [
      'Applies to text-to-video and image-to-video with prompt rewriting ($0.02/request) and audio stems ($0.001/sec) disabled.',
      'Resolutions above 768p use upscaling.',
    ],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 10_000],
      ['768p', 20_000],
      ['1080p', 35_000],
      ['2K', 40_000],
      ['4K', 80_000],
    ]),
  ),
  'pika-undisclosed|pika/pika-h3-flex/reference-to-video': tariff(
    'Output video: $0.03 / second at 480p; $0.06 at 768p; $0.075 at 1080p; $0.08 at 2K; $0.10 at 4K.',
    'https://dev.pika.art/models/pika/pika-h3-flex/reference-to-video/pricing',
    [
      'Image-reference generation output rates with rewriting and audio stems disabled; video inputs add matching per-second video-input charges.',
    ],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 30_000],
      ['768p', 60_000],
      ['1080p', 75_000],
      ['2K', 80_000],
      ['4K', 100_000],
    ]),
  ),
  'pika-undisclosed|bytedance/seedance-2.6': tariff(
    'Per 1M video output tokens: $11.30 at 720p; $12.40 at 1080p; $5.00 at 4K (with video input: $6.80 / $7.40 / $3.10).',
    'https://dev.pika.art/models/bytedance/seedance-2.6/text-to-video',
    [
      'Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024); reference-to-video, video-edit, and video-extend with video input use the reduced per-token rate across combined video tokens (480p and Draft mode are not supported).',
      'Managed billing settles against authoritative Pika billing.charge_micro_usd (using an internal conservative token hold ceiling for wallet protection).',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['720p', 244_080],
        ['1080p', 602_640],
        ['4K', 972_000],
      ],
      '16:9 24fps token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedance-2.5': tariff(
    'Per 1M video output tokens: $10.70 at 480p/720p; $11.70 at 1080p ($4.70 at 4K; with video input: $6.40 / $7.00 / $2.90).',
    'https://dev.pika.art/models/bytedance/seedance-2.5/text-to-video',
    [
      'Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024); reference-to-video, video-edit, and video-extend with video input use the reduced per-token rate across combined video tokens.',
      'Managed billing settles against authoritative Pika billing.charge_micro_usd (using an internal conservative token hold ceiling for wallet protection).',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 102_720],
        ['720p', 231_120],
        ['1080p', 568_620],
      ],
      '16:9 24fps token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedance-2.5-flash': tariff(
    'Per 1M video output tokens: $7.00 at 480p and 720p ($4.30 with video input).',
    'https://dev.pika.art/models/bytedance/seedance-2.5-flash/text-to-video',
    [
      'Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024); reference-to-video, video-edit, and video-extend with video input bill $4.30 per 1M combined video tokens.',
      'Managed billing settles against authoritative Pika billing.charge_micro_usd (using an internal conservative token hold ceiling for wallet protection).',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 70_000],
        ['720p', 150_000],
      ],
      '16:9 24fps token-formula worked example without video input at $7.00 / 1M tokens (aligned with BytePlus ModelArk’s $0.07 / $0.15 per-second examples). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedance-2.0': tariff(
    'Per 1M video output tokens: $7.00 at 480p/720p; $7.70 at 1080p; $4.00 at 4K (with video input: $4.30 / $4.70 / $2.40).',
    'https://dev.pika.art/models/bytedance/seedance-2.0/text-to-video',
    [
      'Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024); reference-to-video with video input uses the reduced per-token rate across combined video tokens.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 70_300],
        ['720p', 151_200],
        ['1080p', 374_200],
        ['4K', 777_600],
      ],
      '16:9 token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedance-2.0-fast': tariff(
    'Per 1M video output tokens: $5.60 at 480p and 720p ($3.30 with video input).',
    'https://dev.pika.art/models/bytedance/seedance-2.0-fast/text-to-video',
    ['Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024).'],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 56_200],
        ['720p', 121_000],
      ],
      '16:9 token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedance-2.0-mini': tariff(
    'Per 1M video output tokens: $3.50 at 480p and 720p ($2.10 with video input).',
    'https://dev.pika.art/models/bytedance/seedance-2.0-mini/text-to-video',
    ['Billed from actual video output token consumption (width × height × 24 × duration ÷ 1,024).'],
    pricingAuditDate,
    approxVideoRates(
      [
        ['480p', 35_200],
        ['720p', 75_600],
      ],
      '16:9 token-formula equivalent without video input (width × height × 24 ÷ 1,024). Actual billing follows generated video tokens.',
    ),
  ),
  'pika-undisclosed|bytedance/seedream-5.0-pro': tariff(
    '$0.03825 / output image at 1K and 1.5K; $0.0765 at 2K (+$0.00255 / input image on edit).',
    'https://dev.pika.art/models/bytedance/seedream-5.0-pro/text-to-image',
    [
      'Image-to-image editing adds $0.00255 per input image; layer decomposition is a separate endpoint ($0.019125 / $0.03825).',
    ],
    recheckedAt,
    outputRates(
      'image',
      [
        ['1K', 38_250],
        ['1.5K', 38_250],
        ['2K', 76_500],
      ],
      'Output-image rate; image editing adds $0.00255 per input image.',
    ),
  ),
  'pika-undisclosed|alibaba/wan-3.0': tariff(
    'Output video: $0.0325 / second at 480p; $0.065 at 720p; $0.13 at 1080p.',
    'https://dev.pika.art/models/alibaba/wan3.0-video/text-to-video',
    [
      'Omni reference-to-video adds matching per-second video-input charges ($0.0325 / $0.065 / $0.13 per input second).',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 32_500],
        ['720p', 65_000],
        ['1080p', 130_000],
      ],
      'Output-second rate; omni reference-to-video adds matching per-second video-input billing.',
    ),
  ),
  'pika-undisclosed|alibaba/wan-3.0-prime': tariff(
    'Output video: $0.051 / second at 480p; $0.105 at 720p; $0.21 at 1080p.',
    'https://dev.pika.art/models/alibaba/wan3.0-video-prime/text-to-video',
    [
      'Omni reference-to-video adds matching per-second video-input charges ($0.051 / $0.105 / $0.21 per input second).',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 51_000],
        ['720p', 105_000],
        ['1080p', 210_000],
      ],
      'Output-second rate; omni reference-to-video adds matching per-second video-input billing.',
    ),
  ),
  'pika-undisclosed|alibaba/happy-wan': tariff(
    'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.',
    'https://dev.pika.art/models/alibaba/happywan/text-to-video',
    [
      'Reference-to-video, video-to-video editing, and video extension add matching per-second video-input charges ($0.05 / $0.10 / $0.20 per input second); only successful generations are charged.',
    ],
    happyWanCheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['720p', 100_000],
        ['1080p', 200_000],
      ],
      'Output-second rate; video-input operations add matching per-second input-video billing.',
    ),
  ),
  'pika-undisclosed|alibaba/happy-wan-prime': tariff(
    'Output video: $0.068 / second at 480p; $0.14 at 720p; $0.28 at 1080p.',
    'https://dev.pika.art/models/alibaba/happywan-prime/text-to-video',
    [
      'Reference-to-video, video-to-video editing, and video extension add per-second video-input charges ($0.0408 / $0.084 / $0.168 per input second); only successful generations are charged.',
    ],
    happyWanCheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 68_000],
        ['720p', 140_000],
        ['1080p', 280_000],
      ],
      'Output-second rate; video-input operations add $0.0408 / $0.084 / $0.168 per input video second.',
    ),
  ),
  'pika-undisclosed|kling/kling-4.5-preview': tariff(
    'Output video: $0.066 / second at 480p (Draft Mode); $0.246 / second at 1080p (direct or draft-to-video conversion).',
    'https://dev.pika.art/models/kling/kling-4.5-preview/text-to-video',
    [
      'Generating a 480p draft bills $0.066/s; finalizing that draft to 1080p via kling/kling-4.5-preview/draft-to-video within 14 days bills separately at $0.246/s.',
      'Billed on the output duration reported by Kling; native synchronized audio is included.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 66_000],
        ['1080p', 246_000],
      ],
      'Output-second rate for text-to-video and image-to-video; draft-to-video finalization bills $0.246/s at 1080p.',
    ),
  ),
  'pika-undisclosed|kling/kling-4.0': tariff(
    'Without video input: $0.1256 / second at 720p; $0.188 at 1080p (omni video input: $0.0752 / $0.1128).',
    'https://dev.pika.art/models/kling/kling-4.0/text-to-video',
    [
      'Omni-video requests with video input charge $0.0752/$0.1128 per second across input and output billing rules.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['720p', 125_600],
        ['1080p', 188_000],
      ],
      'Output rate without video input; omni-video with video input bills $0.0752/$0.1128 per second.',
    ),
  ),
  'pika-undisclosed|minimax/h3': tariff(
    'Output video: $0.08 / second at 768p; $0.13 at 2K.',
    'https://dev.pika.art/models/minimax/h3/text-to-video',
    [
      'Reference-to-video adds matching per-second video-input charges plus $0.04 per input image beyond 5 included images.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['768p', 80_000],
        ['2K', 130_000],
      ],
      'Output-second rate; reference-to-video adds video-input duration and >5 image charges.',
    ),
  ),
  'pika-undisclosed|google/gemini-omni-1.1-flash': tariff(
    'Per 1M tokens: $1.50 input; $9 text output; $12.00 video output.',
    'https://dev.pika.art/models/google/gemini-omni-1.1-flash/text-to-video',
    ['Token-based billing across prompt input, text/thinking output and generated video tokens.'],
    pricingAuditDate,
    approxVideoRates(
      [
        ['360p', 23_200],
        ['720p', 69_500],
        ['1080p', 104_300],
        ['4K', 208_500],
      ],
      'Video-output token equivalent at $12.00 / 1M tokens (1,931 / 5,792 / 8,688 / 17,376 tokens/sec); input ($1.50/1M) and text/thinking ($9/1M) tokens add cost.',
    ),
  ),
  'pika-undisclosed|google/nano-banana-3': tariff(
    'Per 1M tokens: $1.50 input; $7.50 text/thinking output; $30.00 image output.',
    'https://dev.pika.art/models/google/gemini-nano-banana-3/text-to-image',
    [
      'Token-based billing settled via Pika billing.charge_micro_usd; managed quotes reserve a conservative max-token bound for both text-to-image and image editing.',
    ],
    nanoBanana3CheckedAt,
    approxImageRates(
      [
        ['1K', 33_600],
        ['2K', 50_400],
        ['4K', 113_400],
        ['8K', 340_200],
      ],
      'Image-output token equivalent at $30/1M tokens (1,120 / 1,680 / 3,780 / 11,340 tokens); prompt input ($1.50/1M) and text/thinking ($7.50/1M) tokens add cost.',
    ),
  ),
  'pika-undisclosed|google/nano-banana-2.1': tariff(
    'Per 1M tokens: $1.50 input; $7.50 text output; $30 image output.',
    'https://dev.pika.art/models/google/gemini-nano-banana-2.1/text-to-image',
    ['Token-based billing depends on prompt, thinking and output resolution token usage.'],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 33_600],
        ['2K', 50_400],
        ['4K', 113_000],
      ],
      'Image-output token equivalent at $30 / 1M tokens; prompt input ($1.50/1M) and text/thinking ($7.50/1M) tokens add cost.',
    ),
  ),
  'pika-undisclosed|openai/gpt-image-2.5-flare/text-to-image': pikaGpt25('flare', 'text-to-image'),
  'pika-undisclosed|openai/gpt-image-2.5-flare/image-to-image': pikaGpt25(
    'flare',
    'image-to-image',
  ),
  'pika-undisclosed|openai/gpt-image-2.5-sunburst/text-to-image': pikaGpt25(
    'sunburst',
    'text-to-image',
  ),
  'pika-undisclosed|openai/gpt-image-2.5-sunburst/image-to-image': pikaGpt25(
    'sunburst',
    'image-to-image',
  ),
  'pika-undisclosed|openai/gpt-image-2/text-to-image': tariff(
    'Per 1M tokens: $3.75 text input; $22.50 image output.',
    'https://dev.pika.art/models/openai/gpt-image-2/text-to-image',
    [
      'Token consumption varies with output dimensions, quality (low/medium/high) and prompt length.',
    ],
    recheckedAt,
    gptImageFamilyApproxRates('gpt-image-2', 22.5, {
      low: 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160) at $22.50 / 1M output tokens; prompt tokens ($3.75/1M) add cost.',
      medium:
        'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $22.50 / 1M output tokens; low is ≈$0.0044 / $0.0089 / $0.0083, high is ≈$0.158 / $0.3211 / $0.3002 and prompt tokens ($3.75/1M) add cost.',
      high: 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $22.50 / 1M output tokens; prompt tokens ($3.75/1M) add cost.',
    }),
  ),
  'pika-undisclosed|openai/gpt-image-2/image-to-image': tariff(
    'Per 1M tokens: $5.00 text input; $8.00 image input; $30.00 image output.',
    'https://dev.pika.art/models/openai/gpt-image-2/image-to-image',
    ['Image editing on Pika uses higher per-token input/output tiers than text-to-image.'],
    recheckedAt,
    gptImageFamilyApproxRates('gpt-image-2', 30, {
      low: 'Low-quality canonical image-output token equivalent (196 / 397 / 371 tokens at 1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; prompt ($5/1M) and input-image ($8/1M) tokens add cost.',
      medium:
        'Medium-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; low is ≈$0.0059 / $0.0119 / $0.0111 and prompt ($5/1M) and input-image ($8/1M) tokens add cost.',
      high: 'High-quality canonical image-output token equivalent (1024×1024, 2048×2048, 3840×2160) at $30 / 1M output tokens; prompt ($5/1M) and input-image ($8/1M) tokens add cost.',
    }),
  ),
  'pika-undisclosed|xai/grok-imagine-image-2.0': tariff(
    'Per output image: low 1K $0.042 / 2K $0.063; medium 1K $0.063 / 2K $0.084 (+$0.0105 / input image on edit).',
    'https://dev.pika.art/models/x-ai/grok-imagine-image-2.0/text-to-image',
    [
      'Quality tier (low/medium/auto) and input-image count (+$0.0105 each on edit) determine cost.',
    ],
    recheckedAt,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 42_000],
          ['2K', 63_000],
        ],
        'Low-quality output rate; medium quality is $0.063/$0.084 and edits add $0.0105 per input image.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 63_000],
          ['2K', 84_000],
        ],
        'Medium-quality output rate; edits add $0.0105 per input image.',
      )!,
    ],
  ),
  'pika-undisclosed|xai/grok-imagine-video-1.5': tariff(
    'Output video: $0.084 / second at 480p; $0.147 at 720p (+$0.0105 / input image).',
    'https://dev.pika.art/models/x-ai/grok-imagine-video-1.5/image-to-video',
    ['Image-to-video adds $0.0105 per input image in addition to output-second billing.'],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 84_000],
        ['720p', 147_000],
      ],
      'Output-second component; each input image adds $0.0105.',
    ),
  ),
  'pika-undisclosed|xai/grok-imagine-video': tariff(
    'Video editing output: $0.084 / second at 480p and 720p.',
    'https://dev.pika.art/models/x-ai/grok-imagine-video/video-to-video',
    ['Applies to Pika’s Grok Imagine video-to-video editing endpoint.'],
    recheckedAt,
    outputRates('output-second', [['', 84_000]]),
  ),

  // Replicate aggregator routes
  'replicate-undisclosed|bytedance/seedream-5.0-pro': tariff(
    '$0.045 / output image at 1K; $0.09 at 2K.',
    'https://replicate.com/bytedance/seedream-5-pro#pricing',
    ['Standard image-generation output pricing; layer decomposition is a separate operation.'],
    checkedAt,
    outputRates('image', [
      ['1K', 45_000],
      ['2K', 90_000],
    ]),
  ),
  'replicate-undisclosed|bytedance/seedance-2.5': tariff(
    'Without input video: $0.1028 / output second at 480p; $0.2312 at 720p ($1.10 at 4K).',
    'https://replicate.com/bytedance/seedance-2.5',
    [
      'The source has a separate video-input category: $0.4304 / output second at 480p, $0.9676 at 720p, and $4.60 at 4K.',
      'Do not use the page’s generic hardware price or cached median as this conditional output tariff.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 102_800],
      ['720p', 231_200],
    ]),
  ),
  'replicate-undisclosed|bytedance/seedance-2.0': tariff(
    'Without input video: $0.08 / second at 480p; $0.18 at 720p; $0.45 at 1080p; $1.00 at 4K.',
    'https://replicate.com/bytedance/seedance-2.0',
    [
      'With video input (reference_videos), output-second rates are $0.10 at 480p, $0.22 at 720p, $0.55 at 1080p and $1.25 at 4K.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 80_000],
        ['720p', 180_000],
        ['1080p', 450_000],
        ['4K', 1_000_000],
      ],
      'Non-video-input rate; with reference video input: $0.10 / $0.22 / $0.55 / $1.25 per second.',
    ),
  ),
  'replicate-undisclosed|bytedance/seedance-2.0-fast': tariff(
    'Without input video: $0.07 / second at 480p; $0.15 at 720p (with video input: $0.08 / $0.17).',
    'https://replicate.com/bytedance/seedance-2.0-fast',
    ['With reference video input, output-second rates are $0.08 at 480p and $0.17 at 720p.'],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 70_000],
        ['720p', 150_000],
      ],
      'Non-video-input rate; with reference video input: $0.08 / $0.17 per second.',
    ),
  ),
  'replicate-undisclosed|bytedance/seedance-2.0-mini': tariff(
    'Without input video: $0.04 / second at 480p; $0.09 at 720p (with video input: $0.05 / $0.11).',
    'https://replicate.com/bytedance/seedance-2.0-mini',
    ['With reference video input, output-second rates are $0.05 at 480p and $0.11 at 720p.'],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 40_000],
        ['720p', 90_000],
      ],
      'Non-video-input rate; with reference video input: $0.05 / $0.11 per second.',
    ),
  ),
  'replicate-undisclosed|kling/kling-4.5-preview': tariff(
    'Output video: $0.049 / second at 480p; $0.197 / second at 1080p.',
    'https://replicate.com/kwaivgi/kling-v4.5-preview',
    [
      'Billed per second of output video across 3–45s with always-on native synchronized audio.',
      'Replicate supports direct 480p preview runs without stateful draft-to-video finalization.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 49_000],
      ['1080p', 197_000],
    ]),
  ),
  'replicate-undisclosed|kling/kling-4.0': tariff(
    'Without video input: $0.157 / second at 720p; $0.235 at 1080p (with video input: $0.094 / $0.141).',
    'https://replicate.com/kwaivgi/kling-v4.0',
    [
      'With video input (base_video or reference_videos), billed seconds equal output duration plus max(input duration, output duration) at $0.094/$0.141 per second.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['720p', 157_000],
        ['1080p', 235_000],
      ],
      'Text/image/reference-image rate; video input bills $0.094/$0.141 per second on output + max(input, output).',
    ),
  ),
  'replicate-undisclosed|alibaba/wan-3.0': tariff(
    'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.',
    'https://replicate.com/alibaba/wan-3',
    ['Supports text-to-video and starting-image generation from 2 through 30 seconds.'],
    pricingAuditDate,
    outputRates('output-second', [
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]),
  ),
  'replicate-undisclosed|alibaba/wan-3.0-prime': tariff(
    'Output video: $0.068 / second at 480p; $0.14 at 720p; $0.28 at 1080p.',
    'https://replicate.com/alibaba/wan-3-prime',
    ['Supports text-to-video and starting-image generation from 2 through 30 seconds.'],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 68_000],
      ['720p', 140_000],
      ['1080p', 280_000],
    ]),
  ),
  'replicate-undisclosed|alibaba/qwen-image-3.0-pro': tariff(
    '$0.04 / output image at native 1K.',
    'https://replicate.com/alibaba/qwen-image-3-pro',
    [
      'Flat per-output-image billing tier on Replicate’s official Qwen Image 3.0 Pro deployment (native 1K output only; route via Alibaba Model Studio for 2K).',
    ],
    recheckedAt,
    outputRates('image', [['1K', 40_000]]),
  ),
  'replicate-undisclosed|minimax/h3': tariff(
    'Output video: $0.08 / second at 768p; $0.13 at 2K (+reference video at output rate).',
    'https://replicate.com/minimax/h3',
    [
      'Reference video inputs are billed per second at the same rate as the selected output resolution.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['768p', 80_000],
        ['2K', 130_000],
      ],
      'Output-second rate; reference video input adds the same per-second rate.',
    ),
  ),
  'replicate-undisclosed|minimax/h3-highspeed': tariff(
    'Output video: $0.03 / second at 768p (+reference video at output rate).',
    'https://replicate.com/minimax/h3-highspeed',
    [
      'Replicate serves MiniMax H3 Highspeed at 768P; reference video input bills at the same per-second rate.',
      'Half of the list price through December 31, 2026 (UTC). Then $0.06 / second at 768p.',
    ],
    recheckedAt,
    outputRates('output-second', [['768p', 30_000]]),
  ),
  'replicate-undisclosed|minimax/h3-lite': tariff(
    'Output video: $0.0125 / second at 480p; $0.02 at 768p (+reference video at output rate).',
    'https://replicate.com/minimax/h3-lite',
    [
      'Reference video inputs are billed per second at the same rate as the selected output resolution.',
      'Half of the list price through December 31, 2026 (UTC). Then $0.025 / second at 480p; $0.04 at 768p.',
    ],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 12_500],
      ['768p', 20_000],
    ]),
  ),
  'replicate-undisclosed|google/gemini-omni-1.1-flash': tariff(
    'Output video: $0.05 / second at 360p; $0.15 at 720p; $0.23 at 1080p; $0.45 at 4K.',
    'https://replicate.com/google/gemini-omni-1.1',
    ['Billed per second of output video by target resolution on Replicate.'],
    recheckedAt,
    outputRates('output-second', [
      ['360p', 50_000],
      ['720p', 150_000],
      ['1080p', 230_000],
      ['4K', 450_000],
    ]),
  ),
  'replicate-undisclosed|google/nano-banana-3': tariff(
    '$0.0336 / output image at 1K; $0.0504 at 2K; $0.1134 at 4K; $0.3402 at 8K.',
    'https://replicate.com/google/nano-banana-3',
    ['Billed per output image by target resolution on Replicate.'],
    nanoBanana3CheckedAt,
    outputRates('image', [
      ['1K', 33_600],
      ['2K', 50_400],
      ['4K', 113_400],
      ['8K', 340_200],
    ]),
  ),
  'replicate-undisclosed|google/nano-banana-2.1': tariff(
    '$0.0336 / output image at 1K; $0.0504 at 2K; $0.1134 at 4K.',
    'https://replicate.com/google/nano-banana-2.1',
    ['Billed per output image by target resolution on Replicate.'],
    recheckedAt,
    outputRates('image', [
      ['1K', 33_600],
      ['2K', 50_400],
      ['4K', 113_400],
    ]),
  ),
  'replicate-undisclosed|openai/gpt-image-2': tariff(
    'Per output image by quality: low $0.012; medium $0.047; high/auto $0.128.',
    'https://replicate.com/openai/gpt-image-2',
    [
      'Priced per output image by quality tier rather than resolution; default quality is auto ($0.128).',
    ],
    recheckedAt,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 12_000],
          ['2K', 12_000],
          ['4K', 12_000],
        ],
        'Low-quality output rate ($0.012/image across 1K–4K); medium is $0.047 and high/auto is $0.128.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 47_000],
          ['2K', 47_000],
          ['4K', 47_000],
        ],
        'Medium-quality output rate ($0.047/image across 1K–4K); Replicate auto/high is $0.128 and low is $0.012.',
      )!,
      ...qualityImageRates(
        'high',
        [
          ['1K', 128_000],
          ['2K', 128_000],
          ['4K', 128_000],
        ],
        'High-quality output rate ($0.128/image across 1K–4K); medium is $0.047 and low is $0.012.',
      )!,
      ...qualityImageRates(
        'auto',
        [
          ['1K', 128_000],
          ['2K', 128_000],
          ['4K', 128_000],
        ],
        'Auto-quality output rate ($0.128/image across 1K–4K); medium is $0.047 and low is $0.012.',
      )!,
    ],
  ),
  'replicate-undisclosed|openai/gpt-image-2.5-flare': tariff(
    'Per output image by quality: low $0.012; medium $0.047; high $0.128; xhigh/auto $0.25; max $0.50.',
    'https://replicate.com/openai/gpt-image-2.5-flare',
    [
      'Priced per output image by quality tier rather than resolution; default quality is auto ($0.25).',
    ],
    recheckedAt,
    (
      [
        ['low', 12_000, 'Low-quality output rate ($0.012/image across 1K–4K).'],
        [
          'medium',
          47_000,
          'Medium-quality output rate ($0.047/image across 1K–4K); Replicate auto/xhigh default is $0.25.',
        ],
        ['high', 128_000, 'High-quality output rate ($0.128/image across 1K–4K).'],
        ['xhigh', 250_000, 'Extra-high quality output rate ($0.25/image across 1K–4K).'],
        ['auto', 250_000, 'Auto-quality output rate ($0.25/image across 1K–4K).'],
        ['max', 500_000, 'Max-quality output rate ($0.50/image across 1K–4K).'],
      ] as const
    ).flatMap(([quality, usdMicros, note]) =>
      qualityImageRates(
        quality,
        [
          ['1K', usdMicros],
          ['2K', usdMicros],
          ['4K', usdMicros],
        ],
        note,
      )!,
    ),
  ),
  'replicate-undisclosed|openai/gpt-image-2.5-sunburst': tariff(
    'Per output image by quality: low $0.012; medium $0.047; high $0.128; xhigh/auto $0.25; max $0.50.',
    'https://replicate.com/openai/gpt-image-2.5-sunburst',
    [
      'Priced per output image by quality tier rather than resolution; default quality is auto ($0.25).',
    ],
    recheckedAt,
    (
      [
        ['low', 12_000, 'Low-quality output rate ($0.012/image across 1K–4K).'],
        [
          'medium',
          47_000,
          'Medium-quality output rate ($0.047/image across 1K–4K); Replicate auto/xhigh default is $0.25.',
        ],
        ['high', 128_000, 'High-quality output rate ($0.128/image across 1K–4K).'],
        ['xhigh', 250_000, 'Extra-high quality output rate ($0.25/image across 1K–4K).'],
        ['auto', 250_000, 'Auto-quality output rate ($0.25/image across 1K–4K).'],
        ['max', 500_000, 'Max-quality output rate ($0.50/image across 1K–4K).'],
      ] as const
    ).flatMap(([quality, usdMicros, note]) =>
      qualityImageRates(
        quality,
        [
          ['1K', usdMicros],
          ['2K', usdMicros],
          ['4K', usdMicros],
        ],
        note,
      )!,
    ),
  ),
  'replicate-undisclosed|xai/grok-imagine-image-2.0': tariff(
    'Per output image: low 1K $0.04 / 2K $0.06; medium (default) 1K $0.06 / 2K $0.08 (+$0.01 / input MP).',
    'https://replicate.com/xai/grok-imagine-image-2',
    [
      'Replicate defaults to medium quality ($0.06 at 1K, $0.08 at 2K) and adds $0.01 per input image megapixel when editing.',
    ],
    recheckedAt,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 40_000],
          ['2K', 60_000],
        ],
        'Low-quality output rate; Replicate default is medium ($0.06/$0.08) and edits add $0.01 per input MP.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 60_000],
          ['2K', 80_000],
        ],
        'Default medium-quality output rate; low quality is $0.04/$0.06 and edits add $0.01 per input MP.',
      )!,
    ],
  ),
  'replicate-undisclosed|xai/grok-imagine-video-1.5': tariff(
    'Image-to-video output: $0.08 / second at 480p and 720p.',
    'https://replicate.com/xai/grok-imagine-video-1.5',
    [
      'Replicate’s Grok Imagine Video 1.5 deployment requires a starting image and bills $0.08 per output second.',
    ],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 80_000],
      ['720p', 80_000],
    ]),
  ),
  'replicate-undisclosed|xai/grok-imagine-video': tariff(
    'Video edit output: $0.05 / second ($0.07 / second for 720p generation).',
    'https://replicate.com/xai/grok-imagine-video',
    [
      'Replicate’s billing tier charges $0.05 / output second for video edits and 480p, or $0.07 at 720p generation.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [['', 50_000]],
      'Video-edit output rate ($0.05/sec); non-edit 720p generation is $0.07/sec.',
    ),
  ),
  'replicate-undisclosed|xai/grok-imagine-video-extension': tariff(
    'Video extension output: $0.05 / second at 480p and 720p.',
    'https://replicate.com/xai/grok-imagine-video-extension',
    ['Billed per second of stitched output video (source clip plus 2–10s extension).'],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['720p', 50_000],
      ],
      'Billed on total stitched output video duration (source video plus extension).',
    ),
  ),

  // Runway aggregator routes ($0.01 per credit)
  'runway-undisclosed|bytedance/seedance-2.6': tariff(
    'Output video: $0.32 / second at 720p; $0.72 at 1080p; $1.17 at 4K ($1.28 minimum).',
    runwayPricing,
    [
      'Runway credits equal $0.01 USD (32 / 72 / 117 credits per second at 720p / 1080p / 4K; 128-credit minimum per generation; no draft mode).',
      'Input or reference videos add $0.16 / $0.36 / $0.61 per input second by target resolution (combined video capped at 30 seconds); reference images and audio are free. Video-edit and video-extend derive 720p or 1080p from the source video without 4K.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['720p', 320_000],
        ['1080p', 720_000],
        ['4K', 1_170_000],
      ],
      '32 / 72 / 117 Runway credits ($0.01/credit) per output second, subject to a 128-credit ($1.28) minimum and input-video charges.',
    ),
  ),
  'runway-undisclosed|bytedance/seedance-2.5': tariff(
    'Output video: $0.20 / second at 480p; $0.30 at 720p; $0.68 at 1080p ($1.10 at 4K; $0.80 minimum).',
    runwayPricing,
    [
      'Runway credits equal $0.01 USD (20 / 30 / 68 / 110 credits per second; 80-credit minimum per task).',
      'Input or reference videos add $0.10 / $0.15 / $0.34 / $0.57 per input second by target resolution (combined video capped at 30 seconds); reference images and audio are free.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 200_000],
        ['720p', 300_000],
        ['1080p', 680_000],
      ],
      '20 / 30 / 68 Runway credits ($0.01/credit) per output second, subject to an 80-credit ($0.80) minimum and input-video charges.',
    ),
  ),
  'runway-undisclosed|bytedance/seedance-2.5-flash': tariff(
    'Output video: $0.13 / second at 480p; $0.20 at 720p ($0.52 minimum).',
    runwayPricing,
    [
      'Runway credits equal $0.01 USD (13 / 20 credits per second; 52-credit minimum per generation).',
      'Input or reference videos add $0.07 / $0.10 per input second at 480p / 720p (combined video capped at 30 seconds); reference images and audio are free.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 130_000],
        ['720p', 200_000],
      ],
      '13 / 20 Runway credits ($0.01/credit) per output second, subject to a 52-credit ($0.52) minimum and input-video charges.',
    ),
  ),
  'runway-undisclosed|bytedance/seedance-2.0': tariff(
    'Output video: $0.14 / second at 480p; $0.30 at 720p; $0.40 at 1080p; $1.50 at 4K ($0.56 minimum).',
    runwayPricing,
    [
      '14 / 30 / 40 / 150 Runway credits ($0.01/credit) per output second, with a 56-credit ($0.56) minimum.',
      'Reference videos add $0.09 / $0.18 / $0.25 / $0.90 per input second by target resolution.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 140_000],
        ['720p', 300_000],
        ['1080p', 400_000],
        ['4K', 1_500_000],
      ],
      'Output-second credit equivalent ($0.01/credit); 56-credit ($0.56) task minimum.',
    ),
  ),
  'runway-undisclosed|bytedance/seedance-2.0-fast': tariff(
    'Output video: $0.11 / second at 480p; $0.24 at 720p ($0.44 minimum).',
    runwayPricing,
    [
      '11 / 24 Runway credits ($0.01/credit) per output second, with a 44-credit ($0.44) minimum.',
      'Reference videos add $0.07 / $0.14 per input second at 480p / 720p.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 110_000],
        ['720p', 240_000],
      ],
      'Output-second credit equivalent ($0.01/credit); 44-credit ($0.44) task minimum.',
    ),
  ),
  'runway-undisclosed|bytedance/seedance-2.0-mini': tariff(
    'Output video: $0.07 / second at 480p; $0.15 at 720p ($0.28 minimum).',
    runwayPricing,
    [
      '7 / 15 Runway credits ($0.01/credit) per output second, with a 28-credit ($0.28) minimum.',
      'Reference videos add $0.04 / $0.09 per input second at 480p / 720p.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 70_000],
        ['720p', 150_000],
      ],
      'Output-second credit equivalent ($0.01/credit); 28-credit ($0.28) task minimum.',
    ),
  ),
  'runway-undisclosed|kling/kling-4.5-preview': tariff(
    'Output video: 6.6 credits ($0.066) / second at 480p (draft previews, 20-credit minimum at 3s); 24.6 credits ($0.246) / second at 1080p (direct or draft enhancement, 74-credit minimum at 3s), rounded up to the next whole credit.',
    runwayPricing,
    [
      '1 Runway credit = $0.01 USD. Totals are rounded up to the next whole credit (ceil(6.6 × d) credits at 480p, ceil(24.6 × d) credits at 1080p).',
      'Draft enhancement to 1080p within 14 days via draftTaskId is billed separately at 24.6 credits/s (rounded up to whole credits); native audio is always included.',
    ],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 66_000],
        ['1080p', 246_000],
      ],
      'Per-second Runway credit equivalent ($0.01/credit); whole-credit rounding (20-credit / 74-credit minimums at 3s) is applied in managed quotes.',
    ),
  ),
  'runway-undisclosed|kling/kling-4.0': tariff(
    'Output video without video input: $0.157 / second at 720p; $0.235 at 1080p (with video input: $0.094 / $0.141).',
    runwayPricing,
    [
      '15.7 / 23.5 Runway credits ($0.01/credit) per second without video input, or 9.4 / 14.1 credits ($0.094 / $0.141) per second on output duration plus max(input video duration, output duration) with video input, rounded up to the next credit.',
      'Execution quotes use standard list rates ($0.157 / $0.235 per second) for text/image-to-video.',
    ],
    pricingAuditDate,
    outputRates('output-second', [
      ['720p', 157_000],
      ['1080p', 235_000],
    ]),
  ),
  'runway-undisclosed|kling/kling-4.0-flash': tariff(
    'Without input video: 9.4 credits ($0.094) / second at 720p, rounded up to the next whole credit with a 29-credit ($0.29) minimum.',
    runwayPricing,
    [
      'With input video, Runway charges 6.3 credits/s of output plus 6.3 credits/s of max(input video duration, output duration).',
      'Whole-credit rounding and the 29-credit minimum are applied directly in bounded managed quotes (max(29, ceil(9.4 × d)) credits without video input, $0.01/credit).',
    ],
    recheckedAt,
    outputRates('output-second', [['720p', 94_000]]),
  ),
  'runway-undisclosed|alibaba/wan-3.0': tariff(
    'Output video: $0.05 / second at 480p; $0.10 at 720p; $0.20 at 1080p.',
    runwayPricing,
    ['5 / 10 / 20 Runway credits ($0.01/credit) per output second.'],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 50_000],
      ['720p', 100_000],
      ['1080p', 200_000],
    ]),
  ),
  'runway-undisclosed|alibaba/wan-3.0-prime': tariff(
    'Output video: $0.068 / second at 480p; $0.14 at 720p; $0.28 at 1080p.',
    runwayPricing,
    ['6.8 / 14 / 28 Runway credits ($0.01/credit) per output second.'],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 68_000],
      ['720p', 140_000],
      ['1080p', 280_000],
    ]),
  ),
  'runway-undisclosed|minimax/h3': tariff(
    'Output video: $0.10 / second at 768p; $0.15 at 2K (+$0.02 / start or reference image).',
    runwayPricing,
    [
      '10 / 15 Runway credits ($0.01/credit) per output second; start/end/reference images add 2 credits ($0.02) each and reference videos bill at the output rate.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['768p', 100_000],
        ['2K', 150_000],
      ],
      '10 / 15 Runway credits ($0.01/credit) per output second; start/reference images add $0.02 each.',
    ),
  ),
  'runway-undisclosed|minimax/h3-max': tariff(
    'Output video: $0.05 / second at 480p; $0.08 at 768p.',
    runwayPricing,
    ['5 / 8 Runway credits ($0.01/credit) per output second on Runway (`h3_max`).'],
    recheckedAt,
    outputRates('output-second', [
      ['480p', 50_000],
      ['768p', 80_000],
    ]),
  ),
  'runway-undisclosed|google/gemini-omni-1.2-flash': tariff(
    'Output video: $0.02 / second at 360p; $0.07 at 720p; $0.10 at 1080p; $0.21 at 4K, plus $0.01 per reference image/keyframe and $0.01 per input-video second.',
    runwayPricing,
    ['Runway enforces a 6-credit ($0.06) minimum per generation.'],
    recheckedAt,
    outputRates('output-second', [
      ['360p', 20_000],
      ['720p', 70_000],
      ['1080p', 100_000],
      ['4K', 210_000],
    ]),
  ),
  'runway-undisclosed|google/gemini-omni-1.1-flash': tariff(
    'Output video: $0.034 / second at 360p; $0.10 at 720p; $0.15 at 1080p; $0.30 at 4K.',
    runwayPricing,
    [
      '3.4 / 10 / 15 / 30 Runway credits ($0.01/credit) per output second; start/end/reference images add $0.01 each and input video adds $0.01 per second.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['360p', 34_000],
        ['720p', 100_000],
        ['1080p', 150_000],
        ['4K', 300_000],
      ],
      'Output-second credit equivalent ($0.01/credit); image inputs add $0.01 each and input video adds $0.01/sec.',
    ),
  ),
  'runway-undisclosed|xai/grok-imagine-video-1.5': tariff(
    'Output video: $0.10 / second at 480p; $0.16 at 720p; $0.29 at 1080p (+$0.01 / image or audio input).',
    runwayPricing,
    [
      '10 / 16 / 29 Runway credits ($0.01/credit) per output second; start/end/reference images or reference audio add 1 credit ($0.01) each.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 100_000],
        ['720p', 160_000],
        ['1080p', 290_000],
      ],
      'Output-second credit equivalent ($0.01/credit); image or audio inputs add $0.01 each.',
    ),
  ),
  'runway-undisclosed|xai/grok-imagine-video-1.5-lite': tariff(
    'Output video: $0.02 / second at 480p; $0.03 at 720p; $0.14 at 1080p (+$0.01 / start or end image).',
    runwayPricing,
    [
      '2 / 3 / 14 Runway credits ($0.01/credit) per output second; start/end images add 1 credit ($0.01) each.',
    ],
    recheckedAt,
    outputRates(
      'output-second',
      [
        ['480p', 20_000],
        ['720p', 30_000],
        ['1080p', 140_000],
      ],
      'Output-second credit equivalent ($0.01/credit); start/end images add $0.01 each.',
    ),
  ),
  'runway-undisclosed|bytedance/seedream-5.0-pro': tariff(
    '$0.05 / output image at 1K; $0.09 at 2K.',
    runwayPricing,
    ['5 / 9 Runway credits ($0.01/credit) per generated or edited image.'],
    recheckedAt,
    outputRates('image', [
      ['1K', 50_000],
      ['2K', 90_000],
    ]),
  ),
  'runway-undisclosed|google/nano-banana-2.1': tariff(
    '$0.04 / output image at 1K; $0.06 at 2K; $0.12 at 4K.',
    runwayPricing,
    ['4 / 6 / 12 Runway credits ($0.01/credit) per output image.'],
    recheckedAt,
    outputRates('image', [
      ['1K', 40_000],
      ['2K', 60_000],
      ['4K', 120_000],
    ]),
  ),
  'runway-undisclosed|xai/grok-imagine-image-2.0': tariff(
    'Per output image: low 1K $0.04 / 2K $0.06; medium (default) 1K $0.06 / 2K $0.08 (+$0.01 / reference image).',
    runwayPricing,
    [
      'Runway defaults to medium quality (6 / 8 credits = $0.06 / $0.08) and adds 1 credit ($0.01) per reference image.',
    ],
    recheckedAt,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 40_000],
          ['2K', 60_000],
        ],
        'Low-quality output rate; Runway default is medium ($0.06/$0.08) and reference images add $0.01 each.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 60_000],
          ['2K', 80_000],
        ],
        'Default medium-quality output rate; low quality is $0.04/$0.06 and reference images add $0.01 each.',
      )!,
    ],
  ),
  'runway-undisclosed|openai/gpt-image-2': tariff(
    'Per output image by quality & size: low $0.01–$0.02; medium $0.05–$0.11; high (default) $0.20 at 1K/2K, $0.41 at 4K.',
    runwayPricing,
    [
      '1–41 Runway credits ($0.01/credit) per output image depending on quality (low/medium/high) and resolution.',
    ],
    recheckedAt,
    [
      ...qualityImageRates(
        'low',
        [
          ['1K', 10_000],
          ['2K', 10_000],
          ['4K', 20_000],
        ],
        'Low-quality output rate (1 / 1 / 2 Runway credits at $0.01/credit); medium is $0.05/$0.05/$0.11 and high/auto is $0.20/$0.20/$0.41.',
      )!,
      ...qualityImageRates(
        'medium',
        [
          ['1K', 50_000],
          ['2K', 50_000],
          ['4K', 110_000],
        ],
        'Medium-quality output rate (5 / 5 / 11 Runway credits at $0.01/credit); Runway high/auto default is $0.20/$0.20/$0.41.',
      )!,
      ...qualityImageRates(
        'high',
        [
          ['1K', 200_000],
          ['2K', 200_000],
          ['4K', 410_000],
        ],
        'High-quality output rate (20 / 20 / 41 Runway credits at $0.01/credit); medium is $0.05/$0.05/$0.11 and low is $0.01/$0.01/$0.02.',
      )!,
      ...qualityImageRates(
        'auto',
        [
          ['1K', 200_000],
          ['2K', 200_000],
          ['4K', 410_000],
        ],
        'Auto-quality output rate (20 / 20 / 41 Runway credits at $0.01/credit); medium is $0.05/$0.05/$0.11 and low is $0.01/$0.01/$0.02.',
      )!,
    ],
  ),
  'runway-undisclosed|openai/gpt-image-2.5-flare': tariff(
    'Per output image: $0.01–$0.75 by quality, resolution and aspect ratio (1:1 high default: $0.11 / $0.16 / $0.19 at 1K / 2K / 4K; +$0.01 / ref image).',
    runwayPricing,
    [
      '1–75 Runway credits ($0.01/credit) per output image across low/medium/high/xhigh/max quality and aspect ratio, plus 1 credit ($0.01) per reference image per output.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 110_000],
        ['2K', 160_000],
        ['4K', 190_000],
      ],
      'Default high-quality 1:1 rate (11 / 16 / 19 Runway credits at $0.01/credit); non-square ratios cost $0.04–$0.15 at high, quality spans $0.01–$0.75, and reference images add $0.01 per output.',
      'high',
    ),
  ),
  'runway-undisclosed|openai/gpt-image-2.5-sunburst': tariff(
    'Per output image: $0.01–$0.75 by quality, resolution and aspect ratio (1:1 high default: $0.11 / $0.16 / $0.19 at 1K / 2K / 4K; +$0.01 / ref image).',
    runwayPricing,
    [
      '1–75 Runway credits ($0.01/credit) per output image across low/medium/high/xhigh/max quality and aspect ratio, plus 1 credit ($0.01) per reference image per output.',
    ],
    recheckedAt,
    approxImageRates(
      [
        ['1K', 110_000],
        ['2K', 160_000],
        ['4K', 190_000],
      ],
      'Default high-quality 1:1 rate (11 / 16 / 19 Runway credits at $0.01/credit); non-square ratios cost $0.04–$0.15 at high, quality spans $0.01–$0.75, and reference images add $0.01 per output.',
      'high',
    ),
  ),
  'fal-undisclosed|clarity/clarity-upscaler': tariff(
    '$0.03 / output megapixel (scales proportionally with output pixel area; e.g., 4 MP = $0.12).',
    'https://fal.ai/models/fal-ai/clarity-upscaler',
    [
      'Published fal list rate is $0.03 per output megapixel (for example, a 4 MP upscale is $0.12).',
      'Variable megapixel pricing is informational only and not qualified as a fixed per-image charge.',
    ],
    phase4CheckedAt,
    [
      {
        resolution: '',
        operation: 'image-upscale',
        unit: 'megapixel',
        usdMicros: 30_000,
        note: 'Published fal list rate of $0.03 per output megapixel; actual cost scales with output pixel area.',
      },
    ],
  ),
  'fal-undisclosed|bria/remove-background': tariff(
    '$0.018 / output image without a prompt ($0.03 with a prompt).',
    'https://fal.ai/models/fal-ai/bria/background/remove',
    [
      'Published fal flat list rate for BRIA RMBG 2.0 background removal ($0.018 per generation without a prompt; $0.03 with a prompt).',
    ],
    pricingAuditDate,
    [
      {
        resolution: '',
        operation: 'background-remove',
        unit: 'image',
        usdMicros: 18_000,
      },
    ],
  ),
  'replicate-undisclosed|bria/remove-background': tariff(
    '$0.018 / output image.',
    'https://replicate.com/bria/remove-background',
    [
      'Published Replicate flat list rate for bria/remove-background ($0.018 per output image, approx. 55 images per $1).',
    ],
    phase4CheckedAt,
    [
      {
        resolution: '',
        operation: 'background-remove',
        unit: 'image',
        usdMicros: 18_000,
      },
    ],
  ),
  'openai-undisclosed|openai/gpt-4o-mini-tts': tariff(
    '$0.60 / 1M text input tokens; $12.00 / 1M audio output tokens (estimated ~$0.015 / minute of generated speech).',
    'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
    [
      'Token-billed on OpenAI /v1/audio/speech ($0.60 per 1M text input tokens + $12.00 per 1M audio output tokens).',
      'Per-second figure is an approximate midpoint derived from OpenAI’s ~$0.015/minute speech estimate; no flat per-request rate is qualified.',
    ],
    phase4CheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'output-second',
        usdMicros: 250,
        approximate: true,
        note: 'Derived from OpenAI ~$0.015/minute speech estimate ($0.00025/sec); actual billing is token-based.',
      },
    ],
  ),
  'minimax-undisclosed|minimax/speech-02-hd': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://platform.minimax.io/docs/pricing/overview',
    [
      'Published MiniMax Speech-02 HD character-based list tariff ($100 per 1M characters; each Chinese/Han character counts as 2 characters).',
    ],
    phase4CheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'fal-undisclosed|minimax/speech-02-hd': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/minimax/speech-02-hd',
    ['Published fal Speech-02 HD character-based list tariff ($0.10 per 1,000 characters).'],
    phase4CheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  // Alibaba Cloud Model Studio regional TTS (Singapore International vs China Beijing)
  ...Object.fromEntries(
    (['ap-southeast-1', 'cn-beijing'] as const).flatMap((code) => {
      const sg = code === 'ap-southeast-1';
      return [
        [
          `alibaba-model-studio-${code}|alibaba/cosyvoice-v3-flash`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.013 / 1,000 characters ($0.13 / 10,000 input characters).'
              : 'China (Beijing): $0.014335 / 1,000 characters ($0.14335 / 10,000 input characters).',
            alibabaModelPricing,
            [
              sg
                ? 'Billed on input text characters (Chinese/Han characters, Japanese kanji, and Korean hanja count as 2 characters; other characters count as 1); output audio is not billed. Singapore includes a 10,000-character free quota for 90 days.'
                : 'Billed on input text characters (Chinese/Han characters, Japanese kanji, and Korean hanja count as 2 characters; other characters count as 1); output audio is not billed. No free quota in Beijing.',
              'Regional list tariff excluding promotions; processing and storage residency commitments remain unqualified.',
            ],
            ttsCatalogCheckedAt,
            [
              {
                resolution: '',
                operation: 'text-to-speech',
                unit: 'character-1k',
                usdMicros: sg ? 13_000 : 14_335,
              },
            ],
          ),
        ],
        [
          `alibaba-model-studio-${code}|alibaba/cosyvoice-v3-plus`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.026 / 1,000 characters ($0.26 / 10,000 input characters).'
              : 'China (Beijing): $0.028671 / 1,000 characters ($0.286706 / 10,000 input characters).',
            alibabaModelPricing,
            [
              sg
                ? 'Billed on input text characters (Chinese/Han characters, Japanese kanji, and Korean hanja count as 2 characters; other characters count as 1); output audio is not billed. Singapore includes a 10,000-character free quota for 90 days.'
                : 'Published list rate is $0.286706 per 10,000 input characters ($0.0286706 / 1,000 characters), rounded upward to integer micro-USD ($0.028671). Chinese/Han characters count as 2 characters; output audio is not billed.',
              'Regional list tariff excluding promotions; processing and storage residency commitments remain unqualified.',
            ],
            ttsCatalogCheckedAt,
            [
              {
                resolution: '',
                operation: 'text-to-speech',
                unit: 'character-1k',
                usdMicros: sg ? 26_000 : 28_671,
              },
            ],
          ),
        ],
        [
          `alibaba-model-studio-${code}|qwen/qwen3-tts-flash`,
          regionalTariff(
            sg
              ? 'Singapore International: $0.01 / 1,000 characters ($0.10 / 10,000 input characters).'
              : 'China (Beijing): $0.011469 / 1,000 characters ($0.114682 / 10,000 input characters).',
            alibabaModelPricing,
            [
              sg
                ? 'Billed on input text characters (Chinese/Han characters, Japanese kanji, and Korean hanja count as 2 characters; other characters count as 1); output audio is not billed. Singapore includes a 10,000-character free quota for 90 days.'
                : 'Published list rate is $0.114682 per 10,000 input characters ($0.0114682 / 1,000 characters), rounded upward to integer micro-USD ($0.011469). Chinese/Han characters count as 2 characters; output audio is not billed.',
              'Regional list tariff excluding promotions; processing and storage residency commitments remain unqualified.',
            ],
            ttsCatalogCheckedAt,
            [
              {
                resolution: '',
                operation: 'text-to-speech',
                unit: 'character-1k',
                usdMicros: sg ? 10_000 : 11_469,
              },
            ],
          ),
        ],
      ];
    }),
  ),
  'replicate-undisclosed|qwen/qwen3-tts': tariff(
    '$0.02 / 1,000 input characters ($20.00 / 1M characters).',
    'https://replicate.com/qwen/qwen3-tts',
    [
      'Published Replicate per-unit character billing ($0.02 per 1,000 input characters, or 50,000 characters for $1) for open-weights Qwen3-TTS.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
      },
    ],
  ),
  'xai-undisclosed|xai/grok-tts': tariff(
    '$0.015 / 1,000 characters ($15.00 / 1M characters).',
    'https://docs.x.ai/developers/pricing',
    ['Published xAI Voice API Text to Speech list tariff ($15.00 per 1M characters on /v1/tts).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 15_000,
      },
    ],
  ),
  'fal-undisclosed|xai/grok-tts': tariff(
    '$0.015 / 1,000 characters ($15.00 / 1M characters).',
    'https://fal.ai/models/xai/tts/v1',
    ['Published fal partner xAI TTS v1 list tariff ($0.015 per 1,000 characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 15_000,
      },
    ],
  ),
  'minimax-undisclosed|minimax/speech-2.8-hd': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://platform.minimax.io/docs/pricing/overview',
    [
      'Published MiniMax Speech 2.8 HD list tariff ($100 per 1M characters across sync and async T2A; each Chinese/Han character counts as 2 characters).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'fal-undisclosed|minimax/speech-2.8-hd': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/minimax/speech-2.8-hd',
    ['Published fal MiniMax Speech 2.8 HD list tariff ($0.10 per 1,000 characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'pika-undisclosed|minimax/speech-2.8-hd': tariff(
    '$0.085 / 1,000 characters ($85.00 / 1M characters).',
    'https://dev.pika.art/models/minimax/minimax-speech-2.8-hd/text-to-speech/pricing',
    [
      'Published Pika MiniMax Speech 2.8 HD list tariff ($0.085 per 1,000 characters; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 85_000,
      },
    ],
  ),
  'replicate-undisclosed|minimax/speech-2.8-hd': tariff(
    '$0.10 / 1,000 input characters ($100.00 / 1M characters).',
    'https://replicate.com/minimax/speech-2.8-hd',
    [
      'Published Replicate MiniMax Speech 2.8 HD per-unit tariff ($0.10 per 1,000 units; metered on MiniMax character usage where each Chinese/Han character counts as 2, displayed as input tokens on Replicate).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'minimax-undisclosed|minimax/speech-2.8-turbo': tariff(
    '$0.06 / 1,000 characters ($60.00 / 1M characters).',
    'https://platform.minimax.io/docs/pricing/overview',
    [
      'Published MiniMax Speech 2.8 Turbo list tariff ($60 per 1M characters across sync and async T2A; each Chinese/Han character counts as 2 characters).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 60_000,
      },
    ],
  ),
  'fal-undisclosed|minimax/speech-2.8-turbo': tariff(
    '$0.06 / 1,000 characters ($60.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/minimax/speech-2.8-turbo',
    ['Published fal MiniMax Speech 2.8 Turbo list tariff ($0.06 per 1,000 characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 60_000,
      },
    ],
  ),
  'pika-undisclosed|minimax/speech-2.8-turbo': tariff(
    '$0.051 / 1,000 characters ($51.00 / 1M characters).',
    'https://dev.pika.art/models/minimax/minimax-speech-2.8-turbo/text-to-speech/pricing',
    [
      'Published Pika MiniMax Speech 2.8 Turbo list tariff ($0.051 per 1,000 characters; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 51_000,
      },
    ],
  ),
  'replicate-undisclosed|minimax/speech-2.8-turbo': tariff(
    '$0.06 / 1,000 input characters ($60.00 / 1M characters).',
    'https://replicate.com/minimax/speech-2.8-turbo',
    [
      'Published Replicate MiniMax Speech 2.8 Turbo per-unit tariff ($0.06 per 1,000 units; metered on MiniMax character usage where each Chinese/Han character counts as 2, displayed as input tokens on Replicate).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 60_000,
      },
    ],
  ),
  'byteplus-voice-ap-southeast-1|bytedance/seed-tts-3.0': regionalTariff(
    '$0.02 / 1,000 characters ($20.00 / 1M characters).',
    'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing',
    [
      'Pay-as-you-go only on BytePlus Voice Asia Pacific (voice.ap-southeast-1.bytepluses.com).',
      'Chinese characters count as 2 characters; English letters, spaces, punctuation, SSML, and inline audio tags count as 1 character each. Processing and storage residency commitments remain unqualified.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
      },
    ],
  ),
  'byteplus-voice-eu-west|bytedance/seed-tts-3.0': regionalTariff(
    '$0.02 / 1,000 characters ($20.00 / 1M characters).',
    'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing',
    [
      'Pay-as-you-go only on BytePlus Voice Europe (voice.eu-west.bytepluses.com); subtitle timestamps are unsupported in the EU endpoint.',
      'Chinese characters count as 2 characters; English letters, spaces, punctuation, SSML, and inline audio tags count as 1 character each. Processing and storage residency commitments remain unqualified.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
      },
    ],
  ),
  'fal-undisclosed|bytedance/seed-tts-3.0': tariff(
    '$0.02 / 1,000 characters ($20.00 / 1M characters).',
    'https://fal.ai/models/bytedance/seed-tts/v3',
    ['Published fal partner Seed TTS 3.0 list tariff ($0.02 per 1,000 input text characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
      },
    ],
  ),
  'byteplus-modelark-ap-southeast-1|bytedance/seed-audio-1.5': regionalTariff(
    '$0.15 / output minute ($0.0025 / output-second).',
    'https://docs.byteplus.com/en/docs/modelark/model-pricing',
    [
      'Applies to text-to-audio and non-video multimodal reference-to-audio (up to 6 reference audio clips or 1 reference image) on BytePlus ModelArk Singapore.',
      'Billed on returned usage.duration_ms (pre-speech-rate original output duration, up to 360 seconds / $0.90 conservative ceiling). Processing and storage residency commitments remain unqualified.',
    ],
    seedAudioCheckedAt,
    [
      {
        resolution: '',
        unit: 'output-second',
        usdMicros: 2_500,
      },
    ],
  ),
  'fal-undisclosed|bytedance/seed-audio-1.5': tariff(
    '$0.15 / output minute ($0.0025 / output-second).',
    'https://fal.ai/models/bytedance/seed-audio-1.5/text-to-audio',
    [
      'Published fal partner Seed Audio 1.5 Text-to-Audio list tariff ($0.15 per minute of generated audio; up to 6 reference audio clips or 1 image, max 360 seconds / $0.90 conservative reservation ceiling).',
    ],
    seedAudioCheckedAt,
    [
      {
        resolution: '',
        unit: 'output-second',
        usdMicros: 2_500,
      },
    ],
  ),
  'runway-undisclosed|elevenlabs/eleven-v4': tariff(
    '$0.05 / 1,000 characters (5 Runway credits / 1,000 characters; rounded up to whole credits).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each. Standard post-Oct 12, 2026 PT tariff is 5 credits per 1,000 Unicode characters (counting each Unicode character, including emoji, once), rounded up to whole credits ($0.01 increments, 1-credit minimum); scripts up to 2,500 characters.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 50_000,
      },
    ],
  ),
  'fal-undisclosed|elevenlabs/eleven-v4': tariff(
    '$0.08 / 1,000 characters ($80.00 / 1M characters).',
    'https://fal.ai/models/elevenlabs/tts/eleven-v4',
    [
      'Published fal partner Eleven v4 list tariff ($0.08 per 1,000 characters; up to 5,000 characters per request).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
      },
    ],
  ),
  'pika-undisclosed|elevenlabs/eleven-v4': tariff(
    '$0.084 / 1,000 characters ($84.00 / 1M characters).',
    'https://dev.pika.art/models/elevenlabs/eleven-v4/text-to-speech/pricing',
    [
      'Published Pika Eleven v4 list tariff ($0.084 per 1,000 characters; up to 10,000 characters per request; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 84_000,
      },
    ],
  ),
  'runway-undisclosed|elevenlabs/eleven-v4-turbo': tariff(
    '$0.03 / 1,000 characters (3 Runway credits / 1,000 characters; rounded up to whole credits).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each. 3 credits per 1,000 Unicode characters (counting each Unicode character, including emoji, once), rounded up to whole credits ($0.01 increments, 1-credit minimum); scripts up to 2,500 characters.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 30_000,
      },
    ],
  ),
  'fal-undisclosed|elevenlabs/eleven-v4-turbo': tariff(
    '$0.04 / 1,000 characters ($40.00 / 1M characters).',
    'https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo',
    [
      'Published fal partner Eleven v4 Turbo list tariff ($0.04 per 1,000 characters; up to 5,000 characters per request).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
      },
    ],
  ),
  'pika-undisclosed|elevenlabs/eleven-v4-turbo': tariff(
    '$0.042 / 1,000 characters ($42.00 / 1M characters).',
    'https://dev.pika.art/models/elevenlabs/eleven-v4-turbo/text-to-speech/pricing',
    [
      'Published Pika Eleven v4 Turbo list tariff ($0.042 per 1,000 characters; up to 10,000 characters per request; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 42_000,
      },
    ],
  ),
  'fal-undisclosed|elevenlabs/eleven-v3': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/elevenlabs/tts/eleven-v3',
    [
      'Published fal partner Eleven v3 list tariff ($0.10 per 1,000 characters; up to 5,000 characters per request).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'runway-undisclosed|elevenlabs/eleven-v3': tariff(
    '$0.20 / 1,000 characters (1 Runway credit / 50 characters; 1-credit minimum).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each; 1 credit per 50 Unicode characters (rounded up to whole credits, 1-credit minimum) equals 20 credits ($0.20) per 1,000 characters.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 200_000,
      },
    ],
  ),
  'fal-undisclosed|elevenlabs/multilingual-v2': tariff(
    '$0.10 / 1,000 characters ($100.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2',
    ['Published fal partner Eleven Multilingual v2 list tariff ($0.10 per 1,000 characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
      },
    ],
  ),
  'pika-undisclosed|elevenlabs/multilingual-v2': tariff(
    '$0.105 / 1,000 characters ($105.00 / 1M characters).',
    'https://dev.pika.art/models/elevenlabs/eleven-multilingual-v2/text-to-speech/pricing',
    [
      'Published Pika Eleven Multilingual v2 list tariff ($0.105 per 1,000 characters; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 105_000,
      },
    ],
  ),
  'runway-undisclosed|elevenlabs/multilingual-v2': tariff(
    '$0.20 / 1,000 characters (1 Runway credit / 50 characters).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each; 1 credit per 50 Unicode characters (rounded up to whole credits) equals 20 credits ($0.20) per 1,000 characters; scripts up to 1,000 characters.',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 200_000,
      },
    ],
  ),
  'fal-undisclosed|elevenlabs/turbo-v2.5': tariff(
    '$0.05 / 1,000 characters ($50.00 / 1M characters).',
    'https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5',
    ['Published fal partner Eleven Turbo v2.5 list tariff ($0.05 per 1,000 characters).'],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 50_000,
      },
    ],
  ),
  'pika-undisclosed|elevenlabs/turbo-v2.5': tariff(
    '$0.053 / 1,000 characters ($53.00 / 1M characters).',
    'https://dev.pika.art/models/elevenlabs/eleven-turbo-v2-5/text-to-speech/pricing',
    [
      'Published Pika Eleven Turbo v2.5 list tariff ($0.053 per 1,000 characters; only successful generations are charged).',
    ],
    ttsCatalogCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 53_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/eleven-v4': tariff(
    '$0.08 / 1,000 characters ($80.00 / 1M characters; 1 credit/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven v4 ($0.08 per 1,000 characters; up to 10,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/eleven-v4-turbo': tariff(
    '$0.04 / 1,000 characters ($40.00 / 1M characters; 0.5 credits/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven v4 Turbo ($0.04 per 1,000 characters; up to 10,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/eleven-v3': tariff(
    '$0.08 / 1,000 characters ($80.00 / 1M characters; 1 credit/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven v3 ($0.08 per 1,000 characters; up to 5,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/multilingual-v2': tariff(
    '$0.08 / 1,000 characters ($80.00 / 1M characters; 1 credit/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven Multilingual v2 ($0.08 per 1,000 characters; up to 10,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/turbo-v2.5': tariff(
    '$0.04 / 1,000 characters ($40.00 / 1M characters; 0.5 credits/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven Turbo v2.5 ($0.04 per 1,000 characters; up to 40,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
      },
    ],
  ),
  'elevenlabs-undisclosed|elevenlabs/flash-v2.5': tariff(
    '$0.04 / 1,000 characters ($40.00 / 1M characters; 0.5 credits/character).',
    elevenLabsPricing,
    [
      'Published ElevenLabs API (ElevenAPI) list tariff for Eleven Flash v2.5 ($0.04 per 1,000 characters; up to 40,000 characters per request). Verified MP3 delivery settles at the published character tariff while supplier-invoice reconciliation remains independent.',
    ],
    elevenLabsCheckedAt,
    [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
      },
    ],
  ),
  // === 3D Generation & Post-Processing Published Pricing (2026-12-16) ===
  'fal-undisclosed|tripo/tripo-h3.5': tariff(
    '$0.40 / 3D model default ($0.30 untextured; $0.50 detailed 2K; $0.60 extreme 8K; +$0.15 high geometry; range $0.30–$0.75).',
    'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
    [
      'Applies identically across text-to-3d, single-view image-to-3d, and 2–4 view multi-view image-to-3d.',
      'Settled against FAL_BILLING_KEY usage or exact additive tier tariff.',
    ],
    threeDWorldCheckedAt,
    outputRates('model', [['', 400_000]]),
  ),
  'fal-undisclosed|tripo/tripo-h3.1': tariff(
    'Text-to-3D $0.20 default ($0.10–$0.50); Image-to-3D / Multi-view $0.30 default ($0.20–$0.60); +$0.20 high geometry.',
    'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
    [
      'Untextured: $0.10 (text) / $0.20 (image/multiview); standard texture: $0.20 / $0.30; HD texture: $0.30 / $0.40; high geometry adds $0.20.',
      'Quad remeshing (+$0.05, FBX output) is gated off so verified output stays .glb.',
    ],
    threeDWorldCheckedAt,
    [
      { resolution: '', operation: 'text-to-3d', unit: 'model', usdMicros: 200_000 },
      { resolution: '', operation: 'image-to-3d', unit: 'model', usdMicros: 300_000 },
    ],
  ),
  'runway-undisclosed|tripo/tripo-h3.1': tariff(
    'Text-to-3D 20 credits ($0.20 default; 10–50 cr); Image-to-3D / Multi-view 30 credits ($0.30 default; 20–60 cr).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each. Base 10 cr (text) / 20 cr (1–4 images) + 0/10/20 cr (untextured/standard/detailed texture) + 20 cr detailed geometry.',
      'Direct .glb output; settles via exact Runway credit schedule on verified delivery.',
    ],
    threeDWorldCheckedAt,
    [
      { resolution: '', operation: 'text-to-3d', unit: 'model', usdMicros: 200_000 },
      { resolution: '', operation: 'image-to-3d', unit: 'model', usdMicros: 300_000 },
    ],
  ),
  'fal-undisclosed|meshy/meshy-7.5': tariff(
    '$1.20 / 3D model textured 2K/4K default ($0.80 untextured; $1.40 8K; +$0.20 high geometry; PBR included).',
    'https://fal.ai/models/meshy/v7.5/text-to-3d',
    [
      'Identical additive tariff across text-to-3d, single-view image-to-3d, and 2–4 view multi-image-to-3d.',
      'PBR material maps are included on textured modes at no extra charge.',
    ],
    threeDWorldCheckedAt,
    outputRates('model', [['', 1_200_000]]),
  ),
  'fal-undisclosed|meshy/meshy-7-retexture': tariff(
    '$0.30 / 3D model at 2K/4K ($0.45 at 8K); PBR included.',
    'https://fal.ai/models/meshy/v7/retexture',
    ['Applies text style prompt or reference image onto an uploaded .glb sourceMesh.'],
    threeDWorldCheckedAt,
    [{ resolution: '', operation: '3d-retexture', unit: 'model', usdMicros: 300_000 }],
  ),
  'fal-undisclosed|meshy/meshy-rigging': tariff(
    '$0.20 / rigged .glb model (flat).',
    'https://fal.ai/models/meshy/rigging',
    ['Automated humanoid skeleton rigging from an uploaded .glb sourceMesh.'],
    threeDWorldCheckedAt,
    [{ resolution: '', operation: '3d-rig', unit: 'model', usdMicros: 200_000 }],
  ),
  'fal-undisclosed|bytedance/seed3d-3.0': tariff(
    '$0.012 / 1K tokens (~$0.504 standard+4K image-to-3D; ~$0.288 4K / ~$0.432 8K retexture; up to ~$2.616 ultra+8K).',
    'https://fal.ai/models/bytedance/seed3d/v3',
    [
      'Geometry tiers: draft ~14K tok ($0.168), standard ~18K ($0.216), high ~34K ($0.408), ultra ~182K ($2.184); Texture: 4K ~24K ($0.288), 8K ~36K ($0.432).',
      'Managed reservations hold a 15% variance buffer and settle against FAL_BILLING_KEY actual usage.',
    ],
    threeDWorldCheckedAt,
    [
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 504_000,
        approximate: true,
        note: 'Worked example for default standard geometry (18K tok) + 4K texture (24K tok) at $0.012/1K tokens.',
      },
      {
        resolution: '',
        operation: '3d-retexture',
        unit: 'model',
        usdMicros: 288_000,
        approximate: true,
        note: 'Worked example for 4K retexture (24K tok) at $0.012/1K tokens (8K ≈ $0.432).',
      },
    ],
  ),
  'fal-undisclosed|tencent/hunyuan-3d-3.6': tariff(
    'Text-to-3D $1.40 Normal / $0.60 Geometry; Image-to-3D single-view $1.30 Normal / $0.50 Geometry; multi-view (2–8 views) $1.70 / $0.50; 8K textures +$0.10.',
    'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
    ['Supports up to 2M faces, 1–8 views, and 2K/4K/8K textures.'],
    falHunyuan3dCheckedAt,
    [
      { resolution: '', operation: 'text-to-3d', unit: 'model', usdMicros: 1_400_000 },
      { resolution: '', operation: 'image-to-3d', unit: 'model', usdMicros: 1_300_000 },
    ],
  ),
  'replicate-undisclosed|tencent/hunyuan-3d-3.6': tariff(
    '$0.50 / 3D model Normal default ($0.30 Geometry; +$0.20 PBR; +$0.20 custom faceCount; range $0.30–$0.90).',
    'https://replicate.com/tencent/hunyuan-3d-3.6',
    [
      'Official Replicate tiered pricing (text-to-3d or single-view image-to-3d, 40K–1.5M faces; default .glb ~70 MB).',
    ],
    threeDWorldCheckedAt,
    outputRates('model', [['', 500_000]]),
  ),
  'fal-undisclosed|tencent/hunyuan-3d-3.1-pro': tariff(
    '$0.50 / 3D model base, $0.30 Geometry (+$0.20 PBR, +$0.20 multi-view 2–8 images, +$0.20 custom faceCount != 500K; max $1.10).',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
    ['Identical additive schedule across text-to-3d and 1–8 view image-to-3d.'],
    falHunyuan3dCheckedAt,
    outputRates('model', [['', 500_000]]),
  ),
  'runway-undisclosed|tencent/hunyuan-3d-3.1-pro': tariff(
    '38 credits ($0.38 base; +15 cr each for PBR, multi-view, custom faceCount rounded up once: 38/53/68/83 cr = $0.38–$0.83).',
    runwayPricing,
    [
      'Runway credits cost $0.01 each. Supports text-to-3d and 1–8 view image-to-3d with direct .glb output.',
    ],
    threeDWorldCheckedAt,
    outputRates('model', [['', 380_000]]),
  ),
  'replicate-undisclosed|tencent/hunyuan-3d-3.1-pro': tariff(
    '$0.50 / 3D model base (single-view / text-to-3d; PBR and custom faceCount gated pending multiplier docs).',
    'https://replicate.com/tencent/hunyuan-3d-3.1',
    ['Official Replicate tencent/hunyuan-3d-3.1 base unit rate ($0.50).'],
    threeDWorldCheckedAt,
    outputRates('model', [['', 500_000]]),
  ),
  'fal-undisclosed|tencent/hunyuan-3d-3.1-rapid': tariff(
    '$0.30 / 3D model flat (geometry-only GLB mode; textured/PBR modes return OBJ on fal).',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
    [
      'Text-to-3D (max 200 Unicode characters) and single-view image-to-3D geometry-only GLB fast variant.',
    ],
    falHunyuan3dCheckedAt,
    outputRates('model', [['', 300_000]]),
  ),
  'fal-undisclosed|hyper3d/rodin-2.5': tariff(
    '$0.40 / 3D model base; $1.20 with geometryQuality "ultra" (HighPack).',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5',
    ['Supports text-to-3d and 1–5 view image-to-3d up to 2M triangles.'],
    threeDWorldCheckedAt,
    outputRates('model', [['', 400_000]]),
  ),
  'fal-undisclosed|hyper3d/rodin-2.5-fast': tariff(
    '$0.10 / 3D model flat (prototyping variant capped at 20K faces).',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/fast',
    ['Supports text-to-3d and 1–5 view image-to-3d up to 20K faces.'],
    threeDWorldCheckedAt,
    outputRates('model', [['', 100_000]]),
  ),
  'fal-undisclosed|hyper3d/rodin-2': tariff(
    '$0.40 / 3D model base; $1.20 with geometryQuality "ultra" (HighPack 3x).',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
    ['Rodin Gen-2 text-to-3d and 1–5 view image-to-3d.'],
    threeDWorldCheckedAt,
    outputRates('model', [['', 400_000]]),
  ),
  'replicate-undisclosed|hyper3d/rodin-2': tariff(
    '$0.40 / 3D model per output (official hyper3d/rodin; HighPack gated).',
    'https://replicate.com/hyper3d/rodin',
    ['Official Replicate Rodin Gen-2 flat per-output pricing ($0.40).'],
    threeDWorldCheckedAt,
    outputRates('model', [['', 400_000]]),
  ),
  'byteplus-modelark-ap-southeast-1|hyper3d/rodin-2': regionalTariff(
    '$0.399 / 3D model (30,000 completion tokens × $0.0133 / 1K; HighPack holds 3x = $1.197).',
    'https://docs.byteplus.com/en/docs/modelark/model-pricing',
    [
      'BytePlus ModelArk Singapore hyper3d-gen2-260112 bills $0.0133 / 1K completion tokens (30K tokens = $0.399) and settles against usage.completion_tokens.',
      'Provider packages .glb inside a .zip archive unpacked and verified by OpenGen.',
    ],
    threeDWorldCheckedAt,
    outputRates('model', [['', 399_000]]),
  ),
  'fal-undisclosed|hyper3d/rigging': tariff(
    '$0.20 / rigged .glb model (flat; multi-species templates).',
    'https://fal.ai/models/hyper3d/rigging',
    ['Supports humanoid, quadruped, bird, dragon, and kaiju rigging with .glb output.'],
    threeDWorldCheckedAt,
    [{ resolution: '', operation: '3d-rig', unit: 'model', usdMicros: 200_000 }],
  ),
  'fal-undisclosed|microsoft/trellis-2': tariff(
    'Image-to-3D: $0.25 (512), $0.30 (1024), $0.35 (1536); 3D Retexture: $0.20 (512), $0.24 (1024).',
    'https://fal.ai/models/fal-ai/trellis-2',
    ['Open-weights MIT TRELLIS 2; textureResolution and faceCount do not change price.'],
    threeDWorldCheckedAt,
    [
      { resolution: '512', operation: 'image-to-3d', unit: 'model', usdMicros: 250_000 },
      { resolution: '1024', operation: 'image-to-3d', unit: 'model', usdMicros: 300_000 },
      { resolution: '1536', operation: 'image-to-3d', unit: 'model', usdMicros: 350_000 },
      { resolution: '512', operation: '3d-retexture', unit: 'model', usdMicros: 200_000 },
      { resolution: '1024', operation: '3d-retexture', unit: 'model', usdMicros: 240_000 },
    ],
  ),
  'runway-undisclosed|microsoft/trellis-2': tariff(
    'Image-to-3D: 25 credits ($0.25) at 512, 30 credits ($0.30) at 1024, 35 credits ($0.35) at 1536.',
    runwayPricing,
    ['Runway credits cost $0.01 each. Direct .glb output from MIT open-weights TRELLIS 2.'],
    threeDWorldCheckedAt,
    [
      { resolution: '512', operation: 'image-to-3d', unit: 'model', usdMicros: 250_000 },
      { resolution: '1024', operation: 'image-to-3d', unit: 'model', usdMicros: 300_000 },
      { resolution: '1536', operation: 'image-to-3d', unit: 'model', usdMicros: 350_000 },
    ],
  ),
  'fal-undisclosed|speridlabs/idol': tariff(
    '$0.10 / 3D model flat (Apache-2.0 Gaussian splat / .glb).',
    'https://fal.ai/models/speridlabs/idol',
    ['Single-image 3D Gaussian splat and .glb preview generation on fal.'],
    threeDWorldCheckedAt,
    [{ resolution: '', operation: 'image-to-3d', unit: 'model', usdMicros: 100_000 }],
  ),
  'fal-undisclosed|speridlabs/idol-max': tariff(
    '$0.20 / 3D model base (+$0.10 with PBR = $0.30).',
    'https://fal.ai/models/speridlabs/idol/max',
    ['Single-image splat-fused game-ready .glb asset generation on fal.'],
    threeDWorldCheckedAt,
    [{ resolution: '', operation: 'image-to-3d', unit: 'model', usdMicros: 200_000 }],
  ),
  // === Real-Time Interactive World Models Published Pricing (2026-12-16) ===
  'google-undisclosed|google/genie-4': tariff(
    '≈$0.1008 / session-second ($17.50/1M video output tokens @ 5,760 tok/s + $1.50/1M input + $9.00/1M text output; 120s hard cap ≈ $12.10).',
    'https://ai.google.dev/gemini-api/docs/pricing.md.txt',
    [
      'Paid Tier only; served in US, Western Europe, and Japan (global API host, no contractual residency).',
      'Settled from authoritative Interactions API usage tokens on session completion/cancel; unused wallet hold is released immediately.',
    ],
    threeDWorldCheckedAt,
    [
      {
        resolution: '720p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 100_800,
        approximate: true,
        note: 'Derived from 240 video output tokens/frame × 24 fps = 5,760 tok/s × $17.50/1M; input and steering text tokens add negligible cost.',
      },
    ],
  ),
  'fal-undisclosed|alibaba/abot-world-0': tariff(
    '$0.00125 / session-second ($0.075 / minute) at 1280×704@16fps.',
    'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
    [
      'Apache-2.0 open-weights walkable world via fal Worlds WMA WebRTC.',
      'Managed holds include 15s heartbeat-teardown grace buffer; unused hold is released upon settlement.',
    ],
    threeDWorldCheckedAt,
    [{ resolution: '704p', operation: 'world-session', unit: 'session-second', usdMicros: 1_250 }],
  ),
  'fal-undisclosed|vast/eden-live-14b-game': tariff(
    '$0.01 / session-second ($0.60 / minute) at 832×480@16fps; 10s minimum ($0.10).',
    'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
    [
      'Minimum 10 billable seconds ($0.10) per established session on fal Worlds WMA.',
      'Managed holds include 15s teardown grace buffer and release unused credit on settlement.',
    ],
    threeDWorldCheckedAt,
    [{ resolution: '480p', operation: 'world-session', unit: 'session-second', usdMicros: 10_000 }],
  ),
  'fal-undisclosed|vast/eden-live-5b-game': tariff(
    '$0.0035 / session-second ($0.21 / minute) at 1280×704@24fps; 10s minimum ($0.035).',
    'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
    [
      'Minimum 10 billable seconds ($0.035) per established session on fal Worlds WMA.',
      'Managed holds include 15s teardown grace buffer and release unused credit on settlement.',
    ],
    threeDWorldCheckedAt,
    [{ resolution: '704p', operation: 'world-session', unit: 'session-second', usdMicros: 3_500 }],
  ),
  'fal-undisclosed|minimax/h3-max-director': tariff(
    '$0.08 / session-second (480p/768p) or $0.16 / session-second (1080p); 60s minimum ($4.80 / $9.60).',
    'https://fal.ai/models/minimax/h3-max/director/llms.txt',
    [
      'Minimum 60 billable seconds per session; up to 900s max duration with 24fps video + 48 kHz Opus audio.',
      'Because WebRTC configure flows browser-to-runner directly, managed holds reserve worst-case 1080p ($0.16/s) plus 15s grace and settle against actual FAL_BILLING_KEY usage.',
    ],
    threeDWorldCheckedAt,
    [
      { resolution: '480p', operation: 'world-session', unit: 'session-second', usdMicros: 80_000 },
      { resolution: '768p', operation: 'world-session', unit: 'session-second', usdMicros: 80_000 },
      {
        resolution: '1080p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 160_000,
      },
    ],
  ),
  'fal-undisclosed|minimax/h3-max-reference-director': tariff(
    'Provisional experiment: $0.05 / session-second base with 1.0x–1.2x resolution multiplier ($0.05 at 480p up to $0.06 at 768p–1440p).',
    'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
    [
      'fal session_info marks pricing_status "provisional-experiment" with billable_units_per_playable_second 1.0 (480p) to 1.2 (768p–1440p).',
      'Managed holds reserve worst-case 1.2x ($0.06/s) plus 15s grace and reference conditioning headroom, releasing unused funds upon settlement.',
    ],
    threeDWorldCheckedAt,
    [
      { resolution: '480p', operation: 'world-session', unit: 'session-second', usdMicros: 50_000 },
      { resolution: '544p', operation: 'world-session', unit: 'session-second', usdMicros: 52_000 },
      { resolution: '640p', operation: 'world-session', unit: 'session-second', usdMicros: 55_000 },
      { resolution: '704p', operation: 'world-session', unit: 'session-second', usdMicros: 57_500 },
      { resolution: '768p', operation: 'world-session', unit: 'session-second', usdMicros: 60_000 },
      {
        resolution: '1080p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 60_000,
      },
      {
        resolution: '1440p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 60_000,
      },
    ],
  ),
  'fal-undisclosed|robbyant/lingbot-world-2': tariff(
    '$0.00125 / session-second ($0.075 / minute) at 1664×960@48fps (CC BY-NC-SA 4.0 non-commercial research only).',
    'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
    [
      'Research / non-commercial license only (CC BY-NC-SA 4.0; fal licenseType: research).',
      'Managed holds include 15s heartbeat-teardown grace buffer; unused hold is released upon settlement.',
    ],
    threeDWorldCheckedAt,
    [{ resolution: '960p', operation: 'world-session', unit: 'session-second', usdMicros: 1_250 }],
  ),
};

/** Exact route-ID overrides take highest priority for feature- or endpoint-specific tariffs. */
const publishedByRoute: Record<string, PublishedPricing> = {};

/** Operation-scoped overrides (`deploymentId|modelId|operation`) take priority over deployment-wide tariffs. */
const publishedByOperation: Record<string, PublishedPricing> = {
  'fal-undisclosed|google/nano-banana-3|image-upscale': tariff(
    'Per 1M tokens: $1.764 input; $8.823 text/thinking output; $35.294 image output (2K ≈$0.0593, 4K ≈$0.1334, 8K ≈$0.4002 image-output component).',
    'https://fal.ai/models/google/nano-banana-3/upsample',
    [
      'Direct upsampling endpoint (google/nano-banana-3/upsample) supports 2K, 4K, and 8K target outputs; input image tokens ($1.764/1M) are included in bounded max-token managed reservations.',
    ],
    nanoBanana3CheckedAt,
    approxImageRates(
      [
        ['2K', 59_294],
        ['4K', 133_412],
        ['8K', 400_234],
      ],
      'Published image-output token equivalent (1,680 / 3,780 / 11,340 tokens at $35.294/1M); input image tokens ($1.764/1M) add cost.',
    ),
  ),
  'fal-undisclosed|xai/grok-imagine-video|video-edit': tariff(
    'Output video: $0.05 / second at 480p; $0.07 at 720p (+$0.01 / second of input video).',
    'https://fal.ai/models/xai/grok-imagine-video/edit-video',
    ['Bills output duration by resolution plus $0.01 per second of source input video.'],
    pricingAuditDate,
    outputRates(
      'output-second',
      [
        ['480p', 50_000],
        ['720p', 70_000],
      ],
      'Output-video component; source input video adds $0.01 per second. fal scales the source video to at most 854x480 pixels and cuts it after 8 seconds.',
    ),
  ),
  'pika-undisclosed|google/gemini-omni-1.1-flash|video-edit': tariff(
    'Per 1M tokens: $1.50 input; $9 thinking/text output; $12 video output.',
    'https://dev.pika.art/models/google/gemini-omni-1.1-flash/video-to-video',
    [
      'Token-based billing across the source video, prompt, thinking and generated video tokens. The output keeps the resolution of the source.',
    ],
    pricingAuditDate,
    approxVideoRates(
      [['', 69_500]],
      'Video-output token equivalent of 720p at $12.00 / 1M tokens (5,792 tokens/sec); input ($1.50/1M) and text/thinking ($9/1M) tokens add cost.',
    ),
  ),
  'bfl-undisclosed|bfl/flux-3-video|video-edit': tariff(
    'FLUX Video Edit [fast]: $0.03 / second of output video (source clip length preserved; sources above 720p are downscaled to 720p).',
    bflPricing,
    [
      'Separate /v1/flux-tools/video-edit-v1 endpoint (3 BFL credits/s at $0.01/credit). Preserves source duration (up to 15s), aspect ratio and audio.',
    ],
    officialCheckedAt,
    outputRates('output-second', [['', 30_000]]),
  ),
  'bfl-undisclosed|bfl/flux-3-video|video-extend': tariff(
    'Video continuation (v2v, 5–15s): $0.21 / second at 720p (hd); $0.27 at 1080p (fhd); $0.31 at 1440p (qhd); $0.45 at 2160p (uhd).',
    bflPricing,
    [
      '1 BFL credit = $0.01 USD (21 / 27 / 31 / 45 credits/s; draft mode renders at hd for $0.12/s).',
    ],
    officialCheckedAt,
    outputRates('output-second', [
      ['720p', 210_000],
      ['1080p', 270_000],
      ['1440p', 310_000],
      ['2160p', 450_000],
    ]),
  ),
};

/**
 * Prices that replace a `published` entry at a set moment, when a supplier has announced the end
 * of an offer. The catalog reads the clock each time a price is read, so a server that is already
 * running changes with it. A supplier that names no time zone gets the end of the day in UTC,
 * so OpenGen does not sell below cost. Once the moment has passed, move the price to `published`.
 */
export const scheduledPrices: ReadonlyArray<{
  deploymentId: string;
  modelId: string;
  from: string;
  pricing: PublishedPricing;
}> = [
  {
    deploymentId: 'replicate-undisclosed',
    modelId: 'minimax/h3-highspeed',
    from: '2027-01-01T00:00:00Z',
    pricing: tariff(
      'Output video: $0.06 / second at 768p (+reference video at output rate).',
      'https://replicate.com/minimax/h3-highspeed',
      [
        'Replicate serves MiniMax H3 Highspeed at 768P; reference video input bills at the same per-second rate.',
      ],
      recheckedAt,
      outputRates('output-second', [['768p', 60_000]]),
    ),
  },
  {
    deploymentId: 'replicate-undisclosed',
    modelId: 'minimax/h3-lite',
    from: '2027-01-01T00:00:00Z',
    pricing: tariff(
      'Output video: $0.025 / second at 480p; $0.04 at 768p (+reference video at output rate).',
      'https://replicate.com/minimax/h3-lite',
      [
        'Reference video inputs are billed per second at the same rate as the selected output resolution.',
      ],
      recheckedAt,
      outputRates('output-second', [
        ['480p', 25_000],
        ['768p', 40_000],
      ]),
    ),
  },
];

/**
 * Makes `publishedPricing` on the matching routes answer with the price of the moment it is read.
 * A copy of the route keeps the price of the moment it was copied: that is what fixes the price
 * of a submitted job, and why nothing that outlives a request may hold such a copy.
 */
export function applyScheduledPrices(routes: readonly Route[]): void {
  for (const { deploymentId, modelId, from, pricing } of scheduledPrices) {
    const startsAt = Date.parse(from);
    const matching = routes.filter(
      (route) => route.deploymentId === deploymentId && route.modelId === modelId,
    );
    if (matching.length !== 1 || !matching[0]!.publishedPricing || !Number.isFinite(startsAt))
      throw new Error(
        `Scheduled price for ${modelId} at ${deploymentId} must match one priced route.`,
      );
    const current = matching[0]!.publishedPricing;
    Object.defineProperty(matching[0]!, 'publishedPricing', {
      configurable: true,
      enumerable: true,
      get: () => (Date.now() >= startsAt ? pricing : current),
    });
  }
}

/** How many scheduled prices apply by now. Use it as part of the key of anything that keeps a price. */
export function startedScheduledPrices(): number {
  const now = Date.now();
  return scheduledPrices.filter(({ from }) => Date.parse(from) <= now).length;
}

/** When the next scheduled price starts, in milliseconds since 1970, or null if none is left. */
export function nextScheduledPriceAt(): number | null {
  const now = Date.now();
  const ahead = scheduledPrices.map(({ from }) => Date.parse(from)).filter((from) => from > now);
  return ahead.length ? Math.min(...ahead) : null;
}

export function scopePublishedPricing(
  entry: PublishedPricing | undefined,
  operations?: readonly Route['operations'][number][],
): Route['publishedPricing'] {
  if (!entry || !operations?.length || !entry.outputRates?.length) return entry;
  const scopedRates = entry.outputRates.filter(
    (rate) => !rate.operation || operations.includes(rate.operation),
  );
  if (scopedRates.length === entry.outputRates.length) return entry;
  const { outputRates: _omitted, ...rest } = entry;
  return scopedRates.length ? { ...rest, outputRates: scopedRates } : rest;
}

export function publishedPricingFor(
  route: Pick<Route, 'modelId' | 'deploymentId'> &
    Partial<Pick<Route, 'id' | 'operations' | 'upstreamModelId'>>,
): Route['publishedPricing'] {
  const modelId = canonicalModelId(route.modelId);
  if (route.id && Object.hasOwn(publishedByRoute, route.id))
    return scopePublishedPricing(publishedByRoute[route.id], route.operations);
  if (route.operations?.length === 1) {
    const opKey = `${route.deploymentId}|${modelId}|${route.operations[0]}`;
    if (Object.hasOwn(publishedByOperation, opKey))
      return scopePublishedPricing(publishedByOperation[opKey], route.operations);
  }
  const upstreamKey = route.upstreamModelId
    ? `${route.deploymentId}|${route.upstreamModelId}`
    : undefined;
  const entry =
    (upstreamKey && Object.hasOwn(published, upstreamKey) ? published[upstreamKey] : undefined) ??
    published[`${route.deploymentId}|${modelId}`];
  return scopePublishedPricing(entry, route.operations);
}
