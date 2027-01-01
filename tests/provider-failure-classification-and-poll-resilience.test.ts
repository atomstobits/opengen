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
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  createEngine,
  loadCoreMigrations,
  POLL_NOT_FOUND_GRACE_MS,
  pollErrorBackoffMs,
  PROGRESSIVE_POLL_EXTENDED_MS,
  PROGRESSIVE_POLL_HOUR_MS,
  PROGRESSIVE_POLL_MAX_MS,
  PROGRESSIVE_POLL_SLOW_MS,
  PROGRESSIVE_POLL_STALLED_MS,
  progressivePollDelayMs,
  ProviderPollHttpError,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type EngineCommercialHooks,
  type PollUnavailableObservation,
  type ProviderAdapter,
} from '@media-router/engine';
import {
  classifyHttpRejection,
  classifyProviderErrorBody,
  preflightRejected,
  readBoundedErrorBody,
} from '../packages/engine/src/failure-classification.js';
import {
  assertAlibabaTaskId,
  classifyAlibabaTaskFailure,
  createAlibabaAdapter,
} from '../packages/engine/src/adapters.js';
import { createAtlasCloudAdapter } from '../packages/engine/src/atlascloud.js';
import { createBflAdapter } from '../packages/engine/src/bfl.js';
import { createBytePlusAdapter } from '../packages/engine/src/byteplus.js';
import { createBytePlusAudioAdapter } from '../packages/engine/src/byteplus-audio.js';
import { createBytePlusVideoAdapter } from '../packages/engine/src/byteplus-video.js';
import { createFalAdapter } from '../packages/engine/src/fal.js';
import { createGoogleImageAdapter } from '../packages/engine/src/google.js';
import { createGoogleVideoAdapter } from '../packages/engine/src/google-video.js';
import { createKlingAdapter } from '../packages/engine/src/kling.js';
import { createMetaAdapter } from '../packages/engine/src/meta.js';
import { createMiniMaxAdapter } from '../packages/engine/src/minimax.js';
import { createMiniMaxImageAdapter } from '../packages/engine/src/minimax-image.js';
import { createPikaAdapter } from '../packages/engine/src/pika.js';
import { createQwenImageAdapter } from '../packages/engine/src/qwen.js';
import { createReplicateAdapter } from '../packages/engine/src/replicate.js';
import { createRunwayAdapter } from '../packages/engine/src/runway.js';
import { createXaiAdapter } from '../packages/engine/src/xai.js';
import { privateStorageFixture } from './helpers/private-storage.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const SECRET_SENTINEL = 'sk-live-secret-prompt-do-not-leak-7744';

const jsonResponse = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });

const dummyStoreOutput = async () => ({
  url: 'https://assets.example.com/stored.bin',
  mediaType: 'image/png',
  fidelity: 'unverified' as const,
});

function assertNoLeak(value: unknown) {
  expect(JSON.stringify(value)).not.toContain(SECRET_SENTINEL);
}

