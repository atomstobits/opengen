import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import type { GenerateInput, Operation, ProviderAdapter } from '@media-router/contracts';
import {
  GenerationValidationError,
  generationModelIds,
  generationOperations,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateGenerationInput,
} from '@media-router/contracts/generation';
import {
  AssetError,
  AssetStore,
  OwnedAssetService,
  createAlibabaAdapter,
  createBytePlusAdapter,
  createEngine,
  createFalAdapter,
  createInputKey,
} from '@media-router/engine';
import { createBflAdapter } from '../packages/engine/src/bfl';
import { createBytePlusVideoAdapter } from '../packages/engine/src/byteplus-video';
import { createReplicateAdapter } from '../packages/engine/src/replicate';
import { executionScopeAllows } from '../packages/engine/src/execution-scope';
import { publishedTariffQuote } from '../packages/engine/src/opaque-tariff';
import {
  detectInputMediaType,
  inputMediaExtension,
  inspectInputBytes,
} from '../packages/engine/src/input-media';
import { openApiDocument } from '../apps/server/src/openapi';
import { assetImportSchema, assetListQuerySchema } from '../apps/server/src/owned-assets';
import { buildApp } from '../apps/server/src/app';
import { getDocBySlug } from '@media-router/docs';

const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');
const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function findModelRoute(modelId: string, adapter: string, operation: Operation, region?: string) {
  const route = catalog.routes.find(
    (entry) =>
      entry.modelId === modelId &&
      entry.adapter === adapter &&
      entry.operations.includes(operation) &&
      entry.status !== 'retired' &&
      (!region || entry.deploymentId.endsWith(region)),
  );
  if (!route) throw new Error(`Missing route for ${modelId} (${adapter}, ${operation})`);
  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return { route, deployment };
}

function adapterContext(
  modelId: string,
  adapter: string,
  operation: Operation,
  inputArgs: GenerateInput['input'],
  previousUpstreamId?: string,
  region?: string,
) {
  const { route, deployment } = findModelRoute(modelId, adapter, operation, region);
  return {
    jobId: randomUUID(),
    workspaceId: 'ws-test',
    route,
    deployment,
    previousUpstreamId,
    input: parseGenerationRequest({
      modelId: route.modelId,
      operation,
      input: inputArgs,
    }),
  };
}

