import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { EventStore, KeyScope, Principal } from '@media-router/engine';

const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional();
export const alertSettingsSchema = z
  .object({
    enabled: z.boolean(),
    lowBalanceMicros: money,
    spendingLimitMicros: money,
    keyExpiryHours: z.number().int().min(1).max(720).nullable().optional(),
    webhookFailures: z.boolean(),
  })
  .strict();

export async function registerEvents(
  app: FastifyInstance,
  options: {
    events?: EventStore;
    authenticate: (
      request: Pick<FastifyRequest, 'headers' | 'cookies'>,
      scope?: KeyScope,
    ) => Promise<Principal>;
  },
) {
  const store = () => {
    if (!options.events)
      throw Object.assign(new Error('Event storage is not configured.'), { statusCode: 503 });
    return options.events;
  };
  const workspace = async (request: FastifyRequest) =>
    (await options.authenticate(request, 'webhooks:write')).workspaceId;
  app.get('/v1/alerts/settings', async (request) =>
    store().getAlertSettings(await workspace(request)),
  );
  app.put('/v1/alerts/settings', async (request) => {
    const id = await workspace(request);
    const input = alertSettingsSchema.parse(request.body);
    return store().configureAlerts(id, input);
  });
  app.get('/v1/alerts', async (request) => ({
    data: await store().alerts(await workspace(request)),
  }));
}