function routeContext(
  adapterId: string,
  upstreamModelId: string,
  overrides: {
    operation?: GenerateInput['operation'];
    input?: Partial<GenerationArguments>;
    attemptStartedAt?: string;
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
        ? { prompt: 'A quiet mountain lake.', resolution: '1K', aspectRatio: '1:1' }
        : {
            prompt: 'A quiet mountain lake.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          };
  return {
    jobId: randomUUID(),
    attempt: 1,
    ...(overrides.attemptStartedAt ? { attemptStartedAt: overrides.attemptStartedAt } : {}),
    route,
    deployment,
    input: {
      modelId: route.modelId,
      operation,
      input: { ...defaultInput, ...(overrides.input ?? {}) },
    },
  };
}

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

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

function createSimpleFeeCommercialHooks(): EngineCommercialHooks {
  const policyId = 'test-fee-policy';
  const policyVersion = 1;
  const basisPoints = 500;
  return {
    hasActiveBillingHold: async () => false,
    applyPlanFee(input, options, basePlan) {
      const plan = basePlan(input, options);
      if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
        return { plan, snapshot: null };
      }
      const feeOf = (micros: number) =>
        Number((BigInt(micros) * BigInt(basisPoints) + 9999n) / 10000n);
      const feeMicros = feeOf(plan.reservationMicros);
      const grossMicros = plan.reservationMicros + feeMicros;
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
      return {
        plan: { ...plan, candidates, reservationMicros: grossMicros },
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
      settleVerifiedCost: () => ({ status: 'pending' }),
    },
  };
}

describe('Cross-provider failure classification & poll resilience', () => {
  it('classifies AtlasCloud 1012000 policy, 1013004 HTTP 429 rate-limit, timeout/NSFW providerCodes, 7-digit submit codes, and cancelled not_charged $0', async () => {
    const ctx = {
      ...routeContext('atlascloud', 'bytedance/seedance-2.5/text-to-video', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'ac-pred-1',
    };

    // Production Bug B (e0ee9e69): HTTP 200 error_code 1012000 "platform security policy"
    const policyPoll = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'ac-pred-1',
            status: 'failed',
            error_code: 1012000,
            error: `Content violates platform security policy and has been blocked ${SECRET_SENTINEL}`,
            outputs: null,
            executionTime: 0,
            charge_status: 'not_charged',
          },
        }),
    }).poll(ctx);
    expect(policyPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(policyPoll);

    // Production Bug A (3063a5d4): HTTP 429 terminal failed prediction with error_code 1013004
    const rateLimitPoll = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse(
          {
            code: 429,
            data: {
              id: 'ac-pred-1',
              status: 'failed',
              error_code: 1013004,
              error: `Upstream resource exhausted. Please retry later. ${SECRET_SENTINEL}`,
              outputs: null,
              executionTime: 0,
              charge_status: 'not_charged',
            },
          },
          429,
        ),
    }).poll(ctx);
    expect(rateLimitPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: {
        code: 'provider_failed',
        providerCode: 'provider_rate_limited',
      },
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(rateLimitPoll);

    // Fixed providerFailureError positional args for 1039, timeout, and NSFW output
    const code1039 = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'ac-pred-1',
            status: 'failed',
            error_code: 1039,
            error: 'Blocked',
            charge_status: 'not_charged',
          },
        }),
    }).poll(ctx);
    expect(code1039.structuredError?.providerCode).toBe('content_policy_violation');

    const timeoutPoll = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: { id: 'ac-pred-1', status: 'timeout', charge_status: 'not_charged' },
        }),
    }).poll(ctx);
    expect(timeoutPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'timeout' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });

    const nsfwPoll = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'ac-pred-1',
            status: 'succeeded',
            has_nsfw_contents: [true],
            outputs: [],
            charge_status: 'charged',
          },
        }),
    }).poll(ctx);
    expect(nsfwPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: { code: 'provider_policy_rejected', providerCode: 'output_moderated' },
      billedCostMicros: null,
    });

    // Unrecognized 7-digit error_code on HTTP 200 MUST NOT be forwarded as httpStatus >= 500
    const unrecognized7Digit = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'ac-pred-1',
            status: 'failed',
            error_code: 1099999,
            error: 'Opaque vendor state',
            charge_status: 'charged',
          },
        }),
    }).poll(ctx);
    expect(unrecognized7Digit).toMatchObject({
      status: 'failed',
      failureCategory: 'unknown',
      billedCostMicros: null,
    });

    // Submit 7-digit business rejection -> SubmissionRejected (verifiedZeroBill), 500 -> SubmissionUnknown
    await expect(
      createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            code: 1012000,
            message: `Content violates platform security policy ${SECRET_SENTINEL}`,
          }),
      }).submit(ctx),
    ).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'policy',
      providerCode: 'content_policy_violation',
      verifiedZeroBill: true,
    });

    await expect(
      createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ code: 503, message: 'Temporary outage' }),
      }).submit(ctx),
    ).rejects.toBeInstanceOf(SubmissionUnknown);

    // Cancelled with charge_status: 'not_charged' & zero usage settles $0 verifiedZeroBill; charged stays null
    const cancelledFree = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: { id: 'ac-pred-1', status: 'cancelled', charge_status: 'not_charged' },
        }),
    }).poll(ctx);
    expect(cancelledFree).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    const cancelledCharged = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: { id: 'ac-pred-1', status: 'cancelled', charge_status: 'charged' },
        }),
    }).poll(ctx);
    expect(cancelledCharged).toMatchObject({
      status: 'cancelled',
      billedCostMicros: null,
    });
    expect(cancelledCharged.verifiedZeroBill).toBeUndefined();
  });

  it('closes shared classifier gaps (403 quota precedence, 503/504, Replicate E003-E006, Runway/MiniMax codes, empty Content-Type)', async () => {
    // HTTP 403 Arrearage / AccountOverdueError must classify as insufficient_quota (not authentication_error)
    expect(
      classifyHttpRejection('Alibaba', 403, { code: 'Arrearage', message: 'Account overdue' }),
    ).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'insufficient_quota',
      verifiedZeroBill: true,
    });
    expect(
      classifyHttpRejection(
        'BytePlus',
        403,
        { error: { code: 'AccountOverdueError', message: 'Overdue' } },
        { providerKind: 'byteplus' },
      ),
    ).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'insufficient_quota',
    });
    expect(classifyHttpRejection('Generic', 403, { message: 'Forbidden' })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
    });

    // HTTP 503 / 504 differentiation
    expect(classifyProviderErrorBody({}, { httpStatus: 503 })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'provider_overloaded',
    });
    expect(classifyProviderErrorBody({}, { httpStatus: 504 })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'timeout',
    });

    // Policy & rate-limit phrase expansions
    expect(
      classifyProviderErrorBody({ message: 'Upstream resource exhausted. Please retry later.' }),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'provider_rate_limited' });
    expect(classifyProviderErrorBody({ message: 'QPS limit exceeded for route.' })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'provider_rate_limited',
    });
    for (const phrase of [
      'Content violates platform security policy and has been blocked',
      'Prompt violates acceptable use guidelines',
      'Blocked by content filter',
      'Rejected because it contains copyrighted material',
      'Celebrity likeness is not permitted',
    ]) {
      expect(classifyProviderErrorBody({ message: phrase })).toMatchObject({
        failureCategory: 'policy',
        providerCode: 'content_policy_violation',
      });
    }

    // Replicate string-only (E005)/(E004)/(E003)/(E006) & PrivacyInformation
    expect(
      classifyProviderErrorBody({
        error:
          'Prediction failed: The input or output was flagged as sensitive (E005). InputImageSensitiveContentDetected.PrivacyInformation',
      }),
    ).toMatchObject({ failureCategory: 'policy', providerCode: 'content_policy_violation' });
    expect(
      classifyProviderErrorBody({ error: 'Service is temporarily unavailable (E004)' }),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'provider_overloaded' });
    expect(
      classifyProviderErrorBody({ error: 'The input was invalid (E006): Invalid video format' }),
    ).toMatchObject({ failureCategory: 'invalid', providerCode: 'unsupported_media_format' });
    expect(classifyProviderErrorBody({ error: 'Unexpected failure (E003)' })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'internal_error',
    });

    // Runway INTERNAL.* and ASSET_* codes
    expect(
      classifyProviderErrorBody(
        { failureCode: 'INTERNAL.BAD_OUTPUT.CODE01' },
        { provider: 'runway' },
      ),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'internal_error' });
    expect(
      classifyProviderErrorBody({ failureCode: 'ASSET_FETCH_FAILED' }, { provider: 'runway' }),
    ).toMatchObject({ failureCategory: 'invalid', providerCode: 'media_download_failed' });

    // MiniMax extended codes
    expect(
      classifyProviderErrorBody({ base_resp: { status_code: 2056 } }, { provider: 'minimax' }),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'insufficient_quota' });
    expect(
      classifyProviderErrorBody({ base_resp: { status_code: 2054 } }, { provider: 'minimax' }),
    ).toMatchObject({ failureCategory: 'invalid', providerCode: 'unsupported_voice' });
    expect(
      classifyProviderErrorBody({ base_resp: { status_code: 1041 } }, { provider: 'minimax' }),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'provider_rate_limited' });

    // Nested PascalCase ResponseMetadata.Error & promptFeedback
    expect(
      classifyProviderErrorBody({
        ResponseMetadata: { Error: { Code: 'QuotaExceeded', Message: 'No credits' } },
      }),
    ).toMatchObject({ failureCategory: 'technical', providerCode: 'insufficient_quota' });
    expect(
      classifyProviderErrorBody({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }),
    ).toMatchObject({ failureCategory: 'policy', providerCode: 'content_policy_violation' });

    // readBoundedErrorBody reads JSON even when Content-Type header is omitted
    const noCtRes = new Response(JSON.stringify({ code: 'Arrearage', message: 'Overdue' }), {
      status: 403,
    });
    noCtRes.headers.delete('content-type');
    expect(await readBoundedErrorBody(noCtRes)).toEqual({
      code: 'Arrearage',
      message: 'Overdue',
    });
  });

  it('settles Runway FAILED tasks at $0 ONLY when cost.credits === 0 and terminates SUCCEEDED with empty output', async () => {
    const ctx = {
      ...routeContext('runway', 'seedance2_5', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'rw-live-1',
    };

    // Live production hold bug (b476a49e): INPUT_PREPROCESSING.SAFETY.THIRD_PARTY with cost: { credits: 0 }
    const zeroCredits = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'fixture' },
      fetch: async () =>
        jsonResponse({
          id: 'rw-live-1',
          status: 'FAILED',
          failureCode: 'INPUT_PREPROCESSING.SAFETY.THIRD_PARTY',
          failure: `Blocked by third-party moderation ${SECRET_SENTINEL}`,
          cost: { credits: 0 },
        }),
    }).poll(ctx);
    expect(zeroCredits).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(zeroCredits);

    // Absent, malformed, or non-zero credits MUST stay fail-closed (null)
    for (const cost of [undefined, { credits: 5 }, { credits: '0' }, '0', null]) {
      const res = await createRunwayAdapter({
        env: { RUNWAYML_API_SECRET: 'fixture' },
        fetch: async () =>
          jsonResponse({
            id: 'rw-live-1',
            status: 'FAILED',
            failureCode: 'INPUT_PREPROCESSING.SAFETY.THIRD_PARTY',
            ...(cost !== undefined ? { cost } : {}),
          }),
      }).poll(ctx);
      expect(res.billedCostMicros).toBeNull();
      expect(res.verifiedZeroBill).toBeUndefined();
    }

    // SUCCEEDED with missing/empty output terminates fail-closed instead of throwing forever
    const emptySucceeded = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'fixture' },
      fetch: async () => jsonResponse({ id: 'rw-live-1', status: 'SUCCEEDED', output: [] }),
    }).poll(ctx);
    expect(emptySucceeded).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: null,
    });
    expect(emptySucceeded.verifiedZeroBill).toBeUndefined();
  });

  it('handles fal structured 500/429/403 and expired 404 on COMPLETED result fetch while keeping HTML 502 and fresh 404 transient', async () => {
    const baseCtx = routeContext('fal', 'google/nano-banana-3', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });
    const makeFalAdapter = (statusBody: Record<string, unknown>, resultResponse: Response) =>
      createFalAdapter({
        env: { FAL_KEY: 'fixture' },
        fetch: async (url) => {
          const href = String(url);
          if (href.includes('/status')) return jsonResponse(statusBody);
          if (href.includes('api.fal.ai/v1/models/usage')) return jsonResponse({ time_series: [] });
          return resultResponse;
        },
      });

    // Structured JSON 500 downstream_service_error -> terminal failed
    const structured500 = await makeFalAdapter(
      { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/1' },
      jsonResponse(
        { detail: [{ type: 'downstream_service_error', msg: `Boom ${SECRET_SENTINEL}` }] },
        500,
      ),
    ).poll({ ...baseCtx, upstreamId: 'req-1' });
    expect(structured500).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
    });
    assertNoLeak(structured500);

    // Structured JSON 429 without Retry-After -> terminal failed (provider_rate_limited)
    const structured429 = await makeFalAdapter(
      { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/2' },
      jsonResponse({ detail: [{ type: 'rate_limit_exceeded', msg: 'Too many requests' }] }, 429),
    ).poll({ ...baseCtx, upstreamId: 'req-2' });
    expect(structured429).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'provider_rate_limited' },
    });

    // Structured JSON 403 policy -> terminal failed (policy)
    const structured403 = await makeFalAdapter(
      { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/3' },
      jsonResponse({ detail: [{ type: 'content_policy_violation', msg: 'Unsafe' }] }, 403),
    ).poll({ ...baseCtx, upstreamId: 'req-3' });
    expect(structured403).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
    });

    // Expired 404 past 5m grace even when response_url is present -> terminal failed
    const expired404 = await makeFalAdapter(
      { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/4' },
      jsonResponse({ detail: 'Request not found' }, 404),
    ).poll({
      ...baseCtx,
      upstreamId: 'req-4',
      attemptStartedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    });
    expect(expired404).toMatchObject({ status: 'failed', failureCategory: 'technical' });

    // Cloudflare HTML 502 MUST remain transient (throws ProviderPollHttpError)
    await expect(
      makeFalAdapter(
        { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/5' },
        new Response('<html>502 Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
      ).poll({ ...baseCtx, upstreamId: 'req-5' }),
    ).rejects.toBeInstanceOf(ProviderPollHttpError);

    // COMPLETED with empty images array terminates fail-closed instead of looping
    const emptyAssets = await makeFalAdapter(
      { status: 'COMPLETED', response_url: 'https://queue.fal.run/res/6' },
      jsonResponse({ images: [] }, 200),
    ).poll({ ...baseCtx, upstreamId: 'req-6' });
    expect(emptyAssets).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
    });
  });

  it('classifies Kling, MiniMax, Alibaba, Google, BytePlus, Meta, Pika, BFL, xAI, and Replicate edge cases cleanly', async () => {
    // 1. Kling HTTP 200 submit rejection vs 5xxx SubmissionUnknown & 1201 expired poll
    const klingCtx = routeContext('kling', 'kling-4.0');
    await expect(
      createKlingAdapter({
        env: { KLING_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ code: 1102, message: 'Account balance insufficient' }),
      }).submit(klingCtx),
    ).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'technical',
      providerCode: 'insufficient_quota',
      verifiedZeroBill: true,
    });
    await expect(
      createKlingAdapter({
        env: { KLING_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ code: 5000, message: 'Server error' }),
      }).submit(klingCtx),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
    const klingExpired = await createKlingAdapter({
      env: { KLING_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ code: 1201, message: 'Task not found' }),
    }).poll({
      ...klingCtx,
      upstreamId: 'kling-1',
      attemptStartedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    });
    expect(klingExpired.status).toBe('unknown');

    // 2. MiniMax HTTP 200 submit base_resp rejection, poll base_resp policy vs transient 1002, and image all-item non-policy
    const mmCtx = routeContext('minimax', 'MiniMax-H3', {
      operation: 'text-to-video',
      input: { resolution: '768p', duration: 6, aspectRatio: '16:9' },
    });
    await expect(
      createMiniMaxAdapter({
        env: { MINIMAX_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({ base_resp: { status_code: 1008, status_msg: 'Insufficient balance' } }),
      }).submit(mmCtx),
    ).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'technical',
      providerCode: 'insufficient_quota',
      verifiedZeroBill: true,
    });
    const mmPollPolicy = await createMiniMaxAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          task: { status: 'failed' },
          base_resp: { status_code: 1026, status_msg: 'Sensitive input' },
        }),
    }).poll({ ...mmCtx, upstreamId: 'mm-1' });
    expect(mmPollPolicy).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    // Query-level base_resp errors WITHOUT an authoritative task.status (e.g. 2013 invalid query
    // param or 1002 rate limit) MUST throw transiently instead of releasing an accepted job's hold.
    for (const statusCode of [1002, 2013, 1026]) {
      await expect(
        createMiniMaxAdapter({
          env: { MINIMAX_API_KEY: 'fixture' },
          fetch: async () =>
            jsonResponse({ base_resp: { status_code: statusCode, status_msg: 'Query error' } }),
        }).poll({ ...mmCtx, upstreamId: 'mm-1' }),
      ).rejects.toThrow();
    }

    const mmImgCtx = routeContext('minimax', 'MiniMax-H3-Image', {
      operation: 'text-to-image',
      input: { resolution: '2K', aspectRatio: '1:1' },
    });
    const mmImgTechnical = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          data: [{ error: { code: 1000, message: 'Internal server error' } }],
        }),
    }).submit(mmImgCtx);
    expect(mmImgTechnical.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: null,
    });

    // 3. Google image & video completed-with-0-outputs refusal + cancelled $0 verifiedZeroBill
    const gImgCtx = {
      ...routeContext('google', 'gemini-nano-banana-3', {
        operation: 'text-to-image',
        input: { resolution: '1K', aspectRatio: '1:1' },
      }),
      upstreamId: 'g-img-1',
    };
    const gRefusal = await createGoogleImageAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'g-img-1',
          status: 'completed',
          steps: [
            { type: 'user_input', content: [{ type: 'text', text: SECRET_SENTINEL }] },
            { type: 'model_output', content: [{ type: 'text', text: 'I cannot generate that.' }] },
          ],
          usage: {
            total_input_tokens: 0,
            total_output_tokens: 0,
            total_tokens: 0,
          },
        }),
    }).poll(gImgCtx);
    expect(gRefusal).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: { code: 'provider_policy_rejected', providerCode: 'output_moderated' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(gRefusal);

    const gVidCtx = {
      ...routeContext('google', 'gemini-omni-1.1-flash', {
        operation: 'text-to-video',
        input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
      upstreamId: 'g-vid-1',
    };
    const gVidCancelled = await createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'g-vid-1',
          status: 'cancelled',
          usage: { total_input_tokens: 0, total_output_tokens: 0, total_tokens: 0 },
        }),
    }).poll(gVidCtx);
    expect(gVidCancelled).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });

    // 4. Alibaba assertAlibabaTaskId & classifyAlibabaTaskFailure fallback
    expect(() =>
      assertAlibabaTaskId({ code: 'Throttling.RateQuota', message: 'Too many requests' }),
    ).toThrow(SubmissionRejected);
    expect(() => assertAlibabaTaskId({ code: 'InternalError', message: 'Oops' })).toThrow(
      SubmissionUnknown,
    );
    expect(() =>
      assertAlibabaTaskId({ code: 'InternalError', message: 'Rate limit exceeded' }),
    ).toThrow(SubmissionUnknown);
    expect(
      classifyAlibabaTaskFailure(
        { code: 'AccountOverdueError', message: 'Arrears' },
        { usage: { duration: 0 } },
      ),
    ).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'insufficient_quota' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    expect(
      classifyAlibabaTaskFailure({ code: 'UnknownCapability', message: 'UnknownCapability' }, {}),
    ).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    expect(
      classifyAlibabaTaskFailure(
        {
          code: 'UnknownCapability',
          message: 'UnknownCapability',
          video_url: 'https://dashscope-result.example.com/partial.mp4',
        },
        {},
      ),
    ).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });

    // Alibaba Qwen/Wan SUCCEEDED missing URL terminates fail-closed
    const qwenCtx = routeContext('alibaba', 'qwen-image-3.0-pro', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });
    const qwenPrefix = `ALIBABA_${qwenCtx.deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    const qwenEnv = {
      [`${qwenPrefix}_API_KEY`]: 'fixture',
      [`${qwenPrefix}_ENDPOINT`]: 'https://dashscope.aliyuncs.com/api/v1',
    };
    const qwenMissing = await createQwenImageAdapter({
      env: qwenEnv,
      fetch: async () => jsonResponse({ output: { task_status: 'SUCCEEDED', choices: [] } }),
    }).poll({ ...qwenCtx, upstreamId: 'qw-empty' });
    expect(qwenMissing).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    const wanCtx = routeContext('alibaba', 'wan3.0-video');
    const wanPrefix = `ALIBABA_${wanCtx.deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    const wanEnv = {
      [`${wanPrefix}_API_KEY`]: 'fixture',
      [`${wanPrefix}_ENDPOINT`]: 'https://dashscope.aliyuncs.com/api/v1',
    };
    const wanMissing = await createAlibabaAdapter({
      env: wanEnv,
      fetch: async () => jsonResponse({ output: { task_status: 'SUCCEEDED' } }),
    }).poll({ ...wanCtx, upstreamId: 'wan-empty' });
    expect(wanMissing).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });

    // 5. BytePlus error: null fallback & numeric error codes
    const bpVidCtx = {
      ...routeContext('byteplus', 'dreamina-seedance-2-5-260628'),
      upstreamId: 'bp-1',
    };
    const bpNullError = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          id: 'bp-1',
          status: 'failed',
          error: null,
          code: 'SensitiveContent',
          message: `Blocked ${SECRET_SENTINEL}`,
        }),
    }).poll(bpVidCtx);
    expect(bpNullError).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(bpNullError);

    const bpImgCtx = routeContext('byteplus', 'dola-seedream-5-5-261028', {
      operation: 'text-to-image',
      input: { resolution: '2K', aspectRatio: '1:1' },
    });
    const bpImgNumErr = await createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ error: { code: 429, message: 'Rate limit exceeded' } }),
    }).submit(bpImgCtx);
    expect(bpImgNumErr.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { providerCode: 'provider_rate_limited' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });

    const bpAudioCtx = routeContext('byteplus', 'dola-seed-audio-1-5-261128', {
      operation: 'text-to-speech',
      input: { prompt: 'Hello' },
    });
    // Message-only timeout / overload / internal errors MUST throw SubmissionUnknown (both image & audio)
    for (const msg of ['Request timed out', 'Service temporarily unavailable', 'Internal error']) {
      await expect(
        createBytePlusAudioAdapter({
          env: { BYTEPLUS_API_KEY: 'fixture' },
          fetch: async () => jsonResponse({ error: { message: msg } }),
        }).submit(bpAudioCtx),
      ).rejects.toBeInstanceOf(SubmissionUnknown);
      await expect(
        createBytePlusAdapter({
          env: { BYTEPLUS_API_KEY: 'fixture' },
          fetch: async () => jsonResponse({ error: { message: msg } }),
        }).submit(bpImgCtx),
      ).rejects.toBeInstanceOf(SubmissionUnknown);
    }
    // Message-only quota without explicit code or zero usage stays fail-closed (billedCostMicros: null)
    const bpAudioMsgOnlyNoUsage = await createBytePlusAudioAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ error: { message: 'Account overdue balance exhausted' } }),
    }).submit(bpAudioCtx);
    expect(bpAudioMsgOnlyNoUsage.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { providerCode: 'insufficient_quota' },
      billedCostMicros: null,
    });
    expect(bpAudioMsgOnlyNoUsage.immediateResult?.verifiedZeroBill).toBeUndefined();
    // Message-only quota WITH explicit zero usage proves $0
    const bpAudioMsgOnlyZeroUsage = await createBytePlusAudioAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          error: { message: 'Account overdue balance exhausted' },
          usage: { duration_ms: 0 },
        }),
    }).submit(bpAudioCtx);
    expect(bpAudioMsgOnlyZeroUsage.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { providerCode: 'insufficient_quota' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    // Explicit timeout/internal code does NOT claim verifiedZeroBill without usage
    const bpImgExplicitInternal = await createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({ error: { code: 'InternalServiceError', message: 'Internal failure' } }),
    }).submit(bpImgCtx);
    expect(bpImgExplicitInternal.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    expect(bpImgExplicitInternal.immediateResult?.verifiedZeroBill).toBeUndefined();

    // 6. Meta cancelled / expired, Pika expired / cancelled $0 / missing-output structuredError
    const metaCtx = { ...routeContext('meta', 'muse-video-2.0'), upstreamId: 'meta-1' };
    expect(
      await createMetaAdapter({
        env: { META_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ id: 'meta-1', status: 'canceled' }),
      }).poll(metaCtx),
    ).toMatchObject({ status: 'cancelled', billedCostMicros: null });
    expect(
      await createMetaAdapter({
        env: { META_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ id: 'meta-1', status: 'expired' }),
      }).poll(metaCtx),
    ).toMatchObject({ status: 'unknown' });

    const pikaCtx = {
      ...routeContext('pika', 'pika/pika-h3-flex/text-to-video'),
      upstreamId: 'pika-1',
    };
    expect(
      await createPikaAdapter({
        env: { PIKA_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ status: 'expired' }),
      }).poll(pikaCtx),
    ).toMatchObject({ status: 'unknown' });
    expect(
      await createPikaAdapter({
        env: { PIKA_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            status: 'cancelled',
            billing: { state: 'settled', charge_micro_usd: 0 },
          }),
      }).poll(pikaCtx),
    ).toMatchObject({ status: 'cancelled', billedCostMicros: 0, verifiedZeroBill: true });
    expect(
      await createPikaAdapter({
        env: { PIKA_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            status: 'completed',
            output: {},
            billing: { state: 'settled', charge_micro_usd: 15_000 },
          }),
      }).poll(pikaCtx),
    ).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: 15_000,
    });

    // 7. BFL HTTP 404 "Task not found" -> status: 'unknown'
    const bflCtx = {
      ...routeContext('bfl', 'flux-3-image', {
        operation: 'text-to-image',
        input: { resolution: '1K', aspectRatio: '1:1' },
      }),
      upstreamId: 'bfl-task-1',
    };
    expect(
      await createBflAdapter({
        env: { BFL_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ status: 'Task not found' }, 404),
      }).poll(bflCtx),
    ).toMatchObject({ status: 'unknown' });

    // 8. xAI HTTP 400 terminal failure (requires status: 'failed'), query-level 400 stays transient, & HTTP 410 expired
    const xaiCtx = {
      ...routeContext('xai', 'grok-imagine-video-1.5'),
      upstreamId: 'xai-1',
    };
    expect(
      await createXaiAdapter({
        env: { XAI_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse(
            { status: 'failed', error: { code: 'content_policy_violation', message: 'Unsafe' } },
            400,
          ),
      }).poll(xaiCtx),
    ).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: { providerCode: 'content_policy_violation' },
      billedCostMicros: null,
    });
    await expect(
      createXaiAdapter({
        env: { XAI_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ error: 'invalid video request_id' }, 400),
      }).poll(xaiCtx),
    ).rejects.toBeInstanceOf(ProviderPollHttpError);
    expect(
      await createXaiAdapter({
        env: { XAI_API_KEY: 'fixture' },
        fetch: async () => jsonResponse({ error: 'Expired' }, 410),
      }).poll(xaiCtx),
    ).toMatchObject({ status: 'unknown' });

    // 9. Replicate public official model live (E005 & E004) failures with predict_time > 0 and output: null
    //    settle $0 cleanly per Replicate billing docs ("For all models, if a run fails, we don't charge you"),
    //    while scrubbed/ambiguous responses (data_removed: true) stay strictly fail-closed!
    const repCtx = {
      ...routeContext('replicate', 'bytedance/seedance-2.5'),
      upstreamId: 'rep-live-1',
    };
    const repE005 = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-live-1',
          model: 'bytedance/seedance-2.5',
          status: 'failed',
          output: null,
          data_removed: false,
          metrics: { predict_time: 6.77 },
          error: `The input or output was flagged as sensitive (E005) InputImageSensitiveContentDetected.PrivacyInformation ${SECRET_SENTINEL}`,
        }),
    }).poll(repCtx);
    expect(repE005).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    assertNoLeak(repE005);

    const repE004Scrubbed = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-live-2',
          model: 'bytedance/seedance-2.5',
          status: 'failed',
          output: null,
          data_removed: true,
          metrics: { predict_time: 617.97 },
          error: `Prediction failed: Async prediction failed: ModelError: Service is temporarily unavailable. Please try again later. (E004) ${SECRET_SENTINEL}`,
        }),
    }).poll(repCtx);
    expect(repE004Scrubbed).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: {
        code: 'provider_failed',
        providerCode: 'provider_overloaded',
      },
      billedCostMicros: null,
    });
    expect(repE004Scrubbed.verifiedZeroBill).toBeUndefined();
    assertNoLeak(repE004Scrubbed);
  });

  it('scales progressive poll delay and pollErrorBackoffMs past 10m up to 15m cap', () => {
    expect(progressivePollDelayMs(600_000)).toBe(PROGRESSIVE_POLL_SLOW_MS);
    expect(progressivePollDelayMs(600_001)).toBe(PROGRESSIVE_POLL_EXTENDED_MS);
    expect(progressivePollDelayMs(1_800_001)).toBe(PROGRESSIVE_POLL_HOUR_MS);
    expect(progressivePollDelayMs(7_200_001)).toBe(PROGRESSIVE_POLL_STALLED_MS);
    expect(progressivePollDelayMs(21_600_001)).toBe(PROGRESSIVE_POLL_MAX_MS);

    expect(pollErrorBackoffMs(5_000)).toBe(10_000);
    expect(pollErrorBackoffMs(5_000, 45_000)).toBe(45_000);
    expect(pollErrorBackoffMs(5_000, 3_600_000)).toBe(PROGRESSIVE_POLL_MAX_MS);
    expect(pollErrorBackoffMs(25_000_000)).toBe(PROGRESSIVE_POLL_MAX_MS);
  });

  it('transitions 410 and aged 404 ProviderPollHttpError to submission-unknown, writes fee status_unavailable, emits onPollUnavailable, settles cancelled $0 on fee jobs, and bounds failed billing_poll_pending', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const pollObservations: PollUnavailableObservation[] = [];

    let pollMode: 'http404' | 'http410' | 'cancelled_zero' | 'failed_pending_billing' = 'http404';
    const adapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => ({ upstreamId: `up-${randomUUID().slice(0, 8)}` }),
      poll: async () => {
        if (pollMode === 'http404') {
          throw new ProviderPollHttpError('Replicate', 404, { detail: 'Not found' });
        }
        if (pollMode === 'http410') {
          throw new ProviderPollHttpError('Replicate', 410, { detail: 'Gone' });
        }
        if (pollMode === 'cancelled_zero') {
          return {
            status: 'cancelled',
            error: 'Cancelled with $0 upstream charge.',
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        return {
          status: 'failed',
          failureCategory: 'technical',
          billedCostMicros: null,
          retryAfterMs: 30_000,
        };
      },
      pollBilling: async () => ({
        billedCostMicros: null,
      }),
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      vaultKey: '33'.repeat(32),
      storage,
      adapters: [adapter],
      pollIntervalMs: 0,
      deferredBillingFallbackMs: 60_000,
      commercialHooks: createSimpleFeeCommercialHooks(),
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
      onPollUnavailable: (obs) => {
        pollObservations.push(obs);
      },
    });
    await engine.initialize();
    const ws = `ws-poll-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 10_000_000);

    const input: GenerateInput = {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      routeId: 'replicate-undisclosed/openai-gpt-image-2',
      input: { prompt: 'Test prompt', resolution: '2K', quality: 'medium' },
    };

    // 1. Fresh 404 on fee_admission running job writes status_unavailable & emits onPollUnavailable
    const job404 = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `k-404-${randomUUID()}`,
      input,
    });
    await engine.workOnce(); // submit -> running
    await engine.workOnce(); // poll -> fresh 404
    const afterFresh404 = await engine.getJob(ws, job404.id);
    expect(afterFresh404.status).toBe('running');
    expect(afterFresh404.structuredError?.code).toBe('status_unavailable');
    expect(pollObservations.at(-1)).toMatchObject({
      jobId: job404.id,
      status: 'running',
      httpStatus: 404,
      billingPollPending: false,
    });

    // Age attempt past POLL_NOT_FOUND_GRACE_MS -> 404 transitions cleanly to submission-unknown
    await pool.query(
      "UPDATE mr_attempts SET started_at = now() - ($2 * interval '1 millisecond') WHERE job_id = $1",
      [job404.id, POLL_NOT_FOUND_GRACE_MS + 10_000],
    );
    await pool.query(
      "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id = $1",
      [job404.id],
    );
    await engine.workOnce();
    const afterAged404 = await engine.getJob(ws, job404.id);
    expect(afterAged404.status).toBe('submission-unknown');

    // 2. HTTP 410 transitions immediately to submission-unknown
    pollMode = 'http410';
    const job410 = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `k-410-${randomUUID()}`,
      input,
    });
    await engine.workOnce(); // submit
    await engine.workOnce(); // poll -> 410
    expect((await engine.getJob(ws, job410.id)).status).toBe('submission-unknown');

    // 3. Fee job cancelled with verifiedZeroBill settles cleanly at $0
    pollMode = 'cancelled_zero';
    const balBeforeCancel = await engine.getBalance(ws);
    const jobCancel = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `k-can-${randomUUID()}`,
      input,
    });
    await engine.workOnce(); // submit
    await engine.workOnce(); // poll -> cancelled + verifiedZeroBill
    const afterCancel = await engine.getJob(ws, jobCancel.id);
    expect(afterCancel.status).toBe('cancelled');
    expect(afterCancel.settledMicros).toBe(0);
    expect((await engine.getBalance(ws)).availableMicros).toBe(balBeforeCancel.availableMicros);

    // 4. Failed fee job with billing_poll_pending clears billing_poll_pending when pollBilling omits retryAfterMs
    pollMode = 'failed_pending_billing';
    const jobPending = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `k-pend-${randomUUID()}`,
      input,
    });
    await engine.workOnce(); // submit
    await engine.workOnce(); // poll -> failed with retryAfterMs (arms billing_poll_pending)
    const pendingRow1 = (
      await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
        'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
        [jobPending.id],
      )
    ).rows[0]!;
    expect(pendingRow1.billing_poll_pending).toBe(true);
    expect(pendingRow1.settled_micros).toBeNull();

    await pool.query(
      "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id = $1",
      [jobPending.id],
    );
    await engine.workOnce(); // pollBilling returns { billedCostMicros: null } without retryAfterMs
    const pendingRow2 = (
      await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
        'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
        [jobPending.id],
      )
    ).rows[0]!;
    expect(pendingRow2.billing_poll_pending).toBe(false);
    expect(pendingRow2.settled_micros).toBeNull();
    await engine.close();
    await pg.close();
  }, 30_000);

  it('records Core #128 cooldown on async poll rate-limit failures (without retrying accepted job) and fails over sync immediateResult verifiedZeroBill rate-limit', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let replicateSubmitCount = 0;
    let replicateMode: 'async_rate_limit' | 'sync_immediate_quota' | 'minimax_1042_invalid' =
      'async_rate_limit';
    const runwaySubmits: string[] = [];

    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => {
        replicateSubmitCount++;
        if (replicateMode === 'minimax_1042_invalid') {
          const classified = classifyProviderErrorBody(
            { base_resp: { status_code: 1042, status_msg: 'Invisible characters exceed limit' } },
            { provider: 'minimax' },
          );
          throw new SubmissionRejected(classified.error, {
            failureCategory:
              classified.failureCategory === 'unknown' ? 'invalid' : classified.failureCategory,
            ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
            ...(classified.field ? { field: classified.field } : {}),
            verifiedZeroBill: true,
          });
        }
        if (replicateMode === 'sync_immediate_quota') {
          return {
            immediateResult: {
              status: 'failed',
              failureCategory: 'technical',
              structuredError: {
                code: 'provider_failed',
                category: 'technical',
                message: 'Provider quota exhausted.',
                retryable: false,
                recovery: 'operator',
                providerCode: 'insufficient_quota',
              },
              error: 'Provider quota exhausted.',
              billedCostMicros: 0,
              supplierCostMicros: 0,
              verifiedZeroBill: true,
            },
          };
        }
        return { upstreamId: `rep-${replicateSubmitCount}` };
      },
      poll: async () => ({
        status: 'failed',
        failureCategory: 'technical',
        structuredError: {
          code: 'provider_failed',
          category: 'technical',
          message: 'Provider rate limit exceeded.',
          retryable: true,
          recovery: 'retry',
          providerCode: 'provider_rate_limited',
        },
        error: 'Provider rate limit exceeded.',
        billedCostMicros: 0,
        verifiedZeroBill: true,
      }),
    };

    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async (ctx) => {
        runwaySubmits.push(ctx.route.id);
        return {
          immediateResult: {
            status: 'succeeded',
            billedCostMicros: 50_000,
            outputs: [
              {
                url: 'https://runway.example.com/out.png',
                mediaType: 'image/png',
                fidelity: 'unverified',
              },
            ],
          },
        };
      },
      poll: async () => ({ status: 'running' }),
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      vaultKey: '33'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      pollIntervalMs: 0,
      delivery: {
        download: async () => PNG_1X1,
      },
    });
    await engine.initialize();
    const ws = `ws-cd-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 10_000_000);

    // 1. Async poll failure with provider_rate_limited records cooldown ONCE without retrying the accepted job
    const asyncJob = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `async-rl-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routeId: 'replicate-undisclosed/openai-gpt-image-2',
        input: { prompt: 'Test', resolution: '2K', quality: 'medium' },
      },
    });
    await engine.workOnce(); // submit -> running
    await engine.workOnce(); // poll -> failed provider_rate_limited
    const doneAsync = await engine.getJob(ws, asyncJob.id);
    expect(doneAsync.status).toBe('failed');
    expect(replicateSubmitCount).toBe(1);
    expect(runwaySubmits).toHaveLength(0);
    const asyncCooldowns = (
      await pool.query<{
        scope_key: string;
        provider_code: string;
        consecutive_rejections: number;
      }>('SELECT scope_key, provider_code, consecutive_rejections FROM mr_managed_route_cooldowns')
    ).rows;
    expect(asyncCooldowns).toEqual([
      {
        scope_key: 'route:replicate-undisclosed/openai-gpt-image-2',
        provider_code: 'provider_rate_limited',
        consecutive_rejections: 1,
      },
    ]);

    // 2. Sync immediateResult verifiedZeroBill insufficient_quota records supply cooldown & fails over to Runway
    await pool.query('DELETE FROM mr_managed_route_cooldowns');
    replicateMode = 'sync_immediate_quota';
    const syncJob = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `sync-quota-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        maxCostMicros: 200_000,
        input: { prompt: 'Test sync failover', resolution: '2K', quality: 'medium' },
      },
    });
    await engine.workOnce(); // Replicate returns immediateResult quota -> safeFallback to Runway
    await engine.workOnce(); // Runway executes and succeeds
    const doneSync = await engine.getJob(ws, syncJob.id);
    expect(doneSync.status).toBe('succeeded');
    expect(runwaySubmits).toHaveLength(1);
    const supplyCooldowns = (
      await pool.query<{ scope_key: string; scope_kind: string; provider_code: string }>(
        'SELECT scope_key, scope_kind, provider_code FROM mr_managed_route_cooldowns',
      )
    ).rows;
    expect(supplyCooldowns).toEqual([
      {
        scope_key: 'supply:operator:REPLICATE_API_TOKEN',
        scope_kind: 'supply',
        provider_code: 'insufficient_quota',
      },
    ]);

    // 3. MiniMax 1042 (invisible-character ratio limit) classifies as invalid input and MUST NOT
    // record managed cooldown or trigger implicit safeFallback onto Runway.
    await pool.query('DELETE FROM mr_managed_route_cooldowns');
    replicateMode = 'minimax_1042_invalid';
    const invalid1042Job = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `mm-1042-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        maxCostMicros: 200_000,
        input: { prompt: 'Test 1042 no cooldown', resolution: '2K', quality: 'medium' },
      },
    });
    for (let tick = 0; tick < 5; tick++) {
      if (!(await engine.workOnce())) break;
    }
    const done1042 = await engine.getJob(ws, invalid1042Job.id);
    expect(done1042).toMatchObject({
      status: 'failed',
      settledMicros: 0,
      structuredError: {
        code: 'provider_invalid_input',
        category: 'invalid_input',
        providerCode: 'invalid_request',
        field: 'input.prompt',
      },
    });
    expect(runwaySubmits).toHaveLength(1); // unchanged: no fallback triggered
    const after1042Cooldowns = (await pool.query('SELECT * FROM mr_managed_route_cooldowns')).rows;
    expect(after1042Cooldowns).toHaveLength(0);
    await engine.close();
    await pg.close();
  }, 30_000);

  it('guards against classifier false positives, ambiguous HTTP 200 submit codes, AtlasCloud/MiniMax/xAI fail-closed edges, and Retry-After forwarding', async () => {
    // 1. Classifier false-positive guards
    for (const invalidParamMsg of [
      'Invalid parameter: safety_tolerance must be between 0 and 6',
      'Invalid parameter: respect_moderation must be a boolean',
      'Invalid parameter: enable_safety_checker must be a boolean',
      'Invalid parameter: safety_identifier exceeds max length',
      'Payload exceeds request limit of 10MB',
    ]) {
      expect(
        classifyProviderErrorBody({ message: invalidParamMsg }, { httpStatus: 400 }),
      ).toMatchObject({ failureCategory: 'invalid' });
    }
    expect(
      classifyProviderErrorBody({
        message: 'Video generation failed: duration must be 5 or 10 seconds',
      }),
    ).toMatchObject({ failureCategory: 'invalid', providerCode: 'unsupported_duration' });
    expect(
      classifyProviderErrorBody({
        message: 'Video generation failed (E006): Invalid video format',
      }),
    ).toMatchObject({ failureCategory: 'invalid', providerCode: 'unsupported_media_format' });
    expect(classifyProviderErrorBody({ message: 'Video generation failed' })).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'internal_error',
    });

    // 2. Ambiguous HTTP 200 submit codes MUST stay SubmissionUnknown (never blind-retry or auto-$0)
    const acCtx = routeContext('atlascloud', 'bytedance/seedance-2.5/text-to-video', {
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
    });
    for (const payload of [
      { code: 1005000, message: 'Internal server error' },
      { code: 1005003, message: 'Service unavailable' },
      { code: 1005004, message: 'Upstream timed out' },
      { code: 1012000, message: 'Policy violation', data: { id: 'ac-already-created' } },
    ]) {
      await expect(
        createAtlasCloudAdapter({
          env: { ATLASCLOUD_API_KEY: 'fixture' },
          fetch: async () => jsonResponse(payload),
        }).submit(acCtx),
      ).rejects.toBeInstanceOf(SubmissionUnknown);
    }

    const klingCtx = routeContext('kling', 'kling-4.0');
    for (const payload of [
      { code: 2000, message: 'Service unavailable' },
      { code: 1102, message: 'Account balance insufficient', data: { id: 'kling-created' } },
    ]) {
      await expect(
        createKlingAdapter({
          env: { KLING_API_KEY: 'fixture' },
          fetch: async () => jsonResponse(payload),
        }).submit(klingCtx),
      ).rejects.toBeInstanceOf(SubmissionUnknown);
    }

    const mmCtx = routeContext('minimax', 'MiniMax-H3', {
      operation: 'text-to-video',
      input: { resolution: '768p', duration: 6, aspectRatio: '16:9' },
    });
    await expect(
      createMiniMaxAdapter({
        env: { MINIMAX_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            task_id: 'mm-created',
            base_resp: { status_code: 1008, status_msg: 'Insufficient balance' },
          }),
      }).submit(mmCtx),
    ).rejects.toBeInstanceOf(SubmissionUnknown);

    // 3. AtlasCloud cancelled with contradictory positive price stays fail-closed (null)
    const acContradictoryCancel = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'ac-pred-1',
            status: 'cancelled',
            charge_status: 'not_charged',
            price: '0.25',
          },
        }),
    }).poll({ ...acCtx, upstreamId: 'ac-pred-1' });
    expect(acContradictoryCancel).toMatchObject({
      status: 'cancelled',
      billedCostMicros: null,
    });
    expect(acContradictoryCancel.verifiedZeroBill).toBeUndefined();

    // 4. MiniMax poll: HTTP 400 empty failed body does NOT claim $0; top-level usage stays fail-closed
    const mmEmpty400 = await createMiniMaxAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ task: { status: 'failed' } }, 400),
    }).poll({ ...mmCtx, upstreamId: 'mm-1' });
    expect(mmEmpty400).toMatchObject({ status: 'failed', billedCostMicros: null });
    expect(mmEmpty400.verifiedZeroBill).toBeUndefined();

    const mmTopLevelUsage = await createMiniMaxAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          task: { status: 'failed' },
          base_resp: { status_code: 1026, status_msg: 'Sensitive input' },
          usage: { video_duration: 6 },
        }),
    }).poll({ ...mmCtx, upstreamId: 'mm-2' });
    expect(mmTopLevelUsage).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
    });
    expect(mmTopLevelUsage.verifiedZeroBill).toBeUndefined();

    // MiniMax 1042 (invisible-character ratio limit) classifies as invalid input (input.prompt),
    // never provider_rate_limited, so it must NOT trigger Core #128 cooldown or failover.
    expect(
      classifyProviderErrorBody({ base_resp: { status_code: 1042 } }, { provider: 'minimax' }),
    ).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'invalid_request',
      field: 'input.prompt',
    });
    await expect(
      createMiniMaxAdapter({
        env: { MINIMAX_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({
            base_resp: { status_code: 1042, status_msg: 'Invisible characters exceed limit' },
          }),
      }).submit(mmCtx),
    ).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'invalid',
      providerCode: 'invalid_request',
      field: 'input.prompt',
      verifiedZeroBill: true,
    });

    // MiniMax image: ambiguous base_resp timeout/internal (1001/1000) MUST throw SubmissionUnknown,
    // explicit top-level timeout/internal MUST NOT claim verifiedZeroBill without usage,
    // while pre-acceptance base_resp 1008 cleanly settles $0.
    const mmImgCtx2 = routeContext('minimax', 'MiniMax-H3-Image', {
      operation: 'text-to-image',
      input: { resolution: '2K', aspectRatio: '1:1' },
    });
    for (const statusCode of [1000, 1001, 1024, 1033]) {
      await expect(
        createMiniMaxImageAdapter({
          env: { MINIMAX_API_KEY: 'fixture' },
          fetch: async () =>
            jsonResponse({ base_resp: { status_code: statusCode, status_msg: 'Timeout/error' } }),
        }).submit(mmImgCtx2),
      ).rejects.toBeInstanceOf(SubmissionUnknown);
    }
    const mmImgExplicitTimeout = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () => jsonResponse({ error: { code: 1001, message: 'Request timed out' } }),
    }).submit(mmImgCtx2);
    expect(mmImgExplicitTimeout.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
    });
    expect(mmImgExplicitTimeout.immediateResult?.verifiedZeroBill).toBeUndefined();
    const mmImgBaseRespQuota = await createMiniMaxImageAdapter({
      env: { MINIMAX_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({ base_resp: { status_code: 1008, status_msg: 'Insufficient balance' } }),
    }).submit(mmImgCtx2);
    expect(mmImgBaseRespQuota.immediateResult).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { providerCode: 'insufficient_quota' },
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });

    // 5. xAI HTTP 404 with structured object error past 5m grace -> status: 'unknown'
    const xaiCtx = routeContext('xai', 'grok-imagine-video-1.5');
    expect(
      await createXaiAdapter({
        env: { XAI_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({ error: { code: 'not_found', message: 'Request not found' } }, 404),
      }).poll({
        ...xaiCtx,
        upstreamId: 'xai-expired',
        attemptStartedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      }),
    ).toMatchObject({ status: 'unknown' });

    // 6. Retry-After header forwarded on AtlasCloud and fal ProviderPollHttpError
    await expect(
      createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'fixture' },
        fetch: async () =>
          jsonResponse({ code: 429, data: { id: 'ac-pred-1', status: 'processing' } }, 429, {
            'Retry-After': '45',
          }),
      }).poll({ ...acCtx, upstreamId: 'ac-pred-1' }),
    ).rejects.toMatchObject({
      name: 'ProviderPollHttpError',
      httpStatus: 429,
      retryAfterMs: 45_000,
    });

    const falCtx = routeContext('fal', 'google/nano-banana-3', {
      operation: 'text-to-image',
      input: { resolution: '1K', aspectRatio: '1:1' },
    });
    await expect(
      createFalAdapter({
        env: { FAL_KEY: 'fixture' },
        fetch: async (url) =>
          String(url).includes('/status')
            ? jsonResponse({ status: 'COMPLETED', response_url: 'https://queue.fal.run/res/ra' })
            : jsonResponse({ detail: 'Rate limited' }, 429, { 'Retry-After': '30' }),
      }).poll({ ...falCtx, upstreamId: 'fal-ra' }),
    ).rejects.toMatchObject({
      name: 'ProviderPollHttpError',
      httpStatus: 429,
      retryAfterMs: 30_000,
    });
  });

  it('bounds deferred billing_poll_pending on failed jobs with persistent retryAfterMs and thrown pollBilling errors across both fee and non-fee modes while strictly keeping settled_micros null and reservation intact', async () => {
    for (const withFee of [false, true]) {
      const pg = new PGlite();
      const pool = createSerializedPglitePool(pg);
      const storage = privateStorageFixture();

      let billingBehavior: 'retry' | 'throw' = 'retry';
      const adapter: ProviderAdapter = {
        id: 'replicate',
        isConfigured: (route) => route.adapter === 'replicate',
        submit: async () => ({ upstreamId: `up-${randomUUID().slice(0, 8)}` }),
        poll: async () => ({
          status: 'failed',
          failureCategory: 'technical',
          structuredError: {
            code: 'provider_failed',
            category: 'technical',
            message: 'Provider failed.',
            retryable: true,
            recovery: 'retry',
            providerCode: 'internal_error',
          },
          error: 'Provider failed.',
          billedCostMicros: null,
          retryAfterMs: 30_000,
        }),
        pollBilling: async () => {
          if (billingBehavior === 'throw') {
            throw new ProviderPollHttpError('Replicate', 503, { detail: 'Billing API down' });
          }
          return {
            billedCostMicros: null,
            retryAfterMs: 30_000,
          };
        },
      };

      const engine = createEngine({
        databaseUrl: 'postgres://pglite/test',
        pool,
        vaultKey: '44'.repeat(32),
        storage,
        adapters: [adapter],
        pollIntervalMs: 0,
        deferredBillingFallbackMs: 60_000,
        ...(withFee
          ? {
              commercialHooks: createSimpleFeeCommercialHooks(),
              migrationProvider: async () => [
                ...(await loadCoreMigrations()),
                {
                  name: '999-test-fee-columns.sql',
                  sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
                },
              ],
            }
          : {}),
      });

      try {
        await engine.initialize();
        const ws = `ws-cap-${withFee ? 'fee' : 'plain'}-${randomUUID().slice(0, 8)}`;
        await engine.ensureWorkspace(ws, 10_000_000);
        const input: GenerateInput = {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Cap test', resolution: '2K', quality: 'medium' },
        };

        // Case A: pollBilling keeps returning { billedCostMicros: null, retryAfterMs: 30_000 }
        const jobA = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `cap-a-${randomUUID()}`,
          input,
        });
        await engine.workOnce(); // submit -> running
        await engine.workOnce(); // poll -> failed + billing_poll_pending = true

        // Before deferredBillingFallbackMs -> stays billing_poll_pending: true, settled_micros: null
        await pool.query(
          "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
          [jobA.id],
        );
        await engine.workOnce();
        const beforeCap = (
          await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
            'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
            [jobA.id],
          )
        ).rows[0]!;
        expect(beforeCap.billing_poll_pending).toBe(true);
        expect(beforeCap.settled_micros).toBeNull();

        // After deferredBillingFallbackMs -> clears billing_poll_pending: false, keeps settled_micros: null & reservedMicros > 0
        await pool.query(
          "UPDATE mr_jobs SET completed_at = now() - interval '2 minutes', next_poll_at = now() - interval '1 second' WHERE id=$1",
          [jobA.id],
        );
        await engine.workOnce();
        const afterCap = (
          await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
            'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
            [jobA.id],
          )
        ).rows[0]!;
        expect(afterCap.billing_poll_pending).toBe(false);
        expect(afterCap.settled_micros).toBeNull();
        expect((await engine.getBalance(ws)).reservedMicros).toBeGreaterThan(0);

        // Case B: pollBilling throws transiently past deferredBillingFallbackMs -> clears billing_poll_pending without overwriting execution_error
        billingBehavior = 'throw';
        const jobB = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `cap-b-${randomUUID()}`,
          input,
        });
        await engine.workOnce(); // submit
        await engine.workOnce(); // poll -> failed + billing_poll_pending = true
        await pool.query(
          "UPDATE mr_jobs SET completed_at = now() - interval '2 minutes', next_poll_at = now() - interval '1 second' WHERE id=$1",
          [jobB.id],
        );
        await engine.workOnce(); // pollBilling throws past cap
        const afterThrowCap = (
          await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
            'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
            [jobB.id],
          )
        ).rows[0]!;
        expect(afterThrowCap.billing_poll_pending).toBe(false);
        expect(afterThrowCap.settled_micros).toBeNull();
        expect((await engine.getJob(ws, jobB.id)).structuredError?.code).toBe('provider_failed');
      } finally {
        await engine.close();
        await pg.close();
      }
    }
  }, 30_000);

  it('retains billing_poll_pending on succeeded fee jobs when initial costEvidence is rejected and fences stale aged 410 poll errors on reclaimed leases', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let pollBillingCalls = 0;
    let triggerReclaimInPoll = false;
    let reclaimPollFired = false;
    let activeJobIdForReclaim = '';
    const adapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => ({ upstreamId: `up-${randomUUID().slice(0, 8)}` }),
      poll: async (ctx) => {
        if (triggerReclaimInPoll && ctx.jobId === activeJobIdForReclaim) {
          reclaimPollFired = true;
          // Simulate Worker B reclaiming the expired lease while Worker A's poll is in flight
          await pool.query(
            "UPDATE mr_jobs SET lease_until = now() + interval '5 minutes' WHERE id = $1",
            [activeJobIdForReclaim],
          );
          throw new ProviderPollHttpError('Replicate', 410, { detail: 'Gone' });
        }
        return {
          status: 'succeeded',
          billedCostMicros: null,
          retryAfterMs: 30_000,
          outputs: [
            {
              url: 'https://replicate.example.com/fee-out.png',
              mediaType: 'image/png',
              fidelity: 'unverified',
            },
          ],
        };
      },
      pollBilling: async (ctx) => {
        pollBillingCalls++;
        const scope = ctx.costEvidenceScope!;
        if (pollBillingCalls === 1) {
          // First poll returns numeric cost + evidence rejected by feePolicy (no retryAfterMs)
          return {
            billedCostMicros: 47_000,
            costEvidence: {
              workspaceId: scope.workspaceId,
              jobId: scope.jobId,
              routeId: scope.routeId,
              credentialIdentity: scope.credentialIdentity,
              evidence: {
                basis: 'provider-billed-usd',
                attemptId: scope.attemptId,
                providerId: scope.providerId,
                deploymentId: scope.deploymentId,
                upstreamReference: scope.upstreamReference,
                currency: 'USD',
                amountMicros: 47_000,
                accepted: false,
              },
            },
          };
        }
        // Second poll supplies acceptable evidence
        return {
          billedCostMicros: 47_000,
          costEvidence: {
            workspaceId: scope.workspaceId,
            jobId: scope.jobId,
            routeId: scope.routeId,
            credentialIdentity: scope.credentialIdentity,
            evidence: {
              basis: 'provider-billed-usd',
              attemptId: scope.attemptId,
              providerId: scope.providerId,
              deploymentId: scope.deploymentId,
              upstreamReference: scope.upstreamReference,
              currency: 'USD',
              amountMicros: 47_000,
              accepted: true,
            },
          },
        };
      },
    };

    const baseFeeHooks = createSimpleFeeCommercialHooks();
    const hooks: EngineCommercialHooks = {
      ...baseFeeHooks,
      feePolicy: {
        id: 'test-fee-policy',
        version: 1,
        settleVerifiedCost: (_snapshot, { evidence }) => {
          if (evidence.accepted !== true) return { status: 'pending' };
          return {
            status: 'settled',
            statement: {
              providerCostMicros: 47_000,
              customerProviderDebitMicros: 47_000,
              nominalFeeMicros: 2_350,
              collectedFeeMicros: 2_350,
              waivedFeeMicros: 0,
              operatorOverrunMicros: 0,
              customerTotalMicros: 49_350,
              evidence,
            },
          };
        },
      },
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      vaultKey: '55'.repeat(32),
      storage,
      adapters: [adapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
      commercialHooks: hooks,
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
    });

    try {
      await engine.initialize();
      const ws = `ws-cr-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 10_000_000);
      const input: GenerateInput = {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routeId: 'replicate-undisclosed/openai-gpt-image-2',
        input: { prompt: 'Fee recovery & lease fence', resolution: '2K', quality: 'medium' },
      };

      // 1. Succeeded fee job keeps billing_poll_pending=true when initial costEvidence is rejected
      const feeJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: `fee-ev-${randomUUID()}`,
        input,
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> succeeded + billing_poll_pending=true
      await pool.query(
        "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
        [feeJob.id],
      );
      await engine.workOnce(); // pollBilling #1 (rejected evidence, no retryAfterMs)
      const afterRejectedEv = (
        await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
          'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
          [feeJob.id],
        )
      ).rows[0]!;
      expect(afterRejectedEv.billing_poll_pending).toBe(true);
      expect(afterRejectedEv.settled_micros).toBeNull();

      await pool.query(
        "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
        [feeJob.id],
      );
      await engine.workOnce(); // pollBilling #2 (accepted evidence) -> settles!
      const afterAcceptedEv = (
        await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
          'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
          [feeJob.id],
        )
      ).rows[0]!;
      expect(afterAcceptedEv.billing_poll_pending).toBe(false);
      expect(Number(afterAcceptedEv.settled_micros)).toBe(49_350);

      // 2. Stale 410 poll after another worker reclaimed the lease MUST NOT mark job submission-unknown
      triggerReclaimInPoll = true;
      const leaseJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: `lease-410-${randomUUID()}`,
        input,
      });
      activeJobIdForReclaim = leaseJob.id;
      for (let tick = 0; tick < 6 && !reclaimPollFired; tick++) {
        await engine.workOnce();
      }
      expect(reclaimPollFired).toBe(true);
      const afterStale410 = (
        await pool.query<{ status: string; lease_until: Date | null }>(
          'SELECT status, lease_until FROM mr_jobs WHERE id=$1',
          [leaseJob.id],
        )
      ).rows[0]!;
      expect(afterStale410.status).toBe('running');
      expect(afterStale410.lease_until).not.toBeNull();
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});

