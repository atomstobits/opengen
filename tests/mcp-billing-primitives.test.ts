import { createHash, randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createEngine, revalidateGovernanceAuthority } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';
import { isBypassedPath } from '../apps/web/app/agentic-markdown';
import { HEAD as billingPayHead } from '../apps/web/app/billing/pay/[token]/route';
import { createForwarder } from '../apps/web/app/proxy';
import { registeredBackendPath } from '../apps/web/app/registered-http';

describe('OSS MCP billing & scoped browser session primitives', () => {
  it('passes workspaceId and principal to getBalanceExtras and registers extension MCP tools on /mcp only', async () => {
    const seenBalanceCtx: Array<{
      publicUrl?: string;
      workspaceId?: string;
      issuer?: string;
    }> = [];
    const customExt: ServerExtension = {
      id: 'test-mcp-billing-ext',
      getBalanceExtras({ publicUrl, workspaceId, principal }) {
        seenBalanceCtx.push({
          publicUrl,
          workspaceId,
          issuer: principal?.identity?.issuer,
        });
        const url = new URL('/billing', publicUrl ?? 'https://opengen.example');
        if (workspaceId) url.searchParams.set('workspace', workspaceId);
        url.searchParams.set('source', 'mcp');
        return {
          billingUrl: url.href,
          minTopUpUsd: 5,
        };
      },
      registerMcpTools({ server, mode, authenticate, formatResult, formatError }) {
        if (mode !== 'full') return;
        server.registerTool(
          'test_topup_link',
          {
            title: 'Test Top-up Link',
            annotations: {
              title: 'Test Top-up Link',
              readOnlyHint: false,
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            },
            description: 'Synthetic extension billing link tool for tests.',
            inputSchema: {
              amountUsd: z.number().min(5).max(500),
            },
          },
          async ({ amountUsd }) => {
            try {
              const principal = await authenticate('read');
              return formatResult({
                workspaceId: principal.workspaceId,
                amountUsd,
              });
            } catch (error) {
              return formatError(error);
            }
          },
        );
      },
    };

    const engineStub = {
      getBalance: vi.fn(async () => ({
        availableMicros: 1_500_000,
        reservedMicros: 0,
        currency: 'USD' as const,
      })),
    };
    const app = await buildApp({
      engine: engineStub as unknown as Parameters<typeof buildApp>[0]['engine'],
      publicUrl: 'https://opengen.example',
      apiToken: 'oss-test-bootstrap-token',
      workspaceId: 'ws-ext-check',
      extensions: [customExt],
      env: { NODE_ENV: 'test' },
    });
    try {
      const rpc = async (url: '/mcp' | '/mcp/readonly', payload: object, auth = true) => {
        const res = await app.inject({
          method: 'POST',
          url,
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            ...(auth ? { authorization: 'Bearer oss-test-bootstrap-token' } : {}),
          },
          payload,
        });
        expect(res.statusCode).toBe(200);
        return res.json() as { result?: Record<string, unknown>; error?: unknown };
      };

      const fullTools = await rpc('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      const fullNames = (fullTools.result?.tools as Array<{ name: string }>).map((t) => t.name);
      expect(fullNames).toContain('test_topup_link');

      const roTools = await rpc('/mcp/readonly', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const roNames = (roTools.result?.tools as Array<{ name: string }>).map((t) => t.name);
      expect(roNames).not.toContain('test_topup_link');

      const balance = await rpc('/mcp', {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'balance', arguments: {} },
      });
      expect(balance.result?.structuredContent).toMatchObject({
        workspaceId: 'ws-ext-check',
        billingUrl: 'https://opengen.example/billing?workspace=ws-ext-check&source=mcp',
        minTopUpUsd: 5,
      });
      expect(seenBalanceCtx).toEqual([
        {
          publicUrl: 'https://opengen.example',
          workspaceId: 'ws-ext-check',
          issuer: undefined,
        },
      ]);

      const customCall = await rpc('/mcp', {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'test_topup_link', arguments: { amountUsd: 25 } },
      });
      expect(customCall.result?.isError).not.toBe(true);
      expect(customCall.result?.structuredContent).toEqual({
        workspaceId: 'ws-ext-check',
        amountUsd: 25,
      });
    } finally {
      await app.close();
    }
  });

  it('supports $0.00 balance textSummary lead line without raw billingUrl and advertises getUploadExtras in upload_asset', async () => {
    const customExt: ServerExtension = {
      id: 'test-mcp-zero-balance-and-upload-ext',
      getBalanceExtras({ availableMicros }) {
        if (availableMicros === 0) {
          return {
            minTopUpUsd: 5,
            topUpTool: 'create_topup_link',
            fundingRequired: true,
            nextAction: 'Call create_topup_link({ amountUsd: 5 }) now instead of linking /billing.',
            textSummary:
              'ACTION REQUIRED: Workspace balance is $0.00. Call create_topup_link({ amountUsd: 5 }) directly (do NOT send the user to /billing).',
          };
        }
        return {
          billingUrl: 'https://opengen.example/billing?source=mcp',
          minTopUpUsd: 5,
        };
      },
      getUploadExtras() {
        return {
          uploadLinkTool: 'create_upload_link',
          uploadLinkHint:
            'Call create_upload_link to send the user a browser upload link (up to 100 MiB without signing in again).',
        };
      },
    };

    const engineStub = {
      getBalance: vi.fn(async () => ({
        availableMicros: 0,
        reservedMicros: 0,
        currency: 'USD' as const,
      })),
    };
    const app = await buildApp({
      engine: engineStub as unknown as Parameters<typeof buildApp>[0]['engine'],
      publicUrl: 'https://opengen.example',
      apiToken: 'oss-test-bootstrap-token',
      workspaceId: 'ws-zero-ext',
      extensions: [customExt],
      env: { NODE_ENV: 'test' },
    });
    try {
      const rpc = async (payload: object) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: 'Bearer oss-test-bootstrap-token',
          },
          payload,
        });
        expect(res.statusCode).toBe(200);
        return res.json() as { result?: Record<string, unknown> };
      };

      const init = await rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0' },
        },
      });
      const instructions = String(init.result?.instructions ?? '');
      expect(instructions).toContain('call the tool named in topUpTool');
      expect(instructions).toContain('Use billingUrl only without a topUpTool');

      const toolsRes = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const tools = toolsRes.result?.tools as Array<{ name: string; description: string }>;
      const balanceTool = tools.find((t) => t.name === 'balance');
      expect(balanceTool?.description).toContain('topUpTool');
      expect(balanceTool?.description).toContain('/billing');
      expect(balanceTool?.description).toContain('billingUrl only when no topUpTool');
      // Why: the instructions have no room for the reason, so it is only here.
      expect(balanceTool?.description).toContain('hits a sign-in wall inside embedded');
      const uploadTool = tools.find((t) => t.name === 'upload_asset');
      expect(uploadTool?.description).toContain('ONLY for local/shell agents');
      expect(uploadTool?.description).toContain('NOT hosted Claude Desktop/Mobile');
      expect(uploadTool?.description).toContain('create_upload_link');

      const balRes = await rpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'balance', arguments: {} },
      });
      const balStructured = balRes.result?.structuredContent as Record<string, unknown>;
      expect(balStructured).toMatchObject({
        availableMicros: 0,
        reservedMicros: 0,
        workspaceId: 'ws-zero-ext',
        fundingRequired: true,
        topUpTool: 'create_topup_link',
        minTopUpUsd: 5,
      });
      // Omitting billingUrl in getBalanceExtras keeps billingUrl absent from structuredContent.
      expect(balStructured.billingUrl).toBeUndefined();
      // textSummary is extracted into content[0].text and stripped from structuredContent.
      expect(balStructured.textSummary).toBeUndefined();
      const balText = ((balRes.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? '';
      expect(balText.startsWith('ACTION REQUIRED: Workspace balance is $0.00.')).toBe(true);
      expect(balText).toContain('create_topup_link');

      // upload_asset base64 error surfaces uploadLinkTool & hint from getUploadExtras.
      const tooLarge = await rpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'upload_asset',
          arguments: {
            source: 'base64',
            mediaType: 'image/png',
            dataBase64: Buffer.alloc(65_537, 1).toString('base64'),
            idempotencyKey: 'too-large-ext-1',
          },
        },
      });
      expect(tooLarge.result?.isError).toBe(true);
      const errObj = (tooLarge.result?.structuredContent as { error: Record<string, unknown> })
        .error;
      expect(errObj).toMatchObject({
        code: 'upload_too_large',
        uploadLinkTool: 'create_upload_link',
      });
      expect(String(errObj.message)).toContain('create_upload_link');
    } finally {
      await app.close();
    }
  });

  describe('a refusal for missing credit', () => {
    const refusal =
      'Insufficient available credit: need $0.05, have $0.00. Top up at https://opengen.example/billing.';
    const freeOffer = {
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image' as const,
      routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
      remainingFreeUnits: 2,
    };
    const refuse = vi.fn(async () => {
      throw Object.assign(new Error(refusal), { statusCode: 402, code: 'insufficient_balance' });
    });
    const authorization = 'Bearer oss-test-bootstrap-token';
    const generation = {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      input: { prompt: 'Ceramic mug', resolution: '1K' },
    };
    const start = (extensions: ServerExtension[]) =>
      buildApp({
        engine: {
          submit: refuse,
          submitComparison: refuse,
          lookupComparison: refuse,
          getComparison: refuse,
          listComparisons: refuse,
        } as unknown as Parameters<typeof buildApp>[0]['engine'],
        publicUrl: 'https://opengen.example',
        apiToken: 'oss-test-bootstrap-token',
        workspaceId: 'ws-refused',
        extensions,
        env: { NODE_ENV: 'test' },
      });
    const post = (app: Awaited<ReturnType<typeof start>>, url: string, payload: object) =>
      app.inject({
        method: 'POST',
        url,
        headers: { authorization, 'idempotency-key': 'refused-1' },
        payload,
      });

    const refusedOverMcp = async (app: Awaited<ReturnType<typeof start>>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization,
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'generate', arguments: { idempotencyKey: 'refused-mcp', ...generation } },
        },
      });
      return response.json().result.structuredContent.error;
    };

    it('ends with the free offer over REST, without the tools that only MCP has', async () => {
      const seen: Array<{ surface: string; workspaceId?: string }> = [];
      const app = await start([
        {
          id: 'test-free-offer',
          getInsufficientBalanceExtras({ surface, workspaceId, principal }) {
            seen.push({ surface, workspaceId });
            expect(principal?.workspaceId).toBe('ws-refused');
            return {
              freeNote: 'You have 2 free images.',
              messageSuffix: 'Call create_topup_link.',
              hint: 'Call create_topup_link.',
              topUpTool: 'create_topup_link',
              freeOffer,
            };
          },
        },
      ]);
      try {
        const comparison = {
          prompt: 'Ceramic mug',
          routeIds: ['openai-undisclosed/openai-gpt-image-2', freeOffer.routeId],
        };
        for (const [url, payload] of [
          ['/v1/generations', generation],
          ['/v1/comparisons', comparison],
        ] as const) {
          const response = await post(app, url, payload);
          expect(response.statusCode).toBe(402);
          expect(response.json(), url).toEqual({
            error: {
              code: 'insufficient_balance',
              message: `${refusal} You have 2 free images.`,
              freeOffer,
            },
          });
        }
        expect(seen).toEqual([
          { surface: 'rest', workspaceId: 'ws-refused' },
          { surface: 'rest', workspaceId: 'ws-refused' },
        ]);
        const { components } = (await app.inject('/openapi.json')).json();
        const documented = components.schemas.Error.properties.error.properties.freeOffer;
        expect(documented.required.toSorted()).toEqual(Object.keys(freeOffer).toSorted());
        const accepts = new Ajv2020({ strict: false }).compile(documented);
        expect(accepts(freeOffer)).toBe(true);
        expect(accepts({ ...freeOffer, remainingFreeUnits: null })).toBe(true);
        expect(accepts({ ...freeOffer, remainingFreeUnits: '2' })).toBe(false);

        // MCP calls the same route inside the server, so it must not get the advice twice.
        seen.length = 0;
        expect(await refusedOverMcp(app)).toMatchObject({
          message: `${refusal} Call create_topup_link. You have 2 free images.`,
          topUpTool: 'create_topup_link',
        });
        expect(seen).toEqual([{ surface: 'mcp', workspaceId: 'ws-refused' }]);
      } finally {
        await app.close();
      }
    });

    const failing: ServerExtension = {
      id: 'test-failing-offer',
      async getInsufficientBalanceExtras() {
        throw new Error('lookup failed');
      },
    };

    it('stays a refusal for credit when one extension fails, with what the others add', async () => {
      const working: ServerExtension = {
        id: 'test-free-offer',
        getInsufficientBalanceExtras: () => ({ freeNote: 'You have 2 free images.' }),
      };
      for (const [extensions, message] of [
        [[failing], refusal],
        [[failing, working], `${refusal} You have 2 free images.`],
        [[working, failing], `${refusal} You have 2 free images.`],
      ] as const) {
        const app = await start([...extensions]);
        try {
          expect(await refusedOverMcp(app)).toMatchObject({
            code: 'insufficient_balance',
            message: expect.stringContaining(message),
          });
          const response = await post(app, '/v1/generations', generation);
          expect(response.statusCode).toBe(402);
          expect(response.json()).toEqual({ error: { code: 'insufficient_balance', message } });
        } finally {
          await app.close();
        }
      }
    });

    it('stays as it is over REST when no extension answers, or when one fails', async () => {
      for (const extensions of [[], [{ id: 'test-silent' }], [failing]]) {
        const app = await start(extensions);
        try {
          const response = await post(app, '/v1/generations', generation);
          expect(response.statusCode).toBe(402);
          expect(response.json()).toEqual({
            error: { code: 'insufficient_balance', message: refusal },
          });
        } finally {
          await app.close();
        }
      }
    });
  });

  describe('a price check with too little credit', () => {
    const request = {
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      input: { prompt: 'Paper boat', duration: 15, resolution: '720p' },
    };
    const eligibility = {
      billingMode: 'managed' as 'managed' | 'byok',
      policyAllowed: true,
      sufficientBalance: false as boolean | null,
      hasActiveBillingHold: false,
      executableCandidateCount: 1,
      blockers: ['Workspace available balance is below the estimated reservation.'],
    };
    const estimateFor = (
      recommendedMaxCostMicros: number,
      overrides: Partial<typeof eligibility> = {},
    ) => ({
      modelId: request.modelId,
      operation: request.operation,
      candidates: [],
      selectedRouteId: null,
      estimateOnly: true,
      notices: [],
      lowestEstimatedCostMicros: recommendedMaxCostMicros,
      recommendedMaxCostMicros,
      workspaceEligibility: { ...eligibility, ...overrides },
    });
    const batchOf = (overrides: Record<string, unknown> = {}) => ({
      estimateOnly: true,
      currency: 'USD',
      count: 3,
      estimates: [
        estimateFor(975_000, { sufficientBalance: true, blockers: [] }),
        estimateFor(975_000, { sufficientBalance: true, blockers: [] }),
        estimateFor(9_000_000, { billingMode: 'byok', sufficientBalance: null, blockers: [] }),
      ],
      workspaceEligibility: {
        sufficientBalance: false,
        hasActiveBillingHold: false,
        allPolicyAllowed: true,
        allExecutable: true,
        blockers: ['Workspace available balance is below the aggregate batch ceiling.'],
        ...overrides,
      },
    });
    const hosted: ServerExtension = {
      id: 'test-hosted-billing',
      getInsufficientBalanceExtras: () => ({
        billingUrl: 'https://opengen.example/billing?workspace=ws-low',
        minTopUpUsd: 5,
        topUpTool: 'create_topup_link',
        hint: 'Call create_topup_link({ amountUsd: 5 }).',
        messageSuffix: 'Call MCP tool create_topup_link({ amountUsd: 5 }).',
      }),
    };
    /** The text beside each reply. Some clients show only this. */
    const texts: string[] = [];
    const check = async (options: {
      estimate: ReturnType<typeof estimateFor>;
      batch?: Record<string, unknown>;
      extensions?: ServerExtension[];
      availableMicros?: number;
      balanceFails?: boolean;
      url?: '/mcp' | '/mcp/readonly';
    }) => {
      const app = await buildApp({
        engine: {
          estimateGeneration: async () => options.estimate,
          estimateGenerationBatch: async () => options.batch,
          getBalance: async () => {
            if (options.balanceFails) throw new Error('balance is unavailable');
            return {
              availableMicros: options.availableMicros ?? 1_100_000,
              reservedMicros: 0,
              currency: 'USD' as const,
            };
          },
        } as unknown as Parameters<typeof buildApp>[0]['engine'],
        publicUrl: 'https://opengen.example',
        apiToken: 'oss-test-bootstrap-token',
        workspaceId: 'ws-low',
        extensions: options.extensions ?? [hosted],
        env: { NODE_ENV: 'test' },
      });
      try {
        const response = await app.inject({
          method: 'POST',
          url: options.url ?? '/mcp',
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            authorization: 'Bearer oss-test-bootstrap-token',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'estimate_cost',
              arguments: options.batch ? { requests: [request, request] } : request,
            },
          },
        });
        const { result } = response.json();
        expect(result.isError).not.toBe(true);
        texts.push(result.content[0].text);
        return result.structuredContent as Record<string, unknown>;
      } finally {
        await app.close();
      }
    };

    it('says how much is missing and names the top-up tool', async () => {
      const estimate = estimateFor(6_000_000);
      expect(await check({ estimate })).toEqual({
        ...estimate,
        fundingRequired: true,
        shortfallMicros: 4_900_000,
        minTopUpUsd: 5,
        topUpTool: 'create_topup_link',
        nextAction:
          'This request can hold up to $6.00 and the workspace has $1.10 available, so it needs $4.90 more. Call create_topup_link with amountUsd 5 directly (never charges; reuses any open $5 link) and share the options or link it returns — Pay $5 directly on Stripe via checkoutUrl and Choose another amount via chooseOtherAmountUrl, or its handoff/status reply (do not link raw /billing).',
      });
    });

    it('puts the price and the next step in the text, not the data again', async () => {
      const single = await check({ estimate: estimateFor(6_000_000) });
      expect(texts.at(-1)).toBe(
        `alibaba/wan-3.0 text-to-video: no route selected, estimated $6.00, maxCostMicros 6000000.\n${single.nextAction}`,
      );
      const batch = await check({ estimate: estimateFor(0), batch: batchOf() });
      expect(texts.at(-1)).toBe(
        [
          '1. alibaba/wan-3.0 text-to-video: no route selected, estimated $0.975, maxCostMicros 975000.',
          '2. alibaba/wan-3.0 text-to-video: no route selected, estimated $0.975, maxCostMicros 975000.',
          '3. alibaba/wan-3.0 text-to-video: no route selected, estimated $9.00, maxCostMicros 9000000.',
          batch.nextAction,
        ].join('\n'),
      );
    });

    it('asks for enough when the smallest top-up would not cover it', async () => {
      const reply = await check({ estimate: estimateFor(20_000_000) });
      expect(reply.shortfallMicros).toBe(18_900_000);
      expect(reply.nextAction).toContain(
        'Call create_topup_link with amountUsd 19 directly (never charges; reuses any open $19 link)',
      );
    });

    it('adds up the managed requests of a batch', async () => {
      const reply = await check({ estimate: estimateFor(0), batch: batchOf() });
      expect(reply).toMatchObject({ shortfallMicros: 850_000, topUpTool: 'create_topup_link' });
      expect(reply.nextAction).toContain('These requests can hold up to $1.95');
    });

    it('offers no top-up when credit would not be enough to run the request', async () => {
      for (const blocked of [{ allPolicyAllowed: false }, { allExecutable: false }]) {
        const batch = batchOf(blocked);
        expect(await check({ estimate: estimateFor(0), batch })).toEqual(batch);
      }
      for (const blocked of [{ policyAllowed: false }, { executableCandidateCount: 0 }]) {
        const estimate = estimateFor(6_000_000, blocked);
        expect(await check({ estimate })).toEqual(estimate);
      }
    });

    it('puts a free offer after the price and the top-up', async () => {
      const freeOffer = {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
        remainingFreeUnits: 1,
      };
      const reply = await check({
        estimate: estimateFor(6_000_000),
        extensions: [
          hosted,
          {
            id: 'test-free-offer',
            getInsufficientBalanceExtras: () => ({
              freeNote: 'You have 1 free image.',
              freeOffer,
            }),
          },
        ],
      });
      expect(reply.freeOffer).toEqual(freeOffer);
      expect(reply.nextAction).toMatch(
        /^This request can hold up to \$6\.00 .*Call create_topup_link .* You have 1 free image\.$/,
      );
    });

    it('gives the billing page when there is no top-up tool', async () => {
      const billingUrl = 'https://opengen.example/billing?workspace=ws-low';
      const reply = await check({
        estimate: estimateFor(6_000_000),
        extensions: [
          {
            id: 'test-billing-page',
            getInsufficientBalanceExtras: () => ({ billingUrl, minTopUpUsd: 5 }),
          },
        ],
      });
      expect(reply.billingUrl).toBe(billingUrl);
      expect(reply).not.toHaveProperty('topUpTool');
      expect(reply.nextAction).toContain(`Add $5 or more at ${billingUrl}.`);
    });

    it('still names the top-up tool when the balance cannot be read', async () => {
      const reply = await check({ estimate: estimateFor(6_000_000), balanceFails: true });
      expect(reply).toMatchObject({ fundingRequired: true, topUpTool: 'create_topup_link' });
      expect(reply).not.toHaveProperty('shortfallMicros');
      expect(reply.nextAction).toBe(
        'The workspace has too little credit for this request. Call create_topup_link with amountUsd 5 directly (never charges; reuses any open $5 link) and share the options or link it returns — Pay $5 directly on Stripe via checkoutUrl and Choose another amount via chooseOtherAmountUrl, or its handoff/status reply (do not link raw /billing).',
      );
    });

    it('adds nothing when credit is not what stops the request', async () => {
      for (const options of [
        { estimate: estimateFor(975_000, { sufficientBalance: true, blockers: [] }) },
        { estimate: estimateFor(0, { sufficientBalance: true, blockers: [] }) },
        { estimate: estimateFor(975_000, { billingMode: 'byok', sufficientBalance: null }) },
        { estimate: estimateFor(6_000_000, { hasActiveBillingHold: true }) },
        { estimate: estimateFor(6_000_000), extensions: [] },
        { estimate: estimateFor(6_000_000), url: '/mcp/readonly' as const },
      ]) {
        expect(await check(options)).toEqual(options.estimate);
      }
    });
  });

  it('registers and forwards /auth/billing-handoff and forwards User-Agent on /auth/login', async () => {
    expect(registeredBackendPath('/auth/billing-handoff?t=og_bh_test', 'GET')).toBe(true);
    expect(registeredBackendPath('/auth/billing-handoff', 'POST')).toBe(true);
    expect(registeredBackendPath('/auth/billing-handoff', 'DELETE')).toBe(false);

    const seen: Array<{
      url: string;
      method: string;
      ua: string | null;
      contentType: string | null;
    }> = [];
    const forwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://api.opengen.example' },
      request: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        seen.push({
          url: String(input),
          method: init?.method ?? 'GET',
          ua: headers.get('user-agent'),
          contentType: headers.get('content-type'),
        });
        return new Response('<html>ok</html>', {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'",
          },
        });
      }) as unknown as typeof fetch,
    });

    const claudeUa = 'Mozilla/5.0 AppleWebKit/537.36 Claude/0.9.1 Electron/34.0.0';
    const loginRes = await forwarder(
      new Request('https://opengen.example/auth/login?returnTo=%2Fbilling', {
        method: 'GET',
        headers: { 'user-agent': claudeUa },
      }),
      '/auth/login?returnTo=%2Fbilling',
    );
    expect(loginRes.status).toBe(200);
    expect(seen[0]).toMatchObject({
      url: 'https://api.opengen.example/auth/login?returnTo=%2Fbilling',
      method: 'GET',
      ua: claudeUa,
    });

    const handoffPost = await forwarder(
      new Request('https://opengen.example/auth/billing-handoff', {
        method: 'POST',
        headers: {
          'user-agent': claudeUa,
          origin: 'https://opengen.example',
          'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
        },
        body: 'token=og_bh_abc&csrf=xyz',
      }),
      '/auth/billing-handoff',
    );
    expect(handoffPost.status).toBe(200);
    expect(seen[1]).toMatchObject({
      url: 'https://api.opengen.example/auth/billing-handoff',
      method: 'POST',
      ua: claudeUa,
      contentType: 'application/x-www-form-urlencoded; charset=utf-8',
    });

    // Known crawlers are blocked before reaching upstream on /auth/billing-handoff.
    const crawlerRes = await forwarder(
      new Request('https://opengen.example/auth/billing-handoff?t=og_bh_test', {
        method: 'GET',
        headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      }),
      '/auth/billing-handoff?t=og_bh_test',
    );
    expect(crawlerRes.status).toBe(403);
    expect(seen).toHaveLength(2);
  });

  it('registers and forwards GET /billing/pay/:token without cookies/auth, strips query params, blocks crawlers, and forwards 303 redirects with no-referrer', async () => {
    expect(registeredBackendPath('/billing/pay/og_bp_test_token_123456', 'GET')).toBe(true);
    expect(registeredBackendPath('/billing/pay/og_bp_test_token_123456', 'HEAD')).toBe(false);
    expect(registeredBackendPath('/billing/pay/og_bp_test_token_123456', 'POST')).toBe(false);
    expect(registeredBackendPath('/billing/pay/og_bp_test_token_123456', 'DELETE')).toBe(false);
    expect(registeredBackendPath('/billing/pay/a/b', 'GET')).toBe(false);
    expect(registeredBackendPath('/billing/pay/..', 'GET')).toBe(false);
    expect(isBypassedPath('/billing/pay/og_bp_test_token_123456')).toBe(true);

    const seen: Array<{
      url: string;
      method: string;
      ua: string | null;
      cookie: string | null;
      authorization: string | null;
      secPurpose: string | null;
      clientIpProof: string | null;
    }> = [];
    const forwarder = createForwarder({
      env: {
        MEDIA_ROUTER_API_URL: 'https://api.opengen.example',
        OPENGEN_PROXY_CLIENT_SECRET: 's'.repeat(48),
      },
      clientIp: '203.0.113.42',
      request: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        seen.push({
          url: String(input),
          method: init?.method ?? 'GET',
          ua: headers.get('user-agent'),
          cookie: headers.get('cookie'),
          authorization: headers.get('authorization'),
          secPurpose: headers.get('sec-purpose'),
          clientIpProof: headers.get('x-opengen-client-ip-proof'),
        });
        return new Response(null, {
          status: 303,
          headers: {
            location: 'https://checkout.stripe.com/c/pay/cs_live_test_123',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'x-robots-tag': 'noindex, nofollow',
            'set-cookie': 'should_not_forward=1; Path=/',
          },
        });
      }) as unknown as typeof fetch,
    });

    const claudeUa = 'Mozilla/5.0 AppleWebKit/537.36 Claude/0.9.1 Electron/34.0.0';
    const res = await forwarder(
      new Request(
        'https://opengen.example/billing/pay/og_bp_test_token_123456?utm_source=chatgpt.com',
        {
          method: 'GET',
          headers: {
            'user-agent': claudeUa,
            cookie: 'og_session=secret',
            authorization: 'Bearer secret',
            'sec-purpose': 'none',
          },
        },
      ),
      '/billing/pay/og_bp_test_token_123456?utm_source=chatgpt.com',
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://checkout.stripe.com/c/pay/cs_live_test_123');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      url: 'https://api.opengen.example/billing/pay/og_bp_test_token_123456',
      method: 'GET',
      ua: claudeUa,
      cookie: null,
      authorization: null,
      secPurpose: 'none',
    });
    expect(seen[0]!.clientIpProof).toMatch(/^v1\.\d+\./);

    const crawlerRes = await forwarder(
      new Request('https://opengen.example/billing/pay/og_bp_test_token_123456', {
        method: 'GET',
        headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      }),
      '/billing/pay/og_bp_test_token_123456',
    );
    expect(crawlerRes.status).toBe(403);
    expect(seen).toHaveLength(1);

    const headRes = billingPayHead();
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get('allow')).toBe('GET');
    expect(headRes.headers.get('cache-control')).toBe('no-store');
    expect(headRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'scoped browser session SQL & HTTP isolation',
  () => {
    it('keeps read-only scoped browser sessions locked to a single workspace and blocks privileged mutations', async () => {
      const engine = createEngine({
        databaseUrl: process.env.TEST_DATABASE_URL!,
        publicUrl: 'https://opengen.example',
      });
      await engine.initialize();
      const app = await buildApp({
        engine,
        publicUrl: 'https://opengen.example',
        env: { NODE_ENV: 'test', MR_SESSION_SECRET: 's'.repeat(32) },
      });
      try {
        const sub = `sub-alice-${randomUUID()}`;
        const owner = await engine.accounts.identity('https://accounts.google.com', sub);
        expect(owner.membershipId).toBeTruthy();
        expect(owner.scopes).toContain('generate');
        expect(owner.scopes).toContain('keys:write');

        // Normal browser session can switch workspaces.
        const normalToken = await engine.accounts.createSession(owner);
        const normalSessionRes = await app.inject({
          method: 'GET',
          url: '/v1/session',
          headers: { cookie: `og_session=${normalToken}` },
        });
        expect(normalSessionRes.statusCode).toBe(200);
        expect(normalSessionRes.json()).toMatchObject({
          authenticated: true,
          workspaceId: owner.workspaceId,
          canSwitchWorkspace: true,
        });

        // Create a second workspace with active membership for Alice so we can verify switch blocking.
        const otherWs = `team-${randomUUID()}`;
        await engine.ensureWorkspace(otherWs, 0);
        await engine.accounts.pool.query(
          `INSERT INTO mr_memberships(id,workspace_id,issuer,subject,role,accepted_at)
           VALUES($1,$2,$3,$4,'admin',now())`,
          [randomUUID(), otherWs, 'https://accounts.google.com', sub],
        );

        // Reject non-read scopes so scoped browser sessions can never widen to unrestricted sessions.
        await expect(
          engine.accounts.createScopedBrowserSession({
            workspaceId: owner.workspaceId,
            membershipId: owner.membershipId!,
            identity: owner.identity!,
            scopes: ['read', 'generate'],
          }),
        ).rejects.toMatchObject({ statusCode: 403 });

        // Issue a strictly read-scoped billing handoff browser session.
        const scoped = await engine.accounts.createScopedBrowserSession({
          workspaceId: owner.workspaceId,
          membershipId: owner.membershipId!,
          identity: owner.identity!,
          scopes: ['read'],
          ttlSeconds: 1800,
          name: 'Billing handoff',
        });
        expect(scoped.principal.keyKind).toBe('browser');
        expect(scoped.principal.role).toBe('admin');
        expect(scoped.principal.scopes).toEqual(['read']);

        // Re-reading from DB via session() and revalidateGovernanceAuthority() MUST NOT widen scopes.
        const loaded = await engine.accounts.session(scoped.token);
        expect(loaded).toMatchObject({
          workspaceId: owner.workspaceId,
          keyKind: 'browser',
          role: 'admin',
          scopes: ['read'],
        });
        const client = await engine.accounts.pool.connect();
        try {
          await client.query('BEGIN');
          const revalidated = await revalidateGovernanceAuthority(client, loaded!, 'read');
          expect(revalidated.scopes).toEqual(['read']);
          await expect(
            revalidateGovernanceAuthority(client, loaded!, 'generate'),
          ).rejects.toMatchObject({ statusCode: 403 });
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }

        const cookieHeader = { cookie: `og_session=${scoped.token}` };
        const originHeaders = {
          ...cookieHeader,
          origin: 'https://opengen.example',
        };

        // Session + balance work cleanly.
        const sessionRes = await app.inject({
          method: 'GET',
          url: '/v1/session',
          headers: cookieHeader,
        });
        expect(sessionRes.statusCode).toBe(200);
        expect(sessionRes.json()).toMatchObject({
          authenticated: true,
          workspaceId: owner.workspaceId,
          scopes: ['read'],
          role: 'admin',
          canSwitchWorkspace: false,
        });

        const balanceRes = await app.inject({
          method: 'GET',
          url: '/v1/balance',
          headers: cookieHeader,
        });
        expect(balanceRes.statusCode).toBe(200);

        // Workspace discovery must stay limited to the single locked workspace (no cross-workspace leak).
        const workspacesRes = await app.inject({
          method: 'GET',
          url: '/v1/workspaces',
          headers: cookieHeader,
        });
        expect(workspacesRes.statusCode).toBe(200);
        expect(workspacesRes.json().data.map((w: { id: string }) => w.id)).toEqual([
          owner.workspaceId,
        ]);

        // Privileged mutations and spend MUST be denied (403).
        expect(
          (await app.inject({ method: 'GET', url: '/v1/keys', headers: cookieHeader })).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/keys',
              headers: originHeaders,
              payload: { name: 'should-fail', scopes: ['read'] },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (await app.inject({ method: 'GET', url: '/v1/connections', headers: cookieHeader }))
            .statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/policies',
              headers: originHeaders,
              payload: { name: 'should-fail', policy: {} },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/generations',
              headers: originHeaders,
              payload: {
                modelId: 'google/nano-banana-2',
                operation: 'text-to-image',
                input: { prompt: 'hello' },
              },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/session/workspace',
              headers: originHeaders,
              payload: { workspaceId: otherWs },
            })
          ).statusCode,
        ).toBe(403);

        // MCP OAuth consent MUST also be denied for a read-only scoped browser session.
        const registered = await engine.mcpOAuth.registerClient(
          {
            clientName: 'Test Client',
            redirectUris: ['http://127.0.0.1:4321/cb'],
          },
          '127.0.0.1',
        );
        const challenge = createHash('sha256').update('v'.repeat(43)).digest('base64url');
        const authReq = await engine.mcpOAuth.beginAuthorization(
          {
            clientId: registered.client_id,
            redirectUri: 'http://127.0.0.1:4321/cb',
            responseType: 'code',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
            scope: 'read',
          },
          '127.0.0.1',
        );
        await expect(engine.mcpOAuth.consentView(authReq.requestId, loaded!)).rejects.toMatchObject(
          { statusCode: 403 },
        );
        await expect(
          engine.mcpOAuth.approve(authReq.requestId, loaded!, owner.workspaceId, ['read'], true),
        ).rejects.toMatchObject({ statusCode: 403 });
      } finally {
        await app.close();
        await engine.close();
      }
    });
  },
);
