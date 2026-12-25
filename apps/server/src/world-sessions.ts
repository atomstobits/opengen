import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  worldSessionCreateRequestSchema,
  worldSessionListQuerySchema,
  worldSessionSignalRequestSchema,
  type WorldSessionCreateRequest,
  type WorldSessionEndResponse,
  type WorldSessionHeartbeatResponse,
  type WorldSessionListPage,
  type WorldSessionListQuery,
  type WorldSessionSignalRequest,
  type WorldSessionSignalResponse,
  type WorldSessionView,
} from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import type {
  KeyScope,
  ManagedGoogleRelayClaim,
  Principal,
  PublicWebSocketConnector,
} from '@media-router/engine';
import { attachManagedWorldSessionRelay } from './world-session-relay.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORLD_SESSION_SIGNAL_BODY_LIMIT = 80_000;

export const worldSessionLookupQuerySchema = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();

export interface WorldSessionsEngine {
  createWorldSession(args: {
    workspaceId: string;
    idempotencyKey: string;
    input: WorldSessionCreateRequest;
    principal?: Principal;
  }): Promise<WorldSessionView>;
  signalWorldSession(
    workspaceId: string,
    id: string,
    signal: WorldSessionSignalRequest,
  ): Promise<WorldSessionSignalResponse>;
  heartbeatWorldSession(workspaceId: string, id: string): Promise<WorldSessionHeartbeatResponse>;
  endWorldSession(workspaceId: string, id: string): Promise<WorldSessionEndResponse>;
  getWorldSession(workspaceId: string, id: string): Promise<WorldSessionView | null>;
  lookupWorldSession(workspaceId: string, idempotencyKey: string): Promise<WorldSessionView | null>;
  listWorldSessions(
    workspaceId: string,
    query?: WorldSessionListQuery,
  ): Promise<WorldSessionListPage>;
  claimManagedGoogleRelay?(
    sessionId: string,
    relayToken: string,
  ): Promise<ManagedGoogleRelayClaim | null>;
  workWorldSessionsOnce?(): Promise<boolean>;
}