function makePglitePool(db: PGlite): Pool {
  const query = async (text: string, values?: unknown[]) => {
    if (!values || values.length === 0) {
      const results = await db.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const result = await db.query(text, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return {
    query,
    connect: async () => ({ query, release() {} }),
    end: async () => {},
  } as unknown as Pool;
}

describe('M1: PDF upload, storage key, OwnedAssetService, and OpenAPI parity', () => {
  let db: PGlite;
  let pool: Pool;
  let service: OwnedAssetService;
  const objects = new Map<string, { bytes: Buffer; mediaType: string }>();

  const facts = (key: string) => {
    const item = objects.get(key);
    if (!item) throw Object.assign(new Error('Not found'), { name: 'NoSuchKey' });
    return {
      ...item,
      storageKey: key,
      size: item.bytes.length,
      sha256: createHash('sha256').update(item.bytes).digest('hex'),
    };
  };

  const store = {
    prepareUpload: vi.fn(async (workspace: string, mediaType: string) => ({
      key: createInputKey(workspace, mediaType),
      uploadUrl: 'https://synthetic.example/upload',
      headers: {},
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    })),
    readInput: vi.fn(async (_workspace: string, key: string) => facts(key)),
    readInputIfExists: vi.fn(async (_workspace: string, key: string) =>
      objects.has(key) ? facts(key) : null,
    ),
    writeInput: vi.fn(async (_workspace: string, key: string, bytes: Buffer, mediaType: string) => {
      objects.set(key, { bytes: Buffer.from(bytes), mediaType });
      return facts(key);
    }),
    removeUpload: vi.fn(async (_workspace: string, key: string) => {
      objects.delete(key);
    }),
    sign: vi.fn(async (key: string, mediaType: string) => ({
      storageKey: key,
      mediaType,
      url: `https://storage.example/${key}`,
    })),
  };

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(
      await readFile(new URL('../packages/engine/migrations/001.sql', import.meta.url), 'utf8'),
    );
    await db.exec(
      'ALTER TABLE mr_jobs ADD COLUMN delivery_status text, ADD COLUMN output_evidence jsonb',
    );
    await db.exec(
      await readFile(
        new URL('../packages/engine/src/owned-assets.schema.sql', import.meta.url),
        'utf8',
      ),
    );
    pool = makePglitePool(db);
  }, 90_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    objects.clear();
    await db.exec('TRUNCATE mr_workspaces CASCADE');
    await db.query("INSERT INTO mr_workspaces(id,available_micros) VALUES('ws-pdf',100000)");
    service = new OwnedAssetService(pool, store as unknown as AssetStore);
  });

  afterAll(async () => {
    await db.close();
  });

  it('detects %PDF- magic bytes, issues .pdf input keys, and rejects disguised non-PDF payloads', () => {
    expect(inputMediaExtension('application/pdf')).toBe('pdf');
    expect(detectInputMediaType(pdfBytes)).toBe('application/pdf');
    expect(inspectInputBytes(pdfBytes, 'application/pdf')).toMatchObject({
      mediaType: 'application/pdf',
      byteLength: pdfBytes.length,
    });
    expect(createInputKey('ws-pdf', 'application/pdf')).toMatch(
      /^inputs\/ws-pdf\/[a-f0-9-]+\.pdf$/,
    );

    const fakePdf = Buffer.from('not actually a pdf', 'utf8');
    expect(detectInputMediaType(fakePdf)).toBeNull();
    expect(() => inspectInputBytes(fakePdf, 'application/pdf')).toThrow();
    expect(() => inspectInputBytes(pngBytes, 'application/pdf')).toThrow();
  });

  it('accepts .pdf keys in AssetStore.readInputIfExists and uploads/lists/validates document role in OwnedAssetService', async () => {
    const assetStore = new AssetStore('synthetic-bucket', { endpoint: 'https://s3.example.com' });
    const pdfKey = createInputKey('ws-pdf', 'application/pdf');
    expect(pdfKey.endsWith('.pdf')).toBe(true);
    vi.spyOn(assetStore.client, 'send').mockRejectedValueOnce(
      Object.assign(new Error('NotFound'), { name: 'NoSuchKey' }),
    );
    await expect(assetStore.readInputIfExists('ws-pdf', pdfKey)).resolves.toBeNull();

    const uploaded = await service.uploadDirect('ws-pdf', pdfBytes, {
      mediaType: 'application/pdf',
    });
    expect(uploaded).toMatchObject({
      state: 'ready',
      mediaType: 'application/pdf',
      byteLength: pdfBytes.length,
    });
    expect(uploaded.assetKey).toMatch(/^inputs\/ws-pdf\/[a-f0-9-]+\.pdf$/);

    const listed = await service.list('ws-pdf', { mediaTypePrefix: 'application/pdf' });
    expect(listed.items.map((item) => item.assetKey)).toEqual([uploaded.assetKey]);

    await expect(
      service.requireReady('ws-pdf', uploaded.assetKey, 'document'),
    ).resolves.toMatchObject({
      assetKey: uploaded.assetKey,
    });
    await expect(service.requireReady('ws-pdf', uploaded.assetKey, 'image')).rejects.toThrow(
      AssetError,
    );

    await expect(
      service.uploadDirect('ws-pdf', Buffer.from('%TXT-fake', 'utf8'), {
        mediaType: 'application/pdf',
      }),
    ).rejects.toMatchObject({ code: 'invalid_upload_media', statusCode: 400 });
  });

  it('publishes application/pdf in REST schemas, OpenAPI, MCP tools, and canonical asset docs', async () => {
    expect(assetListQuerySchema.parse({ mediaTypePrefix: 'application/pdf' })).toEqual({
      mediaTypePrefix: 'application/pdf',
    });
    expect(
      assetImportSchema.parse({
        source: 'url',
        url: 'https://example.com/brief.pdf',
        type: 'document',
      }),
    ).toMatchObject({ source: 'url', type: 'document' });
    const doc = openApiDocument();
    const assetsGet = doc.paths['/v1/assets']!.get as {
      parameters: Array<{ name: string; schema?: { enum?: string[] } }>;
    };
    const prefixParam = assetsGet.parameters.find((p) => p.name === 'mediaTypePrefix');
    expect(prefixParam?.schema?.enum).toContain('application/pdf');
    const assetsPost = doc.paths['/v1/assets']!.post as {
      requestBody: {
        content: {
          'multipart/form-data': { schema: { properties: { file: { description: string } } } };
        };
      };
    };
    expect(
      assetsPost.requestBody.content['multipart/form-data'].schema.properties.file.description,
    ).toContain('PDF');

    // Canonical docs must document application/pdf alongside image/video/audio
    const assetsDoc = getDocBySlug('assets');
    expect(assetsDoc?.bodyMarkdown).toContain('application/pdf');
    expect(assetsDoc?.bodyMarkdown).toContain('12');

    // Real MCP server tools/list must advertise application/pdf and document support
    const app = await buildApp({ catalog, adapters: [] });
    try {
      const initRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'pdf-test', version: '1.0.0' },
          },
        },
      });
      const sessionId = initRes.headers['mcp-session-id'];
      const listRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'mcp-session-id': String(sessionId) } : {}),
        },
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      });
      const bodyText = listRes.body;
      const jsonLine = bodyText
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6);
      const parsed = JSON.parse(jsonLine ?? bodyText) as {
        result: {
          tools: Array<{
            name: string;
            inputSchema: { properties?: Record<string, { enum?: string[] }> };
          }>;
        };
      };
      const uploadAsset = parsed.result.tools.find((t) => t.name === 'upload_asset');
      const uploadAttachment = parsed.result.tools.find((t) => t.name === 'upload_attachment');
      const assetsList = parsed.result.tools.find((t) => t.name === 'assets_list');
      expect(uploadAsset?.inputSchema.properties?.mediaType?.enum).toContain('application/pdf');
      expect(uploadAsset?.inputSchema.properties?.type?.enum).toContain('document');
      expect(uploadAttachment?.inputSchema.properties?.type?.enum).toContain('document');
      expect(assetsList?.inputSchema.properties?.mediaTypePrefix?.enum).toContain(
        'application/pdf',
      );
    } finally {
      await app.close();
    }
  });
});

