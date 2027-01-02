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

  it('canonicalizes duration strings, outputFormat/codec/enum casing, resolution without p, aspectRatio separators, size strings, and operation underscores', () => {
    const normalizedVideo = parseGenerationRequest({
      modelId: ' bytedance/seedance-2.5 ',
      operation: 'text_to_video',
      input: {
        prompt: 'Golden hour coastline',
        duration: '5s',
        resolution: '720',
        aspectRatio: '16x9',
        codec: 'h264',
        bitrateMode: 'Standard',
      },
    });
    expect(normalizedVideo.modelId).toBe('bytedance/seedance-2.5');
    expect(normalizedVideo.operation).toBe('text-to-video');
    expect(normalizedVideo.input).toMatchObject({
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      codec: 'H264',
      bitrateMode: 'standard',
    });

    const normalizedAutoDuration = parseGenerationRequest({
      modelId: 'bytedance/seedance-2.5',
      operation: 'Text-to-Video',
      input: { prompt: 'Ocean mist', duration: ' Auto ', aspectRatio: '16/9' },
    });
    expect(normalizedAutoDuration.input).toMatchObject({
      duration: 'auto',
      aspectRatio: '16:9',
    });

    const normalizedImage = parseGenerationRequest({
      modelId: 'openai/gpt-image-2.5-flare',
      operation: 'text_to_image',
      input: {
        prompt: 'Ceramic bowl',
        size: '1024x1024',
        outputFormat: 'JPG',
        background: 'Opaque',
        quality: 'High',
      },
    });
    expect(normalizedImage.input).toMatchObject({
      size: { width: 1024, height: 1024 },
      outputFormat: 'jpeg',
      background: 'opaque',
      quality: 'high',
    });

    // Legacy canonical alias fal/h3-max also canonicalizes resolution casing cleanly.
    const normalizedAlias = parseGenerationRequest({
      modelId: ' fal/h3-max ',
      operation: 'text-to-video',
      input: { prompt: 'Cloud timelapse', resolution: '768P', duration: '6 seconds' },
    });
    expect(normalizedAlias.modelId).toBe('minimax/h3-max');
    expect(normalizedAlias.input).toMatchObject({ resolution: '768p', duration: 6 });

    // Unsupported numeric resolution without "p" stays rejected with exact received value.
    expect(() =>
      parseGenerationRequest({
        modelId: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Test', resolution: '1080', duration: 5 },
      }),
    ).toThrow(/received: 1080/);
  });

  it('reduces MCP estimate_cost errors via catalog aliases, routeId-only quotes, dry-run text defaults, actionable route_model_mismatch, and multi-variant get_model labels', async () => {
    const telemetryEvents: Array<{ name: string; properties?: Record<string, unknown> }> = [];
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      extensions: [
        {
          id: 'telemetry-capture',
          onTelemetryEvent: (event) => telemetryEvents.push(event),
        },
      ],
    });

    const callReadonly = async (name: string, args: Record<string, unknown>) => {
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
          params: { name, arguments: args },
        },
      });
      expect(response.statusCode).toBe(200);
      return response.json().result;
    };

    try {
      // 1. Confirmed exact catalog aliases work on estimate_cost (single & batch), and success text is compact plain text.
      const byAlias = await callReadonly('estimate_cost', {
        modelId: 'gpt-image-2',
        operation: 'text-to-image',
        input: { resolution: '1K' },
      });
      expect(byAlias.isError).not.toBe(true);
      expect(byAlias.structuredContent.modelId).toBe('openai/gpt-image-2');
      expect(byAlias.content[0].text).not.toMatch(/^\s*\{/);
      expect(byAlias.content[0].text).toContain('openai/gpt-image-2 text-to-image');

      // 2. Omitted input on fixed-price text operation succeeds as a default dry-run quote.
      const defaultQuote = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.6',
        operation: 'text-to-video',
      });
      expect(defaultQuote.isError).not.toBe(true);
      expect(defaultQuote.structuredContent.modelId).toBe('bytedance/seedance-2.6');
      expect(defaultQuote.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);

      // 2b. Single-request MCP normalizes underscore/mixed-case operation spellings before enum validation.
      const underscoreOp = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.6',
        operation: 'text_to_video',
        input: { duration: '5s', resolution: '720' },
      });
      expect(underscoreOp.isError).not.toBe(true);
      expect(underscoreOp.structuredContent.operation).toBe('text-to-video');

      const mixedCaseOp = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'Text-to-Image',
        input: { resolution: '2k' },
      });
      expect(mixedCaseOp.isError).not.toBe(true);
      expect(mixedCaseOp.structuredContent.operation).toBe('text-to-image');

      // Explicit empty prompt still fails validation (never masks deliberate empty prompts), and TTS still requires prompt.
      const emptyPrompt = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: { prompt: '' },
      });
      expect(emptyPrompt.isError).toBe(true);
      expect(emptyPrompt.structuredContent.error.code).toBe('invalid_generation');

      const ttsNoPrompt = await callReadonly('estimate_cost', {
        modelId: 'minimax/speech-2.8-hd',
        operation: 'text-to-speech',
        input: {},
      });
      expect(ttsNoPrompt.isError).toBe(true);
      expect(ttsNoPrompt.structuredContent.error.code).toBe('invalid_generation');

      // 3. routeId-only estimate_cost infers modelId and emits resolved model_id telemetry.
      telemetryEvents.length = 0;
      const byRouteOnly = await callReadonly('estimate_cost', {
        routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
        operation: 'text-to-video',
        input: { duration: '5s', resolution: '720' },
      });
      expect(byRouteOnly.isError).not.toBe(true);
      expect(byRouteOnly.structuredContent.modelId).toBe('bytedance/seedance-2.5');
      expect(
        byRouteOnly.structuredContent.candidates.map((c: { routeId: string }) => c.routeId),
      ).toEqual(['byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5']);
      expect(telemetryEvents[0]?.properties?.model_id).toBe('bytedance/seedance-2.5');

      // 4. Multi-variant series ID is never guessed; hint lists exact variants clearly.
      const seriesAttempt = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic cup' },
      });
      expect(seriesAttempt.isError).toBe(true);
      expect(seriesAttempt.structuredContent.error.hint).toContain('openai/gpt-image-2.5-sunburst');
      expect(seriesAttempt.structuredContent.error.hint).toContain('openai/gpt-image-2.5-flare');

      // 5. get_model on a multi-variant series includes each route's modelId to prevent route_model_mismatch.
      const seriesModel = await callReadonly('get_model', { id: 'openai/gpt-image-2.5' });
      expect(seriesModel.isError).not.toBe(true);
      expect(seriesModel.content[0].text).toContain('`openai/gpt-image-2.5-sunburst`');
      expect(seriesModel.content[0].text).toContain('`openai/gpt-image-2.5-flare`');

      // 6. route_model_mismatch returns actionable plain-text recovery with routeModelId & validRouteIds (REST + MCP).
      const mismatchPayload = {
        modelId: 'openai/gpt-image-2.5-sunburst',
        routeId: 'fal-undisclosed/openai-gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic cup' },
      };
      const restMismatch = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: mismatchPayload,
      });
      expect(restMismatch.statusCode).toBe(400);
      expect(restMismatch.json().error).toMatchObject({
        code: 'route_model_mismatch',
        routeModelId: 'openai/gpt-image-2.5-flare',
        validRouteIds: expect.arrayContaining(['openai-undisclosed/openai-gpt-image-2.5-sunburst']),
      });

      const mcpMismatch = await callReadonly('estimate_cost', mismatchPayload);
      expect(mcpMismatch.isError).toBe(true);
      expect(mcpMismatch.structuredContent.error).toMatchObject({
        code: 'route_model_mismatch',
        routeModelId: 'openai/gpt-image-2.5-flare',
        validRouteIds: expect.arrayContaining(['openai-undisclosed/openai-gpt-image-2.5-sunburst']),
      });
      expect(mcpMismatch.content[0].text).not.toMatch(/^\s*\{/);
      expect(mcpMismatch.content[0].text).toContain('Omit routeId to compare all routes');

      // 7. Missing required media on high-variance dry-run estimate_cost surfaces placeholder URL guidance.
      const missingSourceVideo = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'video-edit',
        input: { prompt: 'Gentle pan' },
      });
      expect(missingSourceVideo.isError).toBe(true);
      expect(missingSourceVideo.structuredContent.error.hint).toContain('placeholder HTTPS URL');

      // 8. Snake_case LLM aliases, bare https:// single-asset URLs, stringified count/booleans,
      // unambiguous display model names, and single-operation auto-inference succeed cleanly.
      const snakeCaseVideo = await callReadonly('estimate_cost', {
        modelId: 'Seedance 2.6',
        operation: 'image_to_video',
        input: {
          prompt: 'Slow drone push over ocean cliffs',
          first_frame: 'https://example.com/cliff.png',
          duration_seconds: '5s',
          aspect_ratio: '16x9',
          generate_audio: 'true',
          resolution: '720P',
        },
      });
      expect(snakeCaseVideo.isError).not.toBe(true);
      expect(snakeCaseVideo.structuredContent.modelId).toBe('bytedance/seedance-2.6');
      expect(snakeCaseVideo.structuredContent.operation).toBe('image-to-video');

      const snakeCaseImage = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: {
          prompt: 'Minimal ceramic lamp',
          image_size: '1024x1024',
          output_format: 'JPG',
          num_images: '2',
        },
      });
      expect(snakeCaseImage.isError).not.toBe(true);
      expect(snakeCaseImage.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);

      // Resolution tier values in `image_size` map to `resolution` (not `size`) even when the model accepts both.
      const snakeCaseImageTier = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: {
          prompt: 'Minimal ceramic lamp',
          image_size: '2K',
        },
      });
      expect(snakeCaseImageTier.isError).not.toBe(true);
      expect(snakeCaseImageTier.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);

      // REST validation hints normalize aliases and string booleans before deriving allowedValues/suggestedFix.
      const restStringDraft = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: {
            prompt: 'Slow pan across forest',
            draft: 'true',
            resolution: '720p',
          },
        },
      });
      expect(restStringDraft.statusCode).toBe(400);
      expect(restStringDraft.json().error.allowedValues).toMatchObject({ resolution: ['480p'] });
      expect(restStringDraft.json().error.suggestedFix).toContain('Set input.resolution to "480p"');

      // Single-operation model auto-infers operation when omitted.
      const singleOpInferred = await callReadonly('estimate_cost', {
        modelId: 'google/genie-4',
      });
      expect(singleOpInferred.isError).not.toBe(true);
      expect(singleOpInferred.structuredContent.operation).toBe('world-session');

      // 9. Actionable suggestedFix on unsupported_duration, unsupported_resolution, and unsupported_argument.
      const badDuration = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.6',
        operation: 'text-to-video',
        input: { prompt: 'Ocean tide', duration: 2, resolution: '720p' },
      });
      expect(badDuration.isError).toBe(true);
      expect(badDuration.structuredContent.error.suggestedFix).toContain('Set input.duration to');
      expect(badDuration.structuredContent.error.hint).toContain('Set input.duration to');

      const badResHint = await callReadonly('estimate_cost', {
        modelId: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Ocean tide', duration: 5, resolution: '1080p' },
      });
      expect(badResHint.isError).toBe(true);
      expect(badResHint.structuredContent.error.suggestedFix).toContain('Set input.resolution to');

      const badArgHint = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.6',
        operation: 'image-to-video',
        input: {
          prompt: 'Ocean tide',
          image_url: 'https://example.com/frame.png',
        },
      });
      expect(badArgHint.isError).toBe(true);
      expect(badArgHint.structuredContent.error.suggestedFix).toContain('Remove input.image_url');
      expect(badArgHint.structuredContent.error.suggestedFix).toContain('input.firstFrame');

      // Inherited Object.prototype property names like `constructor` do not throw when building hints.
      const protoArgHint = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.6',
        operation: 'text-to-video',
        input: {
          prompt: 'Ocean tide',
          constructor: 'not-a-field',
        },
      });
      expect(protoArgHint.isError).toBe(true);
      expect(protoArgHint.structuredContent.error.code).toBe('invalid_generation');
      expect(protoArgHint.structuredContent.error.suggestedFix).toBe(
        'Remove unsupported field input.constructor.',
      );

      // Audio-only reference operations suggest an audio reference example, not an image reference.
      const audioRefHint = await callReadonly('estimate_cost', {
        modelId: 'alibaba/cosyvoice-v3-flash',
        operation: 'voice-cloning',
        input: {
          prompt: 'Hello world',
          references: 'not-an-array',
        },
      });
      expect(audioRefHint.isError).toBe(true);
      expect(audioRefHint.structuredContent.error.suggestedFix).toContain('"type": "audio"');
      expect(audioRefHint.structuredContent.error.suggestedFix).toContain('.mp3');
    } finally {
      await app.close();
    }
  });

  it('surfaces topUpTool + recommendedAmountUsd at $0 balance even on variable-cost estimates and keeps balance plain-text', async () => {
    let availableMicros = 0;
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      paymentsAvailable: true,
      minTopUpUsd: 5,
      engine: {
        accounts: {
          authenticate: async () => ({
            workspaceId: 'ws-zero-var',
            scopes: ['read', 'generate'],
          }),
        },
        getExecutableRouteIds: () => ['byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5'],
        getBalance: async () => ({
          availableMicros,
          reservedMicros: 0,
          currency: 'USD',
        }),
        estimateGeneration: async () => ({
          estimateOnly: true,
          currency: 'USD',
          modelId: 'bytedance/seedance-2.5',
          operation: 'video-edit',
          billing: 'managed',
          selectedRouteId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
          lowestEstimatedCostMicros: null,
          recommendedMaxCostMicros: null,
          candidates: [
            {
              routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
              providerId: 'byteplus',
              providerName: 'BytePlus',
              endpointRegion: 'ap-southeast-1',
              processingScope: 'international',
              status: 'live-verified',
              executable: true,
              estimatedCostMicros: null,
              recommendedMaxCostMicros: null,
              reason: null,
            },
          ],
          notices: [],
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: null,
            hasActiveBillingHold: false,
            executableCandidateCount: 1,
            blockers: [],
          },
        }),
      } as unknown as Parameters<typeof buildApp>[0]['engine'],
      extensions: [
        {
          id: 'test-topup',
          getInsufficientBalanceExtras: async () => ({
            topUpTool: 'create_topup_link',
            minTopUpUsd: 5,
          }),
          getBalanceExtras: async ({ availableMicros: avail }) =>
            avail === 0
              ? {
                  fundingRequired: true,
                  lowBalance: true,
                  topUpTool: 'create_topup_link',
                  minTopUpUsd: 5,
                  textSummary: 'Workspace balance is $0.00. Call create_topup_link.',
                }
              : {},
        },
      ],
    });

    const callFull = async (name: string, args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: 'Bearer test-key',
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
      // 1. $0 balance variable-cost estimate_cost (sufficientBalance === null) surfaces create_topup_link + recommendedAmountUsd.
      const zeroVar = await callFull('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'video-edit',
        input: {
          prompt: 'Turn lighting warm',
          sourceVideo: { url: 'https://example.com/clip.mp4' },
        },
      });
      expect(zeroVar.isError).not.toBe(true);
      expect(zeroVar.structuredContent).toMatchObject({
        fundingRequired: true,
        topUpTool: 'create_topup_link',
        minTopUpUsd: 5,
      });
      expect(zeroVar.content[0].text).toContain(
        'Call create_topup_link with amountUsd 5 directly (never charges; reuses any open $5 link) and share the options or link it returns — Pay $5 directly on Stripe via checkoutUrl and Choose another amount via chooseOtherAmountUrl, or its handoff/status reply (do not link raw /billing).',
      );
      expect(zeroVar.content[0].text).not.toMatch(/[{}]|"\w+":/);

      // 2. Funded workspace (> $0) on variable-cost estimate_cost does NOT falsely flag fundingRequired.
      availableMicros = 2_000_000;
      const fundedVar = await callFull('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'video-edit',
        input: {
          prompt: 'Turn lighting warm',
          sourceVideo: { url: 'https://example.com/clip.mp4' },
        },
      });
      expect(fundedVar.structuredContent.fundingRequired).toBeUndefined();
      expect(fundedVar.content[0].text).not.toMatch(/^\s*\{/);

      // 3. balance returns clean plain text without dumping raw JSON into content[0].text.
      availableMicros = 0;
      const balZero = await callFull('balance', {});
      expect(balZero.structuredContent.availableMicros).toBe(0);
      expect(balZero.content[0].text).toContain('Workspace balance is $0.00.');
      expect(balZero.content[0].text).not.toContain('"availableMicros"');
      expect(balZero.content[0].text).not.toMatch(/[{}]/);
    } finally {
      await app.close();
    }
  });

  it('preserves execution blockers (billing hold, policy denial, missing BYOK) in compact estimate_cost plain text', async () => {
    for (const [label, eligibility, expectedSnippet] of [
      [
        'active billing hold',
        {
          billingMode: 'managed' as const,
          policyAllowed: true,
          sufficientBalance: false,
          hasActiveBillingHold: true,
          executableCandidateCount: 1,
          blockers: ['Workspace has an active billing hold that blocks new generations.'],
        },
        'active billing hold',
      ],
      [
        'policy denial',
        {
          billingMode: 'managed' as const,
          policyAllowed: false,
          sufficientBalance: true,
          hasActiveBillingHold: false,
          executableCandidateCount: 0,
          blockers: ['Requested routing is outside the active key or workspace policy.'],
        },
        'outside the active key or workspace policy',
      ],
      [
        'missing BYOK connection',
        {
          billingMode: 'byok' as const,
          policyAllowed: true,
          sufficientBalance: null,
          hasActiveBillingHold: false,
          executableCandidateCount: 0,
          blockers: [
            'No compatible route has a configured BYOK provider connection for this workspace.',
          ],
        },
        'configured BYOK provider connection',
      ],
    ] as const) {
      const app = await buildApp({
        publicUrl: 'https://opengen.example',
        env: { NODE_ENV: 'test' },
        engine: {
          accounts: {
            authenticate: async () => ({ workspaceId: 'ws-blocked', scopes: ['read'] }),
          },
          getExecutableRouteIds: () => [],
          getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
          estimateGeneration: async () => ({
            estimateOnly: true,
            currency: 'USD',
            modelId: 'openai/gpt-image-2.5-flare',
            operation: 'text-to-image',
            billing: eligibility.billingMode,
            selectedRouteId: null,
            lowestEstimatedCostMicros: 40_000,
            recommendedMaxCostMicros: 40_000,
            candidates: [],
            notices: [],
            workspaceEligibility: eligibility,
          }),
        } as unknown as Parameters<typeof buildApp>[0]['engine'],
      });
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: 'Bearer test-key',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'estimate_cost',
              arguments: {
                modelId: 'openai/gpt-image-2.5-flare',
                operation: 'text-to-image',
                billing: eligibility.billingMode,
              },
            },
          },
        });
        expect(res.statusCode, label).toBe(200);
        const toolResult = res.json().result;
        expect(toolResult.isError, label).not.toBe(true);
        expect(toolResult.content[0].text, label).toContain('Blocked:');
        expect(toolResult.content[0].text, label).toContain(expectedSnippet);
      } finally {
        await app.close();
      }
    }
  });

  it('returns actionable size, closest-aspect-ratio, and audio hints with validated suggestedRequest and safe dry-run coercions', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    const callReadonly = async (args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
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
      // 1. openai/gpt-image-2 invalid input.size returns allowedValues.size, suggestedFix, and validated suggestedRequest preserving all envelope constraints (routing, maxCostMicros, webhook, queue deadline).
      const deadlineIso = '2027-01-02T00:00:00.000Z';
      const badSize = await callReadonly({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        maxCostMicros: 120_000,
        routing: { fallback: false },
        input: { prompt: 'Studio ceramic mug', size: { width: 512, height: 512 } },
      });
      expect(badSize.isError).toBe(true);
      expect(badSize.structuredContent.error.code).toBe('invalid_generation');
      expect(badSize.structuredContent.error.allowedValues.size).toContain('multiples of 16');
      expect(badSize.structuredContent.error.suggestedFix).toContain('"width": 1024');
      expect(badSize.structuredContent.error.suggestedRequest).toMatchObject({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        maxCostMicros: 120_000,
        routing: { fallback: false },
        input: { prompt: 'Studio ceramic mug', size: { width: 1024, height: 1024 } },
      });
      const retriedSize = await callReadonly(badSize.structuredContent.error.suggestedRequest);
      expect(retriedSize.isError).not.toBe(true);

      // REST single estimate preserves queueStartDeadlineAt, webhookUrl, and webhookEvents too.
      const restEnvelopeRes = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 120_000,
          routing: { fallback: false },
          queueStartDeadlineAt: deadlineIso,
          webhookUrl: 'https://hooks.example.com/opengen',
          webhookEvents: ['generation.completed', 'generation.failed'],
          input: { prompt: 'Studio ceramic mug', size: { width: 512, height: 512 } },
        },
      });
      expect(restEnvelopeRes.statusCode).toBe(400);
      expect(restEnvelopeRes.json().error.suggestedRequest).toMatchObject({
        maxCostMicros: 120_000,
        routing: { fallback: false },
        queueStartDeadlineAt: deadlineIso,
        webhookUrl: 'https://hooks.example.com/opengen',
        webhookEvents: ['generation.completed', 'generation.failed'],
        input: { prompt: 'Studio ceramic mug', size: { width: 1024, height: 1024 } },
      });

      // 2. unsupported_aspect_ratio picks numerically closest allowed ratio (4:5 -> 3:4, 2:1 -> 16:9).
      const badPortrait = await callReadonly({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Portrait', aspectRatio: '4:5' },
      });
      expect(badPortrait.isError).toBe(true);
      expect(badPortrait.structuredContent.error.suggestedFix).toContain('"3:4"');
      expect(badPortrait.structuredContent.error.suggestedRequest.input.aspectRatio).toBe('3:4');

      const badWide = await callReadonly({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Banner', aspectRatio: '2:1' },
      });
      expect(badWide.isError).toBe(true);
      expect(badWide.structuredContent.error.suggestedFix).toContain('"16:9"');
      expect(badWide.structuredContent.error.suggestedRequest.input.aspectRatio).toBe('16:9');

      // 2b. Batch validation preserves the { requests: [...] } envelope and scopes repairs strictly per batch item.
      const badBatch = await callReadonly({
        requests: [
          {
            modelId: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Ocean waves', duration: 10, bogusField: true },
          },
          {
            modelId: 'bytedance/seed-audio-1.5',
            operation: 'text-to-audio',
            input: { prompt: 'Warm rain', duration: 10 },
          },
        ],
      });
      expect(badBatch.isError).toBe(true);
      expect(badBatch.structuredContent.error.suggestedRequest).toEqual({
        requests: [
          {
            modelId: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Ocean waves', duration: 10 },
          },
          {
            modelId: 'bytedance/seed-audio-1.5',
            operation: 'text-to-audio',
            input: { prompt: 'Warm rain' },
          },
        ],
      });
      const retriedBatch = await callReadonly(badBatch.structuredContent.error.suggestedRequest);
      expect(retriedBatch.isError).not.toBe(true);
      const restRetriedBatch = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: badBatch.structuredContent.error.suggestedRequest,
      });
      expect(restRetriedBatch.statusCode).toBe(200);

      // 3. bytedance/seed-audio-1.5 dry-run accepts input.text -> prompt, and strips unsupported duration in suggestedRequest.
      const audioByText = await callReadonly({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { text: 'Warm afternoon rain on a tin roof' },
      });
      expect(audioByText.isError).not.toBe(true);

      const audioWithDuration = await callReadonly({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { prompt: 'Warm rain', duration: 10 },
      });
      expect(audioWithDuration.isError).toBe(true);
      expect(audioWithDuration.structuredContent.error.suggestedFix).toContain('input.duration');
      expect(audioWithDuration.structuredContent.error.suggestedRequest).toEqual({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { prompt: 'Warm rain' },
      });
      const retriedAudio = await callReadonly(
        audioWithDuration.structuredContent.error.suggestedRequest,
      );
      expect(retriedAudio.isError).not.toBe(true);

      // 4. Safe synonyms: landscape -> 16:9, width+height -> size, format -> outputFormat, n -> count.
      const synonymImage = await callReadonly({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic mug', aspectRatio: 'landscape', n: 2, format: 'png' },
      });
      expect(synonymImage.isError).not.toBe(true);

      const widthHeightImage = await callReadonly({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic mug', width: 1024, height: 1024 },
      });
      expect(widthHeightImage.isError).not.toBe(true);

      // 5. Dry-run-only size "1024x1024" translates to resolution+aspectRatio only when BOTH components are supported.
      const dryRunSizePreset = await callReadonly({
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic mug', size: '1024x1024' },
      });
      expect(dryRunSizePreset.isError).not.toBe(true);

      // Unsupported 4K size preset on a 1080p-max video model must NOT silently drop 4K and estimate 720p.
      const unsupportedVideo4kSize = await callReadonly({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves', size: '3840x2160' },
      });
      expect(unsupportedVideo4kSize.isError).toBe(true);
      expect(unsupportedVideo4kSize.structuredContent.error.code).toBe('invalid_generation');
      expect(unsupportedVideo4kSize.structuredContent.error.suggestedFix).toContain('input.size');

      // Verify generate stays strict on dry-run-only input.text and non-size models.
      expect(() =>
        parseGenerationRequest({
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-audio',
          input: { text: 'Warm rain' },
        }),
      ).toThrow();
    } finally {
      await app.close();
    }
  });

  it('supports model alias on get_model and estimate_cost (single & batch) and returns plain-text errors', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    const callReadonly = async (name: string, args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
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

    try {
      // 1. get_model accepts model alias, identical duplicates, rejects conflicts/blank, and returns plain text when omitted.
      const byId = await callReadonly('get_model', { id: 'openai/gpt-image-2.5-flare' });
      const byModel = await callReadonly('get_model', { model: 'openai/gpt-image-2.5-flare' });
      const bySameBoth = await callReadonly('get_model', {
        id: 'openai/gpt-image-2.5-flare',
        model: 'openai/gpt-image-2.5-flare',
      });
      expect(byId.isError).not.toBe(true);
      expect(byModel).toEqual(byId);
      expect(bySameBoth).toEqual(byId);

      const getModelConflict = await callReadonly('get_model', {
        id: 'openai/gpt-image-2.5-flare',
        model: 'minimax/h3',
      });
      assertPlainTextError(getModelConflict, 'invalid_request');

      const getModelBlank = await callReadonly('get_model', { model: '   ' });
      assertPlainTextError(getModelBlank, 'invalid_request');
      expect(getModelBlank.content[0].text).toBe('model must be a non-empty string.');

      const getModelMissing = await callReadonly('get_model', {});
      assertPlainTextError(getModelMissing, 'invalid_request');
      expect(getModelMissing.structuredContent.error.example).toEqual({
        id: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
      });

      // 2. estimate_cost accepts model alias in single & batch modes and enforces alias guardrails.
      const canonicalEstimate = await callReadonly('estimate_cost', {
        modelId: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves at dawn', resolution: '768p', duration: 5 },
      });
      const byModelEstimate = await callReadonly('estimate_cost', {
        model: 'minimax/h3',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves at dawn', resolution: '768P', duration: 5 },
      });
      expect(byModelEstimate.isError).not.toBe(true);
      expect(byModelEstimate.structuredContent.recommendedMaxCostMicros).toBe(
        canonicalEstimate.structuredContent.recommendedMaxCostMicros,
      );

      const batchByModel = await callReadonly('estimate_cost', {
        requests: [
          {
            model: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 1', resolution: '768p', duration: 5 },
          },
          {
            model: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Shot 2', resolution: '720p', duration: 5 },
          },
        ],
      });
      expect(batchByModel.isError).not.toBe(true);
      expect(batchByModel.structuredContent.estimates).toHaveLength(2);

      const singleConflict = await callReadonly('estimate_cost', {
        model: 'minimax/h3',
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
      });
      assertPlainTextError(singleConflict, 'invalid_request');

      const singleBlank = await callReadonly('estimate_cost', {
        model: '   ',
        operation: 'text-to-image',
      });
      assertPlainTextError(singleBlank, 'invalid_request');
      expect(singleBlank.content[0].text).toBe('model must be a non-empty string.');

      const mixedBatchModel = await callReadonly('estimate_cost', {
        model: 'minimax/h3',
        requests: [
          {
            model: 'minimax/h3',
            operation: 'text-to-video',
            input: { prompt: 'Shot 1', resolution: '768p', duration: 5 },
          },
        ],
      });
      assertPlainTextError(mixedBatchModel, 'invalid_request');

      const batchConflict = await callReadonly('estimate_cost', {
        requests: [
          {
            model: 'minimax/h3',
            id: 'google/nano-banana-3',
            operation: 'text-to-image',
          },
        ],
      });
      assertPlainTextError(batchConflict, 'invalid_request');
      expect(batchConflict.structuredContent.error.message).toContain('requests[0]');

      const batchBlank = await callReadonly('estimate_cost', {
        requests: [
          {
            model: '   ',
            operation: 'text-to-image',
          },
        ],
      });
      assertPlainTextError(batchBlank, 'invalid_request');
      expect(batchBlank.structuredContent.error.message).toContain('requests[0].model');
    } finally {
      await app.close();
    }
  });

  it('supports pre-upload dry-run estimates on Tier 1/2 media ops with explicit disclosures while keeping Tier 3, REST, and generate strict', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const dryRunOnlyAdapter = (id: string): ProviderAdapter => ({
      id,
      isConfigured: (route) => route.adapter === id,
      submit: async () => {
        throw new Error(`Dry-run test must never call ${id} submit`);
      },
      poll: async () => {
        throw new Error(`Dry-run test must never call ${id} poll`);
      },
    });
    const engine = createEngine({
      pool,
      vaultKey: '33'.repeat(32),
      storage,
      publicUrl: 'https://opengen.example',
      adapters: [dryRunOnlyAdapter('openai'), dryRunOnlyAdapter('byteplus')],
      pollIntervalMs: 0,
    });
    await engine.initialize();
    const ws = `ws-dry-run-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 0);
    const apiKey = await engine.accounts.createKey(ws, {
      name: 'Pre-Upload Dry-Run Key',
      scopes: ['read', 'generate'],
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      paymentsAvailable: true,
      minTopUpUsd: 10,
      extensions: [
        {
          id: 'test-dry-run-free-offer',
          getInsufficientBalanceExtras: async () => ({
            topUpTool: 'create_topup_link',
            minTopUpUsd: 10,
            freeOffer: {
              modelId: 'google/nano-banana-3',
              operation: 'text-to-image',
              routeId: 'google-gemini-global/google-nano-banana-3',
              remainingFreeUnits: 2,
              arguments: {
                modelId: 'google/nano-banana-3',
                operation: 'text-to-image',
                input: { prompt: 'Studio portrait' },
                billing: 'managed',
                maxCostMicros: 0,
              },
              editArguments: {
                modelId: 'google/nano-banana-3',
                operation: 'image-edit',
                input: {
                  prompt: 'Edit image',
                  references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
                },
                billing: 'managed',
                maxCostMicros: 0,
              },
            },
          }),
        },
      ],
    });
    const callReadonly = async (name: string, args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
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
    const callAuthedMcp = async (name: string, args: Record<string, unknown>) => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${apiKey.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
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
      // 1. Tier 1: image-to-video succeeds without firstFrame (and with omitted input/prompt)
      // and matches explicit-frame price with an explicit assumption disclosure.
      const explicitI2v = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: {
          prompt: 'Slow cinematic dolly forward',
          firstFrame: { url: 'https://example.com/frame.png' },
          duration: 5,
          resolution: '720p',
        },
      });
      expect(explicitI2v.isError).not.toBe(true);

      const preUploadI2v = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: {
          prompt: 'Slow cinematic dolly forward',
          duration: 5,
          resolution: '720p',
        },
      });
      expect(preUploadI2v.isError).not.toBe(true);
      expect(preUploadI2v.structuredContent.recommendedMaxCostMicros).toBe(
        explicitI2v.structuredContent.recommendedMaxCostMicros,
      );
      expect(preUploadI2v.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );
      expect(preUploadI2v.content[0].text).toContain('assumes 1 input frame');
      expect(preUploadI2v.content[0].text).not.toContain('opengen.invalid');

      const i2vOmittedInput = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
      });
      expect(i2vOmittedInput.isError).not.toBe(true);
      expect(i2vOmittedInput.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(i2vOmittedInput.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );

      // 2. Tier 1: background-remove (even with omitted operation & input) and image-to-3d succeed.
      const bgRemove = await callReadonly('estimate_cost', {
        modelId: 'bria/remove-background',
      });
      expect(bgRemove.isError).not.toBe(true);
      expect(bgRemove.structuredContent.operation).toBe('background-remove');
      expect(bgRemove.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(bgRemove.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input image')]),
      );

      const singleView3d = await callReadonly('estimate_cost', {
        modelId: 'tripo/tripo-h3.5',
        operation: 'image-to-3d',
      });
      expect(singleView3d.isError).not.toBe(true);
      expect(singleView3d.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(singleView3d.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input image')]),
      );

      const multiView3d = await callReadonly('estimate_cost', {
        modelId: 'tencent/hunyuan-3d-3.1-pro',
        operation: 'image-to-3d',
      });
      expect(multiView3d.isError).not.toBe(true);
      expect(multiView3d.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(multiView3d.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('multi-view inputs may adjust price')]),
      );

      // 3. Tier 2: image-edit succeeds with 1-image quote + extra-reference/mask caveat,
      // and surfaces $0 free-offer + top-up guidance on authenticated /mcp.
      const preUploadEdit = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'image-edit',
        input: { prompt: 'Warm sunset lighting' },
      });
      expect(preUploadEdit.isError).not.toBe(true);
      expect(preUploadEdit.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(preUploadEdit.structuredContent.notices).toEqual(
        expect.arrayContaining([
          expect.stringContaining('adding extra reference images or a mask can increase the hold'),
        ]),
      );
      expect(preUploadEdit.content[0].text).toContain('assumes 1 input image');

      const authedZeroEdit = await callAuthedMcp('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'image-edit',
      });
      expect(authedZeroEdit.isError).not.toBe(true);
      expect(authedZeroEdit.structuredContent.fundingRequired).toBe(true);
      expect(authedZeroEdit.structuredContent.topUpTool).toBe('create_topup_link');
      expect(authedZeroEdit.structuredContent.freeOffer?.modelId).toBe('google/nano-banana-3');
      expect(authedZeroEdit.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input image')]),
      );
      expect(authedZeroEdit.content[0].text).toContain('assumes 1 input image');
      expect(authedZeroEdit.content[0].text).toContain('create_topup_link');

      const authedZeroI2v = await callAuthedMcp('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: { duration: 5, resolution: '720p' },
      });
      expect(authedZeroI2v.isError).not.toBe(true);
      expect(authedZeroI2v.structuredContent.fundingRequired).toBe(true);
      expect(authedZeroI2v.structuredContent.topUpTool).toBe('create_topup_link');
      expect(authedZeroI2v.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );

      // 4. Batch mode attaches per-item assumption notices and deduplicates plain-text summary lines.
      const batchPreUpload = await callReadonly('estimate_cost', {
        requests: [
          {
            modelId: 'bytedance/seedance-2.5',
            operation: 'image-to-video',
            input: { duration: 5, resolution: '720p' },
          },
          {
            modelId: 'bytedance/seedance-2.5',
            operation: 'image-to-video',
            input: { duration: 8, resolution: '720p' },
          },
          {
            modelId: 'openai/gpt-image-2.5-flare',
            operation: 'image-edit',
            input: { prompt: 'Studio lighting' },
          },
        ],
      });
      expect(batchPreUpload.isError).not.toBe(true);
      expect(batchPreUpload.structuredContent.estimates).toHaveLength(3);
      expect(batchPreUpload.structuredContent.estimates[0].notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );
      expect(batchPreUpload.structuredContent.estimates[1].notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );
      expect(batchPreUpload.structuredContent.estimates[2].notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input image')]),
      );
      const frameNoticeMatches = batchPreUpload.content[0].text.match(
        /Dry-run estimate assumes 1 input frame/g,
      );
      expect(frameNoticeMatches).toHaveLength(1);

      // 5. Validation error on another field (e.g. bad duration) never leaks synthetic .invalid URLs into suggestedRequest or text.
      const badDurationPreUpload = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: { prompt: 'Slow pan', duration: 2, resolution: '720p' },
      });
      expect(badDurationPreUpload.isError).toBe(true);
      expect(badDurationPreUpload.structuredContent.error.code).toBe('invalid_generation');
      expect(JSON.stringify(badDurationPreUpload.structuredContent)).not.toContain(
        'opengen.invalid',
      );
      expect(badDurationPreUpload.content[0].text).not.toContain('opengen.invalid');
      expect(badDurationPreUpload.structuredContent.error.suggestedRequest?.input?.firstFrame).toBe(
        undefined,
      );
      const retriedPreUpload = await callReadonly(
        'estimate_cost',
        badDurationPreUpload.structuredContent.error.suggestedRequest,
      );
      expect(retriedPreUpload.isError).not.toBe(true);
      expect(retriedPreUpload.structuredContent.notices).toEqual(
        expect.arrayContaining([expect.stringContaining('assumes 1 input frame')]),
      );

      // Supplying lastFrame without firstFrame does not fabricate a synthetic firstFrame.
      const lastFrameOnly = await callReadonly('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: {
          prompt: 'Slow pan',
          lastFrame: { url: 'https://example.com/end.png' },
        },
      });
      expect(lastFrameOnly.isError).toBe(true);
      expect(lastFrameOnly.structuredContent.error.code).toBe('invalid_generation');

      // 6. Strict guardrails: Tier 3 ops, explicit empty/invalid values, unknown keys, REST, and MCP generate all stay strict.
      const tier3Checks = [
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          input: { prompt: 'Keep character', duration: 5, resolution: '720p' },
        },
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'video-edit',
          input: { prompt: 'Make it rainy' },
        },
        {
          modelId: 'clarity/clarity-upscaler',
          operation: 'image-upscale',
          input: {},
        },
        {
          modelId: 'alibaba/cosyvoice-v3-flash',
          operation: 'voice-cloning',
          input: { prompt: 'Hello world' },
        },
      ];
      for (const payload of tier3Checks) {
        const res = await callReadonly('estimate_cost', payload);
        expect(res.isError).toBe(true);
        expect(res.structuredContent.error.code).toBe('invalid_generation');
      }

      // Explicit empty/null values are never silently overwritten.
      for (const badExplicit of [
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: { prompt: 'Pan', firstFrame: '' },
        },
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: { prompt: 'Pan', firstFrame: null },
        },
        {
          modelId: 'openai/gpt-image-2.5-flare',
          operation: 'image-edit',
          input: { prompt: 'Edit', references: [] },
        },
        {
          modelId: 'openai/gpt-image-2.5-flare',
          operation: 'image-edit',
          input: { prompt: '' },
        },
      ]) {
        const res = await callReadonly('estimate_cost', badExplicit);
        expect(res.isError).toBe(true);
        expect(res.structuredContent.error.code).toBe('invalid_generation');
      }

      // Unknown/misspelled media key is never masked by placeholder injection.
      const unknownKeyEdit = await callReadonly('estimate_cost', {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'image-edit',
        input: { prompt: 'Edit', image_url: 'https://example.com/in.png' },
      });
      expect(unknownKeyEdit.isError).toBe(true);
      expect(unknownKeyEdit.structuredContent.error.code).toBe('invalid_generation');
      expect(unknownKeyEdit.structuredContent.error.suggestedFix).toContain(
        'Remove input.image_url',
      );

      // REST /v1/pricing/estimate stays strict.
      const restI2v = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: { prompt: 'Slow pan', duration: 5, resolution: '720p' },
        },
      });
      expect(restI2v.statusCode).toBe(400);
      expect(restI2v.json().error.code).toBe('invalid_generation');

      // MCP generate stays strict (never injects placeholder media).
      const mcpGenerateI2v = await callAuthedMcp('generate', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        idempotencyKey: `strict-i2v-${randomUUID()}`,
        input: { prompt: 'Slow pan', duration: 5, resolution: '720p' },
      });
      expect(mcpGenerateI2v.isError).toBe(true);
      expect(mcpGenerateI2v.structuredContent.error.code).toBe('invalid_generation');
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  });
});
