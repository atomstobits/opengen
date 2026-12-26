import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { projectCustomerLedgerEntry, type KeyScope, type Principal } from '@media-router/engine';
import type { EngineLike } from './app.js';

export const reconciliationSchema = z
  .object({
    action: z.enum(['resume', 'reject', 'settle', 'resolve', 'record-supplier-cost']),
    reference: z.string().min(1).max(200),
    note: z.string().min(20).max(1000),
    evidenceUrl: z.url().refine((value) => {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    }, 'Evidence must be an HTTPS URL without embedded credentials'),
    upstreamId: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[^\s\u0000-\u001f]+$/)
      .optional(),
    terminalStatus: z.enum(['failed', 'cancelled']).optional(),
    billedCostMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    supplierCostMicros: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .optional(),
    costBasis: z.literal('operator-audited').optional(),
  })
  .strict();
export const pendingReconciliationsQuerySchema = z
  .object({
    workspaceId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,80}$/)
      .optional(),
    kind: z.enum(['customer-hold', 'supplier-cost', 'all']).default('customer-hold'),
    minAgeMinutes: z.coerce.number().int().min(0).max(525_600).default(0),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();
export const workerDrainSchema = z
  .object({
    action: z.enum(['drain', 'resume']),
    ttlSeconds: z.number().int().min(1).max(300).optional(),
    reason: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((value) => value.action === 'drain' || value.ttlSeconds === undefined, {
    message: 'ttlSeconds is only valid when action is drain.',
  });
export const ledgerQuerySchema = z
  .object({
    after: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(100),
  })
  .strict();
const PENDING_RATE_LIMIT_WINDOW_MS = 60_000;
const PENDING_RATE_LIMIT_MAX = 60;

export async function registerOperator(
  app: FastifyInstance,
  options: {
    engine?: EngineLike;
    authenticate: (
      request: Pick<FastifyRequest, 'headers' | 'cookies'>,
      scope?: KeyScope,
    ) => Promise<Principal>;
  },
) {
  let pendingWindowStart = 0;
  let pendingWindowCount = 0;
  const checkPendingRateLimit = () => {
    const now = Date.now();
    if (now - pendingWindowStart >= PENDING_RATE_LIMIT_WINDOW_MS) {
      pendingWindowStart = now;
      pendingWindowCount = 0;
    }
    pendingWindowCount += 1;
    if (pendingWindowCount > PENDING_RATE_LIMIT_MAX)
      throw Object.assign(new Error('Pending reconciliation query rate limit exceeded.'), {
        code: 'rate_limited',
        statusCode: 429,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((PENDING_RATE_LIMIT_WINDOW_MS - (now - pendingWindowStart)) / 1000),
        ),
      });
  };
  const requireOperator = async (request: FastifyRequest, message: string): Promise<Principal> => {
    const principal = await options.authenticate(request, 'keys:write');
    if (!principal.bootstrap) throw Object.assign(new Error(message), { statusCode: 403 });
    return principal;
  };
  const engine = () => {
    if (!options.engine)
      throw Object.assign(new Error('Database is not configured.'), { statusCode: 503 });
    return options.engine;
  };
  app.post<{ Params: { workspaceId: string; id: string } }>(
    '/v1/workspaces/:workspaceId/generations/:id/reconcile',
    async (request) => {
      const principal = await options.authenticate(request, 'keys:write');
      if (!principal.bootstrap)
        throw Object.assign(
          new Error('Only the installation operator can reconcile provider acceptance or cost.'),
          { statusCode: 403 },
        );
      const input = reconciliationSchema.parse(request.body);
      const backend = engine();
      if (!backend.reconcile)
        throw Object.assign(new Error('Reconciliation is unavailable.'), { statusCode: 503 });
      return backend.reconcile(
        z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,80}$/)
          .parse(request.params.workspaceId),
        z.uuid().parse(request.params.id),
        input,
        ...(input.costBasis ? [{ operatorId: 'installation-operator' }] : []),
      );
    },
  );
  app.get<{ Params: { workspaceId: string; id: string } }>(
    '/v1/workspaces/:workspaceId/generations/:id/reconciliations',
    async (request) => {
      const principal = await options.authenticate(request, 'keys:write');
      if (!principal.bootstrap)
        throw Object.assign(
          new Error('Only the installation operator can inspect reconciliation evidence.'),
          { statusCode: 403 },
        );
      return {
        data:
          (await engine().reconciliations?.(
            z
              .string()
              .regex(/^[a-zA-Z0-9_-]{1,80}$/)
              .parse(request.params.workspaceId),
            z.uuid().parse(request.params.id),
          )) ?? [],
      };
    },
  );
  app.get('/v1/operator/reconciliations/pending', async (request, reply) => {
    await requireOperator(
      request,
      'Only the installation operator can list pending reconciliation holds.',
    );
    checkPendingRateLimit();
    const query = pendingReconciliationsQuerySchema.parse(request.query);
    reply.header('Cache-Control', 'no-store');
    return {
      data: (await engine().pendingReconciliations?.(query)) ?? [],
    };
  });
  app.get('/v1/operator/worker/drain', async (request, reply) => {
    await requireOperator(
      request,
      'Only the installation operator can inspect worker drain state.',
    );
    const backend = engine();
    if (!backend.getWorkerDrainState)
      throw Object.assign(new Error('Worker drain inspection is unavailable.'), {
        statusCode: 503,
      });
    reply.header('Cache-Control', 'no-store');
    return backend.getWorkerDrainState();
  });
  app.post('/v1/operator/worker/drain', async (request, reply) => {
    await requireOperator(request, 'Only the installation operator can change worker drain state.');
    const input = workerDrainSchema.parse(request.body);
    const backend = engine();
    if (!backend.setWorkerDrain)
      throw Object.assign(new Error('Worker drain control is unavailable.'), { statusCode: 503 });
    reply.header('Cache-Control', 'no-store');
    return backend.setWorkerDrain(input);
  });
  app.get<{ Params: { workspaceId: string; id: string } }>(
    '/v1/workspaces/:workspaceId/generations/:id',
    async (request, reply) => {
      const principal = await options.authenticate(request, 'keys:write');
      if (!principal.bootstrap)
        throw Object.assign(
          new Error('Only the installation operator can inspect another workspace job.'),
          { statusCode: 403 },
        );
      const workspace = z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,80}$/)
        .parse(request.params.workspaceId);
      const backend = engine();
      const id = z.uuid().parse(request.params.id);
      const job = backend.inspectJob
        ? await backend.inspectJob(workspace, id)
        : await backend.getJob(workspace, id);
      return (
        job ??
        reply.code(404).send({ error: { code: 'not_found', message: 'Generation not found.' } })
      );
    },
  );
  app.get('/v1/ledger/export', async (request, reply) => {
    const principal = await options.authenticate(request);
    const schema = ledgerQuerySchema.extend({ format: z.enum(['json', 'csv']).default('csv') });
    const { format, ...query } = schema.parse(request.query);
    const rawRows = (await engine().ledger?.(principal.workspaceId, query)) as
      Record<string, unknown>[] | undefined;
    if (!rawRows) throw Object.assign(new Error('Ledger is unavailable.'), { statusCode: 503 });
    const rows = rawRows.map(projectCustomerLedgerEntry);
    if (rows.length === query.limit) reply.header('X-Next-Cursor', String(rows.at(-1)!.id));
    reply
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', `attachment; filename="opengen-ledger.${format}"`);
    if (format === 'json') return { data: rows };
    const columns = [
      'id',
      'job_id',
      'world_session_id',
      'kind',
      'amount_micros',
      'available_delta_micros',
      'reserved_delta_micros',
      'created_at',
      'details',
    ];
    const cell = (value: unknown) =>
      `"${(value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value ?? '')).replaceAll('"', '""')}"`;
    return reply
      .type('text/csv; charset=utf-8')
      .send(
        [
          columns.join(','),
          ...rows.map((row) => columns.map((column) => cell(row[column])).join(',')),
        ].join('\r\n'),
      );
  });
}