describe('M1: Wan 3.0 & 3.0 Prime thinking, promptExpansion, and document file_url wiring', () => {
  for (const modelId of ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'] as const) {
    it(`surfaces boolean thinking and promptExpansion on ${modelId} without altering defaults or pricing`, () => {
      const def = getGenerationDefinition(modelId, 'text-to-video')!;
      expect(def.modelSpecificArguments).toEqual(
        expect.arrayContaining(['watermark', 'promptExpansion', 'thinking']),
      );
      expect(def.defaults.thinking).toBeUndefined();
      expect(def.defaults.promptExpansion).toBeUndefined();

      const schema = getGenerationSchema(modelId, 'text-to-video')!;
      const props = schema.properties as Record<string, { type?: string; description?: string }>;
      expect(props.thinking?.type).toBe('boolean');
      expect(props.thinking?.description).toBeTruthy();
      expect(props.promptExpansion?.type).toBe('boolean');
      expect(props.promptExpansion?.description).toBeTruthy();

      expect(
        validateGenerationInput({
          modelId,
          operation: 'text-to-video',
          input: {
            prompt: 'Test prompt.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            promptExpansion: 'disabled',
          },
        }),
      ).toContainEqual(
        expect.objectContaining({ code: 'invalid_value', field: 'input.promptExpansion' }),
      );

      const baseReq = parseGenerationRequest({
        modelId,
        operation: 'text-to-video',
        input: { prompt: 'Test prompt.', resolution: '720p', duration: 5 },
      });
      expect(baseReq.input.thinking).toBeUndefined();
      expect(baseReq.input.promptExpansion).toBeUndefined();
      const { route } = findModelRoute(modelId, 'fal', 'text-to-video');
      expect(publishedTariffQuote(route, baseReq)).not.toBeNull();
      expect(executionScopeAllows({ profile: 'unrestricted' }, route, baseReq)).toBe(true);
      const thinkingReq = parseGenerationRequest({
        modelId,
        operation: 'text-to-video',
        input: { prompt: 'Test prompt.', resolution: '720p', duration: 5, thinking: true },
      });
      expect(publishedTariffQuote(route, thinkingReq)).toBeNull();
    });
  }

  it('wires fal Wan 3.0 enable_thinking, enable_prompt_expansion, and reference-to-video file_url', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: `wan-${calls.length}` });
      }),
    });

    // Rejects non-boolean promptExpansion instead of coercing Boolean('disabled') === true
    const badExp = adapterContext('alibaba/wan-3.0', 'fal', 'text-to-video', {
      prompt: 'Test.',
      resolution: '720p',
      duration: 5,
    });
    badExp.input = {
      ...badExp.input,
      input: { ...badExp.input.input, promptExpansion: 'disabled' },
    };
    expect(fal.preflight?.(badExp)).toMatch(/boolean/i);

    await fal.submit(
      adapterContext('alibaba/wan-3.0', 'fal', 'text-to-video', {
        prompt: 'River valley at sunrise',
        resolution: '1080p',
        duration: 5,
        thinking: true,
        promptExpansion: true,
      }),
    );
    expect(calls[0]).toEqual({
      url: 'https://queue.fal.run/alibaba/wan-3.0/text-to-video',
      body: expect.objectContaining({
        enable_thinking: true,
        enable_prompt_expansion: true,
      }),
    });

    await fal.submit(
      adapterContext('alibaba/wan-3.0-prime', 'fal', 'reference-to-video', {
        prompt: 'Animate character sheet @Image1 from script',
        resolution: '720p',
        duration: 5,
        thinking: false,
        promptExpansion: false,
        references: [
          { type: 'image', asset: { url: 'https://media.example.com/char.png' } },
          { type: 'document', asset: { url: 'https://media.example.com/brief.pdf' } },
        ],
      }),
    );
    expect(calls[1]).toEqual({
      url: 'https://queue.fal.run/alibaba/wan-3.0-prime/reference-to-video',
      body: expect.objectContaining({
        enable_thinking: false,
        enable_prompt_expansion: false,
        reference_image_urls: ['https://media.example.com/char.png'],
        file_url: 'https://media.example.com/brief.pdf',
      }),
    });

    // Rejects >1 document reference
    const twoDocs = adapterContext('alibaba/wan-3.0', 'fal', 'reference-to-video', {
      prompt: 'Two docs',
      resolution: '720p',
      duration: 5,
      references: [{ type: 'document', asset: { url: 'https://media.example.com/a.pdf' } }],
    });
    twoDocs.input.input.references = [
      { type: 'document', asset: { url: 'https://media.example.com/a.pdf' } },
      { type: 'document', asset: { url: 'https://media.example.com/b.pdf' } },
    ];
    expect(fal.preflight?.(twoDocs)).toMatch(/1 document/i);
  });

  it('wires native Alibaba Wan 3.0 prompt_extend and enable_thinking while keeping document mode rejected', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const alibaba = createAlibabaAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'dashscope-test',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws-test.ap-southeast-1.maas.aliyuncs.com/api/v1',
      },
      fetch: vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ output: { task_id: 'ali-wan-1' } });
      }),
    });

    await alibaba.submit(
      adapterContext(
        'alibaba/wan-3.0',
        'alibaba',
        'text-to-video',
        {
          prompt: 'Lantern street',
          resolution: '720p',
          duration: 5,
          promptExpansion: true,
          thinking: true,
        },
        undefined,
        'ap-southeast-1',
      ),
    );
    expect(calls[0]?.body.parameters).toMatchObject({
      prompt_extend: true,
      enable_thinking: true,
    });

    const docCtx = adapterContext(
      'alibaba/wan-3.0',
      'alibaba',
      'reference-to-video',
      {
        prompt: 'Doc ref',
        resolution: '720p',
        duration: 5,
        references: [{ type: 'document', asset: { url: 'https://media.example.com/spec.pdf' } }],
      },
      undefined,
      'ap-southeast-1',
    );
    expect(alibaba.preflight?.(docCtx)).toMatch(/document mode/i);
  });
});

