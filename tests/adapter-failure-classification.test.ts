import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  resolveRouteUpstreamModelId,
  type GenerateInput,
  type GenerationArguments,
} from '@media-router/contracts';
import {
  createEngine,
  loadCoreMigrations,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type EngineCommercialHooks,
  type ProviderAdapter,
  type TerminalFailureObservation,
} from '@media-router/engine';
import { jobError, normalizeJobError } from '../packages/engine/src/execution-telemetry.js';
import {
  observedGoogleImageCostMicros,
  observedGoogleVideoCostMicros,
} from '../packages/engine/src/google-usage.js';
import { privateStorageFixture } from './helpers/private-storage.js';
import { createBytePlusAdapter } from '../packages/engine/src/byteplus.js';
import { createBytePlusVideoAdapter } from '../packages/engine/src/byteplus-video.js';
import { createBytePlusTtsAdapter } from '../packages/engine/src/byteplus-tts.js';
import { createBytePlusAudioAdapter } from '../packages/engine/src/byteplus-audio.js';
import { createReplicateAdapter } from '../packages/engine/src/replicate.js';
import { createKlingAdapter } from '../packages/engine/src/kling.js';
import { createPikaAdapter } from '../packages/engine/src/pika.js';
import { createBflAdapter } from '../packages/engine/src/bfl.js';
import { createGoogleImageAdapter } from '../packages/engine/src/google.js';
import { createGoogleVideoAdapter } from '../packages/engine/src/google-video.js';
import { createMiniMaxAdapter } from '../packages/engine/src/minimax.js';
import { createMiniMaxImageAdapter } from '../packages/engine/src/minimax-image.js';
import { createMiniMaxTtsAdapter } from '../packages/engine/src/minimax-tts.js';
import { createOpenAIAdapter } from '../packages/engine/src/openai.js';
import { createQwenImageAdapter } from '../packages/engine/src/qwen.js';
import { createRunwayAdapter } from '../packages/engine/src/runway.js';
import { createXaiAdapter } from '../packages/engine/src/xai.js';
import { createAlibabaTtsAdapter } from '../packages/engine/src/alibaba-tts.js';
import { createElevenLabsAdapter } from '../packages/engine/src/elevenlabs.js';
import { createFalAdapter } from '../packages/engine/src/fal.js';

const SECRET_SENTINEL = 'sk-live-secret-prompt-do-not-leak-9911';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const dummyStoreOutput = async () => ({
  url: 'https://assets.example.com/stored.bin',
  mediaType: 'image/png',
  fidelity: 'unverified' as const,
});

function routeContext(
  adapterId: string,
  upstreamModelId: string,
  overrides: {
    operation?: GenerateInput['operation'];
    input?: Partial<GenerationArguments>;
  } = {},
): AdapterContext {
  const operation = overrides.operation ?? 'text-to-video';
  const route = catalog.routes.find(
    (entry) =>
      entry.adapter === adapterId &&
      (entry.upstreamModelId === upstreamModelId ||
        resolveRouteUpstreamModelId(entry, operation) === upstreamModelId),
  );
  if (!route) {
    throw new Error(`Missing catalog route for adapter=${adapterId}, upstream=${upstreamModelId}`);
  }
  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId)!;
  const defaultInput: GenerationArguments =
    operation === 'text-to-speech'
      ? { prompt: 'Hello world.' }
      : operation === 'text-to-image' || operation === 'image-edit'
        ? {
            prompt: 'A quiet mountain lake.',
            resolution: '1K',
            aspectRatio: '1:1',
          }
        : {
            prompt: 'A paper boat drifting across calm water.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          };
  return {
    jobId: '00000000-0000-4000-8000-000000000099',
    route,
    deployment,
    input: {
      modelId: route.modelId,
      operation,
      input: {
        ...defaultInput,
        ...overrides.input,
      },
    },
  };
}

function assertNoLeak(value: unknown) {
  expect(JSON.stringify(value)).not.toContain(SECRET_SENTINEL);
  expect(JSON.stringify(value)).not.toContain('sk-live-secret');
}

describe('HTTP 4xx submission rejection classification and verifiedZeroBill', () => {
  it('classifies structured 400/422/401/429 rejections with verifiedZeroBill=true and zero raw text leak', async () => {
    const ctx = routeContext('openai', 'gpt-image-2.5-flare', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });

    const policyAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse(
          {
            error: {
              code: 'moderation_blocked',
              type: 'image_generation_user_error',
              message: `Your request was rejected by safety system: ${SECRET_SENTINEL}`,
            },
          },
          400,
        ),
    });
    const policyErr = await policyAdapter.submit(ctx).catch((e) => e);
    expect(policyErr).toBeInstanceOf(SubmissionRejected);
    expect(policyErr).toMatchObject({
      failureCategory: 'policy',
      providerCode: 'content_policy_violation',
      verifiedZeroBill: true,
    });
    assertNoLeak(policyErr.message);

    const maskAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse(
          {
            error: {
              code: 'invalid_request_error',
              param: 'mask',
              message: `Mask PNG invalid ${SECRET_SENTINEL}`,
            },
          },
          400,
        ),
    });
    const maskErr = await maskAdapter.submit(ctx).catch((e) => e);
    expect(maskErr).toBeInstanceOf(SubmissionRejected);
    expect(maskErr).toMatchObject({
      failureCategory: 'invalid',
      field: 'input.mask',
      verifiedZeroBill: true,
    });
    assertNoLeak(maskErr.message);

    const rateAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({ error: { code: 'rate_limit_exceeded', message: SECRET_SENTINEL } }, 429),
    });
    const rateErr = await rateAdapter.submit(ctx).catch((e) => e);
    expect(rateErr).toBeInstanceOf(SubmissionRejected);
    expect(rateErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'provider_rate_limited',
      verifiedZeroBill: true,
    });

    const authAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({ error: { code: 'invalid_api_key', message: SECRET_SENTINEL } }, 401),
    });
    const authErr = await authAdapter.submit(ctx).catch((e) => e);
    expect(authErr).toBeInstanceOf(SubmissionRejected);
    expect(authErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
      verifiedZeroBill: true,
    });

    // HTTP 408 and 5xx MUST remain SubmissionUnknown (never verifiedZeroBill / never blind retry)
    const timeoutAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () => jsonResponse({ error: { message: 'timeout' } }, 408),
    });
    await expect(timeoutAdapter.submit(ctx)).rejects.toBeInstanceOf(SubmissionUnknown);

    const serverErrAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () => jsonResponse({ error: { message: 'boom' } }, 502),
    });
    await expect(serverErrAdapter.submit(ctx)).rejects.toBeInstanceOf(SubmissionUnknown);
  });

  it('attaches verifiedZeroBill=true and semantic metadata on preflight and missing-credential rejections', async () => {
    const ctx = routeContext('byteplus', 'dreamina-seedance-2-5-260628', {
      operation: 'text-to-video',
      input: { resolution: '4K', duration: 5, aspectRatio: '16:9' },
    });
    const adapter = createBytePlusVideoAdapter({ env: { BYTEPLUS_API_KEY: 'fixture' } });
    const preflightErr = await adapter.submit(ctx).catch((e) => e);
    expect(preflightErr).toBeInstanceOf(SubmissionRejected);
    expect(preflightErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_resolution',
      field: 'input.resolution',
      verifiedZeroBill: true,
    });

    const validCtx = routeContext('byteplus', 'dreamina-seedance-2-5-260628', {
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
    });
    const unconfigured = createBytePlusVideoAdapter({ env: {} });
    const credErr = await unconfigured.submit(validCtx).catch((e) => e);
    expect(credErr).toBeInstanceOf(SubmissionRejected);
    expect(credErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
      verifiedZeroBill: true,
    });
  });

  it.each([
    ['InvalidParameter.TaskTypeMismatch', /Use video-edit or video-extend.*or reword the prompt/],
    ['InvalidParameter.TaskTypeConstraint', /Use video-edit or video-extend.*or reword the prompt/],
    [
      'InvalidParameter.Ratio',
      /^This generation request could not be accepted\. Check your parameters and try again\.$/,
    ],
  ])('says what to do about the BytePlus code %s', async (code, message) => {
    const adapter = createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({ error: { code, message: 'The ratio does not fit the edit task.' } }, 400),
    });
    const refused = await adapter
      .submit(
        routeContext('byteplus', 'dreamina-seedance-2-5-260628', { operation: 'text-to-video' }),
      )
      .catch((error) => error);
    expect(refused).toMatchObject({ failureCategory: 'invalid', verifiedZeroBill: true });
    const { providerCode, field } = refused;
    expect(jobError('submission_rejected', { providerCode, field }).message).toMatch(message);
  });
});

