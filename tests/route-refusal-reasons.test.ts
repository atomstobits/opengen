import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planGeneration } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import { createEngine, type Engine, type ProviderAdapter } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase } from './helpers/isolated-engine.js';
import {
  privateReadyInputFixture,
  privateStorageFixture,
  wavFixture,
} from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const NOT_CONFIGURED = 'No qualified adapter and regional credentials are configured.';
const NO_EXPANSION_SWITCH = 'This provider route does not implement promptExpansion.';
const DEVELOPER = 'atlascloud-developer-undisclosed/minimax-h3-image';
const STANDARD = 'atlascloud-undisclosed/minimax-h3-image';
const FAL = 'fal-undisclosed/minimax-h3-image';

// Every Atlas Cloud route takes this request except Developer, which has no
// prompt-expansion switch.
const expansionOff: GenerateInput = {
  modelId: 'minimax/h3-image',
  operation: 'text-to-image',
  billing: 'managed',
  input: { prompt: 'A red cube', resolution: '1K', aspectRatio: '1:1', promptExpansion: false },
};

const candidate = <T extends { routeId: string }>(plan: { candidates: T[] }, routeId: string) =>
  plan.candidates.find((entry) => entry.routeId === routeId)!;

describe('Planner reasons for a route that cannot run', () => {
  it("reports the adapter's refusal instead of missing credentials", () => {
    const plan = planGeneration(expansionOff, {
      executableRouteIds: [STANDARD],
      refusalReasons: new Map([[DEVELOPER, NO_EXPANSION_SWITCH]]),
    });
    expect(candidate(plan, DEVELOPER)).toMatchObject({
      executable: false,
      reason: NO_EXPANSION_SWITCH,
    });
    expect(candidate(plan, STANDARD)).toMatchObject({ executable: true, reason: null });
  });

  it('still reports missing credentials when nothing refused the request', () => {
    const plan = planGeneration(expansionOff, { executableRouteIds: [STANDARD] });
    expect(candidate(plan, FAL)).toMatchObject({ executable: false, reason: NOT_CONFIGURED });
  });

  it('reports the refusal ahead of the budget, which raising would not fix', () => {
    const plan = planGeneration(
      { ...expansionOff, maxCostMicros: 1 },
      { refusalReasons: new Map([[DEVELOPER, NO_EXPANSION_SWITCH]]) },
    );
    expect(candidate(plan, DEVELOPER).reason).toBe(NO_EXPANSION_SWITCH);
  });
});