describe('M1: Seedream 5.0 Pro promptExpansion & Nano Banana 2.1 PDF pdf_url', () => {
  it('enforces Seedream 5.0 Pro standard|fast promptExpansion on schema, fal, and native BytePlus fail-closed', async () => {
    const schema = getGenerationSchema('bytedance/seedream-5.0-pro', 'text-to-image')!;
    const prop = (schema.properties as Record<string, { type?: string; enum?: string[] }>)
      .promptExpansion;
    expect(prop).toMatchObject({ type: 'string', enum: ['standard', 'fast'] });
    expect(
      getGenerationDefinition('bytedance/seedream-5.0-pro', 'text-to-image')!.defaults
        .promptExpansion,
    ).toBeUndefined();

    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic vase', promptExpansion: true },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        input: { prompt: 'Ceramic vase', promptExpansion: 'balanced' },
      }),
    ).toThrow(GenerationValidationError);

    const parsed = parseGenerationRequest({
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      input: { prompt: 'Ceramic vase', promptExpansion: 'fast' },
    });
    const plan = planGeneration(parsed);
    expect(plan.selectedCandidate?.estimatedCostMicros).not.toBeNull();

    const falBodies: Record<string, unknown>[] = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (_url, init) => {
        falBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ request_id: 'seedream-1' });
      }),
    });
    await fal.submit(
      adapterContext('bytedance/seedream-5.0-pro', 'fal', 'text-to-image', {
        prompt: 'Ceramic vase',
        resolution: '2K',
        aspectRatio: '1:1',
        promptExpansion: 'fast',
      }),
    );
    expect(falBodies[0]).toMatchObject({
      enhance_prompt_mode: 'fast',
    });

    const byteplus = createBytePlusAdapter({ env: { BYTEPLUS_API_KEY: 'bp-test' } });
    expect(
      byteplus.preflight?.(
        adapterContext('bytedance/seedream-5.0-pro', 'byteplus', 'text-to-image', {
          prompt: 'Ceramic vase',
          resolution: '2K',
          aspectRatio: '1:1',
          promptExpansion: 'standard',
        }),
      ),
    ).toMatch(/does not implement promptExpansion/i);
  });

  it('wires google/nano-banana-2.1:image-edit pdf_url while keeping nano-banana-pro and nano-banana-2 image-only on fal', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: `nb-${calls.length}` });
      }),
    });

    await fal.submit(
      adapterContext('google/nano-banana-2.1', 'fal', 'image-edit', {
        prompt: 'Summarize page 1 as an infographic',
        resolution: '1K',
        references: [{ type: 'document', asset: { url: 'https://media.example.com/report.pdf' } }],
      }),
    );
    expect(calls[0]).toEqual({
      url: 'https://queue.fal.run/google/nano-banana-2.1/edit',
      body: expect.objectContaining({
        pdf_url: 'https://media.example.com/report.pdf',
      }),
    });
    expect(calls[0]?.body).not.toHaveProperty('image_urls');

    await fal.submit(
      adapterContext('google/nano-banana-2.1', 'fal', 'image-edit', {
        prompt: 'Combine chart style with PDF layout',
        resolution: '1K',
        references: [
          { type: 'image', asset: { url: 'https://media.example.com/style.png' } },
          { type: 'document', asset: { url: 'https://media.example.com/report.pdf' } },
        ],
      }),
    );
    expect(calls[1]?.body).toMatchObject({
      image_urls: ['https://media.example.com/style.png'],
      pdf_url: 'https://media.example.com/report.pdf',
    });

    expect(
      fal.preflight?.(
        adapterContext('google/nano-banana-pro', 'fal', 'image-edit', {
          prompt: 'Edit with PDF',
          resolution: '1K',
          references: [
            { type: 'document', asset: { url: 'https://media.example.com/report.pdf' } },
          ],
        }),
      ),
    ).toMatch(/image references only/i);

    expect(
      fal.preflight?.(
        adapterContext('google/nano-banana-2', 'fal', 'image-edit', {
          prompt: 'Edit with PDF',
          resolution: '1K',
          references: [
            { type: 'document', asset: { url: 'https://media.example.com/report.pdf' } },
          ],
        }),
      ),
    ).toMatch(/image references only/i);
  });
});

