import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountStore, McpOAuthStore, Principal } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { emitTelemetryEvent, type ServerTelemetryEvent } from '../apps/server/src/extensions.js';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization.js';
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

      // estimate_cost takes the same short name for the model.
      events.length = 0;
      await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: { accept: 'application/json' },
        payload: {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'estimate_cost',
            arguments: {
              id: 'google/nano-banana-3',
              operation: 'text-to-image',
              input: { prompt: 'A lamp' },
            },
          },
        },
      });
      expect(events.find((e) => e.name === 'mcp_readonly_tool_called')?.properties).toMatchObject({
        tool_name: 'estimate_cost',
        model_id: 'google/nano-banana-3',
      });
      events.length = 0;
      events.push(mcpEvent!);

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
      // The name says nothing, but the sign-in returns to Claude.
      expect(dcrEvent?.properties?.assistant).toBe('claude');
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
              freeNote: 'This workspace has 2 free Kling Image 4.0 generations left.',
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

  it('emits sanitized diagnostic telemetry and mcp_bad_request logs for single and batch MCP validation errors without leaking secrets', async () => {
    const events: ServerTelemetryEvent[] = [];
    const badRequestLogs: Array<Record<string, unknown>> = [];
    const app = await buildApp({
      apiToken: 'test-token',
      workspaceId: 'user-diag-1',
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      engine: {
        getExecutableRouteIds: () => [],
        submit: async () => {
          throw new Error('should not submit invalid generation');
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancelJob: async () => null,
      },
      extensions: [
        {
          id: 'mcp-diag-telemetry',
          onTelemetryEvent(event) {
            events.push(event);
          },
        },
      ],
    });
    const originalInfo = app.log.info.bind(app.log);
    app.log.info = ((...args: unknown[]) => {
      if (
        args[0] &&
        typeof args[0] === 'object' &&
        (args[0] as Record<string, unknown>).event === 'mcp_bad_request'
      ) {
        badRequestLogs.push(args[0] as Record<string, unknown>);
      }
      return (originalInfo as (...params: unknown[]) => unknown)(...args);
    }) as typeof app.log.info;

    const callTool = async (
      endpoint: '/mcp' | '/mcp/readonly',
      name: string,
      args: Record<string, unknown>,
    ) => {
      const response = await app.inject({
        method: 'POST',
        url: endpoint,
        headers: {
          ...(endpoint === '/mcp' ? { authorization: 'Bearer test-token' } : {}),
          accept: 'application/json',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        },
      });
      expect(response.statusCode).toBe(200);
      return response.json().result;
    };

    try {
      // 1. Authenticated /mcp generate invalid_generation emits operation, first_issue_code, first_issue_field, and mcp_bad_request log.
      const invalidGen = await callTool('/mcp', 'generate', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        idempotencyKey: 'diag-gen-1',
        input: { prompt: 'TOP_SECRET_PROMPT_XYZ', resolution: '8K' },
      });
      expect(invalidGen.isError).toBe(true);
      expect(invalidGen.structuredContent.error.code).toBe('invalid_generation');

      // 2. Batch estimate_cost on /mcp/readonly failing on requests[1] attributes failing item's model_id + operation + sanitized issue.
      const invalidBatch = await callTool('/mcp/readonly', 'estimate_cost', {
        requests: [
          {
            model: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Shot 1', resolution: '2K' },
          },
          {
            model: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'TOP_SECRET_BATCH_PROMPT', resolution: '1080p', duration: 5 },
          },
        ],
      });
      expect(invalidBatch.isError).toBe(true);
      expect(invalidBatch.structuredContent.error.code).toBe('invalid_generation');

      // 3. Batch estimate_cost with arbitrary unknown input key masks field to input.other (zero key leak).
      const unknownArgBatch = await callTool('/mcp', 'estimate_cost', {
        requests: [
          {
            modelId: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Shot 1' },
          },
          {
            modelId: 'bytedance/seed-audio-1.5',
            operation: 'text-to-audio',
            input: { prompt: 'Warm rain', TOP_SECRET_KEY_ABC: true },
          },
        ],
      });
      expect(unknownArgBatch.isError).toBe(true);

      // 4. Batch estimate_cost with secret unknown model + secret unknown operation emits model_id: null and omits operation.
      const secretOpBatch = await callTool('/mcp/readonly', 'estimate_cost', {
        requests: [
          {
            modelId: 'private/sk_secret_model_999',
            operation: 'TOP_SECRET_OP_999',
            input: { prompt: 'TOP_SECRET_OP_PROMPT' },
          },
        ],
      });
      expect(secretOpBatch.isError).toBe(true);

      // 5. Healthy batch estimate_cost resolves first valid catalog model_id (including unique display name) + operation without logging mcp_bad_request.
      const healthyBatch = await callTool('/mcp/readonly', 'estimate_cost', {
        requests: [
          {
            model: 'Nano Banana 3',
            operation: 'text-to-image',
            input: { prompt: 'Shot 1' },
          },
          {
            model: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 2', resolution: '768p', duration: 5 },
          },
        ],
      });
      expect(healthyBatch.isError).not.toBe(true);

      // 6. Pre-executeOperation invalid_request on get_model, single estimate_cost, and later batch alias errors.
      const missingGetModel = await callTool('/mcp/readonly', 'get_model', {});
      expect(missingGetModel.isError).toBe(true);
      const missingOpEstimate = await callTool('/mcp', 'estimate_cost', {
        model: 'google/nano-banana-2',
      });
      expect(missingOpEstimate.isError).toBe(true);

      // 6b. Conflicting alias on requests[1] must attribute requests[1] (video / model_id: null), never valid requests[0] (image).
      const batchAliasConflict = await callTool('/mcp/readonly', 'estimate_cost', {
        requests: [
          {
            model: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Valid first request' },
          },
          {
            model: 'minimax/h3',
            id: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Conflicting second request' },
          },
        ],
      });
      expect(batchAliasConflict.isError).toBe(true);
      expect(batchAliasConflict.structuredContent.error.issues).toEqual([
        expect.objectContaining({ code: 'invalid_value', field: 'requests[1].modelId' }),
      ]);

      // 6c. Blank alias on requests[1] with valid modelId attributes requests[1] (minimax/h3, text-to-video), never requests[0].
      const batchBlankAlias = await callTool('/mcp', 'estimate_cost', {
        requests: [
          {
            model: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Valid first request' },
          },
          {
            modelId: 'minimax/h3',
            id: '   ',
            operation: 'text-to-video',
            input: { prompt: 'Blank alias on second request' },
          },
        ],
      });
      expect(batchBlankAlias.isError).toBe(true);
      expect(batchBlankAlias.structuredContent.error.issues).toEqual([
        expect.objectContaining({ code: 'invalid_value', field: 'requests[1].id' }),
      ]);

      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'mcp_tool_called',
            distinctId: 'user-diag-1',
            properties: expect.objectContaining({
              endpoint: '/mcp',
              tool_name: 'generate',
              model_id: 'openai/gpt-image-2.5-flare',
              operation: 'text-to-image',
              is_error: true,
              error_code: 'invalid_generation',
              first_issue_code: 'unsupported_resolution',
              first_issue_field: 'input.resolution',
            }),
          }),
          expect.objectContaining({
            name: 'mcp_readonly_tool_called',
            properties: expect.objectContaining({
              tool_name: 'estimate_cost',
              model_id: 'minimax/h3',
              operation: 'text-to-video',
              is_error: true,
              error_code: 'invalid_generation',
              first_issue_code: 'unsupported_resolution',
              first_issue_field: 'input.resolution',
            }),
          }),
          expect.objectContaining({
            name: 'mcp_tool_called',
            distinctId: 'user-diag-1',
            properties: expect.objectContaining({
              endpoint: '/mcp',
              tool_name: 'estimate_cost',
              model_id: 'bytedance/seed-audio-1.5',
              operation: 'text-to-audio',
              is_error: true,
              error_code: 'invalid_generation',
              first_issue_code: 'unsupported_argument',
              first_issue_field: 'input.other',
            }),
          }),
          expect.objectContaining({
            name: 'mcp_readonly_tool_called',
            properties: expect.objectContaining({
              tool_name: 'estimate_cost',
              model_id: 'google/nano-banana-3',
              operation: 'text-to-image',
              is_error: false,
              error_code: null,
            }),
          }),
          expect.objectContaining({
            name: 'mcp_tool_called',
            distinctId: 'user-diag-1',
            properties: expect.objectContaining({
              endpoint: '/mcp',
              tool_name: 'estimate_cost',
              model_id: 'google/nano-banana-2',
              is_error: true,
              error_code: 'invalid_request',
            }),
          }),
          expect.objectContaining({
            name: 'mcp_readonly_tool_called',
            properties: expect.objectContaining({
              tool_name: 'estimate_cost',
              model_id: null,
              operation: 'text-to-video',
              is_error: true,
              error_code: 'invalid_request',
              first_issue_code: 'invalid_value',
              first_issue_field: 'modelId',
            }),
          }),
          expect.objectContaining({
            name: 'mcp_tool_called',
            distinctId: 'user-diag-1',
            properties: expect.objectContaining({
              endpoint: '/mcp',
              tool_name: 'estimate_cost',
              model_id: 'minimax/h3',
              operation: 'text-to-video',
              is_error: true,
              error_code: 'invalid_request',
              first_issue_code: 'invalid_value',
              first_issue_field: 'id',
            }),
          }),
        ]),
      );

      const secretOpEvent = events.find(
        (e) =>
          e.name === 'mcp_readonly_tool_called' &&
          e.properties?.tool_name === 'estimate_cost' &&
          e.properties?.error_code === 'invalid_generation' &&
          e.properties?.model_id === null,
      );
      expect(secretOpEvent).toBeDefined();
      expect(secretOpEvent?.properties?.operation).toBeUndefined();
      expect(secretOpEvent?.properties?.is_error).toBe(true);
      expect(secretOpEvent?.properties?.error_code).toBe('invalid_generation');

      expect(badRequestLogs).toHaveLength(8);
      expect(badRequestLogs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp',
            toolName: 'generate',
            errorCode: 'invalid_generation',
            issueCount: 1,
            firstIssueCode: 'unsupported_resolution',
            firstIssueField: 'input.resolution',
            modelId: 'openai/gpt-image-2.5-flare',
            operation: 'text-to-image',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp/readonly',
            toolName: 'estimate_cost',
            errorCode: 'invalid_generation',
            firstIssueCode: 'unsupported_resolution',
            firstIssueField: 'input.resolution',
            modelId: 'minimax/h3',
            operation: 'text-to-video',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp',
            toolName: 'estimate_cost',
            errorCode: 'invalid_generation',
            firstIssueCode: 'unsupported_argument',
            firstIssueField: 'input.other',
            modelId: 'bytedance/seed-audio-1.5',
            operation: 'text-to-audio',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp/readonly',
            toolName: 'get_model',
            errorCode: 'invalid_request',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp',
            toolName: 'estimate_cost',
            errorCode: 'invalid_request',
            modelId: 'google/nano-banana-2',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp/readonly',
            toolName: 'estimate_cost',
            errorCode: 'invalid_request',
            issueCount: 1,
            firstIssueCode: 'invalid_value',
            firstIssueField: 'modelId',
            operation: 'text-to-video',
          }),
          expect.objectContaining({
            event: 'mcp_bad_request',
            endpoint: '/mcp',
            toolName: 'estimate_cost',
            errorCode: 'invalid_request',
            issueCount: 1,
            firstIssueCode: 'invalid_value',
            firstIssueField: 'id',
            modelId: 'minimax/h3',
            operation: 'text-to-video',
          }),
        ]),
      );

      const serialized = JSON.stringify({ events, badRequestLogs });
      expect(serialized).not.toContain('TOP_SECRET_PROMPT_XYZ');
      expect(serialized).not.toContain('TOP_SECRET_BATCH_PROMPT');
      expect(serialized).not.toContain('TOP_SECRET_KEY_ABC');
      expect(serialized).not.toContain('TOP_SECRET_OP_999');
      expect(serialized).not.toContain('TOP_SECRET_OP_PROMPT');
      expect(serialized).not.toContain('sk_secret_model_999');
    } finally {
      await app.close();
    }
  });
});