function withPlaygroundUrl(session: WorldSessionView, publicUrl: string): WorldSessionView {
  const origin = publicUrl.replace(/\/$/, '');
  if (session.playgroundUrl) {
    if (/^https?:\/\//i.test(session.playgroundUrl)) return session;
    if (session.playgroundUrl.startsWith('/') && !session.playgroundUrl.startsWith('//')) {
      return { ...session, playgroundUrl: `${origin}${session.playgroundUrl}` };
    }
  }
  return {
    ...session,
    playgroundUrl: `${origin}/playground?worldSession=${encodeURIComponent(session.id)}`,
  };
}

export function registerWorldSessions(
  app: FastifyInstance,
  options: {
    engine?: Partial<WorldSessionsEngine>;
    publicUrl: string;
    relayPublicUrl?: string;
    connectWorldSessionRelayUpstream?: PublicWebSocketConnector;
    authenticate: (request: FastifyRequest, scope?: KeyScope) => Promise<Principal>;
    beforeRefusal?: (
      error: unknown,
      request: FastifyRequest,
      principal: Principal,
    ) => Promise<void>;
  },
) {
  const { authenticate, publicUrl, beforeRefusal } = options;
  const relayOrigin = (options.relayPublicUrl ?? publicUrl)
    .replace(/\/$/, '')
    .replace(/^https:/i, 'wss:')
    .replace(/^http:/i, 'ws:');
  attachManagedWorldSessionRelay(app, {
    engine: options.engine,
    connectUpstream: options.connectWorldSessionRelayUpstream,
  });
  const requireWorldSessions = (): WorldSessionsEngine => {
    const backend = options.engine;
    if (
      !backend?.createWorldSession ||
      !backend.signalWorldSession ||
      !backend.heartbeatWorldSession ||
      !backend.endWorldSession ||
      !backend.getWorldSession ||
      !backend.lookupWorldSession ||
      !backend.listWorldSessions
    ) {
      throw Object.assign(
        new Error(
          'Configure DATABASE_URL and run migrations to enable interactive world sessions.',
        ),
        { statusCode: 503, code: 'database_not_configured' },
      );
    }
    return backend as WorldSessionsEngine;
  };

  app.post('/v1/world-sessions', async (request, reply) => {
    const principal = await authenticate(request, 'generate');
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 1 || key.length > 200) {
      throw Object.assign(new Error('An Idempotency-Key header of 1–200 characters is required.'), {
        statusCode: 400,
        code: 'idempotency_key_required',
      });
    }
    const { heartbeatTimeoutSeconds, ...envelope } = worldSessionCreateRequestSchema.parse(
      request.body,
    );
    const validated = parseGenerationRequest({
      ...envelope,
      operation: 'world-session',
    });
    const input: WorldSessionCreateRequest = {
      modelId: validated.modelId,
      operation: 'world-session',
      input: validated.input,
      ...(validated.billing !== undefined ? { billing: validated.billing } : {}),
      ...(validated.feeAcceptance !== undefined ? { feeAcceptance: validated.feeAcceptance } : {}),
      ...(validated.routing !== undefined ? { routing: validated.routing } : {}),
      ...(validated.routeId !== undefined ? { routeId: validated.routeId } : {}),
      ...(validated.maxCostMicros !== undefined ? { maxCostMicros: validated.maxCostMicros } : {}),
      ...(heartbeatTimeoutSeconds !== undefined ? { heartbeatTimeoutSeconds } : {}),
      ...(validated.metadata !== undefined ? { metadata: validated.metadata } : {}),
    };
    const session = await requireWorldSessions()
      .createWorldSession({
        workspaceId: principal.workspaceId,
        idempotencyKey: key,
        input,
        principal,
      })
      .catch(async (error: unknown) => {
        await beforeRefusal?.(error, request, principal);
        throw error;
      });
    reply
      .code(201)
      .header('Cache-Control', 'no-store')
      .header('Location', `/v1/world-sessions/${session.id}`);
    return withPlaygroundUrl(session, publicUrl);
  });

  app.get('/v1/world-sessions', async (request, reply) => {
    const principal = await authenticate(request, 'read');
    const query = worldSessionListQuerySchema.parse(request.query ?? {});
    const page = await requireWorldSessions().listWorldSessions(principal.workspaceId, query);
    reply.header('Cache-Control', 'no-store');
    if (page.nextCursor) reply.header('X-Next-Cursor', page.nextCursor);
    return {
      items: page.items.map((session) => withPlaygroundUrl(session, publicUrl)),
      nextCursor: page.nextCursor,
    };
  });

  app.get('/v1/world-sessions/lookup', async (request, reply) => {
    const principal = await authenticate(request, 'read');
    const { idempotencyKey } = worldSessionLookupQuerySchema.parse(request.query ?? {});
    const session = await requireWorldSessions().lookupWorldSession(
      principal.workspaceId,
      idempotencyKey,
    );
    reply.header('Cache-Control', 'no-store');
    if (!session) {
      return reply.code(404).send({
        error: {
          code: 'world_session_not_found',
          message:
            'No world session is visible for this workspace and key yet. Acceptance remains unknown; wait and repeat this read-only lookup or ask the operator to reconcile. Do not create a new session.',
        },
      });
    }
    return withPlaygroundUrl(session, publicUrl);
  });

  app.get<{ Params: { id: string } }>('/v1/world-sessions/:id', async (request, reply) => {
    const principal = await authenticate(request, 'read');
    reply.header('Cache-Control', 'no-store');
    if (!UUID_PATTERN.test(request.params.id)) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'World session not found.' } });
    }
    const session = await requireWorldSessions().getWorldSession(
      principal.workspaceId,
      request.params.id,
    );
    if (!session) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'World session not found.' } });
    }
    return withPlaygroundUrl(session, publicUrl);
  });

  app.post<{ Params: { id: string } }>(
    '/v1/world-sessions/:id/signal',
    { bodyLimit: WORLD_SESSION_SIGNAL_BODY_LIMIT },
    async (request, reply) => {
      const principal = await authenticate(request, 'generate');
      reply.header('Cache-Control', 'no-store');
      if (!UUID_PATTERN.test(request.params.id)) {
        return reply
          .code(404)
          .send({ error: { code: 'not_found', message: 'World session not found.' } });
      }
      const signal = worldSessionSignalRequestSchema.parse(request.body);
      const response = await requireWorldSessions().signalWorldSession(
        principal.workspaceId,
        request.params.id,
        signal,
      );
      if ('relayMode' in response && response.relayMode === 'server-metered') {
        return {
          ...response,
          relayUrl: `${relayOrigin}${response.relayPath}`,
        };
      }
      return response;
    },
  );

  app.post<{ Params: { id: string } }>(
    '/v1/world-sessions/:id/heartbeat',
    async (request, reply) => {
      const principal = await authenticate(request, 'generate');
      reply.header('Cache-Control', 'no-store');
      if (!UUID_PATTERN.test(request.params.id)) {
        return reply
          .code(404)
          .send({ error: { code: 'not_found', message: 'World session not found.' } });
      }
      return requireWorldSessions().heartbeatWorldSession(principal.workspaceId, request.params.id);
    },
  );

  app.post<{ Params: { id: string } }>('/v1/world-sessions/:id/end', async (request, reply) => {
    const principal = await authenticate(request, 'generate');
    reply.header('Cache-Control', 'no-store');
    if (!UUID_PATTERN.test(request.params.id)) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'World session not found.' } });
    }
    const ended = await requireWorldSessions().endWorldSession(
      principal.workspaceId,
      request.params.id,
    );
    if (ended.status === 'closing') {
      reply.code(202);
    }
    return ended;
  });
}
