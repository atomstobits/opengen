import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Engine, KeyScope, Principal } from '@media-router/engine';

export type ComparisonEngine = Pick<
  Engine,
  'submitComparison' | 'lookupComparison' | 'getComparison' | 'listComparisons'
>;

export const comparisonCreateRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(32_000),
    routeIds: z.tuple([z.string().min(1).max(200), z.string().min(1).max(200)]),
  })
  .strict();

export const comparisonLookupQuerySchema = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();

export function registerComparison(
  app: FastifyInstance,
  authenticate: (request: FastifyRequest, scope?: KeyScope) => Promise<Principal>,
  comparison: Partial<ComparisonEngine> | undefined,
  beforeRefusal?: (error: unknown, request: FastifyRequest, principal: Principal) => Promise<void>,
) {
  const requireComparison = () => {
    if (
      !comparison?.submitComparison ||
      !comparison.lookupComparison ||
      !comparison.getComparison ||
      !comparison.listComparisons
    )
      throw Object.assign(new Error('Private comparison is unavailable on this gateway.'), {
        code: 'comparison_unavailable',
        statusCode: 503,
      });
    return comparison as ComparisonEngine;
  };
  app.post('/v1/comparisons', async (request, reply) => {
    const principal = await authenticate(request, 'generate');
    const { prompt, routeIds } = comparisonCreateRequestSchema.parse(request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 1 || key.length > 200)
      throw Object.assign(new Error('An Idempotency-Key header of 1–200 characters is required.'), {
        statusCode: 400,
        code: 'idempotency_key_required',
      });
    const run = await requireComparison()
      .submitComparison(principal, { prompt, routeIds, idempotencyKey: key })
      .catch(async (error: unknown) => {
        await beforeRefusal?.(error, request, principal);
        throw error;
      });
    return reply.code(202).send(run);
  });
  app.get('/v1/comparisons', async (request) => {
    const principal = await authenticate(request);
    return { data: await requireComparison().listComparisons(principal.workspaceId) };
  });
  app.get('/v1/comparisons/lookup', async (request, reply) => {
    const principal = await authenticate(request);
    const { idempotencyKey } = comparisonLookupQuerySchema.parse(request.query);
    const run = await requireComparison().lookupComparison(principal.workspaceId, idempotencyKey);
    return (
      run ??
      reply.code(404).send({
        error: {
          code: 'comparison_not_found',
          message:
            'No comparison is visible for this workspace and key yet. Acceptance remains unknown; wait and repeat this read-only lookup or ask the operator to reconcile. Do not create a new comparison.',
        },
      })
    );
  });
  app.get<{ Params: { id: string } }>('/v1/comparisons/:id', async (request, reply) => {
    const principal = await authenticate(request);
    const run = await requireComparison().getComparison(principal.workspaceId, request.params.id);
    return (
      run ??
      reply.code(404).send({ error: { code: 'not_found', message: 'Comparison not found.' } })
    );
  });
}
