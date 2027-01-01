import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  createEngine,
  createFalAdapter,
  normalizeJobError,
  projectJobError,
  projectJobStatus,
  providerFailureError,
  type ProviderAdapter,
} from '@media-router/engine';
import { projectCustomerJob } from '../packages/engine/src/delivery-projection.js';
import { classifyProviderErrorBody } from '../packages/engine/src/failure-classification.js';
import {
  buildAlternativeRouteDraft,
  buildJobErrorSummary,
} from '../apps/web/app/job-error-summary.js';
import { privateStorageFixture } from './helpers/private-storage.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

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

describe('standardized OpenGen error taxonomy', () => {
  it('separates managed route_unavailable from BYOK credential and quota errors without echoing raw provider details', () => {
    const managedAuth = providerFailureError(
      'technical',
      'authentication_error',
      undefined,
      undefined,
      {
        billing: 'managed',
      },
    );
    expect(managedAuth).toMatchObject({
      code: 'provider_failed',
      category: 'technical',
      reason: 'route_unavailable',
      providerCode: 'authentication_error',
    });
    expect(managedAuth.message).toBe('This route is temporarily unavailable on OpenGen.');
    expect(managedAuth.message).not.toMatch(/authentication|api key|credential|quota/i);

    const managedQuota = providerFailureError(
      'technical',
      'insufficient_quota',
      undefined,
      undefined,
      {
        billing: 'managed',
      },
    );
    expect(managedQuota).toMatchObject({
      code: 'provider_failed',
      reason: 'route_unavailable',
      providerCode: 'insufficient_quota',
    });
    expect(managedQuota.message).toBe('This route is temporarily unavailable on OpenGen.');

    const byokAuth = providerFailureError(
      'technical',
      'authentication_error',
      undefined,
      undefined,
      {
        billing: 'byok',
      },
    );
    expect(byokAuth).toMatchObject({
      code: 'provider_failed',
      reason: 'byok_credentials_invalid',
      providerCode: 'authentication_error',
    });
    expect(byokAuth.message).toMatch(/API key.*Connections/i);

    const byokQuota = providerFailureError(
      'technical',
      'insufficient_quota',
      undefined,
      undefined,
      {
        billing: 'byok',
      },
    );
    expect(byokQuota).toMatchObject({
      code: 'provider_failed',
      reason: 'byok_quota_exceeded',
      providerCode: 'insufficient_quota',
    });
    expect(byokQuota.message).toMatch(/provider account.*quota/i);

    // Untrusted reason or billingStatus in stored JSON is ignored and recomputed strictly.
    const forged = normalizeJobError({
      code: 'provider_failed',
      providerCode: 'internal_error',
      reason: 'byok_credentials_invalid',
      billingStatus: 'not_charged',
      message: 'sk-live-secret-leak',
    });
    expect(forged).toMatchObject({
      code: 'provider_failed',
      reason: 'execution_failed',
      providerCode: 'internal_error',
    });
    expect(forged?.billingStatus).toBeUndefined();
    expect(JSON.stringify(forged)).not.toContain('sk-live-secret');
  });

  it('derives verified billingStatus truthfully and upgrades legacy settled $0 provider_outcome_unknown rows', () => {
    const legacyCancelled = projectJobError(
      { code: 'provider_outcome_unknown', message: 'The provider outcome is unresolved.' },
      { billing: 'managed', reservedMicros: 50_400, settledMicros: 0, status: 'cancelled' },
    );
    expect(legacyCancelled).toMatchObject({
      code: 'job_cancelled',
      reason: 'cancelled',
      billingStatus: 'not_charged',
      recovery: 'none',
    });
    expect(legacyCancelled?.message).not.toMatch(/reconciliation/i);

    const legacyInterrupted = projectJobError(
      { code: 'provider_outcome_unknown', message: 'The provider outcome is unresolved.' },
      { billing: 'managed', reservedMicros: 618_932, settledMicros: 0, status: 'failed' },
    );
    expect(legacyInterrupted).toMatchObject({
      code: 'job_interrupted',
      reason: 'interrupted',
      billingStatus: 'not_charged',
      recovery: 'none',
    });

    const activeHold = projectJobError(
      { code: 'provider_outcome_unknown' },
      { billing: 'managed', reservedMicros: 618_932, settledMicros: null, status: 'failed' },
    );
    expect(activeHold).toMatchObject({
      code: 'provider_outcome_unknown',
      reason: 'outcome_pending',
      billingStatus: 'hold_pending',
      recovery: 'operator',
    });

    // BYOK jobs with settledMicros === 0 must NOT upgrade provider_outcome_unknown on read
    // because OpenGen $0 settlement does not prove upstream outcome on the customer's provider key.
    const byokUnresolvedCancel = projectJobError(
      { code: 'provider_outcome_unknown' },
      { billing: 'byok', reservedMicros: 0, settledMicros: 0, status: 'cancelled' },
    );
    expect(byokUnresolvedCancel).toMatchObject({
      code: 'provider_outcome_unknown',
      reason: 'outcome_pending',
      billingStatus: 'byok_provider_billed',
      recovery: 'operator',
    });

    const chargedDelivery = projectJobError(
      { code: 'delivery_failed' },
      { billing: 'managed', reservedMicros: 225_000, settledMicros: 225_000, status: 'succeeded' },
    );
    expect(chargedDelivery).toMatchObject({
      code: 'delivery_failed',
      reason: 'delivery_failed',
      billingStatus: 'charged',
    });

    // Compact status projection matches without reading input column.
    const compactStatus = projectJobStatus({
      id: randomUUID(),
      status: 'failed',
      delivery_status: 'failed',
      route_id: 'google-undisclosed/google-nano-banana-3',
      deployment_id: 'google-undisclosed',
      created_at: '2026-12-29T10:35:45.000Z',
      updated_at: '2026-12-29T10:35:47.000Z',
      reserved_micros: '121992',
      settled_micros: '0',
      execution_error: {
        code: 'provider_failed',
        providerCode: 'authentication_error',
      },
    });
    expect(compactStatus.structuredError).toMatchObject({
      code: 'provider_failed',
      reason: 'route_unavailable',
      billingStatus: 'not_charged',
    });
    expect(compactStatus.structuredError?.message).toBe(
      'This route is temporarily unavailable on OpenGen.',
    );
  });

  it('classifies 3D mesh and rigging rejections onto input.sourceMesh + mesh_invalid', async () => {
    const direct = classifyProviderErrorBody(
      {
        detail: [
          {
            loc: ['body', 'model_url'],
            msg: 'Failed to rig non-humanoid 3D mesh geometry.',
            type: 'value_error',
          },
        ],
      },
      { httpStatus: 422 },
    );
    expect(direct).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'mesh_invalid',
      field: 'input.sourceMesh',
      structuredError: {
        code: 'provider_invalid_input',
        reason: 'mesh_invalid',
        field: 'input.sourceMesh',
      },
    });

    // Passing defaultField must NOT misclassify empty/unrecognized errors as invalid.
    const emptyFailure = classifyProviderErrorBody({}, { defaultField: 'input.sourceMesh' });
    expect(emptyFailure.failureCategory).toBe('unknown');

    // Generic model-selection errors on non-3D requests must NOT map to mesh_invalid / input.sourceMesh.
    const genericInvalidModel = classifyProviderErrorBody(
      { error: { message: 'Invalid model', type: 'invalid_request_error' } },
      { httpStatus: 400 },
    );
    expect(genericInvalidModel).toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'invalid_request',
      structuredError: {
        code: 'provider_invalid_input',
        reason: 'invalid_input',
      },
    });
    expect(genericInvalidModel.field).toBeUndefined();

    // Bare .glb / .gltf mention inside an execution failure must remain internal_error (not mesh_invalid).
    const glbExecutionFailure = classifyProviderErrorBody({
      error: 'Generation failed while processing model.glb',
    });
    expect(glbExecutionFailure).toMatchObject({
      failureCategory: 'technical',
      providerCode: 'internal_error',
      structuredError: {
        code: 'provider_failed',
        reason: 'execution_failed',
      },
    });
    expect(glbExecutionFailure.field).toBeUndefined();

    // fal 3d-rig poll rejection with opaque 422 body still resolves to mesh_invalid + input.sourceMesh.
    const rigRoute = catalog.routes.find((r) => r.id === 'fal-undisclosed/meshy-meshy-rigging')!;
    const rigDeployment = catalog.deployments.find((d) => d.id === rigRoute.deploymentId)!;
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-fixture-key' },
      fetch: async (url) => {
        if (String(url).endsWith('/status')) {
          return Response.json({ status: 'COMPLETED' });
        }
        return new Response(
          JSON.stringify({ detail: [{ type: 'invalid_request', msg: 'Unprocessable mesh' }] }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const polled = await fal.poll({
      jobId: randomUUID(),
      workspaceId: 'ws-rig',
      attempt: 1,
      route: rigRoute,
      deployment: rigDeployment,
      input: {
        modelId: rigRoute.modelId,
        operation: '3d-rig',
        input: { sourceMesh: { url: 'https://assets.example.com/mesh.glb' } },
      },
      upstreamId: 'fal-rig-1',
    });
    expect(polled).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      structuredError: {
        code: 'provider_invalid_input',
        reason: 'mesh_invalid',
        field: 'input.sourceMesh',
        providerCode: 'mesh_invalid',
      },
    });
  });

  it('resolves reconciled interrupted/cancelled jobs cleanly, preserves errors on settle, and attaches alternativeRoute on $0 poll internal_error', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let replicateMode:
      | 'unknown_submit'
      | 'poll_internal_zero'
      | 'poll_cancel_unbilled'
      | 'poll_user_cancel_structured_zero' = 'unknown_submit';
    let userCancelPollStep = 0;
    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => {
        if (replicateMode === 'unknown_submit') {
          throw new Error('Synthetic transport interruption');
        }
        return { upstreamId: `rep-${replicateMode}` };
      },
      cancel: async () => ({ status: 'confirmed_cancelled', nonBillableConfirmed: true }),
      poll: async () => {
        if (replicateMode === 'poll_internal_zero') {
          const err = providerFailureError('technical', 'internal_error');
          return {
            status: 'failed',
            failureCategory: 'technical',
            structuredError: err,
            error: err.message,
            billedCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        if (replicateMode === 'poll_user_cancel_structured_zero') {
          userCancelPollStep += 1;
          if (userCancelPollStep === 1) return { status: 'running' };
          const cancelErr = providerFailureError('technical', 'cancelled');
          return {
            status: 'cancelled',
            structuredError: cancelErr,
            error: cancelErr.message,
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        return {
          status: 'cancelled',
          error: 'Replicate canceled without billing evidence.',
          billedCostMicros: null,
        };
      },
    };
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async () => ({ upstreamId: 'runway-alt-1' }),
      poll: async () => ({ status: 'running' }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '44'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-std-err-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 2_000_000);

      // 1. Interrupted submission-unknown -> reconcile(resolve, $0) => job_interrupted (NOT provider_outcome_unknown)
      const job1 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'std-err-interrupted-1',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Studio lamp.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce(); // enters submission-unknown
      const resolved = await engine.reconcile(ws, job1.id, {
        action: 'resolve',
        terminalStatus: 'failed',
        billedCostMicros: 0,
        reference: 'reconcile-interrupted-1',
        note: 'Interrupted during deploy rollout; zero upstream execution.',
        evidenceUrl: 'https://status.example.com/incident/1',
      });
      expect(resolved).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'job_interrupted',
          reason: 'interrupted',
          billingStatus: 'not_charged',
          recovery: 'none',
        },
      });
      expect(resolved.error).toBe(resolved.structuredError?.message);
      expect(resolved.error).not.toMatch(/reconciliation/i);

      // 2. Cancelled job with null billing -> provider_outcome_unknown while pending, then reconcile(settle, $0) => job_cancelled
      replicateMode = 'poll_cancel_unbilled';
      const job2 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'std-err-cancelled-2',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Ceramic vase.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> cancelled (unsettled)
      const pendingCancel = await engine.getJob(ws, job2.id);
      expect(pendingCancel.structuredError).toMatchObject({
        code: 'provider_outcome_unknown',
        reason: 'outcome_pending',
        billingStatus: 'hold_pending',
      });
      const settledCancel = await engine.reconcile(ws, job2.id, {
        action: 'settle',
        billedCostMicros: 12_500,
        reference: 'reconcile-cancel-2',
        note: 'Confirmed partial charge on cancelled prediction.',
        evidenceUrl: 'https://replicate.example.com/p/2',
      });
      expect(settledCancel).toMatchObject({
        status: 'cancelled',
        settledMicros: 12_500,
        structuredError: {
          code: 'job_cancelled',
          reason: 'cancelled',
          billingStatus: 'charged',
        },
      });
      const persistedCancelRow = (
        await pool.query<{ execution_error: { code?: string } }>(
          'SELECT execution_error FROM mr_jobs WHERE id=$1',
          [job2.id],
        )
      ).rows[0]!;
      expect(persistedCancelRow.execution_error?.code).toBe('job_cancelled');

      // 3. Poll internal_error settled at $0 attaches alternativeRoute hint for healthy backup route!
      replicateMode = 'poll_internal_zero';
      const job3 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'std-err-internal-alt-3',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Glass teapot.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll -> failed internal_error $0 + alternativeRoute
      const failedInternal = await engine.getJob(ws, job3.id);
      expect(failedInternal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: {
          code: 'provider_failed',
          reason: 'execution_failed',
          providerCode: 'internal_error',
          billingStatus: 'not_charged',
          alternativeRoute: {
            routeId: 'runway-undisclosed/openai-gpt-image-2',
          },
        },
      });

      // Customer delivery projection surfaces the safe standardized message instead of generic fallback.
      const projected = await projectCustomerJob(ws, failedInternal);
      expect(projected.error).toBe(failedInternal.structuredError?.message);
      expect(projected.structuredError?.billingStatus).toBe('not_charged');

      // Browser banner summary formats clean prose (without CLI idempotencyKey tail), billing badge, and route switch target.
      const summary = buildJobErrorSummary(projected, catalog);
      expect(summary).toMatchObject({
        headline: 'Model execution error',
        billingBadge: 'Not charged ($0.00)',
        alternativeRouteId: 'runway-undisclosed/openai-gpt-image-2',
      });
      expect(summary?.message).not.toMatch(/idempotencyKey/i);

      // Preserve micro-USD precision on tiny positive charges and clearly distinguish BYOK billing responsibility.
      const tinyChargeSummary = buildJobErrorSummary({
        ...projected,
        settledMicros: 20,
        structuredError: { ...projected.structuredError!, billingStatus: 'charged' },
      });
      expect(tinyChargeSummary?.billingBadge).toBe('Charged $0.00002');
      const byokSummary = buildJobErrorSummary({
        ...projected,
        input: { ...projected.input, billing: 'byok' },
        settledMicros: null,
        reservedMicros: 0,
        structuredError: { ...projected.structuredError!, billingStatus: 'byok_provider_billed' },
      });
      expect(byokSummary?.billingBadge).toBe('Provider account billing · OpenGen $0.00');

      // Switching from an unpinned OR pinned fallback-enabled job disables fallback and clears conflicting filters.
      const pinnedWithFallbackDraft = buildAlternativeRouteDraft(
        {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          routing: { fallback: true },
          input: { prompt: 'Glass teapot.', resolution: '2K', quality: 'medium' },
        },
        'runway-undisclosed/openai-gpt-image-2',
        catalog,
      );
      expect(pinnedWithFallbackDraft.routeId).toBe('runway-undisclosed/openai-gpt-image-2');
      expect(pinnedWithFallbackDraft.routing?.fallback).toBeFalsy();

      const switchedDraft = buildAlternativeRouteDraft(
        {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routing: {
            fallback: true,
            providerIds: ['replicate'],
            endpointRegions: ['us-east-1'],
            deploymentIds: ['replicate-undisclosed'],
            preference: 'cost',
          },
          input: { prompt: 'Glass teapot.', resolution: '2K', quality: 'medium' },
        },
        'runway-undisclosed/openai-gpt-image-2',
        catalog,
      );
      expect(switchedDraft.routeId).toBe('runway-undisclosed/openai-gpt-image-2');
      expect(switchedDraft.routing?.fallback).toBe(false);
      expect(switchedDraft.routing?.providerIds).toBeUndefined();
      expect(switchedDraft.routing?.endpointRegions).toBeUndefined();
      expect(switchedDraft.routing?.deploymentIds).toBeUndefined();
      expect(switchedDraft.routing?.preference).toBe('cost');

      // 4. User-requested cancellation whose adapter explicitly returns structuredError(provider_failed/cancelled)
      //    with confirmed $0 billing normalizes to job_cancelled (recovery: 'none'), not provider_failed.
      replicateMode = 'poll_user_cancel_structured_zero';
      userCancelPollStep = 0;
      const job4 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'std-err-user-cancel-structured-4',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Porcelain cup.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll 1 -> running
      await engine.cancel(ws, job4.id);
      await pool.query(
        "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
        [job4.id],
      );
      await engine.workOnce(); // cancel() + poll 2 -> structuredError(provider_failed/cancelled) + $0 => job_cancelled
      const cancelledStructured = await engine.getJob(ws, job4.id);
      expect(cancelledStructured).toMatchObject({
        status: 'cancelled',
        settledMicros: 0,
        cancellationState: 'confirmed',
        structuredError: {
          code: 'job_cancelled',
          reason: 'cancelled',
          recovery: 'none',
          billingStatus: 'not_charged',
        },
      });
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});
