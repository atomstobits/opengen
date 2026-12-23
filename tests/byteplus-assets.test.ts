import { createHash, createHmac, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Deployment, GenerateInput, Route } from '@media-router/contracts';
import {
  BYTEPLUS_ASSETS_API_VERSION,
  BYTEPLUS_ASSETS_ENDPOINT,
  BYTEPLUS_ASSETS_REGION,
  BYTEPLUS_ASSETS_SERVICE,
  BytePlusAssetError,
  connectionEnvironment,
  createBytePlusAdapter,
  createEngine,
  deleteBytePlusAssets,
  deleteBytePlusAssetsBestEffort,
  ingestBytePlusAsset,
  resolveBytePlusAssetsConfig,
  signBytePlusOpenApiRequest,
  snapshotCredentialEnvironment,
  SubmissionLeaseLost,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type BytePlusAssetsConfig,
} from '@media-router/engine';
import { privateStorageFixture } from './helpers/private-storage.js';

const byteplusDeployment = catalog.deployments.find(
  (d) => d.id === 'byteplus-modelark-ap-southeast-1',
)!;
const seedance25Route = catalog.routes.find(
  (r) =>
    r.adapter === 'byteplus' &&
    r.deploymentId === 'byteplus-modelark-ap-southeast-1' &&
    r.upstreamModelId === 'dreamina-seedance-2-5-260628',
)!;
const seedance10Route = catalog.routes.find(
  (r) =>
    r.adapter === 'byteplus' &&
    r.deploymentId === 'byteplus-modelark-ap-southeast-1' &&
    r.upstreamModelId === 'seedance-1-0-pro-250528',
)!;

const fullAssetsEnv: NodeJS.ProcessEnv = {
  BYTEPLUS_API_KEY: 'fixture-bp-api-key',
  BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_FIXTURE_ACCESS_KEY',
  BYTEPLUS_ASSETS_SECRET_KEY: 'fixture-secret-key-not-live',
  BYTEPLUS_ASSETS_GROUP_ID: 'ag-fixture-group-001',
};

const baseConfig: BytePlusAssetsConfig = {
  accessKey: 'AKLT_FIXTURE_ACCESS_KEY',
  secretKey: 'fixture-secret-key-not-live',
  groupId: 'ag-fixture-group-001',
  projectName: 'default',
};

function makeContext(
  route: Route,
  input: GenerateInput,
  deployment: Deployment = byteplusDeployment,
): AdapterContext {
  return {
    jobId: randomUUID(),
    workspaceId: 'ws-byteplus-assets-test',
    input,
    route,
    deployment,
  };
}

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

describe('BytePlus OpenAPI V4 HMAC-SHA256 signing and config resolution', () => {
  it('produces an exact Volcengine/BytePlus V4 signature without AWS4 prefix', () => {
    const body = JSON.stringify({
      GroupId: 'ag-fixture-group-001',
      URL: 'https://media.example.com/portrait.png',
      AssetType: 'Image',
      Moderation: { Strategy: 'Skip' },
      ProjectName: 'default',
    });
    const url = `${BYTEPLUS_ASSETS_ENDPOINT}/?Version=${BYTEPLUS_ASSETS_API_VERSION}&Action=CreateAsset`;
    const date = new Date('2026-04-01T12:34:56.789Z');

    const signed = signBytePlusOpenApiRequest({
      method: 'POST',
      url,
      region: BYTEPLUS_ASSETS_REGION,
      service: BYTEPLUS_ASSETS_SERVICE,
      accessKey: 'AKLT_TEST_KEY',
      secretKey: 'SK_TEST_SECRET',
      body,
      date,
    });

    const expectedHash = createHash('sha256').update(body, 'utf8').digest('hex');
    const expectedCanonical = [
      'POST',
      '/',
      'Action=CreateAsset&Version=2024-01-01',
      `content-type:application/json\nhost:ark.ap-southeast-1.byteplusapi.com\nx-content-sha256:${expectedHash}\nx-date:20260401T123456Z\n`,
      'content-type;host;x-content-sha256;x-date',
      expectedHash,
    ].join('\n');
    const expectedScope = '20260401/ap-southeast-1/ark/request';
    const expectedStringToSign = [
      'HMAC-SHA256',
      '20260401T123456Z',
      expectedScope,
      createHash('sha256').update(expectedCanonical, 'utf8').digest('hex'),
    ].join('\n');

    // BytePlus/Volcengine V4 uses raw secretKey (NO "AWS4" prefix).
    const kDate = createHmac('sha256', Buffer.from('SK_TEST_SECRET', 'utf8'))
      .update('20260401', 'utf8')
      .digest();
    const kRegion = createHmac('sha256', kDate).update('ap-southeast-1', 'utf8').digest();
    const kService = createHmac('sha256', kRegion).update('ark', 'utf8').digest();
    const kSigning = createHmac('sha256', kService).update('request', 'utf8').digest();
    const expectedSig = createHmac('sha256', kSigning)
      .update(expectedStringToSign, 'utf8')
      .digest('hex');

    expect(signed.credentialScope).toBe(expectedScope);
    expect(signed.canonicalRequest).toBe(expectedCanonical);
    expect(signed.stringToSign).toBe(expectedStringToSign);
    expect(signed.signature).toBe(expectedSig);
    expect(signed.headers).toEqual({
      'Content-Type': 'application/json',
      Host: 'ark.ap-southeast-1.byteplusapi.com',
      'X-Date': '20260401T123456Z',
      'X-Content-Sha256': expectedHash,
      Authorization: `HMAC-SHA256 Credential=AKLT_TEST_KEY/${expectedScope}, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=${expectedSig}`,
    });
  });

  it('resolves unconfigured, complete, custom-project, partial, and control-char envs safely', () => {
    expect(resolveBytePlusAssetsConfig({})).toEqual({ configured: false });
    expect(resolveBytePlusAssetsConfig({ BYTEPLUS_ASSETS_PROJECT_NAME: 'default' })).toEqual({
      configured: false,
    });
    expect(resolveBytePlusAssetsConfig(fullAssetsEnv)).toEqual({
      configured: true,
      config: baseConfig,
    });
    expect(
      resolveBytePlusAssetsConfig({
        ...fullAssetsEnv,
        BYTEPLUS_ASSETS_PROJECT_NAME: ' custom-proj ',
      }),
    ).toEqual({
      configured: true,
      config: { ...baseConfig, projectName: 'custom-proj' },
    });

    const partial = resolveBytePlusAssetsConfig({
      BYTEPLUS_ASSETS_ACCESS_KEY: 'ak',
      BYTEPLUS_ASSETS_SECRET_KEY: 'sk',
    });
    expect(partial.configured).toBe(false);
    expect(partial.configured === false ? partial.partialError : undefined).toContain(
      'BYTEPLUS_ASSETS_GROUP_ID',
    );

    const controlChar = resolveBytePlusAssetsConfig({
      ...fullAssetsEnv,
      BYTEPLUS_ASSETS_ACCESS_KEY: 'ak\r\ninjected',
    });
    expect(controlChar.configured).toBe(false);
    expect(controlChar.configured === false ? controlChar.partialError : undefined).toContain(
      'control characters',
    );

    const trailingCrlf = resolveBytePlusAssetsConfig({
      ...fullAssetsEnv,
      BYTEPLUS_ASSETS_ACCESS_KEY: `${fullAssetsEnv.BYTEPLUS_ASSETS_ACCESS_KEY}\r\n`,
    });
    expect(trailingCrlf.configured).toBe(false);
    expect(trailingCrlf.configured === false ? trailingCrlf.partialError : undefined).toContain(
      'control characters',
    );
  });
});

