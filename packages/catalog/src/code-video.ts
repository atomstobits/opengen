import {
  CODE_VIDEO_FPS,
  CODE_VIDEO_INPUT_TOKEN_LIMIT,
  CODE_VIDEO_MIN_RENDER_SECONDS,
  CODE_VIDEO_OUTPUT_TOKEN_LIMIT,
  codeVideoRatios,
  codeVideoRenderLimitSeconds,
  codeVideoResolutions,
  codeVideoSize,
  OWN_SCRIPT_MODEL,
  type Deployment,
  type GenerateInput,
  type Model,
  type Provider,
  type Route,
  type Source,
} from '@media-router/contracts';
import type { BoundedTokenEstimate } from './token-pricing';

/**
 * Code to video: a language model writes a Blender script and OpenGen renders it. The customer pays
 * for the tokens at the model maker's list price and for the GPU by the second.
 */
const checkedAt = '2026-12-25';
const modelsPage = 'https://opengen.dev/docs/guides/code-to-video';

/** One NVIDIA RTX PRO 6000 with its processors and memory, for one hour, billed by the second. */
export const GPU_HOUR_USD_MICROS = 4_000_000;

const comparedAt = '2026-12-26';
/** What others publish for the same card, RTX PRO 6000 with 96 GB. */
export const gpuHourComparison: readonly {
  provider: string;
  usdPerHour: number;
  note: string;
  source: Source;
}[] = [
  {
    provider: 'RunPod',
    usdPerHour: 3.69,
    note: 'Serverless. A rented machine costs $2.69. You build and run the renderer yourself.',
    source: { url: 'https://www.runpod.io/pricing', checkedAt: comparedAt },
  },
  {
    provider: 'fal',
    usdPerHour: 4,
    note: 'Serverless. You build and run the renderer yourself.',
    source: { url: 'https://fal.ai/pricing', checkedAt: comparedAt },
  },
  {
    provider: 'Modal',
    // $0.000942 a second for the card, $0.0000131 for each of 10 cores (20 processors) and
    // $0.00000222 for each of 80 GiB.
    usdPerHour: 4.5,
    note: 'With the same processors and memory. You build and run the renderer yourself.',
    source: { url: 'https://modal.com/pricing', checkedAt: comparedAt },
  },
  {
    provider: 'Krea',
    usdPerHour: 8,
    note: 'Lowest listed price. Blender is installed, and you work in it yourself.',
    source: { url: 'https://www.krea.ai/features/gpus', checkedAt: comparedAt },
  },
];

interface Writer {
  id: string;
  name: string;
  creator: string;
  upstream: string;
  aliases: string[];
  /** USD micros for a million tokens. */
  rates: { input: number; cacheRead: number; cacheWrite: number; output: number };
  /** Average of our own 5-second tests, with the up to three looks a model takes at its work. */
  usual: Omit<CodeVideoUsageCounts, 'gpuSeconds'>;
  source: string;
  description: string;
}
const astra = { input: 8_000_000, cacheRead: 400_000, cacheWrite: 10_000_000, output: 40_000_000 };
export const codeVideoWriters: readonly Writer[] = [
  {
    id: 'anthropic/claude-opus-5.6',
    name: 'Claude Opus 5.6',
    creator: 'Anthropic',
    upstream: 'claude-opus-5-6',
    aliases: ['claude-opus-5.6', 'claude-opus-5-6', 'opus-5.6', 'anthropic/claude-opus-5-6'],
    rates: { input: 4_000_000, cacheRead: 200_000, cacheWrite: 5_000_000, output: 20_000_000 },
    usual: {
      inputTokens: 10,
      cacheReadTokens: 12_000,
      cacheWriteTokens: 28_000,
      outputTokens: 23_000,
    },
    source: 'https://platform.claude.com/docs/en/about-claude/pricing',
    description:
      'Writes and repairs a Blender script from your description. OpenGen renders it as a 1–30s video.',
  },
  {
    id: 'openai/gpt-6.3-astra',
    name: 'GPT-6.3 Astra',
    creator: 'OpenAI',
    upstream: 'gpt-6.3-astra',
    aliases: ['gpt-6.3-astra', 'astra-6.3'],
    rates: astra,
    usual: {
      inputTokens: 3_000,
      cacheReadTokens: 6_000,
      cacheWriteTokens: 13_000,
      outputTokens: 9_000,
    },
    source: 'https://developers.openai.com/api/docs/pricing',
    description:
      'Writes and repairs a Blender script from your description. OpenGen renders it as a 1–30s video.',
  },
  {
    id: 'openai/gpt-6.2-astra',
    name: 'GPT-6.2 Astra',
    creator: 'OpenAI',
    upstream: 'gpt-6.2-astra',
    aliases: ['gpt-6.2-astra', 'astra-6.2'],
    rates: astra,
    usual: {
      inputTokens: 3_500,
      cacheReadTokens: 7_000,
      cacheWriteTokens: 11_000,
      outputTokens: 4_000,
    },
    source: 'https://developers.openai.com/api/docs/pricing',
    description:
      'The previous Astra model. Writes and repairs a Blender script that OpenGen renders as a 1–30s video.',
  },
];

