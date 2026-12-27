import { deflateRawSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { catalog, estimateGenerationPricing, planGeneration } from '@media-router/catalog';
import type { GenerateInput, Job, Operation, Route } from '@media-router/contracts';
import {
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import { inspectGlbHeader, isValidGlb } from '../packages/engine/src/glb.js';
import { detectedMediaType } from '../packages/engine/src/output.js';
import {
  detectInputMediaType,
  inputMediaExtension,
  validateInputMedia,
} from '../packages/engine/src/input-media.js';
import { createInputKey } from '../packages/engine/src/storage.js';
import { assetMediaPrefixes } from '../packages/engine/src/owned-assets.js';
import {
  createMediaCapabilityToken,
  verifyMediaCapabilityToken,
} from '../packages/engine/src/media-capability.js';
import { verifyC2pa } from '../packages/engine/src/provenance.js';
import { projectCustomerJob } from '../packages/engine/src/delivery-projection.js';
import {
  DeliveryStore,
  deliveryDatabase,
  deliveryStorage,
} from '../packages/engine/src/delivery.js';
import { OwnedOutputAccess } from '../packages/engine/src/owned-output-access.js';
import { loadCoreMigrations } from '@media-router/engine';
import { privateStorageFixture } from './helpers/private-storage.js';
import {
  customerTariffFloorMicros,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
  publishedTariffQuote,
} from '../packages/engine/src/opaque-tariff.js';
import { extractFal3dAssets, hasFal3dOutput } from '../packages/engine/src/fal-3d.js';
import {
  extractGlbFromZip,
  settledBytePlus3dCostMicros,
} from '../packages/engine/src/byteplus-3d.js';
import { createBytePlusAdapter } from '../packages/engine/src/byteplus.js';
import {
  createDefaultAdapters,
  createFalAdapter,
  createReplicateAdapter,
  createRunwayAdapter,
} from '../packages/engine/src/providers.js';
import type { AdapterContext } from '../packages/engine/src/adapters.js';
import type { DeliverySource } from '../packages/engine/src/delivery.js';

/** Builds a spec-compliant Khronos glTF 2.0 binary (.glb) container for zero-paid-call tests. */
function makeGlb(jsonText = '{"asset":{"version":"2.0"}}', binPayload?: Uint8Array): Uint8Array {
  const jsonRaw = Buffer.from(jsonText, 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;
  const binPad = binPayload ? (4 - (binPayload.byteLength % 4)) % 4 : 0;
  const binChunkLen = binPayload ? binPayload.byteLength + binPad : 0;
  const totalLength = 12 + 8 + jsonChunkLen + (binPayload ? 8 + binChunkLen : 0);

  const out = Buffer.alloc(totalLength);
  out.writeUInt32LE(0x46546c67, 0); // 'glTF'
  out.writeUInt32LE(2, 4); // version 2
  out.writeUInt32LE(totalLength, 8);

  let offset = 12;
  out.writeUInt32LE(jsonChunkLen, offset);
  out.writeUInt32LE(0x4e4f534a, offset + 4); // 'JSON'
  jsonRaw.copy(out, offset + 8);
  out.fill(0x20, offset + 8 + jsonRaw.byteLength, offset + 8 + jsonChunkLen);
  offset += 8 + jsonChunkLen;

  if (binPayload) {
    out.writeUInt32LE(binChunkLen, offset);
    out.writeUInt32LE(0x004e4942, offset + 4); // 'BIN\0'
    Buffer.from(binPayload).copy(out, offset + 8);
    // Remaining padding bytes are already 0x00.
  }
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

const VALID_GLB = makeGlb('{"asset":{"version":"2.0"},"scene":0}', new Uint8Array([1, 2, 3, 4]));
const MINIMAL_GLB = makeGlb();
const VALID_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function zipCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface SyntheticZipEntry {
  name: string;
  data: Uint8Array;
  method?: 0 | 8;
  flags?: number;
  crcOverride?: number;
  uncompressedSizeOverride?: number;
  externalAttr?: number;
}

function makeZip(entries: readonly SyntheticZipEntry[]): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0;
    const raw = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
    const compressed = method === 8 ? deflateRawSync(raw) : raw;
    const crc = entry.crcOverride ?? zipCrc32(entry.data);
    const uncompressedSize = entry.uncompressedSizeOverride ?? raw.byteLength;

    const lfh = Buffer.alloc(30 + nameBytes.byteLength);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(crc >>> 0, 14);
    lfh.writeUInt32LE(compressed.byteLength, 18);
    lfh.writeUInt32LE(uncompressedSize, 22);
    lfh.writeUInt16LE(nameBytes.byteLength, 26);
    lfh.writeUInt16LE(0, 28);
    nameBytes.copy(lfh, 30);

    const cd = Buffer.alloc(46 + nameBytes.byteLength);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(0x0314, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc >>> 0, 16);
    cd.writeUInt32LE(compressed.byteLength, 20);
    cd.writeUInt32LE(uncompressedSize, 24);
    cd.writeUInt16LE(nameBytes.byteLength, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(entry.externalAttr ?? 0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBytes.copy(cd, 46);

    localParts.push(lfh, compressed);
    cdParts.push(cd);
    offset += lfh.byteLength + compressed.byteLength;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const combined = Buffer.concat([...localParts, cdBuf, eocd]);
  return new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength);
}

function findRoute(modelId: string, adapter: string): Route {
  const match = catalog.routes.find((r) => r.modelId === modelId && r.adapter === adapter);
  if (!match) throw new Error(`Missing catalog route ${modelId} via ${adapter}`);
  return match;
}

function makeContext(
  route: Route,
  operation: Operation,
  input: GenerateInput['input'],
  jobId = 'job_3d_test',
): AdapterContext {
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return {
    jobId,
    attempt: 1,
    attemptStartedAt: '2026-12-16T00:00:00.000Z',
    route,
    deployment,
    input: {
      modelId: route.modelId,
      operation,
      input,
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const IMG = (n = 1) => ({
  type: 'image' as const,
  asset: { url: `https://example.com/view${n}.png` },
});
const MESH = { url: 'https://example.com/source.glb' };

describe('3D glTF 2.0 binary container validator & engine plumbing', () => {
  it('accepts valid JSON-only and JSON+BIN glTF 2.0 .glb buffers and inspects headers', () => {
    expect(isValidGlb(MINIMAL_GLB)).toBe(true);
    expect(inspectGlbHeader(MINIMAL_GLB)).toEqual({
      version: 2,
      byteLength: MINIMAL_GLB.byteLength,
      jsonChunkLength: MINIMAL_GLB.byteLength - 20,
      binChunkLength: 0,
      chunkCount: 1,
    });

    expect(isValidGlb(VALID_GLB)).toBe(true);
    const info = inspectGlbHeader(VALID_GLB);
    expect(info?.version).toBe(2);
    expect(info?.binChunkLength).toBe(4);
    expect(info?.chunkCount).toBe(2);
  });

  it('rejects malformed, spoofed, truncated, v1/v3, unaligned, plain .gltf, and trailing-garbage buffers', () => {
    expect(isValidGlb(new Uint8Array(12))).toBe(false);
    expect(isValidGlb(VALID_PNG)).toBe(false);
    expect(isValidGlb(Buffer.from('{"asset":{"version":"2.0"}}', 'utf8'))).toBe(false);

    const wrongMagic = new Uint8Array(MINIMAL_GLB);
    wrongMagic[0] = 0x50;
    expect(isValidGlb(wrongMagic)).toBe(false);

    const v1 = new Uint8Array(MINIMAL_GLB);
    new DataView(v1.buffer).setUint32(4, 1, true);
    expect(isValidGlb(v1)).toBe(false);

    const v3 = new Uint8Array(MINIMAL_GLB);
    new DataView(v3.buffer).setUint32(4, 3, true);
    expect(isValidGlb(v3)).toBe(false);

    const trailing = Buffer.concat([Buffer.from(MINIMAL_GLB), Buffer.from([0, 0, 0, 0])]);
    expect(isValidGlb(trailing)).toBe(false);

    const nulJson = new Uint8Array(MINIMAL_GLB);
    nulJson[22] = 0x00;
    expect(isValidGlb(nulJson)).toBe(false);

    const binFirst = new Uint8Array(MINIMAL_GLB);
    new DataView(binFirst.buffer).setUint32(16, 0x004e4942, true);
    expect(isValidGlb(binFirst)).toBe(false);
  });

  it('detects model/gltf-binary across output/input sniffers, storage patterns, capabilities, C2PA, and delivery projection', async () => {
    expect(detectedMediaType(VALID_GLB)).toBe('model/gltf-binary');
    expect(detectInputMediaType(VALID_GLB)).toBe('model/gltf-binary');
    expect(detectedMediaType(Buffer.from('{"asset":{"version":"2.0"}}'))).toBeNull();
    expect(detectInputMediaType(Buffer.from('{"asset":{"version":"2.0"}}'))).toBeNull();

    expect(inputMediaExtension('model/gltf-binary')).toBe('glb');
    expect(createInputKey('ws_1', 'model/gltf-binary')).toMatch(/^inputs\/ws_1\/[a-f0-9-]+\.glb$/);
    expect(validateInputMedia(Buffer.from(VALID_GLB), 'model/gltf-binary')).toMatchObject({
      mediaType: 'model/gltf-binary',
      size: VALID_GLB.byteLength,
    });
    expect(assetMediaPrefixes.has('model/gltf-binary')).toBe(true);

    const secret = 'a'.repeat(32);
    const jobUuid = '11111111-1111-4111-8111-111111111111';
    const fileUuid = '22222222-2222-4222-8222-222222222222';
    const storageKey = `outputs/${jobUuid}/${fileUuid}.glb`;
    const minted = createMediaCapabilityToken({
      key: storageKey,
      mediaType: 'model/gltf-binary',
      secret,
      expiresInSeconds: 600,
    });
    expect(minted.ext).toBe('glb');
    const verified = verifyMediaCapabilityToken(minted.token, secret);
    expect(verified).toMatchObject({
      ok: true,
      key: storageKey,
      jobId: jobUuid,
      fileId: fileUuid,
      ext: 'glb',
      mediaType: 'model/gltf-binary',
    });

    // C2PA short-circuits without ever spawning c2patool.
    const c2pa = await verifyC2pa(VALID_GLB, 'model/gltf-binary', {
      command: '/nonexistent/should-never-be-executed',
    });
    expect(c2pa).toMatchObject({
      tool: 'c2patool',
      status: 'unavailable',
      reason: 'unsupported_media_type',
    });

    const job: Job = {
      id: jobUuid,
      workspaceId: 'ws_1',
      status: 'succeeded',
      deliveryStatus: 'available',
      operation: '3d-retexture',
      modelId: 'meshy/meshy-7-retexture',
      routeId: 'fal-undisclosed/meshy/v7/retexture',
      deploymentId: 'fal-undisclosed',
      providerId: 'fal',
      billing: 'managed',
      costStatus: 'settled',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:01:00.000Z',
      input: {
        modelId: 'meshy/meshy-7-retexture',
        operation: '3d-retexture',
        input: {
          prompt: 'weathered bronze',
          sourceMesh: { assetKey: 'inputs/ws_1/33333333-3333-4333-8333-333333333333.glb' },
          geometryQuality: 'high',
          topology: 'quad',
          faceCount: 50_000,
          texture: true,
          pbr: true,
          textureResolution: '4096',
          symmetry: 'auto',
          pose: 't-pose',
          maxDurationSeconds: 60,
          worldPreset: 'forest',
        },
      },
      outputs: [
        {
          url: `https://storage.internal/${storageKey}`,
          storageKey,
          mediaType: 'model/gltf-binary',
          fidelity: 'unverified',
          byteLength: VALID_GLB.byteLength,
        },
      ],
    };
    const projected = await projectCustomerJob('ws_1', job, {
      sign: async (key, mediaType) => ({
        url: `https://api.opengen.test/media/${encodeURIComponent(key)}`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        mediaType,
        fidelity: 'unverified',
      }),
    });
    expect(projected.input.input).toMatchObject({
      sourceMesh: { assetKey: 'inputs/ws_1/33333333-3333-4333-8333-333333333333.glb' },
      geometryQuality: 'high',
      topology: 'quad',
      faceCount: 50_000,
      texture: true,
      pbr: true,
      textureResolution: '4096',
      symmetry: 'auto',
      pose: 't-pose',
      maxDurationSeconds: 60,
      worldPreset: 'forest',
    });
    expect(projected.deliveryStatus).toBe('available');
    expect(projected.outputs[0]).toMatchObject({
      mediaType: 'model/gltf-binary',
      url: `https://api.opengen.test/media/${encodeURIComponent(storageKey)}`,
    });
  });
});

describe('Opaque tariff pricing for 3D (model) and World Sessions (session-second)', () => {
  it('computes exact opaque tariffs for flat and option-tiered 3D routes on Runway and Replicate', () => {
    const rwTrellis = findRoute('microsoft/trellis-2', 'runway');
    expect(
      opaquePublishedTariffQuote(rwTrellis, {
        modelId: 'microsoft/trellis-2',
        operation: 'image-to-3d',
        input: { resolution: '1536', references: [IMG(1)] },
      }),
    ).toMatchObject({ amountMicros: 350_000, unit: 'model', quantity: 1 });

    const rwTripo = findRoute('tripo/tripo-h3.1', 'runway');
    expect(
      opaquePublishedTariffQuote(rwTripo, {
        modelId: 'tripo/tripo-h3.1',
        operation: 'text-to-3d',
        input: { prompt: 'chair', texture: false, pbr: false },
      }),
    ).toMatchObject({ amountMicros: 100_000, unit: 'model' });
    expect(
      opaquePublishedTariffQuote(rwTripo, {
        modelId: 'tripo/tripo-h3.1',
        operation: 'image-to-3d',
        input: {
          references: [IMG(1), IMG(2)],
          texture: true,
          pbr: true,
          textureResolution: '2048',
          geometryQuality: 'high',
        },
      }),
    ).toMatchObject({ amountMicros: 600_000, unit: 'model' });

    const rwHunyuan = findRoute('tencent/hunyuan-3d-3.1-pro', 'runway');
    expect(
      opaquePublishedTariffQuote(rwHunyuan, {
        modelId: 'tencent/hunyuan-3d-3.1-pro',
        operation: 'image-to-3d',
        input: { references: [IMG(1), IMG(2)], pbr: true, faceCount: 800_000 },
      }),
    ).toMatchObject({ amountMicros: 830_000, unit: 'model' });

    const repHunyuan36 = findRoute('tencent/hunyuan-3d-3.6', 'replicate');
    expect(
      opaquePublishedTariffQuote(repHunyuan36, {
        modelId: 'tencent/hunyuan-3d-3.6',
        operation: 'text-to-3d',
        input: { prompt: 'statue', texture: false },
      }),
    ).toMatchObject({ amountMicros: 300_000, unit: 'model' });
    expect(
      opaquePublishedTariffQuote(repHunyuan36, {
        modelId: 'tencent/hunyuan-3d-3.6',
        operation: 'text-to-3d',
        input: { prompt: 'statue', texture: true, pbr: true, faceCount: 1_000_000 },
      }),
    ).toMatchObject({ amountMicros: 900_000, unit: 'model' });
  });

  // fal's own price pages, read on 2026-12-27: https://fal.ai/models/<endpoint>/llms.txt
  it.each<[string, Operation, string, GenerateInput['input'], number]>([
    ['3.1-pro', 'text-to-3d', 'textured', {}, 500_000],
    ['3.1-pro', 'text-to-3d', 'geometry only', { texture: false }, 300_000],
    ['3.1-pro', 'text-to-3d', 'PBR', { pbr: true }, 700_000],
    ['3.1-pro', 'text-to-3d', 'default face count', { faceCount: 500_000 }, 500_000],
    ['3.1-pro', 'text-to-3d', 'custom face count', { faceCount: 800_000 }, 700_000],
    ['3.1-pro', 'image-to-3d', 'one view', { references: [IMG(1)] }, 500_000],
    ['3.1-pro', 'image-to-3d', 'several views', { references: [IMG(1), IMG(2)] }, 700_000],
    [
      '3.1-pro',
      'image-to-3d',
      'every extra',
      { references: [IMG(1), IMG(2), IMG(3)], pbr: true, faceCount: 800_000 },
      1_100_000,
    ],
    ['3.1-rapid', 'text-to-3d', 'flat', {}, 300_000],
    ['3.1-rapid', 'image-to-3d', 'flat', { references: [IMG(1)] }, 300_000],
    ['3.6', 'text-to-3d', 'textured', {}, 1_400_000],
    ['3.6', 'text-to-3d', '8K textures', { textureResolution: '8192' }, 1_500_000],
    ['3.6', 'text-to-3d', 'geometry only', { texture: false }, 600_000],
    ['3.6', 'image-to-3d', 'one view', { references: [IMG(1)] }, 1_300_000],
    [
      '3.6',
      'image-to-3d',
      'one view, 8K textures',
      { references: [IMG(1)], textureResolution: '8192' },
      1_400_000,
    ],
    [
      '3.6',
      'image-to-3d',
      'one view, geometry only',
      { references: [IMG(1)], texture: false },
      500_000,
    ],
    ['3.6', 'image-to-3d', 'several views', { references: [IMG(1), IMG(2)] }, 1_700_000],
    [
      '3.6',
      'image-to-3d',
      'several views, 8K textures',
      { references: [IMG(1), IMG(2)], textureResolution: '8192' },
      1_800_000,
    ],
    [
      '3.6',
      'image-to-3d',
      'several views, geometry only',
      { references: [IMG(1), IMG(2)], texture: false, textureResolution: '8192' },
      500_000,
    ],
  ])(
    "estimates, reserves and settles fal's own price for Hunyuan 3D %s %s (%s)",
    (version, operation, _case, options, micros) => {
      const route = findRoute(`tencent/hunyuan-3d-${version}`, 'fal');
      if (route.retirement) {
        const now = Date.parse(route.retirement.closesAt) - 1;
        vi.useFakeTimers({ toFake: ['Date'], now });
        onTestFinished(() => void vi.useRealTimers());
      }
      const request = parseGenerationRequest({
        modelId: route.modelId,
        operation,
        input: { ...(operation === 'text-to-3d' ? { prompt: 'a stool' } : {}), ...options },
      });
      const scope = { executableRouteIds: [route.id] };
      const estimate = estimateGenerationPricing(request, scope);
      expect(estimate).toMatchObject({
        selectedRouteId: route.id,
        recommendedMaxCostMicros: micros,
      });
      expect(estimate.candidates.find((candidate) => candidate.routeId === route.id)).toMatchObject(
        { estimatedCostMicros: micros },
      );
      expect(planGeneration(request, scope).reservationMicros).toBe(micros);
      expect(listedPriceFallbackQuote(route, request)?.amountMicros).toBe(micros);
      expect(opaquePublishedTariffQuote(route, request)?.amountMicros).toBe(micros);
    },
  );

  it.each([
    ['3.1-pro', 'text-to-3d', 500_000],
    ['3.1-pro', 'image-to-3d', 500_000],
    ['3.1-rapid', 'text-to-3d', 300_000],
    ['3.1-rapid', 'image-to-3d', 300_000],
    ['3.6', 'text-to-3d', 1_400_000],
    ['3.6', 'image-to-3d', 1_300_000],
  ])('lists the default fal price of Hunyuan 3D %s %s', (version, operation, micros) => {
    const route = findRoute(`tencent/hunyuan-3d-${version}`, 'fal');
    for (const rates of [route.rates, route.publishedPricing!.outputRates!]) {
      const rate = rates.find((entry) => !entry.operation || entry.operation === operation);
      expect(rate).toMatchObject({ unit: 'model', usdMicros: micros });
    }
  });

  it('handles session-second world routes safely without ever over-flooring short sessions', () => {
    const eden14b = findRoute('vast/eden-live-14b-game', 'fal');
    const req: GenerateInput = {
      modelId: 'vast/eden-live-14b-game',
      operation: 'world-session',
      input: { resolution: '480p', maxDurationSeconds: 120 },
    };

    // Without observedQuantity, publishedTariffQuote MUST return null so short sessions are never floored to maxDurationSeconds.
    expect(publishedTariffQuote(eden14b, req)).toBeNull();
    // customerTariffFloorMicros must preserve observed $0.10 charge rather than flooring to 120s ($1.20)!
    expect(customerTariffFloorMicros(eden14b, req, 100_000, { succeeded: true })).toEqual({
      billedCostMicros: 100_000,
      supplierCostMicros: 100_000,
    });

    // With observedQuantity=5s, clamps to minBillableSeconds=10s -> $0.10 (100_000 micros).
    expect(publishedTariffQuote(eden14b, req, { observedQuantity: 5 })).toMatchObject({
      amountMicros: 100_000,
      unit: 'session-second',
      quantity: 10,
    });
    // With observedQuantity=35.2s, rounds up to 36s -> $0.36 (360_000 micros).
    expect(publishedTariffQuote(eden14b, req, { observedQuantity: 35.2 })).toMatchObject({
      amountMicros: 360_000,
      unit: 'session-second',
      quantity: 36,
    });

    const abot = findRoute('alibaba/abot-world-0', 'fal');
    expect(
      publishedTariffQuote(
        abot,
        {
          modelId: 'alibaba/abot-world-0',
          operation: 'world-session',
          input: { resolution: '704p', maxDurationSeconds: 60 },
        },
        { observedQuantity: 25 },
      ),
    ).toMatchObject({
      amountMicros: 31_250,
      unit: 'session-second',
      quantity: 25,
    });
  });
});

describe('All 23 catalog 3D routes are wired and configured across default adapters', () => {
  it('configures every catalog 3D route with its adapter', () => {
    const threeDOps = new Set<Operation>(['text-to-3d', 'image-to-3d', '3d-retexture', '3d-rig']);
    const threeDRoutes = catalog.routes.filter((r) => r.operations.some((op) => threeDOps.has(op)));
    expect(threeDRoutes.length).toBe(23);

    const adapters = createDefaultAdapters({
      env: {
        FAL_KEY: 'fal-key',
        REPLICATE_API_TOKEN: 'rep-token',
        RUNWAYML_API_SECRET: 'runway-secret',
        BYTEPLUS_API_KEY: 'bp-key',
      },
      captureOutputs: async (_ctx, sources) =>
        sources.map((s, i) => ({
          url: `https://storage.example.com/${i}.glb`,
          mediaType: s.mediaType,
          fidelity: 'unverified' as const,
        })),
    });

    for (const route of threeDRoutes) {
      const adapter = adapters.find((a) => a.id === route.adapter);
      const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
      expect(adapter, `missing adapter for ${route.id}`).toBeDefined();
      expect(adapter!.isConfigured(route, deployment), `route not configured: ${route.id}`).toBe(
        true,
      );
      for (const op of route.operations) {
        expect(
          adapter!.supportedOperations,
          `adapter ${adapter!.id} missing op ${op} for ${route.id}`,
        ).toContain(op);
      }
    }
  });
});

describe('fal 3D adapter (all 17 routes, multiview switching, output quirks & billing)', () => {
  it('switches Tripo H3.5 image-to-3d to multiview-to-3d on 2-4 views and settles via FAL_BILLING_KEY', async () => {
    const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });

      if (url === 'https://queue.fal.run/tripo3d/h3.5/multiview-to-3d') {
        expect((init?.headers as Record<string, string>)['X-Fal-Store-IO']).toBe('0');
        return jsonResponse({ request_id: 'req_tripo_mv' });
      }
      if (url === 'https://queue.fal.run/tripo3d/h3.5/requests/req_tripo_mv/status') {
        return jsonResponse({ status: 'COMPLETED' });
      }
      if (url === 'https://queue.fal.run/tripo3d/h3.5/requests/req_tripo_mv') {
        return jsonResponse({
          model_mesh: {
            url: 'https://fal.media/files/tripo-mv.glb',
            content_type: 'model/gltf-binary',
          },
        });
      }
      if (url.startsWith('https://api.fal.ai/v1/models/billing-events?')) {
        return jsonResponse({
          has_more: false,
          next_cursor: null,
          billing_events: [
            {
              request_id: 'req_tripo_mv',
              cost_estimate_nano_usd: 750_000_000,
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key', FAL_BILLING_KEY: 'fal-bill' },
      fetch: mockFetch,
    });
    const route = findRoute('tripo/tripo-h3.5', 'fal');
    const ctx = makeContext(route, 'image-to-3d', {
      references: [IMG(1), IMG(2), IMG(3)],
      texture: true,
      pbr: true,
      textureResolution: '8192',
      geometryQuality: 'high',
      faceCount: 3_000_000,
      seed: 7,
    });

    const submitted = await adapter.submit(ctx);
    expect(submitted.upstreamId).toBe('req_tripo_mv');
    expect(calls[0]!.url).toBe('https://queue.fal.run/tripo3d/h3.5/multiview-to-3d');
    expect(calls[0]!.body).toMatchObject({
      image_urls: [
        'https://example.com/view1.png',
        'https://example.com/view2.png',
        'https://example.com/view3.png',
      ],
      texture: true,
      pbr: true,
      texture_quality: 'extreme',
      geometry_quality: 'detailed',
      face_limit: 3_000_000,
      model_seed: 7,
    });

    const polled = await adapter.poll({ ...ctx, upstreamId: 'req_tripo_mv' });
    expect(polled.status).toBe('succeeded');
    expect(polled.billedCostMicros).toBe(750_000);
    expect(polled.outputs).toEqual([
      {
        url: 'https://fal.media/files/tripo-mv.glb',
        mediaType: 'model/gltf-binary',
        fidelity: 'unverified',
      },
    ]);
  });

  it('rejects Tripo H3.1 quad topology and forces quad: false on valid requests', async () => {
    let submittedBody: Record<string, unknown> | undefined;
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async (_url, init) => {
        submittedBody = JSON.parse(String(init?.body));
        return jsonResponse({ request_id: 'req_h31' });
      },
    });
    const route = findRoute('tripo/tripo-h3.1', 'fal');
    expect(
      adapter.preflight!(makeContext(route, 'text-to-3d', { prompt: 'vase', topology: 'quad' })),
    ).toMatch(/FBX|triangle/i);

    await adapter.submit(
      makeContext(route, 'text-to-3d', {
        prompt: 'ceramic vase',
        topology: 'triangle',
        textureResolution: '2048',
      }),
    );
    expect(submittedBody).toMatchObject({
      prompt: 'ceramic vase',
      quad: false,
      texture_quality: 'detailed',
    });
  });

  it('maps Meshy 7.5 (T2/MV), Meshy 7 Retexture, Meshy Rigging, Seed3D 3.0 (6 views + retexture), Hunyuan 3.6/3.1, Rodin, TRELLIS 2, Idol', async () => {
    const submissions: { url: string; body: Record<string, unknown> }[] = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async (input, init) => {
        submissions.push({
          url: String(input),
          body: JSON.parse(String(init?.body)),
        });
        return jsonResponse({ request_id: `req_${submissions.length}` });
      },
    });

    // Meshy 7.5 T2 preview + t-pose
    await adapter.submit(
      makeContext(findRoute('meshy/meshy-7.5', 'fal'), 'text-to-3d', {
        prompt: 'sci-fi knight',
        texture: false,
        topology: 'quad',
        faceCount: 80_000,
        pose: 't-pose',
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/meshy/v7.5/text-to-3d',
      body: {
        prompt: 'sci-fi knight',
        mode: 'preview',
        target_formats: ['glb'],
        geometry_resolution: 'standard',
        enable_pbr: false,
        topology: 'quad',
        target_polycount: 80_000,
        pose_mode: 't-pose',
      },
    });

    // Meshy 7.5 multi-image switch
    await adapter.submit(
      makeContext(findRoute('meshy/meshy-7.5', 'fal'), 'image-to-3d', {
        references: [IMG(1), IMG(2)],
        textureResolution: '8192',
        pbr: true,
        geometryQuality: 'high',
      }),
    );
    expect(submissions.at(-1)!.url).toBe('https://queue.fal.run/meshy/v7.5/multi-image-to-3d');
    expect(submissions.at(-1)!.body).toMatchObject({
      should_texture: true,
      texture_resolution: '8k',
      geometry_resolution: '2k',
      enable_pbr: true,
    });

    // Seed3D 3.0 6 views + 3d-retexture
    await adapter.submit(
      makeContext(findRoute('bytedance/seed3d-3.0', 'fal'), 'image-to-3d', {
        references: [IMG(1), IMG(2), IMG(3), IMG(4), IMG(5), IMG(6)],
        geometryQuality: 'ultra',
        textureResolution: '8192',
        faceCount: 1_500_000,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/bytedance/seed3d/v3',
      body: {
        image_url: 'https://example.com/view1.png',
        back_image_url: 'https://example.com/view2.png',
        left_image_url: 'https://example.com/view3.png',
        right_image_url: 'https://example.com/view4.png',
        top_image_url: 'https://example.com/view5.png',
        bottom_image_url: 'https://example.com/view6.png',
        geometry_quality: 'ultra',
        face_count: 1_500_000,
        texture: true,
        texture_resolution: '8k',
        output_format: 'glb',
      },
    });
    await adapter.submit(
      makeContext(findRoute('bytedance/seed3d-3.0', 'fal'), '3d-retexture', {
        sourceMesh: MESH,
        references: [IMG(1), IMG(2)],
        textureResolution: '4096',
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/bytedance/seed3d/v3/texture',
      body: {
        mesh_url: 'https://example.com/source.glb',
        image_url: 'https://example.com/view1.png',
        back_image_url: 'https://example.com/view2.png',
        texture_resolution: '4k',
        output_format: 'glb',
      },
    });

    // Hunyuan 3D 3.1 Pro 8 views
    await adapter.submit(
      makeContext(findRoute('tencent/hunyuan-3d-3.1-pro', 'fal'), 'image-to-3d', {
        references: [IMG(1), IMG(2), IMG(3), IMG(4), IMG(5), IMG(6), IMG(7), IMG(8)],
        pbr: true,
        faceCount: 600_000,
      }),
    );
    expect(submissions.at(-1)!.body).toMatchObject({
      input_image_url: 'https://example.com/view1.png',
      back_image_url: 'https://example.com/view2.png',
      right_front_image_url: 'https://example.com/view8.png',
      generate_type: 'Normal',
      enable_pbr: true,
      face_count: 600_000,
    });

    // Hyper3D Rigging MUST explicitly pass geometry_file_format: 'glb'
    await adapter.submit(
      makeContext(findRoute('hyper3d/rigging', 'fal'), '3d-rig', { sourceMesh: MESH }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/hyper3d/rigging',
      body: { model_url: 'https://example.com/source.glb', geometry_file_format: 'glb' },
    });

    // Hyper3D Rodin 2.5 HighPack + Fast caps
    await adapter.submit(
      makeContext(findRoute('hyper3d/rodin-2.5', 'fal'), 'text-to-3d', {
        prompt: 'marble bust',
        geometryQuality: 'ultra',
        pose: 'a-pose',
      }),
    );
    expect(submissions.at(-1)!.body).toMatchObject({
      tier: 'Gen-2.5-High',
      geometry_file_format: 'glb',
      addons: ['HighPack'],
      TAPose: true,
    });
    expect(
      adapter.preflight!(
        makeContext(findRoute('hyper3d/rodin-2.5-fast', 'fal'), 'text-to-3d', {
          prompt: 'toy',
          faceCount: 50_000,
        }),
      ),
    ).toMatch(/20,000/);

    // TRELLIS 2 retexture rejects 1536, accepts 1024
    const trellisRoute = findRoute('microsoft/trellis-2', 'fal');
    expect(
      adapter.preflight!(
        makeContext(trellisRoute, '3d-retexture', {
          sourceMesh: MESH,
          references: [IMG(1)],
          resolution: '1536',
        }),
      ),
    ).toMatch(/512 or 1024/);
    await adapter.submit(
      makeContext(trellisRoute, '3d-retexture', {
        sourceMesh: MESH,
        references: [IMG(1)],
        resolution: '1024',
        textureResolution: '2048',
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/fal-ai/trellis-2/retexture',
      body: {
        mesh_url: 'https://example.com/source.glb',
        image_url: 'https://example.com/view1.png',
        resolution: '1024',
        texture_size: 2048,
      },
    });

    // Meshy 7 Retexture, Meshy Rigging, Hunyuan 3.6 (4 views), Rodin 2, Idol, Idol Max
    await adapter.submit(
      makeContext(findRoute('meshy/meshy-7-retexture', 'fal'), '3d-retexture', {
        sourceMesh: MESH,
        prompt: 'brushed copper patina',
        textureResolution: '8192',
        pbr: true,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/meshy/v7/retexture',
      body: {
        model_url: 'https://example.com/source.glb',
        text_style_prompt: 'brushed copper patina',
        texture_resolution: '8k',
        enable_pbr: true,
      },
    });

    await adapter.submit(
      makeContext(findRoute('meshy/meshy-rigging', 'fal'), '3d-rig', { sourceMesh: MESH }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/meshy/rigging',
      body: { model_url: 'https://example.com/source.glb' },
    });

    await adapter.submit(
      makeContext(findRoute('tencent/hunyuan-3d-3.6', 'fal'), 'image-to-3d', {
        references: [IMG(1), IMG(2), IMG(3), IMG(4)],
        textureResolution: '8192',
        pbr: true,
        faceCount: 1_800_000,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/hunyuan-3d/v3.6/image-to-3d',
      body: {
        image_url: 'https://example.com/view1.png',
        view_images: [
          { view: 'back', image_url: 'https://example.com/view2.png' },
          { view: 'left', image_url: 'https://example.com/view3.png' },
          { view: 'right', image_url: 'https://example.com/view4.png' },
        ],
        generate_type: 'Normal',
        enable_pbr: true,
        face_count: 1_800_000,
        texture_resolution: '8k',
      },
    });

    await adapter.submit(
      makeContext(findRoute('hyper3d/rodin-2', 'fal'), 'image-to-3d', {
        references: [IMG(1), IMG(2)],
        prompt: 'wooden robot',
        topology: 'quad',
        faceCount: 18_000,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/fal-ai/hyper3d/rodin/v2',
      body: {
        input_image_urls: ['https://example.com/view1.png', 'https://example.com/view2.png'],
        prompt: 'wooden robot',
        geometry_file_format: 'glb',
        material: 'PBR',
        quality_mesh_option: '18K Quad',
      },
    });

    await adapter.submit(
      makeContext(findRoute('speridlabs/idol', 'fal'), 'image-to-3d', {
        references: [IMG(1)],
        seed: 5,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/speridlabs/idol',
      body: { image_url: 'https://example.com/view1.png', enable_splat_glb: true, seed: 5 },
    });

    await adapter.submit(
      makeContext(findRoute('speridlabs/idol-max', 'fal'), 'image-to-3d', {
        references: [IMG(1)],
        pbr: true,
      }),
    );
    expect(submissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/speridlabs/idol/max',
      body: { image_url: 'https://example.com/view1.png', enable_pbr: true },
    });
  });

  it('names each side of the object for Hunyuan 3D 3.6 in the order the guide gives', async () => {
    const bodies: Record<string, unknown>[] = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonResponse({ request_id: 'req_views' });
      },
    });
    const route = findRoute('tencent/hunyuan-3d-3.6', 'fal');
    const views = (count: number) =>
      makeContext(route, 'image-to-3d', {
        references: Array.from({ length: count }, (_, index) => IMG(index + 1)),
      });

    await adapter.submit(views(8));
    expect(bodies[0]).toMatchObject({
      image_url: 'https://example.com/view1.png',
      view_images: [
        { view: 'back', image_url: 'https://example.com/view2.png' },
        { view: 'left', image_url: 'https://example.com/view3.png' },
        { view: 'right', image_url: 'https://example.com/view4.png' },
        { view: 'top', image_url: 'https://example.com/view5.png' },
        { view: 'bottom', image_url: 'https://example.com/view6.png' },
        { view: 'left_front', image_url: 'https://example.com/view7.png' },
        { view: 'right_front', image_url: 'https://example.com/view8.png' },
      ],
    });

    await adapter.submit(views(1));
    expect(bodies[1]).not.toHaveProperty('view_images');
    expect(adapter.preflight!(views(9))).toMatch(/1–8 image references/);
  });

  it('handles fal 3D output extraction quirks (Hunyuan Rapid model_urls.glb, Rigging rigged_character_glb, Idol game_glb/model_splat_glb)', async () => {
    // Hunyuan 3.1 Rapid text-to-3d omits model_glb and returns model_urls.glb
    const rapidOutput = {
      model_obj: { url: 'https://fal.media/mesh.obj' },
      model_urls: { glb: { url: 'https://fal.media/rapid-mesh.glb' } },
    };
    expect(hasFal3dOutput(rapidOutput)).toBe(true);
    expect(extractFal3dAssets(rapidOutput, 'fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d')).toEqual([
      { url: 'https://fal.media/rapid-mesh.glb' },
    ]);

    // String variant inside model_urls.glb
    expect(
      extractFal3dAssets(
        { model_urls: { glb: 'https://fal.media/rapid-str.glb' } },
        'fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
      )[0]?.url,
    ).toBe('https://fal.media/rapid-str.glb');

    // Rigging prefers rigged_character_glb
    expect(
      extractFal3dAssets(
        {
          model_glb: { url: 'https://fal.media/unrigged.glb' },
          rigged_character_glb: { url: 'https://fal.media/rigged.glb' },
        },
        'meshy/rigging',
      )[0]?.url,
    ).toBe('https://fal.media/rigged.glb');

    // Idol & Idol Max
    expect(
      extractFal3dAssets(
        { model_splat_glb: { url: 'https://fal.media/splat.glb' } },
        'speridlabs/idol',
      )[0]?.url,
    ).toBe('https://fal.media/splat.glb');
    expect(
      extractFal3dAssets(
        { game_glb: { url: 'https://fal.media/game.glb' } },
        'speridlabs/idol/max',
      )[0]?.url,
    ).toBe('https://fal.media/game.glb');

    // Poll end-to-end on Hunyuan 3.1 Rapid text-to-3d
    const rapidRoute = findRoute('tencent/hunyuan-3d-3.1-rapid', 'fal');
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse(rapidOutput);
      },
    });
    const polled = await adapter.poll({
      ...makeContext(rapidRoute, 'text-to-3d', { prompt: 'dragon figurine', texture: false }),
      upstreamId: 'req_rapid',
    });
    expect(polled.status).toBe('succeeded');
    expect(polled.outputs?.[0]).toEqual({
      url: 'https://fal.media/rapid-mesh.glb',
      mediaType: 'model/gltf-binary',
      fidelity: 'unverified',
    });

    // Reject disguised .obj / model/obj payloads in model_glb (Hunyuan Rapid image-to-3d quirk)
    const objOnlyOutput = {
      model_glb: {
        url: 'https://v3b.fal.media/files/b/0a8c4439/mesh.obj',
        file_name: 'mesh.obj',
        content_type: 'model/obj',
      },
      model_urls: {
        obj: {
          url: 'https://v3b.fal.media/files/b/0a8c4439/mesh.obj',
          content_type: 'model/obj',
        },
      },
    };
    expect(hasFal3dOutput(objOnlyOutput)).toBe(false);
    expect(extractFal3dAssets(objOnlyOutput, 'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d')).toEqual(
      [],
    );

    // When model_glb holds an .obj but model_urls.glb holds a real .glb, extractFal3dAssets skips the .obj
    const mixedObjAndGlb = {
      model_glb: {
        url: 'https://v3b.fal.media/files/b/0a8c4439/mesh.obj',
        content_type: 'model/obj',
      },
      model_urls: {
        glb: {
          url: 'https://v3b.fal.media/files/b/0a8c4439/mesh.glb',
          content_type: 'model/gltf-binary',
        },
      },
    };
    expect(hasFal3dOutput(mixedObjAndGlb)).toBe(true);
    expect(extractFal3dAssets(mixedObjAndGlb, 'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d')).toEqual([
      {
        url: 'https://v3b.fal.media/files/b/0a8c4439/mesh.glb',
        content_type: 'model/gltf-binary',
      },
    ]);

    // Shared contract, discovery schema & Unicode prompt counting parity for Hunyuan 3D 3.1 Rapid
    const rapidDef = getGenerationDefinition('tencent/hunyuan-3d-3.1-rapid', 'text-to-3d')!;
    expect(rapidDef.capabilities.texture).toBe(false);
    expect(rapidDef.capabilities.pbr).toBe(false);
    expect(rapidDef.modelSpecificArguments).toEqual([]);
    expect(rapidDef.promptMaximum).toBe(200);
    const rapidSchemaProps = getGenerationSchema('tencent/hunyuan-3d-3.1-rapid', 'text-to-3d')!
      .properties as Record<string, unknown>;
    expect(rapidSchemaProps.texture).toBeUndefined();
    expect(rapidSchemaProps.pbr).toBeUndefined();

    // Shared contract rejects texture:true / pbr:true while still accepting explicit false no-ops
    expect(() =>
      parseGenerationRequest({
        modelId: 'tencent/hunyuan-3d-3.1-rapid',
        operation: 'text-to-3d',
        input: { prompt: 'canvas backpack', texture: true },
      }),
    ).toThrow(/texture is not a supported argument/);
    expect(() =>
      parseGenerationRequest({
        modelId: 'tencent/hunyuan-3d-3.1-rapid',
        operation: 'text-to-3d',
        input: { prompt: 'canvas backpack', pbr: true },
      }),
    ).toThrow(/pbr is not a supported argument/);
    expect(
      parseGenerationRequest({
        modelId: 'tencent/hunyuan-3d-3.1-rapid',
        operation: 'text-to-3d',
        input: { prompt: 'canvas backpack', texture: false, pbr: false },
      }).input.prompt,
    ).toBe('canvas backpack');

    // Supplementary-plane Unicode characters (101 dragon emojis = 202 UTF-16 code units, 101 code points)
    // pass BOTH shared contract validation and adapter preflight; 201 code points fail BOTH!
    const emojiPrompt101 = '🐉'.repeat(101);
    expect(emojiPrompt101.length).toBe(202);
    expect(
      parseGenerationRequest({
        modelId: 'tencent/hunyuan-3d-3.1-rapid',
        operation: 'text-to-3d',
        input: { prompt: emojiPrompt101 },
      }).input.prompt,
    ).toBe(emojiPrompt101);
    expect(
      adapter.preflight!(makeContext(rapidRoute, 'text-to-3d', { prompt: emojiPrompt101 })),
    ).toBeNull();
    const emojiPrompt201 = '🐉'.repeat(201);
    expect(() =>
      parseGenerationRequest({
        modelId: 'tencent/hunyuan-3d-3.1-rapid',
        operation: 'text-to-3d',
        input: { prompt: emojiPrompt201 },
      }),
    ).toThrow(/ceiling/);
    expect(
      adapter.preflight!(makeContext(rapidRoute, 'text-to-3d', { prompt: emojiPrompt201 })),
    ).toMatch(/200 characters/);

    // Hunyuan 3D 3.1 Rapid adapter preflight gates (defense-in-depth): 200-char prompt cap + fail-closed OBJ modes
    expect(
      adapter.preflight!(
        makeContext(rapidRoute, 'text-to-3d', {
          prompt: 'a'.repeat(201),
          texture: false,
        }),
      ),
    ).toMatch(/200 characters/);
    expect(
      adapter.preflight!(
        makeContext(rapidRoute, 'text-to-3d', {
          prompt: 'a'.repeat(200),
          texture: false,
        }),
      ),
    ).toBeNull();
    expect(
      adapter.preflight!(
        makeContext(rapidRoute, 'text-to-3d', {
          prompt: 'canvas backpack',
          texture: true,
        }),
      ),
    ).toMatch(/texture: false.*tencent\/hunyuan-3d-3\.1-pro/);
    expect(
      adapter.preflight!(
        makeContext(rapidRoute, 'image-to-3d', {
          references: [IMG(1)],
          pbr: true,
        }),
      ),
    ).toMatch(/texture: false.*tencent\/hunyuan-3d-3\.1-pro/);

    // Default (texture omitted) and texture: false both dispatch enable_geometry: true, enable_pbr: false
    const rapidSubmissions: { url: string; body: Record<string, unknown> }[] = [];
    const rapidSubmitAdapter = createFalAdapter({
      env: { FAL_KEY: 'fal-key' },
      fetch: async (input, init) => {
        rapidSubmissions.push({
          url: String(input),
          body: JSON.parse(String(init?.body)),
        });
        return jsonResponse({ request_id: 'req_rapid_geo' });
      },
    });
    await rapidSubmitAdapter.submit(
      makeContext(rapidRoute, 'text-to-3d', { prompt: 'canvas backpack' }),
    );
    expect(rapidSubmissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
      body: { prompt: 'canvas backpack', enable_geometry: true, enable_pbr: false },
    });
    await rapidSubmitAdapter.submit(
      makeContext(rapidRoute, 'image-to-3d', { references: [IMG(1)], texture: false }),
    );
    expect(rapidSubmissions.at(-1)).toEqual({
      url: 'https://queue.fal.run/fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d',
      body: {
        input_image_url: 'https://example.com/view1.png',
        enable_geometry: true,
        enable_pbr: false,
      },
    });
  });
});

describe('Replicate 3D adapter (Hunyuan 3.6, Hunyuan 3.1, Rodin Gen-2)', () => {
  it('submits and polls Hunyuan 3D 3.6 and enforces route-specific gates across all 3 Replicate 3D routes', async () => {
    const capturedSources: DeliverySource[][] = [];
    const submittedBodies: { url: string; body: Record<string, unknown> }[] = [];
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-token' },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submittedBodies.push({ url, body: JSON.parse(String(init.body)) });
          return jsonResponse({ id: 'pred_3d_1' });
        }
        return jsonResponse({
          status: 'succeeded',
          output: 'https://replicate.delivery/pbxt/hunyuan36.glb',
          metrics: { predict_time: 14.2 },
        });
      },
      captureOutputs: async (_ctx, sources) => {
        capturedSources.push(sources);
        return sources.map((s) => ({
          url: 'https://private.opengen.test/outputs/job_1/0.glb',
          mediaType: s.mediaType,
          fidelity: 'unverified' as const,
        }));
      },
    });

    const hy36 = findRoute('tencent/hunyuan-3d-3.6', 'replicate');
    // Multi-view and textureResolution rejected on Replicate Hunyuan 3.6
    expect(
      adapter.preflight!(makeContext(hy36, 'image-to-3d', { references: [IMG(1), IMG(2)] })),
    ).toMatch(/single image/i);
    expect(
      adapter.preflight!(
        makeContext(hy36, 'text-to-3d', { prompt: 'lamp', textureResolution: '8192' }),
      ),
    ).toBeTruthy();

    const hy36Ctx = makeContext(hy36, 'image-to-3d', {
      references: [IMG(1)],
      pbr: true,
      faceCount: 750_000,
    });
    const sub = await adapter.submit(hy36Ctx);
    expect(sub.upstreamId).toBe('pred_3d_1');
    expect(submittedBodies[0]).toEqual({
      url: 'https://api.replicate.com/v1/models/tencent/hunyuan-3d-3.6/predictions',
      body: {
        input: {
          image: 'https://example.com/view1.png',
          generate_type: 'Normal',
          enable_pbr: true,
          face_count: 750_000,
        },
      },
    });
    const polled = await adapter.poll({ ...hy36Ctx, upstreamId: 'pred_3d_1' });
    expect(polled.status).toBe('succeeded');
    expect(capturedSources[0]).toEqual([
      {
        kind: 'url',
        url: 'https://replicate.delivery/pbxt/hunyuan36.glb',
        mediaType: 'model/gltf-binary',
        refreshable: true,
      },
    ]);

    // Hunyuan 3.1 gates PBR & custom faceCount
    const hy31 = findRoute('tencent/hunyuan-3d-3.1-pro', 'replicate');
    expect(
      adapter.preflight!(makeContext(hy31, 'text-to-3d', { prompt: 'axe', pbr: true })),
    ).toMatch(/PBR/i);
    expect(
      adapter.preflight!(makeContext(hy31, 'text-to-3d', { prompt: 'axe', faceCount: 100_000 })),
    ).toMatch(/faceCount/i);
    expect(
      adapter.preflight!(makeContext(hy31, 'text-to-3d', { prompt: 'axe', faceCount: 500_000 })),
    ).toBeNull();

    // Rodin Gen-2 gates HighPack (ultra), allows 3 views + Quad + TAPose
    const rodin = findRoute('hyper3d/rodin-2', 'replicate');
    expect(
      adapter.preflight!(
        makeContext(rodin, 'text-to-3d', { prompt: 'mech', geometryQuality: 'ultra' }),
      ),
    ).toMatch(/HighPack/i);
    await adapter.submit(
      makeContext(rodin, 'image-to-3d', {
        references: [IMG(1), IMG(2), IMG(3)],
        prompt: 'stylized character',
        geometryQuality: 'high',
        topology: 'quad',
        faceCount: 50_000,
        pose: 't-pose',
      }),
    );
    expect(submittedBodies.at(-1)).toEqual({
      url: 'https://api.replicate.com/v1/models/hyper3d/rodin/predictions',
      body: {
        input: {
          images: [
            'https://example.com/view1.png',
            'https://example.com/view2.png',
            'https://example.com/view3.png',
          ],
          prompt: 'stylized character',
          tier: 'Gen-2',
          geometry_file_format: 'glb',
          quality: 'high',
          material: 'PBR',
          mesh_mode: 'Quad',
          quality_override: 50_000,
          tapose: true,
        },
      },
    });
  });
});