describe.skipIf(!databaseUrl)('Engine reasons for a route that cannot run', () => {
  const env = { ATLASCLOUD_API_KEY: 'fixture-atlas-key' };
  let database: Awaited<ReturnType<typeof isolatedEngineDatabase>>;
  let engine: Engine;
  let workspaceId: string;

  async function start(adapters?: ProviderAdapter[]) {
    engine = database.bind(
      createEngine({
        databaseUrl: database.databaseUrl,
        vaultKey: 'ab'.repeat(32),
        storage: privateStorageFixture(),
        adapters:
          adapters ??
          createDefaultAdapters({
            env,
            fetch: async () => {
              throw new Error('An estimate must not call a provider.');
            },
          }),
      }),
    );
    await engine.initialize();
    workspaceId = `refusal-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 100_000_000);
  }

  beforeEach(async () => {
    database = await isolatedEngineDatabase(databaseUrl!, 'route_refusal');
  });
  afterEach(async () => {
    await engine?.close();
    await database.close();
  });

  it('names the unsupported argument in signed-in and public estimates', async () => {
    await start();
    for (const estimate of [
      await engine.estimateGeneration(expansionOff, {
        workspaceId,
        scopes: ['read', 'generate'],
      }),
      await engine.estimateGeneration(expansionOff),
    ]) {
      expect(candidate(estimate, DEVELOPER)).toMatchObject({
        executable: false,
        reason: NO_EXPANSION_SWITCH,
      });
      expect(candidate(estimate, STANDARD)).toMatchObject({ executable: true, reason: null });
      // fal has no key here, so the credentials reason is the true one.
      expect(candidate(estimate, FAL).reason).toBe(NOT_CONFIGURED);
    }
  });

  it("uses the workspace's own connections for BYOK", async () => {
    await start();
    const byok: GenerateInput = { ...expansionOff, billing: 'byok' };
    const principal = { workspaceId, scopes: ['read', 'generate'] as ('read' | 'generate')[] };

    // The same Atlas key would fit both deployments, but only one is connected.
    await engine.accounts.putConnection(workspaceId, 'atlascloud-undisclosed', {
      apiKey: 'fixture-atlas-key',
    });
    const standardOnly = await engine.estimateGeneration(byok, principal);
    expect(candidate(standardOnly, STANDARD)).toMatchObject({ executable: true, reason: null });
    expect(candidate(standardOnly, DEVELOPER).reason).toBe(NOT_CONFIGURED);

    await engine.accounts.putConnection(workspaceId, 'atlascloud-developer-undisclosed', {
      apiKey: 'fixture-atlas-key',
    });
    const both = await engine.estimateGeneration(byok, principal);
    expect(candidate(both, DEVELOPER).reason).toBe(NO_EXPANSION_SWITCH);
  });

  it('names the refusal when a side-by-side comparison cannot start', async () => {
    const refusal = 'This fixture route refuses the prompt.';
    const adapter = (id: string, preflight: ProviderAdapter['preflight']): ProviderAdapter => ({
      id,
      isConfigured: () => true,
      preflight,
      submit: async () => {
        throw new Error('A refused comparison must not submit.');
      },
      poll: async () => {
        throw new Error('A refused comparison must not poll.');
      },
    });
    await start([adapter('xai', () => null), adapter('byteplus', () => refusal)]);
    await expect(
      engine.submitComparison(
        { workspaceId, scopes: ['read', 'generate'] },
        {
          prompt: 'A red cube',
          routeIds: [
            'xai-undisclosed/xai-grok-imagine-image-2.0',
            'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-pro',
          ],
          idempotencyKey: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({
      code: 'comparison_route_unavailable',
      message: expect.stringContaining(refusal),
    });
  });

  describe('at submission', () => {
    const KLING = 'pika-undisclosed/kling-kling-4.0';
    const submitted: string[] = [];
    const accepts = (id: string): ProviderAdapter => ({
      id,
      isConfigured: () => true,
      submit: async ({ route }) => {
        submitted.push(route.id);
        return { status: 'running', upstreamId: randomUUID() };
      },
      poll: async () => ({ status: 'running' }),
    });
    const character = (
      images: { assetKey: string }[],
      extra: Partial<GenerateInput> = {},
    ): GenerateInput =>
      ({
        modelId: 'kling/kling-4.0',
        operation: 'reference-to-video',
        billing: 'managed',
        input: {
          prompt: '@hero walks through the rain',
          duration: 5,
          resolution: '720p',
          aspectRatio: '16:9',
          elements: [{ id: 'hero', images }],
        },
        ...extra,
      }) as GenerateInput;
    const submit = (input: GenerateInput) =>
      engine.submit({ workspaceId, idempotencyKey: randomUUID(), input });
    const jobs = async () =>
      Number((await engine.pool.query('SELECT count(*) FROM mr_jobs')).rows[0].count);
    const picture = async () => {
      const { assetKey } = await privateReadyInputFixture(engine, workspaceId);
      return { assetKey };
    };
    /** 400x400. Pika takes only JPEG and PNG, and fal names no format. */
    const webp = async () => {
      const bytes = Buffer.from('524946461200000057454250' + '5650384c050000002f8fc1630000', 'hex');
      const type = 'image/webp' as 'image/png';
      const { assetKey } = await privateReadyInputFixture(engine, workspaceId, type, bytes);
      return { assetKey };
    };

    it('says what to change when the only supplier needs more pictures', async () => {
      await start([accepts('pika')]);
      await expect(submit(character([await picture()]))).rejects.toMatchObject({
        code: 'no_executable_route',
        statusCode: 422,
        message: expect.stringMatching(/Pika needs 2 to 4 pictures of each element/),
      });
      expect(await jobs()).toBe(0);
    });

    it('names the file when the only supplier would refuse it and does not suggest omitting routeId when no alternative accepts it', async () => {
      await start([accepts('pika')]);
      const pictures = [await picture(), await picture()];
      for (const routeId of [undefined, KLING]) {
        const rejection = await submit(character(pictures, routeId ? { routeId } : {})).catch(
          (error: unknown) => error,
        );
        expect(rejection).toMatchObject({
          code: 'input_media_not_accepted',
          statusCode: 422,
          message: expect.stringMatching(
            /Pika takes images with sides of at least 300 pixels\. input\.elements\[0\]\.images\[0\] is 1x1\..*submit again with a new idempotency key\./,
          ),
          details: {
            issues: [
              expect.objectContaining({
                path: 'elements[0].images[0]',
                mediaKind: 'image',
                rule: 'dimensions',
                routeId: KLING,
              }),
            ],
          },
        });
        expect((rejection as { message: string }).message).not.toMatch(/leave routeId out/);
        expect(
          (rejection as { details?: { alternativeRouteIds?: unknown } }).details
            ?.alternativeRouteIds,
        ).toBeUndefined();
      }
      expect(await jobs()).toBe(0);
    });

    it('refuses a file on a chosen route, surfaces structured alternativeRouteIds, and leaves no job, hold or used key behind', async () => {
      await start([accepts('pika'), accepts('fal')]);
      const input = character([await webp(), await webp()], { routeId: KLING });
      const request = { workspaceId, idempotencyKey: randomUUID(), input };
      const before = await engine.getBalance(workspaceId);
      // The same request with the same key gets the same answer, not a conflict.
      for (let attempt = 0; attempt < 2; attempt += 1)
        await expect(engine.submit(request)).rejects.toMatchObject({
          code: 'input_media_not_accepted',
          message: expect.stringMatching(
            /leave routeId out to use another supplier \(fal-undisclosed\/kling-kling-4\.0\).*new idempotency key\./,
          ),
          details: {
            pinnedRouteId: KLING,
            alternativeRouteIds: ['fal-undisclosed/kling-kling-4.0'],
            issues: [
              expect.objectContaining({
                path: 'elements[0].images[0]',
                mediaKind: 'image',
                rule: 'format',
                acceptedFormats: ['JPEG', 'PNG'],
                routeId: KLING,
              }),
            ],
          },
        });
      expect(await jobs()).toBe(0);
      expect(await engine.getBalance(workspaceId)).toEqual(before);
      expect(await engine.lookupJob(workspaceId, request.idempotencyKey)).toBeNull();
      const { routeId: _, ...anyRoute } = input;
      expect(await submit(anyRoute)).toMatchObject({ status: 'queued' });
    });

    it('exposes structured input_media_not_accepted details on REST and actionable recovery hints on MCP generate', async () => {
      await start([accepts('pika'), accepts('fal')]);
      const key = await engine.accounts.createKey(workspaceId, {
        name: 'media-refusal-mcp',
        scopes: ['read', 'generate'],
      });
      const app = await buildApp({
        engine,
        ...(engine.mcpOAuth ? { publicUrl: engine.mcpOAuth.issuer } : {}),
        extensions: [
          {
            id: 'test-upload-link',
            getUploadExtras: () => ({
              uploadLinkTool: 'create_upload_link',
            }),
          },
        ],
      });
      try {
        const webpImages = [await webp(), await webp()];
        const restRes = await app.inject({
          method: 'POST',
          url: '/v1/generations',
          headers: {
            authorization: `Bearer ${key.token}`,
            'idempotency-key': randomUUID(),
          },
          payload: character(webpImages, { routeId: KLING }),
        });
        expect(restRes.statusCode).toBe(422);
        expect(restRes.json()).toMatchObject({
          error: {
            code: 'input_media_not_accepted',
            pinnedRouteId: KLING,
            alternativeRouteIds: ['fal-undisclosed/kling-kling-4.0'],
            issues: [
              expect.objectContaining({
                path: 'elements[0].images[0]',
                mediaKind: 'image',
                rule: 'format',
                acceptedFormats: ['JPEG', 'PNG'],
                routeId: KLING,
              }),
            ],
          },
        });

        const mcpCall = async (payload: GenerateInput) => {
          const res = await app.inject({
            method: 'POST',
            url: '/mcp',
            headers: {
              authorization: `Bearer ${key.token}`,
              accept: 'application/json, text/event-stream',
              'content-type': 'application/json',
              'mcp-protocol-version': '2026-07-28',
              'mcp-method': 'tools/call',
              'mcp-name': 'generate',
            },
            payload: {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: {
                name: 'generate',
                arguments: {
                  ...payload,
                  idempotencyKey: randomUUID(),
                },
                _meta: {
                  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                  'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
                  'io.modelcontextprotocol/clientCapabilities': {},
                },
              },
            },
          });
          expect(res.statusCode).toBe(200);
          return res.json().result as {
            isError: boolean;
            content: Array<{ type: string; text: string }>;
            structuredContent: { error: Record<string, unknown> };
          };
        };

        // 1. Pinned route refusal with viable alternative -> recommends estimate_cost + upload tools.
        const mcpAlt = await mcpCall(character(webpImages, { routeId: KLING }));
        expect(mcpAlt.isError).toBe(true);
        expect(mcpAlt.structuredContent.error).toMatchObject({
          code: 'input_media_not_accepted',
          alternativeRouteIds: ['fal-undisclosed/kling-kling-4.0'],
          uploadLinkTool: 'create_upload_link',
          recommendedTools: expect.arrayContaining([
            'estimate_cost',
            'upload_asset',
            'create_upload_link',
          ]),
          nextAction: expect.stringMatching(
            /call estimate_cost without routeId.*fal-undisclosed\/kling-kling-4\.0.*Convert the image to JPEG\/PNG.*create_upload_link/,
          ),
        });
        expect(mcpAlt.content[0]!.text).toContain('estimate_cost');
        expect(mcpAlt.content[0]!.text.startsWith('{')).toBe(false);

        // 2. Small image refused by every route -> no alternativeRouteIds, no misleading "leave routeId out".
        const tinyImages = [await picture(), await picture()];
        const mcpNoAlt = await mcpCall(character(tinyImages, { routeId: KLING }));
        expect(mcpNoAlt.isError).toBe(true);
        expect(mcpNoAlt.structuredContent.error).toMatchObject({
          code: 'input_media_not_accepted',
          recommendedTools: expect.arrayContaining([
            'upload_asset',
            'create_upload_link',
            'find_models',
          ]),
          nextAction: expect.stringMatching(
            /Resize, crop, or convert the image.*fresh idempotencyKey/,
          ),
        });
        expect(mcpNoAlt.structuredContent.error.alternativeRouteIds).toBeUndefined();
        expect(String(mcpNoAlt.structuredContent.error.message)).not.toMatch(/leave routeId out/);

        // 3. Request routing policy excludes fal -> pinned Pika WebP refusal must NOT advertise fal.
        const mcpPolicyRestricted = await mcpCall(
          character(webpImages, { routeId: KLING, routing: { providerIds: ['pika'] } }),
        );
        expect(mcpPolicyRestricted.isError).toBe(true);
        expect(mcpPolicyRestricted.structuredContent.error.alternativeRouteIds).toBeUndefined();
        expect(String(mcpPolicyRestricted.structuredContent.error.message)).not.toMatch(
          /leave routeId out|fal-undisclosed/,
        );
        expect(String(mcpPolicyRestricted.structuredContent.error.nextAction)).not.toContain(
          'fal-undisclosed',
        );
      } finally {
        await app.close();
      }
    });

    it('sends the request to a supplier that takes the file', async () => {
      await start([accepts('pika'), accepts('fal')]);
      const job = await submit(character([await webp(), await webp()]));
      const { rows } = await engine.pool.query(
        'SELECT route_snapshot, fallback_routes FROM mr_jobs WHERE id=$1',
        [job.id],
      );
      expect(rows[0].route_snapshot.adapter).toBe('fal');
      expect(JSON.stringify(rows[0].fallback_routes ?? [])).not.toContain('pika-');
    });

    it('measures reference audio without a change to the price or the hold', async () => {
      await start([accepts('minimax')]);
      const request = async (sound: Buffer): Promise<GenerateInput> => {
        const asset = await privateReadyInputFixture(engine, workspaceId, 'audio/wav', sound);
        return {
          modelId: 'minimax/h3',
          operation: 'reference-to-video',
          billing: 'managed',
          input: {
            prompt: 'A paper boat floats across still water.',
            duration: 5,
            resolution: '768p',
            references: [{ type: 'audio', asset: { assetKey: asset.assetKey } }],
          },
        };
      };
      const unknown = await submit(await request(wavFixture(3, 2)));
      expect(unknown.reservedMicros).toBeGreaterThan(0);
      const stored = async (id: string) => {
        const { rows } = await engine.pool.query(
          `SELECT j.reserved_micros, j.route_snapshot, j.fallback_routes, p.manifest
           FROM mr_jobs j JOIN mr_input_preparations p ON p.job_id=j.id WHERE j.id=$1`,
          [id],
        );
        const { manifest, ...price } = rows[0];
        return { price, seconds: manifest[0].durationSeconds };
      };
      const before = await stored(unknown.id);
      expect(before.seconds).toBeUndefined();
      for (const seconds of [3, 14])
        expect(await stored((await submit(await request(wavFixture(seconds)))).id)).toEqual({
          ...before,
          seconds,
        });
      await expect(submit(await request(wavFixture(16)))).rejects.toMatchObject({
        code: 'input_media_not_accepted',
        message: expect.stringMatching(/at most 15 seconds.*has 16 seconds/),
        details: {
          issues: [
            expect.objectContaining({
              path: 'references[0].asset',
              mediaKind: 'audio',
              rule: 'duration',
            }),
          ],
        },
      });
      // Over MCP generate, audio duration refusals also recommend prepare_video_clip.
      const key = await engine.accounts.createKey(workspaceId, {
        name: 'audio-refusal-mcp',
        scopes: ['read', 'generate'],
      });
      const app = await buildApp({
        engine,
        ...(engine.mcpOAuth ? { publicUrl: engine.mcpOAuth.issuer } : {}),
      });
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            authorization: `Bearer ${key.token}`,
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': 'tools/call',
            'mcp-name': 'generate',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'generate',
              arguments: {
                ...(await request(wavFixture(16))),
                idempotencyKey: randomUUID(),
              },
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          },
        });
        expect(res.statusCode).toBe(200);
        const toolResult = res.json().result as {
          isError: boolean;
          content: Array<{ text: string }>;
          structuredContent: { error: Record<string, unknown> };
        };
        expect(toolResult.isError).toBe(true);
        expect(toolResult.structuredContent.error).toMatchObject({
          code: 'input_media_not_accepted',
          recommendedTools: expect.arrayContaining([
            'prepare_video_clip',
            'upload_asset',
            'find_models',
          ]),
          nextAction: expect.stringMatching(/call prepare_video_clip.*fresh idempotencyKey/),
        });
        expect(toolResult.content[0]!.text).toContain('prepare_video_clip');
      } finally {
        await app.close();
      }
    });

    it('finishes a Seedance draft only with the prompt of the draft', async () => {
      await start([accepts('runway')]);
      const generation = (input: GenerateInput['input']): GenerateInput => ({
        modelId: 'bytedance/seedance-2.5',
        routeId: 'runway-undisclosed/bytedance-seedance-2.5',
        operation: 'text-to-video',
        billing: 'managed',
        input,
      });
      const prompt = 'A golden lantern over a canal';
      const draft = await submit(
        generation({ prompt, resolution: '480p', duration: 5, aspectRatio: '16:9', draft: true }),
      );
      await engine.pool.query(
        `UPDATE mr_jobs SET status='succeeded', provider_draft_id='draft-1' WHERE id=$1`,
        [draft.id],
      );
      const finish = (extra: GenerateInput['input']) =>
        submit(generation({ draftJobId: draft.id, resolution: '1080p', ...extra }));
      await expect(finish({ prompt: 'A silver lantern over a canal' })).rejects.toMatchObject({
        code: 'invalid_continuation',
        message: expect.stringMatching(/keeps the prompt of the draft/),
      });
      for (const extra of [{}, { prompt }]) expect((await finish(extra)).status).toBe('queued');
    });
  });
});