describe('Flagship adapters: failure classification, leak-free structuredError, and zero-bill proof', () => {
  it('byteplus-video classifies policy/invalid/technical failures, proves $0 only without tokens/output, and keeps expired/cancelled/billed-token failures null', async () => {
    const ctx = {
      ...routeContext('byteplus', 'dreamina-seedance-2-5-260628'),
      upstreamId: 'cgt-bp-1',
    };

    const cases = [
      {
        body: {
          status: 'failed',
          error: {
            code: 'RealPersonNotSupported',
            message: `Realistic human face detected in ${SECRET_SENTINEL}`,
          },
        },
        expectCategory: 'policy',
        expectCode: 'provider_policy_rejected',
        expectProviderCode: 'real_human_face_restricted',
        expectCost: 0,
      },
      {
        body: {
          status: 'failed',
          error: {
            code: 'InvalidParameter.ImageSize',
            message: `Image dimensions out of range ${SECRET_SENTINEL}`,
          },
          usage: { completion_tokens: 0, total_tokens: 0 },
        },
        expectCategory: 'invalid',
        expectCode: 'provider_invalid_input',
        expectProviderCode: 'media_dimensions_out_of_range',
        expectCost: 0,
      },
      {
        body: {
          status: 'failed',
          error: { code: 'InternalServiceError', message: SECRET_SENTINEL },
        },
        expectCategory: 'technical',
        expectCode: 'provider_failed',
        expectProviderCode: 'internal_error',
        expectCost: 0,
      },
      {
        // Non-zero completion_tokens MUST stay fail-closed (null)
        body: {
          status: 'failed',
          error: { code: 'OutputVideoSensitiveContentDetected', message: SECRET_SENTINEL },
          usage: { completion_tokens: 32_000, total_tokens: 32_000 },
        },
        expectCategory: 'policy',
        expectCode: 'provider_policy_rejected',
        expectProviderCode: 'output_moderated',
        expectCost: null,
      },
      {
        // Unrecognized/empty failure stays unknown + null
        body: { status: 'failed' },
        expectCategory: 'unknown',
        expectCode: 'provider_outcome_unknown',
        expectProviderCode: undefined,
        expectCost: null,
      },
    ] as const;

    for (const c of cases) {
      const adapter = createBytePlusVideoAdapter({
        env: { BYTEPLUS_API_KEY: 'fixture' },
        fetch: async () => jsonResponse(c.body),
      });
      const res = await adapter.poll(ctx);
      expect(res.status).toBe('failed');
      expect(res.failureCategory).toBe(c.expectCategory);
      expect(res.billedCostMicros).toBe(c.expectCost);
      expect(res.structuredError?.code).toBe(c.expectCode);
      expect(res.structuredError?.providerCode).toBe(c.expectProviderCode);
      expect(normalizeJobError(res.structuredError)).toEqual(res.structuredError);
      assertNoLeak(res);
    }

    // Expired and cancelled remain uncertain (never 0)
    const expired = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ status: 'expired' }),
    }).poll(ctx);
    expect(expired.status).toBe('unknown');
    expect(expired.billedCostMicros).toBeUndefined();

    const cancelled = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ status: 'cancelled' }),
    }).poll(ctx);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.billedCostMicros).toBeNull();
  });

  it('byteplus image (Seedream) classifies 4xx rejections and 200 body.error with zero-bill safety', async () => {
    const ctx = routeContext('byteplus', 'dola-seedream-5-5-261028', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });

    const rej400 = await createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse(
          {
            error: {
              code: 'InputTextSensitiveContentDetected',
              message: `Blocked ${SECRET_SENTINEL}`,
            },
          },
          400,
        ),
    })
      .submit(ctx)
      .catch((e) => e);
    expect(rej400).toBeInstanceOf(SubmissionRejected);
    expect(rej400).toMatchObject({
      failureCategory: 'policy',
      providerCode: 'content_policy_violation',
      verifiedZeroBill: true,
    });
    assertNoLeak(rej400.message);

    const bodyErr = await createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: 'DownloadFailed', message: `Could not fetch ${SECRET_SENTINEL}` },
        }),
    }).submit(ctx);
    expect(bodyErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'media_download_failed',
      },
    });
    assertNoLeak(bodyErr);
  });

  it('byteplus-tts classifies streaming error events and proves $0 only when zero audio chunks arrived', async () => {
    const ctx = routeContext('byteplus', 'dola-seed-tts-3.0', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello.', voice: 'stokie_en' },
    });

    const preAudioErr = await createBytePlusTtsAdapter({
      env: { BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        new Response(
          `${JSON.stringify({ event: 'error', code: 'InvalidVoice', message: `voice_id invalid ${SECRET_SENTINEL}` })}\n`,
          { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
        ),
    }).submit(ctx);
    expect(preAudioErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_voice',
        field: 'input.voice',
      },
    });
    assertNoLeak(preAudioErr);

    // Partial audio already streamed -> billing MUST stay null!
    const midStreamErr = await createBytePlusTtsAdapter({
      env: { BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        new Response(
          `${JSON.stringify({ event: 'audio', audio: Buffer.from('ID3test').toString('base64') })}\n${JSON.stringify({ event: 'error', code: 'InternalError', message: SECRET_SENTINEL })}\n`,
          { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
        ),
    }).submit(ctx);
    expect(midStreamErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    assertNoLeak(midStreamErr);
  });

  it('byteplus-audio classifies body.error and proves $0 only when zero usage and no audio URL', async () => {
    const ctx = routeContext('byteplus', 'dola-seed-audio-1-5-261128', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello audio.' },
    });

    const zeroBill = await createBytePlusAudioAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: 'InputTextSensitiveContentDetected', message: SECRET_SENTINEL },
        }),
    }).submit(ctx);
    expect(zeroBill.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: { code: 'provider_policy_rejected' },
    });
    assertNoLeak(zeroBill);

    const withUsage = await createBytePlusAudioAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: 'InternalServiceError', message: SECRET_SENTINEL },
          usage: { duration_ms: 4000 },
        }),
    }).submit(ctx);
    expect(withUsage.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
  });

  it('replicate settles classified public-model failures at $0 (including predict_time > 0) while staying fail-closed on ambiguous envelopes', async () => {
    const ctx = {
      ...routeContext('replicate', 'bytedance/seedance-2.5'),
      upstreamId: 'rep-1',
    };

    // predict_time: 0 -> confirmed $0
    const zeroCompute = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: `NSFW content detected for ${SECRET_SENTINEL}`,
          metrics: { predict_time: 0 },
        }),
    }).poll(ctx);
    expect(zeroCompute).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });
    assertNoLeak(zeroCompute);

    // Never started (started_at: null, no metrics) -> confirmed $0
    const neverStarted = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          started_at: null,
          error: `Invalid input: unsupported aspect_ratio ${SECRET_SENTINEL}`,
        }),
    }).poll(ctx);
    expect(neverStarted).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
      },
    });
    assertNoLeak(neverStarted);

    // Public official model failure with predict_time > 0 and no output -> confirmed $0 per Replicate docs
    const ranCompute = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          model: 'bytedance/seedance-2.5',
          output: null,
          data_removed: false,
          started_at: '2026-12-01T00:00:00Z',
          error: `CUDA out of memory ${SECRET_SENTINEL}`,
          metrics: { predict_time: 14.2 },
        }),
    }).poll(ctx);
    expect(ranCompute).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
    });
    assertNoLeak(ranCompute);

    // started_at set with missing predict_time -> confirmed $0 on public official model with classified error & no output
    const startedMissingMetrics = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          started_at: '2026-12-01T00:00:00Z',
          error: 'Prediction timed out',
        }),
    }).poll(ctx);
    expect(startedMissingMetrics).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'timeout' },
    });

    // Fail-closed guards: data_removed: true, non-empty output, deployment set, model mismatch, or unknown error -> MUST stay null!
    for (const [label, body] of [
      [
        'data_removed=true',
        {
          status: 'failed',
          output: null,
          data_removed: true,
          error: 'Service is temporarily unavailable. Please try again later. (E004)',
          metrics: { predict_time: 617.97 },
        },
      ],
      [
        'non-empty output',
        {
          status: 'failed',
          output: 'https://replicate.delivery/partial.mp4',
          data_removed: false,
          error: 'Prediction timed out',
          metrics: { predict_time: 20 },
        },
      ],
      [
        'dedicated deployment',
        {
          status: 'failed',
          deployment: 'org/private-deploy',
          output: null,
          data_removed: false,
          error: 'CUDA out of memory',
          metrics: { predict_time: 14.2 },
        },
      ],
      [
        'model mismatch',
        {
          status: 'failed',
          model: 'other/pipeline-model',
          output: null,
          data_removed: false,
          error: 'CUDA out of memory',
          metrics: { predict_time: 14.2 },
        },
      ],
      [
        'unclassified error',
        {
          status: 'failed',
          output: null,
          data_removed: false,
          error: 'Opaque failure with no recognizable classification',
          metrics: { predict_time: 14.2 },
        },
      ],
    ] as const) {
      const guarded = await createReplicateAdapter({
        env: { REPLICATE_API_TOKEN: 'fixture' },
        storeOutput: dummyStoreOutput,
        fetch: async () => jsonResponse(body),
      }).poll(ctx);
      expect(guarded.status, label).toBe('failed');
      expect(guarded.billedCostMicros, label).toBeNull();
      expect(guarded.verifiedZeroBill, label).toBeUndefined();
    }

    // Unaudited upstream model ID -> MUST stay fail-closed (null)
    const unaudited = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          model: 'custom/private-pipeline',
          output: null,
          data_removed: false,
          error: 'CUDA out of memory',
          metrics: { predict_time: 14.2 },
        }),
    }).poll({
      ...ctx,
      route: { ...ctx.route, upstreamModelId: 'custom/private-pipeline' },
    });
    expect(unaudited.status).toBe('failed');
    expect(unaudited.billedCostMicros).toBeNull();
    expect(unaudited.verifiedZeroBill).toBeUndefined();
  });

  it('kling classifies task failures and proves $0 only when billing/usage/outputs are absent or zero', async () => {
    const ctx = {
      ...routeContext('kling', 'kling-4.0'),
      upstreamId: 'kl-1',
    };

    const zeroPolicy = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 0,
          data: [
            {
              id: 'kl-1',
              status: 'failed',
              error: { code: 1301, message: `Risk control triggered ${SECRET_SENTINEL}` },
              billing: [],
            },
          ],
        }),
    }).poll(ctx);
    expect(zeroPolicy).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: { code: 'provider_policy_rejected' },
    });
    assertNoLeak(zeroPolicy);

    const downloadInvalid = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 0,
          data: [
            {
              id: 'kl-1',
              status: 'failed',
              error_code: 1201,
              fail_reason: `Failed to download image ${SECRET_SENTINEL}`,
            },
          ],
        }),
    }).poll(ctx);
    expect(downloadInvalid).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'media_download_failed',
      },
    });
    assertNoLeak(downloadInvalid);

    // Kling /tasks emits `billing: [{ amount: "0" }]` (omitting charge_type/currency) on unbilled failures.
    {
      const klingZeroBilling = await createKlingAdapter({
        env: { KLING_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            code: 0,
            data: [
              {
                id: 'kl-1',
                status: 'failed',
                outputs: [],
                message: `The video height should not be less than 700px and larger than 4553px. ${SECRET_SENTINEL}`,
                billing: [{ amount: '0' }],
              },
            ],
          }),
      }).poll(ctx);
      expect(klingZeroBilling).toMatchObject({
        status: 'failed',
        failureCategory: 'invalid',
        billedCostMicros: 0,
        verifiedZeroBill: true,
        structuredError: {
          code: 'provider_invalid_input',
          providerCode: 'media_dimensions_out_of_range',
        },
      });
      assertNoLeak(klingZeroBilling);

      const klingRiskControlZero = await createKlingAdapter({
        env: { KLING_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            code: 0,
            data: [
              {
                id: 'kl-1',
                status: 'failed',
                outputs: [],
                message: `Failure to pass the risk control system ${SECRET_SENTINEL}`,
                billing: [{ amount: '0' }],
              },
            ],
          }),
      }).poll(ctx);
      expect(klingRiskControlZero).toMatchObject({
        status: 'failed',
        failureCategory: 'policy',
        billedCostMicros: 0,
        verifiedZeroBill: true,
        structuredError: {
          code: 'provider_policy_rejected',
          providerCode: 'content_policy_violation',
        },
      });
      assertNoLeak(klingRiskControlZero);
    }

    // Non-cash unit billing entry MUST stay null!
    const unitPackFail = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 0,
          data: [
            {
              id: 'kl-1',
              status: 'failed',
              error_code: 5000,
              billing: [{ charge_type: 'unit', amount: '1.5' }],
            },
          ],
        }),
    }).poll(ctx);
    expect(unitPackFail).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });

    // Malformed non-array `billing` or `outputs` MUST preserve billedCostMicros: null!
    const malformedBilling = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 0,
          data: [
            {
              id: 'kl-1',
              status: 'failed',
              error_code: 5000,
              billing: { charge_type: 'cash', currency: 'USD', amount: '1.00' },
            },
          ],
        }),
    }).poll(ctx);
    expect(malformedBilling).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });

    const malformedOutputs = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 0,
          data: [
            {
              id: 'kl-1',
              status: 'failed',
              error_code: 5000,
              billing: [],
              outputs: { type: 'video', url: 'https://cdn.klingai.example/out.mp4' },
            },
          ],
        }),
    }).poll(ctx);
    expect(malformedOutputs).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
  });

  it('preserves billedCostMicros: null on malformed containers across BytePlus, Replicate, BFL, and Runway', async () => {
    const bpImgMalformed = await createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: 'InputTextSensitiveContentDetected', message: SECRET_SENTINEL },
          data: { url: 'https://cdn.example/unexpected.png' },
        }),
    }).submit(
      routeContext('byteplus', 'dola-seedream-5-5-261028', {
        operation: 'text-to-image',
        input: { resolution: '1K', aspectRatio: '1:1' },
      }),
    );
    expect(bpImgMalformed.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
    });

    const replicateMalformedMetrics = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: 'NSFW content detected',
          metrics: '14.2',
        }),
    }).poll({
      ...routeContext('replicate', 'bytedance/seedance-2.5'),
      upstreamId: 'rep-malformed',
    });
    expect(replicateMalformedMetrics).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
    });

    const bflMalformedCost = await createBflAdapter({
      env: { BFL_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'Request Moderated',
          cost: { amount: 4 },
        }),
    }).poll({
      ...routeContext('bfl', 'flux-3-video', {
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'api.bfl.ai/bfl-malformed',
    });
    expect(bflMalformedCost).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
    });

    const runwayMalformedOutput = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'FAILED',
          failureCode: 'INPUT_PREPROCESSING.ASSET_DOWNLOAD',
          output: { url: 'https://cdn.example/unexpected.mp4' },
        }),
    }).poll({
      ...routeContext('runway', 'kling_4', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'rw-malformed',
    });
    expect(runwayMalformedOutput).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: null,
    });
    expect(runwayMalformedOutput.verifiedZeroBill).toBeUndefined();

    // MiniMax image error responses carrying nonzero or incomplete token-detail containers MUST stay null.
    const minimaxImgCtx = routeContext('minimax', 'MiniMax-H3-Image', {
      operation: 'text-to-image',
      input: { resolution: '2K', aspectRatio: '1:1' },
    });
    const minimaxDetailUsageErr = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: '1000', message: `Internal error ${SECRET_SENTINEL}` },
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            total_tokens: 0,
            input_tokens_details: { text_tokens: 50, image_tokens: 0 },
          },
        }),
    }).submit(minimaxImgCtx);
    expect(minimaxDetailUsageErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    expect(minimaxDetailUsageErr.immediateResult?.verifiedZeroBill).toBeUndefined();
    assertNoLeak(minimaxDetailUsageErr);

    const minimaxOutputDetailOnlyErr = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: '1000', message: `Internal error ${SECRET_SENTINEL}` },
          usage: {
            output_tokens_details: { image_tokens: 120 },
          },
        }),
    }).submit(minimaxImgCtx);
    expect(minimaxOutputDetailOnlyErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    expect(minimaxOutputDetailOnlyErr.immediateResult?.verifiedZeroBill).toBeUndefined();
    assertNoLeak(minimaxOutputDetailOnlyErr);

    const minimaxConservedZeroErr = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: '1002', message: `Rate limited ${SECRET_SENTINEL}` },
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            total_tokens: 0,
            input_tokens_details: { text_tokens: 0, image_tokens: 0 },
            output_tokens_details: { text_tokens: 0, image_tokens: 0 },
          },
        }),
    }).submit(minimaxImgCtx);
    expect(minimaxConservedZeroErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(minimaxConservedZeroErr);

    const openaiCtx = routeContext('openai', 'gpt-image-2.5-flare', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });
    const openaiSvgUsageErr = await createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          error: { code: 'internal_error', message: `Transient failure ${SECRET_SENTINEL}` },
          svg_usage: { output_tokens: 500 },
        }),
    }).submit(openaiCtx);
    expect(openaiSvgUsageErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    expect(openaiSvgUsageErr.immediateResult?.verifiedZeroBill).toBeUndefined();
    assertNoLeak(openaiSvgUsageErr);

    const openaiCleanZeroErr = await createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          error: { code: 'content_policy_violation', message: SECRET_SENTINEL },
        }),
    }).submit(openaiCtx);
    expect(openaiCleanZeroErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(openaiCleanZeroErr);
  });

  it('pika classifies failures, settles 0 on settled/released billing, and keeps pending billing null with retryAfterMs', async () => {
    const ctx = {
      ...routeContext('pika', 'pika/pika-h3-flex/text-to-video', {
        input: { resolution: '768p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'pk-1',
    };

    const settledZero = await createPikaAdapter({
      env: { PIKA_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'content_policy_violation', message: SECRET_SENTINEL },
          billing: { state: 'settled', charge_micro_usd: 0 },
        }),
    }).poll(ctx);
    expect(settledZero).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: { code: 'provider_policy_rejected' },
    });
    expect(settledZero.retryAfterMs).toBeUndefined();
    assertNoLeak(settledZero);

    const releasedZero = await createPikaAdapter({
      env: { PIKA_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'invalid_request', message: 'unsupported resolution' },
          billing: { state: 'released' },
        }),
    }).poll(ctx);
    expect(releasedZero).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_resolution',
      },
    });

    const pendingBill = await createPikaAdapter({
      env: { PIKA_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'internal_error', message: SECRET_SENTINEL },
          billing: { state: 'pending' },
        }),
    }).poll(ctx);
    expect(pendingBill).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
      retryAfterMs: 30_000,
    });
    assertNoLeak(pendingBill);
  });
});

