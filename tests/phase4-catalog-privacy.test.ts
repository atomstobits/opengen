import { createHash, randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  catalog,
  getCollection,
  getCollectionDetail,
  getRoute,
  getRoutePrivacyDisclosure,
  listCollections,
  validateCatalog,
} from '@media-router/catalog';
import type {
  Catalog,
  CatalogCollectionDetail,
  CatalogCollectionSummary,
  Job,
  PricingEstimateResponse,
  PublicPrivacyDisclosure,
  Route,
} from '@media-router/contracts';
import {
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import {
  CORE_LEGACY_MIGRATION_NAMES,
  createEngine,
  createMediaCapabilitySigner,
  createMediaCapabilityToken,
  parseMediaCapabilityUrl,
  verifyMediaCapabilityToken,
  type AssetStore,
} from '@media-router/engine';
import {
  DeliveryStore,
  type DeliveryDatabase,
  type DeliveryScope,
  type DeliveryStorage,
} from '../packages/engine/src/delivery.js';
import { detectedMediaType } from '../packages/engine/src/output.js';
import { OpenGen } from '@media-router/sdk';
import { runCommand } from '../apps/cli/src/index';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { jobResultHtml } from '../apps/server/src/mcp-job-preview';
import { openApiDocument } from '../apps/server/src/openapi';
import { buildBaselineEndpoints } from '../apps/web/app/docs/api/baseline';
import { nativeGateway } from '../apps/web/app/native-gateway';
import { registeredBackendPath } from '../apps/web/app/registered-http';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
beforeEach(() => {
  vi.stubEnv('MEDIA_ROUTER_API_URL', '');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const spec = openApiDocument(true);
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: spec.components });
}

const mediaSecret = 'p'.repeat(64);
const publicOrigin = 'https://opengen.example';
const jobId = '11111111-1111-4111-8111-111111111111';
const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

// Minimal valid WAV (RIFF + 4-byte size + WAVE + fmt chunk)
const validWavBytes = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WAVEfmt '),
  Buffer.alloc(24),
]);

// Minimal valid MP3: 10-byte ID3v2.3 header (size 0) followed by MPEG1 Layer III frame header (0xFF 0xFB 0x90 0x00)
const validMp3Bytes = Buffer.concat([
  Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from([0xff, 0xfb, 0x90, 0x00]),
  Buffer.alloc(32),
]);

// Spoofed ID3 header with HTML payload and no MPEG audio frame sync
const spoofedMp3Bytes = Buffer.concat([
  Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from('<html><body>not audio</body></html>'),
]);

function makeAudioJob(mediaType: 'audio/mpeg' | 'audio/wav' = 'audio/mpeg'): Job {
  const ext = mediaType === 'audio/wav' ? 'wav' : 'mp3';
  const { token, expiresAt } = createMediaCapabilityToken({
    key: `outputs/${jobId}/${fileId}.${ext}`,
    mediaType,
    secret: mediaSecret,
    expiresInSeconds: 600,
  });
  return {
    id: jobId,
    workspaceId: 'default',
    status: 'succeeded',
    deliveryStatus: 'available',
    input: {
      modelId: 'minimax/speech-02-hd',
      operation: 'text-to-speech',
      input: {
        prompt: 'Welcome to OpenGen.',
        voice: 'English_expressive_narrator',
        outputFormat: ext,
      },
      billing: 'managed',
    },
    routeId: 'minimax-undisclosed/minimax-speech-02-hd',
    deploymentId: 'minimax-undisclosed',
    upstreamId: null,
    outputs: [
      {
        url: `${publicOrigin}/media/${token}`,
        mediaType,
        fidelity: 'unverified',
        expiresAt,
      },
    ],
    error: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:02.000Z',
    reservedMicros: 100_000,
    settledMicros: 100_000,
    attemptCount: 1,
    executionTiming: null,
  };
}

function makeMockEngine(overrides: Partial<EngineLike> = {}): EngineLike {
  return {
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('unused');
    },
    getJob: async () => null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('unused');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
    ...overrides,
  };
}

