import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  alibabaCredentials,
  isPublicHttpsAssetUrl,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { providerObject, submitProviderJson } from './provider-http.js';
import type { PublicResolver } from './public-network.js';

const COSYVOICE_MODELS = new Set(['cosyvoice-v3-flash', 'cosyvoice-v3-plus']);
const QWEN_TTS_MODEL = 'qwen3-tts-flash';
const SUPPORTED_REGIONS = new Set(['ap-southeast-1', 'cn-beijing']);

export function isAlibabaTtsModel(upstreamModelId: string): boolean {
  return COSYVOICE_MODELS.has(upstreamModelId) || upstreamModelId === QWEN_TTS_MODEL;
}

function fieldsFor(upstreamModelId: string): readonly (keyof GenerationArguments)[] {
  return upstreamModelId === QWEN_TTS_MODEL
    ? ['prompt', 'voice']
    : ['prompt', 'outputFormat', 'voice', 'speed', 'seed'];
}

export function createAlibabaTtsAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; resolve?: PublicResolver } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (
      deployment.providerId !== 'alibaba' ||
      !SUPPORTED_REGIONS.has(deployment.endpointRegion) ||
      !isAlibabaTtsModel(route.upstreamModelId)
    )
      return 'Unsupported Alibaba Model Studio TTS deployment or model.';
    if (input.operation !== 'text-to-speech')
      return 'Alibaba Model Studio TTS routes support text-to-speech only.';
    const issue = adapterInputIssue(context, fieldsFor(route.upstreamModelId));
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0)
      return 'Alibaba Model Studio TTS requires non-empty text.';

    if (route.upstreamModelId === QWEN_TTS_MODEL) {
      if (args.prompt.length > 600)
        return 'Qwen3-TTS Flash accepts at most 600 characters per request.';
      return null;
    }

    if (args.prompt.length > 10_000)
      return 'CosyVoice v3 accepts at most 10,000 characters per request.';
    if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
      return 'CosyVoice v3 supports MP3 or WAV output.';
    if (
      args.speed !== undefined &&
      (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
    )
      return 'CosyVoice v3 speed must be between 0.5 and 2.0.';
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 65_535)
    )
      return 'CosyVoice v3 seed must be an integer between 0 and 65535.';
    return null;
  }

  return {
    id: 'alibaba',
    supportedOperations: ['text-to-speech'],
    inputFields: (context) => fieldsFor(context.route.upstreamModelId),
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' &&
      deployment.providerId === 'alibaba' &&
      SUPPORTED_REGIONS.has(deployment.endpointRegion) &&
      isAlibabaTtsModel(route.upstreamModelId) &&
      alibabaCredentials(deployment, env) !== null,
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const creds = alibabaCredentials(context.deployment, env);
      if (!creds)
        throw new SubmissionRejected(
          `Configure Alibaba Cloud credentials and workspace endpoint for ${context.deployment.endpointRegion}.`,
        );

      const { route, input } = context;
      const args = input.input;
      const isQwen = route.upstreamModelId === QWEN_TTS_MODEL;
      const format = isQwen ? 'wav' : (args.outputFormat ?? 'mp3');
      const mediaType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      const url = isQwen
        ? `${creds.endpoint}/api/v1/services/aigc/multimodal-generation/generation`
        : `${creds.endpoint}/api/v1/services/audio/tts/SpeechSynthesizer`;
      const payload = isQwen
        ? {
            model: QWEN_TTS_MODEL,
            input: {
              text: args.prompt,
              voice: args.voice ?? 'Cherry',
            },
          }
        : {
            model: route.upstreamModelId,
            input: {
              text: args.prompt,
              voice: args.voice ?? 'longanyang',
              format,
              sample_rate: 24_000,
              ...(args.speed !== undefined ? { rate: args.speed } : {}),
              ...(args.seed !== undefined ? { seed: args.seed } : {}),
            },
          };

      const body = await submitProviderJson(
        request,
        'Alibaba Model Studio',
        url,
        { Authorization: `Bearer ${creds.apiKey}` },
        payload,
        { timeoutMs: 90_000 },
      );

      if (typeof body.code === 'string' && body.code.length > 0) {
        return {
          immediateResult: {
            status: 'failed',
            failureCategory: 'unknown',
            error:
              'Alibaba Model Studio TTS generation failed. Billing requires provider reconciliation.',
            billedCostMicros: null,
          },
        };
      }

      const output = providerObject(body.output);
      const audio = providerObject(output.audio);
      const audioUrl =
        typeof audio.url === 'string'
          ? audio.url
          : typeof output.audio_url === 'string'
            ? output.audio_url
            : null;
      if (!audioUrl || !isPublicHttpsAssetUrl(audioUrl)) {
        throw new SubmissionUnknown(
          'Alibaba Model Studio did not return a usable HTTPS audio URL. Billing requires reconciliation.',
        );
      }

      const usage = providerObject(body.usage);
      const reportedChars = usage.characters;
      const rate = route.rates.find((r) => r.unit === 'character-1k');
      const rawObserved =
        typeof reportedChars === 'number' &&
        Number.isSafeInteger(reportedChars) &&
        reportedChars > 0 &&
        rate
          ? Math.ceil((reportedChars * rate.usdMicros) / 1000)
          : null;
      const settled = customerTariffFloorMicros(route, input, rawObserved, { succeeded: true });

      return {
        immediateResult: {
          status: 'succeeded',
          billedCostMicros: settled.billedCostMicros,
          ...(settled.supplierCostMicros !== null &&
          settled.supplierCostMicros !== settled.billedCostMicros
            ? { supplierCostMicros: settled.supplierCostMicros }
            : {}),
          outputs: [{ url: audioUrl, mediaType, fidelity: 'unverified' }],
        },
      };
    },
    async poll() {
      throw new Error(
        'Alibaba Model Studio TTS returns a synchronous result, not a pollable task.',
      );
    },
  };
}