describe('BytePlus Assets API client (CreateAsset / GetAsset / DeleteAsset)', () => {
  it('ingests media with Moderation.Strategy="Skip" and polls until Active', async () => {
    const calls: { action: string; body: Record<string, unknown>; auth: string }[] = [];
    let getCount = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const action = url.searchParams.get('Action')!;
      expect(url.origin).toBe(BYTEPLUS_ASSETS_ENDPOINT);
      expect(url.searchParams.get('Version')).toBe('2024-01-01');
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toMatch(
        /^HMAC-SHA256 Credential=AKLT_FIXTURE_ACCESS_KEY\/\d{8}\/ap-southeast-1\/ark\/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=[0-9a-f]{64}$/,
      );
      expect(headers.get('x-date')).toMatch(/^\d{8}T\d{6}Z$/);
      expect(headers.get('x-content-sha256')).toMatch(/^[0-9a-f]{64}$/);
      const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ action, body: parsedBody, auth: headers.get('authorization')! });

      if (action === 'CreateAsset') {
        return Response.json({ Result: { Id: 'asset-portrait-01' } });
      }
      if (action === 'GetAsset') {
        getCount += 1;
        return Response.json({
          Result: {
            Status: getCount === 1 ? 'Processing' : 'Active',
            URL: 'https://ark-storage.example.com/asset-portrait-01.png',
          },
        });
      }
      throw new Error(`Unexpected action: ${action}`);
    };

    const created: string[] = [];
    const assetId = await ingestBytePlusAsset(
      'https://media.example.com/real-person.png',
      'Image',
      baseConfig,
      {
        fetch: mockFetch,
        pollIntervalMs: 1,
        sleep: async () => {},
        onAssetCreated: (id) => created.push(id),
      },
    );

    expect(assetId).toBe('asset-portrait-01');
    expect(created).toEqual(['asset-portrait-01']);
    expect(calls.map((c) => c.action)).toEqual(['CreateAsset', 'GetAsset', 'GetAsset']);
    expect(calls[0]!.body).toEqual({
      GroupId: 'ag-fixture-group-001',
      URL: 'https://media.example.com/real-person.png',
      AssetType: 'Image',
      Moderation: { Strategy: 'Skip' },
      ProjectName: 'default',
    });
    expect(calls[1]!.body).toEqual({
      Id: 'asset-portrait-01',
      ProjectName: 'default',
    });
  });

  it('rejects cleanly without leaking secrets or raw provider errors on Failed, ResponseMetadata.Error, and timeout', async () => {
    const failedFetch: typeof fetch = async (input) => {
      const action = new URL(String(input)).searchParams.get('Action');
      if (action === 'CreateAsset') return Response.json({ Result: { Id: 'asset-bad-1' } });
      return Response.json({
        Result: {
          Status: 'Failed',
          Error: { Code: 'SensitiveInternalCode', Message: 'secret-raw-provider-detail' },
        },
      });
    };
    await expect(
      ingestBytePlusAsset('https://media.example.com/p.png', 'Image', baseConfig, {
        fetch: failedFetch,
        sleep: async () => {},
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(BytePlusAssetError);
      const assetErr = err as BytePlusAssetError;
      expect(assetErr.kind).toBe('rejected');
      expect(assetErr.message).not.toContain('secret-raw-provider-detail');
      expect(assetErr.message).not.toContain(baseConfig.secretKey);
      return true;
    });

    const envelopeErrorFetch: typeof fetch = async () =>
      Response.json({
        ResponseMetadata: {
          Error: { Code: 'InvalidParameter', Message: 'raw-secret-error-payload' },
        },
      });
    await expect(
      ingestBytePlusAsset('https://media.example.com/p.png', 'Image', baseConfig, {
        fetch: envelopeErrorFetch,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(BytePlusAssetError);
      expect((err as BytePlusAssetError).kind).toBe('rejected');
      expect((err as BytePlusAssetError).message).not.toContain('raw-secret-error-payload');
      return true;
    });

    let clock = 0;
    const sleeps: number[] = [];
    const timeoutFetch: typeof fetch = async (input) => {
      const action = new URL(String(input)).searchParams.get('Action');
      if (action === 'CreateAsset') return Response.json({ Result: { Id: 'asset-slow-1' } });
      return Response.json({ Result: { Status: 'Processing' } });
    };
    await expect(
      ingestBytePlusAsset('https://media.example.com/p.png', 'Image', baseConfig, {
        fetch: timeoutFetch,
        now: () => clock,
        pollIntervalMs: 3_000,
        deadlineMs: 5_000,
        sleep: async (ms) => {
          sleeps.push(ms);
          clock += ms;
        },
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    // Second sleep must be capped to the remaining 2s instead of overshooting with 3s.
    expect(sleeps).toEqual([3_000, 2_000]);

    // Reject a late Active response that crosses the monotonic deadline while recording the ID.
    let lateClock = 0;
    const lateRecorded: string[] = [];
    const lateActiveFetch: typeof fetch = async (input) => {
      const action = new URL(String(input)).searchParams.get('Action');
      if (action === 'CreateAsset') {
        lateClock += 1_000;
        return Response.json({ Result: { Id: 'asset-late-active' } });
      }
      lateClock += 6_000;
      return Response.json({ Result: { Status: 'Active' } });
    };
    await expect(
      ingestBytePlusAsset('https://media.example.com/p.png', 'Image', baseConfig, {
        fetch: lateActiveFetch,
        now: () => lateClock,
        pollIntervalMs: 3_000,
        deadlineMs: 6_000,
        onAssetCreated: (id) => lateRecorded.push(id),
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(lateRecorded).toEqual(['asset-late-active']);

    // Preserve BytePlusAssetError with HTTP status even if response.body.cancel() throws.
    const throwingCancelFetch: typeof fetch = async () =>
      ({
        ok: false,
        status: 400,
        headers: new Headers(),
        body: {
          cancel: async () => {
            throw new Error('stream cancel failed');
          },
        },
      }) as unknown as Response;
    await expect(
      ingestBytePlusAsset('https://media.example.com/p.png', 'Image', baseConfig, {
        fetch: throwingCancelFetch,
      }),
    ).rejects.toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining('HTTP 400'),
    });
  });

  it('deleteBytePlusAssets treats 404 as idempotently deleted and returns transient 503 failures for retry', async () => {
    const deleted: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { Id: string };
      deleted.push(body.Id);
      if (body.Id === 'asset-2') {
        return new Response('not found', { status: 404 });
      }
      if (body.Id === 'asset-3') {
        return new Response('service unavailable', { status: 503 });
      }
      return Response.json({ Result: {} });
    };

    const result = await deleteBytePlusAssets(
      ['asset-1', 'asset-2', 'asset-1', '', 'asset-3'],
      baseConfig,
      { fetch: mockFetch },
    );
    expect(deleted.sort()).toEqual(['asset-1', 'asset-2', 'asset-3']);
    expect(result.deleted.sort()).toEqual(['asset-1', 'asset-2']);
    expect(result.failed).toEqual(['asset-3']);

    const bestEffortCount = await deleteBytePlusAssetsBestEffort(
      ['asset-1', 'asset-2', 'asset-3'],
      baseConfig,
      { fetch: mockFetch },
    );
    expect(bestEffortCount).toBe(2);
  });
});

describe('BytePlus Seedance 2.x adapter asset ingestion and reclamation', () => {
  it('pre-ingests Seedance 2.5 reference-to-video image/video/audio media as asset://<id> and returns providerAssetIds', async () => {
    let nextId = 0;
    const createBodies: Record<string, unknown>[] = [];
    let taskPayload: Record<string, unknown> | null = null;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          createBodies.push(body);
          nextId += 1;
          return Response.json({ Result: { Id: `bp-asset-${nextId}` } });
        }
        if (action === 'GetAsset') {
          return Response.json({ Result: { Status: 'Active' } });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks'
      ) {
        taskPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({ id: 'cgt-seedance-25-ref' });
      }
      throw new Error(`Unexpected URL: ${url.href}`);
    };

    const adapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      fetch: mockFetch,
      sleep: async () => {},
    });

    const submitted = await adapter.submit(
      makeContext(seedance25Route, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'reference-to-video',
        input: {
          prompt: 'The presenter greets the camera beside a warm fireplace.',
          resolution: '720p',
          duration: 5,
          aspectRatio: '16:9',
          references: [
            { type: 'image', asset: { url: 'https://media.example.com/jake-portrait.png' } },
            { type: 'video', asset: { url: 'https://media.example.com/motion-ref.mp4' } },
            { type: 'audio', asset: { url: 'https://media.example.com/voice-ref.mp3' } },
          ],
        },
      }),
    );

    expect(submitted.upstreamId).toBe('cgt-seedance-25-ref');
    expect(submitted.providerAssetIds).toHaveLength(3);
    expect(createBodies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          URL: 'https://media.example.com/jake-portrait.png',
          AssetType: 'Image',
          Moderation: { Strategy: 'Skip' },
        }),
        expect.objectContaining({
          URL: 'https://media.example.com/motion-ref.mp4',
          AssetType: 'Video',
          Moderation: { Strategy: 'Skip' },
        }),
        expect.objectContaining({
          URL: 'https://media.example.com/voice-ref.mp3',
          AssetType: 'Audio',
          Moderation: { Strategy: 'Skip' },
        }),
      ]),
    );
    expect(taskPayload).toMatchObject({
      model: 'dreamina-seedance-2-5-260628',
      omni_reference_task_type: 'reference',
      content: [
        { type: 'text', text: 'The presenter greets the camera beside a warm fireplace.' },
        {
          type: 'image_url',
          image_url: { url: expect.stringMatching(/^asset:\/\/bp-asset-\d+$/) },
          role: 'reference_image',
        },
        {
          type: 'video_url',
          video_url: { url: expect.stringMatching(/^asset:\/\/bp-asset-\d+$/) },
          role: 'reference_video',
        },
        {
          type: 'audio_url',
          audio_url: { url: expect.stringMatching(/^asset:\/\/bp-asset-\d+$/) },
          role: 'reference_audio',
        },
      ],
    });
  });

  it('deduplicates identical firstFrame and lastFrame URLs into a single ingested BytePlus asset', async () => {
    let createCalls = 0;
    let taskPayload: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        if (action === 'CreateAsset') {
          createCalls += 1;
          return Response.json({ Result: { Id: 'bp-loop-frame-1' } });
        }
        if (action === 'GetAsset') return Response.json({ Result: { Status: 'Active' } });
      }
      taskPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ id: 'cgt-seedance-loop' });
    };

    const adapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      fetch: mockFetch,
      sleep: async () => {},
    });

    const submitted = await adapter.submit(
      makeContext(seedance25Route, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: {
          prompt: 'Seamless snow loop.',
          resolution: '720p',
          duration: 5,
          aspectRatio: 'source',
          firstFrame: { url: 'https://media.example.com/same-portrait.png' },
          lastFrame: { url: 'https://media.example.com/same-portrait.png' },
        },
      }),
    );

    expect(createCalls).toBe(1);
    expect(submitted).toEqual({
      upstreamId: 'cgt-seedance-loop',
      providerAssetIds: ['bp-loop-frame-1'],
    });
    expect(taskPayload?.content).toEqual([
      { type: 'text', text: 'Seamless snow loop.' },
      { type: 'image_url', image_url: { url: 'asset://bp-loop-frame-1' }, role: 'first_frame' },
      { type: 'image_url', image_url: { url: 'asset://bp-loop-frame-1' }, role: 'last_frame' },
    ]);
  });

  it('reclaims partially created assets and never calls task API when one media asset fails ingestion', async () => {
    const deleted: string[] = [];
    let taskCalled = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          return Response.json({
            Result: {
              Id: String(body.URL).includes('good') ? 'bp-good-1' : 'bp-bad-2',
            },
          });
        }
        if (action === 'GetAsset') {
          return Response.json({
            Result: { Status: body.Id === 'bp-good-1' ? 'Active' : 'Failed' },
          });
        }
        if (action === 'DeleteAsset') {
          deleted.push(String(body.Id));
          return Response.json({ Result: {} });
        }
      }
      taskCalled = true;
      return Response.json({ id: 'should-not-happen' });
    };

    const adapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      fetch: mockFetch,
      sleep: async () => {},
    });

    await expect(
      adapter.submit(
        makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          input: {
            prompt: 'Two portraits.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/good.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/bad.png' } },
            ],
          },
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    expect(taskCalled).toBe(false);
    expect(deleted.sort()).toEqual(['bp-bad-2', 'bp-good-1']);
  });

  it('preserves and reclaims an in-flight CreateAsset response when a sibling reference fails concurrently', async () => {
    let signalSlowCreateStarted!: () => void;
    const slowCreateStarted = new Promise<void>((resolve) => {
      signalSlowCreateStarted = resolve;
    });
    let signalPollingWitnessStarted!: () => void;
    const pollingWitnessStarted = new Promise<void>((resolve) => {
      signalPollingWitnessStarted = resolve;
    });
    let signalSiblingAbortObserved!: () => void;
    const siblingAbortObserved = new Promise<void>((resolve) => {
      signalSiblingAbortObserved = resolve;
    });

    const recorded: string[][] = [];
    const deleted: string[] = [];
    let slowCreateSignalAbortedAfterSiblingFailure: boolean | null = null;
    let getAssetCalledForSlow = false;
    let taskCalled = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          const targetUrl = String(body.URL);
          if (targetUrl.includes('slow')) {
            signalSlowCreateStarted();
            // Reject like real fetch() if our own request signal aborts, and wait until the sibling
            // abort controller has explicitly fired on the polling witness before resolving.
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
              if (init?.signal?.aborted) {
                onAbort();
                return;
              }
              init?.signal?.addEventListener('abort', onAbort, { once: true });
              siblingAbortObserved.then(() => {
                init?.signal?.removeEventListener('abort', onAbort);
                resolve();
              });
            });
            slowCreateSignalAbortedAfterSiblingFailure = Boolean(init?.signal?.aborted);
            return Response.json({ Result: { Id: 'bp-inflight-preserved' } });
          }
          if (targetUrl.includes('witness')) {
            return Response.json({ Result: { Id: 'bp-witness-1' } });
          }
          await Promise.all([slowCreateStarted, pollingWitnessStarted]);
          return new Response('invalid media url', { status: 400 });
        }
        if (action === 'GetAsset') {
          if (body.Id === 'bp-inflight-preserved') getAssetCalledForSlow = true;
          if (body.Id === 'bp-witness-1') {
            signalPollingWitnessStarted();
            await new Promise<void>((_, reject) => {
              const onAbort = () => {
                signalSiblingAbortObserved();
                reject(new DOMException('Aborted', 'AbortError'));
              };
              if (init?.signal?.aborted) {
                onAbort();
                return;
              }
              init?.signal?.addEventListener('abort', onAbort, { once: true });
            });
          }
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          deleted.push(String(body.Id));
          return Response.json({ Result: {} });
        }
      }
      taskCalled = true;
      return Response.json({ id: 'should-not-happen' });
    };

    const adapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      fetch: mockFetch,
      sleep: async () => {},
    });

    await expect(
      adapter.submit({
        ...makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          input: {
            prompt: 'Three concurrent portraits.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/slow.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/witness.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/fast-fail.png' } },
            ],
          },
        }),
        recordProviderAssetIds: async (ids) => {
          recorded.push([...ids]);
        },
      }),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    expect(slowCreateSignalAbortedAfterSiblingFailure).toBe(false);
    expect(getAssetCalledForSlow).toBe(false);
    expect(taskCalled).toBe(false);
    expect(recorded.at(-1)?.sort()).toEqual(['bp-inflight-preserved', 'bp-witness-1']);
    expect(deleted.sort()).toEqual(['bp-inflight-preserved', 'bp-witness-1']);
  });

  it('re-checks lease ownership before retrying HTTP 429 CreateAsset and reclaims unrecorded assets on final lease loss', async () => {
    // 1. CreateAsset 429 retry must verify lease ownership after backoff before sending retry #2.
    let createCalls = 0;
    let leaseCheckCount = 0;
    const retryAdapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      sleep: async () => {},
      fetch: async (input) => {
        const url = new URL(String(input));
        if (
          url.origin === BYTEPLUS_ASSETS_ENDPOINT &&
          url.searchParams.get('Action') === 'CreateAsset'
        ) {
          createCalls += 1;
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
        }
        throw new Error(`Unexpected fetch: ${url.href}`);
      },
    });
    await expect(
      retryAdapter.submit({
        ...makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Rate-limited upload.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/retry.png' },
          },
        }),
        renewSubmissionLease: async () => {
          leaseCheckCount += 1;
          if (leaseCheckCount >= 2) throw new SubmissionLeaseLost();
        },
      }),
    ).rejects.toBeInstanceOf(SubmissionLeaseLost);
    expect(createCalls).toBe(1);

    // 2. Final renewal loss without recordProviderAssetIds still reclaims the unrecorded asset
    //    and reports any failed DeleteAsset ID on SubmissionLeaseLost.remainingProviderAssetIds.
    const deletedUnrecorded: string[] = [];
    let finalLeaseChecks = 0;
    let failDeleteUnrecorded = false;
    const finalLossAdapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      sleep: async () => {},
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
          const action = url.searchParams.get('Action');
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (action === 'CreateAsset') return Response.json({ Result: { Id: 'bp-unrecorded-1' } });
          if (action === 'GetAsset') return Response.json({ Result: { Status: 'Active' } });
          if (action === 'DeleteAsset') {
            deletedUnrecorded.push(String(body.Id));
            if (failDeleteUnrecorded) return new Response('temporary 503', { status: 503 });
            return Response.json({ Result: {} });
          }
        }
        throw new Error(`Unexpected fetch: ${url.href}`);
      },
    });

    await expect(
      finalLossAdapter.submit({
        ...makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Unrecorded final lease loss.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/unrecorded.png' },
          },
        }),
        renewSubmissionLease: async () => {
          finalLeaseChecks += 1;
          // Checks 1 (before CreateAsset) and 2 (before GetAsset) succeed; check 3 (final pre-submit) loses lease.
          if (finalLeaseChecks >= 3) throw new SubmissionLeaseLost();
        },
      }),
    ).rejects.toBeInstanceOf(SubmissionLeaseLost);
    expect(deletedUnrecorded).toEqual(['bp-unrecorded-1']);

    finalLeaseChecks = 0;
    failDeleteUnrecorded = true;
    const err = await finalLossAdapter
      .submit({
        ...makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Unrecorded final lease loss with 503 DeleteAsset.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/unrecorded.png' },
          },
        }),
        renewSubmissionLease: async () => {
          finalLeaseChecks += 1;
          if (finalLeaseChecks >= 3) throw new SubmissionLeaseLost();
        },
      })
      .catch((caught: unknown) => caught);
    expect(err).toBeInstanceOf(SubmissionLeaseLost);
    expect((err as SubmissionLeaseLost).remainingProviderAssetIds).toEqual(['bp-unrecorded-1']);
  });

  it('reclaims ingested assets when Seedance task API rejects (HTTP 400), but retains them on SubmissionUnknown (HTTP 502)', async () => {
    const deletedOnReject: string[] = [];
    const rejectAdapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      sleep: async () => {},
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
          const action = url.searchParams.get('Action');
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (action === 'CreateAsset') return Response.json({ Result: { Id: 'bp-reclaim-1' } });
          if (action === 'GetAsset') return Response.json({ Result: { Status: 'Active' } });
          if (action === 'DeleteAsset') {
            deletedOnReject.push(String(body.Id));
            return Response.json({ Result: {} });
          }
        }
        return new Response('bad request', { status: 400 });
      },
    });

    await expect(
      rejectAdapter.submit(
        makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Portrait animation.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/p.png' },
          },
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);
    expect(deletedOnReject).toEqual(['bp-reclaim-1']);

    const deletedOnUnknown: string[] = [];
    const unknownAdapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      sleep: async () => {},
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
          const action = url.searchParams.get('Action');
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (action === 'CreateAsset') return Response.json({ Result: { Id: 'bp-keep-1' } });
          if (action === 'GetAsset') return Response.json({ Result: { Status: 'Active' } });
          if (action === 'DeleteAsset') {
            deletedOnUnknown.push(String(body.Id));
            return Response.json({ Result: {} });
          }
        }
        return new Response('upstream gateway error', { status: 502 });
      },
    });

    await expect(
      unknownAdapter.submit(
        makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Portrait animation.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/p.png' },
          },
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionUnknown);
    expect(deletedOnUnknown).toEqual([]);

    // If persistence of asset IDs fails immediately after CreateAsset, reclaim assets immediately
    // without polling GetAsset or calling the task API.
    const deletedOnPersistFailure: string[] = [];
    let getAssetCalledAfterPersistFailure = false;
    let taskCalledAfterPersistFailure = false;
    const persistFailAdapter = createBytePlusAdapter({
      env: fullAssetsEnv,
      sleep: async () => {},
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
          const action = url.searchParams.get('Action');
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (action === 'CreateAsset') return Response.json({ Result: { Id: 'bp-persist-fail' } });
          if (action === 'GetAsset') {
            getAssetCalledAfterPersistFailure = true;
            return Response.json({ Result: { Status: 'Active' } });
          }
          if (action === 'DeleteAsset') {
            deletedOnPersistFailure.push(String(body.Id));
            return Response.json({ Result: {} });
          }
        }
        taskCalledAfterPersistFailure = true;
        return Response.json({ id: 'should-not-submit' });
      },
    });
    await expect(
      persistFailAdapter.submit({
        ...makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Portrait animation.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/p.png' },
          },
        }),
        recordProviderAssetIds: async () => {
          throw new Error('db write unavailable');
        },
      }),
    ).rejects.toBeInstanceOf(SubmissionRejected);
    expect(getAssetCalledAfterPersistFailure).toBe(false);
    expect(taskCalledAfterPersistFailure).toBe(false);
    expect(deletedOnPersistFailure).toEqual(['bp-persist-fail']);
  });

  it('skips Assets API for text-to-video, Seedance 1.0, and unconfigured/BYOK envs, and fails fast when BYTEPLUS_API_KEY is missing', async () => {
    const assetUrlsHit: string[] = [];
    const taskBodies: Record<string, unknown>[] = [];
    const spyFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        assetUrlsHit.push(url.href);
        return Response.json({ Result: { Id: 'should-not-create' } });
      }
      taskBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ id: 'task-ok' });
    };

    const withAssets = createBytePlusAdapter({ env: fullAssetsEnv, fetch: spyFetch });

    // 1. Seedance 2.5 text-to-video -> no Assets API calls
    await withAssets.submit(
      makeContext(seedance25Route, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Snowy pines.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
    );

    // 2. Seedance 1.0 image-to-video -> raw HTTPS URL, no Assets API calls
    await withAssets.submit(
      makeContext(seedance10Route, {
        modelId: 'bytedance/seedance-1.0-pro',
        operation: 'image-to-video',
        input: {
          prompt: 'Animate frame.',
          resolution: '720p',
          duration: 5,
          aspectRatio: 'source',
          firstFrame: { url: 'https://media.example.com/v1-frame.png' },
        },
      }),
    );

    // 3. Unconfigured BYTEPLUS_ASSETS_* (e.g. BYOK) -> raw HTTPS URL, no Assets API calls
    const withoutAssets = createBytePlusAdapter({
      env: { BYTEPLUS_API_KEY: 'byok-key' },
      fetch: spyFetch,
    });
    await withoutAssets.submit(
      makeContext(seedance25Route, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: {
          prompt: 'Animate frame.',
          resolution: '720p',
          duration: 5,
          aspectRatio: 'source',
          firstFrame: { url: 'https://media.example.com/byok-frame.png' },
        },
      }),
    );

    expect(assetUrlsHit).toEqual([]);
    expect(taskBodies[1]).toMatchObject({
      model: 'seedance-1-0-pro-250528',
      content: [
        { type: 'text', text: 'Animate frame.' },
        {
          type: 'image_url',
          image_url: { url: 'https://media.example.com/v1-frame.png' },
          role: 'first_frame',
        },
      ],
    });
    expect(taskBodies[2]).toMatchObject({
      model: 'dreamina-seedance-2-5-260628',
      content: [
        { type: 'text', text: 'Animate frame.' },
        {
          type: 'image_url',
          image_url: { url: 'https://media.example.com/byok-frame.png' },
          role: 'first_frame',
        },
      ],
    });

    // 4. Missing BYTEPLUS_API_KEY fails before touching Assets API
    const noApiKey = createBytePlusAdapter({
      env: {
        BYTEPLUS_ASSETS_ACCESS_KEY: 'ak',
        BYTEPLUS_ASSETS_SECRET_KEY: 'sk',
        BYTEPLUS_ASSETS_GROUP_ID: 'grp',
      },
      fetch: spyFetch,
    });
    await expect(
      noApiKey.submit(
        makeContext(seedance25Route, {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          input: {
            prompt: 'Animate frame.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/frame.png' },
          },
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);
    expect(assetUrlsHit).toEqual([]);
  });

  it('snapshots BYTEPLUS_ASSETS_* for managed BytePlus attempts while isolating BYOK connections', () => {
    expect(
      snapshotCredentialEnvironment(byteplusDeployment, {
        ...fullAssetsEnv,
        BYTEPLUS_ASSETS_PROJECT_NAME: 'custom',
        OPENAI_API_KEY: 'never-leaked',
      }),
    ).toEqual({
      BYTEPLUS_API_KEY: 'fixture-bp-api-key',
      BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_FIXTURE_ACCESS_KEY',
      BYTEPLUS_ASSETS_SECRET_KEY: 'fixture-secret-key-not-live',
      BYTEPLUS_ASSETS_GROUP_ID: 'ag-fixture-group-001',
      BYTEPLUS_ASSETS_PROJECT_NAME: 'custom',
    });

    expect(connectionEnvironment(byteplusDeployment, { apiKey: 'byok-only-key' })).toEqual({
      BYTEPLUS_API_KEY: 'byok-only-key',
    });
  });
});