export interface CodeVideoUsageCounts {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  gpuSeconds: number;
}
export interface CodeVideoCharge {
  /** Exact lines: `quantity × unitRateMicros ÷ ratePerUnits`, rounded up once over all lines. */
  lines: { quantity: number; unitRateMicros: number; ratePerUnits: number }[];
  micros: number;
}
/** The one place where tokens and GPU seconds become money. */
export function codeVideoCharge(modelId: string, usage: CodeVideoUsageCounts): CodeVideoCharge {
  const rates = codeVideoWriters.find((writer) => writer.id === modelId)?.rates;
  const tokens = rates
    ? ([
        [usage.inputTokens, rates.input],
        [usage.cacheReadTokens, rates.cacheRead],
        [usage.cacheWriteTokens, rates.cacheWrite],
        [usage.outputTokens, rates.output],
      ] as const)
    : [];
  const lines = [
    ...tokens.map(([quantity, unitRateMicros]) => ({
      quantity,
      unitRateMicros,
      ratePerUnits: 1_000_000,
    })),
    {
      quantity: Math.ceil(usage.gpuSeconds),
      unitRateMicros: GPU_HOUR_USD_MICROS,
      ratePerUnits: 3600,
    },
  ].filter((line) => line.quantity > 0);
  // 9,000,000 is a multiple of both divisors, so every step stays exact.
  const scaled = lines.reduce(
    (sum, line) =>
      sum +
      (BigInt(line.quantity) * BigInt(line.unitRateMicros) * 9_000_000n) /
        BigInt(line.ratePerUnits),
    0n,
  );
  return { lines, micros: Number((scaled + 8_999_999n) / 9_000_000n) };
}

/** GPU time of a normal render: a start of 15 seconds and about a second per frame in 1080p. */
function usualRenderSeconds(args: GenerateInput['input'], seconds: number): number {
  const { width, height } = codeVideoSize(args.resolution ?? '1080p', args.aspectRatio ?? '16:9');
  const perFrame = 0.3 + (0.7 * width * height) / (1920 * 1080);
  return Math.max(
    CODE_VIDEO_MIN_RENDER_SECONDS,
    Math.ceil(15 + seconds * CODE_VIDEO_FPS * perFrame),
  );
}

const noTokens = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

/** What a usual 5-second video in 1080p costs. */
export const usualCodeVideoMicros = (route: Route): number | undefined =>
  codeVideoQuote(route, { modelId: route.modelId, operation: 'code-to-video', input: {} })
    ?.estimatedCostMicros;

export function codeVideoQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (route.adapter !== 'opengen' || input.operation !== 'code-to-video') return null;
  const seconds = typeof input.input.duration === 'number' ? input.input.duration : 5;
  const usual = codeVideoCharge(route.modelId, {
    ...(codeVideoWriters.find((writer) => writer.id === route.modelId)?.usual ?? noTokens),
    gpuSeconds: usualRenderSeconds(input.input, seconds),
  }).micros;
  // The held amount covers everything one job may use, with every input token at its highest price.
  const most = codeVideoCharge(route.modelId, {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: CODE_VIDEO_INPUT_TOKEN_LIMIT,
    outputTokens: CODE_VIDEO_OUTPUT_TOKEN_LIMIT,
    gpuSeconds: codeVideoRenderLimitSeconds(seconds),
  }).micros;
  const tokens = route.modelId === OWN_SCRIPT_MODEL ? '' : 'the tokens used and ';
  return {
    estimatedCostMicros: usual,
    reservationMicros: most,
    source: route.pricingSource,
    notices: [
      `You pay for ${tokens}the GPU seconds used. A usual scene of this length costs about ${usd(usual)}. OpenGen holds ${usd(most)}, the most it can cost, and gives back the rest.`,
    ],
  };
}