describe('which assistant connects', () => {
  const issuer = 'https://opengen.example';
  const requestId = `og_req_${'r'.repeat(43)}`;
  const closing: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    await Promise.all(closing.splice(0).map((close) => close()));
  });
  async function connection(store: Record<string, unknown>) {
    const events: ServerTelemetryEvent[] = [];
    const app = Fastify();
    closing.push(() => app.close());
    await app.register(cookie);
    const person = async (): Promise<Principal> => ({
      workspaceId: 'user-1',
      scopes: ['read', 'generate'],
    });
    await registerMcpAuthorization(app, {
      store: store as unknown as McpOAuthStore,
      publicUrl: issuer,
      signInEnabled: true,
      authenticateBrowser: person,
      authenticate: person,
      onTelemetryEvent: (event) => {
        events.push(event);
      },
    });
    return { app, events };
  }
  const authorize = (clientId: string) => ({
    url: '/oauth/authorize',
    query: {
      client_id: clientId,
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      code_challenge: 'c'.repeat(43),
      code_challenge_method: 'S256',
    },
  });

  it('names the assistant that registers, and never sends a host or name from outside the list', async () => {
    const { app, events } = await connection({ registerClient: async () => ({}) });
    const register = async (client_name: string | undefined, redirectUri: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: { client_name, redirect_uris: [redirectUri] },
      });
      expect(response.statusCode).toBe(201);
      return events.at(-1)!.properties;
    };
    const local = 'http://127.0.0.1:59158/callback';
    // client_family keeps its old answers, so charts made before still work.
    expect(await register('Claude Code (opengen)', local)).toEqual({
      client_family: 'claude',
      assistant: 'claude_code',
      redirect_host: '127.0.0.1',
    });
    expect(await register('OpenAI Codex', local)).toMatchObject({
      client_family: 'chatgpt',
      assistant: 'codex',
    });
    expect(await register(undefined, 'https://alice-smith.example/callback')).toEqual({
      client_family: null,
      assistant: 'other',
      redirect_host: 'other',
    });
    await register('Alice Smith’s helper', 'https://alice-smith.example/callback');
    expect(JSON.stringify(events)).not.toMatch(/alice/i);
  });

  it('counts a sign-in that a terminal starts for another device, without its codes', async () => {
    const { app, events } = await connection({
      beginDevice: async () => ({ device_code: 'og_dev_secret', user_code: 'WDJB-MJHT' }),
    });
    const start = () =>
      app.inject({
        method: 'POST',
        url: '/oauth/device_authorization',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'client_id=og_client_2f0c',
      });
    expect((await start()).statusCode).toBe(200);
    expect((await start()).statusCode).toBe(200);
    expect(events.map(({ name, properties }) => ({ name, properties }))).toEqual(
      Array.from({ length: 2 }, () => ({
        name: 'mcp_oauth_started',
        properties: { assistant: 'opengen_cli', client_kind: 'device' },
      })),
    );
    expect(events[0]!.anonymousId).toMatch(/^mcp_start_[0-9a-f]{24}$/);
    expect(events[1]!.anonymousId).not.toBe(events[0]!.anonymousId);
    expect(JSON.stringify(events)).not.toMatch(/og_dev_|WDJB|og_client_/);
  });

  it('counts each request for access once, without the address of the person', async () => {
    let started = 0;
    const { app, events } = await connection({
      beginAuthorization: async () => {
        started += 1;
        if (started === 3) throw new Error('refused');
        const id = `og_req_${String(started).repeat(43)}`;
        return {
          requestId: id,
          consentUrl: `${issuer}/oauth/consent?request=${id}`,
          assistant: 'claude',
        };
      },
      consentView: async () => ({}),
    });
    const first = await app.inject(authorize('https://claude.ai/oauth/mcp-oauth-client-metadata'));
    expect(first.statusCode).toBe(302);
    // Loading the approval page again belongs to the same request.
    for (let load = 0; load < 2; load++)
      await app.inject(new URL(first.headers.location!).pathname + '?request=' + requestId);
    await app.inject(authorize('og_client_2f0c'));
    expect((await app.inject(authorize('og_client_2f0c'))).statusCode).toBe(503);

    expect(events.map(({ name, properties }) => ({ name, properties }))).toEqual([
      { name: 'mcp_oauth_started', properties: { assistant: 'claude', client_kind: 'document' } },
      { name: 'mcp_oauth_started', properties: { assistant: 'claude', client_kind: 'registered' } },
    ]);
    // Both came from one address. The IDs differ because they are made from the requests.
    expect(events[0]!.anonymousId).toMatch(/^mcp_start_[0-9a-f]{24}$/);
    expect(events[1]!.anonymousId).not.toBe(events[0]!.anonymousId);
    for (const event of events) {
      expect(event.distinctId).toBeUndefined();
      expect(event.processPersonProfile).toBe(false);
      expect(JSON.stringify(event)).not.toContain('og_req_');
    }
  });

  const decide = (approve: boolean) => ({
    method: 'POST' as const,
    url: '/oauth/consent',
    headers: { origin: issuer },
    payload: { requestId, workspaceId: 'user-1', scopes: ['read'], approve },
  });
  const decision = { redirectTo: 'https://client.example/callback?code=c' };

  it('names the assistant that a person approves or refuses', async () => {
    const authorizationAssistant = vi.fn(async () => 'claude_code');
    const { app, events } = await connection({
      approve: async () => decision,
      authorizationAssistant,
    });
    expect((await app.inject(decide(true))).json()).toEqual(decision);
    expect((await app.inject(decide(false))).json()).toEqual(decision);
    expect(events).toEqual([
      {
        name: 'mcp_oauth_consent_approved',
        distinctId: 'user-1',
        properties: { scopes: 'read', approval_mode: 'manual', assistant: 'claude_code' },
      },
      {
        name: 'mcp_oauth_consent_denied',
        distinctId: 'user-1',
        properties: { scopes: 'read', assistant: 'claude_code' },
      },
    ]);
    expect(authorizationAssistant).toHaveBeenCalledWith(requestId);
  });

  it.each([
    ['fails', { authorizationAssistant: async () => Promise.reject(new Error('no database')) }],
    ['finds nothing', { authorizationAssistant: async () => null }],
    ['never answers', { authorizationAssistant: () => new Promise(() => {}) }],
    ['does not exist', {}],
  ])('approves without naming the assistant when the lookup %s', async (_case, lookup) => {
    const { app, events } = await connection({ approve: async () => decision, ...lookup });
    const response = await app.inject(decide(true));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(decision);
    expect(events).toEqual([
      {
        name: 'mcp_oauth_consent_approved',
        distinctId: 'user-1',
        properties: { scopes: 'read', approval_mode: 'manual' },
      },
    ]);
  });
});