describe('Remaining adapters: failure classification and billing safety', () => {
  it('bfl distinguishes Request Moderated ($0 pre-compute) vs Content Moderated (null unless cost:0) and Error (technical)', async () => {
    const ctx = {
      ...routeContext('bfl', 'flux-3-video', {
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'api.bfl.ai/bfl-1',
    };

    const reqMod = await createBflAdapter({
      env: { BFL_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ status: 'Request Moderated' }),
    }).poll(ctx);
    expect(reqMod).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });

    const contentMod = await createBflAdapter({
      env: { BFL_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ status: 'Content Moderated' }),
    }).poll(ctx);
    expect(contentMod).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'output_moderated',
      },
    });

    const internalErr = await createBflAdapter({
      env: { BFL_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ status: 'Error', cost: 0 }),
    }).poll(ctx);
    expect(internalErr).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
    });
  });

  it('google image and video classify gRPC/safety failures while preserving exact observed token cost', async () => {
    const imgCtx = {
      ...routeContext('google', 'gemini-nano-banana-3', {
        operation: 'text-to-image',
        input: { resolution: '1K', aspectRatio: '1:1' },
      }),
      upstreamId: 'int-img-1',
    };
    const imgFailed = await createGoogleImageAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: {
            status: 'INVALID_ARGUMENT',
            message: `Unsupported aspect_ratio ${SECRET_SENTINEL}`,
          },
          usage: {
            total_tokens: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
            output_tokens_by_modality: [],
          },
        }),
    }).poll(imgCtx);
    expect(imgFailed).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_aspect_ratio',
      },
    });
    assertNoLeak(imgFailed);

    const vidCtx = {
      ...routeContext('google', 'gemini-omni-1.2-flash', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'int-vid-1',
    };
    const vidFailed = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { status: 'RESOURCE_EXHAUSTED', message: SECRET_SENTINEL },
        }),
    }).poll(vidCtx);
    expect(vidFailed).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
      structuredError: { code: 'provider_failed', providerCode: 'provider_rate_limited' },
    });
    expect(vidFailed.verifiedZeroBill).toBeUndefined();
    assertNoLeak(vidFailed);

    // Bare Google gRPC codes (including INTERNAL / CANCELLED with generic messages) and jailbreak
    for (const [grpcCode, expectedCategory, expectedCode, expectedProviderCode] of [
      ['INTERNAL', 'technical', 'provider_failed', 'internal_error'],
      ['ABORTED', 'technical', 'provider_failed', 'internal_error'],
      ['DEADLINE_EXCEEDED', 'technical', 'provider_failed', 'timeout'],
      ['UNAVAILABLE', 'technical', 'provider_failed', 'provider_overloaded'],
      ['RESOURCE_EXHAUSTED', 'technical', 'provider_failed', 'provider_rate_limited'],
      ['FAILED_PRECONDITION', 'invalid', 'provider_invalid_input', 'invalid_request'],
      ['INVALID_ARGUMENT', 'invalid', 'provider_invalid_input', 'invalid_request'],
      ['CANCELLED', 'technical', 'provider_failed', 'cancelled'],
      ['jailbreak', 'policy', 'provider_policy_rejected', 'content_policy_violation'],
    ] as const) {
      const res = await createGoogleVideoAdapter({
        env: { GEMINI_API_KEY: 'fixture' },
        storeOutput: dummyStoreOutput,
        fetch: async () =>
          jsonResponse({
            status: 'failed',
            error: {
              code: grpcCode,
              message: `There was a problem processing your request. ${SECRET_SENTINEL}`,
            },
          }),
      }).poll(vidCtx);
      expect(res).toMatchObject({
        status: 'failed',
        failureCategory: expectedCategory,
        billedCostMicros: null,
        structuredError: {
          code: expectedCode,
          providerCode: expectedProviderCode,
        },
      });
      expect(res.verifiedZeroBill).toBeUndefined();
      assertNoLeak(res);
    }

    // body.steps[] inspection: extract model_output finish_reason/safety_ratings while ignoring user_input prose
    const stepSafetyFail = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          steps: [
            { type: 'user_input', content: [{ type: 'text', text: `timeout ${SECRET_SENTINEL}` }] },
            { type: 'model_output', finish_reason: 'SAFETY' },
          ],
        }),
    }).poll(vidCtx);
    expect(stepSafetyFail).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });
    assertNoLeak(stepSafetyFail);

    const stepBlockedRatingFail = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          steps: [{ type: 'model_output', safety_ratings: [{ category: 'HARM', blocked: true }] }],
        }),
    }).poll(vidCtx);
    expect(stepBlockedRatingFail).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });

    // User prompt keywords alone MUST NOT skew classification or leak.
    const userPromptOnlyFail = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          steps: [
            {
              type: 'user_input',
              content: [{ type: 'text', text: `internal timeout safety ${SECRET_SENTINEL}` }],
            },
          ],
        }),
    }).poll(vidCtx);
    expect(userPromptOnlyFail).toMatchObject({
      status: 'failed',
      failureCategory: 'unknown',
      billedCostMicros: null,
      structuredError: { code: 'provider_outcome_unknown' },
    });
    assertNoLeak(userPromptOnlyFail);

    // Cancelled Google interactions return closed-set structuredError (not provider_outcome_unknown)
    const vidCancelled = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () => jsonResponse({ status: 'cancelled' }),
    }).poll(vidCtx);
    expect(vidCancelled).toMatchObject({
      status: 'cancelled',
      billedCostMicros: null,
      structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
    });

    // Specific error.code inside a cancelled interaction is not shadowed by top-level status="cancelled"
    const vidCancelledInvalid = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'cancelled',
          error: { code: 'INVALID_ARGUMENT', message: `Unsupported duration ${SECRET_SENTINEL}` },
        }),
    }).poll(vidCtx);
    expect(vidCancelledInvalid).toMatchObject({
      status: 'cancelled',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_duration',
        field: 'input.duration',
      },
    });
    assertNoLeak(vidCancelledInvalid);

    // google-usage.ts: omitted/null output_tokens_by_modality with conserved outputTokens === 0 settles cleanly,
    // while absent usage, malformed modality containers, or non-zero outputTokens without breakdown fail closed.
    const vidZeroTokenOmittedModality = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'INTERNAL', message: SECRET_SENTINEL },
          usage: {
            total_tokens: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
          },
        }),
    }).poll(vidCtx);
    expect(vidZeroTokenOmittedModality).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
    });
    assertNoLeak(vidZeroTokenOmittedModality);

    expect(
      observedGoogleVideoCostMicros(
        {
          usage: {
            total_tokens: 150,
            total_input_tokens: 100,
            total_output_tokens: 0,
            total_thought_tokens: 50,
            output_tokens_by_modality: null,
          },
        },
        'gemini-omni-1.2-flash',
      ),
    ).toBe(600);
    expect(
      observedGoogleVideoCostMicros(
        {
          usage: {
            total_tokens: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
            output_tokens_by_modality: 'malformed',
          },
        },
        'gemini-omni-1.2-flash',
      ),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros(
        {
          usage: {
            total_tokens: 100,
            total_input_tokens: 0,
            total_output_tokens: 100,
          },
        },
        'gemini-nano-banana-3',
      ),
    ).toBeNull();
  });

  it('minimax video, image, and tts classify MiniMax numeric error codes with zero-bill safety', async () => {
    const vidCtx = {
      ...routeContext('minimax', 'MiniMax-H3', {
        operation: 'text-to-video',
        input: { resolution: '768p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'mm-vid-1',
    };
    const vidFail = await createMiniMaxAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          base_resp: { status_code: 1026, status_msg: `Sensitive content ${SECRET_SENTINEL}` },
          task: { status: 'failed' },
        }),
    }).poll(vidCtx);
    expect(vidFail).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
    });
    assertNoLeak(vidFail);

    const imgCtx = routeContext('minimax', 'MiniMax-H3-Image', {
      operation: 'text-to-image',
      input: { resolution: '2K', aspectRatio: '1:1' },
    });
    const imgFail = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { code: '1002', message: `Rate limited ${SECRET_SENTINEL}` },
        }),
    }).submit(imgCtx);
    expect(imgFail.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      structuredError: { code: 'provider_failed', providerCode: 'provider_rate_limited' },
    });
    assertNoLeak(imgFail);

    const ttsCtx = routeContext('minimax', 'speech-2.8-hd', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello.', voice: 'English_expressive_narrator' },
    });
    const ttsFail = await createMiniMaxTtsAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          base_resp: { status_code: 2013, status_msg: `invalid voice_id ${SECRET_SENTINEL}` },
        }),
    }).submit(ttsCtx);
    expect(ttsFail.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_voice',
        field: 'input.voice',
      },
    });
    assertNoLeak(ttsFail);
  });

  it('qwen and alibaba-tts use classifyAlibabaTaskFailure with structuredError and zero-bill checks', async () => {
    const qwenCtx = {
      ...routeContext('alibaba', 'qwen-image-3.0-pro', {
        operation: 'text-to-image',
        input: { resolution: '1K', aspectRatio: '1:1' },
      }),
      upstreamId: 'qw-1',
    };
    const qwenRegionPrefix = `ALIBABA_${qwenCtx.deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    const qwenFail = await createQwenImageAdapter({
      env: {
        [`${qwenRegionPrefix}_API_KEY`]: 'fixture',
        [`${qwenRegionPrefix}_ENDPOINT`]: 'https://dashscope-intl.aliyuncs.com/api/v1',
      },
      fetch: async () =>
        jsonResponse({
          output: {
            task_status: 'FAILED',
            code: 'DownloadFailed',
            message: `Cannot download ${SECRET_SENTINEL}`,
          },
        }),
    }).poll(qwenCtx);
    expect(qwenFail).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'media_download_failed',
      },
    });
    assertNoLeak(qwenFail);

    const ttsCtx = routeContext('alibaba', 'qwen3-tts-flash', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello Alibaba.' },
    });
    const ttsRegionPrefix = `ALIBABA_${ttsCtx.deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    const ttsEnv = {
      [`${ttsRegionPrefix}_API_KEY`]: 'fixture',
      [`${ttsRegionPrefix}_ENDPOINT`]: 'https://dashscope-intl.aliyuncs.com/api/v1',
    };
    const ttsFailZero = await createAlibabaTtsAdapter({
      env: ttsEnv,
      fetch: async () =>
        jsonResponse({
          code: 'DataInspectionFailed',
          message: `Blocked ${SECRET_SENTINEL}`,
        }),
    }).submit(ttsCtx);
    expect(ttsFailZero.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: { code: 'provider_policy_rejected' },
    });
    assertNoLeak(ttsFailZero);

    // Non-zero usage.characters MUST fail closed (null) while preserving known failureCategory!
    const ttsFailWithChars = await createAlibabaTtsAdapter({
      env: ttsEnv,
      fetch: async () =>
        jsonResponse({
          code: 'InternalError',
          usage: { characters: 14 },
        }),
    }).submit(ttsCtx);
    expect(ttsFailWithChars.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: null,
    });
    expect(ttsFailWithChars.immediateResult?.verifiedZeroBill).toBeUndefined();
  });

  it('runway classifies failureCode and proves $0 only on non-safety pre-compute INPUT_PREPROCESSING failures', async () => {
    const ctx = {
      ...routeContext('runway', 'kling_4', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'rw-1',
    };

    const preComputeInput = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'FAILED',
          failureCode: 'INPUT_PREPROCESSING.ASSET_DOWNLOAD',
          failure: `Could not download ${SECRET_SENTINEL}`,
        }),
    }).poll(ctx);
    expect(preComputeInput).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'media_download_failed',
      },
    });
    assertNoLeak(preComputeInput);

    // Runway documents SAFETY.INPUT.* and INPUT_PREPROCESSING.SAFETY.* as non-refundable;
    // keep billedCostMicros: null (no verifiedZeroBill) so OpenGen never under-bills.
    for (const safetyCode of ['SAFETY.INPUT.TEXT', 'INPUT_PREPROCESSING.SAFETY.TEXT'] as const) {
      const inputSafety = await createRunwayAdapter({
        env: { RUNWAYML_API_SECRET: 'fixture' },
        fetch: async () =>
          jsonResponse({
            status: 'FAILED',
            failureCode: safetyCode,
            failure: SECRET_SENTINEL,
          }),
      }).poll(ctx);
      expect(inputSafety).toMatchObject({
        status: 'failed',
        failureCategory: 'policy',
        billedCostMicros: null,
        structuredError: {
          code: 'provider_policy_rejected',
          providerCode: 'content_policy_violation',
        },
      });
      expect(inputSafety.verifiedZeroBill).toBeUndefined();
      assertNoLeak(inputSafety);
    }

    const outputSafety = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'FAILED',
          failureCode: 'SAFETY.OUTPUT.VIDEO',
          failure: SECRET_SENTINEL,
        }),
    }).poll(ctx);
    expect(outputSafety).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'output_moderated',
      },
    });
    expect(outputSafety.verifiedZeroBill).toBeUndefined();
    assertNoLeak(outputSafety);
  });

  it('xai classifies failed status payloads and output moderation while respecting usage.cost_in_usd_ticks', async () => {
    const ctx = {
      ...routeContext('xai', 'grok-imagine-video-1.5', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'xai-1',
    };

    const failedPolicy = await createXaiAdapter({
      env: { XAI_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'content_policy_violation', message: SECRET_SENTINEL },
          usage: { cost_in_usd_ticks: 0 },
        }),
    }).poll(ctx);
    expect(failedPolicy).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      structuredError: { code: 'provider_policy_rejected' },
    });
    assertNoLeak(failedPolicy);

    const moderated = await createXaiAdapter({
      env: { XAI_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'done',
          video: { url: 'https://media.example.com/v.mp4', respect_moderation: false },
          usage: { cost_in_usd_ticks: 400_000_000 },
        }),
    }).poll(ctx);
    expect(moderated).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      supplierCostMicros: 40_000,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'output_moderated',
      },
    });
    expect(moderated.billedCostMicros).toBeGreaterThanOrEqual(40_000);
  });

  it('fal classifies queue status errors, FastAPI 422 validation errors, output errors, and fal-images/fal-tts preflight rejections', async () => {
    const vidCtx = {
      ...routeContext('fal', 'minimax/h3-max/text-to-video', {
        operation: 'text-to-video',
        input: { resolution: '768p', duration: 6, aspectRatio: '16:9' },
      }),
      upstreamId: 'fal-req-1',
    };

    const statusPolicy = await createFalAdapter({
      env: { FAL_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          status: 'COMPLETED',
          error_type: 'content_policy_violation',
          error: `Flagged prompt ${SECRET_SENTINEL}`,
        }),
    }).poll(vidCtx);
    expect(statusPolicy).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });
    assertNoLeak(statusPolicy);

    // 422 FastAPI detail[] on result endpoint
    let step = 0;
    const result422 = await createFalAdapter({
      env: { FAL_KEY: 'fixture' },
      fetch: async () => {
        step += 1;
        if (step === 1)
          return jsonResponse({ status: 'COMPLETED', response_url: 'https://queue.fal.run/r' });
        return jsonResponse(
          {
            detail: [
              {
                type: 'value_error',
                loc: ['body', 'aspect_ratio'],
                msg: `Unsupported aspect_ratio ${SECRET_SENTINEL}`,
              },
            ],
          },
          422,
        );
      },
    }).poll(vidCtx);
    expect(result422).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: null,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
      },
    });
    assertNoLeak(result422);

    // fal-images preflight error -> verifiedZeroBill: true
    const badFalImage = routeContext('fal', 'google/nano-banana-3', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '99:1' },
    });
    const imgErr = await createFalAdapter({ env: { FAL_KEY: 'fixture' } })
      .submit(badFalImage)
      .catch((e) => e);
    expect(imgErr).toBeInstanceOf(SubmissionRejected);
    expect(imgErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
      verifiedZeroBill: true,
    });

    // fal-tts preflight error -> verifiedZeroBill: true
    const badFalTts = routeContext('fal', 'bytedance/seed-tts/v3', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello.', outputFormat: 'wav' },
    });
    const ttsErr = await createFalAdapter({ env: { FAL_KEY: 'fixture' } })
      .submit(badFalTts)
      .catch((e) => e);
    expect(ttsErr).toBeInstanceOf(SubmissionRejected);
    expect(ttsErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_media_format',
      field: 'input.outputFormat',
      verifiedZeroBill: true,
    });

    // Kling 4.5 Preview draft finalization without previousUpstreamId must throw classified verifiedZeroBill.
    const badKling45Draft = routeContext('fal', 'kling/v4.5-preview/text-to-video', {
      operation: 'text-to-video',
      input: {
        prompt: 'A quiet paper boat.',
        draftJobId: '00000000-0000-4000-8000-000000000077',
        resolution: '1080p',
        duration: undefined,
        aspectRatio: undefined,
      },
    });
    const badKling45DraftErr = await createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async () => {
        throw new Error('should not fetch before draft validation');
      },
    })
      .submit(badKling45Draft)
      .catch((e) => e);
    expect(badKling45DraftErr).toBeInstanceOf(SubmissionRejected);
    expect(badKling45DraftErr.message).toContain('provider draft ID');
    expect(badKling45DraftErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'invalid_request',
      field: 'input.draft',
      verifiedZeroBill: true,
    });
  });

  it('elevenlabs classifies preflight, missing credentials, and missing output store with verifiedZeroBill=true', async () => {
    const validCtx = routeContext('elevenlabs', 'eleven_v4', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello from ElevenLabs.', voice: 'Rachel' },
    });
    const badVoiceCtx = routeContext('elevenlabs', 'eleven_v4', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello from ElevenLabs.', voice: 'not-a-real-voice' },
    });
    const noFetch = async () => {
      throw new Error('should not invoke upstream HTTP before preflight/config validation');
    };

    const voiceErr = await createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-key' },
      storeOutput: dummyStoreOutput,
      fetch: noFetch,
    })
      .submit(badVoiceCtx)
      .catch((e) => e);
    expect(voiceErr).toBeInstanceOf(SubmissionRejected);
    expect(voiceErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_voice',
      field: 'input.voice',
      verifiedZeroBill: true,
    });

    const missingKeyErr = await createElevenLabsAdapter({
      env: {},
      storeOutput: dummyStoreOutput,
      fetch: noFetch,
    })
      .submit(validCtx)
      .catch((e) => e);
    expect(missingKeyErr).toBeInstanceOf(SubmissionRejected);
    expect(missingKeyErr).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
      verifiedZeroBill: true,
    });

    const missingStoreErr = await createElevenLabsAdapter({
      env: { ELEVENLABS_API_KEY: 'xi-key' },
      fetch: noFetch,
    })
      .submit(validCtx)
      .catch((e) => e);
    expect(missingStoreErr).toBeInstanceOf(SubmissionRejected);
    expect(missingStoreErr).toMatchObject({
      failureCategory: 'technical',
      verifiedZeroBill: true,
    });
  });
});