describe('WS 4.1 — Curated Collections API & UI', () => {
  it('derives non-empty factual collections strictly from catalog capabilities', () => {
    expect(validateCatalog()).toEqual([]);
    const collections = listCollections(catalog);
    const slugs = collections.map((item) => item.slug);
    expect(slugs).toEqual([
      'fast-image',
      'image-editing',
      'image-utilities',
      'text-to-video',
      'image-to-video',
      'audio-enabled-video',
      'reference-consistent-video',
      'text-to-audio',
      'text-to-speech',
      'code-to-video',
      '3d-generation',
      'world-models',
      'open-weights',
    ]);

    for (const summary of collections) {
      expect(summary.modelCount).toBeGreaterThan(0);
      expect(summary.modelCount).toBe(summary.modelIds.length);
      expect(summary.criteria.length).toBeGreaterThan(10);
      expect(getCollection(summary.slug)).toEqual(summary);
      const detail = getCollectionDetail(summary.slug, catalog)!;
      expect(detail.models.map((m) => m.id)).toEqual(summary.modelIds);
      expect(detail.routes.length).toBeGreaterThan(0);
    }

    const openWeights = getCollectionDetail('open-weights', catalog)!;
    expect(openWeights.models.every((model) => model.openness === 'open-weights')).toBe(true);

    const tts = getCollectionDetail('text-to-speech', catalog)!;
    expect(tts.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['elevenlabs/eleven-v4', 'minimax/speech-02-hd']),
    );
    expect(tts.models.every((model) => model.modality === 'audio')).toBe(true);

    const utilities = getCollectionDetail('image-utilities', catalog)!;
    expect(utilities.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['clarity/clarity-upscaler', 'bria/remove-background']),
    );

    const audioVideo = getCollectionDetail('audio-enabled-video', catalog)!;
    expect(
      audioVideo.models.every((model) => {
        const defs = [
          getGenerationDefinition(model.id, 'text-to-video'),
          getGenerationDefinition(model.id, 'image-to-video'),
          getGenerationDefinition(model.id, 'reference-to-video'),
          getGenerationDefinition(model.id, 'video-edit'),
          getGenerationDefinition(model.id, 'video-extend'),
        ].filter(Boolean);
        return (
          model.modality === 'video' &&
          defs.some(
            (def) =>
              def!.capabilities.audio === 'switchable' || def!.capabilities.audio === 'always-on',
          )
        );
      }),
    ).toBe(true);
  });

  it('validates against OpenAPI 3.1 and keeps parity across REST, Next.js fallback, MCP, SDK, and CLI', async () => {
    expect(registeredBackendPath('/v1/collections', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/collections/text-to-speech', 'GET')).toBe(true);

    // /docs/api baseline metadata treats both collection endpoints as public models operations
    const baseline = buildBaselineEndpoints();
    expect(baseline.find((ep) => ep.operationId === 'collections.list')).toMatchObject({
      method: 'GET',
      path: '/v1/collections',
      tags: ['models'],
      publicAccess: true,
    });
    expect(baseline.find((ep) => ep.operationId === 'collections.get')).toMatchObject({
      method: 'GET',
      path: '/v1/collections/{slug}',
      tags: ['models'],
      publicAccess: true,
    });

    const app = await buildApp({
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    const listRes = await app.inject({ method: 'GET', url: '/v1/collections' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers['cache-control']).toContain('public');
    const listBody = listRes.json() as { data: CatalogCollectionSummary[] };

    const validateList = compile(
      (
        spec.paths['/v1/collections']!.get as {
          responses: {
            '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
          };
        }
      ).responses['200'].content['application/json'].schema,
    );
    expect(validateList(listBody), JSON.stringify(validateList.errors)).toBe(true);

    const detailRes = await app.inject({ method: 'GET', url: '/v1/collections/text-to-speech' });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.headers['cache-control']).toContain('public');
    const detailBody = detailRes.json() as CatalogCollectionDetail;

    const validateDetail = compile(
      (
        spec.paths['/v1/collections/{slug}']!.get as {
          responses: {
            '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
          };
        }
      ).responses['200'].content['application/json'].schema,
    );
    expect(validateDetail(detailBody), JSON.stringify(validateDetail.errors)).toBe(true);
    expect(detailBody.routes.every((route) => route.privacyDisclosure !== undefined)).toBe(true);

    const notFoundRes = await app.inject({ method: 'GET', url: '/v1/collections/does-not-exist' });
    expect(notFoundRes.statusCode).toBe(404);
    expect(notFoundRes.json()).toMatchObject({ error: { code: 'collection_not_found' } });

    // Next.js local catalog fallback parity (MEDIA_ROUTER_API_URL unset)
    const gwList = await nativeGateway(new Request(`${publicOrigin}/v1/collections`));
    expect(gwList.status).toBe(200);
    expect(await gwList.json()).toEqual(listBody);

    const gwDetail = await nativeGateway(
      new Request(`${publicOrigin}/v1/collections/text-to-speech`),
    );
    expect(gwDetail.status).toBe(200);
    expect(await gwDetail.json()).toEqual(detailBody);

    const gwNotFound = await nativeGateway(new Request(`${publicOrigin}/v1/collections/unknown`));
    expect(gwNotFound.status).toBe(404);
    expect(await gwNotFound.json()).toMatchObject({ error: { code: 'collection_not_found' } });

    // SDK parity (public, no apiKey required; SDK unwraps list `.data` like models()/routes()/pricing())
    const sdk = new OpenGen({ baseUrl });
    expect(await sdk.collections()).toEqual(listBody.data);
    expect(await sdk.collection('text-to-speech')).toEqual(detailBody);

    // CLI parity (public, no apiKey required)
    const cliList = await runCommand(['collections'], { client: sdk });
    expect(cliList).toEqual(listBody.data);

    const cliDetail = await runCommand(['collections', 'text-to-speech'], { client: sdk });
    expect(cliDetail).toEqual(detailBody);

    // MCP parity on /mcp/readonly (anonymous read-only)
    const mcp = new Client({ name: 'phase4-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/readonly`));
    await mcp.connect(transport);
    try {
      const tools = await mcp.listTools();
      const findTool = tools.tools.find((tool) => tool.name === 'find_models');
      expect(findTool?.annotations?.readOnlyHint).toBe(true);
      // Unauthenticated /mcp/readonly must expose ONLY the 4 public zero-auth discovery tools
      // and never advertise workspace-private or write/mutating tools
      expect(tools.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        'estimate_cost',
        'find_models',
        'get_model',
        'search_docs',
      ]);
      for (const gatedTool of [
        'balance',
        'analytics',
        'job_get',
        'jobs_list',
        'assets_list',
        'generate',
        'job_cancel',
        'purge_job_outputs',
        'upload_asset',
        'upload_attachment',
        'delete_asset',
      ]) {
        expect(tools.tools.some((tool) => tool.name === gatedTool)).toBe(false);
      }

      const mcpList = await mcp.callTool({
        name: 'find_models',
        arguments: { listCollections: true },
      });
      expect(mcpList.structuredContent).toEqual({ collections: listBody.data });

      const mcpGet = await mcp.callTool({
        name: 'find_models',
        arguments: { collection: 'text-to-speech' },
      });
      // REST keeps the full collection. MCP names the same models and leaves details to get_model.
      const mcpBody = mcpGet.structuredContent as {
        collection: { slug: string; name: string };
        models: Array<{ id: string }>;
      };
      expect(mcpBody.collection).toMatchObject({ slug: detailBody.slug, name: detailBody.name });
      expect(mcpBody.models.map((model) => model.id).sort()).toEqual(
        detailBody.models.map((model: { id: string }) => model.id).sort(),
      );
      expect(mcpGet.structuredContent).not.toHaveProperty('routes');
    } finally {
      await mcp.close();
    }
  });

  it('renders collection filter pills and filters models by initialCollection on /models SSR', async () => {
    const result = await build({
      stdin: {
        contents: `export { ModelsCatalog } from './apps/web/app/catalog-browser';`,
        resolveDir: process.cwd(),
        loader: 'tsx',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      jsx: 'automatic',
      external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
      plugins: [
        {
          name: 'css-empty',
          setup(builder) {
            builder.onLoad({ filter: /\.css$/ }, () => ({
              contents: 'export default {};',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const mod = {
      exports: {} as {
        ModelsCatalog: ComponentType<{
          catalog: Catalog;
          collections?: readonly CatalogCollectionSummary[];
          initialCollection?: string;
        }>;
      },
    };
    new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
      createRequire(import.meta.url),
      mod,
      mod.exports,
    );

    const html = renderToStaticMarkup(
      createElement(mod.exports.ModelsCatalog, {
        catalog,
        collections: listCollections(catalog),
        initialCollection: 'text-to-speech',
      }),
    );
    expect(html).toContain('data-testid="collection-pills"');
    expect(html).toContain('data-collection-slug="text-to-speech"');
    expect(html).toContain('data-testid="collection-criteria"');
    expect(html).toContain('elevenlabs/eleven-v4');
    expect(html).toContain('minimax/speech-02-hd');
    expect(html).not.toContain('data-model-id="bytedance/seedance-2.5"');
  });
});

describe('WS 4.2 — Supplier Privacy Disclosures on Routes & Catalog', () => {
  it('enforces unknown-is-null invariants, dated HTTPS evidence, and never infers ZDR from X-Fal-Store-IO', () => {
    const validateDisclosure = compile(
      (spec.components as { schemas: Record<string, Record<string, unknown>> }).schemas
        .PublicPrivacyDisclosure!,
    );

    const deploymentsById = new Map(catalog.deployments.map((d) => [d.id, d]));
    for (const route of catalog.routes) {
      const deployment = deploymentsById.get(route.deploymentId)!;
      const disclosure: PublicPrivacyDisclosure = getRoutePrivacyDisclosure(route, catalog);
      expect(validateDisclosure(disclosure), JSON.stringify(validateDisclosure.errors)).toBe(true);
      // Processing regions are disclosed ONLY when explicitly documented on the deployment (never inferred from endpointRegion).
      if (deployment.processingRegions?.length) {
        expect(disclosure.processingRegions.value).toEqual(deployment.processingRegions);
        expect(disclosure.processingRegions.evidence?.source).toMatch(/^https:\/\//);
      } else {
        expect(disclosure.processingRegions).toEqual({ value: null, evidence: null });
      }
      // Unknown storage residency, payload history, logs, retention, and ZDR must stay null.
      expect(disclosure.storageRegions).toEqual({ value: null, evidence: null });
      expect(disclosure.payloadHistory).toEqual({ value: null, evidence: null });
      expect(disclosure.deploymentLogs).toEqual({ value: null, evidence: null });
      expect(disclosure.maxDataRetentionSeconds).toEqual({ value: null, evidence: null });
      expect(disclosure.zeroDataRetention).toEqual({ value: null, evidence: null });

      const facts = [
        disclosure.endpointRegion,
        disclosure.inferenceScope,
        disclosure.processingRegions,
        disclosure.storageRegions,
        disclosure.payloadHistory,
        disclosure.deploymentLogs,
        disclosure.maxDataRetentionSeconds,
        disclosure.zeroDataRetention,
        disclosure.controls.payloadHistoryOptOut,
        disclosure.controls.outputExpiryControl,
        disclosure.controls.privateOutputAcl,
      ];
      for (const fact of facts) {
        if (fact.value !== null) {
          expect(fact.evidence).not.toBeNull();
          expect(fact.evidence!.source).toMatch(/^https:\/\//);
          expect(fact.evidence!.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        } else {
          expect(fact.evidence).toBeNull();
        }
      }
    }

    // fal routes document optional request controls, NEVER zeroDataRetention.
    const falRoute = getRoute('fal-undisclosed/bria-remove-background')!;
    const falDisclosure = getRoutePrivacyDisclosure(falRoute, catalog);
    expect(falDisclosure.controls.payloadHistoryOptOut.value).toBe(true);
    expect(falDisclosure.controls.payloadHistoryOptOut.evidence?.source).toBe(
      'https://fal.ai/docs/documentation/model-apis/common-parameters',
    );
    expect(falDisclosure.controls.outputExpiryControl.value).toBe(true);
    expect(falDisclosure.controls.privateOutputAcl.value).toBe(true);
    expect(falDisclosure.zeroDataRetention).toEqual({ value: null, evidence: null });
    expect(falDisclosure.endpointRegion).toEqual({ value: null, evidence: null });
    expect(falDisclosure.notes.join(' ')).toContain('X-Fal-Store-IO: 0');
    expect(falDisclosure.notes.join(' ')).toContain('Zero Data Retention');

    // Regional endpoints disclose endpointRegion only, never processing/storage residency.
    const alibabaSg = getRoute('alibaba/ap-southeast-1/wan-3.0')!;
    const alibabaDisclosure = getRoutePrivacyDisclosure(alibabaSg, catalog);
    expect(alibabaDisclosure.endpointRegion.value).toBe('ap-southeast-1');
    expect(alibabaDisclosure.endpointRegion.evidence?.source).toMatch(/^https:\/\//);
    expect(alibabaDisclosure.processingRegions).toEqual({ value: null, evidence: null });
    expect(alibabaDisclosure.storageRegions).toEqual({ value: null, evidence: null });
  });

  it('exposes identical privacyDisclosure across REST /v1/routes, /v1/catalog, Next.js fallback, and MCP get_model', async () => {
    const app = await buildApp({
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    const routesRes = await app.inject({
      method: 'GET',
      url: '/v1/routes?modelId=bria/remove-background',
    });
    expect(routesRes.statusCode).toBe(200);
    const routesBody = routesRes.json() as { data: Route[] };
    expect(routesBody.data).toHaveLength(3);
    for (const route of routesBody.data) {
      expect(route.privacyDisclosure).toEqual(getRoutePrivacyDisclosure(route, catalog));
    }

    const catalogRes = await app.inject({ method: 'GET', url: '/v1/catalog' });
    expect(catalogRes.statusCode).toBe(200);
    const catalogBody = catalogRes.json() as Catalog;
    const falBriaInCatalog = catalogBody.routes.find(
      (r) => r.id === 'fal-undisclosed/bria-remove-background',
    );
    expect(falBriaInCatalog?.privacyDisclosure).toEqual(
      getRoutePrivacyDisclosure(getRoute('fal-undisclosed/bria-remove-background')!, catalog),
    );

    // Next.js local fallback parity on /v1/routes; deleted /v1/series returns 404
    const gwRoutes = await nativeGateway(
      new Request(`${publicOrigin}/v1/routes?modelId=bria/remove-background`),
    );
    expect(gwRoutes.status).toBe(200);
    expect(await gwRoutes.json()).toEqual(routesBody);

    const seriesRes = await app.inject({
      method: 'GET',
      url: '/v1/series/bria/remove-background',
    });
    expect(seriesRes.statusCode).toBe(404);
    const gwSeries = await nativeGateway(
      new Request(`${publicOrigin}/v1/series/bria/remove-background`),
    );
    expect(gwSeries.status).toBe(404);

    // MCP get_model parity across all route-bearing branches: route, non-series model, and series
    const mcp = new Client({ name: 'phase4-privacy-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/readonly`));
    await mcp.connect(transport);
    try {
      // 1. Route lookup (compact preserves honest null facts; full matches canonical PublicPrivacyDisclosure)
      const mcpRouteCompact = await mcp.callTool({
        name: 'get_model',
        arguments: { id: 'fal-undisclosed/bria-remove-background' },
      });
      expect(
        (
          mcpRouteCompact.structuredContent as {
            route: { privacyDisclosure: Record<string, unknown> };
          }
        ).route.privacyDisclosure,
      ).toMatchObject({
        endpointRegion: null,
        zeroDataRetention: null,
        processingRegions: null,
        storageRegions: null,
      });
      const mcpRoute = await mcp.callTool({
        name: 'get_model',
        arguments: { id: 'fal-undisclosed/bria-remove-background', detail: 'full' },
      });
      const routePayload = mcpRoute.structuredContent as {
        route: Route;
      };
      expect(routePayload.route.privacyDisclosure).toEqual(falBriaInCatalog?.privacyDisclosure);

      // 2. Non-series exact model lookup (`if (model && !series)` branch)
      const mcpModel = await mcp.callTool({
        name: 'get_model',
        arguments: { id: 'minimax/h3-max', detail: 'full' },
      });
      const modelPayload = mcpModel.structuredContent as {
        model: { id: string };
        routes: Route[];
      };
      expect(modelPayload.model.id).toBe('minimax/h3-max');
      expect(modelPayload.routes.length).toBeGreaterThan(0);
      for (const route of modelPayload.routes) {
        expect(route.privacyDisclosure).toEqual(getRoutePrivacyDisclosure(route, catalog));
      }

      // 3. Series lookup (`if (series)` branch)
      const mcpSeries = await mcp.callTool({
        name: 'get_model',
        arguments: { id: 'bria/remove-background', detail: 'full' },
      });
      const seriesPayload = mcpSeries.structuredContent as {
        series: { id: string };
        routes: Route[];
      };
      expect(seriesPayload.series.id).toBe('bria/remove-background');
      expect(seriesPayload.routes).toHaveLength(3);
      for (const route of seriesPayload.routes) {
        expect(route.privacyDisclosure).toEqual(getRoutePrivacyDisclosure(route, catalog));
      }
    } finally {
      await mcp.close();
    }
  });
});

describe('WS 4.3 — Modality & Operation Expansion + Audio Delivery', () => {
  it('validates canonical schemas and Draft 2020-12 JSON Schemas for image-upscale, background-remove, and text-to-speech', () => {
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);

    // image-upscale
    const upscaleSchema = getGenerationSchema('clarity/clarity-upscaler', 'image-upscale')!;
    expect(upscaleSchema).toBeDefined();
    const validateUpscale = ajv.compile(upscaleSchema);
    const validUpscaleInput = {
      references: [{ type: 'image' as const, asset: { url: 'https://example.com/photo.png' } }],
      scale: 2,
      prompt: 'Sharp natural fabric detail',
      outputFormat: 'png' as const,
    };
    expect(validateUpscale(validUpscaleInput), JSON.stringify(validateUpscale.errors)).toBe(true);
    expect(validateUpscale({ ...validUpscaleInput, scale: 8 })).toBe(false);
    expect(() =>
      parseGenerationRequest({
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        input: validUpscaleInput,
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        input: { scale: 2 },
      }),
    ).toThrow(/reference/i);
    expect(() =>
      parseGenerationRequest({
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        input: { ...validUpscaleInput, scale: 8 },
      }),
    ).toThrow(/1 and 4/i);

    // background-remove
    const bgSchema = getGenerationSchema('bria/remove-background', 'background-remove')!;
    expect(bgSchema).toBeDefined();
    const validateBg = ajv.compile(bgSchema);
    const validBgInput = {
      references: [{ type: 'image' as const, asset: { url: 'https://example.com/product.jpg' } }],
      outputFormat: 'png' as const,
    };
    expect(validateBg(validBgInput), JSON.stringify(validateBg.errors)).toBe(true);
    expect(() =>
      parseGenerationRequest({
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        input: validBgInput,
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        input: { ...validBgInput, prompt: 'Not accepted on background removal' },
      }),
    ).toThrow();

    // text-to-speech (OpenAI + MiniMax)
    const openaiTtsSchema = getGenerationSchema('openai/gpt-4o-mini-tts', 'text-to-speech')!;
    const validateOpenaiTts = ajv.compile(openaiTtsSchema);
    const validOpenaiTts = {
      prompt: 'Clear, concise audio narration for a product walkthrough.',
      voice: 'coral',
      speed: 1.1,
      outputFormat: 'mp3' as const,
      systemPrompt: 'Speak calmly with crisp diction.',
    };
    expect(validateOpenaiTts(validOpenaiTts), JSON.stringify(validateOpenaiTts.errors)).toBe(true);
    expect(() =>
      parseGenerationRequest({
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        input: validOpenaiTts,
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        input: { ...validOpenaiTts, outputFormat: 'png' },
      }),
    ).toThrow();

    const minimaxTtsSchema = getGenerationSchema('minimax/speech-02-hd', 'text-to-speech')!;
    const validateMinimaxTts = ajv.compile(minimaxTtsSchema);
    const validMinimaxTts = {
      prompt: 'OpenGen unifies image, video, and speech APIs.',
      voice: 'English_expressive_narrator',
      speed: 1,
      outputFormat: 'wav' as const,
    };
    expect(validateMinimaxTts(validMinimaxTts), JSON.stringify(validateMinimaxTts.errors)).toBe(
      true,
    );
    expect(validateMinimaxTts({ ...validMinimaxTts, speed: 3 })).toBe(false);
    expect(() =>
      parseGenerationRequest({
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        input: validMinimaxTts,
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        input: { ...validMinimaxTts, speed: 3 },
      }),
    ).toThrow(/0\.5 and 2/i);

    // Image models reject video/audio outputFormat in BOTH getGenerationSchema() and parseGenerationRequest()
    for (const modelId of ['openai/gpt-image-2', 'bfl/flux-3-image'] as const) {
      const validateImage = ajv.compile(getGenerationSchema(modelId, 'text-to-image')!);
      for (const badFormat of ['mp4', 'mp3', 'wav'] as const) {
        expect(validateImage({ prompt: 'A terracotta vase', outputFormat: badFormat })).toBe(false);
        expect(() =>
          parseGenerationRequest({
            modelId,
            operation: 'text-to-image',
            input: { prompt: 'A terracotta vase', outputFormat: badFormat },
          }),
        ).toThrow(/PNG, JPEG, and WebP/i);
      }
    }
  });

  it('keeps all 6 newly onboarded routes documented and estimates single-source pricing honestly', async () => {
    // The first of these routes closes on 2027-01-05.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T00:00:00Z') });
    const expectedAdapters: Record<string, string | null> = {
      'fal-undisclosed/clarity-clarity-upscaler': 'fal',
      'fal-undisclosed/bria-remove-background': 'fal',
      'replicate-undisclosed/bria-remove-background': 'replicate',
      'openai-undisclosed/openai-gpt-4o-mini-tts': 'openai',
      'minimax-undisclosed/minimax-speech-02-hd': 'minimax',
      'fal-undisclosed/minimax-speech-02-hd': 'fal',
    };
    for (const [id, expectedAdapter] of Object.entries(expectedAdapters)) {
      const route = getRoute(id);
      expect(route).toBeDefined();
      expect(route!.status).toBe('documented');
      expect(route!.adapter).toBe(expectedAdapter);
      expect(route!.source.checkedAt).toBe('2026-12-01');
      expect(route!.pricingSource.checkedAt).toBe('2026-12-22');
    }

    const app = await buildApp({
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);

    // Flat per-image pricing: bria/remove-background = $0.018 / image (18_000 micro-USD)
    const bgEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        input: {
          references: [{ type: 'image', asset: { url: 'https://example.com/subject.png' } }],
        },
      },
    });
    expect(bgEstimate.statusCode).toBe(200);
    const bgBody = bgEstimate.json() as PricingEstimateResponse;
    expect(bgBody.candidates).toHaveLength(3);
    expect(
      bgBody.candidates
        .filter((c) => c.providerId !== 'atlascloud')
        .every((c) => c.estimatedCostMicros === 18_000),
    ).toBe(true);
    expect(bgBody.candidates.find((c) => c.providerId === 'atlascloud')?.estimatedCostMicros).toBe(
      19_800,
    );
    expect(bgBody.lowestEstimatedCostMicros).toBe(18_000);

    // Character-1k pricing: minimax/speech-02-hd = $0.10 / 1,000 chars (100_000 micro-USD)
    const ttsLongEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        input: { prompt: 'a'.repeat(1500), outputFormat: 'mp3' },
      },
    });
    expect(ttsLongEstimate.statusCode).toBe(200);
    const ttsLongBody = ttsLongEstimate.json() as PricingEstimateResponse;
    expect(ttsLongBody.candidates).toHaveLength(2);
    expect(ttsLongBody.candidates.every((c) => c.estimatedCostMicros === 150_000)).toBe(true);
    expect(ttsLongBody.lowestEstimatedCostMicros).toBe(150_000);

    // Per-megapixel pricing: clarity/clarity-upscaler advertises explicit unit='megapixel' (never flat /image)
    const clarityRoute = getRoute('fal-undisclosed/clarity-clarity-upscaler')!;
    expect(clarityRoute.rates).toEqual([]);
    expect(clarityRoute.publishedPricing?.outputRates).toEqual([
      expect.objectContaining({
        operation: 'image-upscale',
        unit: 'megapixel',
        usdMicros: 30_000,
      }),
    ]);
    const upscaleEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        input: {
          references: [{ type: 'image', asset: { url: 'https://example.com/photo.png' } }],
        },
      },
    });
    expect(upscaleEstimate.statusCode).toBe(200);
    const upscaleBody = upscaleEstimate.json() as PricingEstimateResponse;
    expect(upscaleBody.candidates).toHaveLength(1);
    expect(upscaleBody.candidates[0]!.estimatedCostMicros).toBeGreaterThan(0);
    expect(upscaleBody.lowestEstimatedCostMicros).toBe(
      upscaleBody.candidates[0]!.estimatedCostMicros,
    );

    // Token-billed TTS routes quote a conservative positive upper bound backed by honest publishedPricing
    const openaiEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        input: { prompt: 'Hello from OpenGen.', outputFormat: 'mp3' },
      },
    });
    expect(openaiEstimate.statusCode).toBe(200);
    const openaiBody = openaiEstimate.json() as PricingEstimateResponse;
    expect(openaiBody.candidates).toHaveLength(1);
    expect(openaiBody.candidates[0]!.estimatedCostMicros).toBeGreaterThan(0);
    expect(openaiBody.lowestEstimatedCostMicros).toBe(
      openaiBody.candidates[0]!.estimatedCostMicros,
    );
  });

  it('mints, verifies, detects, and streams audio/mpeg (.mp3) and audio/wav (.wav) via /media/:token', async () => {
    expect(detectedMediaType(validWavBytes)).toBe('audio/wav');
    expect(detectedMediaType(validMp3Bytes)).toBe('audio/mpeg');
    expect(detectedMediaType(spoofedMp3Bytes)).toBeNull();

    const nowMs = Date.parse('2026-12-01T12:00:00.000Z');
    const blobs = new Map<string, { bytes: Buffer; mediaType: string }>();

    for (const [ext, mediaType, bytes] of [
      ['mp3', 'audio/mpeg', validMp3Bytes],
      ['wav', 'audio/wav', validWavBytes],
    ] as const) {
      const key = `outputs/${jobId}/${fileId}.${ext}`;
      blobs.set(key, { bytes, mediaType });

      const signer = createMediaCapabilitySigner({
        publicOrigin,
        secret: mediaSecret,
        now: () => nowMs,
        storage: {
          assertOutputAvailable: vi.fn(async () => {}),
          sign: vi.fn(async () => {
            throw new Error('unused');
          }),
        },
      });
      const signed = await signer.sign(key, mediaType, 600);
      expect(signed.url.endsWith(`.${ext}`)).toBe(true);
      expect(signed.url).not.toContain('?');

      const token = signed.url.slice(`${publicOrigin}/media/`.length);
      const verified = verifyMediaCapabilityToken(token, mediaSecret, nowMs + 1_000);
      expect(verified).toMatchObject({ ok: true, key, ext, mediaType });
      expect(parseMediaCapabilityUrl(signed.url, publicOrigin, mediaSecret, nowMs + 1_000)).toEqual(
        verified,
      );
      // Extension tampering must fail verification
      const wrongExt = ext === 'mp3' ? 'wav' : 'mp3';
      expect(
        verifyMediaCapabilityToken(token.replace(`.${ext}`, `.${wrongExt}`), mediaSecret, nowMs),
      ).toEqual({ ok: false, reason: 'invalid' });
    }

    const send = vi.fn(
      async (command: {
        constructor: { name: string };
        input: { Bucket: string; Key: string };
      }) => {
        const entry = blobs.get(command.input.Key);
        if (!entry) {
          throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        }
        if (command.constructor.name === 'HeadObjectCommand') {
          return { ContentLength: entry.bytes.length, ContentType: entry.mediaType };
        }
        return {
          Body: Readable.from([entry.bytes]),
          ContentLength: entry.bytes.length,
          ContentType: entry.mediaType,
        };
      },
    );
    const sign = vi.fn(async (key: string) => ({
      url: `https://storage.example/signed/${encodeURIComponent(key)}`,
      expiresAt: '2026-12-01T12:10:00.000Z',
    }));

    const app = await buildApp({
      engine: makeMockEngine({
        storage: {
          bucket: 'private-bucket',
          client: { send } as unknown as AssetStore['client'],
          sign,
        } as unknown as AssetStore,
      }),
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);

    for (const [ext, mediaType, bytes] of [
      ['mp3', 'audio/mpeg', validMp3Bytes],
      ['wav', 'audio/wav', validWavBytes],
    ] as const) {
      const key = `outputs/${jobId}/${fileId}.${ext}`;
      const { token } = createMediaCapabilityToken({
        key,
        mediaType,
        secret: mediaSecret,
        expiresInSeconds: 600,
      });

      const headRes = await app.inject({ method: 'HEAD', url: `/media/${token}` });
      expect(headRes.statusCode).toBe(200);
      expect(headRes.headers['content-type']).toBe(mediaType);
      expect(headRes.headers['content-length']).toBe(String(bytes.length));
      expect(headRes.headers['accept-ranges']).toBe('bytes');
      expect(headRes.headers['cache-control']).toBe('private, no-store');
      expect(headRes.headers['x-content-type-options']).toBe('nosniff');

      const getRes = await app.inject({
        method: 'GET',
        url: `/media/${token}?utm_source=chatgpt.com`,
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.headers['content-type']).toBe(mediaType);
      expect(getRes.headers['cache-control']).toBe('private, no-store');
      expect(getRes.rawPayload.equals(bytes)).toBe(true);

      // Byte-range requests cleanly redirect to a short-lived signed storage URL without caller query params
      const rangeRes = await app.inject({
        method: 'GET',
        url: `/media/${token}?utm_source=chatgpt.com`,
        headers: { range: 'bytes=0-3' },
      });
      expect(rangeRes.statusCode).toBe(302);
      expect(rangeRes.headers.location).toBe(
        `https://storage.example/signed/${encodeURIComponent(key)}`,
      );
      expect(rangeRes.headers['cache-control']).toBe('private, no-store');
    }

    // Spoofed MP3 bytes must be rejected (404) on inline GET
    const spoofKey = `outputs/${jobId}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp3`;
    blobs.set(spoofKey, { bytes: spoofedMp3Bytes, mediaType: 'audio/mpeg' });
    const { token: spoofToken } = createMediaCapabilityToken({
      key: spoofKey,
      mediaType: 'audio/mpeg',
      secret: mediaSecret,
      expiresInSeconds: 600,
    });
    const spoofRes = await app.inject({ method: 'GET', url: `/media/${spoofToken}` });
    expect(spoofRes.statusCode).toBe(404);
  });

  it('returns MCP audio resource_link, preview metadata, and <audio controls> viewer HTML', async () => {
    expect(jobResultHtml).toContain("'audio/mpeg'");
    expect(jobResultHtml).toContain("'audio/wav'");
    expect(jobResultHtml).toContain('asset.controls = true');

    const audioJob = makeAudioJob('audio/mpeg');
    const app = await buildApp({
      engine: makeMockEngine({
        getJob: async (_workspaceId, id) => (id === audioJob.id ? audioJob : null),
      }),
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    const mcp = new Client({ name: 'phase4-audio-mcp', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { authorization: 'Bearer test-token' } },
    });
    await mcp.connect(transport);
    try {
      const result = await mcp.callTool({ name: 'job_get', arguments: { id: audioJob.id } });
      const content = result.content as Array<{
        type: string;
        uri?: string;
        name?: string;
        mimeType?: string;
      }>;
      const link = content.find((item) => item.type === 'resource_link');
      expect(link).toMatchObject({
        type: 'resource_link',
        name: 'Open private audio 1',
        mimeType: 'audio/mpeg',
      });
      expect(link?.uri).toBe(audioJob.outputs[0]!.url);

      const meta = result._meta as {
        openGenPreview: { media: Array<{ mediaType: string; url: string }> };
      };
      expect(meta.openGenPreview.media).toEqual([
        expect.objectContaining({
          mediaType: 'audio/mpeg',
          url: audioJob.outputs[0]!.url,
        }),
      ]);
    } finally {
      await mcp.close();
    }
  });

  it('migrates 001.sql–044.sql and delivers verified audio/mpeg and audio/wav outputs end-to-end through DeliveryStore', async () => {
    const pg = new PGlite();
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
    const pool = {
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

    try {
      const engine = createEngine({ pool });
      await engine.initialize();

      const applied = (
        await pool.query<{ name: string }>('SELECT name FROM mr_migrations ORDER BY name')
      ).rows.map((row) => row.name);
      expect(applied).toEqual([
        ...CORE_LEGACY_MIGRATION_NAMES,
        '050.sql',
        '051.sql',
        '052.sql',
        '053.sql',
        '054.sql',
        '055.sql',
        '056.sql',
        '057.sql',
        '058.sql',
        '059.sql',
        '060.sql',
        '061.sql',
      ]);
      expect(applied.at(-1)).toBe('061.sql');

      const deliveryDb: DeliveryDatabase = {
        query: (text, values) => pool.query(text, values),
        transaction: (operation) =>
          pg.transaction((tx) => operation(tx as unknown as DeliveryDatabase)),
      };

      const workspaceId = `ws-audio-${randomUUID().slice(0, 8)}`;
      await pool.query('INSERT INTO mr_workspaces(id,available_micros) VALUES($1,1000000)', [
        workspaceId,
      ]);

      const objects = new Map<string, Buffer>();
      const storage: DeliveryStorage = {
        read: async (key) => objects.get(key) ?? null,
        putIfAbsent: async (key, bytes) => {
          if (!objects.has(key)) objects.set(key, bytes);
        },
        delete: async (key) => {
          objects.delete(key);
        },
      };

      const payloads = new Map<string, Buffer>([
        ['https://provider.example/output.mp3', validMp3Bytes],
        ['https://provider.example/output.wav', validWavBytes],
        ['https://provider.example/spoof.mp3', spoofedMp3Bytes],
      ]);
      const store = new DeliveryStore(deliveryDb, {
        storage,
        download: async (source) => {
          const bytes = payloads.get(source.url);
          if (!bytes) throw new Error(`unexpected download ${source.url}`);
          return bytes;
        },
        now: () => new Date('2026-12-01T12:00:00Z'),
        leaseMs: 5_000,
      });

      for (const [mediaType, ext, url, expectedBytes] of [
        ['audio/mpeg', 'mp3', 'https://provider.example/output.mp3', validMp3Bytes],
        ['audio/wav', 'wav', 'https://provider.example/output.wav', validWavBytes],
      ] as const) {
        const audioJobId = randomUUID();
        const scope: DeliveryScope = {
          workspaceId,
          jobId: audioJobId,
          attempt: 1,
          routeId: 'minimax-undisclosed/minimax-speech-02-hd',
          deploymentId: 'minimax-undisclosed',
          upstreamId: `upstream-${ext}`,
        };
        await pool.query(
          `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,reserved_micros,attempt_count,upstream_id)
           VALUES($1,$2,$3,'hash','{}',$4,$5,'succeeded',100000,1,$6)`,
          [
            audioJobId,
            workspaceId,
            `idem-${ext}`,
            JSON.stringify({ id: scope.routeId }),
            JSON.stringify({ id: scope.deploymentId }),
            scope.upstreamId,
          ],
        );

        await store.capture(scope, [{ kind: 'url', url, mediaType }]);
        const [pending] = await store.receipts(workspaceId, audioJobId);
        expect(pending).toMatchObject({
          state: 'pending',
          media_type: mediaType,
          source_url: url,
        });
        expect(pending!.object_key).toMatch(
          new RegExp(`^outputs/${audioJobId}/[a-f0-9-]{36}\\.${ext}$`),
        );

        const recovered = await store.recoverOne();
        expect(recovered).toBe(true);

        const [ready] = await store.receipts(workspaceId, audioJobId);
        expect(ready).toMatchObject({
          state: 'available',
          media_type: mediaType,
          source_url: null,
          byte_length: expectedBytes.length,
          sha256: createHash('sha256').update(expectedBytes).digest('hex'),
        });
        expect(objects.get(ready!.object_key)?.equals(expectedBytes)).toBe(true);
      }

      // Spoofed audio bytes still fail closed and never archive to private storage
      const spoofJobId = randomUUID();
      const spoofScope: DeliveryScope = {
        workspaceId,
        jobId: spoofJobId,
        attempt: 1,
        routeId: 'minimax-undisclosed/minimax-speech-02-hd',
        deploymentId: 'minimax-undisclosed',
        upstreamId: 'upstream-spoof',
      };
      await pool.query(
        `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,reserved_micros,attempt_count,upstream_id)
         VALUES($1,$2,'idem-spoof','hash','{}',$3,$4,'succeeded',100000,1,$5)`,
        [
          spoofJobId,
          workspaceId,
          JSON.stringify({ id: spoofScope.routeId }),
          JSON.stringify({ id: spoofScope.deploymentId }),
          spoofScope.upstreamId,
        ],
      );
      await store.capture(spoofScope, [
        { kind: 'url', url: 'https://provider.example/spoof.mp3', mediaType: 'audio/mpeg' },
      ]);
      await store.recoverOne();
      const [rejected] = await store.receipts(workspaceId, spoofJobId);
      expect(rejected).toMatchObject({
        state: 'pending',
        error_code: 'output_delivery_failed',
        attempts: 1,
        sha256: null,
      });
      expect(objects.has(rejected!.object_key)).toBe(false);

      // SQL constraint still rejects non-allowlisted media types (e.g. text/html)
      await expect(
        pool.query(
          `INSERT INTO mr_output_receipts(id,workspace_id,job_id,attempt,route_id,deployment_id,slot,kind,media_type,object_key,source_hash)
           VALUES($1,$2,$3,1,'r','d',1,'url','text/html',$4,'h')`,
          [randomUUID(), workspaceId, spoofJobId, `outputs/${spoofJobId}/${randomUUID()}.html`],
        ),
      ).rejects.toThrow(/mr_output_receipts_media_type_check|check constraint/i);
    } finally {
      await pg.close();
    }
  }, 60_000);
});
