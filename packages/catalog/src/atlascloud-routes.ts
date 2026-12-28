import type {
  Deployment,
  Operation,
  Rate,
  Route,
  RouteOperationCapabilities,
  RoutePublishedPricing,
  Source,
} from '@media-router/contracts';

export const atlasCloudCheckedAt = '2026-12-17';
/** The last day somebody checked these prices with Atlas Cloud's price calculator. It needs a key. */
const atlasCloudPricesCheckedAt = '2026-12-28';
export const atlasCloudPricingUrl = 'https://www.atlascloud.ai/pricing/models';
const atlasCloudModelUrl = (upstream: string) => `https://www.atlascloud.ai/models/${upstream}`;

const regionUnknown = 'No region-specific tariff or inference/storage residency was verified.';
const usResidencyNote =
  'Atlas Cloud documents US-hosted inference ("all data and servers are located in the United States only"). Storage residency, logs, retention, and ZDR remain unestablished at the public catalog level.';

const seedance25InputNote =
  'With a video input, at least two seconds of input count for every three seconds of output.';

const src = (url: string, note?: string): Source => ({
  url,
  checkedAt: atlasCloudCheckedAt,
  ...(note ? { note } : {}),
});

const dur = (min: number, max: number): number[] =>
  Array.from({ length: max - min + 1 }, (_, i) => min + i);

type PublishedOutputRate = NonNullable<RoutePublishedPricing['outputRates']>[number];

const fixedRates = (
  unit: Rate['unit'],
  entries: ReadonlyArray<readonly [resolution: string, usdMicros: number]>,
  options: { operation?: Operation; note?: string } = {},
): Rate[] =>
  entries.map(([resolution, usdMicros]) => ({
    resolution,
    unit,
    usdMicros,
    ...(options.operation ? { operation: options.operation } : {}),
    ...(options.note ? { note: options.note } : {}),
  }));

const seedreamFlashRates = [
  ...fixedRates('image', [['1K', 19_800]], {
    note: 'Atlas Cloud delivers 1K at the 1.5K size, 1536x1536 for a square image. The price is the same.',
  }),
  ...fixedRates('image', [
    ['1.5K', 19_800],
    ['2K', 19_800],
  ]),
];

const qwenImageRates = [
  ...fixedRates(
    'image',
    [
      ['1K', 40_000],
      ['2K', 75_000],
    ],
    { operation: 'text-to-image' },
  ),
  ...fixedRates(
    'image',
    [
      ['1K', 40_000],
      ['2K', 40_000],
    ],
    { operation: 'image-edit' },
  ),
];

const approxRates = (
  unit: Rate['unit'],
  entries: ReadonlyArray<readonly [resolution: string, usdMicros: number]>,
  note: string,
  quality?: PublishedOutputRate['quality'],
): PublishedOutputRate[] =>
  entries.map(([resolution, usdMicros]) => ({
    resolution,
    unit,
    usdMicros,
    approximate: true,
    note,
    ...(quality ? { quality } : {}),
  }));

const tariff = (
  summary: string,
  url: string,
  conditions: string[],
  outputRates?: PublishedOutputRate[],
  regional = false,
): RoutePublishedPricing => ({
  summary,
  source: { url, checkedAt: atlasCloudPricesCheckedAt },
  conditions: regional ? conditions : [...conditions, regionUnknown],
  ...(outputRates?.length ? { outputRates } : {}),
});

/**
 * Additional Atlas Cloud deployments beyond the default `atlascloud-undisclosed`
 * (which is auto-created by `data.ts` from `providers` + `providerEndpoints`).
 */
export const atlasCloudDeployments: Deployment[] = [
  {
    id: 'atlascloud-us',
    providerId: 'atlascloud',
    name: 'Atlas Cloud · US-hosted',
    endpointRegion: 'undisclosed',
    scope: 'regional',
    processingRegions: ['US'],
    storageRegions: null,
    endpointTemplate: 'https://api.atlascloud.ai/api/v1',
    credentialEnv: 'ATLASCLOUD_API_KEY',
    source: src(
      'https://www.atlascloud.ai/models/bytedance/seedance-2.5-us/text-to-video',
      'Dedicated US-hosted Seedance 2.0/2.5 endpoints on Atlas Cloud ("all data and servers are located in the United States only"). Uses the global api.atlascloud.ai hostname with standard ATLASCLOUD_API_KEY; endpoint termination region, storage residency, and ZDR remain unestablished.',
    ),
  },
  {
    id: 'atlascloud-developer-undisclosed',
    providerId: 'atlascloud',
    name: 'Atlas Cloud · Developer Tier · Region undisclosed',
    endpointRegion: 'undisclosed',
    scope: 'undisclosed',
    processingRegions: null,
    storageRegions: null,
    endpointTemplate: 'https://api.atlascloud.ai/api/v1',
    credentialEnv: 'ATLASCLOUD_API_KEY',
    source: src(
      atlasCloudPricingUrl,
      'Atlas Cloud discounted -developer tier endpoints using standard ATLASCLOUD_API_KEY. Processing and storage regions have not been qualified.',
    ),
  },
  {
    id: 'atlascloud-ultra-undisclosed',
    providerId: 'atlascloud',
    name: 'Atlas Cloud · Ultra Tier · Region undisclosed',
    endpointRegion: 'undisclosed',
    scope: 'undisclosed',
    processingRegions: null,
    storageRegions: null,
    endpointTemplate: 'https://api.atlascloud.ai/api/v1',
    credentialEnv: 'ATLASCLOUD_API_KEY',
    source: src(
      atlasCloudModelUrl('google/nano-banana-pro/text-to-image-ultra'),
      'Atlas Cloud -ultra tier endpoints (4K+ Nano Banana Pro) using standard ATLASCLOUD_API_KEY. Processing and storage regions have not been qualified.',
    ),
  },
];

interface AtlasRouteSpec {
  modelId: string;
  deploymentId?: string;
  upstreamModelId: string;
  upstreamEndpoints?: Partial<Record<Operation, string>>;
  providerModelName?: string;
  operations: Operation[];
  resolutions: string[];
  durations?: number[];
  operationCapabilities?: Partial<Record<Operation, RouteOperationCapabilities>>;
  liveVerification?: Route['liveVerification'];
  rates: Rate[];
  publishedPricing: RoutePublishedPricing;
  pricingNote: string;
  sourceUrl?: string;
  sourceNote: string;
  pricingUrl?: string;
}

function makeRoute(spec: AtlasRouteSpec): Route {
  const deploymentId = spec.deploymentId ?? 'atlascloud-undisclosed';
  const primaryEndpoint = spec.upstreamEndpoints?.[spec.operations[0]!] ?? spec.upstreamModelId;
  const sourceUrl = spec.sourceUrl ?? atlasCloudModelUrl(primaryEndpoint);
  const pricingUrl = spec.pricingUrl ?? atlasCloudPricingUrl;
  return {
    id: `${deploymentId}/${spec.modelId.replace('/', '-')}`,
    modelId: spec.modelId,
    deploymentId,
    upstreamModelId: spec.upstreamModelId,
    ...(spec.upstreamEndpoints ? { upstreamEndpoints: spec.upstreamEndpoints } : {}),
    ...(spec.providerModelName ? { providerModelName: spec.providerModelName } : {}),
    operations: spec.operations,
    resolutions: spec.resolutions,
    durations: spec.durations ?? [],
    ...(spec.operationCapabilities ? { operationCapabilities: spec.operationCapabilities } : {}),
    fidelity: 'unknown',
    adapter: 'atlascloud',
    status: spec.liveVerification ? 'live-verified' : 'documented',
    ...(spec.liveVerification ? { liveVerification: spec.liveVerification } : {}),
    rates: spec.rates,
    publishedPricing: spec.publishedPricing,
    pricingSource: src(pricingUrl, spec.pricingNote),
    source: src(sourceUrl, spec.sourceNote),
  };
}

const seedance25Ops: Operation[] = [
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];
const genVideoOps: Operation[] = ['text-to-video', 'image-to-video', 'reference-to-video'];
const basicVideoOps: Operation[] = ['text-to-video', 'image-to-video'];
const imgOps: Operation[] = ['text-to-image', 'image-edit'];

function gptImageRoute(options: {
  modelId: string;
  deploymentId?: string;
  upstreamBase: string;
  providerModelName: string;
  tierLabel: string;
  textIn: string;
  imageIn: string;
  imageOut: string;
  reasoningNote?: string;
  lowMicros: readonly [number, number, number];
  mediumMicros: readonly [number, number, number];
  highMicros?: readonly [number, number, number];
  family: '2' | '2.5' | '2.6';
}): Route {
  const t2i = `${options.upstreamBase}/text-to-image`;
  const edit = `${options.upstreamBase}/edit`;
  const noteSuffix = `at ${options.imageOut}/1M image output tokens on Atlas Cloud (${options.tierLabel}); prompt, reasoning, and reference image tokens add cost.`;
  const pubRates: PublishedOutputRate[] = [
    ...approxRates(
      'image',
      [
        ['1K', options.mediumMicros[0]],
        ['2K', options.mediumMicros[1]],
        ['4K', options.mediumMicros[2]],
      ],
      `Medium-quality canonical image-output token equivalent ${noteSuffix}`,
      'medium',
    ),
    ...approxRates(
      'image',
      [
        ['1K', options.lowMicros[0]],
        ['2K', options.lowMicros[1]],
        ['4K', options.lowMicros[2]],
      ],
      `Low-quality canonical image-output token equivalent ${noteSuffix}`,
      'low',
    ),
    ...(options.highMicros
      ? approxRates(
          'image',
          [
            ['1K', options.highMicros[0]],
            ['2K', options.highMicros[1]],
            ['4K', options.highMicros[2]],
          ],
          `High-quality canonical image-output token equivalent ${noteSuffix}`,
          'high',
        )
      : []),
  ];
  return makeRoute({
    modelId: options.modelId,
    deploymentId: options.deploymentId,
    upstreamModelId: options.upstreamBase,
    upstreamEndpoints: { 'text-to-image': t2i, 'image-edit': edit },
    providerModelName: options.providerModelName,
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: [],
    publishedPricing: tariff(
      `Token-billed (${options.tierLabel}): ${options.textIn}/1M text input; ${options.imageIn}/1M image input; ${options.imageOut}/1M image output${options.reasoningNote ? `; ${options.reasoningNote}` : ''}.`,
      atlasCloudPricingUrl,
      [
        'Atlas Cloud bills image token usage per size, quality, prompt length, and reference images; managed quotes reserve a conservative upper bound.',
        ...(options.reasoningNote
          ? [
              'Our estimate counts 8,192 text output tokens per image ($0.053), like the holds on Atlas Cloud’s own page. We have not seen a final Atlas Cloud bill for this model yet, and it may be lower.',
            ]
          : []),
        'Live execution and billing reconciliation remain unverified.',
      ],
      pubRates,
    ),
    pricingNote: `Published Atlas Cloud ${options.tierLabel} GPT Image token tariff (${options.textIn}/1M text in, ${options.imageIn}/1M image in, ${options.imageOut}/1M image out). Managed requests reserve a conservative ceiling.`,
    sourceNote: `Documented Atlas Cloud ${options.providerModelName} async image endpoints (${t2i}, ${edit}). Live execution remains unverified.`,
  });
}

