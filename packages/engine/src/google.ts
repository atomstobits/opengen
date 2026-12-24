import {
  adapterInputIssue,
  assetReferenceUrl,
  referenceTypeIssue,
  referenceUrls,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { detectedMediaType, readPublicAsset, outputLimitBytes } from './output.js';
import type { GenerationArguments } from '@media-router/contracts';
import { whiteWhereClear } from './mask.js';
import type { StoreProviderImage } from './openai.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import {
  isGooglePreGenerationZeroBillFailure,
  observedGoogleImageCostMicros,
} from './google-usage.js';
import { providerFailureError } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';

const googleImageModels: Record<
  string,
  {
    resolutions: readonly string[];
    upscaleResolutions?: readonly string[];
    thinkingLevels: readonly string[];
    allowGrounding: boolean;
    allowBackground?: boolean;
    allowMask?: boolean;
    allowUpscale?: boolean;
    outputFormats: readonly ('png' | 'jpeg')[];
    defaultOutputFormat: 'png' | 'jpeg';
  }
> = {
  'gemini-nano-banana-3': {
    resolutions: ['1K', '2K', '4K', '8K'],
    upscaleResolutions: ['2K', '4K', '8K'],
    thinkingLevels: ['minimal', 'medium', 'high'],
    allowGrounding: true,
    allowBackground: true,
    allowMask: true,
    allowUpscale: true,
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
  },
  'gemini-nano-banana-2.1': {
    resolutions: ['1K', '2K', '4K'],
    thinkingLevels: ['minimal', 'medium', 'high'],
    allowGrounding: true,
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
  },
  'gemini-3-pro-image': {
    resolutions: ['1K', '2K', '4K'],
    thinkingLevels: ['high'],
    allowGrounding: true,
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
  },
  'gemini-3.1-flash-image': {
    resolutions: ['0.5K', '1K', '2K', '4K'],
    thinkingLevels: ['minimal', 'high'],
    allowGrounding: true,
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
  },
  'gemini-3.1-flash-lite-image': {
    resolutions: ['1K'],
    thinkingLevels: ['minimal', 'high'],
    allowGrounding: false,
    outputFormats: ['jpeg'],
    defaultOutputFormat: 'jpeg',
  },
};
const ratios = new Set([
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

/** Store the interaction ID before retrieving the generated image, so polling remains restartable. */
export function createGoogleImageAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderImage;
    captureOutputs?: CaptureProviderOutputs;
    readAsset?: typeof readPublicAsset;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => {
    const spec = googleImageModels[context.route.upstreamModelId];
    if (context.input.operation === 'image-upscale' && spec?.allowUpscale) {
      return ['references', 'resolution', 'outputFormat'];
    }
    return [
      'prompt',
      'references',
      'resolution',
      'aspectRatio',
      'count',
      'outputFormat',
      'seed',
      'thinkingLevel',
      'systemPrompt',
      ...(spec?.allowGrounding ? ['grounding' as const] : []),
      ...(spec?.allowBackground ? ['background' as const] : []),
      ...(spec?.allowMask && context.input.operation === 'image-edit' ? ['mask' as const] : []),
    ];
  };
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const spec = googleImageModels[context.route.upstreamModelId];
    if (context.deployment.providerId !== 'google' || !spec)
      return 'Unsupported Google Nano Banana model or deployment.';
    const allowedOps = spec.allowUpscale
      ? ['text-to-image', 'image-edit', 'image-upscale']
      : ['text-to-image', 'image-edit'];
    if (!allowedOps.includes(context.input.operation))
      return spec.allowUpscale
        ? 'This Google adapter supports text-to-image, image editing, and image upscaling only.'
        : 'This Google adapter supports text-to-image and image editing only.';
    const issue = adapterInputIssue(context, fields(context)) ?? referenceTypeIssue(context.input);
    if (issue) return issue;
    const args = context.input.input;
    const references = referenceUrls(context.input);
    if (context.input.previousJobId || context.previousUpstreamId)
      return 'Owned Nano Banana multi-turn continuation is not implemented by this adapter.';
    if (context.input.operation === 'image-upscale') {
      if (references.length !== 1)
        return 'This Google upscale adapter requires exactly one source image reference.';
      if (!spec.upscaleResolutions?.includes((args.resolution ?? '2K').toUpperCase()))
        return 'Google Nano Banana 3 direct upsampling supports 2K, 4K, and 8K output sizes.';
      if (args.outputFormat && !spec.outputFormats.includes(args.outputFormat as 'png' | 'jpeg'))
        return 'This Google adapter supports documented PNG and JPEG output only.';
      return null;
    }
    if (context.input.operation === 'text-to-image' && references.length)
      return 'Text-to-image does not accept references.';
    if (
      context.input.operation === 'image-edit' &&
      (references.length < 1 || references.length > 14)
    )
      return 'Nano Banana edits require 1–14 reference images.';
    if (args.mask) {
      if (!spec.allowMask || context.input.operation !== 'image-edit')
        return 'Hard mask editing is supported only on Google Nano Banana 3 image-edit.';
      if (references.length < 1 || references.length + 1 > 14)
        return 'Google Nano Banana 3 masked edits support 1–13 reference images plus 1 binary PNG mask.';
    }
    if (!spec.resolutions.includes((args.resolution ?? '').toUpperCase()))
      return 'Unsupported Nano Banana output size.';
    if (args.thinkingLevel && !spec.thinkingLevels.includes(args.thinkingLevel))
      return 'Unsupported Nano Banana thinkingLevel.';
    if (args.aspectRatio === 'source' && references.length !== 1)
      return 'Source ratio requires exactly one source image on this Google adapter.';
    if (args.aspectRatio && args.aspectRatio !== 'source' && !ratios.has(args.aspectRatio))
      return 'Unsupported Nano Banana aspect ratio.';
    if (args.count !== undefined && args.count !== 1)
      return 'This Google adapter produces one image; prompt-requested counts are not guaranteed.';
    if (args.outputFormat && !spec.outputFormats.includes(args.outputFormat as 'png' | 'jpeg'))
      return spec.outputFormats.length === 1 && spec.outputFormats[0] === 'jpeg'
        ? 'Google Nano Banana 2 Lite supports JPEG output only.'
        : 'This Google adapter supports documented PNG and JPEG output only.';
    if (args.background === 'transparent' && args.outputFormat === 'jpeg')
      return 'Nano Banana 3 transparent background requires PNG output.';
    if (args.grounding)
      return 'Google Search grounding requires downstream citation delivery, which is not implemented by this adapter.';
    return null;
  }
  function auth() {
    const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
    if (!key) throw credentialsRejected('Configure GEMINI_API_KEY for Google.');
    if (!(options.captureOutputs || options.storeOutput))
      throw configurationRejected('Configure a private output store for Google.');
    return { 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' };
  }
  return {
    id: 'google',
    supportedOperations: ['text-to-image', 'image-edit', 'image-upscale'],
    preflight,
    inputFields: fields,
    isConfigured: (route, deployment) =>
      route.adapter === 'google' &&
      deployment.providerId === 'google' &&
      Boolean(googleImageModels[route.upstreamModelId]) &&
      Boolean(
        (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) &&
        (options.captureOutputs || options.storeOutput),
      ),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const args = context.input.input;
      const spec = googleImageModels[context.route.upstreamModelId]!;
      const isUpscale = context.input.operation === 'image-upscale';
      const references: Record<string, unknown>[] = [];
      let total = 0;
      for (const url of referenceUrls(context.input)) {
        try {
          const asset = await (options.readAsset ?? readPublicAsset)(url, {
            maxBytes: 20 * 1024 * 1024,
          });
          total += asset.bytes.length;
          if (
            total > 20 * 1024 * 1024 ||
            !['image/png', 'image/jpeg', 'image/webp'].includes(asset.mediaType)
          )
            throw new Error('Unsupported reference type or size.');
          references.push({
            type: 'image',
            mime_type: asset.mediaType,
            data: asset.bytes.toString('base64'),
          });
        } catch {
          throw new SubmissionRejected(
            'A Nano Banana reference could not be read safely within the 20 MiB total limit. No provider generation was submitted.',
            {
              failureCategory: 'invalid',
              providerCode: 'media_download_failed',
              field: 'input.references',
              verifiedZeroBill: true,
            },
          );
        }
      }
      let maskPart: Record<string, unknown> | undefined;
      if (args.mask) {
        const maskUrl = assetReferenceUrl(args.mask);
        if (!maskUrl) {
          throw new SubmissionRejected(
            'A Nano Banana mask requires a resolved public HTTPS URL. No provider generation was submitted.',
            {
              failureCategory: 'invalid',
              providerCode: 'invalid_request',
              field: 'input.mask',
              verifiedZeroBill: true,
            },
          );
        }
        try {
          const maskAsset = await (options.readAsset ?? readPublicAsset)(maskUrl, {
            maxBytes: 20 * 1024 * 1024,
          });
          total += maskAsset.bytes.length;
          if (total > 20 * 1024 * 1024 || maskAsset.mediaType !== 'image/png')
            throw new Error('Mask must be a binary PNG within the 20 MiB total limit.');
          references[0] = {
            ...references[0],
            annotations: [{ type: 'image_metadata', reference_type: 'base_image' }],
          };
          maskPart = {
            type: 'image',
            mime_type: 'image/png',
            // Our masks are see-through where the picture may change, and Google wants white there.
            data: ((await whiteWhereClear(maskAsset.bytes)) ?? maskAsset.bytes).toString('base64'),
            annotations: [{ type: 'image_metadata', reference_type: 'mask' }],
          };
        } catch {
          throw new SubmissionRejected(
            'A Nano Banana mask must be a valid PNG readable within the 20 MiB total input limit. No provider generation was submitted.',
            {
              failureCategory: 'invalid',
              providerCode: 'unsupported_media_format',
              field: 'input.mask',
              verifiedZeroBill: true,
            },
          );
        }
      }
      const outputFormat = args.outputFormat ?? spec.defaultOutputFormat;
      const targetSize = (args.resolution ?? (isUpscale ? '2K' : '1K')).toUpperCase();
      const maxResponseBytes = targetSize === '8K' ? 140_000_000 : 32_000_000;
      const inputParts: Record<string, unknown>[] = isUpscale
        ? references
        : maskPart
          ? [
              references[0]!,
              maskPart,
              ...references.slice(1),
              { type: 'text', text: args.prompt ?? '' },
            ]
          : [{ type: 'text', text: args.prompt ?? '' }, ...references];
      const generationConfig = isUpscale
        ? { image_config: { task: 'upscale' } }
        : args.seed !== undefined || args.thinkingLevel !== undefined
          ? {
              ...(args.seed !== undefined ? { seed: args.seed } : {}),
              ...(args.thinkingLevel !== undefined ? { thinking_level: args.thinkingLevel } : {}),
            }
          : undefined;
      const body = await submitProviderJson(
        request,
        'Google',
        'https://generativelanguage.googleapis.com/v1beta/interactions',
        auth(),
        {
          model: context.route.upstreamModelId,
          input: inputParts,
          ...(!isUpscale && args.systemPrompt !== undefined
            ? { system_instruction: args.systemPrompt }
            : {}),
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          ...(!isUpscale && args.grounding === false ? { tools: [] } : {}),
          store: true,
          response_format: {
            type: 'image',
            mime_type: outputFormat === 'jpeg' ? 'image/jpeg' : 'image/png',
            // Google calls its half-K size by its pixels.
            image_size: targetSize === '0.5K' ? '512' : targetSize,
            ...(!isUpscale && args.aspectRatio && args.aspectRatio !== 'source'
              ? { aspect_ratio: args.aspectRatio }
              : {}),
            ...(!isUpscale && args.background !== undefined ? { background: args.background } : {}),
          },
        },
        {
          timeoutMs: 90_000,
          maxBytes: maxResponseBytes,
          providerKind: 'google',
          renewSubmissionLease: context.renewSubmissionLease,
          leaseMs: context.submissionLeaseMs,
        },
      );
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const targetSize = (context.input.input.resolution ?? '').toUpperCase();
      const maxResponseBytes = targetSize === '8K' ? 140_000_000 : 32_000_000;
      const body = await pollProviderJson(
        request,
        'Google',
        `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(context.upstreamId)}`,
        auth(),
        maxResponseBytes,
      );
      if (body.status === 'in_progress') return { status: 'running' };
      const billedCostMicros = observedGoogleImageCostMicros(body, context.route.upstreamModelId);
      if (body.status === 'cancelled') {
        const classified = classifyProviderErrorBody(body, { provider: 'google' });
        const structuredError =
          classified.failureCategory !== 'unknown'
            ? classified.structuredError
            : providerFailureError('technical', 'cancelled');
        return {
          status: 'cancelled',
          structuredError,
          error: structuredError.message,
          billedCostMicros,
          ...(billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
        };
      }
      if (body.status === 'failed') {
        const classified = classifyProviderErrorBody(body, { provider: 'google' });
        const confirmedZeroBill =
          billedCostMicros === 0 ||
          (billedCostMicros === null &&
            isGooglePreGenerationZeroBillFailure(body, classified.failureCategory));
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedZeroBill ? 0 : billedCostMicros,
          ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
        };
      }
      if (body.status !== 'completed') throw new Error('Unrecognized Google interaction status.');
      const images = (Array.isArray(body.steps) ? body.steps : []).flatMap((value) => {
        const step = providerObject(value);
        return step.type === 'model_output' && Array.isArray(step.content)
          ? step.content.map(providerObject).filter((block) => block.type === 'image')
          : [];
      });
      if (images.length === 0) {
        const classified = classifyProviderErrorBody(body, { provider: 'google' });
        const hasTextOnlyModelOutput = (Array.isArray(body.steps) ? body.steps : []).some(
          (value) => {
            const step = providerObject(value);
            return (
              step.type === 'model_output' &&
              Array.isArray(step.content) &&
              step.content.some((block) => providerObject(block).type === 'text')
            );
          },
        );
        const failureCategory =
          classified.failureCategory !== 'unknown'
            ? classified.failureCategory
            : hasTextOnlyModelOutput
              ? 'policy'
              : 'technical';
        const structuredError =
          classified.failureCategory !== 'unknown'
            ? classified.structuredError
            : hasTextOnlyModelOutput
              ? providerFailureError('policy', 'output_moderated')
              : providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory,
          structuredError,
          error: structuredError.message,
          billedCostMicros,
          ...(billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
        };
      }
      const image = images[0];
      const spec = googleImageModels[context.route.upstreamModelId];
      const expectedType =
        (context.input.input.outputFormat ?? spec?.defaultOutputFormat) === 'jpeg'
          ? 'image/jpeg'
          : 'image/png';
      if (
        images.length !== 1 ||
        image?.mime_type !== expectedType ||
        typeof image.data !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data) ||
        image.data.length % 4 !== 0
      )
        throw new Error('Google has not returned the requested single image format.');
      const bytes = Buffer.from(image.data, 'base64');
      if (bytes.byteLength > outputLimitBytes || detectedMediaType(bytes) !== expectedType)
        throw new Error('Google output did not match the requested image format.');
      if (options.captureOutputs)
        return captureProviderResult(
          options.captureOutputs,
          context,
          [{ kind: 'inline', bytes, mediaType: expectedType }],
          billedCostMicros,
        );
      const asset = await options.storeOutput!({
        jobId: context.jobId,
        bytes,
        mediaType: expectedType,
      });
      const url = new URL(asset.url);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid store URL.');
      return {
        status: 'succeeded',
        billedCostMicros,
        outputs: [{ ...asset, mediaType: expectedType, fidelity: 'unverified' }],
      };
    },
  };
}
