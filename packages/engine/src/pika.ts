import {
  resolveRouteUpstreamModelId,
  routeUpstreamModelIds,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  sourceVideoUrl,
  numericDuration,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
} from './adapters.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { providerProgress } from './execution-telemetry.js';

const endpoints = new Map([
  ['pika/pika-h3-flex/text-to-video', 'text-to-video'],
  ['pika/pika-h3-flex/reference-to-video', 'reference-to-video'],
  ['pika/pika-h3-flex/image-to-video', 'image-to-video'],
]);
const happyWanEndpoints = new Map<string, Operation>(
  ['alibaba/happywan', 'alibaba/happywan-prime'].flatMap((prefix) =>
    (
      [
        ['text-to-video', 'text-to-video'],
        ['image-to-video', 'image-to-video'],
        ['reference-to-video', 'reference-to-video'],
        ['video-to-video', 'video-edit'],
        ['video-extension', 'video-extend'],
      ] as const
    ).map(([slug, operation]) => [`${prefix}/${slug}`, operation] as const),
  ),
);
const nanoBanana3Endpoints = new Map<string, Operation>([
  ['google/gemini-nano-banana-3/text-to-image', 'text-to-image'],
  ['google/gemini-nano-banana-3/image-to-image', 'image-edit'],
]);
interface PikaTtsSpec {
  kind: 'minimax' | 'elevenlabs-v4' | 'elevenlabs-v2';
  fields: readonly (keyof GenerationArguments)[];
  maxPrompt: number;
  formats: readonly ('mp3' | 'wav')[];
}
const pikaTtsEndpoints = new Map<string, PikaTtsSpec>([
  [
    'minimax/minimax-speech-2.8-hd/text-to-speech',
    {
      kind: 'minimax',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 50_000,
      formats: ['mp3', 'wav'],
    },
  ],
  [
    'minimax/minimax-speech-2.8-turbo/text-to-speech',
    {
      kind: 'minimax',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 50_000,
      formats: ['mp3', 'wav'],
    },
  ],
  [
    'elevenlabs/eleven-v4/text-to-speech',
    {
      kind: 'elevenlabs-v4',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-v4-turbo/text-to-speech',
    {
      kind: 'elevenlabs-v4',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-multilingual-v2/text-to-speech',
    {
      kind: 'elevenlabs-v2',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/eleven-turbo-v2-5/text-to-speech',
    {
      kind: 'elevenlabs-v2',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 40_000,
      formats: ['mp3'],
    },
  ],
]);
const nanoBanana3Resolutions = new Set(['1K', '2K', '4K', '8K']);
const nanoBanana3Ratios = new Set([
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
  '1:4',
  '4:1',
  '1:8',
  '8:1',
  'auto',
]);
const resolutions = new Set(['480p', '768p', '1080p', '2k', '4k']);
const happyWanResolutions = new Set(['480p', '720p', '1080p']);
const happyWanRatios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const ratios = new Set([
  'auto',
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
  '9:21',
]);

/** Pika API adapter for H3 Flex and Alibaba HappyWan / HappyWan Prime routes. */
export function createPikaAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields: (keyof GenerationArguments)[] = [
    'prompt',
    'duration',
    'resolution',
    'aspectRatio',
    'references',
    'firstFrame',
    'lastFrame',
    'seed',
    'audio',
    'count',
    'outputFormat',
    'promptExpansion',
  ];
  function fieldsFor(context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] {
    const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
    const ttsSpec = pikaTtsEndpoints.get(upstream);
    if (ttsSpec) return [...ttsSpec.fields];
    const nb3Op = nanoBanana3Endpoints.get(upstream);
    if (nb3Op) {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'outputFormat',
        'thinkingLevel',
        'background',
        'count',
        ...(nb3Op === 'image-edit' ? ['references' as const] : []),
      ];
    }
    const happyWanOp = happyWanEndpoints.get(upstream);
    if (!happyWanOp) return fields;
    return [
      'prompt',
      'resolution',
      'aspectRatio',
      'audio',
      'watermark',
      'count',
      'outputFormat',
      ...(happyWanOp === 'video-edit' ? [] : ['duration' as const]),
      ...(happyWanOp === 'image-to-video' ? ['firstFrame' as const, 'lastFrame' as const] : []),
      ...(happyWanOp === 'reference-to-video' ? ['references' as const] : []),
      ...(happyWanOp === 'video-edit' || happyWanOp === 'video-extend'
        ? ['sourceVideo' as const, 'references' as const]
        : []),
    ];
  }
  function preflight({ input, route, deployment }: Omit<AdapterContext, 'jobId'>): string | null {
    const upstream = resolveRouteUpstreamModelId(route, input.operation);
    const ttsSpec = pikaTtsEndpoints.get(upstream);
    if (ttsSpec) {
      if (deployment.providerId !== 'pika' || input.operation !== 'text-to-speech')
        return 'Unsupported Pika text-to-speech route or operation.';
      const issue = adapterInputIssue({ input, route, deployment }, ttsSpec.fields);
      if (issue) return issue;
      const args = input.input;
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'Pika text-to-speech requires non-empty text.';
      if (args.prompt.length > ttsSpec.maxPrompt)
        return `This Pika text-to-speech endpoint accepts at most ${ttsSpec.maxPrompt.toLocaleString('en-US')} characters.`;
      const format = args.outputFormat ?? 'mp3';
      if (!ttsSpec.formats.includes(format as 'mp3' | 'wav'))
        return ttsSpec.formats.length === 1
          ? `This Pika text-to-speech endpoint outputs ${ttsSpec.formats[0]!.toUpperCase()} only.`
          : 'This Pika text-to-speech endpoint supports MP3 or WAV output.';
      if (
        ttsSpec.kind === 'minimax' &&
        args.speed !== undefined &&
        (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
      )
        return 'Pika MiniMax Speech speed must be between 0.5 and 2.0.';
      return null;
    }
    const nb3Op = nanoBanana3Endpoints.get(upstream);
    if (nb3Op) {
      if (deployment.providerId !== 'pika' || nb3Op !== input.operation)
        return 'Unsupported Pika Nano Banana 3 route or operation.';
      const args = input.input;
      const issue =
        adapterInputIssue({ input, route, deployment }, fieldsFor({ input, route, deployment })) ??
        referenceTypeIssue(input, ['image']);
      if (issue) return issue;
      if (!(args.prompt ?? '').trim()) return 'Pika Nano Banana 3 requires a prompt.';
      if ((args.prompt ?? '').length > 50_000)
        return 'Pika Nano Banana 3 prompt exceeds 50,000 characters; it will not be truncated.';
      if (!nanoBanana3Resolutions.has((args.resolution ?? '1K').toUpperCase()))
        return 'Pika Nano Banana 3 supports 1K, 2K, 4K, and 8K resolution.';
      if (args.count !== undefined && args.count !== 1)
        return 'Pika Nano Banana 3 returns one image per job.';
      if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat))
        return 'Pika Nano Banana 3 supports PNG and JPEG output only.';
      if (args.background === 'transparent' && args.outputFormat === 'jpeg')
        return 'Pika Nano Banana 3 transparent background requires PNG output.';
      if (
        args.thinkingLevel !== undefined &&
        !['minimal', 'medium', 'high'].includes(args.thinkingLevel)
      )
        return 'Pika Nano Banana 3 supports minimal, medium, or high thinkingLevel.';
      const imageRefs = referenceUrls(input, 'image');
      if (input.operation === 'text-to-image') {
        if (imageRefs.length) return 'Text-to-image does not accept reference images.';
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
      } else if (imageRefs.length < 1 || imageRefs.length > 14) {
        return 'Pika Nano Banana 3 image editing requires 1–14 image references.';
      }
      if (
        args.aspectRatio &&
        !(input.operation === 'image-edit' && args.aspectRatio === 'source') &&
        !nanoBanana3Ratios.has(args.aspectRatio)
      )
        return 'Unsupported Pika Nano Banana 3 aspect ratio.';
      return null;
    }
    const happyWanOp = happyWanEndpoints.get(upstream);
    if (happyWanOp) {
      if (deployment.providerId !== 'pika' || happyWanOp !== input.operation)
        return 'Unsupported Pika HappyWan route or operation.';
      if (input.previousJobId)
        return 'Pika HappyWan requires an explicit sourceVideo asset rather than previousJobId.';
      const args = input.input;
      const issue =
        adapterInputIssue({ input, route, deployment }, fieldsFor({ input, route, deployment })) ??
        referenceTypeIssue(input, ['image', 'video', 'audio']);
      if (issue) return issue;
      if (!(args.prompt ?? '').trim()) return 'Pika HappyWan requires a prompt.';
      if ((args.prompt ?? '').length > 20_000)
        return 'Pika HappyWan prompt exceeds 20,000 characters; it will not be truncated.';
      if (!happyWanResolutions.has((args.resolution ?? '').toLowerCase()))
        return 'Pika HappyWan supports 480p, 720p, and 1080p resolution.';
      if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Pika returns MP4.';
      if (
        input.operation !== 'video-edit' &&
        args.duration !== undefined &&
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 2 ||
          numericDuration(input) > 45)
      )
        return 'Pika HappyWan duration must be an integer from 2 through 45 seconds or auto.';
      if (referenceUrls(input, 'image').length > 50)
        return 'Pika HappyWan supports at most 50 reference images.';
      if (referenceUrls(input, 'audio').length > 10)
        return 'Pika HappyWan supports at most 10 reference audio clips.';
      if (input.operation === 'text-to-video') {
        if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (input.operation === 'image-to-video') {
        if (!(args.firstFrame || args.lastFrame))
          return 'Pika HappyWan image-to-video requires firstFrame, lastFrame, or both.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (input.operation === 'reference-to-video') {
        if (!args.references?.length)
          return 'Pika HappyWan reference-to-video requires at least one reference asset.';
        if (referenceUrls(input, 'video').length > 10)
          return 'Pika HappyWan supports at most 10 reference videos.';
        if (
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto' &&
          !happyWanRatios.has(args.aspectRatio)
        )
          return 'Unsupported Pika HappyWan aspect ratio.';
        return null;
      }
      if (!args.sourceVideo) return `Pika HappyWan ${input.operation} requires sourceVideo.`;
      if (referenceUrls(input, 'video').length > 9)
        return `Pika HappyWan ${input.operation} supports at most 9 additional reference videos.`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'Pika HappyWan video-edit and video-extend preserve source aspect ratio.';
      return null;
    }
    if (deployment.providerId !== 'pika' || endpoints.get(upstream) !== input.operation)
      return 'Unsupported Pika H3 Flex route or operation.';
    if (!resolutions.has((input.input.resolution ?? '').toLowerCase()))
      return 'Unsupported H3 Flex resolution.';
    if (
      !Number.isInteger(input.input.duration) ||
      numericDuration(input) < 5 ||
      numericDuration(input) > 15
    )
      return 'Pika H3 Flex requires an integer duration from 5 through 15 seconds.';
    if (
      input.input.aspectRatio &&
      input.input.aspectRatio !== 'source' &&
      !ratios.has(input.input.aspectRatio)
    )
      return 'Unsupported H3 Flex aspect ratio.';
    if (
      input.routing?.fidelity === 'native' &&
      !['480p', '768p'].includes((input.input.resolution ?? '').toLowerCase())
    )
      return 'H3 Flex resolutions above 768p use an upscaler and do not satisfy native fidelity.';
    const args = input.input,
      issue = adapterInputIssue({ input, route, deployment }, fields);
    if (issue) return issue;
    if (args.audio === false) return 'Pika H3 Flex native audio cannot be disabled.';
    if (args.count !== undefined && args.count !== 1) return 'Pika returns one video per job.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') return 'Pika returns MP4.';
    if (
      args.promptExpansion !== undefined &&
      args.promptExpansion !== false &&
      args.promptExpansion !== 'disabled' &&
      args.promptExpansion !== 'none'
    )
      return 'Additional Pika rewrite billing is not implemented; choose disabled.';
    const typeIssue = referenceTypeIssue(input);
    if (typeIssue) return typeIssue;
    const references = referenceUrls(input);
    if (
      input.operation === 'text-to-video' &&
      (references.length || args.firstFrame || args.lastFrame)
    )
      return 'Text-to-video does not accept media.';
    if (
      input.operation === 'image-to-video' &&
      (!(args.firstFrame || args.lastFrame) || references.length)
    )
      return 'Pika frame generation needs firstFrame or lastFrame without references.';
    if (
      input.operation === 'reference-to-video' &&
      (references.length < 1 || references.length > 9 || args.firstFrame || args.lastFrame)
    )
      return 'This Pika reference integration requires1–9 images without strict frames.';
    if (args.aspectRatio === 'source' && !(args.firstFrame || args.lastFrame))
      return 'Source ratio requires a frame image.';
    return null;
  }
  function auth() {
    if (!env.PIKA_API_KEY) throw new SubmissionRejected('Configure PIKA_API_KEY for Pika.');
    return { 'X-API-Key': env.PIKA_API_KEY };
  }
  return {
    id: 'pika',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-speech',
    ],
    preflight,
    inputFields: fieldsFor,
    isConfigured: (route, deployment) =>
      route.adapter === 'pika' &&
      deployment.providerId === 'pika' &&
      routeUpstreamModelIds(route).some(
        (upstream) =>
          endpoints.has(upstream) ||
          happyWanEndpoints.has(upstream) ||
          nanoBanana3Endpoints.has(upstream) ||
          pikaTtsEndpoints.has(upstream),
      ) &&
      Boolean(env.PIKA_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const { input, route } = context;
      const upstream = resolveRouteUpstreamModelId(route, input.operation);
      const args = input.input;
      let payload: Record<string, unknown>;
      const ttsSpec = pikaTtsEndpoints.get(upstream);
      if (ttsSpec) {
        if (ttsSpec.kind === 'minimax') {
          payload = {
            text: args.prompt,
            voice_id: args.voice ?? 'Wise_Woman',
            format: args.outputFormat ?? 'mp3',
            ...(args.speed !== undefined ? { speed: args.speed } : {}),
          };
        } else if (ttsSpec.kind === 'elevenlabs-v4') {
          payload = {
            text: args.prompt,
            voice: args.voice ?? 'darian',
          };
        } else {
          payload = {
            text: args.prompt,
            voice_id: args.voice ?? '21m00Tcm4TlvDq8ikWAM',
          };
        }
      } else if (nanoBanana3Endpoints.has(upstream)) {
        payload = {
          prompt: args.prompt,
          num_images: 1,
          aspect_ratio:
            args.aspectRatio === 'source'
              ? 'auto'
              : (args.aspectRatio ?? (input.operation === 'image-edit' ? 'auto' : '1:1')),
          output_format: args.outputFormat ?? 'png',
          resolution: (args.resolution ?? '1K').toUpperCase(),
          thinking_level: args.thinkingLevel ?? 'medium',
          background: args.background ?? 'auto',
          ...(input.operation === 'image-edit'
            ? { image_urls: referenceUrls(input, 'image') }
            : {}),
        };
      } else if (happyWanEndpoints.has(upstream)) {
        const imageRefs = referenceUrls(input, 'image');
        const videoRefs = referenceUrls(input, 'video');
        const audioRefs = referenceUrls(input, 'audio');
        const ratio =
          !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
            ? 'adaptive'
            : args.aspectRatio;
        payload = {
          prompt: args.prompt,
          resolution: (args.resolution ?? '').toLowerCase(),
          audio: args.audio ?? true,
          watermark: args.watermark ?? false,
          ...(input.operation !== 'video-edit' && input.operation !== 'video-extend'
            ? { ratio }
            : {}),
          ...(input.operation !== 'video-edit'
            ? { duration: args.duration ?? (input.operation === 'video-extend' ? 'auto' : 5) }
            : {}),
          ...(input.operation === 'image-to-video'
            ? {
                ...(args.firstFrame ? { first_frame_url: frameUrl(input, 'first') } : {}),
                ...(args.lastFrame ? { last_frame_url: frameUrl(input, 'last') } : {}),
              }
            : {}),
          ...(input.operation === 'video-edit' || input.operation === 'video-extend'
            ? { video_url: sourceVideoUrl(input) }
            : {}),
          ...(input.operation === 'reference-to-video' ||
          input.operation === 'video-edit' ||
          input.operation === 'video-extend'
            ? {
                ...(imageRefs.length ? { reference_image_urls: imageRefs } : {}),
                ...(videoRefs.length ? { reference_video_urls: videoRefs } : {}),
                ...(audioRefs.length ? { reference_audio_urls: audioRefs } : {}),
              }
            : {}),
        };
      } else {
        payload = {
          prompt: args.prompt,
          ...(args.seed === undefined ? {} : { seed: args.seed }),
          ...(args.firstFrame ? { image: frameUrl(input, 'first') } : {}),
          ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
          duration: args.duration,
          resolution: (args.resolution ?? '').toLowerCase(),
          aspect_ratio: args.aspectRatio === 'source' ? 'auto' : (args.aspectRatio ?? '16:9'),
          rewrite: false,
          output_mode: 'video',
          ...(input.operation === 'reference-to-video'
            ? { references: referenceUrls(input).map((url) => ({ type: 'image', url })) }
            : {}),
        };
      }
      const body = await submitProviderJson(
        request,
        'Pika',
        `https://api.dev.pika.art/v1/media/${upstream}`,
        { ...auth(), 'Idempotency-Key': context.jobId },
        payload,
      );
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'Pika',
        `https://api.dev.pika.art/v1/media/jobs/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'queued' || body.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      const billing = providerObject(body.billing);
      const charge =
        billing.state === 'settled' &&
        typeof billing.charge_micro_usd === 'number' &&
        Number.isSafeInteger(billing.charge_micro_usd) &&
        billing.charge_micro_usd >= 0
          ? billing.charge_micro_usd
          : null;
      const retry = charge === null ? { retryAfterMs: 30_000 } : {};
      const settleCost = (succeeded: boolean) => {
        const cost = customerTariffFloorMicros(context.route, context.input, charge, { succeeded });
        const costEvidence: AdapterCostEvidence | undefined =
          context.costEvidenceScope && cost.billedCostMicros !== null
            ? {
                workspaceId: context.costEvidenceScope.workspaceId,
                jobId: context.costEvidenceScope.jobId,
                routeId: context.costEvidenceScope.routeId,
                credentialIdentity: context.costEvidenceScope.credentialIdentity,
                evidence: {
                  attemptId: context.costEvidenceScope.attemptId,
                  providerId: context.costEvidenceScope.providerId,
                  deploymentId: context.costEvidenceScope.deploymentId,
                  upstreamReference: context.costEvidenceScope.upstreamReference,
                  reference: `pika-billing:${
                    /^[^\s\u0000-\u001f]{1,180}$/.test(context.upstreamId)
                      ? context.upstreamId
                      : context.costEvidenceScope.attemptId
                  }`,
                  basis: 'provider-billed-usd',
                  currency: 'USD',
                  amountMicros: cost.billedCostMicros,
                },
              }
            : undefined;
        return {
          billedCostMicros: cost.billedCostMicros,
          ...(cost.supplierCostMicros !== null && cost.supplierCostMicros !== cost.billedCostMicros
            ? { supplierCostMicros: cost.supplierCostMicros }
            : {}),
          ...(costEvidence ? { costEvidence } : {}),
        };
      };
      if (body.status === 'cancelled')
        return {
          status: 'cancelled',
          error: 'Pika cancelled this job. The final provider charge is tracked separately.',
          ...settleCost(false),
          ...retry,
        };
      if (body.status === 'failed')
        return {
          status: 'failed',
          failureCategory: 'unknown',
          error: 'Pika generation failed. The final provider charge is tracked separately.',
          ...settleCost(false),
          ...retry,
        };
      const output = providerObject(body.output);
      const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
      if (pikaTtsEndpoints.has(upstream)) {
        const audio = providerObject(output.audio);
        if (
          body.status !== 'completed' ||
          typeof audio.url !== 'string' ||
          !isPublicHttpsAssetUrl(audio.url)
        )
          throw new Error('Pika has not returned a supported audio asset.');
        const expectedType =
          (context.input.input.outputFormat ?? 'mp3') === 'wav' ? 'audio/wav' : 'audio/mpeg';
        if (typeof audio.content_type === 'string') {
          const normalized = audio.content_type.toLowerCase().split(';')[0]?.trim();
          const canonical =
            normalized === 'audio/mp3'
              ? 'audio/mpeg'
              : normalized === 'audio/x-wav' || normalized === 'audio/wave'
                ? 'audio/wav'
                : normalized;
          if (canonical !== expectedType)
            throw new Error('Pika audio output did not match the requested format.');
        }
        return {
          status: 'succeeded',
          ...settleCost(true),
          ...retry,
          outputs: [{ url: audio.url, mediaType: expectedType, fidelity: 'unverified' }],
        };
      }
      if (nanoBanana3Endpoints.has(upstream)) {
        const images = Array.isArray(output.images) ? output.images.map(providerObject) : [];
        const first = images[0];
        if (
          body.status !== 'completed' ||
          images.length !== 1 ||
          typeof first?.url !== 'string' ||
          !isPublicHttpsAssetUrl(first.url)
        )
          throw new Error('Pika has not returned a supported image asset.');
        const expectedType =
          (context.input.input.outputFormat ?? 'png') === 'jpeg' ? 'image/jpeg' : 'image/png';
        if (typeof first.content_type === 'string') {
          const normalized = first.content_type.toLowerCase().split(';')[0]?.trim();
          const canonical = normalized === 'image/jpg' ? 'image/jpeg' : normalized;
          if (canonical !== expectedType)
            throw new Error('Pika image output did not match the requested format.');
        }
        return {
          status: 'succeeded',
          ...settleCost(true),
          ...retry,
          outputs: [{ url: first.url, mediaType: expectedType, fidelity: 'unverified' }],
        };
      }
      const video = providerObject(output.video);
      if (
        body.status !== 'completed' ||
        typeof video.url !== 'string' ||
        !isPublicHttpsAssetUrl(video.url)
      )
        throw new Error('Pika has not returned a supported video asset.');
      return {
        status: 'succeeded',
        ...settleCost(true),
        ...retry,
        outputs: [{ url: video.url, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
