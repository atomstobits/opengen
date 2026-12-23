import { describe, expect, it, vi } from 'vitest';
import type { AccountStore } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { emitTelemetryEvent, type ServerTelemetryEvent } from '../apps/server/src/extensions.js';
import { runCommand } from '../apps/cli/src/index.js';
import * as analyticsConfigRoute from '../apps/web/app/api/og-events/config/route';
import * as analyticsProxyRoute from '../apps/web/app/api/og-events/[...path]/route';
import { trackClientEvent } from '../apps/web/app/edition-analytics';
import { webEditionClient } from '../apps/web/app/edition-client-oss';

describe('OSS vendor-neutral telemetry hooks', () => {
  it('swallows sync and async sink errors in emitTelemetryEvent without unhandled rejections', async () => {
    const received: ServerTelemetryEvent[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      expect(() =>
        emitTelemetryEvent(
          [
            {
              id: 'broken-sync-sink',
              onTelemetryEvent() {
                throw new Error('sync sink exploded');
              },
            },
            {
              id: 'broken-async-sink',
              async onTelemetryEvent() {
                throw new Error('async sink rejected');
              },
            },
            {
              id: 'healthy-sink',
              onTelemetryEvent(event) {
                received.push(event);
              },
            },
          ],
          { name: 'test_event', distinctId: 'user-1', properties: { ok: true } },
        ),
      ).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(received).toHaveLength(1);
      expect(received[0]?.name).toBe('test_event');
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('keeps web client edition hooks no-op and returns 404 no-store from OSS event proxy routes', async () => {
    expect(webEditionClient.AnalyticsProvider).toBeNull();
    expect(webEditionClient.AnalyticsFooterControl).toBeNull();
    expect(() =>
      webEditionClient.trackEvent('docs_bridge_tab_selected', { tab: 'claude' }),
    ).not.toThrow();

    const configRes = await analyticsConfigRoute.GET(
      new Request('https://opengen.example/api/og-events/config'),
    );
    expect(configRes.status).toBe(404);
    expect(configRes.headers.get('cache-control')).toBe('no-store');

    const proxyGetRes = await analyticsProxyRoute.GET(
      new Request('https://opengen.example/api/og-events/static/recorder.js'),
      { params: Promise.resolve({ path: ['static', 'recorder.js'] }) },
    );
    expect(proxyGetRes.status).toBe(404);
    expect(proxyGetRes.headers.get('cache-control')).toBe('no-store');

    const proxyPostRes = await analyticsProxyRoute.POST(
      new Request('https://opengen.example/api/og-events/e/', { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ path: ['e'] }) },
    );
    expect(proxyPostRes.status).toBe(404);
    expect(proxyPostRes.headers.get('cache-control')).toBe('no-store');
  });

  it('isolates throwing sync and async browser trackEvent sinks via trackClientEvent', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    const spy = vi.spyOn(webEditionClient, 'trackEvent');
    try {
      spy.mockImplementationOnce(() => {
        throw new Error('sync analytics boom');
      });
      expect(() =>
        trackClientEvent('playground_draft_started', { signed_in: false }),
      ).not.toThrow();

      spy.mockImplementationOnce(
        () => Promise.reject(new Error('async analytics boom')) as unknown as void,
      );
      expect(() => trackClientEvent('model_try_clicked', { action: 'playground' })).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      spy.mockRestore();
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('classifies CLI generation requests as surface="cli" for both API-key and OAuth credentials', async () => {
    const events: ServerTelemetryEvent[] = [];
    let nextAuthMode: 'api' | 'oauth' = 'api';
    const accounts = {
      authenticate: async () =>
        nextAuthMode === 'oauth'
          ? {
              workspaceId: 'user-cli-1',
              scopes: ['read', 'generate'],
              keyKind: 'oauth' as const,
              grantId: 'grant-1',
            }
          : {
              workspaceId: 'user-cli-1',
              scopes: ['read', 'generate'],
              keyKind: 'api' as const,
            },
    } as unknown as AccountStore;

    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      engine: {
        accounts,
        submit: async () => {
          throw Object.assign(new Error('Insufficient workspace credit.'), {
            statusCode: 402,
            code: 'insufficient_balance',
          });
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'cli-surface-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
        },
      ],
    });

    const injectFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST',
        url: `${url.pathname}${url.search}`,
        headers,
        payload: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: res.headers as Record<string, string>,
      });
    };

    try {
      for (const mode of ['api', 'oauth'] as const) {
        nextAuthMode = mode;
        const headerCapture: string[] = [];
        const wrappedFetch: typeof fetch = async (input, init) => {
          const clientHeader = new Headers(init?.headers).get('x-opengen-client');
          if (clientHeader) headerCapture.push(clientHeader);
          return injectFetch(input, init);
        };
        await expect(
          runCommand(
            [
              'generate',
              JSON.stringify({
                modelId: 'google/nano-banana-2',
                operation: 'text-to-image',
                input: { prompt: 'hello' },
              }),
              '--idempotency-key',
              `idem-${mode}`,
            ],
            {
              env: {
                OPENGEN_API_URL: 'https://opengen.example',
                OPENGEN_API_KEY: 'test-key',
              },
              request: wrappedFetch,
            },
          ),
        ).rejects.toThrow();
        expect(headerCapture).toContain('opengen-cli');
      }

      const cliBlocked = events.filter((e) => e.name === 'generation_blocked_insufficient_credit');
      expect(cliBlocked).toHaveLength(2);
      expect(cliBlocked[0]?.properties?.surface).toBe('cli');
      expect(cliBlocked[1]?.properties?.surface).toBe('cli');
    } finally {
      await app.close();
    }
  });

  it('emits generation_blocked_insufficient_credit and mcp_readonly_tool_called through ServerExtension', async () => {
    const events: ServerTelemetryEvent[] = [];
    const app = await buildApp({
      apiToken: 'test-token',
      workspaceId: 'user-test-1',
      publicUrl: 'https://opengen.example',
      engine: {
        submit: async () => {
          throw Object.assign(new Error('Insufficient workspace credit.'), {
            statusCode: 402,
            code: 'insufficient_balance',
          });
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'test-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
        },
      ],
    });

    try {
      const genRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'idem-1',
          'content-type': 'application/json',
        },
        payload: {
          modelId: 'google/nano-banana-2',
          operation: 'text-to-image',
          input: { prompt: 'secret private prompt that must never leak' },
        },
      });
      expect(genRes.statusCode).toBe(402);

      const blocked = events.find((e) => e.name === 'generation_blocked_insufficient_credit');
      expect(blocked).toBeDefined();
      expect(blocked?.distinctId).toBe('user-test-1');
      expect(blocked?.properties?.model_id).toBe('google/nano-banana-2');
      expect(blocked?.properties?.operation).toBe('text-to-image');
      expect(JSON.stringify(blocked)).not.toContain('secret private prompt');

      const mcpRes = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'get_model',
            arguments: { id: 'google/nano-banana-2' },
          },
        },
      });
      expect(mcpRes.statusCode).toBe(200);

      const mcpEvent = events.find((e) => e.name === 'mcp_readonly_tool_called');
      expect(mcpEvent).toBeDefined();
      expect(mcpEvent?.processPersonProfile).toBe(false);
      expect(mcpEvent?.anonymousId).toMatch(/^mcp_ro_[0-9a-f]{24}$/);
      expect(mcpEvent?.properties?.tool_name).toBe('get_model');
      expect(mcpEvent?.properties?.model_id).toBe('google/nano-banana-2');
      expect(mcpEvent?.properties?.is_error).toBe(false);
      expect(mcpEvent?.properties?.error_code).toBeNull();

      // Unresolved model input must emit model_id: null (never echo arbitrary user text).
      const unknownModelRes = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'get_model',
            arguments: { id: 'pasted private prompt text that is not a catalog model' },
          },
        },
      });
      expect(unknownModelRes.statusCode).toBe(200);
      const roEvents = events.filter((e) => e.name === 'mcp_readonly_tool_called');
      expect(roEvents).toHaveLength(2);
      expect(roEvents[1]?.properties?.model_id).toBeNull();
      expect(roEvents[1]?.properties?.is_error).toBe(true);
      expect(roEvents[1]?.properties?.error_code).toBe('not_found');
      expect(JSON.stringify(roEvents[1])).not.toContain('pasted private prompt');

      // Invalid /mcp/readonly estimate_cost requests must also emit structured error_code (never unknown/null).
      const badEstimateRes = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 21,
          method: 'tools/call',
          params: {
            name: 'estimate_cost',
            arguments: { modelId: 'google/nano-banana-2' },
          },
        },
      });
      expect(badEstimateRes.statusCode).toBe(200);
      const roAfterBadEstimate = events.filter((e) => e.name === 'mcp_readonly_tool_called');
      expect(roAfterBadEstimate).toHaveLength(3);
      expect(roAfterBadEstimate[2]?.properties?.tool_name).toBe('estimate_cost');
      expect(roAfterBadEstimate[2]?.properties?.is_error).toBe(true);
      expect(roAfterBadEstimate[2]?.properties?.error_code).toBe('invalid_request');

      // Full /mcp with oauthEnabled=false and valid Authorization header emits mcp_tool_called.
      const fullMcpRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer test-token',
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'get_model',
            arguments: { id: 'google/nano-banana-2' },
          },
        },
      });
      expect(fullMcpRes.statusCode).toBe(200);
      const fullMcpEvent = events.find((e) => e.name === 'mcp_tool_called');
      expect(fullMcpEvent).toBeDefined();
      expect(fullMcpEvent?.distinctId).toBe('user-test-1');
      expect(fullMcpEvent?.properties?.endpoint).toBe('/mcp');
      expect(fullMcpEvent?.properties?.tool_name).toBe('get_model');
      expect(fullMcpEvent?.properties?.model_id).toBe('google/nano-banana-2');

      // job_get distinguishes agent-initiated vs widget-initiated (uiPoll: true) calls in telemetry.
      const jobId = '7fa8f56b-48da-4315-88ce-fc076dddbae2';
      await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer test-token',
          accept: 'application/json',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'job_get', arguments: { id: jobId } },
        },
      });
      await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer test-token',
          accept: 'application/json',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'job_get', arguments: { id: jobId, uiPoll: true } },
        },
      });
      const jobGetEvents = events.filter(
        (e) => e.name === 'mcp_tool_called' && e.properties?.tool_name === 'job_get',
      );
      expect(jobGetEvents).toHaveLength(2);
      expect(jobGetEvents[0]?.properties?.caller_source).toBe('agent');
      expect(jobGetEvents[1]?.properties?.caller_source).toBe('widget');
    } finally {
      await app.close();
    }
  });

  it('does not count 402 budget_exceeded as insufficient credit and classifies OAuth DCR client family without raw PII', async () => {
    const events: ServerTelemetryEvent[] = [];
    const app = await buildApp({
      apiToken: 'test-token',
      workspaceId: 'user-budget-1',
      publicUrl: 'https://opengen.example',
      engine: {
        mcpOAuth: {
          issuer: 'https://opengen.example',
          registerClient: async (input: { clientName?: string; redirectUris: string[] }) => ({
            client_id: 'cid-1',
            client_name: input.clientName,
            redirect_uris: input.redirectUris,
            token_endpoint_auth_method: 'none' as const,
            grant_types: ['authorization_code', 'refresh_token'] as const,
            response_types: ['code'] as const,
          }),
        } as unknown as NonNullable<Parameters<typeof buildApp>[0]['engine']>['mcpOAuth'],
        submit: async () => {
          throw Object.assign(new Error('Estimated cost exceeds maxCostMicros.'), {
            statusCode: 402,
            code: 'budget_exceeded',
          });
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'budget-and-dcr-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
        },
      ],
    });

    try {
      const budgetRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'idem-budget-1',
          'content-type': 'application/json',
        },
        payload: {
          modelId: 'google/nano-banana-2',
          operation: 'text-to-image',
          input: { prompt: 'hello' },
        },
      });
      expect(budgetRes.statusCode).toBe(402);
      expect(events.filter((e) => e.name === 'generation_blocked_insufficient_credit')).toEqual([]);

      const dcrRes = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        headers: { 'content-type': 'application/json' },
        payload: {
          client_name: "Alice Smith's personal assistant",
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        },
      });
      expect(dcrRes.statusCode).toBe(201);
      const dcrEvent = events.find((e) => e.name === 'mcp_oauth_registered');
      expect(dcrEvent).toBeDefined();
      expect(dcrEvent?.properties?.client_family).toBe('other');
      expect(dcrEvent?.properties?.redirect_host).toBe('claude.ai');
      expect(JSON.stringify(dcrEvent)).not.toContain('Alice Smith');
    } finally {
      await app.close();
    }
  });

  it('classifies MCP generation submissions and credit blocks as surface="mcp" for both API-key and OAuth auth', async () => {
    const events: ServerTelemetryEvent[] = [];
    let nextAuthMode: 'api' | 'oauth' = 'api';
    let nextOutcome: 'submit' | 'block' = 'submit';
    const accounts = {
      authenticate: async () =>
        nextAuthMode === 'oauth'
          ? {
              workspaceId: 'user-mcp-1',
              scopes: ['read', 'generate'],
              keyKind: 'oauth' as const,
              grantId: 'grant-mcp-1',
            }
          : {
              workspaceId: 'user-mcp-1',
              scopes: ['read', 'generate'],
              keyKind: 'api' as const,
            },
    } as unknown as AccountStore;

    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      engine: {
        accounts,
        submit: async ({ idempotencyKey, input }) => {
          if (nextOutcome === 'block') {
            throw Object.assign(new Error('Insufficient workspace credit.'), {
              statusCode: 402,
              code: 'insufficient_balance',
            });
          }
          return {
            id: `job-${idempotencyKey}`,
            workspaceId: 'user-mcp-1',
            status: 'queued',
            routeId: 'google/nano-banana-2@fal',
            input,
          };
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'mcp-surface-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
        },
      ],
    });

    try {
      for (const mode of ['api', 'oauth'] as const) {
        nextAuthMode = mode;
        for (const outcome of ['submit', 'block'] as const) {
          nextOutcome = outcome;
          const res = await app.inject({
            method: 'POST',
            url: '/mcp',
            headers: {
              authorization: 'Bearer test-token',
              accept: 'application/json, text/event-stream',
              'content-type': 'application/json',
            },
            payload: {
              jsonrpc: '2.0',
              id: `${mode}-${outcome}`,
              method: 'tools/call',
              params: {
                name: 'generate',
                arguments: {
                  modelId: 'google/nano-banana-2',
                  operation: 'text-to-image',
                  input: { prompt: 'hello' },
                  idempotencyKey: `mcp-${mode}-${outcome}`,
                },
              },
            },
          });
          expect(res.statusCode).toBe(200);
        }
      }

      const submitted = events.filter((e) => e.name === 'generation_submitted');
      const blocked = events.filter((e) => e.name === 'generation_blocked_insufficient_credit');
      expect(submitted).toHaveLength(2);
      expect(blocked).toHaveLength(2);
      expect(submitted.map((e) => e.properties?.surface)).toEqual(['mcp', 'mcp']);
      expect(blocked.map((e) => e.properties?.surface)).toEqual(['mcp', 'mcp']);
    } finally {
      await app.close();
    }
  });

  it('emits is_free, reserved_micros, and free-offer telemetry on generation and MCP balance/402 events', async () => {
    const events: ServerTelemetryEvent[] = [];
    let nextMode: 'free' | 'paid' | 'blocked' = 'free';
    const app = await buildApp({
      apiToken: 'test-token',
      workspaceId: 'user-free-1',
      publicUrl: 'https://opengen.example',
      engine: {
        getBalance: async () => ({
          availableMicros: 0,
          reservedMicros: 0,
          currency: 'USD' as const,
        }),
        submit: async ({ idempotencyKey, input }) => {
          if (nextMode === 'blocked') {
            throw Object.assign(new Error('Insufficient workspace credit.'), {
              statusCode: 402,
              code: 'insufficient_balance',
            });
          }
          return {
            id: `job-${idempotencyKey}`,
            workspaceId: 'user-free-1',
            status: 'queued',
            routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
            input,
            reservedMicros: nextMode === 'free' ? 0 : 31_500,
          };
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'free-offer-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
          getBalanceExtras() {
            return {
              freeOffer: {
                modelId: 'kling/kling-image-4.0',
                operation: 'text-to-image',
                routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
                remainingFreeUnits: 2,
              },
            };
          },
          getInsufficientBalanceExtras() {
            return {
              messagePrefix: 'This workspace has 2 free Kling Image 4.0 generations left.',
              freeOffer: {
                modelId: 'kling/kling-image-4.0',
                operation: 'text-to-image',
                routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
                remainingFreeUnits: 2,
              },
            };
          },
        },
      ],
    });

    try {
      // 1. Free managed generation emits is_free: true, reserved_micros: 0.
      const freeRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'idem-free',
          'content-type': 'application/json',
        },
        payload: {
          modelId: 'kling/kling-image-4.0',
          operation: 'text-to-image',
          input: { prompt: 'shoreline' },
        },
      });
      expect(freeRes.statusCode).toBe(202);

      // 2. Paid managed generation emits is_free: false, reserved_micros: 31500.
      nextMode = 'paid';
      const paidRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'idem-paid',
          'content-type': 'application/json',
        },
        payload: {
          modelId: 'kling/kling-image-4.0',
          operation: 'text-to-image',
          input: { prompt: 'shoreline' },
        },
      });
      expect(paidRes.statusCode).toBe(202);

      // 3. REST 402 emits has_free_offer and free_offer_remaining.
      nextMode = 'blocked';
      const rest402 = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'idem-blocked',
          'content-type': 'application/json',
        },
        payload: {
          modelId: 'google/nano-banana-2',
          operation: 'text-to-image',
          input: { prompt: 'shoreline' },
        },
      });
      expect(rest402.statusCode).toBe(402);

      // 4. MCP balance & MCP 402 generate emit has_free_offer and free_offer_remaining on mcp_tool_called.
      const mcpBalance = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer test-token',
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'balance', arguments: {} },
        },
      });
      expect(mcpBalance.statusCode).toBe(200);

      const mcp402 = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer test-token',
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'generate',
            arguments: {
              modelId: 'google/nano-banana-2',
              operation: 'text-to-image',
              input: { prompt: 'shoreline' },
              idempotencyKey: 'idem-mcp-blocked',
            },
          },
        },
      });
      expect(mcp402.statusCode).toBe(200);

      const submitted = events.filter((e) => e.name === 'generation_submitted');
      expect(submitted).toHaveLength(2);
      expect(submitted[0]?.properties?.is_free).toBe(true);
      expect(submitted[0]?.properties?.reserved_micros).toBe(0);
      expect(submitted[1]?.properties?.is_free).toBe(false);
      expect(submitted[1]?.properties?.reserved_micros).toBe(31_500);

      const restBlocked = events.find(
        (e) =>
          e.name === 'generation_blocked_insufficient_credit' && e.properties?.surface === 'api',
      );
      expect(restBlocked?.properties?.has_free_offer).toBe(true);
      expect(restBlocked?.properties?.free_offer_remaining).toBe(2);

      const mcpBalanceEvent = events.find(
        (e) => e.name === 'mcp_tool_called' && e.properties?.tool_name === 'balance',
      );
      expect(mcpBalanceEvent?.properties?.has_free_offer).toBe(true);
      expect(mcpBalanceEvent?.properties?.free_offer_remaining).toBe(2);

      const mcpGenEvent = events.find(
        (e) => e.name === 'mcp_tool_called' && e.properties?.tool_name === 'generate',
      );
      expect(mcpGenEvent?.properties?.is_error).toBe(true);
      expect(mcpGenEvent?.properties?.error_code).toBe('insufficient_balance');
      expect(mcpGenEvent?.properties?.has_free_offer).toBe(true);
      expect(mcpGenEvent?.properties?.free_offer_remaining).toBe(2);
    } finally {
      await app.close();
    }
  });
});