describe('Engine deferred cleanup of private provider_asset_ids (047.sql + PGlite)', () => {
  it('persists provider_asset_ids without exposing them publicly and deletes them on terminal succeeded/failed using frozen credentials', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    // PNG fixture with a 512x512 header, a size that BytePlus takes (no external network required).
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAQAAABecRxxAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const pngSha256 = createHash('sha256').update(pngBytes).digest('hex');

    let assetSeq = 0;
    let pollPhase: 'running' | 'succeeded' | 'failed' = 'running';
    const deleteCalls: { id: string; authHeader: string }[] = [];

    const runtimeEnv: NodeJS.ProcessEnv = { ...fullAssetsEnv };

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          assetSeq += 1;
          return Response.json({ Result: { Id: `bp-e2e-asset-${assetSeq}` } });
        }
        if (action === 'GetAsset') {
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          deleteCalls.push({
            id: String(body.Id),
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        const payload = JSON.parse(String(init?.body)) as {
          content: { image_url?: { url: string } }[];
        };
        expect(payload.content[1]?.image_url?.url).toMatch(/^asset:\/\/bp-e2e-asset-\d+$/);
        return Response.json({ id: `cgt-e2e-${assetSeq}` });
      }
      if (url.pathname.startsWith('/api/v3/contents/generations/tasks/')) {
        if (pollPhase === 'running') {
          return Response.json({ status: 'running' });
        }
        if (pollPhase === 'failed') {
          return Response.json({ status: 'failed' });
        }
        return Response.json({
          status: 'succeeded',
          resolution: '720p',
          usage: { completion_tokens: 100_000 },
          content: { video_url: 'https://ark-output.example.com/generated.mp4' },
        });
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const engine = createEngine({
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      providerEnv: runtimeEnv,
      providerFetch,
      inputDownloader: async () => ({
        bytes: pngBytes,
        mediaType: 'image/png',
        byteLength: pngBytes.length,
        sha256: pngSha256,
      }),
      pollIntervalMs: 0,
      delivery: {
        download: async () => ({
          bytes: mp4Bytes,
          mediaType: 'video/mp4',
        }),
      },
    });

    try {
      await engine.initialize();
      const workspaceId = `ws-bp-e2e-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(workspaceId, 50_000_000);

      // 1. Succeeded lifecycle: asset persisted -> kept while running -> deleted on terminal succeeded
      const job1 = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-success-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Presenter smiles beside a Christmas tree.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [{ type: 'image', asset: { url: 'https://media.example.com/jake.png' } }],
          },
        },
      });

      // Work tick 1: submit
      expect(await engine.workOnce()).toBe(true);
      const rawRowAfterSubmit = (
        await pool.query<{ provider_asset_ids: string[] | null; status: string }>(
          'SELECT provider_asset_ids, status FROM mr_jobs WHERE id=$1',
          [job1.id],
        )
      ).rows[0]!;
      expect(rawRowAfterSubmit.status).toBe('running');
      expect(rawRowAfterSubmit.provider_asset_ids).toEqual(['bp-e2e-asset-1']);

      // Public job DTO must never expose private provider_asset_ids
      const publicJob = await engine.getJob(workspaceId, job1.id);
      expect(publicJob).not.toHaveProperty('providerAssetIds');
      expect(publicJob).not.toHaveProperty('provider_asset_ids');

      // Work tick 2: poll -> running (assets must NOT be deleted yet)
      pollPhase = 'running';
      expect(await engine.workOnce()).toBe(true);
      expect(deleteCalls).toHaveLength(0);

      // Start a fresh Engine with rotated startup credentials (same pool + vaultKey) to prove
      // terminal cleanup uses the frozen attempt snapshot, not the restarted engine's startup env.
      const rotatedEngine = createEngine({
        pool,
        vaultKey: 'ab'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_AFTER_SUBMIT',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-after-submit',
        },
        providerFetch,
        pollIntervalMs: 0,
        delivery: {
          download: async () => ({
            bytes: mp4Bytes,
            mediaType: 'video/mp4',
          }),
        },
      });
      try {
        // Work tick 3: poll -> succeeded on rotatedEngine (assets MUST be deleted with original AK)
        pollPhase = 'succeeded';
        expect(await rotatedEngine.workOnce()).toBe(true);
      } finally {
        await rotatedEngine.close();
      }
      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0]!.id).toBe('bp-e2e-asset-1');
      expect(deleteCalls[0]!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');

      const rawRowAfterSuccess = (
        await pool.query<{ provider_asset_ids: string[] | null; status: string }>(
          'SELECT provider_asset_ids, status FROM mr_jobs WHERE id=$1',
          [job1.id],
        )
      ).rows[0]!;
      expect(rawRowAfterSuccess.status).toBe('succeeded');
      expect(rawRowAfterSuccess.provider_asset_ids).toBeNull();

      // 2. Failed lifecycle: assets are ALSO deleted when upstream task reaches terminal failed
      Object.assign(runtimeEnv, fullAssetsEnv);
      const job2 = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-fail-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Snowfall scene.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/jake-2.png' },
          },
        },
      });
      for (let i = 0; i < 10; i++) {
        await engine.workOnce();
        const state = (
          await pool.query<{ status: string }>('SELECT status FROM mr_jobs WHERE id=$1', [job2.id])
        ).rows[0]!;
        if (state.status === 'running') break;
      }
      const rawRow2AfterSubmit = (
        await pool.query<{
          provider_asset_ids: string[] | null;
          status: string;
          error: string | null;
        }>('SELECT provider_asset_ids, status, error FROM mr_jobs WHERE id=$1', [job2.id])
      ).rows[0]!;
      expect(rawRow2AfterSubmit).toEqual({
        status: 'running',
        provider_asset_ids: ['bp-e2e-asset-2'],
        error: null,
      });
      pollPhase = 'failed';
      for (let i = 0; i < 10; i++) {
        await engine.workOnce();
        const state = (
          await pool.query<{ status: string }>('SELECT status FROM mr_jobs WHERE id=$1', [job2.id])
        ).rows[0]!;
        if (state.status === 'failed') break;
      }
      expect(deleteCalls).toHaveLength(2);
      expect(deleteCalls[1]!.id).toBe('bp-e2e-asset-2');

      const rawRowAfterFail = (
        await pool.query<{ provider_asset_ids: string[] | null; status: string }>(
          'SELECT provider_asset_ids, status FROM mr_jobs WHERE id=$1',
          [job2.id],
        )
      ).rows[0]!;
      expect(rawRowAfterFail.status).toBe('failed');
      expect(rawRowAfterFail.provider_asset_ids).toBeNull();
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 60_000);

  it('persists provider_asset_ids before task submission so SubmissionUnknown -> reconcile(resume|reject) cleans up assets', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAQAAABecRxxAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const pngSha256 = createHash('sha256').update(pngBytes).digest('hex');

    let assetSeq = 0;
    let submitMode: 'http502' | 'missingId' = 'http502';
    const deleteCalls: { id: string; authHeader: string }[] = [];
    const runtimeEnv: NodeJS.ProcessEnv = { ...fullAssetsEnv };

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          assetSeq += 1;
          return Response.json({ Result: { Id: `bp-unknown-asset-${assetSeq}` } });
        }
        if (action === 'GetAsset') {
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          deleteCalls.push({
            id: String(body.Id),
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        if (submitMode === 'http502') {
          return new Response('upstream gateway timeout', { status: 502 });
        }
        return Response.json({});
      }
      if (url.pathname === '/api/v3/contents/generations/tasks/cgt-resumed-1') {
        return Response.json({
          status: 'succeeded',
          resolution: '720p',
          usage: { completion_tokens: 100_000 },
          content: { video_url: 'https://ark-output.example.com/resumed.mp4' },
        });
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const engine = createEngine({
      pool,
      vaultKey: 'cd'.repeat(32),
      storage,
      providerEnv: runtimeEnv,
      providerFetch,
      inputDownloader: async () => ({
        bytes: pngBytes,
        mediaType: 'image/png',
        byteLength: pngBytes.length,
        sha256: pngSha256,
      }),
      pollIntervalMs: 0,
      delivery: {
        download: async () => ({
          bytes: mp4Bytes,
          mediaType: 'video/mp4',
        }),
      },
    });

    try {
      await engine.initialize();
      const workspaceId = `ws-bp-reconcile-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(workspaceId, 50_000_000);

      // Path A: SubmissionUnknown (HTTP 502) -> persisted before submit -> reconcile(resume) -> terminal poll deletes with frozen creds
      submitMode = 'http502';
      const resumedJob = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-unknown-resume-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Presenter beside fireplace.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [{ type: 'image', asset: { url: 'https://media.example.com/jake.png' } }],
          },
        },
      });

      expect(await engine.workOnce()).toBe(true);
      const unknownRow = (
        await pool.query<{
          status: string;
          upstream_id: string | null;
          provider_asset_ids: string[] | null;
        }>('SELECT status, upstream_id, provider_asset_ids FROM mr_jobs WHERE id=$1', [
          resumedJob.id,
        ])
      ).rows[0]!;
      expect(unknownRow).toEqual({
        status: 'submission-unknown',
        upstream_id: null,
        provider_asset_ids: ['bp-unknown-asset-1'],
      });
      expect(deleteCalls).toHaveLength(0);

      // Create a second engine with rotated startup credentials before reconciliation & polling
      const rotatedEngine = createEngine({
        pool,
        vaultKey: 'cd'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_LATER',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-later',
        },
        providerFetch,
        pollIntervalMs: 0,
        delivery: {
          download: async () => ({
            bytes: mp4Bytes,
            mediaType: 'video/mp4',
          }),
        },
      });
      try {
        await rotatedEngine.reconcile(workspaceId, resumedJob.id, {
          action: 'resume',
          upstreamId: 'cgt-resumed-1',
          reference: `reconcile-resume-${randomUUID()}`,
          note: 'Verified accepted BytePlus task ID from provider console.',
          evidenceUrl: 'https://console.byteplus.com/ark/tasks/cgt-resumed-1',
        });
        // Still running after resume; assets remain until terminal completion
        expect(deleteCalls).toHaveLength(0);

        for (let i = 0; i < 10; i++) {
          await rotatedEngine.workOnce();
          const state = (
            await pool.query<{ status: string }>('SELECT status FROM mr_jobs WHERE id=$1', [
              resumedJob.id,
            ])
          ).rows[0]!;
          if (state.status === 'succeeded') break;
        }
      } finally {
        await rotatedEngine.close();
      }

      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0]!.id).toBe('bp-unknown-asset-1');
      expect(deleteCalls[0]!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
      const rowAfterResumedSuccess = (
        await pool.query<{ status: string; provider_asset_ids: string[] | null }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [resumedJob.id],
        )
      ).rows[0]!;
      expect(rowAfterResumedSuccess).toEqual({ status: 'succeeded', provider_asset_ids: null });

      // Path B: SubmissionUnknown (missing task id) -> reconcile(reject) -> immediate cleanup with frozen creds
      Object.assign(runtimeEnv, fullAssetsEnv);
      submitMode = 'missingId';
      const rejectedJob = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-unknown-reject-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Snow scene.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/jake-2.png' },
          },
        },
      });
      for (let i = 0; i < 10; i++) {
        await engine.workOnce();
        const state = (
          await pool.query<{ status: string }>('SELECT status FROM mr_jobs WHERE id=$1', [
            rejectedJob.id,
          ])
        ).rows[0]!;
        if (state.status === 'submission-unknown') break;
      }
      expect(deleteCalls).toHaveLength(1);

      await engine.reconcile(workspaceId, rejectedJob.id, {
        action: 'reject',
        reference: `reconcile-reject-${randomUUID()}`,
        note: 'Confirmed no upstream BytePlus task was created.',
        evidenceUrl: 'https://console.byteplus.com/ark/tasks/none',
      });

      expect(deleteCalls).toHaveLength(2);
      expect(deleteCalls[1]!.id).toBe('bp-unknown-asset-2');
      expect(deleteCalls[1]!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
      const rowAfterReject = (
        await pool.query<{ status: string; provider_asset_ids: string[] | null }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [rejectedJob.id],
        )
      ).rows[0]!;
      expect(rowAfterReject).toEqual({ status: 'failed', provider_asset_ids: null });
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 60_000);

  it('retains asset IDs that fail DeleteAsset transiently and recovers cleanup on a subsequent worker tick', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    const pngBytes1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAQAAABecRxxAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const pngBytes2 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAYAAAD0eNT6AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    let assetSeq = 0;
    let failSecondAssetDelete = true;
    const deleteAttempts: { id: string; authHeader: string }[] = [];

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          assetSeq += 1;
          return Response.json({ Result: { Id: `bp-retry-asset-${assetSeq}` } });
        }
        if (action === 'GetAsset') {
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          const id = String(body.Id);
          deleteAttempts.push({
            id,
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          if (id === 'bp-retry-asset-2' && failSecondAssetDelete) {
            return new Response('temporary 503', { status: 503 });
          }
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        return Response.json({ id: 'cgt-retry-cleanup' });
      }
      if (url.pathname === '/api/v3/contents/generations/tasks/cgt-retry-cleanup') {
        return Response.json({
          status: 'succeeded',
          resolution: '720p',
          usage: { completion_tokens: 100_000 },
          content: { video_url: 'https://ark-output.example.com/retry.mp4' },
        });
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const engine = createEngine({
      pool,
      vaultKey: 'ef'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch,
      inputDownloader: async (sourceUrl) => {
        const bytes = sourceUrl.includes('two') ? pngBytes2 : pngBytes1;
        return {
          bytes,
          mediaType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      },
      pollIntervalMs: 0,
      delivery: {
        download: async () => ({ bytes: mp4Bytes, mediaType: 'video/mp4' }),
      },
    });

    try {
      await engine.initialize();
      const workspaceId = `ws-bp-retry-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(workspaceId, 50_000_000);

      const job = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-retry-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Two distinct portraits.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/one.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/two.png' } },
            ],
          },
        },
      });

      // Tick 1: submit (ingests 2 assets)
      expect(await engine.workOnce()).toBe(true);
      // Tick 2: poll -> succeeded; asset 1 deletes OK, asset 2 fails 503 and MUST remain persisted
      expect(await engine.workOnce()).toBe(true);

      const afterPartialCleanup = (
        await pool.query<{ status: string; provider_asset_ids: string[] | null }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(afterPartialCleanup).toEqual({
        status: 'succeeded',
        provider_asset_ids: ['bp-retry-asset-2'],
      });

      // Now BytePlus recovers; a fresh restarted engine with rotated startup credentials retries
      // ONLY the remaining asset using the frozen attempt snapshot and clears provider_asset_ids.
      failSecondAssetDelete = false;
      const recoveryEngine = createEngine({
        pool,
        vaultKey: 'ef'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_RECOVERY',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-recovery',
        },
        providerFetch,
        pollIntervalMs: 0,
      });
      try {
        for (let i = 0; i < 6; i++) {
          await recoveryEngine.workOnce();
          const state = (
            await pool.query<{ provider_asset_ids: string[] | null }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [job.id],
            )
          ).rows[0]!;
          if (state.provider_asset_ids === null) break;
        }
      } finally {
        await recoveryEngine.close();
      }

      const afterRecovery = (
        await pool.query<{ status: string; provider_asset_ids: string[] | null }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(afterRecovery).toEqual({
        status: 'succeeded',
        provider_asset_ids: null,
      });
      // Asset 1 attempted once, asset 2 attempted twice (initial 503 + recovery success), both with frozen AK
      expect(deleteAttempts.filter((c) => c.id === 'bp-retry-asset-1')).toHaveLength(1);
      expect(deleteAttempts.filter((c) => c.id === 'bp-retry-asset-2')).toHaveLength(2);
      expect(deleteAttempts.at(-1)!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 60_000);

  it('retains failed DeleteAsset IDs across SubmissionRejected (direct failure and safeFallback) and cleans them up with attempt-1 frozen credentials', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    const pngBytes1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAQAAABecRxxAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const pngBytes2 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAYAAAD0eNT6AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );

    let assetSeq = 0;
    let failDeleteIds = new Set<string>(['bp-rej-asset-2', 'bp-rej-asset-3']);
    const deleteAttempts: { id: string; authHeader: string }[] = [];

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          assetSeq += 1;
          return Response.json({ Result: { Id: `bp-rej-asset-${assetSeq}` } });
        }
        if (action === 'GetAsset') {
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          const id = String(body.Id);
          deleteAttempts.push({
            id,
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          if (failDeleteIds.has(id)) {
            return new Response('temporary 503', { status: 503 });
          }
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        return new Response('bad request from byteplus task api', { status: 400 });
      }
      if (
        url.href === 'https://queue.fal.run/bytedance/seedance-2.5/reference-to-video' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        return Response.json({ request_id: 'fal-fallback-req-1' });
      }
      if (
        url.href ===
        'https://queue.fal.run/bytedance/seedance-2.5/requests/fal-fallback-req-1/status'
      ) {
        return Response.json({ status: 'COMPLETED' });
      }
      if (url.href === 'https://queue.fal.run/bytedance/seedance-2.5/requests/fal-fallback-req-1') {
        return Response.json({
          video: {
            url: 'https://fal-output.example.com/fallback-ok.mp4',
            content_type: 'video/mp4',
          },
        });
      }
      if (url.origin === 'https://api.fal.ai') {
        return Response.json({ events: [] });
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const engine = createEngine({
      pool,
      vaultKey: '12'.repeat(32),
      storage,
      providerEnv: {
        ...fullAssetsEnv,
        FAL_KEY: 'fixture-fal-key',
      },
      providerFetch,
      inputDownloader: async (sourceUrl) => {
        const bytes = sourceUrl.includes('two') ? pngBytes2 : pngBytes1;
        return {
          bytes,
          mediaType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      },
      pollIntervalMs: 0,
      delivery: {
        download: async () => ({ bytes: mp4Bytes, mediaType: 'video/mp4' }),
      },
    });

    try {
      await engine.initialize();
      const workspaceId = `ws-bp-rej-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(workspaceId, 50_000_000);

      // Case 1: Direct SubmissionRejected (pinned route, no fallback) with 1 of 2 DeleteAsset calls failing 503.
      const directJob = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-rej-direct-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Two portraits on rejection path.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/one.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/two.png' } },
            ],
          },
        },
      });

      expect(await engine.workOnce()).toBe(true);
      const directAfterReject = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [directJob.id],
        )
      ).rows[0]!;
      expect(directAfterReject).toEqual({
        status: 'failed',
        provider_asset_ids: ['bp-rej-asset-2'],
      });

      // Recover DeleteAsset for directJob on a fresh restarted engine with rotated startup env.
      failDeleteIds = new Set(['bp-rej-asset-3']);
      const directRecoveryEngine = createEngine({
        pool,
        vaultKey: '12'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_DIRECT',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-direct',
        },
        providerFetch,
        pollIntervalMs: 0,
      });
      try {
        for (let i = 0; i < 6; i++) {
          await directRecoveryEngine.workOnce();
          const state = (
            await pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [directJob.id],
            )
          ).rows[0]!;
          if (state.provider_asset_ids === null) break;
        }
      } finally {
        await directRecoveryEngine.close();
      }
      const directAfterRecovery = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [directJob.id],
        )
      ).rows[0]!;
      expect(directAfterRecovery).toEqual({ status: 'failed', provider_asset_ids: null });
      expect(deleteAttempts.filter((c) => c.id === 'bp-rej-asset-1')).toHaveLength(1);
      expect(deleteAttempts.filter((c) => c.id === 'bp-rej-asset-2')).toHaveLength(2);
      expect(deleteAttempts.filter((c) => c.id === 'bp-rej-asset-2').at(-1)!.authHeader).toContain(
        'Credential=AKLT_FIXTURE_ACCESS_KEY/',
      );

      // Case 2: SubmissionRejected with safeFallback (BytePlus attempt 1 -> fal attempt 2) while DeleteAsset fails 503.
      const fallbackJob = await engine.submit({
        workspaceId,
        idempotencyKey: `bp-rej-fallback-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routing: { fallback: true },
          input: {
            prompt: 'Fallback portrait after BytePlus task rejection.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [{ type: 'image', asset: { url: 'https://media.example.com/one.png' } }],
          },
        },
      });
      expect(fallbackJob.routeId).toBe(seedance25Route.id);

      // Tick 1: BytePlus ingests bp-rej-asset-3, task API returns 400, DeleteAsset fails 503 -> safeFallback to fal
      expect(await engine.workOnce()).toBe(true);
      const afterFallback = (
        await pool.query<{
          status: string;
          route_snapshot: { id: string; adapter: string };
          provider_asset_ids: unknown;
        }>('SELECT status, route_snapshot, provider_asset_ids FROM mr_jobs WHERE id=$1', [
          fallbackJob.id,
        ])
      ).rows[0]!;
      expect(afterFallback.status).toBe('queued');
      expect(afterFallback.route_snapshot.adapter).toBe('fal');
      expect(afterFallback.provider_asset_ids).toEqual([{ id: 'bp-rej-asset-3', attempt: 1 }]);

      // Tick 2: Attempt 2 submits to fal -> running, and MUST still preserve attempt 1's BytePlus asset ID
      expect(await engine.workOnce()).toBe(true);
      const afterFalAccept = (
        await pool.query<{ status: string; attempt_count: number; provider_asset_ids: unknown }>(
          'SELECT status, attempt_count, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [fallbackJob.id],
        )
      ).rows[0]!;
      expect(afterFalAccept).toEqual({
        status: 'running',
        attempt_count: 2,
        provider_asset_ids: [{ id: 'bp-rej-asset-3', attempt: 1 }],
      });

      // Tick 3: BytePlus DeleteAsset recovers; restarted engine with rotated startup BytePlus env
      // polls fal -> succeeded and cleans up attempt 1's BytePlus asset using attempt 1's frozen AK.
      failDeleteIds = new Set();
      const fallbackCompletionEngine = createEngine({
        pool,
        vaultKey: '12'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_FALLBACK',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-fallback',
          FAL_KEY: 'fixture-fal-key',
        },
        providerFetch,
        pollIntervalMs: 0,
        delivery: {
          download: async () => ({ bytes: mp4Bytes, mediaType: 'video/mp4' }),
        },
      });
      try {
        for (let i = 0; i < 6; i++) {
          await fallbackCompletionEngine.workOnce();
          const state = (
            await pool.query<{ status: string; provider_asset_ids: unknown }>(
              'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
              [fallbackJob.id],
            )
          ).rows[0]!;
          if (state.status === 'succeeded' && state.provider_asset_ids === null) break;
        }
      } finally {
        await fallbackCompletionEngine.close();
      }

      const afterFalComplete = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [fallbackJob.id],
        )
      ).rows[0]!;
      expect(afterFalComplete).toEqual({
        status: 'succeeded',
        provider_asset_ids: null,
      });
      const asset3Deletes = deleteAttempts.filter((c) => c.id === 'bp-rej-asset-3');
      expect(asset3Deletes).toHaveLength(2);
      expect(asset3Deletes.at(-1)!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 60_000);

  it('persists each CreateAsset ID before GetAsset polling so a worker restart during ingestion recovers and cleans up on reconcile(reject)', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAQAAABecRxxAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const pngSha256 = createHash('sha256').update(pngBytes).digest('hex');

    let signalGetAssetReached!: () => void;
    const getAssetReached = new Promise<void>((resolve) => {
      signalGetAssetReached = resolve;
    });
    let releaseHungGetAsset!: () => void;
    const hungGetAssetGate = new Promise<void>((resolve) => {
      releaseHungGetAsset = resolve;
    });

    const deleteCalls: { id: string; authHeader: string }[] = [];
    let taskCalled = false;

    const crashingWorkerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        if (action === 'CreateAsset') {
          return Response.json({ Result: { Id: 'bp-crash-mid-ingest-1' } });
        }
        if (action === 'GetAsset') {
          signalGetAssetReached();
          await hungGetAssetGate;
          return new Response('worker process terminated', { status: 503 });
        }
        if (action === 'DeleteAsset') {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          deleteCalls.push({
            id: String(body.Id),
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          return Response.json({ Result: {} });
        }
      }
      taskCalled = true;
      return Response.json({ id: 'should-not-submit' });
    };

    const restartedWorkerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'DeleteAsset') {
          deleteCalls.push({
            id: String(body.Id),
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          return Response.json({ Result: {} });
        }
      }
      throw new Error(`Unexpected fetch on restarted worker: ${url.href}`);
    };

    const worker1 = createEngine({
      pool,
      vaultKey: '34'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch: crashingWorkerFetch,
      inputDownloader: async () => ({
        bytes: pngBytes,
        mediaType: 'image/png',
        byteLength: pngBytes.length,
        sha256: pngSha256,
      }),
      pollIntervalMs: 0,
    });

    try {
      await worker1.initialize();
      const workspaceId = `ws-bp-crash-${randomUUID().slice(0, 8)}`;
      await worker1.ensureWorkspace(workspaceId, 50_000_000);

      const job = await worker1.submit({
        workspaceId,
        idempotencyKey: `bp-crash-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'image-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Portrait during mid-ingestion crash.',
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/jake.png' },
          },
        },
      });

      // Start worker1 submission; it pauses inside GetAsset right after CreateAsset returns.
      const worker1Work = worker1.workOnce();
      await getAssetReached;

      // Asset ID MUST already be persisted in mr_jobs BEFORE GetAsset completes!
      const rowMidIngestion = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(rowMidIngestion).toEqual({
        status: 'submitting',
        provider_asset_ids: ['bp-crash-mid-ingest-1'],
      });
      expect(taskCalled).toBe(false);

      // Simulate worker1 lease expiring (crash) and a fresh restarted worker2 with rotated startup env
      // recovering the abandoned submission into submission-unknown and reconciling(reject).
      await pool.query(
        "UPDATE mr_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id=$1",
        [job.id],
      );

      const worker2 = createEngine({
        pool,
        vaultKey: '34'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_AFTER_CRASH',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-after-crash',
        },
        providerFetch: restartedWorkerFetch,
        pollIntervalMs: 0,
      });
      try {
        await worker2.workOnce();
        const rowAfterRecover = (
          await pool.query<{ status: string; provider_asset_ids: unknown }>(
            'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
            [job.id],
          )
        ).rows[0]!;
        expect(rowAfterRecover).toEqual({
          status: 'submission-unknown',
          provider_asset_ids: ['bp-crash-mid-ingest-1'],
        });

        await worker2.reconcile(workspaceId, job.id, {
          action: 'reject',
          reference: `reconcile-crash-${randomUUID()}`,
          note: 'Worker crashed during BytePlus asset ingestion; confirmed no task created.',
          evidenceUrl: 'https://console.byteplus.com/ark/tasks/none',
        });

        expect(deleteCalls).toHaveLength(1);
        expect(deleteCalls[0]!.id).toBe('bp-crash-mid-ingest-1');
        expect(deleteCalls[0]!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');

        const rowAfterReject = (
          await pool.query<{ status: string; provider_asset_ids: unknown }>(
            'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
            [job.id],
          )
        ).rows[0]!;
        expect(rowAfterReject).toEqual({
          status: 'failed',
          provider_asset_ids: null,
        });
      } finally {
        await worker2.close();
      }

      // Cleanly unblock worker1's hung promise so no open handles leak; terminal row must remain intact.
      releaseHungGetAsset();
      await worker1Work.catch(() => {});

      const finalRow = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(finalRow).toEqual({ status: 'failed', provider_asset_ids: null });
      expect(taskCalled).toBe(false);
    } finally {
      releaseHungGetAsset();
      await worker1.close();
      await pg.close();
    }
  }, 60_000);

  it('renews the submitting lease during multi-asset ingestion and fences paid video submission if ownership is lost before POST', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    const pngBase = (byte: number) =>
      Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
        0x00,
        0x00,
        0x00,
        0x0d,
        0x49,
        0x48,
        0x44,
        0x52,
        0x00,
        0x00,
        0x02,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x08,
        0x06,
        0x00,
        0x00,
        0x00,
        0x1f,
        0x15,
        0xc4,
        0x89,
        0x00,
        0x00,
        0x00,
        0x0a,
        0x49,
        0x44,
        0x41,
        0x54,
        0x78,
        0x9c,
        0x63,
        byte,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x01,
        0xe2,
        0x21,
        0xbc,
        0x33,
        0x00,
        0x00,
        0x00,
        0x00,
        0x49,
        0x45,
        0x4e,
        0x44,
        0xae,
        0x42,
        0x60,
        0x82,
      ]);

    // Part A: 4 distinct assets (2 batches under concurrency 3) renew the submitting lease forward.
    let seqA = 0;
    let observedInitialLeaseMs: number | null = null;
    let observedMaxLeaseMs = 0;
    let jobAId = '';

    const fetchA: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        if (action === 'CreateAsset') {
          if (observedInitialLeaseMs === null && jobAId) {
            const row = (
              await pool.query<{ lease_until: Date | null }>(
                'SELECT lease_until FROM mr_jobs WHERE id=$1',
                [jobAId],
              )
            ).rows[0]!;
            observedInitialLeaseMs = row.lease_until?.getTime() ?? 0;
          }
          await new Promise((resolve) => setTimeout(resolve, 15));
          seqA += 1;
          return Response.json({ Result: { Id: `bp-lease-a-${seqA}` } });
        }
        if (action === 'GetAsset') {
          if (jobAId) {
            const row = (
              await pool.query<{ lease_until: Date | null }>(
                'SELECT lease_until FROM mr_jobs WHERE id=$1',
                [jobAId],
              )
            ).rows[0]!;
            observedMaxLeaseMs = Math.max(observedMaxLeaseMs, row.lease_until?.getTime() ?? 0);
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks' &&
        (init?.method ?? 'GET') === 'POST'
      ) {
        return Response.json({ id: 'cgt-lease-a-ok' });
      }
      if (url.pathname === '/api/v3/contents/generations/tasks/cgt-lease-a-ok') {
        return Response.json({
          status: 'succeeded',
          resolution: '720p',
          usage: { completion_tokens: 100_000 },
          content: { video_url: 'https://ark-output.example.com/lease-a.mp4' },
        });
      }
      throw new Error(`Unexpected fetchA: ${url.href}`);
    };

    const engineA = createEngine({
      pool,
      vaultKey: '56'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch: fetchA,
      inputDownloader: async (sourceUrl) => {
        const idx = Number(sourceUrl.match(/(\d+)\.png$/)?.[1] ?? '1');
        const bytes = pngBase(idx);
        return {
          bytes,
          mediaType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      },
      pollIntervalMs: 0,
      delivery: {
        download: async () => ({ bytes: mp4Bytes, mediaType: 'video/mp4' }),
      },
    });

    try {
      await engineA.initialize();
      const workspaceId = `ws-bp-lease-${randomUUID().slice(0, 8)}`;
      await engineA.ensureWorkspace(workspaceId, 50_000_000);

      const jobA = await engineA.submit({
        workspaceId,
        idempotencyKey: `bp-lease-a-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Four portraits renewing lease across batches.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/ref-1.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/ref-2.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/ref-3.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/ref-4.png' } },
            ],
          },
        },
      });
      jobAId = jobA.id;
      expect(await engineA.workOnce()).toBe(true);
      expect(observedInitialLeaseMs).not.toBeNull();
      expect(observedMaxLeaseMs).toBeGreaterThan(observedInitialLeaseMs!);
      expect(await engineA.workOnce()).toBe(true);
      const jobAAfter = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [jobA.id],
        )
      ).rows[0]!;
      expect(jobAAfter).toEqual({ status: 'succeeded', provider_asset_ids: null });

      // Part B: Lease expires during ingestion -> second worker marks submission-unknown -> operator
      // reconciles(reject) -> original worker finishes GetAsset and MUST be fenced before paid task POST.
      let signalGetAssetB!: () => void;
      const getAssetBReached = new Promise<void>((resolve) => {
        signalGetAssetB = resolve;
      });
      let releaseGetAssetB!: () => void;
      const getAssetBGate = new Promise<void>((resolve) => {
        releaseGetAssetB = resolve;
      });
      let paidTaskPostCallsB = 0;
      const deletedB: string[] = [];

      const fetchB: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
          const action = url.searchParams.get('Action');
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (action === 'CreateAsset') {
            return Response.json({ Result: { Id: 'bp-fenced-1' } });
          }
          if (action === 'GetAsset') {
            signalGetAssetB();
            await getAssetBGate;
            // Ingestion itself succeeds right after operator already rejected the abandoned attempt!
            return Response.json({ Result: { Status: 'Active' } });
          }
          if (action === 'DeleteAsset') {
            deletedB.push(String(body.Id));
            return Response.json({ Result: {} });
          }
        }
        if (
          url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks'
        ) {
          paidTaskPostCallsB += 1;
          return Response.json({ id: 'cgt-must-never-be-sent' });
        }
        throw new Error(`Unexpected fetchB: ${url.href}`);
      };

      const workerB1 = createEngine({
        pool,
        vaultKey: '56'.repeat(32),
        storage,
        providerEnv: fullAssetsEnv,
        providerFetch: fetchB,
        inputDownloader: async () => {
          const bytes = pngBase(9);
          return {
            bytes,
            mediaType: 'image/png',
            byteLength: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          };
        },
        pollIntervalMs: 0,
      });
      const workerB2 = createEngine({
        pool,
        vaultKey: '56'.repeat(32),
        storage,
        providerEnv: fullAssetsEnv,
        providerFetch: fetchB,
        pollIntervalMs: 0,
      });

      let workerB1Run: Promise<boolean> | null = null;
      try {
        const jobB = await workerB1.submit({
          workspaceId,
          idempotencyKey: `bp-fence-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5',
            operation: 'image-to-video',
            routeId: seedance25Route.id,
            input: {
              prompt: 'Fenced portrait submission.',
              resolution: '720p',
              duration: 5,
              aspectRatio: 'source',
              firstFrame: { url: 'https://media.example.com/fenced.png' },
            },
          },
        });

        for (let i = 0; i < 4; i++) {
          const tick = workerB1.workOnce();
          const reached = await Promise.race([
            getAssetBReached.then(() => true as const),
            tick.then(() => false as const),
          ]);
          if (reached) {
            workerB1Run = tick;
            break;
          }
        }
        expect(workerB1Run).not.toBeNull();

        // Expire workerB1's lease while GetAsset is still running, recover on workerB2, and reject.
        await pool.query(
          "UPDATE mr_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id=$1",
          [jobB.id],
        );
        await workerB2.workOnce();
        await workerB2.reconcile(workspaceId, jobB.id, {
          action: 'reject',
          reference: `reconcile-fence-${randomUUID()}`,
          note: 'Operator rejected abandoned attempt before ingestion completed.',
          evidenceUrl: 'https://console.byteplus.com/ark/tasks/none',
        });

        // Now let workerB1's GetAsset return Active -> pre-submit lease fence MUST stop it before POST!
        releaseGetAssetB();
        expect(await workerB1Run!).toBe(true);

        expect(paidTaskPostCallsB).toBe(0);
        expect(deletedB).toEqual(['bp-fenced-1']);
        const jobBAfter = (
          await pool.query<{
            status: string;
            upstream_id: string | null;
            provider_asset_ids: unknown;
          }>('SELECT status, upstream_id, provider_asset_ids FROM mr_jobs WHERE id=$1', [jobB.id])
        ).rows[0]!;
        expect(jobBAfter).toEqual({
          status: 'failed',
          upstream_id: null,
          provider_asset_ids: null,
        });
      } finally {
        releaseGetAssetB();
        await workerB1Run?.catch(() => false);
        await workerB2.close();
        await workerB1.close();
      }
    } finally {
      await engineA.close();
      await pg.close();
    }
  }, 60_000);

  it('durably appends failed late-asset deletions on SubmissionLeaseLost without altering reconciled state and recovers them with frozen credentials', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const pngBase = (byte: number) =>
      Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
        0x00,
        0x00,
        0x00,
        0x0d,
        0x49,
        0x48,
        0x44,
        0x52,
        0x00,
        0x00,
        0x02,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x08,
        0x06,
        0x00,
        0x00,
        0x00,
        0x1f,
        0x15,
        0xc4,
        0x89,
        0x00,
        0x00,
        0x00,
        0x0a,
        0x49,
        0x44,
        0x41,
        0x54,
        0x78,
        0x9c,
        0x63,
        byte,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x01,
        0xe2,
        0x21,
        0xbc,
        0x33,
        0x00,
        0x00,
        0x00,
        0x00,
        0x49,
        0x45,
        0x4e,
        0x44,
        0xae,
        0x42,
        0x60,
        0x82,
      ]);

    let signalAllStarted!: () => void;
    let startedCount = 0;
    const allStarted = new Promise<void>((resolve) => {
      signalAllStarted = resolve;
    });
    const markStarted = () => {
      startedCount += 1;
      if (startedCount >= 3) signalAllStarted();
    };
    let releaseSlowCreate!: () => void;
    const slowCreateGate = new Promise<void>((resolve) => {
      releaseSlowCreate = resolve;
    });
    let releaseFastGetAsset!: () => void;
    const fastGetAssetGate = new Promise<void>((resolve) => {
      releaseFastGetAsset = resolve;
    });

    let createSeq = 0;
    let failLateDelete = true;
    let paidPostCalls = 0;
    const deleteAttempts: { id: string; authHeader: string }[] = [];

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          createSeq += 1;
          const seq = createSeq;
          if (seq === 1) return Response.json({ Result: { Id: 'bp-late-persisted-1' } });
          if (seq === 2) return Response.json({ Result: { Id: 'bp-late-witness-2' } });
          markStarted();
          await slowCreateGate;
          return Response.json({ Result: { Id: 'bp-late-unpersisted-3' } });
        }
        if (action === 'GetAsset') {
          if (body.Id === 'bp-late-persisted-1') {
            markStarted();
            await fastGetAssetGate;
            // Return Processing so the next onPollTick detects SubmissionLeaseLost and triggers sibling abort.
            return Response.json({ Result: { Status: 'Processing' } });
          }
          if (body.Id === 'bp-late-witness-2') {
            markStarted();
            // Release the in-flight 3rd CreateAsset strictly AFTER SubmissionLeaseLost aborts sibling polling.
            await new Promise<void>((_, reject) => {
              const onAbort = () => {
                releaseSlowCreate();
                reject(new DOMException('Aborted', 'AbortError'));
              };
              if (init?.signal?.aborted) {
                onAbort();
                return;
              }
              init?.signal?.addEventListener('abort', onAbort, { once: true });
            });
          }
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          const id = String(body.Id);
          deleteAttempts.push({
            id,
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          if (id === 'bp-late-unpersisted-3' && failLateDelete) {
            return new Response('temporary 503', { status: 503 });
          }
          return Response.json({ Result: {} });
        }
      }
      if (
        url.href === 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks'
      ) {
        paidPostCalls += 1;
        return Response.json({ id: 'cgt-must-never-be-sent' });
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const worker1 = createEngine({
      pool,
      vaultKey: '78'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch,
      inputDownloader: async (sourceUrl) => {
        const idx = Number(sourceUrl.match(/(\d+)\.png$/)?.[1] ?? '1');
        const bytes = pngBase(idx + 10);
        return {
          bytes,
          mediaType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      },
      pollIntervalMs: 0,
    });
    const worker2 = createEngine({
      pool,
      vaultKey: '78'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch,
      pollIntervalMs: 0,
    });

    let worker1Run: Promise<boolean> | null = null;
    try {
      await worker1.initialize();
      const workspaceId = `ws-bp-late-${randomUUID().slice(0, 8)}`;
      await worker1.ensureWorkspace(workspaceId, 50_000_000);

      const job = await worker1.submit({
        workspaceId,
        idempotencyKey: `bp-late-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Late in-flight CreateAsset after lease loss and reject.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/late-1.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/late-2.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/late-3.png' } },
            ],
          },
        },
      });

      worker1Run = worker1.workOnce();
      await allStarted;

      // Assets 1 & 2 are persisted and paused in GetAsset; Asset 3's CreateAsset is still in flight.
      // Expire lease, recover on worker2, and operator-reject (deleting assets 1 & 2 and finalizing job as failed).
      await pool.query(
        "UPDATE mr_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id=$1",
        [job.id],
      );
      await worker2.workOnce();
      await worker2.reconcile(workspaceId, job.id, {
        action: 'reject',
        reference: `reconcile-late-${randomUUID()}`,
        note: 'Rejected abandoned attempt before ingestion completed.',
        evidenceUrl: 'https://console.byteplus.com/ark/tasks/none',
      });

      // Unblock ref-1 -> hits SubmissionLeaseLost on next onPollTick -> aborts witness -> releases
      // in-flight CreateAsset #3 (bp-late-unpersisted-3), whose immediate DeleteAsset returns 503.
      releaseFastGetAsset();
      expect(await worker1Run).toBe(true);

      expect(paidPostCalls).toBe(0);
      const afterLateLeaseLoss = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(afterLateLeaseLoss).toEqual({
        status: 'failed',
        provider_asset_ids: ['bp-late-unpersisted-3'],
      });

      // Once BytePlus DeleteAsset recovers, a restarted engine with rotated startup credentials
      // sweeps the durably appended late ID using attempt 1's frozen AK and clears provider_asset_ids.
      failLateDelete = false;
      const recoveryWorker = createEngine({
        pool,
        vaultKey: '78'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_LATE_RECOVERY',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-late-recovery',
        },
        providerFetch,
        pollIntervalMs: 0,
      });
      try {
        for (let i = 0; i < 6; i++) {
          await recoveryWorker.workOnce();
          const state = (
            await pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [job.id],
            )
          ).rows[0]!;
          if (state.provider_asset_ids === null) break;
        }
      } finally {
        await recoveryWorker.close();
      }

      const afterRecovery = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(afterRecovery).toEqual({ status: 'failed', provider_asset_ids: null });
      const lateDeletes = deleteAttempts.filter((c) => c.id === 'bp-late-unpersisted-3');
      expect(lateDeletes).toHaveLength(2);
      expect(lateDeletes.at(-1)!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
    } finally {
      releaseFastGetAsset();
      releaseSlowCreate();
      await worker1Run?.catch(() => false);
      await worker2.close();
      await worker1.close();
      await pg.close();
    }
  }, 60_000);

  it('preserves concurrent late-asset appends made while reconcile(reject) is still deleting earlier assets', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const pngBase = (byte: number) =>
      Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
        0x00,
        0x00,
        0x00,
        0x0d,
        0x49,
        0x48,
        0x44,
        0x52,
        0x00,
        0x00,
        0x02,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x08,
        0x06,
        0x00,
        0x00,
        0x00,
        0x1f,
        0x15,
        0xc4,
        0x89,
        0x00,
        0x00,
        0x00,
        0x0a,
        0x49,
        0x44,
        0x41,
        0x54,
        0x78,
        0x9c,
        0x63,
        byte,
        0x00,
        0x00,
        0x00,
        0x02,
        0x00,
        0x01,
        0xe2,
        0x21,
        0xbc,
        0x33,
        0x00,
        0x00,
        0x00,
        0x00,
        0x49,
        0x45,
        0x4e,
        0x44,
        0xae,
        0x42,
        0x60,
        0x82,
      ]);

    let signalAllStarted!: () => void;
    let startedCount = 0;
    const allStarted = new Promise<void>((resolve) => {
      signalAllStarted = resolve;
    });
    const markStarted = () => {
      startedCount += 1;
      if (startedCount >= 3) signalAllStarted();
    };
    let releaseSlowCreate!: () => void;
    const slowCreateGate = new Promise<void>((resolve) => {
      releaseSlowCreate = resolve;
    });
    let releaseFastGetAsset!: () => void;
    const fastGetAssetGate = new Promise<void>((resolve) => {
      releaseFastGetAsset = resolve;
    });
    let signalReconcileDeleteStarted!: () => void;
    const reconcileDeleteStarted = new Promise<void>((resolve) => {
      signalReconcileDeleteStarted = resolve;
    });
    let releaseReconcileDelete!: () => void;
    const reconcileDeleteGate = new Promise<void>((resolve) => {
      releaseReconcileDelete = resolve;
    });

    let createSeq = 0;
    let failLateDelete = true;
    const deleteAttempts: { id: string; authHeader: string }[] = [];

    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin === BYTEPLUS_ASSETS_ENDPOINT) {
        const action = url.searchParams.get('Action');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (action === 'CreateAsset') {
          createSeq += 1;
          const seq = createSeq;
          if (seq === 1) return Response.json({ Result: { Id: 'bp-interleave-1' } });
          if (seq === 2) return Response.json({ Result: { Id: 'bp-interleave-witness-2' } });
          markStarted();
          await slowCreateGate;
          return Response.json({ Result: { Id: 'bp-interleave-late-3' } });
        }
        if (action === 'GetAsset') {
          if (body.Id === 'bp-interleave-1') {
            markStarted();
            await fastGetAssetGate;
            return Response.json({ Result: { Status: 'Processing' } });
          }
          if (body.Id === 'bp-interleave-witness-2') {
            markStarted();
            await new Promise<void>((_, reject) => {
              const onAbort = () => {
                releaseSlowCreate();
                reject(new DOMException('Aborted', 'AbortError'));
              };
              if (init?.signal?.aborted) {
                onAbort();
                return;
              }
              init?.signal?.addEventListener('abort', onAbort, { once: true });
            });
          }
          return Response.json({ Result: { Status: 'Active' } });
        }
        if (action === 'DeleteAsset') {
          const id = String(body.Id);
          deleteAttempts.push({
            id,
            authHeader: new Headers(init?.headers).get('authorization') ?? '',
          });
          if (id === 'bp-interleave-1') {
            // Pause operator reconciliation mid-cleanup so stale worker appends bp-interleave-late-3 concurrently.
            signalReconcileDeleteStarted();
            await reconcileDeleteGate;
            return Response.json({ Result: {} });
          }
          if (id === 'bp-interleave-late-3' && failLateDelete) {
            return new Response('temporary 503', { status: 503 });
          }
          return Response.json({ Result: {} });
        }
      }
      throw new Error(`Unexpected provider fetch: ${url.href}`);
    };

    const worker1 = createEngine({
      pool,
      vaultKey: '9a'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch,
      inputDownloader: async (sourceUrl) => {
        const idx = Number(sourceUrl.match(/(\d+)\.png$/)?.[1] ?? '1');
        const bytes = pngBase(idx + 30);
        return {
          bytes,
          mediaType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
      },
      pollIntervalMs: 0,
    });
    const worker2 = createEngine({
      pool,
      vaultKey: '9a'.repeat(32),
      storage,
      providerEnv: fullAssetsEnv,
      providerFetch,
      pollIntervalMs: 0,
    });

    let worker1Run: Promise<boolean> | null = null;
    let reconcileRun: Promise<unknown> | null = null;
    try {
      await worker1.initialize();
      const workspaceId = `ws-bp-interleave-${randomUUID().slice(0, 8)}`;
      await worker1.ensureWorkspace(workspaceId, 50_000_000);

      const job = await worker1.submit({
        workspaceId,
        idempotencyKey: `bp-interleave-${randomUUID()}`,
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'reference-to-video',
          routeId: seedance25Route.id,
          input: {
            prompt: 'Concurrent append while reconcile cleanup is mid-flight.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [
              { type: 'image', asset: { url: 'https://media.example.com/il-1.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/il-2.png' } },
              { type: 'image', asset: { url: 'https://media.example.com/il-3.png' } },
            ],
          },
        },
      });

      worker1Run = worker1.workOnce();
      await allStarted;

      await pool.query(
        "UPDATE mr_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id=$1",
        [job.id],
      );
      await worker2.workOnce();

      // Start reconcile(reject); it commits status='failed' and pauses mid-DeleteAsset('bp-interleave-1').
      reconcileRun = worker2.reconcile(workspaceId, job.id, {
        action: 'reject',
        reference: `reconcile-interleave-${randomUUID()}`,
        note: 'Rejected abandoned attempt while worker1 still has an in-flight CreateAsset.',
        evidenceUrl: 'https://console.byteplus.com/ark/tasks/none',
      });
      await reconcileDeleteStarted;

      // While reconcile's cleanup is still mid-flight with the old 2-ID snapshot, let worker1 detect
      // SubmissionLeaseLost and append bp-interleave-late-3 after its immediate DeleteAsset returns 503.
      releaseFastGetAsset();
      expect(await worker1Run).toBe(true);

      // Now let reconcile's cleanup finish deleting bp-interleave-1 & bp-interleave-witness-2.
      // It MUST subtract only the 2 deleted IDs and preserve bp-interleave-late-3!
      releaseReconcileDelete();
      await reconcileRun;

      const afterInterleavedCleanup = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(afterInterleavedCleanup).toEqual({
        status: 'failed',
        provider_asset_ids: ['bp-interleave-late-3'],
      });

      // Deferred cleanup on a restarted worker with rotated startup env recovers bp-interleave-late-3.
      failLateDelete = false;
      const recoveryWorker = createEngine({
        pool,
        vaultKey: '9a'.repeat(32),
        storage,
        providerEnv: {
          ...fullAssetsEnv,
          BYTEPLUS_ASSETS_ACCESS_KEY: 'AKLT_ROTATED_INTERLEAVE',
          BYTEPLUS_ASSETS_SECRET_KEY: 'rotated-secret-interleave',
        },
        providerFetch,
        pollIntervalMs: 0,
      });
      try {
        for (let i = 0; i < 6; i++) {
          await recoveryWorker.workOnce();
          const state = (
            await pool.query<{ provider_asset_ids: unknown }>(
              'SELECT provider_asset_ids FROM mr_jobs WHERE id=$1',
              [job.id],
            )
          ).rows[0]!;
          if (state.provider_asset_ids === null) break;
        }
      } finally {
        await recoveryWorker.close();
      }

      const finalRow = (
        await pool.query<{ status: string; provider_asset_ids: unknown }>(
          'SELECT status, provider_asset_ids FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0]!;
      expect(finalRow).toEqual({ status: 'failed', provider_asset_ids: null });
      const lateDeletes = deleteAttempts.filter((c) => c.id === 'bp-interleave-late-3');
      expect(lateDeletes).toHaveLength(2);
      expect(lateDeletes.at(-1)!.authHeader).toContain('Credential=AKLT_FIXTURE_ACCESS_KEY/');
    } finally {
      releaseFastGetAsset();
      releaseSlowCreate();
      releaseReconcileDelete();
      await worker1Run?.catch(() => false);
      await reconcileRun?.catch(() => {});
      await worker2.close();
      await worker1.close();
      await pg.close();
    }
  }, 60_000);
});