describe('Runway 3D adapter (trellis_2, tripo3d_h3_1, hunyuan_3d_3_1_pro)', () => {
  it('submits to /v1/text_to_mesh and /v1/image_to_mesh and polls model/gltf-binary', async () => {
    const requests: { url: string; body?: Record<string, unknown> }[] = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-secret' },
      fetch: async (input, init) => {
        const url = String(input);
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        requests.push({ url, body });
        if (init?.method === 'POST') return jsonResponse({ id: `rw_task_${requests.length}` });
        return jsonResponse({
          status: 'SUCCEEDED',
          output: ['https://cdn.runwayml.com/mesh.glb'],
        });
      },
    });

    // TRELLIS 2 image-to-3d
    const trellisCtx = makeContext(findRoute('microsoft/trellis-2', 'runway'), 'image-to-3d', {
      references: [IMG(1)],
      resolution: '1536',
      textureResolution: '4096',
      faceCount: 250_000,
    });
    const tSub = await adapter.submit(trellisCtx);
    expect(requests.at(-1)).toEqual({
      url: 'https://api.dev.runwayml.com/v1/image_to_mesh',
      body: {
        model: 'trellis_2',
        imageUri: 'https://example.com/view1.png',
        resolution: 1536,
        textureSize: 4096,
        decimationTarget: 250_000,
      },
    });
    const tPoll = await adapter.poll({ ...trellisCtx, upstreamId: tSub.upstreamId! });
    expect(tPoll).toEqual({
      status: 'succeeded',
      billedCostMicros: null,
      outputs: [
        {
          url: 'https://cdn.runwayml.com/mesh.glb',
          mediaType: 'model/gltf-binary',
          fidelity: 'unverified',
        },
      ],
    });

    // Tripo H3.1 rejects quad & >1.5M faces on standard geometry; accepts 4-view image_to_mesh
    const tripoRoute = findRoute('tripo/tripo-h3.1', 'runway');
    expect(
      adapter.preflight!(
        makeContext(tripoRoute, 'text-to-3d', { prompt: 'cup', topology: 'quad' }),
      ),
    ).toMatch(/quad/i);
    expect(
      adapter.preflight!(
        makeContext(tripoRoute, 'text-to-3d', {
          prompt: 'cup',
          geometryQuality: 'standard',
          faceCount: 1_800_000,
        }),
      ),
    ).toMatch(/1,500,000/);

    await adapter.submit(
      makeContext(tripoRoute, 'image-to-3d', {
        references: [IMG(1), IMG(2), IMG(3), IMG(4)],
        geometryQuality: 'high',
        textureResolution: '2048',
        faceCount: 1_800_000,
        seed: 99,
      }),
    );
    expect(requests.at(-1)).toEqual({
      url: 'https://api.dev.runwayml.com/v1/image_to_mesh',
      body: {
        model: 'tripo3d_h3_1',
        texture: true,
        pbr: true,
        geometryQuality: 'detailed',
        textureQuality: 'detailed',
        faceLimit: 1_800_000,
        modelSeed: 99,
        referenceImages: [
          { uri: 'https://example.com/view1.png', type: 'front' },
          { uri: 'https://example.com/view2.png', type: 'left' },
          { uri: 'https://example.com/view3.png', type: 'back' },
          { uri: 'https://example.com/view4.png', type: 'right' },
        ],
      },
    });

    // Hunyuan 3D 3.1 Pro text_to_mesh
    await adapter.submit(
      makeContext(findRoute('tencent/hunyuan-3d-3.1-pro', 'runway'), 'text-to-3d', {
        prompt: 'jade teapot',
        pbr: true,
        faceCount: 700_000,
      }),
    );
    expect(requests.at(-1)).toEqual({
      url: 'https://api.dev.runwayml.com/v1/text_to_mesh',
      body: {
        model: 'hunyuan_3d_3_1_pro',
        promptText: 'jade teapot',
        generateType: 'Normal',
        enablePbr: true,
        faceCount: 700_000,
      },
    });

    // Hunyuan 3D 3.1 Pro image_to_mesh: the same order of views as on fal.
    await adapter.submit(
      makeContext(findRoute('tencent/hunyuan-3d-3.1-pro', 'runway'), 'image-to-3d', {
        references: Array.from({ length: 8 }, (_, index) => IMG(index + 1)),
      }),
    );
    expect(
      (requests.at(-1)!.body as { referenceImages: { type: string }[] }).referenceImages.map(
        ({ type }) => type,
      ),
    ).toEqual(['front', 'back', 'left', 'right', 'top', 'bottom', 'left_front', 'right_front']);
  });
});

