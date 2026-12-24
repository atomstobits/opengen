import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GenerationRequest } from '@media-router/contracts';
import { createMediaCapabilityToken, type AccountStore } from '@media-router/engine';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type EngineLike } from '../apps/server/src/app';

const id = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';
const publicOrigin = 'https://opengen.example';
const storage = 'https://storage.example';
const secret = 'm'.repeat(48);
const prompt = 'A private prompt that only the chat should show';

const submitted = {
  id,
  status: 'running',
  deliveryStatus: 'pending',
  routeId: 'alibaba/sg/wan-3.0',
  input: {
    modelId: 'alibaba/wan-3.0',
    operation: 'text-to-video',
    input: { prompt, duration: 2, resolution: '720p', aspectRatio: '16:9' },
    billing: 'managed',
  } satisfies GenerationRequest as GenerationRequest,
  outputs: [],
  reservedMicros: 70_000,
  settledMicros: null,
};

describe('what the server tells the preview card', () => {
  let job: Record<string, unknown>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const client = new Client({ name: 'preview-card-data', version: '1' });

  beforeAll(async () => {
    const engine: EngineLike = {
      accounts: {
        authenticate: async () => ({ workspaceId: 'owner', scopes: ['read'] }),
      } as unknown as AccountStore,
      getExecutableRouteIds: () => [],
      submit: async () => {
        throw new Error('Reading a job must not submit another one.');
      },
      getJob: async () => job as never,
      listJobs: async () => [],
      cancel: async () => {
        throw new Error('Reading a job must not cancel it.');
      },
      getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };
    app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', S3_ENDPOINT: storage, MR_SESSION_SECRET: secret },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer owner-fixture' } },
      }),
    );
  });
  afterAll(async () => {
    await client.close();
    await app.close();
  });
  beforeEach(() => {
    job = structuredClone(submitted);
  });

  const cardData = async () =>
    (await client.callTool({ name: 'job_get', arguments: { id } }))._meta?.openGenPreview as Record<
      string,
      unknown
    >;

  it('names the model and gives the settings, the time so far and the most it can cost', async () => {
    job.createdAt = new Date(Date.now() - 24_000).toISOString();
    const data = await cardData();
    expect(data).toMatchObject({
      modelId: 'alibaba/wan-3.0',
      modelName: 'Wan 3.0',
      modality: 'video',
      settings: { duration: 2, resolution: '720p', aspectRatio: '16:9' },
      charge: { upToMicros: 70_000 },
    });
    expect(data.elapsedSeconds).toBeGreaterThanOrEqual(24);
    expect(data.elapsedSeconds).toBeLessThan(40);
  });

  it('gives the final price, and a link that saves the file', async () => {
    const token = createMediaCapabilityToken({
      key: `outputs/${id}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.mp4`,
      mediaType: 'video/mp4',
      secret,
      expiresInSeconds: 600,
    });
    const url = `${publicOrigin}/media/${token.token}`;
    Object.assign(job, {
      status: 'succeeded',
      deliveryStatus: 'available',
      settledMicros: 65_000,
      outputs: [{ url, mediaType: 'video/mp4', expiresAt: token.expiresAt }],
    });
    const data = await cardData();
    expect(data.charge).toEqual({ finalMicros: 65_000 });
    expect(data.media).toEqual([
      {
        url,
        downloadUrl: `${url}/download`,
        mediaType: 'video/mp4',
        expiresAt: token.expiresAt,
      },
    ]);
    expect(data).not.toHaveProperty('elapsedSeconds');
  });

  it('offers no save link for a file served straight from storage', async () => {
    Object.assign(job, {
      status: 'succeeded',
      deliveryStatus: 'available',
      outputs: [
        {
          url: `${storage}/bucket/outputs/${id}/result.mp4?X-Amz-Signature=fixture`,
          mediaType: 'video/mp4',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      ],
    });
    const media = (await cardData()).media as Array<Record<string, unknown>>;
    expect(media).toHaveLength(1);
    expect(media[0]).not.toHaveProperty('downloadUrl');
  });

  it('gives no price when the provider bills the person directly', async () => {
    Object.assign(job.input as object, { billing: 'byok' });
    Object.assign(job, { reservedMicros: 0, settledMicros: 0 });
    expect(await cardData()).not.toHaveProperty('charge');
  });

  it('says a failed job cost nothing only once that is settled', async () => {
    job.status = 'failed';
    expect((await cardData()).charge).toEqual({ upToMicros: 70_000 });
    job.settledMicros = 0;
    expect((await cardData()).charge).toEqual({ finalMicros: 0 });
  });

  it('says when nobody knows whether the provider made it', async () => {
    Object.assign(job.input as object, { billing: 'byok' });
    Object.assign(job, { status: 'failed', reservedMicros: 0, settledMicros: 0 });
    job.structuredError = { code: 'provider_rejected', message: 'No.', recovery: 'none' };
    expect(await cardData()).not.toHaveProperty('outcomeUnknown');
    job.structuredError = { code: 'byok_submission_unknown', message: '?', recovery: 'none' };
    expect(await cardData()).toMatchObject({ status: 'failed', outcomeUnknown: true });
  });

  it('gives no price when none is recorded', async () => {
    delete job.reservedMicros;
    delete job.settledMicros;
    expect(await cardData()).not.toHaveProperty('charge');
  });

  it('leaves the prompt out, and drops settings that are not plain values', async () => {
    Object.assign((job.input as GenerationRequest).input, {
      duration: 'auto',
      resolution: '<b>720p</b>',
      aspectRatio: 'wide',
    });
    const data = await cardData();
    expect(JSON.stringify(data)).not.toContain(prompt);
    expect(data).not.toHaveProperty('settings');
  });

  it('asks the chat app for no border, and allows only its own font host beyond our files', async () => {
    const resource = (await client.readResource({ uri: 'ui://opengen/job-result' })).contents[0];
    expect(resource?._meta).toEqual({
      ui: {
        prefersBorder: false,
        csp: { resourceDomains: [publicOrigin, storage, 'https://assets.claude.ai'] },
      },
    });
  });
});
