import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  canonicalizeGenerationResolution,
  generationSchema,
  normalizeGenerationInputRaw,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import { createEngine, type ProviderAdapter } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { privateStorageFixture } from './helpers/private-storage.js';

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

describe('Generation capability canonicalization & MCP estimate_cost id alias', () => {
  it('canonicalizes resolution, quality, and aspectRatio casing while preserving invalid errors and ZodObject OpenAPI shape', () => {
    expect(canonicalizeGenerationResolution('minimax/h3', 'text-to-video', '768P')).toBe('768p');
    expect(canonicalizeGenerationResolution('minimax/h3', 'text-to-video', ' 2k ')).toBe('2K');
    expect(canonicalizeGenerationResolution('google/nano-banana-3', 'text-to-image', '2k')).toBe(
      '2K',
    );
    expect(
      canonicalizeGenerationResolution('bytedance/seedance-2.5', 'text-to-video', '720P'),
    ).toBe('720p');
    // Unsupported resolutions remain unchanged so unsupported_resolution reports exact received value.
    expect(canonicalizeGenerationResolution('minimax/h3', 'text-to-video', '1080P')).toBe('1080P');

    const normalizedImage = parseGenerationRequest({
      modelId: 'openai/gpt-image-2.5-flare',
      operation: 'text-to-image',
      input: {
        prompt: 'Studio ceramic mug',
        resolution: ' 2k ',
        quality: 'High',
        aspectRatio: ' 16:9 ',
      },
    });
    expect(normalizedImage.input).toMatchObject({
      resolution: '2K',
      quality: 'high',
      aspectRatio: '16:9',
    });

    const normalizedAuto = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'text-to-image',
      input: {
        prompt: 'Ceramic vase',
        resolution: '4k',
        aspectRatio: 'Auto',
      },
    });
    expect(normalizedAuto.input).toMatchObject({
      resolution: '4K',
      aspectRatio: 'auto',
    });

    // Models that do not support "auto" aspectRatio still reject "Auto".
    expect(() =>
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic mug', aspectRatio: 'Auto' },
      }),
    ).toThrow();

    // Non-object and unknown model/operation pass through untouched.
    expect(normalizeGenerationInputRaw(null)).toBeNull();
    const unknownOp = {
      modelId: 'minimax/h3',
      operation: 'not-a-real-operation',
      input: { resolution: '768P' },
    };
    expect(normalizeGenerationInputRaw(unknownOp)).toBe(unknownOp);

    // generationSchema must remain a pure ZodObject compatible with .shape and z.toJSONSchema().
    expect(generationSchema.shape.operation).toBeDefined();
    expect(z.toJSONSchema(generationSchema)).toMatchObject({ type: 'object' });
  });

  it('normalizes resolution/quality/aspectRatio casing across REST estimate, batch estimate, and MCP estimate_cost (with id alias)', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });

    const callReadonly = async (args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'estimate_cost', arguments: args },
        },
      });
      expect(response.statusCode).toBe(200);
      return response.json().result;
    };

    try {
      // 1. REST single estimate: 768P matches canonical 768p on minimax/h3.
      const canonicalRest = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: {
          modelId: 'minimax/h3',
          operation: 'text-to-video',
          input: { prompt: 'Ocean waves at dawn', resolution: '768p', duration: 5 },
        },
      });
      const mixedCaseRest = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: {
          modelId: 'minimax/h3',
          operation: 'text-to-video',
          input: { prompt: 'Ocean waves at dawn', resolution: '768P', duration: 5 },
        },
      });
      expect(canonicalRest.statusCode).toBe(200);
      expect(mixedCaseRest.statusCode).toBe(200);
      expect(mixedCaseRest.json().recommendedMaxCostMicros).toBe(
        canonicalRest.json().recommendedMaxCostMicros,
      );
      expect(mixedCaseRest.json().estimatedCostMicros).toBe(
        canonicalRest.json().estimatedCostMicros,
      );

      // 2. REST batch estimate with mixed casing.
      const batchRest = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: {
          requests: [
            {
              modelId: 'minimax/h3',
              operation: 'text-to-video',
              input: { prompt: 'Shot 1', resolution: '768P', duration: 5 },
            },
            {
              modelId: 'google/nano-banana-3',
              operation: 'text-to-image',
              input: { prompt: 'Shot 2', resolution: '2k' },
            },
          ],
        },
      });
      expect(batchRest.statusCode).toBe(200);
      expect(batchRest.json().estimates).toHaveLength(2);

      // 3. MCP estimate_cost single-request mode accepts id alias + case-insensitive resolution.
      const mcpById = await callReadonly({
        id: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves at dawn', resolution: '768P', duration: 5 },
      });
      expect(mcpById.isError).not.toBe(true);
      expect(mcpById.structuredContent.recommendedMaxCostMicros).toBe(
        canonicalRest.json().recommendedMaxCostMicros,
      );

      // Identical id + modelId is accepted (matching get_model).
      const mcpSameBoth = await callReadonly({
        id: 'google/nano-banana-3',
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic vase', resolution: '2k' },
      });
      expect(mcpSameBoth.isError).not.toBe(true);

      // 4. MCP estimate_cost batch mode accepts per-item id alias + case-insensitive resolution.
      const mcpBatchById = await callReadonly({
        requests: [
          {
            id: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 1', resolution: '768P', duration: 5 },
          },
          {
            id: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Shot 2', resolution: '720P', duration: 5 },
          },
        ],
      });
      expect(mcpBatchById.isError).not.toBe(true);
      expect(mcpBatchById.structuredContent.estimates).toHaveLength(2);

      // 5. Validation & error guardrails for id alias and truly unsupported resolutions.
      const assertPlainTextError = (
        callResult: {
          isError?: boolean;
          content: Array<{ type: string; text: string }>;
          structuredContent: { error: { code: string; message: string } };
        },
        expectedCode: string,
      ) => {
        expect(callResult.isError).toBe(true);
        expect(callResult.structuredContent.error.code).toBe(expectedCode);
        const text = callResult.content[0]?.text ?? '';
        expect(text).toContain(callResult.structuredContent.error.message);
        expect(text).not.toMatch(/^\s*\{/);
      };

      const conflictingTop = await callReadonly({
        id: 'minimax/h3',
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Conflict' },
      });
      assertPlainTextError(conflictingTop, 'invalid_request');

      const blankTopId = await callReadonly({
        id: '   ',
        operation: 'text-to-image',
        input: { prompt: 'Blank top id' },
      });
      assertPlainTextError(blankTopId, 'invalid_request');
      expect(blankTopId.content[0].text).toBe('id must be a non-empty string.');

      const mixedBatchAndId = await callReadonly({
        id: 'minimax/h3',
        requests: [
          {
            modelId: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 1', resolution: '768p', duration: 5 },
          },
        ],
      });
      assertPlainTextError(mixedBatchAndId, 'invalid_request');

      const conflictingBatchItem = await callReadonly({
        requests: [
          {
            id: 'minimax/h3',
            modelId: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Conflict' },
          },
        ],
      });
      assertPlainTextError(conflictingBatchItem, 'invalid_request');
      expect(conflictingBatchItem.structuredContent.error.message).toContain('requests[0]');

      const blankBatchId = await callReadonly({
        requests: [
          {
            id: '   ',
            operation: 'text-to-image',
            input: { prompt: 'Blank' },
          },
        ],
      });
      assertPlainTextError(blankBatchId, 'invalid_request');
      expect(blankBatchId.structuredContent.error.message).toContain('requests[0].id');

      // Partial single-request with id still produces model-specific validation hints and plain-text summary.
      const partialById = await callReadonly({ id: 'minimax/h3' });
      assertPlainTextError(partialById, 'invalid_request');
      expect(partialById.structuredContent.error).toMatchObject({
        code: 'invalid_request',
        supportedOperations: expect.arrayContaining(['text-to-video']),
      });

      // Truly unsupported resolution on minimax/h3 still returns unsupported_resolution.
      const badResolution = await callReadonly({
        id: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Invalid res', resolution: '1080P', duration: 5 },
      });
      expect(badResolution.isError).toBe(true);
      expect(badResolution.structuredContent.error).toMatchObject({
        code: 'invalid_generation',
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: 'unsupported_resolution',
            received: '1080P',
          }),
        ]),
      });

      // In a batch the reply names the wrong request, and explains that one and not the first.
      const badSecond = await callReadonly({
        requests: [
          {
            modelId: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Shot 1', resolution: '2K' },
          },
          {
            modelId: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 2', resolution: '1080p', duration: 5 },
          },
        ],
      });
      expect(badSecond.isError).toBe(true);
      expect(badSecond.structuredContent.error.issues[0]).toMatchObject({
        code: 'unsupported_resolution',
        field: 'requests[1].input.resolution',
      });
      expect(badSecond.structuredContent.error.message).toContain('requests[1].input.resolution');
      expect(badSecond.structuredContent.error.hint).toContain('minimax/h3');
      expect(badSecond.structuredContent.error.hint).not.toContain('google/nano-banana-3');
      expect(badSecond.structuredContent.error.allowedValues.resolution).toContain('768p');

      // The same words as over REST.
      const badSecondRest = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: {
          requests: [
            {
              modelId: 'google/nano-banana-3',
              operation: 'text-to-image',
              input: { prompt: 'Shot 1', resolution: '2K' },
            },
            {
              modelId: 'minimax/h3',
              operation: 'text-to-video',
              input: { prompt: 'Shot 2', resolution: '1080p', duration: 5 },
            },
          ],
        },
      });
      expect(badSecondRest.json().error.issues).toEqual(badSecond.structuredContent.error.issues);

      // A key that no model knows is found in its request too.
      const unknownKey = await callReadonly({
        requests: [
          {
            modelId: 'google/nano-banana-3',
            operation: 'text-to-image',
            input: { prompt: 'Shot 1' },
          },
          {
            modelId: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 2', notAField: true },
          },
        ],
      });
      expect(unknownKey.structuredContent.error.issues[0].field).toBe(
        'requests[1].input.notAField',
      );
      expect(unknownKey.structuredContent.error.hint).toContain('minimax/h3');

      // So does a request that is well formed but that no route can take.
      const shot = {
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Shot' },
      };
      for (const wrong of [{ routeId: 'nope' }, { routing: { providerIds: ['nope'] } }]) {
        const noRoute = await callReadonly({ requests: [shot, { ...shot, ...wrong }] });
        expect(noRoute.isError).toBe(true);
        expect(noRoute.structuredContent.error.message).toMatch(/\(requests\[1\]\)$/);
      }
    } finally {
      await app.close();
    }
  });

  it('lists only the values that this exact request may use', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.example', env: { NODE_ENV: 'test' } });
    const image = { url: 'https://assets.example.invalid/frame.png' };
    const video = { url: 'https://assets.example.invalid/clip.mp4' };
    const refuse = async (payload: object) => {
      const response = await app.inject({ method: 'POST', url: '/v1/pricing/estimate', payload });
      expect(response.statusCode).toBe(400);
      return response.json().error;
    };
    try {
      for (const [operation, media] of [
        ['video-extend', { sourceVideo: video }],
        ['image-to-video', { firstFrame: image, lastFrame: image }],
      ] as const) {
        const error = await refuse({
          modelId: 'google/gemini-omni-1.2-flash',
          operation,
          input: { prompt: 'Slow push in', duration: 12, ...media },
        });
        expect(error.issues[0], operation).toMatchObject({
          code: 'unsupported_duration',
          limit: '3–10',
        });
        expect(error.allowedValues.duration, operation).toMatch(/^3–10s/);
        expect(error.hint, operation).not.toContain('15s');
      }
      // Without an end frame the longer range is right.
      const plain = await refuse({
        modelId: 'google/gemini-omni-1.2-flash',
        operation: 'image-to-video',
        input: { prompt: 'Slow push in', duration: 40, firstFrame: image },
      });
      expect(plain.allowedValues.duration).toMatch(/^3–15s/);

      const grok = await refuse({
        modelId: 'xai/grok-imagine-video-1.5',
        operation: 'reference-to-video',
        input: {
          prompt: 'A walk through the market',
          resolution: '1080p',
          references: [{ type: 'image', asset: image }],
        },
      });
      const resolutionIssue = grok.issues.find(
        ({ field }: { field: string }) => field === 'input.resolution',
      );
      expect(resolutionIssue).toMatchObject({ received: '1080p' });
      expect(resolutionIssue.limit).toContain('720p');
      expect(resolutionIssue.limit).not.toContain('1080p');
      expect(grok.allowedValues.resolution).toContain('720p');
      expect(grok.allowedValues.resolution).not.toContain('1080p');

      const draft = await refuse({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { draftJobId: randomUUID(), resolution: '720p' },
      });
      // The draft decides everything else, so no length or ratio is on offer.
      expect(draft.allowedValues).toEqual({ resolution: ['1080p'] });
      expect(draft.issues).toHaveLength(1);

      for (const modelId of ['bytedance/seedance-2.5', 'kling/kling-4.5-preview']) {
        // Without a resolution the model's usual one counts, which a draft cannot use either.
        for (const resolution of ['1080p', undefined]) {
          const newDraft = await refuse({
            modelId,
            operation: 'text-to-video',
            input: { prompt: 'Slow push in', draft: true, resolution },
          });
          expect(newDraft.allowedValues.resolution, modelId).toEqual(['480p']);
          expect(newDraft.allowedValues.duration, modelId).toBeTruthy();
          expect(newDraft.issues, modelId).toHaveLength(1);
          expect(newDraft.issues[0].message, modelId).toContain('Set input.resolution to 480p');
        }
      }
    } finally {
      await app.close();
    }
  });

  it('canonicalizes mixed-case resolution on managed MCP generate and REST /v1/generations with exact managed hold', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const submittedResolutions: string[] = [];

    const PNG_1X1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
      'base64',
    );
    const googleAdapter: ProviderAdapter = {
      id: 'google',
      isConfigured: (route) => route.adapter === 'google',
      submit: async (ctx) => {
        submittedResolutions.push(String(ctx.input.input.resolution));
        return { upstreamId: `google-${randomUUID()}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 100_000,
        outputs: [
          {
            url: 'https://google.example.com/out.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '22'.repeat(32),
      storage,
      publicUrl: 'https://opengen.example',
      adapters: [googleAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });
    await engine.initialize();
    const ws = `ws-canon-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 1_000_000);
    const apiKey = await engine.accounts.createKey(ws, {
      name: 'Generate key',
      scopes: ['read', 'generate'],
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });

    try {
      // The signed-in batch estimate prices each request on its own, and names the wrong one too.
      const shot = {
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Shot' },
        billing: 'managed',
      };
      const signedInBatch = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${apiKey.token}`,
        },
        payload: {
          jsonrpc: '2.0',
          id: 0,
          method: 'tools/call',
          params: {
            name: 'estimate_cost',
            arguments: { requests: [shot, { ...shot, routeId: 'nope' }] },
          },
        },
      });
      expect(signedInBatch.json().result.isError).toBe(true);
      expect(signedInBatch.json().result.structuredContent.error.message).toMatch(
        /\(requests\[1\]\)$/,
      );

      const mcpGenerate = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${apiKey.token}`,
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'generate',
            arguments: {
              modelId: 'google/nano-banana-3',
              operation: 'text-to-image',
              input: { prompt: 'Glass prism on walnut desk', resolution: '2k' },
              billing: 'managed',
              routing: { providerIds: ['google'] },
              idempotencyKey: `mcp-canon-${randomUUID()}`,
            },
          },
        },
      });
      expect(mcpGenerate.statusCode).toBe(200);
      const genResult = mcpGenerate.json().result;
      expect(genResult.isError).not.toBe(true);
      expect(genResult.structuredContent.input.input.resolution).toBe('2K');
      expect(genResult.structuredContent.reservedMicros).toBeGreaterThan(0);

      await engine.workOnce();
      expect(submittedResolutions).toEqual(['2K']);

      const restGenerate = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey.token}`,
          'idempotency-key': `rest-canon-${randomUUID()}`,
        },
        payload: {
          modelId: 'google/nano-banana-3',
          operation: 'text-to-image',
          input: { prompt: 'Glass prism on walnut desk', resolution: '4k', aspectRatio: ' 16:9 ' },
          billing: 'managed',
          routing: { providerIds: ['google'] },
        },
      });
      expect(restGenerate.statusCode).toBe(202);
      expect(restGenerate.json().input.input).toMatchObject({
        resolution: '4K',
        aspectRatio: '16:9',
      });
      expect(restGenerate.json().reservedMicros).toBeGreaterThan(0);

      for (let i = 0; i < 6 && submittedResolutions.length < 2; i += 1) {
        await engine.workOnce();
      }
      expect(submittedResolutions).toEqual(['2K', '4K']);
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});