describe('BytePlus 3D adapter (hyper3d-gen2-260112) & hardened ZIP-to-GLB unpacker', () => {
  it('unpacks STORE and DEFLATE ZIP archives containing verified .glb meshes while ignoring __MACOSX metadata', () => {
    const storeZip = makeZip([
      { name: 'textures/albedo.png', data: VALID_PNG, method: 0 },
      { name: 'output/model.glb', data: VALID_GLB, method: 0 },
    ]);
    const extractedStore = extractGlbFromZip(storeZip);
    expect(extractedStore.fileName).toBe('output/model.glb');
    expect(Buffer.from(extractedStore.bytes).equals(Buffer.from(VALID_GLB))).toBe(true);

    const deflateZip = makeZip([
      { name: '__MACOSX/._model.glb', data: new Uint8Array([0, 1, 2, 3]), method: 0 },
      { name: 'mesh.glb', data: VALID_GLB, method: 8 },
    ]);
    const extractedDeflate = extractGlbFromZip(deflateZip);
    expect(extractedDeflate.fileName).toBe('mesh.glb');
    expect(Buffer.from(extractedDeflate.bytes).equals(Buffer.from(VALID_GLB))).toBe(true);
  });

  it('rejects path traversal, symlinks, encrypted entries, zip bombs, bad CRC, missing/ambiguous/spoofed .glb', () => {
    expect(() => extractGlbFromZip(makeZip([{ name: '../escape.glb', data: VALID_GLB }]))).toThrow(
      /Unsafe ZIP entry path/,
    );
    expect(() => extractGlbFromZip(makeZip([{ name: '/abs/mesh.glb', data: VALID_GLB }]))).toThrow(
      /Unsafe ZIP entry path/,
    );
    expect(() => extractGlbFromZip(makeZip([{ name: 'dir\\mesh.glb', data: VALID_GLB }]))).toThrow(
      /Unsafe ZIP entry path/,
    );
    expect(() =>
      extractGlbFromZip(
        makeZip([{ name: 'link.glb', data: VALID_GLB, externalAttr: (0xa1ff << 16) >>> 0 }]),
      ),
    ).toThrow(/Symbolic link/);
    expect(() =>
      extractGlbFromZip(makeZip([{ name: 'enc.glb', data: VALID_GLB, flags: 0x0001 }])),
    ).toThrow(/Encrypted ZIP/);
    expect(() =>
      extractGlbFromZip(
        makeZip([{ name: 'badcrc.glb', data: VALID_GLB, crcOverride: 0xdeadbeef }]),
      ),
    ).toThrow(/CRC-32/);
    expect(() =>
      extractGlbFromZip(makeZip([{ name: 'fake.glb', data: VALID_PNG, method: 0 }])),
    ).toThrow(/glTF 2.0 binary header verification/);
    expect(() =>
      extractGlbFromZip(makeZip([{ name: 'readme.txt', data: Buffer.from('hi') }])),
    ).toThrow(/does not contain/);
    expect(() =>
      extractGlbFromZip(
        makeZip([
          { name: 'a.glb', data: VALID_GLB },
          { name: 'b.glb', data: MINIMAL_GLB },
        ]),
      ),
    ).toThrow(/multiple ambiguous/);

    // Zip bomb guard (uncompressedSize exceeds ceiling)
    const bombPayload = Buffer.alloc(4096, 0x41);
    const bombZip = makeZip([{ name: 'bomb.glb', data: bombPayload, method: 8 }]);
    expect(() => extractGlbFromZip(bombZip, { maxEntryUncompressedBytes: 1024 })).toThrow(
      /maximum allowed uncompressed size/,
    );
  });

  it('submits BytePlus Rodin Gen-2 task, unpacks .zip to verified inline .glb, and settles authoritative completion_tokens', async () => {
    expect(settledBytePlus3dCostMicros({ usage: { completion_tokens: 30_000 } })).toBe(399_000);
    expect(settledBytePlus3dCostMicros({ usage: { completion_tokens: 90_000 } })).toBe(1_197_000);
    expect(settledBytePlus3dCostMicros({})).toBeNull();

    const archiveZip = makeZip([
      { name: 'preview.png', data: VALID_PNG, method: 0 },
      { name: 'rodin_mesh.glb', data: VALID_GLB, method: 8 },
    ]);

    let submitBody: Record<string, unknown> | undefined;
    const captured: DeliverySource[][] = [];
    const adapter = createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-ark-key' },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          submitBody = JSON.parse(String(init.body));
          return jsonResponse({ id: 'cgt-3d-001' });
        }
        if (
          url ===
          'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks/cgt-3d-001'
        ) {
          return jsonResponse({
            id: 'cgt-3d-001',
            status: 'succeeded',
            content: { file_url: 'https://ark-storage.example.com/rodin-out.zip' },
            usage: { completion_tokens: 30_000 },
          });
        }
        if (url === 'https://ark-storage.example.com/rodin-out.zip') {
          return new Response(archiveZip, {
            status: 200,
            headers: { 'content-type': 'application/zip' },
          });
        }
        throw new Error(`Unexpected BytePlus fetch URL: ${url}`);
      },
      captureOutputs: async (_ctx, sources) => {
        captured.push(sources);
        return sources.map((s) => ({
          url: 'https://private.opengen.test/outputs/job_bp/0.glb',
          mediaType: s.mediaType,
          fidelity: 'unverified' as const,
        }));
      },
    });

    const route = findRoute('hyper3d/rodin-2', 'byteplus');
    // Reject inline CLI-flag injection (prevents unreserved HighPack overrun or format override) while allowing normal hyphenated prose.
    expect(
      adapter.preflight!(
        makeContext(route, 'text-to-3d', {
          prompt: 'ceramic vase --addons HighPack',
          geometryQuality: 'standard',
        }),
      ),
    ).toMatch(/--flag/i);
    expect(
      adapter.preflight!(
        makeContext(route, 'text-to-3d', {
          prompt: '--fileformat obj statue',
        }),
      ),
    ).toMatch(/--flag/i);
    expect(
      adapter.preflight!(
        makeContext(route, 'text-to-3d', {
          prompt: 'sci-fi low-poly drone',
        }),
      ),
    ).toBeNull();

    const ctx = makeContext(route, 'image-to-3d', {
      prompt: 'cyberpunk drone',
      references: [IMG(1), IMG(2)],
      geometryQuality: 'ultra',
      topology: 'quad',
      faceCount: 50_000,
      pbr: true,
      pose: 't-pose',
      seed: 42,
    });

    const submitted = await adapter.submit(ctx);
    expect(submitted.upstreamId).toBe('cgt-3d-001');
    expect(submitBody).toEqual({
      model: 'hyper3d-gen2-260112',
      content: [
        {
          type: 'text',
          text: 'cyberpunk drone --fileformat glb --material PBR --mesh_mode Quad --subdivisionlevel high --addons HighPack --quality_override 50000 --TAPose',
        },
        { type: 'image_url', image_url: { url: 'https://example.com/view1.png' } },
        { type: 'image_url', image_url: { url: 'https://example.com/view2.png' } },
      ],
      seed: 42,
    });

    const polled = await adapter.poll({ ...ctx, upstreamId: 'cgt-3d-001' });
    expect(polled.status).toBe('succeeded');
    expect(polled.billedCostMicros).toBe(399_000);
    expect(polled.outputs).toEqual([
      {
        url: 'https://private.opengen.test/outputs/job_bp/0.glb',
        mediaType: 'model/gltf-binary',
        fidelity: 'unverified',
      },
    ]);
    expect(captured[0]).toHaveLength(1);
    expect(captured[0]![0]).toMatchObject({
      kind: 'inline',
      mediaType: 'model/gltf-binary',
    });
    expect(
      captured[0]![0]!.kind === 'inline' &&
        Buffer.from(captured[0]![0]!.bytes).equals(Buffer.from(VALID_GLB)),
    ).toBe(true);
  });
});