describe('M1: Seedance 2.5 draftJobId finalization, route continuity, and adapter guards', () => {
  let db: PGlite;
  let pool: Pool;

  beforeAll(async () => {
    db = new PGlite();
    pool = makePglitePool(db);
    const engine = createEngine({ pool, statusPool: pool, adapters: [] });
    await engine.initialize();
  }, 90_000);

  afterAll(async () => {
    await db.close();
  });

  it('resolves owned draftJobId, pins Smart routeId, rejects mismatches, and submits to fal draft/complete', async () => {
    const workspaceId = 'ws-seedance';
    await db.query('INSERT INTO mr_workspaces(id,available_micros) VALUES($1,1000000)', [
      workspaceId,
    ]);
    const { route: falRoute, deployment: falDeployment } = findModelRoute(
      'bytedance/seedance-2.5',
      'fal',
      'text-to-video',
    );
    const { route: byteplusRoute } = findModelRoute(
      'bytedance/seedance-2.5',
      'byteplus',
      'text-to-video',
    );

    const draftJobId = randomUUID();
    const draftInput = parseGenerationRequest({
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      input: { prompt: 'Ocean cliff at dusk', resolution: '480p', duration: 5, draft: true },
    });
    const falDraftToken = 'draft_gAAAAAB_verified_opaque_token_42';
    await db.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,upstream_id,provider_draft_id,reserved_micros,settled_micros,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,$6,'succeeded','fal-draft-request-42',$7,0,0,now())`,
      [
        draftJobId,
        workspaceId,
        `draft-${draftJobId}`,
        JSON.stringify(draftInput),
        JSON.stringify(falRoute),
        JSON.stringify(falDeployment),
        falDraftToken,
      ],
    );

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: vi.fn(async (url, init) => {
        const urlStr = String(url);
        if (urlStr.endsWith('/status')) {
          return Response.json({ status: 'COMPLETED' });
        }
        if (urlStr.includes('/requests/fal-draft-poll-req')) {
          return Response.json({
            video: { url: 'https://cdn.fal.example/draft.mp4', content_type: 'video/mp4' },
            seed: 990419361,
            draft_id: falDraftToken,
          });
        }
        calls.push({ url: urlStr, body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: 'fal-final-99' });
      }),
    });
    const byteplusVideo = createBytePlusVideoAdapter({ env: { BYTEPLUS_API_KEY: 'bp-test' } });

    // Verify fal.poll() extracts output.draft_id (distinct from queue request_id) into providerDraftId
    const polledDraft = await fal.poll({
      ...adapterContext('bytedance/seedance-2.5', 'fal', 'text-to-video', {
        prompt: 'Ocean cliff at dusk',
        resolution: '480p',
        duration: 5,
        draft: true,
      }),
      upstreamId: 'fal-draft-poll-req',
    });
    expect(polledDraft.status).toBe('succeeded');
    expect(polledDraft.providerDraftId).toBe(falDraftToken);

    const engine = createEngine({
      pool,
      statusPool: pool,
      adapters: [fal, byteplusVideo],
    });

    // Public getJob() must never expose private provider_draft_id tokens
    const publicDraftJob = await engine.getJob(workspaceId, draftJobId);
    expect(publicDraftJob).toBeTruthy();
    expect(JSON.stringify(publicDraftJob)).not.toContain(falDraftToken);

    const finalizeReq = parseGenerationRequest({
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      input: {
        prompt: 'Ocean cliff at dusk',
        draftJobId,
        codec: 'H265',
      },
    });
    expect(finalizeReq.input.resolution).toBe('1080p');

    const resolved = await engine.resolveInput(workspaceId, finalizeReq);
    expect(resolved.routeId).toBe(falRoute.id);

    const execRoutes = await engine.executableForWorkspace(workspaceId, finalizeReq);
    expect(execRoutes).toEqual([falRoute.id]);

    await expect(engine.resolveInput('other-ws', finalizeReq)).rejects.toMatchObject({
      code: 'invalid_continuation',
    });
    await expect(
      engine.resolveInput(workspaceId, { ...finalizeReq, routeId: byteplusRoute.id }),
    ).rejects.toMatchObject({ code: 'continuation_route_mismatch' });

    // Operation mismatch and immutable setting overrides must be rejected in schema, engine, and adapter preflight
    await expect(
      engine.resolveInput(workspaceId, { ...finalizeReq, operation: 'image-to-video' }),
    ).rejects.toMatchObject({ code: 'invalid_continuation' });
    await expect(
      engine.resolveInput(workspaceId, {
        ...finalizeReq,
        input: { ...finalizeReq.input, duration: 8 },
      }),
    ).rejects.toMatchObject({ code: 'invalid_generation_input' });
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Ocean cliff at dusk', draftJobId, duration: 5 },
      }),
    ).toThrow(GenerationValidationError);
    expect(
      fal.preflight!({
        route: falRoute,
        deployment: falDeployment,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: { prompt: 'Ocean cliff at dusk', resolution: '1080p', draftJobId, audio: false },
        },
        previousUpstreamId: falDraftToken,
      }),
    ).toMatch(/inherits audio from the source draft/i);

    // Draft jobs without a persisted provider_draft_id (even with upstream_id set) must be rejected
    const draftMissingTokenId = randomUUID();
    await db.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,upstream_id,provider_draft_id,reserved_micros,settled_micros,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,$6,'succeeded','fal-draft-request-no-token',NULL,0,0,now())`,
      [
        draftMissingTokenId,
        workspaceId,
        `draft-notoken-${draftMissingTokenId}`,
        JSON.stringify(draftInput),
        JSON.stringify(falRoute),
        JSON.stringify(falDeployment),
      ],
    );
    await expect(
      engine.resolveInput(
        workspaceId,
        parseGenerationRequest({
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: { prompt: 'Ocean cliff at dusk', draftJobId: draftMissingTokenId },
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_continuation' });

    const ctx = adapterContext(
      'bytedance/seedance-2.5',
      'fal',
      'text-to-video',
      {
        prompt: 'Ocean cliff at dusk',
        resolution: '1080p',
        draftJobId,
        codec: 'H265',
      },
      falDraftToken,
    );
    const submitted = await fal.submit(ctx);
    expect(submitted).toEqual({ upstreamId: 'fal-final-99' });
    expect(calls[0]).toEqual({
      url: 'https://queue.fal.run/bytedance/seedance-2.5/draft/complete',
      body: {
        draft_id: falDraftToken,
        resolution: '1080p',
        codec: 'H265',
      },
    });

    // Rejects combining draft + draftJobId, non-1080p resolution, Flash draftJobId, non-draft job, and native BytePlus
    const nonDraftJobId = randomUUID();
    await db.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,upstream_id,reserved_micros,settled_micros,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,$6,'succeeded','fal-nondraft-1',0,0,now())`,
      [
        nonDraftJobId,
        workspaceId,
        `nondraft-${nonDraftJobId}`,
        JSON.stringify(
          parseGenerationRequest({
            modelId: 'bytedance/seedance-2.5',
            operation: 'text-to-video',
            input: { prompt: 'Standard render', resolution: '720p', duration: 5 },
          }),
        ),
        JSON.stringify(falRoute),
        JSON.stringify(falDeployment),
      ],
    );
    await expect(
      engine.resolveInput(
        workspaceId,
        parseGenerationRequest({
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: { prompt: 'Finalize non-draft', resolution: '1080p', draftJobId: nonDraftJobId },
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_continuation' });

    // Accepts draftJobId on image-to-video and reference-to-video without requiring firstFrame or references
    expect(
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: { prompt: 'Finalize I2V draft', draftJobId, codec: 'H264' },
      }).input.resolution,
    ).toBe('1080p');
    expect(
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'reference-to-video',
        input: { prompt: 'Finalize R2V draft', draftJobId, codec: 'auto' },
      }).input.resolution,
    ).toBe('1080p');

    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Bad', resolution: '480p', draft: true, draftJobId },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5-flash',
        operation: 'text-to-video',
        input: { prompt: 'Bad flash', resolution: '720p', draftJobId },
      }),
    ).toThrow(GenerationValidationError);
    expect(
      byteplusVideo.preflight?.(
        adapterContext('bytedance/seedance-2.5', 'byteplus', 'text-to-video', {
          prompt: 'Bad bp',
          resolution: '1080p',
          draftJobId,
        }),
      ),
    ).toBe(
      'Native BytePlus Seedance 2.5 drafts cannot be finalized through OpenGen; start a new draft on fal, Pika, or Runway to use draft finalization.',
    );
  });
});

describe('M1: /api/generations query forwarding, same-model comparison, aspectRatios, and schema descriptions', () => {
  it('forwards query strings in GET /api/generations and preserves X-Next-Cursor', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(
        'https://backend.example.com/v1/generations?modelId=bytedance%2Fseedance-2.5&limit=10&cursor=cur-1',
      );
      return new Response(JSON.stringify([{ id: 'job-1' }]), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-next-cursor': 'cur-2',
        },
      });
    });
    vi.stubEnv('MEDIA_ROUTER_API_URL', 'https://backend.example.com');
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    try {
      const { GET } = await import('../apps/web/app/api/generations/route');
      const res = await GET(
        new Request(
          'https://web.example.com/api/generations?modelId=bytedance%2Fseedance-2.5&limit=10&cursor=cur-1',
        ),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('x-next-cursor')).toBe('cur-2');
      expect(await res.json()).toEqual([{ id: 'job-1' }]);
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('allows same-model distinct routes in submitComparison while rejecting identical [routeA, routeA]', async () => {
    const db = new PGlite();
    const pool = makePglitePool(db);
    try {
      const routes = catalog.routes.filter(
        (route) =>
          route.modelId === 'google/nano-banana-2' &&
          route.operations.includes('text-to-image') &&
          route.status !== 'retired',
      );
      expect(routes.length).toBeGreaterThanOrEqual(2);
      const [r1, r2] = routes as [(typeof routes)[number], (typeof routes)[number]];
      const adapters: ProviderAdapter[] = [
        {
          id: r1.adapter!,
          isConfigured: () => true,
          submit: vi.fn(async () => ({ upstreamId: 'u1' })),
          poll: vi.fn(async () => ({ status: 'running' as const })),
        },
        ...(r2.adapter !== r1.adapter
          ? [
              {
                id: r2.adapter!,
                isConfigured: () => true,
                submit: vi.fn(async () => ({ upstreamId: 'u2' })),
                poll: vi.fn(async () => ({ status: 'running' as const })),
              },
            ]
          : []),
      ];
      const engine = createEngine({
        pool,
        statusPool: pool,
        adapters,
        storage: { putOutput: vi.fn() } as unknown as AssetStore,
      });
      await engine.initialize();
      await db.query("INSERT INTO mr_workspaces(id,available_micros) VALUES('ws-cmp',1000000)");
      const principal = {
        workspaceId: 'ws-cmp',
        scopes: ['read' as const, 'generate' as const],
        bootstrap: true,
      };

      await expect(
        engine.submitComparison(principal, {
          prompt: 'Identical route test',
          routeIds: [r1.id, r1.id],
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'incompatible_comparison' });

      const run = await engine.submitComparison(principal, {
        prompt: 'Same model cross-route test',
        routeIds: [r1.id, r2.id],
        idempotencyKey: randomUUID(),
      });
      expect(run.jobs.map((job) => job.routeId)).toEqual([r1.id, r2.id]);
    } finally {
      await db.close();
    }
  });

  it('excludes source aspectRatio on all 48 text-only pairs, tightens image aspectRatios, and provides schema descriptions', () => {
    let textOnlyPairs = 0;
    for (const modelId of generationModelIds) {
      for (const operation of generationOperations) {
        const schema = getGenerationSchema(modelId, operation);
        if (!schema) continue;
        const props = schema.properties as Record<
          string,
          { enum?: string[]; description?: string }
        >;
        for (const [field, prop] of Object.entries(props)) {
          expect(
            typeof prop.description === 'string' && prop.description.trim().length > 0,
            `${modelId}:${operation}.${field} missing description`,
          ).toBe(true);
        }
        if (operation === 'text-to-image' || operation === 'text-to-video') {
          textOnlyPairs += 1;
          const def = getGenerationDefinition(modelId, operation)!;
          expect(def.capabilities.aspectRatios).not.toContain('source');
          expect(props.aspectRatio?.enum).not.toContain('source');
        }
      }
    }
    expect(textOnlyPairs).toBe(56);

    expect(
      getGenerationDefinition('openai/gpt-image-2.6-sunburst', 'text-to-image')!.capabilities
        .aspectRatios,
    ).toEqual(['1:1', '16:9', '9:16', '4:3', '3:4']);
    expect(
      getGenerationDefinition('openai/gpt-image-2.6-sunburst', 'image-edit')!.capabilities
        .aspectRatios,
    ).toEqual(['1:1', '16:9', '9:16', '4:3', '3:4']);
    expect(
      getGenerationDefinition('bytedance/seedream-5.0-pro', 'text-to-image')!.capabilities
        .aspectRatios,
    ).toEqual(['auto', '21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16']);
    expect(
      getGenerationDefinition('bytedance/seedream-5.0-pro', 'image-edit')!.capabilities
        .aspectRatios,
    ).toEqual(['auto', 'source', '21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16']);
    expect(
      getGenerationDefinition('bfl/flux-3-image', 'text-to-image')!.capabilities.aspectRatios,
    ).toContain('9:21');
    expect(
      getGenerationDefinition('bfl/flux-3-klein', 'text-to-image')!.capabilities.aspectRatios,
    ).toEqual([
      'auto',
      '21:9',
      '2:1',
      '16:9',
      '3:2',
      '7:5',
      '4:3',
      '5:4',
      '1:1',
      '4:5',
      '3:4',
      '5:7',
      '2:3',
      '9:16',
      '1:2',
      '9:21',
    ]);
    expect(
      getGenerationDefinition('minimax/h3-image', 'text-to-image')!.capabilities.aspectRatios,
    ).toEqual(expect.arrayContaining(['21:9', '20:9', '5:2', '7:5', '5:7', '9:20', '9:21']));
  });

  it('retains multi-route aspect ratios in shared validation while adapters enforce narrower route subsets', () => {
    const replicate = createReplicateAdapter({ env: { REPLICATE_API_TOKEN: 'r8_test' } });
    const fal = createFalAdapter({ env: { FAL_KEY: 'fal_test' } });
    const byteplus = createBytePlusAdapter({ env: { ARK_API_KEY: 'ark_test' } });
    const bfl = createBflAdapter({ env: { BFL_API_KEY: 'bfl_test' } });

    for (const aspectRatio of ['21:9', '3:2', '2:3'] as const) {
      const validated = parseGenerationRequest({
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        input: { prompt: 'Studio portrait', resolution: '1K', aspectRatio },
      });
      expect(validated.input.aspectRatio).toBe(aspectRatio);
      expect(
        replicate.preflight!(
          adapterContext('bytedance/seedream-5.0-pro', 'replicate', 'text-to-image', {
            prompt: 'Studio portrait',
            resolution: '1K',
            aspectRatio,
          }),
        ),
      ).toBeNull();
      expect(
        fal.preflight!(
          adapterContext('bytedance/seedream-5.0-pro', 'fal', 'text-to-image', {
            prompt: 'Studio portrait',
            resolution: '1K',
            aspectRatio,
          }),
        ),
      ).toBeNull();
      expect(
        byteplus.preflight!(
          adapterContext('bytedance/seedream-5.0-pro', 'byteplus', 'text-to-image', {
            prompt: 'Studio portrait',
            resolution: '1K',
            aspectRatio,
          }),
        ),
      ).toBeNull();
    }

    // Seedream 5.0 Pro image-edit aspectRatio="source" stays supported on Replicate while fal/BytePlus reject it
    const sourceEditInput = {
      prompt: 'Studio portrait',
      resolution: '1K',
      aspectRatio: 'source',
      references: [{ type: 'image' as const, asset: { url: 'https://assets.example.com/in.png' } }],
    };
    expect(
      replicate.preflight!(
        adapterContext('bytedance/seedream-5.0-pro', 'replicate', 'image-edit', sourceEditInput),
      ),
    ).toBeNull();
    expect(
      fal.preflight!(
        adapterContext('bytedance/seedream-5.0-pro', 'fal', 'image-edit', sourceEditInput),
      ),
    ).toMatch(/Unsupported exact Seedream dimensions/i);
    expect(
      byteplus.preflight!(
        adapterContext('bytedance/seedream-5.0-pro', 'byteplus', 'image-edit', sourceEditInput),
      ),
    ).toMatch(/Unsupported exact Seedream dimensions/i);

    for (const [modelId, aspectRatio] of [
      ['bfl/flux-3-image', '9:21'],
      ['bfl/flux-3-klein', '2:1'],
      ['bfl/flux-3-klein', '9:21'],
    ] as const) {
      const validated = parseGenerationRequest({
        modelId,
        operation: 'text-to-image',
        input: { prompt: 'Studio portrait', resolution: '1K', aspectRatio },
      });
      expect(validated.input.aspectRatio).toBe(aspectRatio);
      expect(
        bfl.preflight!(
          adapterContext(modelId, 'bfl', 'text-to-image', {
            prompt: 'Studio portrait',
            resolution: '1K',
            aspectRatio,
          }),
        ),
      ).toBeNull();
      expect(
        fal.preflight!(
          adapterContext(modelId, 'fal', 'text-to-image', {
            prompt: 'Studio portrait',
            resolution: '1K',
            aspectRatio,
          }),
        ),
      ).toMatch(/Unsupported FLUX 3/i);
    }
  });
});