const deployment: Deployment = {
  id: 'opengen-render',
  providerId: 'opengen',
  name: 'OpenGen Render',
  endpointRegion: 'us-central1',
  scope: 'undisclosed',
  processingRegions: null,
  storageRegions: null,
  endpointTemplate: null,
  // No customer key fits here: the render service belongs to whoever runs this OpenGen.
  credentialEnv: null,
  endpointEnv: 'OPENGEN_CODE_VIDEO_URL',
  source: {
    url: modelsPage,
    checkedAt,
    note: 'Blender runs on Google Cloud in Iowa, United States. Anthropic or OpenAI processes the prompt and the stills when you choose one of their models, in a region they do not guarantee.',
  },
};

function route(modelId: string, name: string, upstream: string, prices: string): Route {
  const source: Source = { url: modelsPage, checkedAt };
  const pricing = `${prices}${usd(GPU_HOUR_USD_MICROS)} per GPU hour, billed by the second with a minimum of ${CODE_VIDEO_MIN_RENDER_SECONDS} seconds once a render starts.`;
  return {
    id: `${deployment.id}/${modelId.replace('/', '-')}`,
    modelId,
    deploymentId: deployment.id,
    upstreamModelId: upstream,
    providerModelName: name,
    operations: ['code-to-video'],
    resolutions: [...codeVideoResolutions],
    durations: Array.from({ length: 30 }, (_, index) => index + 1),
    fidelity: 'native',
    adapter: 'opengen',
    status: 'documented',
    // Tokens and GPU seconds differ from job to job, so there is no fixed price per second of video.
    rates: [],
    publishedPricing: {
      summary: pricing,
      source,
      conditions: ['The price is the same for every resolution and aspect ratio.'],
    },
    pricingSource: { ...source, note: pricing },
    source,
  };
}

const perMillion = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
const ownScriptName = 'Blender Render';

export const codeVideoCatalog: {
  providers: Provider[];
  deployments: Deployment[];
  models: Model[];
  routes: Route[];
} = {
  providers: [{ id: 'opengen', name: 'OpenGen', website: 'https://opengen.dev/' }],
  deployments: [deployment],
  models: [
    ...codeVideoWriters.map((writer): Model => ({
      id: writer.id,
      name: writer.name,
      creator: writer.creator,
      authorProviderIds: [],
      familyId: writer.creator === 'OpenAI' ? 'gpt-astra' : 'claude-opus',
      modality: 'video',
      aliases: writer.aliases,
      openness: 'closed',
      license: 'Provider service terms; no open-weight grant established',
      source: { url: writer.source, checkedAt },
      description: writer.description,
    })),
    {
      id: OWN_SCRIPT_MODEL,
      name: ownScriptName,
      creator: 'OpenGen',
      authorProviderIds: ['opengen'],
      familyId: 'blender-render',
      modality: 'video',
      aliases: ['blender', 'blender-render', 'opengen/blender'],
      openness: 'closed',
      license: 'You keep all rights to your script and your video.',
      source: { url: modelsPage, checkedAt },
      description:
        'Renders a Blender Python script that you or your own assistant wrote as a 1–30s video. You pay for GPU time only.',
    },
  ],
  routes: [
    ...codeVideoWriters.map((writer) =>
      route(
        writer.id,
        writer.name,
        writer.upstream,
        `Tokens at the maker's list price for a million: ${perMillion(writer.rates.input)} in, ${perMillion(writer.rates.cacheRead)} read from the cache, ${perMillion(writer.rates.cacheWrite)} written to it, ${perMillion(writer.rates.output)} out. Plus `,
      ),
    ),
    route(OWN_SCRIPT_MODEL, ownScriptName, 'blender', ''),
  ],
};