function createSerializedPglitePool(pg: PGlite): Pool {
  let chain = Promise.resolve();
  const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  const execute = async (text: string, values?: unknown[]) => {
    if ((!values || values.length === 0) && text.includes(';')) {
      const results = await pg.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const res = await pg.query(text, values);
    return {
      rows: res.rows,
      rowCount: res.rows.length || res.affectedRows || 0,
    };
  };
  return {
    query: (text: string, values?: unknown[]) => runSerialized(() => execute(text, values)),
    connect: async () => {
      let releaseLock: (() => void) | null = null;
      const previous = chain;
      chain = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await previous;
      let released = false;
      return {
        query: (text: string, values?: unknown[]) => execute(text, values),
        release: () => {
          if (!released) {
            released = true;
            releaseLock?.();
          }
        },
      };
    },
    end: async () => {},
  } as unknown as Pool;
}

function createFeeHooks(basisPoints = 500): EngineCommercialHooks {
  const policyId = 'test-fee-policy';
  const policyVersion = 1;
  return {
    hasActiveBillingHold: async () => false,
    applyPlanFee(input, options, basePlan) {
      const plan = basePlan(input, options);
      if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
        return { plan, snapshot: null };
      }
      const feeOf = (value: number) =>
        Number((BigInt(value) * BigInt(basisPoints) + 9999n) / 10000n);
      const candidates = plan.candidates.map((candidate) => {
        if (candidate.estimatedCostMicros === null) return candidate;
        const nominalFeeEstimateMicros = feeOf(candidate.estimatedCostMicros);
        return {
          ...candidate,
          billing: {
            providerEstimateMicros: candidate.estimatedCostMicros,
            nominalFeeEstimateMicros,
            customerEstimateMicros: candidate.estimatedCostMicros + nominalFeeEstimateMicros,
          },
        };
      });
      const selected = candidates.find((c) => c.routeId === plan.selectedRouteId);
      const eligible = [
        ...(selected ? [selected] : []),
        ...(input.routing?.fallback
          ? candidates
              .filter(
                (c) => c.routeId !== plan.selectedRouteId && c.executable && c.reason === null,
              )
              .slice(0, 3)
          : []),
      ];
      const reservationMicros = Math.max(
        ...eligible.map((c) => c.billing?.customerEstimateMicros ?? 0),
      );
      return {
        plan: { ...plan, candidates, reservationMicros },
        snapshot: {
          policy: { id: policyId, version: policyVersion },
          service: 'smart',
          appliedBasisPoints: basisPoints,
        },
      };
    },
    feePolicy: {
      id: policyId,
      version: policyVersion,
      settleVerifiedCost(
        snap,
        { reservedMicros, customerCeilingMicros, evidence, expected, billableAttemptCount },
      ) {
        if (billableAttemptCount !== 1) return { status: 'review' };
        for (const key of [
          'attemptId',
          'providerId',
          'deploymentId',
          'upstreamReference',
        ] as const) {
          if (evidence[key] !== expected[key]) return { status: 'pending' };
        }
        if (evidence.basis !== 'provider-billed-usd' && evidence.basis !== 'operator-audited') {
          return { status: 'review' };
        }
        const providerCostMicros = Number(evidence.amountMicros);
        const ceiling = Math.min(reservedMicros, customerCeilingMicros);
        const nominalFeeMicros = Number(
          (BigInt(providerCostMicros) * BigInt(snap.appliedBasisPoints) + 9999n) / 10000n,
        );
        const customerProviderDebitMicros = Math.min(providerCostMicros, ceiling);
        const collectedFeeMicros = Math.min(
          nominalFeeMicros,
          Math.max(0, ceiling - customerProviderDebitMicros),
        );
        return {
          status: 'settled',
          statement: {
            providerCostMicros,
            customerProviderDebitMicros,
            nominalFeeMicros,
            collectedFeeMicros,
            waivedFeeMicros: nominalFeeMicros - collectedFeeMicros,
            operatorOverrunMicros: Math.max(0, providerCostMicros - customerProviderDebitMicros),
            customerTotalMicros: customerProviderDebitMicros + collectedFeeMicros,
            evidence: evidence as { readonly basis: string; readonly [key: string]: unknown },
          },
        };
      },
    },
  };
}