export const atlasCloudRoutes: Route[] = [
  // =========================================================================
  // 1. VIDEO — Seedance 2.x (Token-billed, 7 routes: 5 standard + 2 US)
  // =========================================================================
  makeRoute({
    modelId: 'bytedance/seedance-2.5',
    upstreamModelId: 'bytedance/seedance-2.5',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.5/text-to-video',
      'image-to-video': 'bytedance/seedance-2.5/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.5/reference-to-video',
      'video-edit': 'bytedance/seedance-2.5/reference-to-video',
      'video-extend': 'bytedance/seedance-2.5/reference-to-video',
    },
    providerModelName: 'Seedance 2.5',
    operations: [...seedance25Ops],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(4, 30),
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    rates: [],
    publishedPricing: tariff(
      'Token-billed postpaid (-25% off official): $13.040625/1M video tokens (480p/720p), $14.3446875/1M (1080p), $7.80/1M with reference video ($8.58/1M at 1080p).',
      atlasCloudPricingUrl,
      [
        'Worked per-second examples without reference video: ~$0.1310/s (480p), ~$0.2817/s (720p), ~$0.6972/s (1080p).',
        seedance25InputNote,
        'Supports draft mode (480p preview returning draft_id) and draft finalization via bytedance/seedance-2.5/draft-complete.',
        'Video-edit and video-extend route through bytedance/seedance-2.5/reference-to-video with omni_reference_task_type.',
      ],
      approxRates(
        'output-second',
        [
          ['480p', 130_980],
          ['720p', 281_678],
          ['1080p', 697_152],
        ],
        'Atlas Cloud worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.5 postpaid video-token tariff ($13.040625/1M at 480p/720p, $14.3446875/1M at 1080p, $7.80/1M with video input or $8.58/1M at 1080p). Settled from reported completion_tokens.',
    sourceNote:
      'Documented Atlas Cloud Seedance 2.5 async video endpoints including omni reference/edit/extend and draft-complete. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.5',
    deploymentId: 'atlascloud-us',
    upstreamModelId: 'bytedance/seedance-2.5-us',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.5-us/text-to-video',
      'image-to-video': 'bytedance/seedance-2.5-us/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.5-us/reference-to-video',
      'video-edit': 'bytedance/seedance-2.5-us/reference-to-video',
      'video-extend': 'bytedance/seedance-2.5-us/reference-to-video',
    },
    providerModelName: 'Seedance 2.5 US',
    operations: [...seedance25Ops],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(4, 30),
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    rates: [],
    publishedPricing: tariff(
      'US-hosted token-billed postpaid: $19.26/1M video tokens (480p/720p), $21.186/1M (1080p), $11.52/1M with reference video ($12.672/1M at 1080p).',
      atlasCloudPricingUrl,
      [
        'Worked per-second examples without reference video: ~$0.1934/s (480p), ~$0.4160/s (720p), ~$1.0296/s (1080p).',
        seedance25InputNote,
        'Draft mode and draft-complete are not supported on the US-hosted endpoint.',
        usResidencyNote,
      ],
      approxRates(
        'output-second',
        [
          ['480p', 193_447],
          ['720p', 416_016],
          ['1080p', 1_029_640],
        ],
        'Atlas Cloud US-hosted worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
      true,
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.5 US postpaid video-token tariff ($19.26/1M at 480p/720p, $21.186/1M at 1080p, $11.52/1M with video input or $12.672/1M at 1080p). Settled from reported completion_tokens.',
    sourceNote:
      'Documented Atlas Cloud US-hosted Seedance 2.5 endpoints ("all data and servers are located in the United States only"). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.5-flash',
    upstreamModelId: 'bytedance/seedance-2.5-flash',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.5-flash/text-to-video',
      'image-to-video': 'bytedance/seedance-2.5-flash/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.5-flash/reference-to-video',
      'video-edit': 'bytedance/seedance-2.5-flash/reference-to-video',
      'video-extend': 'bytedance/seedance-2.5-flash/reference-to-video',
    },
    providerModelName: 'Seedance 2.5 Flash',
    operations: [...seedance25Ops],
    resolutions: ['480p', '720p'],
    durations: dur(4, 30),
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    rates: [],
    publishedPricing: tariff(
      'Token-billed postpaid (-30% off official): $7.84/1M video tokens (480p/720p), $4.816/1M with reference video.',
      atlasCloudPricingUrl,
      [
        'Worked per-second examples without reference video: ~$0.0787/s (480p), ~$0.1693/s (720p).',
        seedance25InputNote,
        'Video-edit and video-extend route through bytedance/seedance-2.5-flash/reference-to-video with omni_reference_task_type.',
      ],
      approxRates(
        'output-second',
        [
          ['480p', 78_745],
          ['720p', 169_344],
        ],
        'Atlas Cloud worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.5 Flash postpaid video-token tariff ($7.84/1M at 480p/720p, $4.816/1M with video input). Settled from reported completion_tokens.',
    sourceNote:
      'Documented Atlas Cloud Seedance 2.5 Flash async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.0',
    upstreamModelId: 'bytedance/seedance-2.0',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.0/text-to-video',
      'image-to-video': 'bytedance/seedance-2.0/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.0/reference-to-video',
    },
    providerModelName: 'Seedance 2.0',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p', '4K'],
    durations: dur(4, 15),
    rates: [],
    publishedPricing: tariff(
      'Token-billed postpaid (-25% off official): $8.40/1M video tokens (480p/720p), $9.24/1M (1080p), $4.80/1M (4K), $5.16/1M with reference video ($5.676/1M at 1080p, $2.9486/1M at 4K).',
      atlasCloudPricingUrl,
      [
        'Worked per-second examples without reference video: ~$0.0844/s (480p), ~$0.1814/s (720p), ~$0.4491/s (1080p), ~$0.9331/s (4K).',
      ],
      approxRates(
        'output-second',
        [
          ['480p', 84_370],
          ['720p', 181_440],
          ['1080p', 449_064],
          ['4K', 933_120],
        ],
        'Atlas Cloud worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.0 postpaid video-token tariff ($8.40/1M at 480p/720p, $9.24/1M at 1080p, $4.80/1M at 4K, $5.16/1M with video input, $5.676/1M at 1080p or $2.9486/1M at 4K).',
    sourceNote:
      'Documented Atlas Cloud Seedance 2.0 async video endpoints (480p–4K). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.0',
    deploymentId: 'atlascloud-us',
    upstreamModelId: 'bytedance/seedance-2.0-us',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.0-us/text-to-video',
      'image-to-video': 'bytedance/seedance-2.0-us/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.0-us/reference-to-video',
    },
    providerModelName: 'Seedance 2.0 US',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p', '4K'],
    durations: dur(4, 15),
    rates: [],
    publishedPricing: tariff(
      'US-hosted token-billed postpaid: $12.60/1M video tokens (480p/720p), $13.86/1M (1080p), $7.0326/1M (4K), $7.74/1M with reference video ($8.514/1M at 1080p, $4.32/1M at 4K).',
      atlasCloudPricingUrl,
      [
        'Worked per-second examples without reference video: ~$0.1266/s (480p), ~$0.2722/s (720p), ~$0.6736/s (1080p), ~$1.3671/s (4K).',
        usResidencyNote,
      ],
      approxRates(
        'output-second',
        [
          ['480p', 126_554],
          ['720p', 272_160],
          ['1080p', 673_596],
          ['4K', 1_367_129],
        ],
        'Atlas Cloud US-hosted worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
      true,
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.0 US postpaid video-token tariff ($12.60/1M at 480p/720p, $13.86/1M at 1080p, $7.0326/1M at 4K, $7.74/1M with video input, $8.514/1M at 1080p or $4.32/1M at 4K).',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-video',
      resolution: '480p',
      duration: 4,
    },
    sourceNote:
      'Atlas Cloud US-hosted Seedance 2.0 endpoints ("all data and servers are located in the United States only"); live-verified on 2026-12-17 for 480p 4s 16:9 text-to-video (authoritative price & completion_tokens settled); image-to-video, reference-to-video, higher resolutions, and longer durations remain documented.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.0-fast',
    upstreamModelId: 'bytedance/seedance-2.0-fast',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.0-fast/text-to-video',
      'image-to-video': 'bytedance/seedance-2.0-fast/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.0-fast/reference-to-video',
    },
    providerModelName: 'Seedance 2.0 Fast',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p'],
    durations: dur(4, 15),
    rates: [],
    publishedPricing: tariff(
      'Token-billed postpaid (-20% off official): $7.168/1M video tokens (480p/720p), $4.224/1M with reference video.',
      atlasCloudPricingUrl,
      ['Worked per-second examples without reference video: ~$0.0720/s (480p), ~$0.1548/s (720p).'],
      approxRates(
        'output-second',
        [
          ['480p', 71_995],
          ['720p', 154_829],
        ],
        'Atlas Cloud worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.0 Fast postpaid video-token tariff ($7.168/1M at 480p/720p, $4.224/1M with video input).',
    sourceNote:
      'Documented Atlas Cloud Seedance 2.0 Fast async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-2.0-mini',
    upstreamModelId: 'bytedance/seedance-2.0-mini',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.0-mini/text-to-video',
      'image-to-video': 'bytedance/seedance-2.0-mini/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.0-mini/reference-to-video',
    },
    providerModelName: 'Seedance 2.0 Mini',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p'],
    durations: dur(4, 15),
    rates: [],
    publishedPricing: tariff(
      'Token-billed postpaid (-20% off official): $4.48/1M video tokens (480p/720p), $2.688/1M with reference video.',
      atlasCloudPricingUrl,
      ['Worked per-second examples without reference video: ~$0.0450/s (480p), ~$0.0968/s (720p).'],
      approxRates(
        'output-second',
        [
          ['480p', 44_997],
          ['720p', 96_768],
        ],
        'Atlas Cloud worked example without reference video. Actual billing uses reported completion_tokens.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance 2.0 Mini postpaid video-token tariff ($4.48/1M at 480p/720p, $2.688/1M with video input).',
    sourceNote:
      'Documented Atlas Cloud Seedance 2.0 Mini async video endpoints. Live execution remains unverified.',
  }),

  // =========================================================================
  // 2. VIDEO — Fixed & Composite Per-Second Routes (20 routes)
  // =========================================================================
  makeRoute({
    modelId: 'bytedance/seedance-1.0-pro',
    upstreamModelId: 'bytedance/seedance-v1-pro',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-v1-pro-t2v-1080p',
      'image-to-video': 'bytedance/seedance-v1-pro-i2v-1080p',
    },
    providerModelName: 'Seedance v1 Pro',
    operations: [...basicVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 12),
    rates: fixedRates('output-second', [
      ['480p', 21_960],
      ['720p', 46_800],
      ['1080p', 110_160],
    ]),
    publishedPricing: tariff(
      'Per output second: $0.02196 (480p), $0.0468 (720p), $0.11016 (1080p).',
      atlasCloudPricingUrl,
      [
        'Adapter routes dynamically across bytedance/seedance-v1-pro-{t2v,i2v}-{480p,720p,1080p} endpoints by operation and resolution.',
      ],
      fixedRates('output-second', [
        ['480p', 21_960],
        ['720p', 46_800],
        ['1080p', 110_160],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance v1 Pro per-second tariff ($0.02196 / $0.0468 / $0.11016 across 480p / 720p / 1080p).',
    sourceUrl: atlasCloudModelUrl('bytedance/seedance-v1-pro-t2v-1080p'),
    sourceNote:
      'Documented Atlas Cloud Seedance v1 Pro endpoints (bytedance/seedance-v1-pro-{t2v,i2v}-{480p,720p,1080p}). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedance-1.0-pro-fast',
    upstreamModelId: 'bytedance/seedance-v1-pro-fast',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-v1-pro-fast/text-to-video',
      'image-to-video': 'bytedance/seedance-v1-pro-fast/image-to-video',
    },
    providerModelName: 'Seedance v1 Pro Fast',
    operations: [...basicVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 12),
    rates: fixedRates('output-second', [
      ['480p', 9_000],
      ['720p', 18_000],
      ['1080p', 43_200],
    ]),
    publishedPricing: tariff(
      'Per output second: $0.009 (480p), $0.018 (720p), $0.0432 (1080p).',
      atlasCloudPricingUrl,
      ['Billed per generated output second across 480p, 720p, and 1080p.'],
      fixedRates('output-second', [
        ['480p', 9_000],
        ['720p', 18_000],
        ['1080p', 43_200],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Seedance v1 Pro Fast per-second tariff ($0.009 / $0.018 / $0.0432 across 480p / 720p / 1080p).',
    sourceNote:
      'Documented Atlas Cloud Seedance v1 Pro Fast async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'kling/kling-4.0',
    upstreamModelId: 'kwaivgi/kling-v4.0',
    upstreamEndpoints: {
      'text-to-video': 'kwaivgi/kling-v4.0/text-to-video',
      'image-to-video': 'kwaivgi/kling-v4.0/image-to-video',
      'reference-to-video': 'kwaivgi/kling-v4.0/reference-to-video',
      'video-edit': 'kwaivgi/kling-v4.0/video-edit',
    },
    providerModelName: 'Kling Video 4.0',
    operations: ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'],
    resolutions: ['720p', '1080p', '4K'],
    durations: dur(3, 30),
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['720p', 118_378],
          ['1080p', 177_190],
          ['4K', 413_946],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 118_378],
          ['1080p', 177_190],
          ['4K', 413_946],
        ],
        { operation: 'image-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 118_378],
          ['1080p', 177_190],
          ['4K', 413_946],
        ],
        { operation: 'reference-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 141_752],
          ['1080p', 212_628],
          ['4K', 496_132],
        ],
        { operation: 'video-edit' },
      ),
    ],
    publishedPricing: tariff(
      'Per output second: $0.118378 (720p), $0.17719 (1080p), $0.413946 (4K); with a video input $0.141752 (720p), $0.212628 (1080p), $0.496132 (4K).',
      atlasCloudPricingUrl,
      [
        'Reference images add no charge. With a video input, half the rate is due for each second of input and output, and at least the full rate for the output.',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['720p', 118_378],
            ['1080p', 177_190],
            ['4K', 413_946],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 118_378],
            ['1080p', 177_190],
            ['4K', 413_946],
          ],
          { operation: 'image-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 118_378],
            ['1080p', 177_190],
            ['4K', 413_946],
          ],
          { operation: 'reference-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 141_752],
            ['1080p', 212_628],
            ['4K', 496_132],
          ],
          { operation: 'video-edit' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Kling 4.0 per-second tariff: $0.118378/$0.17719/$0.413946, or $0.141752/$0.212628/$0.496132 with a video input, across 720p/1080p/4K.',
    sourceNote:
      'Documented Atlas Cloud Kling Video 4.0 async endpoints (t2v, i2v, r2v, video-edit). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'kling/kling-4.0-flash',
    upstreamModelId: 'kwaivgi/kling-v4.0-flash',
    upstreamEndpoints: {
      'text-to-video': 'kwaivgi/kling-v4.0-flash/text-to-video',
      'image-to-video': 'kwaivgi/kling-v4.0-flash/image-to-video',
      'reference-to-video': 'kwaivgi/kling-v4.0-flash/reference-to-video',
      'video-edit': 'kwaivgi/kling-v4.0-flash/video-edit',
    },
    providerModelName: 'Kling Video 4.0 Flash',
    operations: ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'],
    resolutions: ['720p'],
    durations: dur(3, 20),
    rates: [
      ...fixedRates('output-second', [['720p', 85_722]], { operation: 'text-to-video' }),
      ...fixedRates('output-second', [['720p', 85_722]], { operation: 'image-to-video' }),
      ...fixedRates('output-second', [['720p', 85_722]], { operation: 'reference-to-video' }),
      ...fixedRates('output-second', [['720p', 114_296]], { operation: 'video-edit' }),
    ],
    publishedPricing: tariff(
      'Per output second at 720p: $0.085722; with a video input $0.114296.',
      atlasCloudPricingUrl,
      [
        'Reference images add no charge. With a video input, half the rate is due for each second of input and output, and at least the full rate for the output.',
      ],
      [
        ...fixedRates('output-second', [['720p', 85_722]], { operation: 'text-to-video' }),
        ...fixedRates('output-second', [['720p', 85_722]], { operation: 'image-to-video' }),
        ...fixedRates('output-second', [['720p', 85_722]], { operation: 'reference-to-video' }),
        ...fixedRates('output-second', [['720p', 114_296]], { operation: 'video-edit' }),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Kling 4.0 Flash per-second tariff: $0.085722/s, or $0.114296/s with a video input, at 720p.',
    sourceNote:
      'Documented Atlas Cloud Kling Video 4.0 Flash async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/happy-horse-1.1',
    upstreamModelId: 'alibaba/happyhorse-1.1',
    upstreamEndpoints: {
      'text-to-video': 'alibaba/happyhorse-1.1/text-to-video',
      'image-to-video': 'alibaba/happyhorse-1.1/image-to-video',
      'reference-to-video': 'alibaba/happyhorse-1.1/reference-to-video',
    },
    providerModelName: 'HappyHorse 1.1',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(3, 15),
    rates: fixedRates('output-second', [
      ['480p', 70_000],
      ['720p', 140_000],
      ['1080p', 180_000],
    ]),
    publishedPricing: tariff(
      'Per output second: $0.07 (480p), $0.14 (720p), $0.18 (1080p).',
      atlasCloudPricingUrl,
      ['Reference images in reference-to-video add no extra charge.'],
      fixedRates('output-second', [
        ['480p', 70_000],
        ['720p', 140_000],
        ['1080p', 180_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud HappyHorse 1.1 per-second tariff ($0.07 / $0.14 / $0.18 across 480p / 720p / 1080p).',
    sourceNote:
      'Documented Atlas Cloud HappyHorse 1.1 async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/happy-wan',
    upstreamModelId: 'alibaba/happywan',
    upstreamEndpoints: {
      'text-to-video': 'alibaba/happywan/text-to-video',
      'image-to-video': 'alibaba/happywan/image-to-video',
      'reference-to-video': 'alibaba/happywan/reference-to-video',
      'video-edit': 'alibaba/happywan/video-edit',
      'video-extend': 'alibaba/happywan/video-extend',
    },
    providerModelName: 'HappyWan',
    operations: [...seedance25Ops],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 45),
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    rates: fixedRates('output-second', [
      ['480p', 45_000],
      ['720p', 90_000],
      ['1080p', 180_000],
    ]),
    publishedPricing: tariff(
      'Per billable second (-10% off official): $0.045 (480p), $0.09 (720p), $0.18 (1080p).',
      atlasCloudPricingUrl,
      [
        'Video-edit follows input clip length; reference-to-video, video-edit, and video-extend reserve output + input video seconds.',
      ],
      fixedRates('output-second', [
        ['480p', 45_000],
        ['720p', 90_000],
        ['1080p', 180_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud HappyWan per-second tariff (-10%): $0.045 / $0.09 / $0.18 across 480p / 720p / 1080p.',
    sourceNote:
      'Documented Atlas Cloud HappyWan async video endpoints (t2v, i2v, r2v, edit, extend). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/happy-wan-prime',
    upstreamModelId: 'alibaba/happywan-prime',
    upstreamEndpoints: {
      'text-to-video': 'alibaba/happywan-prime/text-to-video',
      'image-to-video': 'alibaba/happywan-prime/image-to-video',
      'reference-to-video': 'alibaba/happywan-prime/reference-to-video',
      'video-edit': 'alibaba/happywan-prime/video-edit',
      'video-extend': 'alibaba/happywan-prime/video-extend',
    },
    providerModelName: 'HappyWan Prime',
    operations: [...seedance25Ops],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 45),
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    rates: fixedRates('output-second', [
      ['480p', 64_600],
      ['720p', 133_000],
      ['1080p', 266_000],
    ]),
    publishedPricing: tariff(
      'Per billable second (-5% off official): $0.0646 (480p), $0.133 (720p), $0.266 (1080p).',
      atlasCloudPricingUrl,
      [
        'Video-edit follows input clip length; reference-to-video, video-edit, and video-extend add 60% of the rate per input video second.',
      ],
      fixedRates('output-second', [
        ['480p', 64_600],
        ['720p', 133_000],
        ['1080p', 266_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud HappyWan Prime per-second tariff (-5%): $0.0646 / $0.133 / $0.266 across 480p / 720p / 1080p.',
    sourceNote:
      'Documented Atlas Cloud HappyWan Prime async video endpoints (t2v, i2v, r2v, edit, extend). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/wan-3.0',
    upstreamModelId: 'alibaba/wan-3.0',
    upstreamEndpoints: {
      'text-to-video': 'alibaba/wan-3.0/text-to-video',
      'image-to-video': 'alibaba/wan-3.0/image-to-video',
      'reference-to-video': 'alibaba/wan-3.0/reference-to-video',
    },
    providerModelName: 'Wan 3.0',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 30),
    rates: fixedRates('output-second', [
      ['480p', 40_000],
      ['720p', 80_000],
      ['1080p', 160_000],
    ]),
    publishedPricing: tariff(
      'Per billable second (-20% off official): $0.04 (480p), $0.08 (720p), $0.16 (1080p).',
      atlasCloudPricingUrl,
      [
        'Reference video seconds in reference-to-video are billed at the same resolution rate; reference images and audio are unbilled.',
      ],
      fixedRates('output-second', [
        ['480p', 40_000],
        ['720p', 80_000],
        ['1080p', 160_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Wan 3.0 per-second tariff (-20%): $0.04 / $0.08 / $0.16 across 480p / 720p / 1080p (plus reference video seconds).',
    sourceNote:
      'Documented Atlas Cloud Wan 3.0 async video endpoints (t2v, i2v, r2v). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/wan-3.0-prime',
    upstreamModelId: 'alibaba/wan-3.0-prime',
    upstreamEndpoints: {
      'text-to-video': 'alibaba/wan-3.0-prime/text-to-video',
      'image-to-video': 'alibaba/wan-3.0-prime/image-to-video',
      'reference-to-video': 'alibaba/wan-3.0-prime/reference-to-video',
    },
    providerModelName: 'Wan 3.0 Prime',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(2, 30),
    rates: fixedRates('output-second', [
      ['480p', 61_200],
      ['720p', 126_000],
      ['1080p', 252_000],
    ]),
    publishedPricing: tariff(
      'Per billable second (-10% off official): $0.0612 (480p), $0.126 (720p), $0.252 (1080p).',
      atlasCloudPricingUrl,
      [
        'Reference video seconds in reference-to-video are billed at the same resolution rate; reference images and audio are unbilled.',
      ],
      fixedRates('output-second', [
        ['480p', 61_200],
        ['720p', 126_000],
        ['1080p', 252_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Wan 3.0 Prime per-second tariff (-10%): $0.0612 / $0.126 / $0.252 across 480p / 720p / 1080p (plus reference video seconds).',
    sourceNote:
      'Documented Atlas Cloud Wan 3.0 Prime async video endpoints (t2v, i2v, r2v). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/h3',
    upstreamModelId: 'minimax/h3',
    upstreamEndpoints: {
      'text-to-video': 'minimax/h3/text-to-video',
      'image-to-video': 'minimax/h3/image-to-video',
      'reference-to-video': 'minimax/h3/reference-to-video',
    },
    providerModelName: 'MiniMax H3',
    operations: [...genVideoOps],
    resolutions: ['480p', '768p', '2K'],
    durations: dur(4, 15),
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['480p', 38_000],
          ['768p', 80_000],
          ['2K', 130_000],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['480p', 38_000],
          ['768p', 80_000],
          ['2K', 130_000],
        ],
        { operation: 'image-to-video' },
      ),
    ],
    publishedPricing: tariff(
      'Per output second: $0.038 (480p), $0.08 (768p), $0.13 (2K); prompt expansion +$0.117/request.',
      atlasCloudPricingUrl,
      [
        'Reference-to-video bills reference video seconds at the selected output resolution rate and adds $0.04 per reference image beyond the first five.',
      ],
      fixedRates('output-second', [
        ['480p', 38_000],
        ['768p', 80_000],
        ['2K', 130_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 tariff: $0.038/s (480p), $0.08/s (768p), $0.13/s (2K), +$0.117 prompt expansion, +$0.04/ref image after 5.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 async video endpoints (480P, 768P, 2K). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/h3',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'minimax/h3-developer',
    upstreamEndpoints: {
      'text-to-video': 'minimax/h3-developer/text-to-video',
      'image-to-video': 'minimax/h3-developer/image-to-video',
      'reference-to-video': 'minimax/h3-developer/reference-to-video',
    },
    providerModelName: 'MiniMax H3 (Developer)',
    operations: [...genVideoOps],
    resolutions: ['480p', '768p'],
    durations: dur(4, 15),
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['480p', 15_000],
          ['768p', 24_000],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['480p', 15_000],
          ['768p', 24_000],
        ],
        { operation: 'image-to-video' },
      ),
    ],
    publishedPricing: tariff(
      'Developer tier (-70%): $0.015/s (480p), $0.024/s (768p); prompt expansion +$0.0351/request.',
      atlasCloudPricingUrl,
      [
        '5s 768p default clip is $0.12 ($0.1551 with prompt expansion). Reference-to-video is calculated from inputs (adds reference video seconds at resolution rate and $0.012 per image beyond five).',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['480p', 15_000],
            ['768p', 24_000],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['480p', 15_000],
            ['768p', 24_000],
          ],
          { operation: 'image-to-video' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 Developer tier (-70%): $0.015/s (480p), $0.024/s (768p), +$0.0351 prompt expansion.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 Developer async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/h3-max',
    upstreamModelId: 'minimax/h3-max',
    upstreamEndpoints: {
      'text-to-video': 'minimax/h3-max/text-to-video',
      'image-to-video': 'minimax/h3-max/image-to-video',
      'reference-to-video': 'minimax/h3-max/reference-to-video',
    },
    providerModelName: 'MiniMax H3 Max',
    operations: [...genVideoOps],
    resolutions: ['480p', '768p'],
    durations: dur(5, 15),
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['480p', 47_500],
          ['768p', 76_000],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['480p', 47_500],
          ['768p', 76_000],
        ],
        { operation: 'image-to-video' },
      ),
    ],
    publishedPricing: tariff(
      'Per output second (-5% off official): $0.0475 (480p), $0.076 (768p); prompt expansion +$0.11115/request.',
      atlasCloudPricingUrl,
      [
        '5s 768p default clip is $0.38 ($0.49115 with prompt expansion). Reference-to-video is calculated from inputs (adds $0.052535 (480p) or $0.13585 (768p) per reference video second and $0.0703 per image beyond two).',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['480p', 47_500],
            ['768p', 76_000],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['480p', 47_500],
            ['768p', 76_000],
          ],
          { operation: 'image-to-video' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 Max tariff (-5%): $0.0475/s (480p), $0.076/s (768p), +$0.11115 prompt expansion.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 Max async video endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/gemini-omni-1.2-flash',
    upstreamModelId: 'google/gemini-omni-1.2-flash',
    upstreamEndpoints: {
      'text-to-video': 'google/gemini-omni-1.2-flash/text-to-video',
      'image-to-video': 'google/gemini-omni-1.2-flash/image-to-video',
      'reference-to-video': 'google/gemini-omni-1.2-flash/reference-to-video',
      'video-edit': 'google/gemini-omni-1.2-flash/video-edit',
      'video-extend': 'google/gemini-omni-1.2-flash/video-extend',
    },
    providerModelName: 'Gemini Omni 1.2 Flash',
    operations: [...seedance25Ops],
    resolutions: ['720p', '1080p', '4K'],
    durations: dur(3, 15),
    operationCapabilities: {
      'video-edit': { durations: [], resolutions: [] },
      'video-extend': { durations: dur(3, 10) },
    },
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['720p', 59_635],
          ['1080p', 87_437],
          ['4K', 170_842],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 59_635],
          ['1080p', 87_437],
          ['4K', 170_842],
        ],
        { operation: 'image-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 59_635],
          ['1080p', 87_437],
          ['4K', 170_842],
        ],
        { operation: 'video-extend' },
      ),
    ],
    publishedPricing: tariff(
      'Per output second (-20% off official): $0.0596352 (720p), $0.0874368 (1080p), $0.1708416 (4K).',
      atlasCloudPricingUrl,
      [
        'Each frame or reference image adds $0.001344, and each reference video clip $0.02088.',
        'Video-edit preserves source clip length and resolution (calculated from inputs); video-extend supports 3–10 seconds. Both add $0.00696 per second of the source video.',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['720p', 59_635],
            ['1080p', 87_437],
            ['4K', 170_842],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 59_635],
            ['1080p', 87_437],
            ['4K', 170_842],
          ],
          { operation: 'image-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 59_635],
            ['1080p', 87_437],
            ['4K', 170_842],
          ],
          { operation: 'reference-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 59_635],
            ['1080p', 87_437],
            ['4K', 170_842],
          ],
          { operation: 'video-extend' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Gemini Omni 1.2 Flash per-second tariff (-20%): $0.0596352 (720p), $0.0874368 (1080p), $0.1708416 (4K), plus image and video input surcharges.',
    sourceNote:
      'Documented Atlas Cloud Gemini Omni 1.2 Flash async video endpoints (t2v, i2v, r2v, edit, extend). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/gemini-omni-1.1-flash',
    upstreamModelId: 'google/gemini-omni-1.1-flash',
    upstreamEndpoints: {
      'text-to-video': 'google/gemini-omni-1.1-flash/text-to-video',
      'image-to-video': 'google/gemini-omni-1.1-flash/image-to-video',
      'reference-to-video': 'google/gemini-omni-1.1-flash/reference-to-video',
      'video-edit': 'google/gemini-omni-1.1-flash/video-edit',
      'video-extend': 'google/gemini-omni-1.1-flash/video-extend',
    },
    providerModelName: 'Gemini Omni 1.1 Flash',
    operations: [...seedance25Ops],
    resolutions: ['720p', '1080p', '4K'],
    durations: dur(3, 10),
    operationCapabilities: {
      'video-edit': { durations: [], resolutions: [] },
    },
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['720p', 99_000],
          ['1080p', 144_000],
          ['4K', 279_000],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 99_000],
          ['1080p', 144_000],
          ['4K', 279_000],
        ],
        { operation: 'image-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 99_000],
          ['1080p', 144_000],
          ['4K', 279_000],
        ],
        { operation: 'video-extend' },
      ),
    ],
    publishedPricing: tariff(
      'Per output second (-10% off official): $0.099 (720p), $0.144 (1080p), $0.279 (4K).',
      atlasCloudPricingUrl,
      [
        'Reference-to-video adds $0.001512 per applied reference image and $0.02349 per applied reference video clip.',
        'Video-edit preserves source clip length and resolution (calculated from inputs). Video-edit and video-extend add $0.00783 per second of the source video.',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['720p', 99_000],
            ['1080p', 144_000],
            ['4K', 279_000],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 99_000],
            ['1080p', 144_000],
            ['4K', 279_000],
          ],
          { operation: 'image-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 99_000],
            ['1080p', 144_000],
            ['4K', 279_000],
          ],
          { operation: 'reference-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 99_000],
            ['1080p', 144_000],
            ['4K', 279_000],
          ],
          { operation: 'video-extend' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Gemini Omni 1.1 Flash per-second tariff (-10%): $0.099 (720p), $0.144 (1080p), $0.279 (4K), plus reference and source video surcharges.',
    sourceNote:
      'Documented Atlas Cloud Gemini Omni 1.1 Flash async video endpoints (t2v, i2v, r2v, edit, extend). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bfl/flux-3-video',
    upstreamModelId: 'black-forest-labs/flux-3',
    upstreamEndpoints: {
      'text-to-video': 'black-forest-labs/flux-3/text-to-video',
      'image-to-video': 'black-forest-labs/flux-3/image-to-video',
      'video-edit': 'black-forest-labs/flux-3/edit-video',
      'video-extend': 'black-forest-labs/flux-3/extend-video',
    },
    providerModelName: 'FLUX 3 Video',
    operations: ['text-to-video', 'image-to-video', 'video-edit', 'video-extend'],
    resolutions: ['720p', '1080p'],
    durations: dur(5, 20),
    operationCapabilities: {
      'video-edit': {
        resolutions: [],
        durations: [],
        publishedPricing: tariff(
          'Video edit: $0.033 per input video second.',
          atlasCloudPricingUrl,
          ['Preserves source clip duration (up to 15s).'],
          [{ resolution: '', operation: 'video-edit', unit: 'output-second', usdMicros: 33_000 }],
        ),
      },
      'video-extend': {
        publishedPricing: tariff(
          'Video extend: $0.451/s (720p), $0.583/s (1080p).',
          atlasCloudPricingUrl,
          ['Billed per output extension second across 5–20 seconds.'],
          fixedRates(
            'output-second',
            [
              ['720p', 451_000],
              ['1080p', 583_000],
            ],
            { operation: 'video-extend' },
          ),
        ),
      },
    },
    rates: [
      ...fixedRates(
        'output-second',
        [
          ['720p', 187_000],
          ['1080p', 319_000],
        ],
        { operation: 'text-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 187_000],
          ['1080p', 319_000],
        ],
        { operation: 'image-to-video' },
      ),
      ...fixedRates(
        'output-second',
        [
          ['720p', 451_000],
          ['1080p', 583_000],
        ],
        { operation: 'video-extend' },
      ),
      { resolution: '', operation: 'video-edit', unit: 'output-second', usdMicros: 33_000 },
    ],
    publishedPricing: tariff(
      'Per output second: t2v/i2v $0.187 (720p), $0.319 (1080p); video-extend $0.451 (720p), $0.583 (1080p); video-edit $0.033/s.',
      atlasCloudPricingUrl,
      [
        'Image-to-video with both firstFrame and lastFrame routes to black-forest-labs/flux-3/first-last-frame-to-video at the same per-second rate.',
      ],
      [
        ...fixedRates(
          'output-second',
          [
            ['720p', 187_000],
            ['1080p', 319_000],
          ],
          { operation: 'text-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 187_000],
            ['1080p', 319_000],
          ],
          { operation: 'image-to-video' },
        ),
        ...fixedRates(
          'output-second',
          [
            ['720p', 451_000],
            ['1080p', 583_000],
          ],
          { operation: 'video-extend' },
        ),
        { resolution: '', operation: 'video-edit', unit: 'output-second', usdMicros: 33_000 },
      ],
    ),
    pricingNote:
      'Published Atlas Cloud FLUX 3 Video tariff: $0.187/$0.319/s (t2v/i2v), $0.451/$0.583/s (extend), $0.033/s (edit).',
    sourceNote:
      'Documented Atlas Cloud FLUX 3 Video async endpoints (t2v, i2v, first-last-frame, edit-video, extend-video). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-video-1.5',
    upstreamModelId: 'xai/grok-imagine-video-v1.5',
    upstreamEndpoints: {
      'text-to-video': 'xai/grok-imagine-video-v1.5/text-to-video',
      'image-to-video': 'xai/grok-imagine-video-v1.5/image-to-video',
      'reference-to-video': 'xai/grok-imagine-video-v1.5/reference-to-video',
    },
    providerModelName: 'Grok Imagine Video v1.5',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(1, 15),
    operationCapabilities: {
      'reference-to-video': { resolutions: ['480p', '720p'] },
    },
    rates: [
      ...fixedRates('output-second', [
        ['480p', 88_000],
        ['720p', 154_000],
      ]),
      ...fixedRates('output-second', [['1080p', 275_000]], { operation: 'text-to-video' }),
      ...fixedRates('output-second', [['1080p', 275_000]], { operation: 'image-to-video' }),
    ],
    publishedPricing: tariff(
      'Per output second: $0.088 (480p), $0.154 (720p), $0.275 (1080p on t2v/i2v); +$0.011 per input image.',
      atlasCloudPricingUrl,
      ['Reference-to-video supports 480p and 720p (up to 7 reference images).'],
      [
        ...fixedRates('output-second', [
          ['480p', 88_000],
          ['720p', 154_000],
        ]),
        ...fixedRates('output-second', [['1080p', 275_000]], { operation: 'text-to-video' }),
        ...fixedRates('output-second', [['1080p', 275_000]], { operation: 'image-to-video' }),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Video v1.5 per-second tariff ($0.088 / $0.154 / $0.275 across 480p / 720p / 1080p; R2V capped at 720p).',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Video v1.5 async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-video-1.5',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'xai/grok-imagine-video-v1.5-developer',
    upstreamEndpoints: {
      'text-to-video': 'xai/grok-imagine-video-v1.5-developer/text-to-video',
      'image-to-video': 'xai/grok-imagine-video-v1.5-developer/image-to-video',
      'reference-to-video': 'xai/grok-imagine-video-v1.5-developer/reference-to-video',
    },
    providerModelName: 'Grok Imagine Video v1.5 (Developer)',
    operations: [...genVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(1, 15),
    operationCapabilities: {
      'reference-to-video': { resolutions: ['480p', '720p'] },
    },
    rates: [
      ...fixedRates('output-second', [
        ['480p', 28_000],
        ['720p', 49_000],
      ]),
      ...fixedRates('output-second', [['1080p', 87_500]], { operation: 'text-to-video' }),
      ...fixedRates('output-second', [['1080p', 87_500]], { operation: 'image-to-video' }),
    ],
    publishedPricing: tariff(
      'Developer tier (-65%): $0.028/s (480p), $0.049/s (720p), $0.0875/s (1080p on t2v/i2v); +$0.0035 per input image.',
      atlasCloudPricingUrl,
      ['Reference-to-video supports 480p and 720p (up to 7 reference images).'],
      [
        ...fixedRates('output-second', [
          ['480p', 28_000],
          ['720p', 49_000],
        ]),
        ...fixedRates('output-second', [['1080p', 87_500]], { operation: 'text-to-video' }),
        ...fixedRates('output-second', [['1080p', 87_500]], { operation: 'image-to-video' }),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Video v1.5 Developer tariff (-65%): $0.028 / $0.049 / $0.0875/s across 480p / 720p / 1080p.',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Video v1.5 Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-video-1.5-lite',
    upstreamModelId: 'xai/grok-imagine-video-v1.5-lite',
    upstreamEndpoints: {
      'text-to-video': 'xai/grok-imagine-video-v1.5-lite/text-to-video',
      'image-to-video': 'xai/grok-imagine-video-v1.5-lite/image-to-video',
    },
    providerModelName: 'Grok Imagine Video v1.5 Lite',
    operations: [...basicVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(1, 15),
    rates: fixedRates('output-second', [
      ['480p', 22_000],
      ['720p', 33_000],
      ['1080p', 154_000],
    ]),
    publishedPricing: tariff(
      'Per output second: $0.022 (480p), $0.033 (720p), $0.154 (1080p); +$0.011 for the first frame.',
      atlasCloudPricingUrl,
      ['1080p is upscaled from 720p on Grok Imagine Video 1.5 Lite.'],
      fixedRates('output-second', [
        ['480p', 22_000],
        ['720p', 33_000],
        ['1080p', 154_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Video v1.5 Lite per-second tariff ($0.022 / $0.033 / $0.154 across 480p / 720p / 1080p).',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Video v1.5 Lite async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-video-1.5-lite',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'xai/grok-imagine-video-v1.5-lite-developer',
    upstreamEndpoints: {
      'text-to-video': 'xai/grok-imagine-video-v1.5-lite-developer/text-to-video',
      'image-to-video': 'xai/grok-imagine-video-v1.5-lite-developer/image-to-video',
    },
    providerModelName: 'Grok Imagine Video v1.5 Lite (Developer)',
    operations: [...basicVideoOps],
    resolutions: ['480p', '720p', '1080p'],
    durations: dur(1, 15),
    rates: fixedRates('output-second', [
      ['480p', 7_000],
      ['720p', 10_500],
      ['1080p', 49_000],
    ]),
    publishedPricing: tariff(
      'Developer tier (-65%): $0.007/s (480p), $0.0105/s (720p), $0.049/s (1080p); +$0.0035 for the first frame.',
      atlasCloudPricingUrl,
      ['1080p is upscaled from 720p on Grok Imagine Video 1.5 Lite.'],
      fixedRates('output-second', [
        ['480p', 7_000],
        ['720p', 10_500],
        ['1080p', 49_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Video v1.5 Lite Developer tariff (-65%): $0.007 / $0.0105 / $0.049/s.',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-video',
      resolution: '480p',
      duration: 4,
    },
    sourceNote:
      'Atlas Cloud Grok Imagine Video v1.5 Lite Developer async endpoints; live-verified on 2026-12-17 for 480p 4s 16:9 text-to-video; image-to-video, higher resolutions, and other durations remain documented.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-video',
    upstreamModelId: 'xai/grok-imagine-video',
    upstreamEndpoints: {
      'video-edit': 'xai/grok-imagine-video/edit-video',
      'video-extend': 'xai/grok-imagine-video/extend-video',
    },
    providerModelName: 'Grok Imagine Video',
    operations: ['video-edit', 'video-extend'],
    resolutions: ['720p'],
    durations: dur(2, 10),
    operationCapabilities: {
      'video-edit': {
        resolutions: ['720p'],
        durations: [],
        publishedPricing: tariff(
          'Video edit (720p cap): $0.088 per input video second ($0.077 edit + $0.011 input video).',
          atlasCloudPricingUrl,
          ['Output length matches input clip duration (up to 15s).'],
          fixedRates('output-second', [['720p', 88_000]], { operation: 'video-edit' }),
        ),
      },
      'video-extend': {
        resolutions: ['720p'],
        durations: dur(2, 10),
        publishedPricing: tariff(
          'Video extend (720p cap): $0.077 per output second + $0.011 per input video second.',
          atlasCloudPricingUrl,
          ['Extension duration supports 2–10 seconds; managed quote reserves input clip fee.'],
          fixedRates('output-second', [['720p', 77_000]], { operation: 'video-extend' }),
        ),
      },
    },
    rates: [
      ...fixedRates('output-second', [['720p', 88_000]], { operation: 'video-edit' }),
      ...fixedRates('output-second', [['720p', 77_000]], { operation: 'video-extend' }),
    ],
    publishedPricing: tariff(
      'Video edit $0.088/input-s ($0.077 + $0.011 input); video extend $0.077/output-s + $0.011/input-s (720p cap).',
      atlasCloudPricingUrl,
      [
        'Video-extend supports 2–10s at 720p cap; video-edit preserves input clip duration (up to 15s) at 720p cap.',
      ],
      [
        ...fixedRates('output-second', [['720p', 88_000]], { operation: 'video-edit' }),
        ...fixedRates('output-second', [['720p', 77_000]], { operation: 'video-extend' }),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Video Edit/Extend tariff: $0.088/input-s (edit), $0.077/output-s + $0.011/input-s (extend).',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Video async endpoints (edit-video, extend-video). Live execution remains unverified.',
  }),

  // =========================================================================
  // 3. IMAGE — Token-billed Routes (8 routes: 7 standard + 1 developer)
  // =========================================================================
  gptImageRoute({
    modelId: 'openai/gpt-image-2.6-sunburst',
    upstreamBase: 'openai/gpt-image-2.6-sunburst',
    providerModelName: 'GPT Image 2.6 Sunburst',
    tierLabel: 'pre-run hold rate',
    textIn: '$3.25',
    imageIn: '$5.20',
    imageOut: '$19.50',
    reasoningNote: '$6.50/1M text/reasoning output',
    lowMicros: [16_100, 32_500, 30_400],
    mediumMicros: [28_300, 57_400, 55_700],
    family: '2.6',
  }),

  gptImageRoute({
    modelId: 'openai/gpt-image-2.6-flare',
    upstreamBase: 'openai/gpt-image-2.6-flare',
    providerModelName: 'GPT Image 2.6 Flare',
    tierLabel: 'pre-run hold rate',
    textIn: '$3.25',
    imageIn: '$5.20',
    imageOut: '$19.50',
    reasoningNote: '$6.50/1M text/reasoning output',
    lowMicros: [16_100, 32_500, 30_400],
    mediumMicros: [28_300, 57_400, 55_700],
    family: '2.6',
  }),

  gptImageRoute({
    modelId: 'openai/gpt-image-2.5-sunburst',
    upstreamBase: 'openai/gpt-image-2.5-sunburst',
    providerModelName: 'GPT Image 2.5 Sunburst',
    tierLabel: 'pre-run hold rate',
    textIn: '$3.25',
    imageIn: '$5.20',
    imageOut: '$19.50',
    reasoningNote: '$6.50/1M text/reasoning output',
    lowMicros: [3_800, 7_700, 7_200],
    mediumMicros: [8_600, 17_400, 16_900],
    highMicros: [34_200, 69_600, 65_100],
    family: '2.5',
  }),

  gptImageRoute({
    modelId: 'openai/gpt-image-2.5-flare',
    upstreamBase: 'openai/gpt-image-2.5-flare',
    providerModelName: 'GPT Image 2.5 Flare',
    tierLabel: 'pre-run hold rate',
    textIn: '$3.25',
    imageIn: '$5.20',
    imageOut: '$19.50',
    reasoningNote: '$6.50/1M text/reasoning output',
    lowMicros: [3_800, 7_700, 7_200],
    mediumMicros: [8_600, 17_400, 16_900],
    highMicros: [34_200, 69_600, 65_100],
    family: '2.5',
  }),

  gptImageRoute({
    modelId: 'openai/gpt-image-2',
    upstreamBase: 'openai/gpt-image-2',
    providerModelName: 'GPT Image 2',
    tierLabel: 'standard',
    textIn: '$5.00',
    imageIn: '$8.00',
    imageOut: '$30.00',
    lowMicros: [5_900, 11_900, 11_100],
    mediumMicros: [52_700, 107_000, 100_100],
    highMicros: [210_700, 428_200, 400_300],
    family: '2',
  }),

  gptImageRoute({
    modelId: 'openai/gpt-image-2',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamBase: 'openai/gpt-image-2-developer',
    providerModelName: 'GPT Image 2 (Developer)',
    tierLabel: 'Developer tier -50%',
    textIn: '$2.50',
    imageIn: '$4.00',
    imageOut: '$15.00',
    lowMicros: [2_900, 6_000, 5_600],
    mediumMicros: [26_300, 53_500, 50_000],
    highMicros: [105_400, 214_100, 200_200],
    family: '2',
  }),

  makeRoute({
    modelId: 'minimax/h3-image',
    upstreamModelId: 'minimax/h3-image',
    upstreamEndpoints: {
      'text-to-image': 'minimax/h3-image/text-to-image',
      'image-edit': 'minimax/h3-image/edit',
    },
    providerModelName: 'MiniMax H3 Image',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: [],
    publishedPricing: tariff(
      'Hybrid pixel + text-token (-10% off official): $0.020997/pic (<=2K t2i) or $0.023922/pic (<=2K edit with 1 ref), +$0.003348/MP above 2K, +$0.004545/extra ref image, +$2.07/1M text input tokens.',
      atlasCloudPricingUrl,
      [
        'Smaller sizes such as 1K are billed at the <=2K floor ($0.020997); 4K (4096x4096) adds ~12.58 MP ($0.042118).',
        'Managed quotes reserve a conservative ceiling covering prompt expansion and maximum output megapixels.',
      ],
      approxRates(
        'image',
        [
          ['1K', 20_997],
          ['2K', 20_997],
          ['4K', 63_124],
        ],
        'Atlas Cloud MiniMax H3 Image t2i base (<=2K floor and 4K 16.78 MP); prompt tokens and edit reference images add cost.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 Image hybrid tariff (-10%): $0.020997/pic (<=2K), +$0.003348/MP above 2K, $0.023922 edit base, +$0.004545/extra ref, +$2.07/1M text tokens.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 Image async endpoints (text-to-image, edit). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/h3-image-highspeed',
    upstreamModelId: 'minimax/h3-image-highspeed',
    upstreamEndpoints: {
      'text-to-image': 'minimax/h3-image-highspeed/text-to-image',
      'image-edit': 'minimax/h3-image-highspeed/edit',
    },
    providerModelName: 'MiniMax H3 Image Highspeed',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: [],
    publishedPricing: tariff(
      'Hybrid pixel + text-token (-10% off official): $0.032598/pic (<=2K t2i) or $0.041184/pic (<=2K edit with 1 ref), +$0.006687/MP above 2K (+$0.00668/MP edit), +$0.00711/extra ref image, +$2.07/1M text input tokens.',
      atlasCloudPricingUrl,
      [
        'Smaller sizes such as 1K are billed at the <=2K floor ($0.032598); 4K (4096x4096) adds ~12.58 MP ($0.084143).',
        'Managed quotes reserve a conservative ceiling covering prompt expansion and maximum output megapixels.',
      ],
      approxRates(
        'image',
        [
          ['1K', 32_598],
          ['2K', 32_598],
          ['4K', 116_741],
        ],
        'Atlas Cloud MiniMax H3 Image Highspeed t2i base (<=2K floor and 4K 16.78 MP); prompt tokens and edit reference images add cost.',
      ),
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 Image Highspeed hybrid tariff (-10%): $0.032598/pic (<=2K), +$0.006687/MP above 2K, $0.041184 edit base, +$0.00711/extra ref, +$2.07/1M text tokens.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 Image Highspeed async endpoints (text-to-image, edit). Live execution remains unverified.',
  }),

  // =========================================================================
  // 4. IMAGE — Fixed & Composite Per-Image Routes (25 routes)
  // =========================================================================
  makeRoute({
    modelId: 'openai/gpt-image-2.5-sunburst',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'openai/gpt-image-2.5-sunburst-developer',
    upstreamEndpoints: {
      'text-to-image': 'openai/gpt-image-2.5-sunburst-developer/text-to-image',
      'image-edit': 'openai/gpt-image-2.5-sunburst-developer/edit',
    },
    providerModelName: 'GPT Image 2.5 Sunburst (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 30_000],
      ['2K', 50_000],
      ['4K', 80_000],
    ]),
    publishedPricing: tariff(
      'Developer tier per image by pixel tier: $0.03 (1K <= 2 MP), $0.05 (2K <= 5 MP), $0.08 (4K <= 8.29 MP).',
      atlasCloudPricingUrl,
      ['Developer tier does not accept quality overrides; billed strictly by output pixel tier.'],
      [
        { resolution: '1K', unit: 'image', usdMicros: 30_000, quality: 'medium' },
        { resolution: '2K', unit: 'image', usdMicros: 50_000, quality: 'medium' },
        { resolution: '4K', unit: 'image', usdMicros: 80_000, quality: 'medium' },
      ],
    ),
    pricingNote:
      'Published Atlas Cloud GPT Image 2.5 Sunburst Developer per-image tier tariff: $0.03 (1K), $0.05 (2K), $0.08 (4K).',
    sourceNote:
      'Documented Atlas Cloud GPT Image 2.5 Sunburst Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'openai/gpt-image-2.5-flare',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'openai/gpt-image-2.5-flare-developer',
    upstreamEndpoints: {
      'text-to-image': 'openai/gpt-image-2.5-flare-developer/text-to-image',
      'image-edit': 'openai/gpt-image-2.5-flare-developer/edit',
    },
    providerModelName: 'GPT Image 2.5 Flare (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 30_000],
      ['2K', 50_000],
      ['4K', 80_000],
    ]),
    publishedPricing: tariff(
      'Developer tier per image by pixel tier: $0.03 (1K <= 2 MP), $0.05 (2K <= 5 MP), $0.08 (4K <= 8.29 MP).',
      atlasCloudPricingUrl,
      ['Developer tier does not accept quality overrides; billed strictly by output pixel tier.'],
      [
        { resolution: '1K', unit: 'image', usdMicros: 30_000, quality: 'medium' },
        { resolution: '2K', unit: 'image', usdMicros: 50_000, quality: 'medium' },
        { resolution: '4K', unit: 'image', usdMicros: 80_000, quality: 'medium' },
      ],
    ),
    pricingNote:
      'Published Atlas Cloud GPT Image 2.5 Flare Developer per-image tier tariff: $0.03 (1K), $0.05 (2K), $0.08 (4K).',
    sourceNote:
      'Documented Atlas Cloud GPT Image 2.5 Flare Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/h3-image',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'minimax/h3-image-developer',
    upstreamEndpoints: {
      'text-to-image': 'minimax/h3-image-developer/text-to-image',
      'image-edit': 'minimax/h3-image-developer/edit',
    },
    providerModelName: 'MiniMax H3 Image (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: [
      ...fixedRates(
        'image',
        [
          ['1K', 20_000],
          ['2K', 20_000],
          ['4K', 40_000],
        ],
        { operation: 'text-to-image' },
      ),
      ...fixedRates(
        'image',
        [
          ['1K', 23_000],
          ['2K', 23_000],
          ['4K', 43_000],
        ],
        { operation: 'image-edit' },
      ),
    ],
    publishedPricing: tariff(
      'Developer tier (-50%), per image up to 4.25 MP / above: $0.02 / $0.04 (text-to-image), $0.023 / $0.043 (image-edit).',
      atlasCloudPricingUrl,
      [
        '1K and 2K outputs bill the lower price; 4K and source-ratio ("auto") outputs bill the higher one.',
        'Each reference image beyond the first adds $0.003 per output image.',
      ],
      [
        ...fixedRates(
          'image',
          [
            ['1K', 20_000],
            ['2K', 20_000],
            ['4K', 40_000],
          ],
          { operation: 'text-to-image' },
        ),
        ...fixedRates(
          'image',
          [
            ['1K', 23_000],
            ['2K', 23_000],
            ['4K', 43_000],
          ],
          { operation: 'image-edit' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax H3 Image Developer tariff (-50%): $0.02 up to 4.25 MP or $0.04 above (t2i); $0.023 or $0.043 (edit), plus $0.003 per extra reference.',
    sourceNote:
      'Documented Atlas Cloud MiniMax H3 Image Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'kling/kling-image-4.0',
    upstreamModelId: 'kwaivgi/kling-image-v4.0',
    upstreamEndpoints: {
      'text-to-image': 'kwaivgi/kling-image-v4.0/text-to-image',
      'image-edit': 'kwaivgi/kling-image-v4.0/text-to-image',
    },
    providerModelName: 'Kling Image 4.0',
    operations: [...imgOps],
    resolutions: ['2K', '4K', '8K'],
    rates: fixedRates(
      'image',
      [
        ['2K', 56_700],
        ['4K', 84_600],
        ['8K', 141_300],
      ],
      { operation: 'text-to-image' },
    ),
    publishedPricing: tariff(
      'Per image (-10% off official): $0.0567 (2K), $0.0846 (4K), $0.1413 (8K); +$0.0027 per reference image, once per request.',
      atlasCloudPricingUrl,
      [
        'Both text-to-image and multi-reference image-edit use kwaivgi/kling-image-v4.0/text-to-image; each reference image adds $0.0027 ($0.0594 / $0.0873 / $0.144 with 1 ref).',
      ],
      fixedRates(
        'image',
        [
          ['2K', 56_700],
          ['4K', 84_600],
          ['8K', 141_300],
        ],
        { operation: 'text-to-image' },
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Kling Image 4.0 tariff (-10%): $0.0567 (2K), $0.0846 (4K), $0.1413 (8K) per image + $0.0027 per reference image.',
    sourceNote:
      'Documented Atlas Cloud Kling Image 4.0 async endpoint (text-to-image and multi-reference edit). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-3',
    upstreamModelId: 'google/nano-banana-3',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-3/text-to-image',
      'image-edit': 'google/nano-banana-3/edit',
      'image-upscale': 'google/nano-banana-3/upscale',
    },
    providerModelName: 'Nano Banana 3',
    operations: ['text-to-image', 'image-edit', 'image-upscale'],
    resolutions: ['1K', '2K', '4K', '8K'],
    operationCapabilities: {
      'image-upscale': {
        resolutions: ['2K', '4K', '8K'],
        publishedPricing: tariff(
          'Image upscale (-25% off official, incl. 1 input image): $0.03876 (2K), $0.08601 (4K), $0.25626 (8K).',
          atlasCloudPricingUrl,
          ['Direct upsampling via google/nano-banana-3/upscale.'],
          fixedRates(
            'image',
            [
              ['2K', 38_760],
              ['4K', 86_010],
              ['8K', 256_260],
            ],
            { operation: 'image-upscale' },
          ),
        ),
      },
    },
    rates: [
      ...fixedRates(
        'image',
        [
          ['1K', 36_750],
          ['2K', 48_750],
          ['4K', 96_000],
          ['8K', 266_250],
        ],
        { operation: 'text-to-image' },
      ),
      ...fixedRates(
        'image',
        [
          ['2K', 38_760],
          ['4K', 86_010],
          ['8K', 256_260],
        ],
        { operation: 'image-upscale' },
      ),
    ],
    publishedPricing: tariff(
      'Per image (-25% off official): t2i $0.03675 (1K), $0.04875 (2K), $0.096 (4K), $0.26625 (8K); upscale $0.03876 (2K), $0.08601 (4K), $0.25626 (8K).',
      atlasCloudPricingUrl,
      [
        'Web search grounding adds $0.0105/request; image-edit adds $0.00126 per reference image or mask ($0.0126 per reference document via reference-to-image).',
        'The rates are for medium thinking, the default. Minimal thinking costs $0.005625 less, high thinking $0.005625 more. Prompt text adds $1.125 per 1M tokens. Neither applies to upscaling.',
      ],
      [
        ...fixedRates(
          'image',
          [
            ['1K', 36_750],
            ['2K', 48_750],
            ['4K', 96_000],
            ['8K', 266_250],
          ],
          { operation: 'text-to-image' },
        ),
        ...fixedRates(
          'image',
          [
            ['2K', 38_760],
            ['4K', 86_010],
            ['8K', 256_260],
          ],
          { operation: 'image-upscale' },
        ),
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 3 tariff (-25%): $0.03675/$0.04875/$0.096/$0.26625 (1K–8K t2i), +$0.0105 web grounding, +$0.00126/ref image, $0.03876/$0.08601/$0.25626 (2K–8K upscale).',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 3 async endpoints (text-to-image, edit, reference-to-image, upscale). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2.1',
    upstreamModelId: 'google/nano-banana-2.1',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2.1/text-to-image',
      'image-edit': 'google/nano-banana-2.1/edit',
    },
    providerModelName: 'Nano Banana 2.1',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates(
      'image',
      [
        ['1K', 40_000],
        ['2K', 60_000],
        ['4K', 112_000],
      ],
      { operation: 'text-to-image' },
    ),
    publishedPricing: tariff(
      'Per image (-20% off official): $0.04 (1K), $0.06 (2K), $0.112 (4K); web search grounding +$0.0112; reference image +$0.001344.',
      atlasCloudPricingUrl,
      ['Image-edit bills output tier plus $0.001344 per applied reference image.'],
      fixedRates(
        'image',
        [
          ['1K', 40_000],
          ['2K', 60_000],
          ['4K', 112_000],
        ],
        { operation: 'text-to-image' },
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 2.1 tariff (-20%): $0.04 (1K), $0.06 (2K), $0.112 (4K), +$0.0112 web search, +$0.001344/ref image.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 2.1 async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2.1',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'google/nano-banana-2.1-developer',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2.1-developer/text-to-image',
      'image-edit': 'google/nano-banana-2.1-developer/edit',
    },
    providerModelName: 'Nano Banana 2.1 (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates(
      'image',
      [
        ['1K', 17_500],
        ['2K', 26_250],
        ['4K', 49_000],
      ],
      { operation: 'text-to-image' },
    ),
    publishedPricing: tariff(
      'Developer tier (-65%): $0.0175 (1K), $0.02625 (2K), $0.049 (4K); web search grounding +$0.0049; reference image +$0.000588.',
      atlasCloudPricingUrl,
      ['Image-edit bills output tier plus $0.000588 per applied reference image.'],
      fixedRates(
        'image',
        [
          ['1K', 17_500],
          ['2K', 26_250],
          ['4K', 49_000],
        ],
        { operation: 'text-to-image' },
      ),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 2.1 Developer tariff (-65%): $0.0175 (1K), $0.02625 (2K), $0.049 (4K), +$0.0049 web search, +$0.000588/ref image.',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-image',
      resolution: '1K',
    },
    sourceNote:
      'Atlas Cloud Nano Banana 2.1 Developer async endpoints; live-verified on 2026-12-17 for 1K 1:1 text-to-image; image-edit and higher resolutions remain documented.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-pro',
    upstreamModelId: 'google/nano-banana-pro',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-pro/text-to-image',
      'image-edit': 'google/nano-banana-pro/edit',
    },
    providerModelName: 'Nano Banana Pro',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 140_000],
      ['2K', 140_000],
      ['4K', 240_000],
    ]),
    publishedPricing: tariff(
      'Per image: $0.14 (1K/2K), $0.24 (4K); web search grounding +$0.014.',
      atlasCloudPricingUrl,
      ['1K and 2K share the $0.14/image base tier; enabling web search adds $0.014/request.'],
      fixedRates('image', [
        ['1K', 140_000],
        ['2K', 140_000],
        ['4K', 240_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana Pro tariff: $0.14 (1K/2K), $0.24 (4K) per image, +$0.014 web search grounding.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana Pro async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-pro',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'google/nano-banana-pro/developer',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-pro/text-to-image-developer',
      'image-edit': 'google/nano-banana-pro/edit-developer',
    },
    providerModelName: 'Nano Banana Pro (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 49_000],
      ['2K', 49_000],
      ['4K', 84_000],
    ]),
    publishedPricing: tariff(
      'Developer tier (-65%): $0.049 (1K/2K), $0.084 (4K); web search grounding +$0.0049.',
      atlasCloudPricingUrl,
      ['1K and 2K share the $0.049/image base tier; enabling web search adds $0.0049/request.'],
      fixedRates('image', [
        ['1K', 49_000],
        ['2K', 49_000],
        ['4K', 84_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana Pro Developer tariff (-65%): $0.049 (1K/2K), $0.084 (4K), +$0.0049 web search.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana Pro Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-pro',
    deploymentId: 'atlascloud-ultra-undisclosed',
    upstreamModelId: 'google/nano-banana-pro/ultra',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-pro/text-to-image-ultra',
      'image-edit': 'google/nano-banana-pro/edit-ultra',
    },
    providerModelName: 'Nano Banana Pro (Ultra)',
    operations: [...imgOps],
    resolutions: ['4K'],
    rates: fixedRates('image', [['4K', 150_000]]),
    publishedPricing: tariff(
      'Ultra tier: $0.15/image at 4K (upstream also offers 8K at $0.18/image outside canonical 1K–4K Nano Banana Pro profile).',
      atlasCloudPricingUrl,
      [
        'Canonical google/nano-banana-pro profile supports up to 4K; this Ultra route exposes the $0.15/pic 4K tier.',
      ],
      fixedRates('image', [['4K', 150_000]]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana Pro Ultra tariff: $0.15/pic at 4K (upstream also lists 8K at $0.18/pic).',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-image',
      resolution: '4K',
    },
    sourceNote:
      'Atlas Cloud Nano Banana Pro Ultra async endpoints (4K); live-verified on 2026-12-17 for 4K 1:1 text-to-image; image-edit remains documented.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2',
    upstreamModelId: 'google/nano-banana-2',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2/text-to-image',
      'image-edit': 'google/nano-banana-2/edit',
    },
    providerModelName: 'Nano Banana 2',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 80_000],
      ['2K', 120_000],
      ['4K', 160_000],
    ]),
    publishedPricing: tariff(
      'Per image: $0.08 (1K), $0.12 (2K), $0.16 (4K); web search grounding +$0.014.',
      atlasCloudPricingUrl,
      ['Atlas Cloud schema supports 1K, 2K, and 4K; enabling web search adds $0.014/request.'],
      fixedRates('image', [
        ['1K', 80_000],
        ['2K', 120_000],
        ['4K', 160_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 2 tariff: $0.08 (1K), $0.12 (2K), $0.16 (4K) per image, +$0.014 web search.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 2 async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'google/nano-banana-2/developer',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2/text-to-image-developer',
      'image-edit': 'google/nano-banana-2/edit-developer',
    },
    providerModelName: 'Nano Banana 2 (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 28_000],
      ['2K', 42_000],
      ['4K', 56_000],
    ]),
    publishedPricing: tariff(
      'Developer tier (-65%): $0.028 (1K), $0.042 (2K), $0.056 (4K); web search grounding +$0.0049.',
      atlasCloudPricingUrl,
      ['Enabling web search adds $0.0049/request.'],
      fixedRates('image', [
        ['1K', 28_000],
        ['2K', 42_000],
        ['4K', 56_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 2 Developer tariff (-65%): $0.028 (1K), $0.042 (2K), $0.056 (4K), +$0.0049 web search.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 2 Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2-lite',
    upstreamModelId: 'google/nano-banana-2-lite',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2-lite/text-to-image',
      'image-edit': 'google/nano-banana-2-lite/edit',
    },
    providerModelName: 'Nano Banana 2 Lite',
    operations: [...imgOps],
    resolutions: ['1K'],
    rates: fixedRates('image', [['1K', 40_000]]),
    publishedPricing: tariff(
      'Per image at 1K: $0.04.',
      atlasCloudPricingUrl,
      ['1K only across text-to-image and image-edit.'],
      fixedRates('image', [['1K', 40_000]]),
    ),
    pricingNote: 'Published Atlas Cloud Nano Banana 2 Lite tariff: $0.04/image at 1K.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 2 Lite async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'google/nano-banana-2-lite',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'google/nano-banana-2-lite/developer',
    upstreamEndpoints: {
      'text-to-image': 'google/nano-banana-2-lite/text-to-image-developer',
      'image-edit': 'google/nano-banana-2-lite/edit-developer',
    },
    providerModelName: 'Nano Banana 2 Lite (Developer)',
    operations: [...imgOps],
    resolutions: ['1K'],
    rates: fixedRates('image', [['1K', 14_000]]),
    publishedPricing: tariff(
      'Developer tier (-65%) at 1K: $0.014/image.',
      atlasCloudPricingUrl,
      ['1K only across text-to-image and image-edit.'],
      fixedRates('image', [['1K', 14_000]]),
    ),
    pricingNote:
      'Published Atlas Cloud Nano Banana 2 Lite Developer tariff (-65%): $0.014/image at 1K.',
    sourceNote:
      'Documented Atlas Cloud Nano Banana 2 Lite Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bfl/flux-3-image',
    upstreamModelId: 'black-forest-labs/flux-3',
    upstreamEndpoints: {
      'text-to-image': 'black-forest-labs/flux-3/text-to-image',
      'image-edit': 'black-forest-labs/flux-3/edit',
    },
    providerModelName: 'FLUX 3 Image',
    operations: [...imgOps],
    resolutions: ['768sq', '1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['768sq', 22_550],
      ['1K', 27_500],
      ['2K', 111_100],
      ['4K', 441_100],
    ]),
    publishedPricing: tariff(
      'Per image: $0.02255 (768sq), $0.0275 (1K), $0.1111 (2K), $0.4411 (4K).',
      atlasCloudPricingUrl,
      ['Multi-reference image editing up to 10 images incurs no per-reference surcharge.'],
      fixedRates('image', [
        ['768sq', 22_550],
        ['1K', 27_500],
        ['2K', 111_100],
        ['4K', 441_100],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud FLUX 3 Image tariff: $0.02255 (768sq), $0.0275 (1K), $0.1111 (2K), $0.4411 (4K) per image.',
    sourceNote:
      'Documented Atlas Cloud FLUX 3 Image async endpoints (text-to-image, edit). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-image-2.0',
    upstreamModelId: 'xai/grok-imagine-image-2.0',
    upstreamEndpoints: {
      'text-to-image': 'xai/grok-imagine-image-2.0/text-to-image',
      'image-edit': 'xai/grok-imagine-image-2.0/edit',
    },
    providerModelName: 'Grok Imagine Image 2.0',
    operations: [...imgOps],
    resolutions: ['1K', '2K'],
    rates: fixedRates('image', [['1K', 44_000]], { operation: 'text-to-image' }),
    publishedPricing: tariff(
      'Per image: low $0.044 (1K), $0.066 (2K); medium $0.066 (1K), $0.088 (2K); image-edit adds $0.011 per reference image, once per request.',
      atlasCloudPricingUrl,
      [
        'Adapter defaults quality to low when omitted ($0.044 1K on /pricing/models; $0.066 2K); setting quality="medium", 2K low, or editing with reference images uses bounded managed quotes.',
      ],
      [
        ...fixedRates('image', [['1K', 44_000]], { operation: 'text-to-image' }),
        {
          resolution: '2K',
          unit: 'image',
          usdMicros: 66_000,
          approximate: true,
          operation: 'text-to-image',
          note: 'Derived +10% above OpenAPI base ($0.066 low/2k); /pricing/models publishes Low 1K ($0.044), Medium 1K ($0.066), and Medium 2K ($0.088) rows.',
        },
        {
          resolution: '1K',
          unit: 'image',
          usdMicros: 66_000,
          quality: 'medium',
          operation: 'text-to-image',
        },
        {
          resolution: '2K',
          unit: 'image',
          usdMicros: 88_000,
          quality: 'medium',
          operation: 'text-to-image',
        },
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Image 2.0 tariff: low $0.044/$0.066 (1K/2K), medium $0.066/$0.088 (1K/2K), +$0.011 per edit input image.',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Image 2.0 async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'xai/grok-imagine-image-2.0',
    deploymentId: 'atlascloud-developer-undisclosed',
    upstreamModelId: 'xai/grok-imagine-image-2.0-developer',
    upstreamEndpoints: {
      'text-to-image': 'xai/grok-imagine-image-2.0-developer/text-to-image',
      'image-edit': 'xai/grok-imagine-image-2.0-developer/edit',
    },
    providerModelName: 'Grok Imagine Image 2.0 (Developer)',
    operations: [...imgOps],
    resolutions: ['1K', '2K'],
    rates: fixedRates('image', [['1K', 14_000]], { operation: 'text-to-image' }),
    publishedPricing: tariff(
      'Developer tier (-65%): low $0.014 (1K), $0.021 (2K); medium $0.021 (1K), $0.028 (2K); image-edit adds $0.0035 per reference image, once per request.',
      atlasCloudPricingUrl,
      [
        'Adapter defaults quality to low when omitted ($0.014 1K on /pricing/models; $0.021 2K at -65% Developer discount); setting quality="medium", 2K low, or editing with reference images uses bounded managed quotes.',
      ],
      [
        ...fixedRates('image', [['1K', 14_000]], { operation: 'text-to-image' }),
        {
          resolution: '2K',
          unit: 'image',
          usdMicros: 21_000,
          approximate: true,
          operation: 'text-to-image',
          note: 'Derived from Atlas Cloud Grok Imagine Image 2.0 Developer -65% discount on low/2k; /pricing/models publishes Low 1K, Medium 1K, and Medium 2K rows.',
        },
        {
          resolution: '1K',
          unit: 'image',
          usdMicros: 21_000,
          quality: 'medium',
          operation: 'text-to-image',
        },
        {
          resolution: '2K',
          unit: 'image',
          usdMicros: 28_000,
          quality: 'medium',
          operation: 'text-to-image',
        },
      ],
    ),
    pricingNote:
      'Published Atlas Cloud Grok Imagine Image 2.0 Developer tariff (-65%): low $0.014/$0.021, medium $0.021/$0.028, +$0.0035 per edit input image.',
    sourceNote:
      'Documented Atlas Cloud Grok Imagine Image 2.0 Developer async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-5.5',
    upstreamModelId: 'bytedance/seedream-v5.5',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v5.5/text-to-image',
      'image-edit': 'bytedance/seedream-v5.5/edit',
    },
    providerModelName: 'Seedream 5.5',
    operations: [...imgOps],
    resolutions: ['1K', '1.5K', '2K'],
    rates: [
      ...fixedRates(
        'image',
        [
          ['1K', 14_000],
          ['1.5K', 14_000],
          ['2K', 24_500],
        ],
        { operation: 'text-to-image' },
      ),
      ...fixedRates(
        'image',
        [
          ['1K', 19_600],
          ['1.5K', 19_600],
          ['2K', 30_100],
        ],
        { operation: 'image-edit' },
      ),
    ],
    publishedPricing: tariff(
      'Per image: $0.014 (1K, 1.5K), $0.0245 (2K); image-edit adds $0.0056 per reference image.',
      atlasCloudPricingUrl,
      ['The listed image-edit rates include one reference image.'],
      [
        ...fixedRates(
          'image',
          [
            ['1K', 14_000],
            ['1.5K', 14_000],
            ['2K', 24_500],
          ],
          { operation: 'text-to-image' },
        ),
        ...fixedRates(
          'image',
          [
            ['1K', 19_600],
            ['1.5K', 19_600],
            ['2K', 30_100],
          ],
          { operation: 'image-edit' },
        ),
      ],
    ),
    pricingNote:
      'Atlas Cloud Seedream 5.5 tariff from its price calculator: $0.014 (1K, 1.5K) or $0.0245 (2K) per image, +$0.0056 per reference image.',
    sourceNote:
      'Documented Atlas Cloud Seedream 5.5 async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-5.0-pro',
    upstreamModelId: 'bytedance/seedream-v5.0-pro',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v5.0-pro/text-to-image',
      'image-edit': 'bytedance/seedream-v5.0-pro/edit',
    },
    providerModelName: 'Seedream 5.0 Pro',
    operations: [...imgOps],
    resolutions: ['1K', '1.5K', '2K'],
    rates: fixedRates('image', [
      ['1K', 36_000],
      ['1.5K', 36_000],
      ['2K', 72_000],
    ]),
    publishedPricing: tariff(
      'Per image (-20% off official): $0.036 (1K/1.5K), $0.072 (2K); image-edit adds $0.0024 per additional input image beyond the first.',
      atlasCloudPricingUrl,
      [
        'First input image in image-edit is included; each additional reference image adds $0.0024.',
      ],
      fixedRates('image', [
        ['1K', 36_000],
        ['1.5K', 36_000],
        ['2K', 72_000],
      ]),
    ),
    pricingNote:
      'Published Atlas Cloud Seedream 5.0 Pro tariff (-20%): $0.036 (1K/1.5K), $0.072 (2K) per image, +$0.0024 per extra edit reference image.',
    sourceNote:
      'Documented Atlas Cloud Seedream 5.0 Pro async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-5.0-flash',
    upstreamModelId: 'bytedance/seedream-v5.0-flash',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v5.0-flash/text-to-image',
      'image-edit': 'bytedance/seedream-v5.0-flash/edit',
    },
    providerModelName: 'Seedream 5.0 Flash',
    operations: [...imgOps],
    resolutions: ['1K', '1.5K', '2K'],
    rates: seedreamFlashRates,
    publishedPricing: tariff(
      'Per image: $0.0198 across 1K, 1.5K, and 2K (text-to-image and image-edit).',
      atlasCloudPricingUrl,
      ['Flat per-image tariff across supported resolutions.'],
      seedreamFlashRates,
    ),
    pricingNote: 'Published Atlas Cloud Seedream 5.0 Flash flat tariff: $0.0198/image.',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-image',
      resolution: '2K',
    },
    sourceNote:
      'Atlas Cloud Seedream 5.0 Flash async endpoints; live-verified on 2026-12-17 for 2K 1:1 text-to-image; image-edit and other resolutions remain documented.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-5.0-lite',
    upstreamModelId: 'bytedance/seedream-v5.0-lite',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v5.0-lite',
      'image-edit': 'bytedance/seedream-v5.0-lite/edit',
    },
    providerModelName: 'Seedream 5.0 Lite',
    operations: [...imgOps],
    resolutions: ['2K', '3K'],
    rates: fixedRates('image', [
      ['2K', 31_500],
      ['3K', 31_500],
    ]),
    publishedPricing: tariff(
      'Per image: $0.0315 across 2K and 3K (single and sequential batch generation).',
      atlasCloudPricingUrl,
      [
        'Multi-image requests (count > 1) route to bytedance/seedream-v5.0-lite/sequential or edit-sequential at the same per-image rate.',
      ],
      fixedRates('image', [
        ['2K', 31_500],
        ['3K', 31_500],
      ]),
    ),
    pricingNote: 'Published Atlas Cloud Seedream 5.0 Lite flat tariff: $0.0315/image across 2K/3K.',
    sourceNote:
      'Documented Atlas Cloud Seedream 5.0 Lite async endpoints (single and sequential). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-4.5',
    upstreamModelId: 'bytedance/seedream-v4.5',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v4.5',
      'image-edit': 'bytedance/seedream-v4.5/edit',
    },
    providerModelName: 'Seedream 4.5',
    operations: [...imgOps],
    resolutions: ['2K', '4K'],
    rates: fixedRates('image', [
      ['2K', 36_000],
      ['4K', 36_000],
    ]),
    publishedPricing: tariff(
      'Per image: $0.036 across 2K and 4K (single and sequential batch generation).',
      atlasCloudPricingUrl,
      [
        'Multi-image requests (count > 1) route to bytedance/seedream-v4.5/sequential or edit-sequential at the same per-image rate.',
      ],
      fixedRates('image', [
        ['2K', 36_000],
        ['4K', 36_000],
      ]),
    ),
    pricingNote: 'Published Atlas Cloud Seedream 4.5 flat tariff: $0.036/image across 2K/4K.',
    sourceNote:
      'Documented Atlas Cloud Seedream 4.5 async endpoints (single and sequential). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seedream-4.0',
    upstreamModelId: 'bytedance/seedream-v4',
    upstreamEndpoints: {
      'text-to-image': 'bytedance/seedream-v4',
      'image-edit': 'bytedance/seedream-v4/edit',
    },
    providerModelName: 'Seedream 4.0',
    operations: [...imgOps],
    resolutions: ['1K', '2K', '4K'],
    rates: fixedRates('image', [
      ['1K', 27_000],
      ['2K', 27_000],
      ['4K', 27_000],
    ]),
    publishedPricing: tariff(
      'Per image: $0.027 across 1K, 2K, and 4K (single and sequential batch generation).',
      atlasCloudPricingUrl,
      [
        'Multi-image requests (count > 1) route to bytedance/seedream-v4/sequential or edit-sequential at the same per-image rate.',
      ],
      fixedRates('image', [
        ['1K', 27_000],
        ['2K', 27_000],
        ['4K', 27_000],
      ]),
    ),
    pricingNote: 'Published Atlas Cloud Seedream 4.0 flat tariff: $0.027/image across 1K/2K/4K.',
    sourceNote:
      'Documented Atlas Cloud Seedream 4.0 async endpoints (single and sequential). Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'alibaba/qwen-image-3.0-pro',
    upstreamModelId: 'qwen-image-3.0-pro',
    upstreamEndpoints: {
      'text-to-image': 'qwen-image-3.0-pro/text-to-image',
      'image-edit': 'qwen-image-3.0-pro/edit',
    },
    providerModelName: 'Qwen Image 3.0 Pro',
    operations: [...imgOps],
    resolutions: ['1K', '2K'],
    rates: qwenImageRates,
    publishedPricing: tariff(
      'Per image: text-to-image $0.04 (1K), $0.075 (2K); image-edit $0.04 at any size, +$0.003 per reference image.',
      atlasCloudPricingUrl,
      [
        'Supports 1–4 images per request; image-edit accepts up to 3 reference images.',
        'A text-to-image size of up to 2,097,152 pixels has the 1K price.',
      ],
      qwenImageRates,
    ),
    pricingNote:
      'Published Atlas Cloud Qwen Image 3.0 Pro tariff: text-to-image $0.04 (1K), $0.075 (2K); image-edit $0.04 + $0.003 per reference image.',
    sourceNote:
      'Documented Atlas Cloud Qwen Image 3.0 Pro async endpoints. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bria/remove-background',
    upstreamModelId: 'bria/rmbg-2.0/remove-background',
    upstreamEndpoints: {
      'background-remove': 'bria/rmbg-2.0/remove-background',
    },
    providerModelName: 'BRIA RMBG 2.0',
    operations: ['background-remove'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'background-remove',
        unit: 'image',
        usdMicros: 19_800,
        note: 'Published Atlas Cloud BRIA RMBG 2.0 tariff ($0.0198 per image without prompt).',
      },
    ],
    publishedPricing: tariff(
      'Per image: $0.0198 (background removal without text prompt).',
      atlasCloudPricingUrl,
      [
        'Prompted foreground selection ($0.033/image) is not exposed on canonical background-remove.',
      ],
      [{ resolution: '', operation: 'background-remove', unit: 'image', usdMicros: 19_800 }],
    ),
    pricingNote: 'Published Atlas Cloud BRIA RMBG 2.0 background-removal tariff: $0.0198/image.',
    sourceNote:
      'Documented Atlas Cloud BRIA RMBG 2.0 async endpoint. Live execution remains unverified.',
  }),

  // =========================================================================
  // 5. AUDIO / TTS Routes (7 routes)
  // =========================================================================
  makeRoute({
    modelId: 'xai/grok-tts',
    upstreamModelId: 'xai/tts-v1',
    upstreamEndpoints: { 'text-to-speech': 'xai/tts-v1' },
    providerModelName: 'xAI TTS v1',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 16_500,
        note: 'Published Atlas Cloud xAI TTS v1 tariff ($0.0165 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.0165.',
      atlasCloudPricingUrl,
      ['Billed proportionally per Unicode code point.'],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 16_500 }],
    ),
    pricingNote: 'Published Atlas Cloud xAI TTS v1 tariff: $0.0165 per 1,000 characters.',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-speech',
      resolution: '',
    },
    sourceNote:
      'Atlas Cloud xAI TTS v1 async audio endpoint; live-verified on 2026-12-17 for MP3 text-to-speech (authoritative provider-billed-usd settlement with language: "auto"); WAV output and custom speed settings remain documented.',
  }),

  makeRoute({
    modelId: 'minimax/speech-2.8-hd',
    upstreamModelId: 'minimax/speech-2.8-hd',
    upstreamEndpoints: { 'text-to-speech': 'minimax/speech-2.8-hd' },
    providerModelName: 'MiniMax Speech 2.8 HD',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 70_000,
        note: 'Published Atlas Cloud MiniMax Speech 2.8 HD tariff ($0.070 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.070.',
      atlasCloudPricingUrl,
      ['Billed proportionally per Unicode code point.'],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 70_000 }],
    ),
    pricingNote: 'Published Atlas Cloud MiniMax Speech 2.8 HD tariff: $0.070 per 1,000 characters.',
    sourceNote:
      'Documented Atlas Cloud MiniMax Speech 2.8 HD async audio endpoint. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'minimax/speech-2.8-turbo',
    upstreamModelId: 'minimax/speech-2.8-turbo',
    upstreamEndpoints: { 'text-to-speech': 'minimax/speech-2.8-turbo' },
    providerModelName: 'MiniMax Speech 2.8 Turbo',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 42_000,
        note: 'Published Atlas Cloud MiniMax Speech 2.8 Turbo tariff ($0.042 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.042.',
      atlasCloudPricingUrl,
      ['Billed proportionally per Unicode code point.'],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 42_000 }],
    ),
    pricingNote:
      'Published Atlas Cloud MiniMax Speech 2.8 Turbo tariff: $0.042 per 1,000 characters.',
    sourceNote:
      'Documented Atlas Cloud MiniMax Speech 2.8 Turbo async audio endpoint. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'bytedance/seed-audio-1.5',
    upstreamModelId: 'bytedance/seed-audio-1.5/text-to-audio',
    upstreamEndpoints: {
      'text-to-audio': 'bytedance/seed-audio-1.5/text-to-audio',
      'text-to-speech': 'bytedance/seed-audio-1.5/text-to-audio',
    },
    providerModelName: 'Seed Audio 1.5',
    operations: ['text-to-audio', 'text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        unit: 'output-second',
        usdMicros: 3_200,
        note: 'Published Atlas Cloud Seed Audio 1.5 tariff ($0.192 / output minute = $0.0032 / output-second; max 6 minutes = $1.152 ceiling).',
      },
    ],
    publishedPricing: tariff(
      'Per output minute: $0.192 ($0.0032 / output-second) for text-to-audio and audio/image reference-to-audio.',
      atlasCloudPricingUrl,
      ['Managed quotes reserve the 6-minute ceiling ($1.152) and settle on verified delivery.'],
      [{ resolution: '', unit: 'output-second', usdMicros: 3_200 }],
    ),
    pricingNote:
      'Published Atlas Cloud Seed Audio 1.5 tariff: $0.192/minute ($0.0032/output-second; 6 min ceiling = $1.152).',
    liveVerification: {
      checkedAt: atlasCloudCheckedAt,
      operation: 'text-to-speech',
      resolution: '',
    },
    sourceNote:
      'Atlas Cloud Seed Audio 1.5 async text-to-audio endpoint; live-verified on 2026-12-17 for WAV text-to-speech (authoritative provider-billed-usd settlement matching whole-second billed_duration); MP3 output and reference audio/image modes remain documented.',
  }),

  makeRoute({
    modelId: 'elevenlabs/eleven-v4',
    upstreamModelId: 'elevenlabs/v4/text-to-speech',
    upstreamEndpoints: { 'text-to-speech': 'elevenlabs/v4/text-to-speech' },
    providerModelName: 'ElevenLabs v4',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
        note: 'Published Atlas Cloud ElevenLabs v4 tariff ($0.080 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.080.',
      atlasCloudPricingUrl,
      [
        'Takes ElevenLabs preset voices by name or ID, except Aria, Charlotte and Rachel; billed per Unicode code point.',
      ],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 80_000 }],
    ),
    pricingNote: 'Published Atlas Cloud ElevenLabs v4 tariff: $0.080 per 1,000 characters.',
    sourceNote:
      'Documented Atlas Cloud ElevenLabs v4 async audio endpoint. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'elevenlabs/eleven-v4-turbo',
    upstreamModelId: 'elevenlabs/v4-turbo/text-to-speech',
    upstreamEndpoints: { 'text-to-speech': 'elevenlabs/v4-turbo/text-to-speech' },
    providerModelName: 'ElevenLabs v4 Turbo',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
        note: 'Published Atlas Cloud ElevenLabs v4 Turbo tariff ($0.040 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.040.',
      atlasCloudPricingUrl,
      [
        'Takes ElevenLabs preset voices by name or ID, except Aria, Charlotte and Rachel; billed per Unicode code point.',
      ],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 40_000 }],
    ),
    pricingNote: 'Published Atlas Cloud ElevenLabs v4 Turbo tariff: $0.040 per 1,000 characters.',
    sourceNote:
      'Documented Atlas Cloud ElevenLabs v4 Turbo async audio endpoint. Live execution remains unverified.',
  }),

  makeRoute({
    modelId: 'elevenlabs/eleven-v3',
    upstreamModelId: 'elevenlabs/v3/text-to-speech',
    upstreamEndpoints: { 'text-to-speech': 'elevenlabs/v3/text-to-speech' },
    providerModelName: 'ElevenLabs v3',
    operations: ['text-to-speech'],
    resolutions: [],
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
        note: 'Published Atlas Cloud ElevenLabs v3 tariff ($0.100 / 1,000 Unicode characters).',
      },
    ],
    publishedPricing: tariff(
      'Per 1,000 characters: $0.100.',
      atlasCloudPricingUrl,
      [
        'Takes ElevenLabs preset voices by name or ID, except Adam, Aria, Bella, Charlotte and Rachel; billed per Unicode code point.',
      ],
      [{ resolution: '', operation: 'text-to-speech', unit: 'character-1k', usdMicros: 100_000 }],
    ),
    pricingNote: 'Published Atlas Cloud ElevenLabs v3 tariff: $0.100 per 1,000 characters.',
    sourceNote:
      'Documented Atlas Cloud ElevenLabs v3 async audio endpoint. Live execution remains unverified.',
  }),
];