describe('Seedance 2.x input image aspect-ratio validation and failure classification', () => {
  function buildMinimalPng(width: number, height: number): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 4, 'ascii');
      data.copy(out, 8);
      return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  it('classifies input-image aspect-ratio rejections as media_dimensions_out_of_range rather than unsupported_aspect_ratio', async () => {
    const inputImageCases = [
      {
        name: 'Pika/Seedance wrapped download + expected aspect ratio range',
        body: {
          error: {
            code: 'InvalidParameter',
            message: `Error while downloading image, error: expected the aspect ratio to be between 0.40 and 2.50, but received image with aspect ratio: 3.00 instead. ${SECRET_SENTINEL}`,
          },
        },
        expectedField: undefined,
      },
      {
        name: 'BytePlus image aspect ratio range phrasing',
        body: {
          error: {
            code: 'InvalidParameter',
            message: `The reference image aspect ratio must be between 0.4 and 2.5. ${SECRET_SENTINEL}`,
          },
        },
        expectedField: undefined,
      },
      {
        name: 'BytePlus indexed content.image_url param classifies as media_dimensions_out_of_range without guessing firstFrame',
        body: {
          error: {
            code: 'InvalidParameter',
            param: 'content[1].image_url',
            message: `unsupported aspect ratio ${SECRET_SENTINEL}`,
          },
        },
        expectedField: undefined,
      },
      {
        name: 'Provider sending param=ratio on input-image aspect-ratio rejection strips input.aspectRatio',
        body: {
          error: {
            code: 'InvalidParameter',
            param: 'ratio',
            message: `Input image aspect ratio must be in [0.4, 2.5]. ${SECRET_SENTINEL}`,
          },
        },
        expectedField: undefined,
      },
      {
        name: 'BytePlus bare image aspect ratio range phrasing',
        body: {
          error: {
            code: 'InvalidParameter',
            message: `The image aspect ratio must be between 0.4 and 2.5. ${SECRET_SENTINEL}`,
          },
        },
        expectedField: undefined,
      },
      {
        name: 'Media param with range-only aspect ratio message',
        body: {
          error: {
            code: 'InvalidParameter',
            param: 'image_urls[0]',
            message: `expected the aspect ratio to be between 0.40 and 2.50 ${SECRET_SENTINEL}`,
          },
        },
        expectedField: 'input.references',
      },
      {
        name: 'Image short side out of range',
        body: {
          error: {
            code: 'InvalidParameter',
            param: 'image_urls[0]',
            message: `Image short side must be between 300 and 6000. ${SECRET_SENTINEL}`,
          },
        },
        expectedField: 'input.references',
      },
    ] as const;

    for (const tc of inputImageCases) {
      const classified = classifyProviderErrorBody(tc.body, {
        httpStatus: 400,
        provider: 'byteplus',
      });
      expect(classified.failureCategory, tc.name).toBe('invalid');
      expect(classified.providerCode, tc.name).toBe('media_dimensions_out_of_range');
      expect(classified.field, tc.name).toBe(tc.expectedField);
      expect(classified.structuredError.field, tc.name).not.toBe('input.aspectRatio');
      expect(classified.error, tc.name).toContain('input.aspectRatio');
      assertNoLeak(classified);
    }

    // Pika poll failure with the exact Seedance 2.5 Flash wrapped error body
    const pikaCtx = {
      ...routeContext('pika', 'bytedance/seedance-2.5-flash/reference-to-video', {
        operation: 'reference-to-video',
        input: {
          resolution: '480p',
          duration: 30,
          aspectRatio: '16:9',
          references: [{ type: 'image', asset: { url: 'https://assets.example.com/banner.png' } }],
        },
      }),
      upstreamId: 'media_seedance_bad_img',
    };
    const pikaPoll = await createPikaAdapter({
      env: { PIKA_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse({
          id: 'media_seedance_bad_img',
          status: 'failed',
          error: `Error while downloading image, error: expected the aspect ratio to be between 0.40 and 2.50, but received image with aspect ratio: 3.00 instead. ${SECRET_SENTINEL}`,
          billing: { state: 'released', charge_micro_usd: 0 },
        }),
    }).poll(pikaCtx);
    expect(pikaPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_invalid_input',
        providerCode: 'media_dimensions_out_of_range',
      },
    });
    expect(pikaPoll.structuredError?.field).not.toBe('input.aspectRatio');
    assertNoLeak(pikaPoll);

    // BytePlus HTTP 400 submit rejection with image aspect-ratio range error
    const bpCtx = routeContext('byteplus', 'dreamina-seedance-2-5-flash-261115', {
      operation: 'reference-to-video',
      input: {
        resolution: '480p',
        duration: 30,
        aspectRatio: 'auto',
        references: [{ type: 'image', asset: { url: 'https://assets.example.com/banner.png' } }],
      },
    });
    const bpErr = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () =>
        jsonResponse(
          {
            error: {
              code: 'InvalidParameter',
              message: `expected the aspect ratio to be between 0.40 and 2.50, but received image with aspect ratio: 3.00 instead. ${SECRET_SENTINEL}`,
            },
          },
          400,
        ),
    })
      .submit(bpCtx)
      .catch((e) => e);
    expect(bpErr).toBeInstanceOf(SubmissionRejected);
    expect(bpErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'media_dimensions_out_of_range',
      verifiedZeroBill: true,
    });
    expect(bpErr.field).toBeUndefined();
    assertNoLeak(bpErr);

    // Control cases: genuine output aspect_ratio and genuine download failure keep their exact classifications.
    const outputAspect = classifyProviderErrorBody(
      {
        error: {
          code: 'InvalidParameter',
          param: 'ratio',
          message: 'Unsupported aspect_ratio value 5:4',
        },
      },
      { httpStatus: 400, provider: 'byteplus' },
    );
    expect(outputAspect).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });

    const outputVideoAspect = classifyProviderErrorBody(
      { error: { code: 'InvalidParameter', message: 'Unsupported video aspect ratio 5:4' } },
      { httpStatus: 400 },
    );
    expect(outputVideoAspect).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });

    for (const message of [
      'Output aspect ratio must be between 0.5 and 2.',
      'Output image aspect ratio must be between 0.5 and 2.',
      'Output image with aspect ratio 5:4 is unsupported.',
      'Aspect ratio must be between 0.5 and 2.',
    ]) {
      const outputRangeAspect = classifyProviderErrorBody(
        { error: { code: 'InvalidParameter', param: 'aspect_ratio', message } },
        { httpStatus: 400 },
      );
      expect(outputRangeAspect, message).toMatchObject({
        failureCategory: 'invalid',
        providerCode: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
      });
    }

    const outputSizeErr = classifyProviderErrorBody(
      {
        error: {
          code: 'InvalidParameter',
          param: 'size',
          message: 'Image dimensions out of range',
        },
      },
      { httpStatus: 400 },
    );
    expect(outputSizeErr).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'media_dimensions_out_of_range',
      field: 'input.size',
    });
    expect(outputSizeErr.error).toContain('input.size');
    expect(outputSizeErr.error).not.toContain('input media');

    const downloadFailure = classifyProviderErrorBody(
      {
        error: {
          code: 'InvalidParameter',
          message: 'Failed to download image from upstream URL (404)',
        },
      },
      { httpStatus: 400, provider: 'byteplus' },
    );
    expect(downloadFailure).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'media_download_failed',
    });

    const preflightImageRatio = preflightRejected(
      'Input reference image aspect ratio must be between 0.40 and 2.50.',
    );
    expect(preflightImageRatio).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'media_dimensions_out_of_range',
      field: 'input.references',
    });

    expect(preflightRejected('Unsupported Black Forest Labs image aspect ratio.')).toMatchObject({
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });
    expect(preflightRejected('Unsupported xAI video aspect ratio.')).toMatchObject({
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });
    expect(
      preflightRejected('Unsupported Black Forest Labs custom image dimensions.'),
    ).toMatchObject({
      providerCode: 'media_dimensions_out_of_range',
      field: 'input.size',
    });
    expect(
      preflightRejected(
        'MiniMax H3 Image requires an explicit X:Y aspect ratio when prompt enhancement is disabled without custom pixel dimensions.',
      ),
    ).toMatchObject({
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });
    expect(preflightRejected('Source aspect ratio requires input media.')).toMatchObject({
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });
    expect(
      preflightRejected(
        'xAI image-to-video inherits the reference aspect ratio; omit aspectRatio rather than silently ignoring it.',
      ),
    ).toMatchObject({
      providerCode: 'unsupported_aspect_ratio',
      field: 'input.aspectRatio',
    });
  });

  it('rejects out-of-range Seedance 2.x input image aspect ratios at admission with zero hold and documents limits in notices', async () => {
    const def = getGenerationDefinition('bytedance/seedance-2.5-flash', 'reference-to-video');
    expect(def?.notices.join(' ')).toMatch(/0\.4.*2\.5/);

    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    let submitCalls = 0;
    const bpAdapter = createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'fixture' },
      fetch: async () => {
        submitCalls += 1;
        return jsonResponse({ id: `cgt-${submitCalls}` });
      },
    });
    const engine = createEngine({
      pool,
      storage: privateStorageFixture(),
      adapters: [bpAdapter],
      catalog,
      pollIntervalMs: 0,
    });
    try {
      await engine.initialize();
      const ws = `ws_seedance_img_ratio_${randomUUID()}`;
      await engine.ensureWorkspace(ws, 20_000_000);

      const upload = (w: number, h: number) =>
        engine.ownedAssets!.uploadDirect(ws, buildMinimalPng(w, h), { mediaType: 'image/png' });

      const wideBanner = await upload(1280, 427); // 2.998:1 (> 2.50) — exact production failure
      const tallStrip = await upload(427, 1280); // 0.334:1 (< 0.40)
      const justBelowMin = await upload(399, 1000); // 0.399:1 (< 0.40)
      const justAboveMax = await upload(2501, 1000); // 2.501:1 (> 2.50)
      const exactMin = await upload(400, 1000); // 0.400:1 (valid)
      const exactMax = await upload(2500, 1000); // 2.500:1 (valid)
      const standard16x9 = await upload(1280, 720); // 1.778:1 (valid — exact production success)

      // 1. 1280x427 reference-to-video rejected before reserving balance or calling BytePlus
      const wideErr = await engine
        .submit({
          workspaceId: ws,
          idempotencyKey: `wide-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5-flash',
            operation: 'reference-to-video',
            billing: 'managed',
            input: {
              prompt: 'Animate scene from reference banner',
              resolution: '480p',
              duration: 5,
              aspectRatio: '16:9',
              references: [{ type: 'image', asset: { assetKey: wideBanner.assetKey } }],
            },
          },
        })
        .catch((e) => e);
      expect(wideErr).toMatchObject({
        code: 'input_image_aspect_ratio_out_of_range',
        statusCode: 422,
      });
      expect(wideErr.message).toContain('input.references[0].asset');
      expect(wideErr.message).toContain('1280x427');
      expect(wideErr.message).toContain('3.00:1');
      expect(wideErr.message).toContain('0.40–2.50');
      expect(wideErr.message).toContain('not input.aspectRatio');

      // 2. 427x1280 image-to-video firstFrame rejected at admission
      const tallErr = await engine
        .submit({
          workspaceId: ws,
          idempotencyKey: `tall-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5-flash',
            operation: 'image-to-video',
            billing: 'managed',
            input: {
              prompt: 'Animate tall portrait frame',
              resolution: '480p',
              duration: 5,
              aspectRatio: 'source',
              firstFrame: { assetKey: tallStrip.assetKey },
            },
          },
        })
        .catch((e) => e);
      expect(tallErr).toMatchObject({
        code: 'input_image_aspect_ratio_out_of_range',
        statusCode: 422,
      });
      expect(tallErr.message).toContain('input.firstFrame');
      expect(tallErr.message).toContain('427x1280');

      // 3. Tight boundary precision (0.399 and 2.501 rejected without misleading 2-decimal rounding)
      const belowErr = await engine
        .submit({
          workspaceId: ws,
          idempotencyKey: `below-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5-flash',
            operation: 'reference-to-video',
            billing: 'managed',
            input: {
              prompt: 'Tight lower bound check',
              resolution: '480p',
              duration: 5,
              aspectRatio: 'auto',
              references: [{ type: 'image', asset: { assetKey: justBelowMin.assetKey } }],
            },
          },
        })
        .catch((e) => e);
      expect(belowErr).toMatchObject({
        code: 'input_image_aspect_ratio_out_of_range',
        statusCode: 422,
      });
      expect(belowErr.message).toContain('0.399:1');

      const aboveErr = await engine
        .submit({
          workspaceId: ws,
          idempotencyKey: `above-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5-flash',
            operation: 'reference-to-video',
            billing: 'managed',
            input: {
              prompt: 'Tight upper bound check',
              resolution: '480p',
              duration: 5,
              aspectRatio: 'auto',
              references: [{ type: 'image', asset: { assetKey: justAboveMax.assetKey } }],
            },
          },
        })
        .catch((e) => e);
      expect(aboveErr).toMatchObject({
        code: 'input_image_aspect_ratio_out_of_range',
        statusCode: 422,
      });
      expect(aboveErr.message).toContain('2.501:1');

      // Confirm zero balance hold and zero jobs created across all 4 rejected submissions
      const balAfterRejects = await engine.getBalance(ws);
      expect(balAfterRejects.reservedMicros).toBe(0);
      expect(balAfterRejects.availableMicros).toBe(20_000_000);
      expect(submitCalls).toBe(0);

      // 4. Exact boundaries (0.40, 2.50) and 1280x720 (16:9) are admitted cleanly
      for (const [label, uploaded] of [
        ['min-bound', exactMin],
        ['max-bound', exactMax],
        ['16x9', standard16x9],
      ] as const) {
        const job = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `${label}-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5-flash',
            operation: 'reference-to-video',
            billing: 'managed',
            input: {
              prompt: `Valid image ${label}`,
              resolution: '480p',
              duration: 5,
              aspectRatio: '16:9',
              references: [{ type: 'image', asset: { assetKey: uploaded.assetKey } }],
            },
          },
        });
        expect(job.status, label).toBe('queued');
      }
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});
