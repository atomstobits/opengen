import type { GenerationArguments } from '@media-router/contracts';
import {
  alibabaCredentials,
  adapterInputIssue,
  assertAlibabaTaskId,
  classifyAlibabaTaskCancellation,
  classifyAlibabaTaskFailure,
  referenceUrls,
  referenceTypeIssue,
  isPublicHttpsAssetUrl,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { firstReferenceShape } from './image-shape.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { createPublicPinnedFetch, type PublicResolver } from './public-network.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import { credentialsRejected, preflightRejected } from './failure-classification.js';

const models = new Set(['qwen-image-2.1-turbo', 'qwen-image-2.1-pro', 'qwen-image-3.0-pro']);
export const isQwenImageModel = (model: string) => models.has(model);

const qwenTierMaxPixels: Record<string, number> = {
  '1K': 1024 * 1024,
  '2K': 2048 * 2048,
};

/**
 * Exact Alibaba Model Studio Qwen Image settlement from returned usage multiplied by the job's
 * frozen regional route rate (plus per-input-image surcharge on qwen-image-3.0-pro edits).
 * Fail-closed on custom sizes, thinking mode, missing/mismatched usage, oversized dimensions,
 * or missing route tariff.
 */
export function observedQwenImageCostMicros(
  context: Pick<AdapterContext, 'input' | 'route'>,
  body: Record<string, unknown>,
): number | null {
  if (context.input.operation !== 'text-to-image' && context.input.operation !== 'image-edit')
    return null;
  const args = context.input.input;
  if (args.size || args.thinking === true) return null;
  const tier = (args.resolution ?? '1K').toUpperCase();
  const maxPixels = qwenTierMaxPixels[tier];
  if (!maxPixels) return null;
  const rate = context.route.rates.find(
    (entry) =>
      entry.unit === 'image' &&
      entry.resolution.toUpperCase() === tier &&
      (!entry.operation || entry.operation === 'text-to-image'),
  );
  if (!rate) return null;
  if (!body.usage || typeof body.usage !== 'object' || Array.isArray(body.usage)) return null;
  const usage = providerObject(body.usage);
  const rawCount = usage.image_count !== undefined ? usage.image_count : usage.output_image_count;
  if (typeof rawCount !== 'number' || !Number.isSafeInteger(rawCount) || rawCount !== 1)
    return null;
  const rawWidth = usage.width !== undefined ? usage.width : usage.output_width;
  const rawHeight = usage.height !== undefined ? usage.height : usage.output_height;
  if (rawWidth !== undefined || rawHeight !== undefined) {
    if (
      typeof rawWidth !== 'number' ||
      !Number.isSafeInteger(rawWidth) ||
      rawWidth <= 0 ||
      typeof rawHeight !== 'number' ||
      !Number.isSafeInteger(rawHeight) ||
      rawHeight <= 0 ||
      rawWidth * rawHeight > maxPixels
    )
      return null;
  }
  const refImages =
    context.input.operation === 'image-edit'
      ? (args.references ?? []).filter((ref) => ref.type === 'image').length
      : 0;
  if (context.input.operation === 'image-edit' && refImages < 1) return null;
  const isSingapore = context.route.deploymentId === 'alibaba-model-studio-ap-southeast-1';
  const perInputImageMicros =
    context.route.upstreamModelId === 'qwen-image-3.0-pro' ? (isSingapore ? 3_000 : 2_750) : 0;
  const total = rate.usdMicros * rawCount + refImages * perInputImageMicros;
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

function size(resolution: string, ratio = '1:1'): string | null {
  const tier = resolution.toUpperCase();
  if (!['1K', '2K'].includes(tier)) return null;
  const edge = tier === '2K' ? 2048 : 1024;
  const dimensions: Record<string, [number, number]> = {
    '1:1': [edge, edge],
    '4:3': [edge, (edge * 3) / 4],
    '3:4': [(edge * 3) / 4, edge],
    '16:9': tier === '1K' ? [1280, 720] : [2048, 1152],
    '9:16': tier === '1K' ? [720, 1280] : [1152, 2048],
  };
  const pair = dimensions[ratio];
  return pair ? `${pair[0]}*${pair[1]}` : null;
}

/** The size with the shape of a picture that is as large as its tier, and so its price, allows. */
function sizeLike(resolution: string, shape: number): string {
  const pixels = qwenTierMaxPixels[resolution.toUpperCase()]!;
  // Beyond 1:4 and 4:1, a side would leave the 512 to 4096 pixels that this adapter sends.
  const ratio = Math.min(4, Math.max(1 / 4, shape));
  const side = (length: number) => Math.floor(Math.sqrt(length) / 16) * 16;
  return `${side(pixels * ratio)}*${side(pixels / ratio)}`;
}

const alibabaRegions = new Set([
  'cn-beijing',
  'ap-southeast-1',
  'ap-northeast-1',
  'eu-central-1',
  'us-east-1',
  'cn-hongkong',
]);

/** All six Alibaba Cloud Model Studio regions document Qwen Image 2.1 Turbo/Pro and 3.0 Pro via regional workspace MaAS endpoints. */
export function createQwenImageAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; resolve?: PublicResolver } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? createPublicPinnedFetch({ resolve: options.resolve });
  const fields: (keyof GenerationArguments)[] = [
    'prompt',
    'negativePrompt',
    'resolution',
    'size',
    'aspectRatio',
    'references',
    'count',
    'seed',
    'promptExtend',
    'thinking',
    'watermark',
  ];
  function dimensions(args: GenerationArguments): string | null {
    if (!args.size)
      return args.aspectRatio === 'source' ? null : size(args.resolution ?? '', args.aspectRatio);
    const { width, height } = args.size;
    return Number.isInteger(width) &&
      Number.isInteger(height) &&
      width >= 512 &&
      height >= 512 &&
      width <= 4096 &&
      height <= 4096 &&
      width % 16 === 0 &&
      height % 16 === 0 &&
      width / height >= 1 / 8 &&
      width / height <= 8 &&
      width * height >= 262144 &&
      width * height <= 4194304
      ? `${width}*${height}`
      : null;
  }
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { deployment, route, input } = context;
    if (
      deployment.providerId !== 'alibaba' ||
      !alibabaRegions.has(deployment.endpointRegion) ||
      deployment.id !== `alibaba-model-studio-${deployment.endpointRegion}` ||
      !models.has(route.upstreamModelId)
    )
      return 'This Qwen adapter executes qualified Alibaba Model Studio regional routes only.';
    if (!['text-to-image', 'image-edit'].includes(input.operation))
      return 'Qwen image routes support text-to-image and image edits only.';
    const args = input.input;
    const issue = adapterInputIssue(context, fields) ?? referenceTypeIssue(input);
    if (issue) return issue;
    if (args.count !== undefined && args.count !== 1)
      return 'This Qwen adapter returns one image per task.';
    if (args.thinking === true && args.promptExtend !== true)
      return 'Qwen thinking requires promptExtend=true.';
    if (!dimensions(args)) return 'Unsupported exact Qwen image dimensions.';
    const references = referenceUrls(input);
    const maximum = route.upstreamModelId.startsWith('qwen-image-3.') ? 3 : 10;
    if (references.some((url) => !isPublicHttpsAssetUrl(url)))
      return 'Qwen reference images must use public HTTPS URLs without embedded credentials.';
    if (input.operation === 'text-to-image' && references.length)
      return 'Text-to-image does not accept reference assets.';
    if (input.operation === 'image-edit' && (references.length < 1 || references.length > maximum))
      return `The selected Qwen variant supports 1–${maximum} reference images.`;
    return null;
  }
  function auth(context: AdapterContext) {
    const credentials = alibabaCredentials(context.deployment, env);
    if (!credentials)
      throw credentialsRejected(
        `Configure matching Alibaba ${context.deployment.endpointRegion} credentials and workspace endpoint.`,
      );
    return {
      base: credentials.endpoint,
      headers: { Authorization: `Bearer ${credentials.apiKey}` },
    };
  }
  return {
    id: 'alibaba',
    supportedOperations: ['text-to-image', 'image-edit'],
    inputFields: () => fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' &&
      deployment.providerId === 'alibaba' &&
      alibabaRegions.has(deployment.endpointRegion) &&
      deployment.id === `alibaba-model-studio-${deployment.endpointRegion}` &&
      models.has(route.upstreamModelId) &&
      alibabaCredentials(deployment, env) !== null,
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const { input, route } = context;
      const credentials = auth(context);
      // An edit that names no shape keeps the one of its first picture.
      const shape =
        input.operation === 'image-edit' && !input.input.size && !input.input.aspectRatio
          ? firstReferenceShape(context.measuredInputs)
          : undefined;
      const body = await submitProviderJson(
        request,
        'Alibaba Qwen',
        `${credentials.base}/services/aigc/image-generation/generation`,
        { ...credentials.headers, 'X-DashScope-Async': 'enable' },
        {
          model: route.upstreamModelId,
          input: {
            messages: [
              {
                role: 'user',
                content: [
                  ...referenceUrls(input).map((url) => ({ image: url })),
                  { text: input.input.prompt },
                ],
              },
            ],
          },
          parameters: {
            n: 1,
            size: shape ? sizeLike(input.input.resolution!, shape) : dimensions(input.input),
            watermark: input.input.watermark ?? false,
            prompt_extend: input.input.promptExtend ?? false,
            enable_thinking: input.input.thinking ?? false,
            // Alibaba takes no -1, our value for a random seed, and picks one when seed is left out.
            ...(input.input.seed !== undefined && input.input.seed !== -1
              ? { seed: input.input.seed }
              : {}),
            ...(input.input.negativePrompt !== undefined
              ? { negative_prompt: input.input.negativePrompt }
              : {}),
          },
        },
      );
      return { upstreamId: assertAlibabaTaskId(body) };
    },
    async poll(context) {
      const credentials = auth(context);
      const body = await pollProviderJson(
        request,
        'Alibaba Qwen',
        `${credentials.base}/tasks/${encodeURIComponent(context.upstreamId)}`,
        credentials.headers,
      );
      const output = providerObject(body.output);
      if (output.task_status === 'PENDING' || output.task_status === 'RUNNING')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: output.task_status === 'PENDING' ? 'queued' : 'processing',
          }),
        };
      if (output.task_status === 'UNKNOWN')
        return {
          status: 'unknown',
          error: 'Qwen task cannot be resolved; billing requires reconciliation.',
        };
      if (output.task_status === 'CANCELED')
        return classifyAlibabaTaskCancellation(
          output,
          body,
          'Qwen cancelled this task without a delivered image. Billing requires reconciliation.',
        );
      if (output.task_status === 'FAILED') return classifyAlibabaTaskFailure(output, body);
      if (output.task_status !== 'SUCCEEDED')
        throw new Error('Qwen returned an unrecognized task status.');
      const choices = Array.isArray(output.choices) ? output.choices : [];
      const message =
        choices.length === 1 ? providerObject(providerObject(choices[0]).message) : {};
      const content = Array.isArray(message.content)
        ? message.content.map(providerObject).filter((item) => typeof item.image === 'string')
        : [];
      const image = content[0]?.image;
      if (content.length !== 1 || typeof image !== 'string' || !isPublicHttpsAssetUrl(image)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      return {
        status: 'succeeded',
        billedCostMicros: observedQwenImageCostMicros(context, body),
        outputs: [{ url: image, mediaType: 'image/png', fidelity: 'unverified' }],
      };
    },
  };
}