describe('DB-backed .glb delivery pipeline (PGlite migrations 001..049, DeliveryStore & OwnedOutputAccess)', () => {
  const openDbs: PGlite[] = [];
  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.close()));
  });

  it('captures, recovers, archives, and authorizes a model/gltf-binary (.glb) output through PostgreSQL constraints', async () => {
    const db = new PGlite();
    openDbs.push(db);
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
    const pool = {
      query,
      connect: async () => ({ query, release() {} }),
      end: async () => {},
    } as unknown as Pool;

    const migrations = await loadCoreMigrations();
    for (const migration of migrations) {
      await db.exec(migration.sql);
    }

    const workspaceId = 'ws_3d_delivery';
    const jobId = '44444444-4444-4444-8444-444444444444';
    const route = findRoute('hyper3d/rodin-2', 'byteplus');
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;

    await pool.query(`INSERT INTO mr_workspaces(id,available_micros) VALUES($1,10000000)`, [
      workspaceId,
    ]);
    await pool.query(
      `INSERT INTO mr_jobs(
         id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,
         status,delivery_status,upstream_id,outputs,reserved_micros,attempt_count
       ) VALUES($1,$2,'idem-glb-1','hash-glb-1',$3::jsonb,$4::jsonb,$5::jsonb,'succeeded','pending','cgt-glb-1','[]'::jsonb,399000,1)`,
      [
        jobId,
        workspaceId,
        JSON.stringify({
          modelId: route.modelId,
          operation: 'text-to-3d',
          input: { prompt: 'sculpted bust', outputFormat: 'glb' },
        }),
        JSON.stringify(route),
        JSON.stringify(deployment),
      ],
    );

    const storage = privateStorageFixture();
    const delivery = new DeliveryStore(deliveryDatabase(pool), {
      storage: deliveryStorage(storage),
      provenance: { command: '/nonexistent/should-never-run' },
    });

    const scope = {
      workspaceId,
      jobId,
      attempt: 1,
      routeId: route.id,
      deploymentId: deployment.id,
      upstreamId: 'cgt-glb-1',
    };
    // 1. Capture inline .glb bytes into mr_output_receipts (enforces 055.sql media_type CHECK).
    await delivery.capture(scope, [
      { kind: 'inline', bytes: VALID_GLB, mediaType: 'model/gltf-binary' },
    ]);

    // 2. Recover receipt into private object storage, verify glTF 2.0 header + C2PA unavailable.
    expect(await delivery.recoverOne()).toBe(true);
    const { rows } = await pool.query<{
      state: string;
      media_type: string;
      object_key: string;
      byte_length: number;
      evidence: { c2pa?: { status?: string; reason?: string } };
    }>(
      `SELECT state,media_type,object_key,byte_length,evidence FROM mr_output_receipts WHERE job_id=$1`,
      [jobId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: 'available',
      media_type: 'model/gltf-binary',
      byte_length: VALID_GLB.byteLength,
    });
    expect(rows[0]!.object_key).toMatch(new RegExp(`^outputs/${jobId}/[a-f0-9-]+\\.glb$`));
    expect(rows[0]!.evidence?.c2pa).toMatchObject({
      status: 'unavailable',
      reason: 'unsupported_media_type',
    });

    // 3. Persist archived output descriptor on mr_jobs and verify OwnedOutputAccess allows .glb.
    await pool.query(
      `UPDATE mr_jobs SET delivery_status='available', outputs=$2::jsonb WHERE id=$1`,
      [
        jobId,
        JSON.stringify([
          {
            storageKey: rows[0]!.object_key,
            mediaType: 'model/gltf-binary',
            byteLength: VALID_GLB.byteLength,
            fidelity: 'unverified',
          },
        ]),
      ],
    );

    const outputAccess = new OwnedOutputAccess(pool);
    const ownedJob = await outputAccess.getOwnedOutputJob(workspaceId, jobId);
    expect(ownedJob).toEqual({
      id: jobId,
      status: 'succeeded',
      deliveryStatus: 'available',
      outputs: [
        {
          storageKey: rows[0]!.object_key,
          mediaType: 'model/gltf-binary',
          byteLength: VALID_GLB.byteLength,
        },
      ],
    });
  });
});