describe('Engine integration: SubmissionRejected structuredError, verifiedZeroBill auto-release, and fee_admission safeFallback', () => {
  it('wires classified SubmissionRejected metadata into structuredError + failure_category and auto-releases reserved funds', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const engine = createEngine({
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      providerEnv: { BYTEPLUS_API_KEY: 'fixture-bp' },
      providerFetch: async () =>
        jsonResponse(
          {
            error: {
              code: 'InvalidParameter',
              param: 'aspect_ratio',
              message: `Bad ratio ${SECRET_SENTINEL}`,
            },
          },
          400,
        ),
      pollIntervalMs: 0,
    });
    try {
      await engine.initialize();
      const ws = `ws-sub-rej-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 10_000_000);
      const job = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'sub-rej-1',
        input: {
          modelId: 'bytedance/seedance-2.5',
          routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: false },
          input: {
            prompt: 'Calm river.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await engine.workOnce();
      const finalJob = await engine.getJob(ws, job.id);
      expect(finalJob).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'provider_invalid_input',
          category: 'invalid_input',
          providerCode: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          recovery: 'edit_request',
          retryable: false,
        },
      });
      assertNoLeak(finalJob);
      const dbRow = (
        await pool.query<{ failure_category: string }>(
          'SELECT failure_category FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0];
      expect(dbRow?.failure_category).toBe('invalid');
      const balance = await engine.getBalance(ws);
      expect(balance.availableMicros).toBe(10_000_000);
      expect(balance.reservedMicros).toBe(0);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('auto-releases reserved funds on confirmed $0 poll failure (including Replicate public E004) and keeps credits held on ambiguous scrubbed Replicate failure', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const engine = createEngine({
      pool,
      vaultKey: 'cd'.repeat(32),
      storage,
      providerEnv: { BYTEPLUS_API_KEY: 'fixture-bp', REPLICATE_API_TOKEN: 'fixture-rep' },
      providerFetch: async (input, init) => {
        const parsed = new URL(String(input));
        if (parsed.hostname === 'ark.ap-southeast.bytepluses.com' && init?.method === 'POST') {
          return jsonResponse({ id: 'cgt-zero-1' });
        }
        if (
          parsed.hostname === 'ark.ap-southeast.bytepluses.com' &&
          parsed.pathname.endsWith('/cgt-zero-1')
        ) {
          return jsonResponse({
            status: 'failed',
            error: {
              code: 'RealPersonNotSupported',
              message: `Face blocked ${SECRET_SENTINEL}`,
            },
          });
        }
        if (parsed.hostname === 'api.replicate.com' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body ?? '{}')) as { input?: { prompt?: string } };
          return jsonResponse({
            id: body.input?.prompt === 'Ambiguous scrubbed.' ? 'rep-ambig-1' : 'rep-overloaded-1',
          });
        }
        if (
          parsed.hostname === 'api.replicate.com' &&
          parsed.pathname.endsWith('/rep-overloaded-1')
        ) {
          return jsonResponse({
            id: 'rep-overloaded-1',
            model: 'google/nano-banana-3',
            status: 'failed',
            output: null,
            data_removed: false,
            started_at: '2027-01-01T13:49:25.475637Z',
            completed_at: '2027-01-01T13:59:43.446657Z',
            error: `Prediction failed: Async prediction failed: ModelError: Service is temporarily unavailable. Please try again later. (E004) ${SECRET_SENTINEL}`,
            metrics: { predict_time: 617.971019823 },
          });
        }
        if (parsed.hostname === 'api.replicate.com' && parsed.pathname.endsWith('/rep-ambig-1')) {
          return jsonResponse({
            status: 'failed',
            output: null,
            data_removed: true,
            started_at: '2026-12-01T00:00:00Z',
            error: `CUDA out of memory ${SECRET_SENTINEL}`,
            metrics: { predict_time: 18.5 },
          });
        }
        throw new Error(`Unexpected fetch ${parsed.href}`);
      },
      pollIntervalMs: 0,
    });
    try {
      await engine.initialize();
      const ws = `ws-poll-bill-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 20_000_000);

      // 1. Confirmed $0 BytePlus policy failure releases 100% hold immediately
      const bpJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'poll-bp-zero',
        input: {
          modelId: 'bytedance/seedance-2.5',
          routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: false },
          input: { prompt: 'Portrait.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // submit
      await engine.workOnce(); // poll failed
      const bpFinal = await engine.getJob(ws, bpJob.id);
      expect(bpFinal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'provider_policy_rejected',
          category: 'policy',
          providerCode: 'real_human_face_restricted',
        },
      });
      assertNoLeak(bpFinal);
      expect((await engine.getBalance(ws)).reservedMicros).toBe(0);

      // 2. Public Replicate E004 provider_overloaded failure (predict_time > 0, data_removed: false, output: null)
      //    settles $0 immediately and releases the hold cleanly!
      const repZeroJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'poll-rep-overloaded-zero',
        input: {
          modelId: 'google/nano-banana-3',
          routeId: 'replicate-undisclosed/google-nano-banana-3',
          operation: 'text-to-image',
          routing: { fallback: false },
          input: { prompt: 'Product photo.', resolution: '2K', aspectRatio: '1:1' },
        },
      });
      await engine.workOnce(); // submit
      await engine.workOnce(); // poll failed
      const repZeroFinal = await engine.getJob(ws, repZeroJob.id);
      expect(repZeroFinal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'provider_failed',
          category: 'technical',
          providerCode: 'provider_overloaded',
          billingStatus: 'not_charged',
        },
      });
      assertNoLeak(repZeroFinal);
      expect((await engine.getBalance(ws)).reservedMicros).toBe(0);

      // 3. Ambiguous Replicate failure (data_removed: true -> scrubbed output) classifies as technical
      //    AND keeps credits held for operator reconciliation!
      const repJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'poll-rep-ambig',
        input: {
          modelId: 'bytedance/seedance-2.5',
          routeId: 'replicate-undisclosed/bytedance-seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: false },
          input: {
            prompt: 'Ambiguous scrubbed.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await engine.workOnce(); // submit
      await engine.workOnce(); // poll failed
      const repFinal = await engine.getJob(ws, repJob.id);
      expect(repFinal).toMatchObject({
        status: 'failed',
        settledMicros: null,
        structuredError: {
          code: 'provider_failed',
          category: 'technical',
          providerCode: 'internal_error',
        },
      });
      assertNoLeak(repFinal);
      expect((await engine.getBalance(ws)).reservedMicros).toBe(repJob.reservedMicros);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('allows safeFallback under fee_admission ONLY when verifiedZeroBill === true and settles attempt 2 cleanly', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);

    let mode: 'unverified' | 'verified' = 'unverified';
    const primaryAdapter: ProviderAdapter = {
      id: 'byteplus',
      isConfigured: (route) => route.adapter === 'byteplus',
      submit: async () => {
        if (mode === 'unverified') {
          throw new SubmissionRejected('Legacy rejection without zero-bill proof.');
        }
        throw new SubmissionRejected('BytePlus rate limited (HTTP 429).', {
          failureCategory: 'technical',
          providerCode: 'provider_rate_limited',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const fallbackAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      submit: async () => ({ upstreamId: 'fal-fb-1' }),
      poll: async (ctx) => ({
        status: 'succeeded',
        billedCostMicros: 500_000,
        outputs: [
          {
            url: 'https://fal-output.example.com/ok.mp4',
            mediaType: 'video/mp4',
            fidelity: 'unverified',
          },
        ],
        ...(ctx.costEvidenceScope
          ? {
              costEvidence: {
                workspaceId: ctx.costEvidenceScope.workspaceId,
                jobId: ctx.costEvidenceScope.jobId,
                routeId: ctx.costEvidenceScope.routeId,
                credentialIdentity: ctx.costEvidenceScope.credentialIdentity,
                evidence: {
                  attemptId: ctx.costEvidenceScope.attemptId,
                  providerId: ctx.costEvidenceScope.providerId,
                  deploymentId: ctx.costEvidenceScope.deploymentId,
                  upstreamReference: ctx.costEvidenceScope.upstreamReference,
                  reference: 'fal-fb-evidence-1',
                  basis: 'provider-billed-usd',
                  currency: 'USD',
                  amountMicros: 500_000,
                },
              },
            }
          : {}),
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: 'ef'.repeat(32),
      storage,
      adapters: [primaryAdapter, fallbackAdapter],
      commercialHooks: createFeeHooks(500),
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
      delivery: {
        download: async () => mp4Bytes,
      },
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-fee-fb-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 20_000_000);

      // 1. Legacy unverified SubmissionRejected MUST NOT fall back under fee_admission
      mode = 'unverified';
      const unverifiedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-fb-unverified',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: true, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce();
      const unverifiedFinal = await engine.getJob(ws, unverifiedJob.id);
      expect(unverifiedFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        structuredError: { code: 'submission_rejected' },
      });

      // 2. Verified zero-bill SubmissionRejected ALLOWS safeFallback under fee_admission and settles attempt 2!
      mode = 'verified';
      const verifiedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-fb-verified',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: true, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      // Tick 1: attempt 1 (byteplus) rejects with verifiedZeroBill=true -> safeFallback queues attempt 2 (fal)
      await engine.workOnce();
      const queuedFallback = await engine.getJob(ws, verifiedJob.id);
      expect(queuedFallback.status).toBe('queued');
      expect(queuedFallback.routeId).not.toBe(verifiedJob.routeId);

      // Tick 2: submit attempt 2 (fal); Tick 3: poll succeeded + settle; Tick 4: deliver receipt
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      const verifiedFinal = await engine.getJob(ws, verifiedJob.id);
      expect(verifiedFinal).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        attemptCount: 2,
        settledMicros: 525_000, // 500_000 + 5% fee (25_000)
      });
      expect(verifiedFinal.settledMicros).toBeLessThanOrEqual(verifiedJob.reservedMicros);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('settles verifiedZeroBill SubmissionRejected with no-upstream-charge under fee_admission when fallback is disabled or exhausted (and holds unverified rejections)', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let mode: 'verified-no-fb' | 'verified-both-fail' | 'unverified-no-fb' = 'verified-no-fb';
    const primaryAdapter: ProviderAdapter = {
      id: 'byteplus',
      isConfigured: (route) => route.adapter === 'byteplus',
      submit: async () => {
        if (mode === 'unverified-no-fb') {
          throw new SubmissionRejected('Legacy rejection without verifiedZeroBill.');
        }
        throw new SubmissionRejected('BytePlus rejected aspect ratio (HTTP 400).', {
          failureCategory: 'invalid',
          providerCode: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const fallbackAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      submit: async () => {
        throw new SubmissionRejected('fal overloaded (HTTP 503).', {
          failureCategory: 'technical',
          providerCode: 'provider_overloaded',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };

    const engine = createEngine({
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      adapters: [primaryAdapter, fallbackAdapter],
      commercialHooks: createFeeHooks(500),
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns-and-constraints.sql',
          sql: `
            ALTER TABLE mr_jobs
              ADD COLUMN IF NOT EXISTS fee_admission jsonb,
              ADD COLUMN IF NOT EXISTS fee_settlement jsonb,
              ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb,
              ADD CONSTRAINT mr_jobs_fee_settlement_shape CHECK (
                fee_settlement IS NULL OR (
                  fee_admission IS NOT NULL
                  AND settled_micros IS NOT NULL
                  AND jsonb_typeof(fee_settlement) = 'object'
                  AND fee_settlement ? 'customerTotalMicros'
                  AND fee_settlement->'customerTotalMicros' = to_jsonb(settled_micros)
                  AND settled_micros BETWEEN 0 AND reserved_micros
                  AND fee_settlement->>'costStatus' IN ('verified', 'published-tariff', 'no-upstream-charge')
                ) IS TRUE
              ),
              ADD CONSTRAINT mr_jobs_fee_evidence_shape CHECK (
                (
                  (fee_cost_evidence IS NOT NULL)
                  = (COALESCE(fee_settlement->>'costStatus', '') IN ('verified', 'published-tariff'))
                )
                AND (fee_cost_evidence IS NULL OR jsonb_typeof(fee_cost_evidence) = 'object')
              );
          `,
        },
      ],
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-fee-reject-${randomUUID().slice(0, 8)}`;
      const openingMicros = 20_000_000;
      await engine.ensureWorkspace(ws, openingMicros);

      // 1. Verified zero-bill rejection with fallback disabled -> settles at 0 with costStatus='no-upstream-charge'
      mode = 'verified-no-fb';
      const noFbJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-reject-no-fb',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: false, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce();
      const noFbFinal = await engine.getJob(ws, noFbJob.id);
      expect(noFbFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
        structuredError: {
          code: 'provider_invalid_input',
          providerCode: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
        },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      const noFbDb = (
        await pool.query(
          'SELECT failure_category, settled_micros, upstream_cost_micros, fee_settlement, fee_cost_evidence FROM mr_jobs WHERE id=$1',
          [noFbJob.id],
        )
      ).rows[0];
      expect(noFbDb.failure_category).toBe('invalid');
      expect(Number(noFbDb.settled_micros)).toBe(0);
      expect(Number(noFbDb.upstream_cost_micros)).toBe(0);
      expect(noFbDb.fee_cost_evidence).toBeNull();
      expect(noFbDb.fee_settlement).toMatchObject({
        costStatus: 'no-upstream-charge',
        customerTotalMicros: 0,
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 2. Verified zero-bill rejection on attempt 1 + fallback + verified zero-bill rejection on attempt 2 -> settles at 0!
      mode = 'verified-both-fail';
      const exhaustedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-reject-exhausted-fb',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: true, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // attempt 1 rejects -> safeFallback queues attempt 2
      await engine.workOnce(); // attempt 2 rejects -> no fallback left -> settles at 0
      const exhaustedFinal = await engine.getJob(ws, exhaustedJob.id);
      expect(exhaustedFinal).toMatchObject({
        status: 'failed',
        attemptCount: 2,
        settledMicros: 0,
        structuredError: {
          code: 'provider_failed',
          providerCode: 'provider_overloaded',
        },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      const exhaustedDb = (
        await pool.query('SELECT failure_category FROM mr_jobs WHERE id=$1', [exhaustedJob.id])
      ).rows[0];
      expect(exhaustedDb.failure_category).toBe('technical');
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 3. Legacy/unverified SubmissionRejected with fallback disabled MUST still keep reservation held!
      mode = 'unverified-no-fb';
      const unverifiedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-reject-unverified-no-fb',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: false, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce();
      const unverifiedFinal = await engine.getJob(ws, unverifiedJob.id);
      expect(unverifiedFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: null,
        structuredError: { code: 'submission_rejected' },
        billing: { costStatus: 'pending' },
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros - unverifiedJob.reservedMicros,
        reservedMicros: unverifiedJob.reservedMicros,
      });
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('releases verified-zero-bill holds when a queued fallback under fee_admission is cancelled or hits queue_start_deadline_at', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    const primaryAdapter: ProviderAdapter = {
      id: 'byteplus',
      isConfigured: (route) => route.adapter === 'byteplus',
      submit: async () => {
        throw new SubmissionRejected('BytePlus rate limited (HTTP 429).', {
          failureCategory: 'technical',
          providerCode: 'provider_rate_limited',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    let fallbackSubmits = 0;
    const fallbackAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      submit: async () => {
        fallbackSubmits += 1;
        return { upstreamId: `fal-unexpected-${fallbackSubmits}` };
      },
      poll: async () => ({ status: 'running' }),
    };

    const observations: TerminalFailureObservation[] = [];
    const engine = createEngine({
      pool,
      vaultKey: 'cd'.repeat(32),
      storage,
      adapters: [primaryAdapter, fallbackAdapter],
      commercialHooks: createFeeHooks(500),
      onTerminalFailure: (obs) => observations.push(obs),
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns-and-constraints.sql',
          sql: `
            ALTER TABLE mr_jobs
              ADD COLUMN IF NOT EXISTS fee_admission jsonb,
              ADD COLUMN IF NOT EXISTS fee_settlement jsonb,
              ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb,
              ADD CONSTRAINT mr_jobs_fee_settlement_shape CHECK (
                fee_settlement IS NULL OR (
                  fee_admission IS NOT NULL
                  AND settled_micros IS NOT NULL
                  AND jsonb_typeof(fee_settlement) = 'object'
                  AND fee_settlement ? 'customerTotalMicros'
                  AND fee_settlement->'customerTotalMicros' = to_jsonb(settled_micros)
                  AND settled_micros BETWEEN 0 AND reserved_micros
                  AND fee_settlement->>'costStatus' IN ('verified', 'published-tariff', 'no-upstream-charge')
                ) IS TRUE
              ),
              ADD CONSTRAINT mr_jobs_fee_evidence_shape CHECK (
                (
                  (fee_cost_evidence IS NOT NULL)
                  = (COALESCE(fee_settlement->>'costStatus', '') IN ('verified', 'published-tariff'))
                )
                AND (fee_cost_evidence IS NULL OR jsonb_typeof(fee_cost_evidence) = 'object')
              );
          `,
        },
      ],
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-fee-fb-close-${randomUUID().slice(0, 8)}`;
      const openingMicros = 20_000_000;
      await engine.ensureWorkspace(ws, openingMicros);

      // 1. Cancel queued fallback after verified-zero-bill rejection -> settles at 0 (no-upstream-charge)
      const cancelJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-fb-cancel-between-attempts',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: true, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // attempt 1 rejects (verifiedZeroBill=true) -> queues attempt 2
      expect(await engine.getJob(ws, cancelJob.id)).toMatchObject({
        status: 'queued',
        attemptCount: 1,
        settledMicros: null,
      });

      const cancelled = await engine.cancel(ws, cancelJob.id);
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        attemptCount: 1,
        settledMicros: 0,
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      expect(observations).toHaveLength(1);
      expect(observations[0]).toEqual({
        jobId: cancelJob.id,
        routeId: cancelled.routeId,
        adapter: 'fal',
        status: 'cancelled',
        failureCategory: null,
        errorCode: null,
        providerCode: null,
        settled: true,
        hasCostEvidence: true,
        billingPollPending: false,
      });
      // Re-cancelling an already-cancelled queued fallback must not re-emit onTerminalFailure.
      await engine.cancel(ws, cancelJob.id);
      expect(observations).toHaveLength(1);
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 2. Queue-start deadline expires on queued fallback after verified-zero-bill rejection -> settles at 0
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      const expireJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-fb-expire-between-attempts',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routing: { fallback: true, preference: 'cost' },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // attempt 1 rejects (verifiedZeroBill=true) -> queues attempt 2
      expect(await engine.getJob(ws, expireJob.id)).toMatchObject({
        status: 'queued',
        attemptCount: 1,
        settledMicros: null,
      });
      await pool.query(
        "UPDATE mr_jobs SET queue_start_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [expireJob.id],
      );
      await pool.query(
        `UPDATE mr_dispatch_slots SET start_deadline_at=j.queue_start_deadline_at
          FROM mr_jobs j WHERE j.id=$1 AND mr_dispatch_slots.job_id=j.id AND attempt_number=2`,
        [expireJob.id],
      );
      await engine.workOnce(); // expireBeforePreparation closes attempt 2 and settles at 0

      const expired = await engine.getJob(ws, expireJob.id);
      expect(expired).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
        structuredError: { code: 'start_deadline_exceeded' },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      expect(observations).toHaveLength(2);
      expect(observations[1]).toEqual({
        jobId: expireJob.id,
        routeId: expired.routeId,
        adapter: 'fal',
        status: 'failed',
        failureCategory: 'technical',
        errorCode: 'start_deadline_exceeded',
        providerCode: null,
        settled: true,
        hasCostEvidence: true,
        billingPollPending: false,
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });
      expect(fallbackSubmits).toBe(0);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('settles adapter-proven verifiedZeroBill poll, immediate, and deferred-billing failures under fee_admission while holding unverified results', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    const byteplusVideoAdapter = createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async (input) => {
        const parsed = new URL(String(input));
        if (
          parsed.hostname === 'ark.ap-southeast.bytepluses.com' &&
          parsed.pathname.endsWith('/tasks')
        ) {
          return jsonResponse({ id: 'cgt-fee-poll-zero-1' });
        }
        return jsonResponse({
          id: 'cgt-fee-poll-zero-1',
          status: 'failed',
          error: {
            code: 'InputTextSensitiveContentDetected',
            message: `Blocked ${SECRET_SENTINEL}`,
          },
          usage: { completion_tokens: 0, total_tokens: 0 },
        });
      },
    });

    const openaiImageAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          error: {
            code: 'content_policy_violation',
            message: `Blocked ${SECRET_SENTINEL}`,
          },
        }),
    });

    let deferredPollCount = 0;
    const deferredAdapter: ProviderAdapter = {
      id: 'pika',
      isConfigured: (route) => route.adapter === 'pika',
      submit: async () => ({ upstreamId: 'pika-deferred-1' }),
      poll: async () => {
        deferredPollCount += 1;
        if (deferredPollCount === 1) {
          return {
            status: 'failed',
            failureCategory: 'policy',
            billedCostMicros: null,
            retryAfterMs: 15_000,
          };
        }
        return {
          status: 'failed',
          failureCategory: 'policy',
          billedCostMicros: 0,
          verifiedZeroBill: true,
        };
      },
    };

    const unverifiedAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => ({ upstreamId: 'rep-unverified-1' }),
      poll: async () => ({
        status: 'failed',
        failureCategory: 'technical',
        billedCostMicros: 0, // intentionally missing verifiedZeroBill: true!
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: 'ee'.repeat(32),
      storage,
      adapters: [byteplusVideoAdapter, openaiImageAdapter, deferredAdapter, unverifiedAdapter],
      commercialHooks: createFeeHooks(500),
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns-and-constraints.sql',
          sql: `
            ALTER TABLE mr_jobs
              ADD COLUMN IF NOT EXISTS fee_admission jsonb,
              ADD COLUMN IF NOT EXISTS fee_settlement jsonb,
              ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb,
              ADD CONSTRAINT mr_jobs_fee_settlement_shape CHECK (
                fee_settlement IS NULL OR (
                  fee_admission IS NOT NULL
                  AND settled_micros IS NOT NULL
                  AND jsonb_typeof(fee_settlement) = 'object'
                  AND fee_settlement ? 'customerTotalMicros'
                  AND fee_settlement->'customerTotalMicros' = to_jsonb(settled_micros)
                  AND settled_micros BETWEEN 0 AND reserved_micros
                  AND fee_settlement->>'costStatus' IN ('verified', 'published-tariff', 'no-upstream-charge')
                ) IS TRUE
              ),
              ADD CONSTRAINT mr_jobs_fee_evidence_shape CHECK (
                (
                  (fee_cost_evidence IS NOT NULL)
                  = (COALESCE(fee_settlement->>'costStatus', '') IN ('verified', 'published-tariff'))
                )
                AND (fee_cost_evidence IS NULL OR jsonb_typeof(fee_cost_evidence) = 'object')
              );
          `,
        },
      ],
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-fee-adapter-zero-${randomUUID().slice(0, 8)}`;
      const openingMicros = 30_000_000;
      await engine.ensureWorkspace(ws, openingMicros);

      // 1. BytePlus Video poll failure (verifiedZeroBill=true, no costEvidence) -> settles at 0!
      const bpVideoRoute = catalog.routes.find(
        (r) =>
          r.adapter === 'byteplus' &&
          r.modelId === 'bytedance/seedance-2.5' &&
          r.operations.includes('text-to-video'),
      )!;
      const pollJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-adapter-poll-zero',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routeId: bpVideoRoute.id,
          routing: { fallback: false },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> failed with verifiedZeroBill=true -> settles at 0
      const pollFinal = await engine.getJob(ws, pollJob.id);
      expect(pollFinal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: { code: 'provider_policy_rejected' },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      assertNoLeak(pollFinal);
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 2. OpenAI Image immediate failure (verifiedZeroBill=true) -> settles at 0!
      const openaiImgRoute = catalog.routes.find(
        (r) => r.adapter === 'openai' && r.operations.includes('text-to-image'),
      )!;
      const immediateJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-adapter-immediate-zero',
        input: {
          modelId: openaiImgRoute.modelId,
          operation: 'text-to-image',
          routeId: openaiImgRoute.id,
          routing: { fallback: false },
          input: { prompt: 'Ocean.', resolution: '1K', aspectRatio: '1:1' },
        },
      });
      await engine.workOnce(); // submit -> immediateResult failed with verifiedZeroBill=true -> settles at 0
      const immediateFinal = await engine.getJob(ws, immediateJob.id);
      expect(immediateFinal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: { code: 'provider_policy_rejected' },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      assertNoLeak(immediateFinal);
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 3. Deferred billing poll failure -> initially held, then settled at 0 on second poll!
      const pikaRoute = catalog.routes.find(
        (r) =>
          r.adapter === 'pika' &&
          r.operations.includes('text-to-video') &&
          resolveRouteUpstreamModelId(r, 'text-to-video') === 'pika/pika-h3-flex/text-to-video',
      )!;
      const deferredJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-adapter-deferred-zero',
        input: {
          modelId: pikaRoute.modelId,
          operation: 'text-to-video',
          routeId: pikaRoute.id,
          routing: { fallback: false },
          input: { prompt: 'Ocean.', resolution: '768p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll 1 -> failed, billedCostMicros: null, retryAfterMs: 15_000
      const deferredPending = await engine.getJob(ws, deferredJob.id);
      expect(deferredPending).toMatchObject({
        status: 'failed',
        settledMicros: null,
        billing: { costStatus: 'pending' },
      });
      await pool.query(
        "UPDATE mr_jobs SET next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [deferredJob.id],
      );
      await engine.workOnce(); // poll 2 -> verifiedZeroBill=true -> settles at 0
      const deferredFinal = await engine.getJob(ws, deferredJob.id);
      expect(deferredFinal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros,
        reservedMicros: 0,
      });

      // 4. Bare billedCostMicros: 0 WITHOUT verifiedZeroBill: true (and external applyProviderResult) MUST stay held!
      const repRoute = catalog.routes.find(
        (r) =>
          r.adapter === 'replicate' &&
          r.modelId === 'bytedance/seedance-2.5' &&
          r.operations.includes('text-to-video'),
      )!;
      const unverifiedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-adapter-unverified-zero',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routeId: repRoute.id,
          routing: { fallback: false },
          input: { prompt: 'Ocean.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> bare billedCostMicros: 0 without verifiedZeroBill
      expect(await engine.getJob(ws, unverifiedJob.id)).toMatchObject({
        status: 'failed',
        settledMicros: null,
        billing: { costStatus: 'pending' },
      });
      // Even a direct external applyProviderResult with verifiedZeroBill: true MUST NOT settle without internal worker provenance!
      await engine.applyProviderResult(ws, unverifiedJob.id, {
        status: 'failed',
        billedCostMicros: 0,
        verifiedZeroBill: true,
      });
      expect(await engine.getJob(ws, unverifiedJob.id)).toMatchObject({
        status: 'failed',
        settledMicros: null,
        billing: { costStatus: 'pending' },
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros - unverifiedJob.reservedMicros,
        reservedMicros: unverifiedJob.reservedMicros,
      });
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('emits leak-free closed-set onTerminalFailure observations once per transition without disrupting settlement', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const observations: TerminalFailureObservation[] = [];
    let observerMode: 'ok' | 'throw' | 'reject' = 'ok';
    let pollMode: 'internal_no_usage' | 'internal_zero_usage' = 'internal_no_usage';

    const googleRoute = catalog.routes.find(
      (r) => r.id === 'google-undisclosed/google-gemini-omni-1.2-flash',
    )!;
    const googleAdapter = createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/v1beta/interactions')) {
          return jsonResponse({ id: `int-${pollMode}`, status: 'in_progress' });
        }
        if (pollMode === 'internal_no_usage') {
          return jsonResponse({
            id: 'int-internal_no_usage',
            status: 'failed',
            error: {
              code: 'INTERNAL',
              message: `There was a problem processing your request. ${SECRET_SENTINEL}`,
            },
          });
        }
        return jsonResponse({
          id: 'int-internal_zero_usage',
          status: 'failed',
          error: {
            code: 'INTERNAL',
            message: `There was a problem processing your request. ${SECRET_SENTINEL}`,
          },
          usage: {
            total_tokens: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
          },
        });
      },
    });

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      adapters: [googleAdapter],
      pollIntervalMs: 0,
      onTerminalFailure: (obs) => {
        observations.push(obs);
        if (observerMode === 'throw') throw new Error('observer failure must be isolated');
        if (observerMode === 'reject') {
          return Promise.reject(new Error('async observer failure must be isolated'));
        }
      },
    });

    try {
      await engine.initialize();
      const ws = `ws-obs-${randomUUID()}`;
      await engine.ensureWorkspace(ws, 10_000_000);

      // 1. Unsettled Google INTERNAL failure (absent usage -> reserved credit held, settled=false, hasCostEvidence=false)
      pollMode = 'internal_no_usage';
      const heldJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'obs-google-held',
        input: {
          modelId: 'google/gemini-omni-1.2-flash',
          operation: 'text-to-video',
          routeId: googleRoute.id,
          input: {
            prompt: `Secret prompt ${SECRET_SENTINEL}`,
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> failed (INTERNAL, no usage)
      expect(observations).toHaveLength(1);
      expect(observations[0]).toEqual({
        jobId: heldJob.id,
        routeId: googleRoute.id,
        adapter: 'google',
        status: 'failed',
        failureCategory: 'technical',
        errorCode: 'provider_failed',
        providerCode: 'internal_error',
        settled: false,
        hasCostEvidence: false,
        billingPollPending: false,
      });
      assertNoLeak(observations[0]);

      // Idempotent replay on already-terminal job MUST NOT re-emit onTerminalFailure.
      await engine.applyProviderResult(ws, heldJob.id, {
        status: 'failed',
        failureCategory: 'technical',
        billedCostMicros: null,
      });
      expect(observations).toHaveLength(1);

      // 2. Zero-token Google INTERNAL failure with throwing observer -> settles cleanly at $0 & emits settled=true
      pollMode = 'internal_zero_usage';
      observerMode = 'throw';
      const settledJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'obs-google-zero',
        input: {
          modelId: 'google/gemini-omni-1.2-flash',
          operation: 'text-to-video',
          routeId: googleRoute.id,
          input: {
            prompt: `Another prompt ${SECRET_SENTINEL}`,
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> failed (INTERNAL, zero usage -> settled at 0 despite throwing observer)
      expect(await engine.getJob(ws, settledJob.id)).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'provider_failed',
          providerCode: 'internal_error',
        },
      });
      expect(observations).toHaveLength(2);
      expect(observations[1]).toEqual({
        jobId: settledJob.id,
        routeId: googleRoute.id,
        adapter: 'google',
        status: 'failed',
        failureCategory: 'technical',
        errorCode: 'provider_failed',
        providerCode: 'internal_error',
        settled: true,
        hasCostEvidence: true,
        billingPollPending: false,
      });
      assertNoLeak(observations[1]);

      // 3. Initial queued job cancelled via Engine.cancel() with async-rejecting observer
      //    emits once (settled=true), isolates rejected promise without unhandledRejection, and ignores replay.
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        observerMode = 'reject';
        const queuedCancelJob = await engine.submit({
          workspaceId: ws,
          idempotencyKey: 'obs-queued-cancel',
          input: {
            modelId: 'google/gemini-omni-1.2-flash',
            operation: 'text-to-video',
            routeId: googleRoute.id,
            input: {
              prompt: `Cancel prompt ${SECRET_SENTINEL}`,
              resolution: '720p',
              duration: 5,
              aspectRatio: '16:9',
            },
          },
        });
        const cancelledQueued = await engine.cancel(ws, queuedCancelJob.id);
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(unhandled).toEqual([]);
        expect(cancelledQueued).toMatchObject({ status: 'cancelled', settledMicros: 0 });
        expect(observations).toHaveLength(3);
        expect(observations[2]).toEqual({
          jobId: queuedCancelJob.id,
          routeId: googleRoute.id,
          adapter: 'google',
          status: 'cancelled',
          failureCategory: null,
          errorCode: null,
          providerCode: null,
          settled: true,
          hasCostEvidence: true,
          billingPollPending: false,
        });
        assertNoLeak(observations[2]);
        await engine.cancel(ws, queuedCancelJob.id);
        expect(observations).toHaveLength(3);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('google pre-generation prohibited_content failure with user_input-only steps settles at $0 while omitting steps stays null', async () => {
    const vidCtx = {
      ...routeContext('google', 'gemini-omni-1.2-flash', {
        operation: 'reference-to-video',
        input: { resolution: '1080p', duration: 15, aspectRatio: '9:16' },
      }),
      upstreamId: 'int-pregen-block',
    };
    const blocked = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'int-pregen-block',
          status: 'failed',
          steps: [{ type: 'user_input', content: [{ type: 'text', text: SECRET_SENTINEL }] }],
          errors: [
            {
              code: 'prohibited_content',
              message: `Request blocked due to prohibited content guidelines. ${SECRET_SENTINEL}`,
            },
          ],
        }),
    }).poll(vidCtx);
    expect(blocked).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });
    assertNoLeak(blocked);

    // If a thought or model_output step exists with no usage, MUST stay fail-closed (null).
    const withThought = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'int-pregen-block',
          status: 'failed',
          steps: [{ type: 'user_input' }, { type: 'thought' }],
          errors: [{ code: 'prohibited_content', message: 'Blocked' }],
        }),
    }).poll(vidCtx);
    expect(withThought.billedCostMicros).toBeNull();
    expect(withThought.verifiedZeroBill).toBeUndefined();
  });

  it('atlascloud parses HTTP 429 terminal failed prediction record with not_charged instead of looping status_unavailable', async () => {
    const { createAtlasCloudAdapter } = await import('../packages/engine/src/atlascloud.js');
    const atlasRoute = catalog.routes.find(
      (r) => r.id === 'atlascloud-undisclosed/google-nano-banana-3',
    )!;
    const atlasDeployment = catalog.deployments.find((d) => d.id === atlasRoute.deploymentId)!;
    const result = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      billingSettleDelayMs: 0,
      fetch: async () =>
        new Response(
          JSON.stringify({
            code: 429,
            message: `Upstream resource exhausted. ${SECRET_SENTINEL}`,
            data: {
              id: 'pred-429-fail',
              status: 'failed',
              outputs: null,
              error: `Upstream resource exhausted. ${SECRET_SENTINEL}`,
              error_code: 1013004,
              executionTime: 0,
              charge_status: 'not_charged',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        ),
    }).poll({
      jobId: 'job-atlas-429',
      workspaceId: 'ws-test',
      upstreamId: 'pred-429-fail',
      route: atlasRoute,
      deployment: atlasDeployment,
      input: {
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        routeId: atlasRoute.id,
        input: { prompt: 'A test image' },
      },
      pollPurpose: 'worker',
    });
    expect(result).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_failed',
        providerCode: 'provider_rate_limited',
      },
    });
    assertNoLeak(result);
  });
});
