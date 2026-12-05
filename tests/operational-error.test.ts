import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../apps/server/src/app';
import { operationalError } from '../apps/server/src/operational-error';

describe('operational error logging', () => {
  it('keeps private error messages, SQL details and provider receipts out of operational logs', () => {
    const privateValue = 'SYNTHETIC_PRIVATE_PROMPT_AND_CAPABILITY';
    const error = Object.assign(new Error(privateValue), {
      code: '23505',
      detail: privateValue,
      cause: { url: privateValue },
      receipt: privateValue,
    });
    expect(operationalError(error)).toEqual({ code: 'database_error', sqlState: '23505' });
    expect(JSON.stringify(operationalError(error))).not.toContain(privateValue);
    expect(operationalError({ code: privateValue, message: privateValue })).toEqual({
      code: 'operation_failed',
    });
    expect(operationalError({ code: 'storage_not_configured', message: privateValue })).toEqual({
      code: 'storage_not_configured',
    });
  });

  it('logs structured non-PII errorCode, statusCode, method, and route on 5xx responses', async () => {
    const privateSecret = 'SYNTHETIC_SECRET_MESSAGE_AND_QUERY';
    const warnCalls: unknown[][] = [];
    const errorCalls: unknown[][] = [];

    const app = await buildApp({
      extensions: [
        {
          name: 'test-error-logging',
          registerRoutes(fastify) {
            fastify.addHook('onRequest', async (request) => {
              vi.spyOn(request.log, 'warn').mockImplementation((...args: unknown[]) => {
                warnCalls.push(args);
              });
              vi.spyOn(request.log, 'error').mockImplementation((...args: unknown[]) => {
                errorCalls.push(args);
              });
            });
            fastify.post('/test/webhook/:id', async () => {
              throw Object.assign(new Error(privateSecret), {
                statusCode: 503,
                code: 'unmatched_payment_intent',
              });
            });
            fastify.get('/test/sql', async () => {
              throw Object.assign(new Error(privateSecret), {
                code: '23505',
                detail: privateSecret,
              });
            });
            fastify.get('/test/unsafe-code', async () => {
              throw Object.assign(new Error(privateSecret), {
                statusCode: 500,
                code: 'SYNTHETIC_PRIVATE_PROMPT_AND_CAPABILITY',
              });
            });
            fastify.get('/test/client-error', async () => {
              throw Object.assign(new Error('Bad input.'), {
                statusCode: 400,
                code: 'invalid_input',
              });
            });
          },
        },
      ],
    });

    try {
      const res503 = await app.inject({
        method: 'POST',
        url: `/test/webhook/item-1?secret=${privateSecret}`,
      });
      expect(res503.statusCode).toBe(503);
      expect(res503.json()).toEqual({
        error: {
          code: 'unmatched_payment_intent',
          message: 'Service could not complete this request.',
        },
      });
      expect(warnCalls).toHaveLength(1);
      expect(warnCalls[0]?.[0]).toEqual({
        errorCode: 'unmatched_payment_intent',
        statusCode: 503,
        method: 'POST',
        route: '/test/webhook/:id',
      });
      expect(JSON.stringify(warnCalls)).not.toContain(privateSecret);

      const resSql = await app.inject({ method: 'GET', url: '/test/sql' });
      expect(resSql.statusCode).toBe(500);
      expect(errorCalls).toHaveLength(1);
      expect(errorCalls[0]?.[0]).toEqual({
        errorCode: 'database_error',
        sqlState: '23505',
        statusCode: 500,
        method: 'GET',
        route: '/test/sql',
      });
      expect(JSON.stringify(errorCalls)).not.toContain(privateSecret);

      const resUnsafe = await app.inject({ method: 'GET', url: '/test/unsafe-code' });
      expect(resUnsafe.statusCode).toBe(500);
      expect(errorCalls).toHaveLength(2);
      expect(errorCalls[1]?.[0]).toEqual({
        errorCode: 'operation_failed',
        statusCode: 500,
        method: 'GET',
        route: '/test/unsafe-code',
      });
      expect(JSON.stringify(errorCalls)).not.toContain('SYNTHETIC_PRIVATE_PROMPT_AND_CAPABILITY');

      const res400 = await app.inject({ method: 'GET', url: '/test/client-error' });
      expect(res400.statusCode).toBe(400);
      expect(warnCalls).toHaveLength(1);
      expect(errorCalls).toHaveLength(2);
    } finally {
      await app.close();
    }
  });
});
